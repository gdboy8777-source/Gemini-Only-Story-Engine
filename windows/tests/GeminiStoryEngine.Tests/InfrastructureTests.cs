using System.Net;
using System.Text;
using GeminiStoryEngine.Core;
using GeminiStoryEngine.Core.Data;
using Xunit;

namespace GeminiStoryEngine.Tests;

public class InfrastructureTests
{
    private sealed class FakeHandler : HttpMessageHandler
    {
        private readonly Queue<Func<HttpResponseMessage>> _responses;
        public List<string> Bodies { get; } = new();
        public List<string?> ApiKeys { get; } = new();

        public FakeHandler(params Func<HttpResponseMessage>[] responses)
        {
            _responses = new Queue<Func<HttpResponseMessage>>(responses);
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Bodies.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            ApiKeys.Add(request.Headers.TryGetValues("x-goog-api-key", out var v) ? v.First() : null);
            return _responses.Dequeue()();
        }
    }

    private static HttpResponseMessage AudioResponse(params byte[] pcm) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(
            "{\"candidates\":[{\"content\":{\"parts\":[{\"inlineData\":{\"mimeType\":\"audio/L16;rate=24000\",\"data\":\""
            + Convert.ToBase64String(pcm) + "\"}}]}}]}",
            Encoding.UTF8, "application/json"),
    };

    [Fact]
    public async Task Client_ReturnsPcmAndSendsSingleSpeakerConfig()
    {
        var handler = new FakeHandler(() => AudioResponse(1, 2, 3, 4));
        var client = new GeminiTtsClient(new HttpClient(handler), "test-key");

        var pcm = await client.SynthesizeAsync("hello", new[] { new VoiceAssignment("Mara", "Leda") });

        Assert.Equal(new byte[] { 1, 2, 3, 4 }, pcm);
        Assert.Equal("test-key", handler.ApiKeys[0]);
        Assert.Contains("\"voiceName\":\"Leda\"", handler.Bodies[0]);
        Assert.DoesNotContain("multiSpeakerVoiceConfig", handler.Bodies[0]);
        Assert.Contains("\"responseModalities\":[\"AUDIO\"]", handler.Bodies[0]);
    }

    [Fact]
    public async Task Client_SendsMultiSpeakerConfig()
    {
        var handler = new FakeHandler(() => AudioResponse(9, 9));
        var client = new GeminiTtsClient(new HttpClient(handler), "k");

        await client.SynthesizeAsync("A: hi\nB: yo", new[] { new VoiceAssignment("A", "Kore"), new VoiceAssignment("B", "Puck") });

        Assert.Contains("multiSpeakerVoiceConfig", handler.Bodies[0]);
        Assert.Contains("\"speaker\":\"B\"", handler.Bodies[0]);
    }

    [Fact]
    public async Task Client_RetriesOnRateLimit()
    {
        var handler = new FakeHandler(
            () => new HttpResponseMessage(HttpStatusCode.TooManyRequests) { Content = new StringContent("slow down") },
            () => AudioResponse(7));
        var client = new GeminiTtsClient(new HttpClient(handler), "k") { RetryBaseDelay = TimeSpan.Zero };

        var pcm = await client.SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") });

        Assert.Equal(new byte[] { 7 }, pcm);
        Assert.Equal(2, handler.Bodies.Count);
    }

    [Fact]
    public async Task Client_DoesNotRetryClientErrors()
    {
        var handler = new FakeHandler(() => new HttpResponseMessage(HttpStatusCode.BadRequest) { Content = new StringContent("bad") });
        var client = new GeminiTtsClient(new HttpClient(handler), "k") { RetryBaseDelay = TimeSpan.Zero };

        var ex = await Assert.ThrowsAsync<GeminiApiException>(() =>
            client.SynthesizeAsync("x", new[] { new VoiceAssignment("A", "Kore") }));

        Assert.Equal(HttpStatusCode.BadRequest, ex.StatusCode);
        Assert.Single(handler.Bodies);
    }

    [Fact]
    public void WavAudio_WrapsAndMerges()
    {
        var wav = WavAudio.WrapPcm(new byte[100]);
        Assert.Equal("RIFF", Encoding.ASCII.GetString(wav, 0, 4));
        Assert.Equal(144, wav.Length);

        var merged = WavAudio.Merge(new[] { wav, wav }, 0.1);
        Assert.Equal(WavAudio.HeaderSize + 100 + 4800 + 100, merged.Length);
    }

    [Fact]
    public async Task Queue_RunsSequentiallyAndContinuesAfterFailure()
    {
        var groups = Enumerable.Range(0, 3).Select(i => new SegmentGroup(i, new[] { "A" }, "t" + i)).ToList();
        var active = 0;
        var maxActive = 0;

        var results = await new GenerationQueue().RunAsync(groups, async (g, ct) =>
        {
            maxActive = Math.Max(maxActive, Interlocked.Increment(ref active));
            await Task.Delay(5, ct);
            Interlocked.Decrement(ref active);
            if (g.Position == 1) throw new InvalidOperationException("boom");
            return new byte[] { (byte)g.Position };
        });

        Assert.Equal(1, maxActive);
        Assert.Equal(new[] { SegmentStatus.Done, SegmentStatus.Failed, SegmentStatus.Done }, results.Select(r => r.Status));
        Assert.Equal("boom", results[1].Error);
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
    public void Database_StoresCharactersStoriesAndSegments()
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
            var storyId = db.SaveStory("Test", "Mara: hi\nTobias: hello", groups);
            var segments = db.GetSegments(storyId);
            Assert.Single(segments);
            Assert.Equal(SegmentStatus.Pending, segments[0].Status);

            db.UpdateSegment(segments[0].Id, SegmentStatus.Done, "a.wav", null);
            Assert.Equal(SegmentStatus.Done, db.GetSegments(storyId)[0].Status);
            Assert.Single(db.GetStories());

            db.DeleteStory(storyId);
            Assert.Empty(db.GetSegments(storyId));
        }
        finally
        {
            if (File.Exists(path)) File.Delete(path);
        }
    }
}
