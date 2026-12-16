using System.Net;
using System.Text;
using System.Text.Json;

namespace GeminiStoryEngine.Core;

public sealed class GeminiApiException : Exception
{
    public HttpStatusCode? StatusCode { get; }

    public GeminiApiException(string message, HttpStatusCode? statusCode = null) : base(message)
    {
        StatusCode = statusCode;
    }
}

/// <summary>Builds the text prompt sent to Gemini TTS for a group of speakers.</summary>
public static class PromptBuilder
{
    public static string Build(IReadOnlyList<string> speakers, string text, IEnumerable<Character> library)
    {
        var characters = library.ToList();
        string? StyleOf(string name) => characters
            .FirstOrDefault(c => c.Name.Equals(name, StringComparison.OrdinalIgnoreCase))?.Style?.Trim();

        if (speakers.Count == 1)
        {
            var style = StyleOf(speakers[0]);
            return string.IsNullOrEmpty(style) ? text : $"Say {style}:\n\n{text}";
        }

        var styled = speakers.Where(s => !string.IsNullOrEmpty(StyleOf(s))).ToList();
        if (styled.Count > 0)
        {
            var directions = string.Join(", and ", styled.Select(s => $"{s} sound {StyleOf(s)}"));
            return $"Make {directions}:\n\n{text}";
        }
        return $"TTS the following conversation between {string.Join(" and ", speakers)}:\n\n{text}";
    }

    public static IReadOnlyList<VoiceAssignment> ResolveVoices(IEnumerable<string> speakers, IEnumerable<Character> library)
    {
        var characters = library.ToList();
        return speakers.Select(s => new VoiceAssignment(
            s,
            characters.FirstOrDefault(c => c.Name.Equals(s, StringComparison.OrdinalIgnoreCase))?.Voice ?? "Kore")).ToList();
    }
}

/// <summary>Minimal REST client for Gemini text-to-speech. Returns 24 kHz 16-bit mono PCM.</summary>
public sealed class GeminiTtsClient
{
    public const string DefaultModel = "gemini-2.5-flash-preview-tts";
    private const string ApiRoot = "https://generativelanguage.googleapis.com/v1beta/models";

    private readonly HttpClient _http;
    private readonly string _apiKey;
    private readonly string _model;

    public int MaxAttempts { get; set; } = 4;
    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromSeconds(1.5);

    public GeminiTtsClient(HttpClient http, string apiKey, string model = DefaultModel)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) throw new ArgumentException("API key is required.", nameof(apiKey));
        _http = http;
        _apiKey = apiKey;
        _model = model;
    }

    public async Task<byte[]> SynthesizeAsync(
        string prompt,
        IReadOnlyList<VoiceAssignment> voices,
        CancellationToken cancellationToken = default)
    {
        var json = BuildRequestJson(prompt, voices);
        GeminiApiException? last = null;

        for (var attempt = 0; attempt < MaxAttempts; attempt++)
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, $"{ApiRoot}/{_model}:generateContent")
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json"),
            };
            request.Headers.Add("x-goog-api-key", _apiKey);

            using var response = await _http.SendAsync(request, cancellationToken).ConfigureAwait(false);
            var body = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);

            if (response.IsSuccessStatusCode) return ExtractPcm(body);

            var snippet = body.Length > 300 ? body[..300] : body;
            last = new GeminiApiException($"Gemini API {(int)response.StatusCode}: {snippet}", response.StatusCode);
            var retryable = response.StatusCode == HttpStatusCode.TooManyRequests || (int)response.StatusCode >= 500;
            if (!retryable) break;
            if (attempt < MaxAttempts - 1)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(RetryBaseDelay.TotalMilliseconds * Math.Pow(2, attempt)), cancellationToken)
                    .ConfigureAwait(false);
            }
        }
        throw last ?? new GeminiApiException("Unknown Gemini error.");
    }

    public static string BuildRequestJson(string prompt, IReadOnlyList<VoiceAssignment> voices)
    {
        object speechConfig = voices.Count == 1
            ? new { voiceConfig = new { prebuiltVoiceConfig = new { voiceName = voices[0].Voice } } }
            : new
            {
                multiSpeakerVoiceConfig = new
                {
                    speakerVoiceConfigs = voices.Select(v => new
                    {
                        speaker = v.Speaker,
                        voiceConfig = new { prebuiltVoiceConfig = new { voiceName = v.Voice } },
                    }).ToArray(),
                },
            };

        var payload = new
        {
            contents = new[] { new { parts = new[] { new { text = prompt } } } },
            generationConfig = new
            {
                responseModalities = new[] { "AUDIO" },
                speechConfig,
            },
        };
        return JsonSerializer.Serialize(payload);
    }

    public static byte[] ExtractPcm(string responseJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(responseJson);
            var data = doc.RootElement
                .GetProperty("candidates")[0]
                .GetProperty("content")
                .GetProperty("parts")[0]
                .GetProperty("inlineData")
                .GetProperty("data")
                .GetString();
            if (string.IsNullOrEmpty(data)) throw new GeminiApiException("Gemini returned no audio data.");
            return Convert.FromBase64String(data);
        }
        catch (Exception e) when (e is KeyNotFoundException or InvalidOperationException or JsonException or FormatException)
        {
            throw new GeminiApiException("Gemini returned an unexpected response (no audio data).");
        }
    }
}
