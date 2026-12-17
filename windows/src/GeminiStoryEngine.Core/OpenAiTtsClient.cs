using System.Net;
using System.Text;
using System.Text.Json;

namespace GeminiStoryEngine.Core;

public static class OpenAiModels
{
    public const string Default = "gpt-4o-mini-tts";

    public static IReadOnlyList<string> Suggestions { get; } = new[] { "gpt-4o-mini-tts", "tts-1-hd", "tts-1" };
}

/// <summary>REST client for OpenAI text-to-speech. Returns 24 kHz 16-bit mono PCM.</summary>
public sealed class OpenAiTtsClient
{
    private const string SpeechUrl = "https://api.openai.com/v1/audio/speech";
    private const string ModelsUrl = "https://api.openai.com/v1/models";
    private const int MaxChars = 3800; // the API limit is 4096 characters per request

    private readonly HttpClient _http;
    private readonly string _apiKey;

    public string Model { get; }
    public RetryPolicy Retry { get; } = new();

    public OpenAiTtsClient(HttpClient http, string apiKey, string? model = null)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) throw new ArgumentException("API key is required.", nameof(apiKey));
        _http = http;
        _apiKey = apiKey.Trim();
        Model = string.IsNullOrWhiteSpace(model) ? OpenAiModels.Default : model.Trim();
    }

    public async Task<byte[]> SynthesizeAsync(string text, string voice, string? style, CancellationToken ct = default)
    {
        var chunks = TextChunker.Split(text, MaxChars);
        if (chunks.Count == 0) throw new GeminiApiException("There is no text to speak.");

        var parts = new List<byte[]>();
        foreach (var chunk in chunks)
        {
            var json = BuildRequestJson(Model, voice, chunk, style);
            parts.Add(await ProviderHttp.SendForBytesAsync(_http, () => Create(HttpMethod.Post, SpeechUrl, json), CreateError, Retry, ct).ConfigureAwait(false));
        }
        return parts.Count == 1 ? parts[0] : WavAudio.MergePcm(parts, 0.15);
    }

    /// <summary>Checks the key without spending any credit (lists models).</summary>
    public async Task TestKeyAsync(CancellationToken ct = default)
    {
        var policy = new RetryPolicy { MaxAttempts = 2, RetryBaseDelay = TimeSpan.FromSeconds(1) };
        await ProviderHttp.SendForBytesAsync(_http, () => Create(HttpMethod.Get, ModelsUrl, null), CreateError, policy, ct).ConfigureAwait(false);
    }

    private HttpRequestMessage Create(HttpMethod method, string url, string? json)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.TryAddWithoutValidation("Authorization", "Bearer " + _apiKey);
        if (json != null) request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        return request;
    }

    public static string BuildRequestJson(string model, string voice, string text, string? style)
    {
        var payload = new Dictionary<string, object>
        {
            ["model"] = model,
            ["voice"] = voice,
            ["input"] = text,
            ["response_format"] = "pcm",
        };
        // Only gpt-4o based models understand delivery instructions.
        if (!string.IsNullOrWhiteSpace(style) && model.Contains("gpt-4o", StringComparison.OrdinalIgnoreCase))
        {
            payload["instructions"] = "Voice and delivery: " + style!.Trim() + ".";
        }
        return JsonSerializer.Serialize(payload);
    }

    public static GeminiApiException CreateError(HttpStatusCode status, string body, TimeSpan? retryAfterHeader)
    {
        var detail = ProviderHttp.Shorten(ProviderHttp.ExtractMessage(body));
        var code = (int)status;
        if (status == HttpStatusCode.TooManyRequests)
        {
            if (body.Contains("insufficient_quota", StringComparison.OrdinalIgnoreCase))
            {
                return new GeminiApiException($"This OpenAI key has no credit left (HTTP 429). Add credit at platform.openai.com. {detail}", status, fatal: true);
            }
            return new GeminiApiException($"OpenAI rate limit reached (HTTP 429). {detail}", status, retryable: true, retryAfter: retryAfterHeader);
        }
        if (code >= 500) return new GeminiApiException($"OpenAI is busy (HTTP {code}). {detail}", status, retryable: true, retryAfter: retryAfterHeader);
        if (status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            return new GeminiApiException($"The OpenAI API key was rejected (HTTP {code}). {detail}", status, fatal: true);
        }
        return new GeminiApiException($"OpenAI error {code}: {detail}", status);
    }
}
