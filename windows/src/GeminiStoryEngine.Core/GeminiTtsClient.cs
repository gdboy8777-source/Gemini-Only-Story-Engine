using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GeminiStoryEngine.Core;

public sealed class GeminiApiException : Exception
{
    public HttpStatusCode? StatusCode { get; }

    /// <summary>True when trying the same request again may succeed (rate limit, server busy, network).</summary>
    public bool IsRetryable { get; }

    /// <summary>True when every further request will fail too (bad key, no permission, daily quota used up).</summary>
    public bool IsFatal { get; }

    /// <summary>Delay requested by the server (Retry-After header or retryDelay in the error body).</summary>
    public TimeSpan? RetryAfter { get; }

    public GeminiApiException(string message, HttpStatusCode? statusCode = null, bool retryable = false, bool fatal = false, TimeSpan? retryAfter = null)
        : base(message)
    {
        StatusCode = statusCode;
        IsRetryable = retryable;
        IsFatal = fatal;
        RetryAfter = retryAfter;
    }
}

public sealed record ModelInfo(string Id, string Name, string Description);

/// <summary>Known Gemini TTS models and which request format each one expects.</summary>
public static class GeminiModels
{
    public const string Default = "gemini-3.8-flash-tts";
    public const string LegacyDefault = "gemini-2.5-flash-preview-tts";

    public static IReadOnlyList<ModelInfo> Available { get; } = new[]
    {
        new ModelInfo("gemini-3.8-flash-tts", "Gemini 3.8 Flash TTS (recommended)", "Best quality, expressive acting, 130+ languages incl. Bengali."),
        new ModelInfo("gemini-3.8-flash-lite-tts", "Gemini 3.8 Flash-Lite TTS", "Faster and cheaper; good for long stories and drafts."),
        new ModelInfo("gemini-3.1-flash-tts-preview", "Gemini 3.1 Flash TTS (preview, legacy)", "Older preview model. May be retired by Google."),
        new ModelInfo("gemini-2.5-pro-preview-tts", "Gemini 2.5 Pro TTS (legacy)", "Older high-quality model. May be retired by Google."),
        new ModelInfo("gemini-2.5-flash-preview-tts", "Gemini 2.5 Flash TTS (legacy)", "Original model from v0.1. Scheduled for shutdown by Google."),
    };

    private static readonly Regex VersionRegex = new(@"gemini-(?<maj>\d+)\.(?<min>\d+)", RegexOptions.CultureInvariant);

    /// <summary>
    /// Gemini 3.8+ models take one structured "part" per turn (speech_metadata.speaker / style) and return a WAV file.
    /// Older models take a single text prompt such as "Make Mara sound warm:" and return raw PCM.
    /// </summary>
    public static bool UsesStructuredTurns(string model)
    {
        var m = VersionRegex.Match(model);
        if (!m.Success) return true; // unknown / future models follow the newest schema
        var major = int.Parse(m.Groups["maj"].Value);
        var minor = int.Parse(m.Groups["min"].Value);
        return major > 3 || (major == 3 && minor >= 8);
    }

    /// <summary>The chosen model first, then the other known models (used only when a model is reported as unavailable).</summary>
    public static IReadOnlyList<string> FallbackChain(string preferred) =>
        new[] { preferred }.Concat(Available.Select(a => a.Id).Where(id => id != preferred)).ToList();
}

/// <summary>Builds the requests sent to Gemini TTS for a group of speakers.</summary>
public static class PromptBuilder
{
    private static string? StyleOf(IReadOnlyList<Character> characters, string name) =>
        characters.FirstOrDefault(c => c.Name.Equals(name, StringComparison.OrdinalIgnoreCase))?.Style?.Trim() is { Length: > 0 } s ? s : null;

    /// <summary>Legacy (Gemini 2.5 / 3.1) single-text prompt.</summary>
    public static string Build(IReadOnlyList<string> speakers, string text, IEnumerable<Character> library)
    {
        var characters = library.ToList();

        if (speakers.Count == 1)
        {
            var style = StyleOf(characters, speakers[0]);
            return string.IsNullOrEmpty(style) ? text : $"Say {style}:\n\n{text}";
        }

        var styled = speakers.Where(s => StyleOf(characters, s) != null).ToList();
        if (styled.Count > 0)
        {
            var directions = string.Join(", and ", styled.Select(s => $"{s} sound {StyleOf(characters, s)}"));
            return $"Make {directions}:\n\n{text}";
        }
        return $"TTS the following conversation between {string.Join(" and ", speakers)}:\n\n{text}";
    }

    /// <summary>Structured turns for Gemini 3.8+: consecutive lines with the same speaker and style are merged.</summary>
    public static IReadOnlyList<SpeechTurn> BuildTurns(SegmentGroup group, IEnumerable<Character> library)
    {
        var characters = library.ToList();
        var lines = group.Lines.Count > 0
            ? group.Lines
            : new[] { new ScriptLine(group.Speakers.FirstOrDefault() ?? ScriptParser.Narrator, group.Text) };

        var turns = new List<SpeechTurn>();
        foreach (var line in lines)
        {
            var parts = new[] { StyleOf(characters, line.Speaker), string.IsNullOrWhiteSpace(line.Direction) ? null : line.Direction!.Trim() }
                .Where(p => p != null);
            var style = string.Join(", ", parts);
            var styleOrNull = style.Length == 0 ? null : style;

            if (turns.Count > 0 && turns[^1].Speaker.Equals(line.Speaker, StringComparison.OrdinalIgnoreCase) && turns[^1].Style == styleOrNull)
            {
                turns[^1] = turns[^1] with { Text = turns[^1].Text + "\n" + line.Text };
            }
            else
            {
                turns.Add(new SpeechTurn(line.Speaker, line.Text, styleOrNull));
            }
        }
        return turns;
    }

    public static IReadOnlyList<VoiceAssignment> ResolveVoices(IEnumerable<string> speakers, IEnumerable<Character> library)
    {
        var characters = library.ToList();
        return speakers.Select(s => new VoiceAssignment(
            s,
            characters.FirstOrDefault(c => c.Name.Equals(s, StringComparison.OrdinalIgnoreCase))?.Voice ?? "Kore")).ToList();
    }

    /// <summary>Changes whenever a voice or style used by the group changes, so stale audio can be detected.</summary>
    public static string Signature(SegmentGroup group, IEnumerable<Character> library)
    {
        var characters = library.ToList();
        var raw = string.Join(";", group.Speakers.Select(s =>
        {
            var c = characters.FirstOrDefault(x => x.Name.Equals(s, StringComparison.OrdinalIgnoreCase));
            return $"{s}={c?.Voice ?? "Kore"}/{c?.Style?.Trim() ?? ""}";
        }));
        var hash = System.Security.Cryptography.SHA1.HashData(Encoding.UTF8.GetBytes(raw));
        return Convert.ToHexString(hash)[..12];
    }
}

/// <summary>REST client for Gemini text-to-speech. Returns 24 kHz 16-bit mono PCM.</summary>
public sealed class GeminiTtsClient
{
    public const string DefaultModel = GeminiModels.Default;
    private const string ApiRoot = "https://generativelanguage.googleapis.com/v1beta/models";

    private readonly HttpClient _http;
    private readonly string _apiKey;

    public string Model { get; }

    /// <summary>The model that actually produced the last result (differs from <see cref="Model"/> after a fallback).</summary>
    public string ActiveModel { get; private set; }

    public int MaxAttempts { get; set; } = 5;
    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromSeconds(2);
    public TimeSpan MaxRetryDelay { get; set; } = TimeSpan.FromSeconds(90);

    /// <summary>Do not wait on a per-minute rate limit; let the caller switch to another key instead.</summary>
    public bool FailFastOnRateLimit { get; set; }

    /// <summary>When the chosen model is reported as not found (404), try the other known models.</summary>
    public bool EnableModelFallback { get; set; } = true;

    /// <summary>Human-readable notices such as "Rate limit reached – waiting 34 s".</summary>
    public Action<string>? Notice { get; set; }

    public GeminiTtsClient(HttpClient http, string apiKey, string model = DefaultModel)
    {
        if (string.IsNullOrWhiteSpace(apiKey)) throw new ArgumentException("API key is required.", nameof(apiKey));
        _http = http;
        _apiKey = apiKey.Trim();
        Model = string.IsNullOrWhiteSpace(model) ? DefaultModel : model.Trim();
        ActiveModel = Model;
    }

    /// <summary>Synthesizes one request group using the request format that matches the selected model.</summary>
    public Task<byte[]> SynthesizeAsync(SegmentGroup group, IEnumerable<Character> library, CancellationToken cancellationToken = default)
    {
        var characters = library.ToList();
        var voices = PromptBuilder.ResolveVoices(group.Speakers, characters);
        var turns = PromptBuilder.BuildTurns(group, characters);
        var legacyPrompt = PromptBuilder.Build(group.Speakers, group.Text, characters);
        return SendWithFallbackAsync(
            model => GeminiModels.UsesStructuredTurns(model)
                ? BuildStructuredRequestJson(turns, voices)
                : BuildRequestJson(legacyPrompt, voices),
            cancellationToken);
    }

    /// <summary>Synthesizes a short piece of text with one voice (voice preview / connection test).</summary>
    public Task<byte[]> SynthesizeTextAsync(string text, string voice, string? style = null, CancellationToken cancellationToken = default)
    {
        var voices = new[] { new VoiceAssignment("Speaker", voice) };
        var turns = new[] { new SpeechTurn("Speaker", text, string.IsNullOrWhiteSpace(style) ? null : style.Trim()) };
        var legacyPrompt = string.IsNullOrWhiteSpace(style) ? text : $"Say {style!.Trim()}:\n\n{text}";
        return SendWithFallbackAsync(
            model => GeminiModels.UsesStructuredTurns(model)
                ? BuildStructuredRequestJson(turns, voices)
                : BuildRequestJson(legacyPrompt, voices),
            cancellationToken);
    }

    /// <summary>Sends a ready-made prompt using the legacy request format.</summary>
    public Task<byte[]> SynthesizeAsync(string prompt, IReadOnlyList<VoiceAssignment> voices, CancellationToken cancellationToken = default) =>
        SendWithFallbackAsync(_ => BuildRequestJson(prompt, voices), cancellationToken);

    private async Task<byte[]> SendWithFallbackAsync(Func<string, string> buildJson, CancellationToken ct)
    {
        var chain = EnableModelFallback ? GeminiModels.FallbackChain(Model) : new[] { Model };
        GeminiApiException? last = null;
        for (var i = 0; i < chain.Count; i++)
        {
            try
            {
                var pcm = await SendToModelAsync(chain[i], buildJson(chain[i]), ct).ConfigureAwait(false);
                ActiveModel = chain[i];
                return pcm;
            }
            catch (GeminiApiException e) when (e.StatusCode == HttpStatusCode.NotFound && i < chain.Count - 1)
            {
                last = e;
                Notice?.Invoke($"Model {chain[i]} is not available for this key – trying {chain[i + 1]}.");
            }
        }
        throw last ?? new GeminiApiException("Unknown Gemini error.");
    }

    private async Task<byte[]> SendToModelAsync(string model, string json, CancellationToken ct)
    {
        GeminiApiException? last = null;
        for (var attempt = 0; attempt < MaxAttempts; attempt++)
        {
            try
            {
                using var request = new HttpRequestMessage(HttpMethod.Post, $"{ApiRoot}/{model}:generateContent")
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json"),
                };
                request.Headers.Add("x-goog-api-key", _apiKey);

                using var response = await _http.SendAsync(request, ct).ConfigureAwait(false);
                var body = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);

                if (response.IsSuccessStatusCode) return ExtractPcm(body);

                var retryAfterHeader = response.Headers.RetryAfter?.Delta;
                last = CreateHttpException(response.StatusCode, body, retryAfterHeader);
            }
            catch (GeminiApiException e) when (e.IsRetryable)
            {
                last = e;
            }
            catch (HttpRequestException e)
            {
                last = new GeminiApiException($"Network problem: {e.Message}. Check your internet connection.", null, retryable: true);
            }
            catch (TaskCanceledException e) when (!ct.IsCancellationRequested)
            {
                last = new GeminiApiException($"The request timed out ({e.Message}).", null, retryable: true);
            }

            if (!last.IsRetryable || attempt >= MaxAttempts - 1) break;
            if (FailFastOnRateLimit && last.StatusCode == HttpStatusCode.TooManyRequests) break;

            var backoff = TimeSpan.FromMilliseconds(RetryBaseDelay.TotalMilliseconds * Math.Pow(2, attempt));
            var wait = last.RetryAfter is { } ra && ra > backoff ? ra : backoff;
            if (wait > MaxRetryDelay) wait = MaxRetryDelay;
            if (wait > TimeSpan.FromSeconds(3))
            {
                Notice?.Invoke($"{Short(last.Message)} Waiting {Math.Ceiling(wait.TotalSeconds)} s, then retrying (attempt {attempt + 2}/{MaxAttempts}).");
            }
            await Task.Delay(wait, ct).ConfigureAwait(false);
        }
        throw last ?? new GeminiApiException("Unknown Gemini error.");
    }

    private static string Short(string message) => message.Length > 120 ? message[..120] + "…" : message;

    // ----- Request bodies -----

    /// <summary>Gemini 2.5 / 3.1 request: one text prompt, voices via prebuiltVoiceConfig.</summary>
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

    /// <summary>Gemini 3.8+ request: one part per turn with speech_metadata (speaker, style); text stays verbatim.</summary>
    public static string BuildStructuredRequestJson(IReadOnlyList<SpeechTurn> turns, IReadOnlyList<VoiceAssignment> voices)
    {
        var multi = voices.Count > 1;
        var parts = turns.Select(t =>
        {
            var part = new Dictionary<string, object> { ["text"] = t.Text };
            var meta = new Dictionary<string, object>();
            if (multi) meta["speaker"] = t.Speaker;
            if (!string.IsNullOrWhiteSpace(t.Style)) meta["style"] = t.Style!;
            if (meta.Count > 0) part["speech_metadata"] = meta;
            return part;
        }).ToArray();

        object speechConfig = !multi
            ? new { voiceConfig = new { voice = voices[0].Voice } }
            : new
            {
                multiSpeakerVoiceConfig = new
                {
                    speakerVoiceConfigs = voices.Select(v => new
                    {
                        speaker = v.Speaker,
                        voiceConfig = new { voice = v.Voice },
                    }).ToArray(),
                },
            };

        var payload = new
        {
            contents = new[] { new { role = "user", parts } },
            generationConfig = new
            {
                responseModalities = new[] { "AUDIO" },
                speechConfig,
            },
        };
        return JsonSerializer.Serialize(payload);
    }

    // ----- Responses -----

    /// <summary>Extracts 24 kHz mono PCM from a response; accepts both raw PCM (audio/L16) and WAV (audio/wav).</summary>
    public static byte[] ExtractPcm(string responseJson)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(responseJson);
        }
        catch (JsonException)
        {
            throw new GeminiApiException("Gemini returned an unreadable response.", null, retryable: true);
        }

        using (doc)
        {
            var root = doc.RootElement;
            using var pcm = new MemoryStream();
            string? finishReason = null;

            if (root.TryGetProperty("candidates", out var candidates) && candidates.ValueKind == JsonValueKind.Array && candidates.GetArrayLength() > 0)
            {
                var candidate = candidates[0];
                if (candidate.TryGetProperty("finishReason", out var fr)) finishReason = fr.GetString();
                if (candidate.TryGetProperty("content", out var content) && content.TryGetProperty("parts", out var parts) && parts.ValueKind == JsonValueKind.Array)
                {
                    foreach (var part in parts.EnumerateArray())
                    {
                        if (!part.TryGetProperty("inlineData", out var inline) || !inline.TryGetProperty("data", out var data)) continue;
                        var base64 = data.GetString();
                        if (string.IsNullOrEmpty(base64)) continue;
                        try
                        {
                            pcm.Write(WavAudio.ReadPcm(Convert.FromBase64String(base64)));
                        }
                        catch (FormatException)
                        {
                            throw new GeminiApiException("Gemini returned corrupted audio data.", null, retryable: true);
                        }
                    }
                }
            }

            if (pcm.Length > 0) return pcm.ToArray();

            if (root.TryGetProperty("promptFeedback", out var feedback) && feedback.TryGetProperty("blockReason", out var block))
            {
                throw new GeminiApiException($"Gemini blocked this text ({block.GetString()}). Rephrase the passage and try again.");
            }
            if (finishReason is "SAFETY" or "PROHIBITED_CONTENT" or "BLOCKLIST" or "RECITATION")
            {
                throw new GeminiApiException($"Gemini refused to read this passage ({finishReason}). Rephrase it and try again.");
            }
            // The TTS models occasionally answer with text only (finishReason OTHER); a retry usually works.
            throw new GeminiApiException(
                $"Gemini returned no audio{(finishReason is null ? "" : $" (reason: {finishReason})")}.", null, retryable: true);
        }
    }

    public static GeminiApiException CreateHttpException(HttpStatusCode status, string body, TimeSpan? retryAfterHeader = null)
    {
        string? apiMessage = null;
        string? apiStatus = null;
        try
        {
            using var doc = JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("error", out var error))
            {
                if (error.TryGetProperty("message", out var m)) apiMessage = m.GetString();
                if (error.TryGetProperty("status", out var s)) apiStatus = s.GetString();
            }
        }
        catch (JsonException)
        {
            // not JSON: fall through to the raw snippet
        }

        var detail = apiMessage ?? (body.Length > 300 ? body[..300] : body);
        var code = (int)status;
        var retryAfter = retryAfterHeader ?? ParseRetryDelay(body);
        var daily = body.Contains("PerDay", StringComparison.OrdinalIgnoreCase) || body.Contains("per day", StringComparison.OrdinalIgnoreCase);

        if (status == HttpStatusCode.TooManyRequests)
        {
            if (daily)
            {
                return new GeminiApiException(
                    $"Daily quota for this API key is used up (HTTP 429). Try again tomorrow, switch model, or enable billing. {Short(detail)}",
                    status, retryable: false, fatal: true);
            }
            return new GeminiApiException($"Rate limit reached (HTTP 429). {Short(detail)}", status, retryable: true, retryAfter: retryAfter);
        }
        if (code >= 500)
        {
            return new GeminiApiException($"Gemini is busy or had an internal error (HTTP {code}). {Short(detail)}", status, retryable: true, retryAfter: retryAfter);
        }
        if (status == HttpStatusCode.Unauthorized || status == HttpStatusCode.Forbidden ||
            detail.Contains("API key not valid", StringComparison.OrdinalIgnoreCase) || apiStatus == "PERMISSION_DENIED")
        {
            return new GeminiApiException(
                $"The Gemini API key was rejected (HTTP {code}). Open “Gemini API key…”, paste a valid key from aistudio.google.com/apikey and make sure the Generative Language API is enabled. {Short(detail)}",
                status, fatal: true);
        }
        if (status == HttpStatusCode.NotFound)
        {
            return new GeminiApiException($"Model not found (HTTP 404). Pick another model in Settings. {Short(detail)}", status);
        }
        return new GeminiApiException($"Gemini API {code}: {Short(detail)}", status);
    }

    private static readonly Regex RetryDelayRegex = new("\"retryDelay\"\\s*:\\s*\"(?<s>\\d+(?:\\.\\d+)?)s\"", RegexOptions.CultureInvariant);

    public static TimeSpan? ParseRetryDelay(string body)
    {
        var m = RetryDelayRegex.Match(body);
        return m.Success && double.TryParse(m.Groups["s"].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var s)
            ? TimeSpan.FromSeconds(s)
            : null;
    }
}
