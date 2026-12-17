using System.Net;
using System.Text;
using GeminiStoryEngine.Core;
using GeminiStoryEngine.Core.Data;
using Xunit;

namespace GeminiStoryEngine.Tests;

public class InfrastructureTests
{
    private const string Legacy = GeminiModels.LegacyDefault;

    private sealed class FakeHandler : HttpMessageHandler
    {
        private readonly Queue<Func<HttpResponseMessage>> _responses;
        public List<string> Bodies { get; } = new();
        public List<string> Urls { get; } = new();
        public List<string?> ApiKeys { get; } = new();

        public FakeHandler(params Func<HttpResponseMessage>[] responses)
        {
            _responses = new Queue<Func<HttpResponseMessage>>(responses);
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            Urls.Add(request.RequestUri!.ToString());
            ApiKeys.Add(request.Headers.TryGetValues("x-goog-api-key", out var v) ? v.First() : null);
            return _responses.Dequeue()();
        }
    }

    private static HttpResponseMessage Json(HttpStatusCode code, string body) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static HttpResponseMessage AudioResponse(params byte[] audio) => Json(HttpStatusCode.OK,
        "{\"candidates\":[{\"content\":{\"parts\":[{\"inlineData\":{\"mimeType\":\"audio/L16;rate=24000\",\"data\":\""
        + Convert.ToBase64String(audio) + "\"}}]}}]}");

    private static GeminiTtsClient NewClient(HttpMessageHandler handler, string model = Legacy) =>
        new(new HttpClient(handler), "test-key", model) { RetryBaseDelay = TimeSpan.Zero };

    [Fact]
    public async Task Client_LegacyModelReturnsPcmAndSendsSingleSpeakerConfig()
    {
        var handler = new FakeHandler(() => AudioResponse(1, 2, 3, 4));
        var client = NewClient(handler);

        var pcm = await client.SynthesizeAsync("hello", new[] { new VoiceAssignment("Mara", "Leda") });

        Assert.Equal(new byte[] { 1, 2, 3, 4 }, pcm);
        Assert.Equal("test-key", handler.ApiKeys[0]);
        Assert.Contains("\"voiceName\":\"Leda\"", handler.Bodies[0]);
        Assert.DoesNotContain("multiSpeakerVoiceConfig", handler.Bodies[0]);
        Assert.Contains("\"responseModalities\":[\"AUDIO\"]", handler.Bodies[0]);
        Assert.Contains(Legacy, handler.Urls[0]);
    }

    [Fact]
    public async Task Client_LegacyMultiSpeakerConfig()
    {
        var handler = new FakeHandler(() => AudioResponse(9, 9));
        var client = NewClient(handler);

        await client.SynthesizeAsync("A: hi\nB: yo", new[] { new VoiceAssignment("A", "Kore"), new VoiceAssignment("B", "Puck") });

        Assert.Contains("multiSpeakerVoiceConfig", handler.Bodies[0]);
        Assert.Contains("\"speaker\":\"B\"", handler.Bodies[0]);
    }

    [Fact]
    public async Task Client_Gemini38UsesStructuredTurnsWithSpeechMetadata()
    {
        var handler = new FakeHandler(() => AudioResponse(5, 5));
        var client = NewClient(handler, GeminiModels.Default);
        var library = new[]
        {
            new Character { Name = "Mara", Voice = "Leda", Style = "warm" },
            new Character { Name = "Tobias", Voice = "Puck" },
        };
        var group = SmartGrouper.Group(ScriptParser.Parse("Mara (whispering): hi\nTobias: hello"))[0];

        await client.SynthesizeAsync(group, library);

        var body = handler.Bodies[0];
        Assert.Contains("gemini-3.8-flash-tts", handler.Urls[0]);
        Assert.Contains("\"speech_metadata\":{\"speaker\":\"Mara\",\"style\":\"warm, whispering\"}", body);
        Assert.Contains("\"speech_metadata\":{\"speaker\":\"Tobias\"}", body);
        Assert.Contains("\"voice\":\"Leda\"", body);
        Assert.Contains("multiSpeakerVoiceConfig", body);
        Assert.DoesNotContain("prebuiltVoiceConfig", body);
        Assert.DoesNotContain("Mara:", body); // text stays verbatim, no "Speaker:" prefixes
    }

    [Fact]
    public async Task Client_Gemini38SingleSpeakerHasNoSpeakerMetadata()
    {
        var handler = new FakeHandler(() => AudioResponse(1));
        var client = NewClient(handler, GeminiModels.Default);
        var group = SmartGrouper.Group(ScriptParser.Parse("Mara: hi"))[0];

        await client.SynthesizeAsync(group, new[] { new Character { Name = "Mara", Voice = "Leda" } });

        Assert.DoesNotContain("speech_metadata", handler.Bodies[0]);
        Assert.DoesNotContain("multiSpeaker", handler.Bodies[0]);
        Assert.Contains("\"voiceConfig\":{\"voice\":\"Leda\"}", handler.Bodies[0]);
    }

    [Fact]
    public void ModelFormat_IsDetectedFromVersion()
    {
        Assert.True(GeminiModels.UsesStructuredTurns("gemini-3.8-flash-tts"));
        Assert.True(GeminiModels.UsesStructuredTurns("gemini-3.8-flash-lite-tts"));
        Assert.True(GeminiModels.UsesStructuredTurns("gemini-4-future-tts"));
        Assert.False(GeminiModels.UsesStructuredTurns("gemini-3.1-flash-tts-preview"));
        Assert.False(GeminiModels.UsesStructuredTurns("gemini-2.5-flash-preview-tts"));
    }

    [Fact]
    public void ExtractPcm_AcceptsWavResponsesAndStripsTheHeader()
    {
        var pcm = new byte[] { 1, 0, 2, 0, 3, 0 };
        var wav = WavAudio.WrapPcm(pcm);
        var json = "{\"candidates\":[{\"content\":{\"parts\":[{\"inlineData\":{\"mimeType\":\"audio/wav\",\"data\":\"" + Convert.ToBase64String(wav) + "\"}}]}}]}";
        Assert.Equal(pcm, GeminiTtsClient.ExtractPcm(json));
    }

    [Fact]
    public async Task Client_RetriesWhenGeminiReturnsNoAudio()
    {
        var handler = new FakeHandler(
            () => Json(HttpStatusCode.OK, "{\"candidates\":[{\"finishReason\":\"OTHER\",\"content\":{\"parts\":[{\"text\":\"oops\"}]}}]}"),
            () => AudioResponse(8));
        var pcm = await NewClient(handler).SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") });
        Assert.Equal(new byte[] { 8 }, pcm);
        Assert.Equal(2, handler.Bodies.Count);
    }

    [Fact]
    public async Task Client_RetriesOnRateLimitAndHonoursRetryDelay()
    {
        var handler = new FakeHandler(
            () => Json((HttpStatusCode)429, "{\"error\":{\"code\":429,\"message\":\"slow down\",\"status\":\"RESOURCE_EXHAUSTED\",\"details\":[{\"retryDelay\":\"0s\"}]}}"),
            () => AudioResponse(7));
        var pcm = await NewClient(handler).SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") });

        Assert.Equal(new byte[] { 7 }, pcm);
        Assert.Equal(2, handler.Bodies.Count);
        Assert.Equal(TimeSpan.FromSeconds(34), GeminiTtsClient.ParseRetryDelay("{\"retryDelay\": \"34s\"}"));
    }

    [Fact]
    public async Task Client_DailyQuotaIsFatalAndNotRetried()
    {
        var handler = new FakeHandler(() => Json((HttpStatusCode)429, "{\"error\":{\"message\":\"Quota exceeded for metric ... PerDay\",\"status\":\"RESOURCE_EXHAUSTED\"}}"));
        var ex = await Assert.ThrowsAsync<GeminiApiException>(() => NewClient(handler).SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") }));
        Assert.True(ex.IsFatal);
        Assert.Single(handler.Bodies);
    }

    [Fact]
    public async Task Client_RetriesNetworkFailures()
    {
        var calls = 0;
        var handler = new FakeHandler(() => { calls++; throw new HttpRequestException("offline"); }, () => AudioResponse(4));
        var pcm = await NewClient(handler).SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") });
        Assert.Equal(new byte[] { 4 }, pcm);
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task Client_DoesNotRetryClientErrorsAndExplainsBadKeys()
    {
        var handler = new FakeHandler(() => Json(HttpStatusCode.BadRequest, "{\"error\":{\"code\":400,\"message\":\"API key not valid. Please pass a valid API key.\",\"status\":\"INVALID_ARGUMENT\"}}"));

        var ex = await Assert.ThrowsAsync<GeminiApiException>(() =>
            NewClient(handler).SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") }));

        Assert.Equal(HttpStatusCode.BadRequest, ex.StatusCode);
        Assert.True(ex.IsFatal);
        Assert.Contains("API key", ex.Message);
        Assert.Single(handler.Bodies);
    }

    [Fact]
    public async Task Client_FallsBackToAnotherModelWhenNotFound()
    {
        var handler = new FakeHandler(
            () => Json(HttpStatusCode.NotFound, "{\"error\":{\"message\":\"model not found\",\"status\":\"NOT_FOUND\"}}"),
            () => AudioResponse(3));
        var client = NewClient(handler, "gemini-3.8-flash-tts");
        var group = SmartGrouper.Group(ScriptParser.Parse("A: hi"))[0];

        var pcm = await client.SynthesizeAsync(group, Array.Empty<Character>());

        Assert.Equal(new byte[] { 3 }, pcm);
        Assert.Contains("gemini-3.8-flash-lite-tts", handler.Urls[1]);
        Assert.Equal("gemini-3.8-flash-lite-tts", client.ActiveModel);
    }

    [Fact]
    public void WavAudio_WrapsMergesAndReadsPcmThroughExtraChunks()
    {
        var wav = WavAudio.WrapPcm(new byte[100]);
        Assert.Equal("RIFF", Encoding.ASCII.GetString(wav, 0, 4));
        Assert.Equal(144, wav.Length);
        Assert.Equal(100, WavAudio.ReadPcm(wav).Length);

        var merged = WavAudio.Merge(new[] { wav, wav }, 0.1);
        Assert.Equal(WavAudio.HeaderSize + 100 + 4800 + 100, merged.Length);

        // A WAV with an extra LIST chunk before "data" must not leak header bytes into the audio.
        var list = Encoding.ASCII.GetBytes("LIST").Concat(BitConverter.GetBytes(4)).Concat(new byte[] { 9, 9, 9, 9 });
        var withList = wav.Take(36).Concat(list).Concat(wav.Skip(36)).ToArray();
        Assert.Equal(100, WavAudio.ReadPcm(withList).Length);
    }

    [Fact]
    public void WavAudio_NormalizePeakScalesToTarget()
    {
        var pcm = new byte[4];
        BitConverter.GetBytes((short)8000).CopyTo(pcm, 0);
        BitConverter.GetBytes((short)-4000).CopyTo(pcm, 2);
        var result = WavAudio.NormalizePeak(pcm, -1.0);
        var first = BitConverter.ToInt16(result, 0);
        Assert.InRange(first, 29000, 29300);
        Assert.InRange(BitConverter.ToInt16(result, 2), -14650, -14500);
    }

    [Fact]
    public async Task Queue_RunsSequentiallyAndContinuesAfterFailure()
    {
        var groups = Enumerable.Range(0, 3).Select(i => new SegmentGroup(i, new[] { "A" }, "t" + i)).ToList();
        var active = 0;
        var maxActive = 0;
        var persisted = new List<int>();

        var results = await new GenerationQueue().RunAsync(groups, async (g, ct) =>
        {
            maxActive = Math.Max(maxActive, Interlocked.Increment(ref active));
            await Task.Delay(5, ct);
            Interlocked.Decrement(ref active);
            if (g.Position == 1) throw new InvalidOperationException("boom");
            return new byte[] { (byte)g.Position };
        }, null, default, r => { persisted.Add(r.Position); return Task.CompletedTask; });

        Assert.Equal(1, maxActive);
        Assert.Equal(new[] { SegmentStatus.Done, SegmentStatus.Failed, SegmentStatus.Done }, results.Select(r => r.Status));
        Assert.Equal("boom", results[1].Error);
        Assert.Equal(new[] { 0, 1, 2 }, persisted); // every result is handed over immediately
    }

    [Fact]
    public async Task Queue_StopsAfterFatalError()
    {
        var groups = Enumerable.Range(0, 3).Select(i => new SegmentGroup(i, new[] { "A" }, "t")).ToList();
        var calls = 0;
        var results = await new GenerationQueue().RunAsync(groups, (g, ct) =>
        {
            calls++;
            throw new GeminiApiException("bad key", HttpStatusCode.Forbidden, fatal: true);
        });
        Assert.Equal(1, calls);
        Assert.True(results[0].Fatal);
    }

    [Fact]
    public async Task Queue_StopsWhenCancelled()
    {
        var groups = Enumerable.Range(0, 3).Select(i => new SegmentGroup(i, new[] { "A" }, "t")).ToList();
        using var cts = new CancellationTokenSource();

        var results = await new GenerationQueue().RunAsync(groups, (g, ct) =>
        {
            cts.Cancel();
            return Task.FromResult(new byte[] { 1 });
        }, null, cts.Token);

        Assert.Single(results);
        Assert.Equal(SegmentStatus.Done, results[0].Status);
    }

    [Fact]
    public void Ffmpeg_BuildsMp3Arguments()
    {
        var args = FfmpegAudioProcessor.BuildArguments("in.wav", "out.mp3");
        Assert.Contains("libmp3lame", args);
        Assert.Equal("out.mp3", args[^1]);
        Assert.Contains("-af", args);
        Assert.DoesNotContain("-af", FfmpegAudioProcessor.BuildArguments("in.wav", "out.mp3", normalize: false));
    }

    [Fact]
    public void Database_StoresCharactersStoriesSegmentsAndSettings()
    {
        var path = Path.Combine(Path.GetTempPath(), $"gse-test-{Guid.NewGuid():N}.db");
        try
        {
            var db = new StoryDatabase(path);

            db.UpsertCharacter("Mara", "Leda", "warmly");
            db.UpsertCharacter("mara", "Kore", null); // case-insensitive upsert
            var characters = db.GetCharacters();
            Assert.Single(characters);
            Assert.Equal("Kore", characters[0].Voice);
            Assert.Null(characters[0].Style);

            var groups = SmartGrouper.Group(ScriptParser.Parse("Mara: hi\nTobias: hello"));
            var storyId = db.SaveStory("Test", "Mara: hi\nTobias: hello", groups, 900);
            var segments = db.GetSegments(storyId);
            Assert.Single(segments);
            Assert.Equal(SegmentStatus.Pending, segments[0].Status);
            Assert.Equal(900, db.GetStory(storyId)!.MaxChars);

            db.UpdateSegment(segments[0].Id, SegmentStatus.Done, "a.wav", null, "sig1");
            var updated = db.GetSegments(storyId)[0];
            Assert.Equal(SegmentStatus.Done, updated.Status);
            Assert.Equal("sig1", updated.VoiceSig);
            Assert.Equal(groups[0].ContentKey, updated.ContentKey);

            // Editing the script replaces the segments but can carry state over.
            var edited = SmartGrouper.Group(ScriptParser.Parse("Mara: hi\nTobias: hello\nMara: more"));
            var states = new[] { new SegmentSnapshot(edited[0].ContentKey, SegmentStatus.Done, "b.wav", "s2") };
            var ids = db.ReplaceSegments(storyId, edited, states);
            Assert.Single(ids);
            Assert.Equal("b.wav", db.GetSegments(storyId)[0].AudioPath);
            db.UpdateStory(storyId, "Renamed", "new script", 1200);
            Assert.Equal("Renamed", db.GetStory(storyId)!.Title);

            db.SetSetting("model", "x");
            db.SetSetting("model", "y");
            Assert.Equal("y", db.GetSetting("model"));
            Assert.Null(db.GetSetting("missing"));

            // Segments left "generating" by a crash are recovered when the database is opened again.
            db.UpdateSegment(ids[0], SegmentStatus.Generating, null, null);
            var reopened = new StoryDatabase(path);
            Assert.Equal(SegmentStatus.Pending, reopened.GetSegments(storyId)[0].Status);

            Assert.Single(reopened.GetStories());
            reopened.DeleteStory(storyId);
            Assert.Empty(reopened.GetStories());
            Assert.Empty(reopened.GetSegments(storyId));
        }
        finally
        {
            foreach (var f in Directory.GetFiles(Path.GetTempPath(), Path.GetFileName(path) + "*"))
            {
                try { File.Delete(f); } catch (IOException) { }
            }
        }
    }
}
