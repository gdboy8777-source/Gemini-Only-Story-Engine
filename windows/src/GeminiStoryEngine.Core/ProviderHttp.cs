using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace GeminiStoryEngine.Core;

/// <summary>Retry behaviour shared by the OpenAI and ElevenLabs clients.</summary>
public sealed class RetryPolicy
{
    public int MaxAttempts { get; set; } = 4;
    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromSeconds(2);
    public TimeSpan MaxRetryDelay { get; set; } = TimeSpan.FromSeconds(60);

    /// <summary>Do not wait on a rate limit; let the caller switch to another key instead.</summary>
    public bool FailFastOnRateLimit { get; set; }

    public Action<string>? Notice { get; set; }
}

/// <summary>Small HTTP helpers for the non-Gemini providers.</summary>
public static class ProviderHttp
{
    public static async Task<byte[]> SendForBytesAsync(
        HttpClient http,
        Func<HttpRequestMessage> createRequest,
        Func<HttpStatusCode, string, TimeSpan?, GeminiApiException> createError,
        RetryPolicy policy,
        CancellationToken ct)
    {
        GeminiApiException? last = null;
        for (var attempt = 0; attempt < Math.Max(1, policy.MaxAttempts); attempt++)
        {
            try
            {
                using var request = createRequest();
                using var response = await http.SendAsync(request, ct).ConfigureAwait(false);
                var bytes = await response.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
                if (response.IsSuccessStatusCode)
                {
                    if (bytes.Length == 0) throw new GeminiApiException("The service returned empty audio.", null, retryable: true);
                    return bytes;
                }
                last = createError(response.StatusCode, Encoding.UTF8.GetString(bytes), response.Headers.RetryAfter?.Delta);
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

            if (!last.IsRetryable || attempt >= policy.MaxAttempts - 1) break;
            if (policy.FailFastOnRateLimit && last.StatusCode == HttpStatusCode.TooManyRequests) break;

            var backoff = TimeSpan.FromMilliseconds(policy.RetryBaseDelay.TotalMilliseconds * Math.Pow(2, attempt));
            var wait = last.RetryAfter is { } ra && ra > backoff ? ra : backoff;
            if (wait > policy.MaxRetryDelay) wait = policy.MaxRetryDelay;
            if (wait > TimeSpan.FromSeconds(3))
            {
                policy.Notice?.Invoke($"{Shorten(last.Message)} Waiting {Math.Ceiling(wait.TotalSeconds)} s, then retrying (attempt {attempt + 2}/{policy.MaxAttempts}).");
            }
            await Task.Delay(wait, ct).ConfigureAwait(false);
        }
        throw last ?? new GeminiApiException("Unknown error.");
    }

    public static string Shorten(string message, int max = 160) => message.Length > max ? message[..max] + "…" : message;

    /// <summary>Pulls a readable message out of the usual JSON error shapes.</summary>
    public static string ExtractMessage(string body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            if (root.ValueKind == JsonValueKind.Object)
            {
                if (root.TryGetProperty("error", out var error))
                {
                    if (error.ValueKind == JsonValueKind.String) return error.GetString() ?? "";
                    if (error.ValueKind == JsonValueKind.Object && error.TryGetProperty("message", out var m)) return m.GetString() ?? "";
                }
                if (root.TryGetProperty("detail", out var detail))
                {
                    if (detail.ValueKind == JsonValueKind.String) return detail.GetString() ?? "";
                    if (detail.ValueKind == JsonValueKind.Object && detail.TryGetProperty("message", out var dm)) return dm.GetString() ?? "";
                }
                if (root.TryGetProperty("message", out var msg) && msg.ValueKind == JsonValueKind.String) return msg.GetString() ?? "";
            }
        }
        catch (JsonException)
        {
            // not JSON
        }
        return body.Length > 300 ? body[..300] : body;
    }
}

/// <summary>Splits long text at sentence / line boundaries so it fits a provider's per-request limit.</summary>
public static class TextChunker
{
    private static readonly Regex SentenceEnd = new(@"(?<=[\.\!\?।॥…。！？])\s+|\n+", RegexOptions.CultureInvariant);

    public static IReadOnlyList<string> Split(string text, int maxChars)
    {
        text = text.Trim();
        if (text.Length <= maxChars) return text.Length == 0 ? Array.Empty<string>() : new[] { text };

        var chunks = new List<string>();
        var current = new StringBuilder();
        foreach (var raw in SentenceEnd.Split(text))
        {
            var piece = raw.Trim();
            if (piece.Length == 0) continue;

            // A single very long "sentence": hard-split on spaces.
            while (piece.Length > maxChars)
            {
                var cut = piece.LastIndexOf(' ', maxChars - 1);
                if (cut < maxChars / 2) cut = maxChars;
                Flush(chunks, current);
                chunks.Add(piece[..cut].Trim());
                piece = piece[cut..].Trim();
            }

            if (current.Length + piece.Length + 1 > maxChars) Flush(chunks, current);
            if (current.Length > 0) current.Append(' ');
            current.Append(piece);
        }
        Flush(chunks, current);
        return chunks;
    }

    private static void Flush(List<string> chunks, StringBuilder current)
    {
        if (current.Length == 0) return;
        chunks.Add(current.ToString());
        current.Clear();
    }
}
