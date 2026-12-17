using System.Net;
using System.Text;
using GeminiStoryEngine.Core;
using Xunit;

namespace GeminiStoryEngine.Tests;

public class ProviderTests
{
    private sealed class RoutingHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, string, HttpResponseMessage> _respond;
        public List<(string Url, string Key, string Body)> Calls { get; } = new();

        public RoutingHandler(Func<HttpRequestMessage, string, HttpResponseMessage> respond) => _respond = respond;

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content == null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            var key = request.Headers.TryGetValues("x-goog-api-key", out var g) ? g.First()
                : request.Headers.TryGetValues("Authorization", out var a) ? a.First()
                : request.Headers.TryGetValues("xi-api-key", out var x) ? x.First() : "";
            Calls.Add((request.RequestUri!.ToString(), key, body));
            return _respond(request, key);
        }
    }

    private static HttpResponseMessage GeminiAudio(params byte[] audio) => new(HttpStatusCode.OK)
    {
        Content = new StringContent(
            "{\"candidates\":[{\"content\":{\"parts\":[{\"inlineData\":{\"mimeType\":\"audio/L16;rate=24000\",\"data\":\"" +
            Convert.ToBase64String(audio) + "\"}}]}}]}", Encoding.UTF8, "application/json"),
    };

    private static HttpResponseMessage Raw(params byte[] audio) => new(HttpStatusCode.OK) { Content = new ByteArrayContent(audio) };

    private static HttpResponseMessage Error(HttpStatusCode code, string body) =>
        new(code) { Content = new StringContent(body, Encoding.UTF8, "application/json") };

    private static ApiAccount Acc(TtsProvider p, string key, string label = "") => new() { Provider = p, Key = key, Label = label };

    [Fact]
    public void VoiceIds_DetectProviderAndNativeName()
    {
        Assert.Equal(TtsProvider.Gemini, VoiceIds.ProviderOf("Kore"));
        Assert.Equal(TtsProvider.OpenAI, VoiceIds.ProviderOf("openai:coral"));
        Assert.Equal(TtsProvider.ElevenLabs, VoiceIds.ProviderOf("eleven:abc123"));
        Assert.Equal("coral", VoiceIds.NativeName("openai:coral"));
        Assert.Equal("abc123", VoiceIds.NativeName("eleven:abc123"));
        Assert.Equal("Kore", VoiceIds.NativeName("Kore"));
    }

    [Fact]
    public void Registry_KeepsProvidersGroupedAndEnsuresUnknownVoices()
    {
        var registry = new VoiceRegistry();
        Assert.Equal(30, registry.Options.Count);

        registry.AddVoices(ElevenLabsClient.ParseVoices("{\"voices\":[{\"voice_id\":\"v1\",\"name\":\"Rachel\"}]}", out _, out _));
        registry.AddVoices(OpenAiVoices.All);

        var providers = registry.Options.Select(o => (int)o.Provider).ToList();
        Assert.Equal(providers.OrderBy(p => p).ToList(), providers);
        Assert.Equal(13, registry.Options.Count(o => o.Provider == TtsProvider.OpenAI));

        var placeholder = registry.Ensure("eleven:zzz");
        Assert.Same(placeholder, registry.Find("eleven:zzz"));
        registry.AddVoices(new[] { new VoiceOption { Id = "eleven:zzz", Provider = TtsProvider.ElevenLabs, Name = "Real" } });
        Assert.Equal("Real", registry.Find("eleven:zzz")!.Name);
    }

    [Fact]
    public void OpenAiRequest_UsesPcmAndOnlySendsInstructionsToGpt4oModels()
    {
        var withStyle = OpenAiTtsClient.BuildRequestJson("gpt-4o-mini-tts", "coral", "Hi", "warmly");
        Assert.Contains("\"response_format\":\"pcm\"", withStyle);
        Assert.Contains("instructions", withStyle);

        var legacy = OpenAiTtsClient.BuildRequestJson("tts-1", "alloy", "Hi", "warmly");
        Assert.DoesNotContain("instructions", legacy);
    }

    [Fact]
    public void ElevenLabs_ParsesVoicesWithLabels()
    {
        const string json = "{\"has_more\":true,\"next_page_token\":\"t2\",\"voices\":[" +
            "{\"voice_id\":\"abc\",\"name\":\"Rachel\",\"category\":\"premade\",\"labels\":{\"gender\":\"female\",\"accent\":\"american\",\"descriptive\":\"calm\"}}," +
            "{\"voice_id\":\"def\",\"name\":\"Clone\",\"category\":\"cloned\"}]}";
        var voices = ElevenLabsClient.ParseVoices(json, out var more, out var token);

        Assert.True(more);
        Assert.Equal("t2", token);
        Assert.Equal(2, voices.Count);
        Assert.Equal("eleven:abc", voices[0].Id);
        Assert.Equal(VoiceGender.Female, voices[0].Gender);
        Assert.Contains("calm", voices[0].Detail);
        Assert.Equal("cloned", voices[1].Detail);
    }

    [Fact]
    public void TextChunker_SplitsAtSentencesAndKeepsAllText()
    {
        var text = string.Join(" ", Enumerable.Range(1, 40).Select(i => $"Sentence number {i} is here."));
        var chunks = TextChunker.Split(text, 200);

        Assert.All(chunks, c => Assert.True(c.Length <= 200));
        Assert.True(chunks.Count > 1);
        Assert.Equal(text, string.Join(" ", chunks));
        Assert.Empty(TextChunker.Split("   ", 100));
    }

    [Fact]
    public async Task Router_SwitchesToNextGeminiKeyWhenTheFirstIsOutOfQuota()
    {
        var handler = new RoutingHandler((_, key) => key == "key-A"
            ? Error(HttpStatusCode.TooManyRequests, "{\"error\":{\"message\":\"Quota exceeded for metric ...PerDay\"}}")
            : GeminiAudio(9, 9, 9, 9));
        var notices = new List<string>();
        var router = new TtsRouter(new HttpClient(handler),
            new[] { Acc(TtsProvider.Gemini, "key-A", "A"), Acc(TtsProvider.Gemini, "key-B", "B") })
        { Notice = notices.Add, RetryBaseDelay = TimeSpan.Zero };

        var first = await router.SynthesizeTextAsync("Hello", "Kore");
        var second = await router.SynthesizeTextAsync("Again", "Kore");

        Assert.Equal(new byte[] { 9, 9, 9, 9 }, first);
        Assert.Equal(new byte[] { 9, 9, 9, 9 }, second);
        Assert.Contains(notices, n => n.Contains("switching to “B”"));
        // key A is only tried once; the second request goes straight to key B
        Assert.Single(handler.Calls, c => c.Key == "key-A");
        Assert.Equal(2, handler.Calls.Count(c => c.Key == "key-B"));
    }

    [Fact]
    public async Task Router_WithASingleKeyStillSurfacesTheQuotaError()
    {
        var handler = new RoutingHandler((_, _) => Error(HttpStatusCode.TooManyRequests, "{\"error\":{\"message\":\"limit PerDay\"}}"));
        var router = new TtsRouter(new HttpClient(handler), new[] { Acc(TtsProvider.Gemini, "only") }) { RetryBaseDelay = TimeSpan.Zero };

        var ex = await Assert.ThrowsAsync<GeminiApiException>(() => router.SynthesizeTextAsync("Hi", "Kore"));
        Assert.True(ex.IsFatal);
    }

    [Fact]
    public async Task Router_AllKeysRejected_ThrowsFatalError()
    {
        var handler = new RoutingHandler((_, _) => Error(HttpStatusCode.Forbidden, "{\"error\":{\"message\":\"API key not valid\"}}"));
        var router = new TtsRouter(new HttpClient(handler),
            new[] { Acc(TtsProvider.Gemini, "a"), Acc(TtsProvider.Gemini, "b") }) { RetryBaseDelay = TimeSpan.Zero };

        var ex = await Assert.ThrowsAsync<GeminiApiException>(() => router.SynthesizeTextAsync("Hi", "Kore"));
        Assert.True(ex.IsFatal);
        Assert.Equal(2, handler.Calls.Count);
    }

    [Fact]
    public async Task Router_DisabledKeysAreIgnored()
    {
        var handler = new RoutingHandler((_, _) => GeminiAudio(1, 2));
        var off = Acc(TtsProvider.Gemini, "off");
        off.Enabled = false;
        var router = new TtsRouter(new HttpClient(handler), new[] { off, Acc(TtsProvider.Gemini, "on") });

        await router.SynthesizeTextAsync("Hi", "Kore");
        Assert.All(handler.Calls, c => Assert.Equal("on", c.Key));
    }

    [Fact]
    public async Task Router_MixedGroupGoesTurnByTurnToTheRightProviders()
    {
        var handler = new RoutingHandler((request, _) =>
            request.RequestUri!.Host.Contains("openai") ? Raw(1, 1, 1, 1)
            : request.RequestUri.Host.Contains("elevenlabs") ? Raw(2, 2, 2, 2)
            : GeminiAudio(3, 3, 3, 3));
        var router = new TtsRouter(new HttpClient(handler), new[]
        {
            Acc(TtsProvider.Gemini, "g"), Acc(TtsProvider.OpenAI, "o"), Acc(TtsProvider.ElevenLabs, "e"),
        });

        var lines = new[]
        {
            new ScriptLine("Anna", "Hello there."),
            new ScriptLine("Ben", "Hi Anna."),
            new ScriptLine("Cara", "Good evening."),
        };
        var group = new SegmentGroup(0, new[] { "Anna", "Ben", "Cara" }, "Anna: Hello there.\nBen: Hi Anna.\nCara: Good evening.") { Lines = lines };
        var library = new[]
        {
            new Character { Name = "Anna", Voice = "Kore" },
            new Character { Name = "Ben", Voice = "openai:coral" },
            new Character { Name = "Cara", Voice = "eleven:voice42" },
        };

        var pcm = await router.SynthesizeAsync(group, library);

        Assert.Equal(3, handler.Calls.Count);
        Assert.Contains("generativelanguage", handler.Calls[0].Url);
        Assert.Contains("api.openai.com/v1/audio/speech", handler.Calls[1].Url);
        Assert.Contains("\"voice\":\"coral\"", handler.Calls[1].Body);
        Assert.Contains("/v1/text-to-speech/voice42?output_format=pcm_24000", handler.Calls[2].Url);
        Assert.True(pcm.Length > 12); // three clips plus the pauses between them
    }

    [Fact]
    public async Task Router_ReportsMissingProviderKeys()
    {
        var router = new TtsRouter(new HttpClient(new RoutingHandler((_, _) => GeminiAudio(1, 2))), new[] { Acc(TtsProvider.Gemini, "g") });

        Assert.Equal(new[] { TtsProvider.OpenAI }, router.MissingProviders(new[] { "Kore", "openai:alloy" }));
        var ex = await Assert.ThrowsAsync<GeminiApiException>(() => router.SynthesizeTextAsync("Hi", "openai:alloy"));
        Assert.True(ex.IsFatal);
        Assert.Contains("OpenAI", ex.Message);
    }
}
