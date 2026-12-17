using System.Net;
using System.Text;
using System.Text.Json;

namespace GeminiStoryEngine.Core;

public static class ElevenLabsModels
{
    public const string Default = "eleven_multilingual_v2";

    public static IReadOnlyList<string> Suggestions { get; } = new[]
    {
        "eleven_multilingual_v2", "eleven_flash_v2_5", "eleven_turbo_v2_5", "eleven_v3",
    };
}

/// <summary>REST client for ElevenLabs. Returns 24 kHz 16-bit mono PCM and lists the account's voices.</summary>
public sealed class ElevenLabsClient
{
    private const string Root = "https://api.elevenlabs.io";
    private const int MaxChars = 4500;

    private readonly HttpClient _http;
    private readonly string _apiKey;

    public string Model { get; }
    public RetryPolicy Retry { get; } = new();

    public ElevenLabsClient(HttpClient http, string apiKey, string? model = null)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) throw new ArgumentException("API key is required.", nameof(apiKey));
        _http = http;
        _apiKey = apiKey.Trim();
        Model = string.IsNullOrWhiteSpace(model) ? ElevenLabsModels.Default : model.Trim();
    }

    public async Task<byte[]> SynthesizeAsync(string text, string voiceId, string? style, CancellationToken ct = default)
    {
        var chunks = TextChunker.Split(text, MaxChars);
        if (chunks.Count == 0) throw new GeminiApiException("There is no text to speak.");

        var parts = new List<byte[]>();
        foreach (var chunk in chunks)
        {
            var json = BuildRequestJson(Model, chunk);
            var url = $"{Root}/v1/text-to-speech/{Uri.EscapeDataString(voiceId)}?output_format=pcm_24000";
            parts.Add(await ProviderHttp.SendForBytesAsync(_http, () => Create(HttpMethod.Post, url, json), CreateError, Retry, ct).ConfigureAwait(false));
        }
        return parts.Count == 1 ? parts[0] : WavAudio.MergePcm(parts, 0.15);
    }

    public static string BuildRequestJson(string model, string text) =>
        JsonSerializer.Serialize(new Dictionary<string, object> { ["text"] = text, ["model_id"] = model });

    /// <summary>Loads every voice available to the key (premade, cloned, saved library voices).</summary>
    public async Task<IReadOnlyList<VoiceOption>> ListVoicesAsync(CancellationToken ct = default)
    {
        var policy = new RetryPolicy { MaxAttempts = 2, RetryBaseDelay = TimeSpan.FromSeconds(1) };
        var voices = new List<VoiceOption>();
        string? token = null;
        try
        {
            for (var page = 0; page < 30; page++)
            {
                var url = $"{Root}/v2/voices?page_size=100" + (token == null ? "" : "&next_page_token=" + Uri.EscapeDataString(token));
                var bytes = await ProviderHttp.SendForBytesAsync(_http, () => Create(HttpMethod.Get, url, null), CreateError, policy, ct).ConfigureAwait(false);
                voices.AddRange(ParseVoices(Encoding.UTF8.GetString(bytes), out var more, out token));
                if (!more || string.IsNullOrEmpty(token)) break;
            }
            return voices;
        }
        catch (GeminiApiException e) when (!e.IsFatal && e.StatusCode is not HttpStatusCode.Unauthorized && voices.Count == 0)
        {
            // Older accounts / API versions: fall back to the classic endpoint.
            var bytes = await ProviderHttp.SendForBytesAsync(_http, () => Create(HttpMethod.Get, Root + "/v1/voices", null), CreateError, policy, ct).ConfigureAwait(false);
            return ParseVoices(Encoding.UTF8.GetString(bytes), out _, out _);
        }
    }

    public static IReadOnlyList<VoiceOption> ParseVoices(string json, out bool hasMore, out string? nextToken)
    {
        hasMore = false;
        nextToken = null;
        var list = new List<VoiceOption>();
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;
        if (root.TryGetProperty("has_more", out var hm) && hm.ValueKind == JsonValueKind.True) hasMore = true;
        if (root.TryGetProperty("next_page_token", out var nt) && nt.ValueKind == JsonValueKind.String) nextToken = nt.GetString();
        if (!root.TryGetProperty("voices", out var voices) || voices.ValueKind != JsonValueKind.Array) return list;

        foreach (var v in voices.EnumerateArray())
        {
            var id = v.TryGetProperty("voice_id", out var idEl) ? idEl.GetString() : null;
            var name = v.TryGetProperty("name", out var nameEl) ? nameEl.GetString() : null;
            if (string.IsNullOrEmpty(id) || string.IsNullOrEmpty(name)) continue;

            var gender = VoiceGender.Unknown;
            var traits = new List<string>();
            if (v.TryGetProperty("labels", out var labels) && labels.ValueKind == JsonValueKind.Object)
            {
                string? Label(string key) => labels.TryGetProperty(key, out var l) && l.ValueKind == JsonValueKind.String ? l.GetString() : null;
                var g = Label("gender");
                if (string.Equals(g, "female", StringComparison.OrdinalIgnoreCase)) gender = VoiceGender.Female;
                else if (string.Equals(g, "male", StringComparison.OrdinalIgnoreCase)) gender = VoiceGender.Male;
                foreach (var key in new[] { "descriptive", "description", "accent", "age", "use_case" })
                {
                    var value = Label(key);
                    if (!string.IsNullOrWhiteSpace(value) && !traits.Contains(value, StringComparer.OrdinalIgnoreCase)) traits.Add(value);
                }
            }
            if (traits.Count == 0 && v.TryGetProperty("category", out var cat) && cat.ValueKind == JsonValueKind.String) traits.Add(cat.GetString()!);

            list.Add(new VoiceOption
            {
                Id = VoiceIds.Eleven(id),
                Provider = TtsProvider.ElevenLabs,
                Name = name,
                Detail = string.Join(", ", traits.Take(3)),
                Gender = gender,
            });
        }
        return list;
    }

    private HttpRequestMessage Create(HttpMethod method, string url, string? json)
    {
        var request = new HttpRequestMessage(method, url);
        request.Headers.TryAddWithoutValidation("xi-api-key", _apiKey);
        if (json != null) request.Content = new StringContent(json, Encoding.UTF8, "application/json");
        return request;
    }

    public static GeminiApiException CreateError(HttpStatusCode status, string body, TimeSpan? retryAfterHeader)
    {
        var detail = ProviderHttp.Shorten(ProviderHttp.ExtractMessage(body));
        var code = (int)status;
        if (body.Contains("quota_exceeded", StringComparison.OrdinalIgnoreCase))
        {
            return new GeminiApiException($"The ElevenLabs character quota of this key is used up. {detail}", status, fatal: true);
        }
        if (status == HttpStatusCode.TooManyRequests)
        {
            return new GeminiApiException($"ElevenLabs is busy or rate limited (HTTP 429). {detail}", status, retryable: true, retryAfter: retryAfterHeader);
        }
        if (code >= 500) return new GeminiApiException($"ElevenLabs had an internal error (HTTP {code}). {detail}", status, retryable: true, retryAfter: retryAfterHeader);
        if (status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden)
        {
            return new GeminiApiException($"The ElevenLabs API key was rejected (HTTP {code}). Make sure the key has the Text to Speech and Voices permissions. {detail}", status, fatal: true);
        }
        if ((int)status == 402)
        {
            return new GeminiApiException($"ElevenLabs says this voice needs a paid plan (HTTP 402). Pick another voice. {detail}", status);
        }
        return new GeminiApiException($"ElevenLabs error {code}: {detail}", status);
    }
}
