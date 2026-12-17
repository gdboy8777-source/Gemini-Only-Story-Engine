using System.Net;

namespace GeminiStoryEngine.Core;

/// <summary>Which model each provider should use.</summary>
public sealed record RouterModels(string Gemini, string OpenAi, string Eleven)
{
    public static RouterModels Defaults { get; } = new(GeminiModels.Default, OpenAiModels.Default, ElevenLabsModels.Default);
}

/// <summary>
/// A set of keys for one provider. When a key is rejected or out of quota the next key is used automatically.
/// Rate-limited keys rest for a short while; rejected / exhausted keys rest until the object is discarded.
/// </summary>
public sealed class KeyRing
{
    private readonly List<ApiAccount> _accounts;
    private readonly Dictionary<string, DateTime> _restUntil = new();
    private int _current;

    public Func<DateTime> Clock { get; set; } = () => DateTime.UtcNow;

    public KeyRing(IEnumerable<ApiAccount> accounts)
    {
        _accounts = accounts.Where(a => a.Enabled && !string.IsNullOrWhiteSpace(a.Key)).ToList();
    }

    public int Count => _accounts.Count;

    public ApiAccount? Current => _accounts.Count == 0 ? null : _accounts[_current % _accounts.Count];

    /// <summary>Accounts that are not resting, starting with the one that worked last.</summary>
    public IReadOnlyList<ApiAccount> Available()
    {
        var now = Clock();
        var list = new List<ApiAccount>();
        for (var i = 0; i < _accounts.Count; i++)
        {
            var account = _accounts[(_current + i) % _accounts.Count];
            if (_restUntil.TryGetValue(account.Id, out var until) && until > now) continue;
            list.Add(account);
        }
        return list;
    }

    public void MarkWorked(ApiAccount account)
    {
        var index = _accounts.FindIndex(a => a.Id == account.Id);
        if (index >= 0) _current = index;
    }

    public void Rest(ApiAccount account, TimeSpan duration) => _restUntil[account.Id] = Clock() + duration;

    /// <summary>How long until the first resting key is usable again (zero when one is usable now).</summary>
    public TimeSpan ShortestRest()
    {
        var now = Clock();
        var waits = _accounts.Where(a => _restUntil.ContainsKey(a.Id)).Select(a => _restUntil[a.Id] - now).Where(t => t > TimeSpan.Zero).ToList();
        if (waits.Count < _accounts.Count) return TimeSpan.Zero;
        return waits.Count == 0 ? TimeSpan.Zero : waits.Min();
    }

    /// <summary>Runs <paramref name="operation"/> with the current key and fails over to the others when needed.</summary>
    public async Task<T> RunAsync<T>(
        string providerName,
        Func<ApiAccount, bool, Task<T>> operation,
        Action<string>? notice,
        CancellationToken ct,
        int maxRounds = 4)
    {
        if (_accounts.Count == 0)
        {
            throw new GeminiApiException($"No {providerName} API key is connected. Open “🔑 API keys” and add one, or pick a different voice.", fatal: true);
        }

        GeminiApiException? last = null;
        for (var round = 0; round < maxRounds; round++)
        {
            var candidates = Available();
            if (candidates.Count == 0)
            {
                var wait = ShortestRest();
                if (wait <= TimeSpan.Zero || wait > TimeSpan.FromMinutes(10)) break; // every key is out for good
                if (wait > TimeSpan.FromSeconds(90)) wait = TimeSpan.FromSeconds(90);
                notice?.Invoke($"All {providerName} keys are rate limited. Waiting {Math.Ceiling(wait.TotalSeconds)} s …");
                await Task.Delay(wait, ct).ConfigureAwait(false);
                continue;
            }

            var multi = _accounts.Count > 1;
            for (var i = 0; i < candidates.Count; i++)
            {
                var account = candidates[i];
                try
                {
                    var result = await operation(account, multi).ConfigureAwait(false);
                    MarkWorked(account);
                    return result;
                }
                catch (GeminiApiException e) when (multi && (e.IsFatal || e.StatusCode == HttpStatusCode.TooManyRequests))
                {
                    last = e;
                    Rest(account, e.IsFatal ? TimeSpan.FromDays(1) : (e.RetryAfter is { } ra && ra > TimeSpan.Zero ? ra : TimeSpan.FromSeconds(30)));
                    var next = Available().FirstOrDefault(a => a.Id != account.Id);
                    var why = e.IsFatal ? "was rejected or is out of quota" : "is rate limited";
                    if (next != null) notice?.Invoke($"{providerName} key “{Name(account)}” {why} – switching to “{Name(next)}”.");
                }
            }
        }
        throw last ?? new GeminiApiException($"All {providerName} keys failed.", fatal: true);
    }

    private static string Name(ApiAccount a) => string.IsNullOrWhiteSpace(a.Label) ? a.KeyTail : a.Label;
}

/// <summary>
/// Sends each piece of a story to the right service (Gemini / OpenAI / ElevenLabs) depending on the voice
/// chosen for the speaker, using key rotation. Always returns 24 kHz 16-bit mono PCM.
/// </summary>
public sealed class TtsRouter
{
    private readonly HttpClient _http;
    private readonly RouterModels _models;
    private readonly Dictionary<TtsProvider, KeyRing> _rings = new();

    public Action<string>? Notice { get; set; }

    /// <summary>Retries inside one key (server errors, network). Lower values make failover faster.</summary>
    public int MaxAttempts { get; set; } = 5;

    public TimeSpan RetryBaseDelay { get; set; } = TimeSpan.FromSeconds(2);

    /// <summary>Pause between spoken turns when a part has to be assembled from several requests.</summary>
    public double TurnGapSeconds { get; set; } = 0.35;

    public TtsRouter(HttpClient http, IEnumerable<ApiAccount> accounts, RouterModels? models = null)
    {
        _http = http;
        _models = models ?? RouterModels.Defaults;
        var all = accounts.ToList();
        foreach (var provider in ProviderInfo.All) _rings[provider] = new KeyRing(all.Where(a => a.Provider == provider));
    }

    public bool Has(TtsProvider provider) => _rings[provider].Count > 0;

    public KeyRing Ring(TtsProvider provider) => _rings[provider];

    public static string VoiceFor(IEnumerable<Character> library, string speaker) =>
        library.FirstOrDefault(c => c.Name.Equals(speaker, StringComparison.OrdinalIgnoreCase))?.Voice ?? "Kore";

    /// <summary>Synthesizes one request group. Gemini-only groups use Gemini's multi-speaker mode; mixed groups go turn by turn.</summary>
    public Task<byte[]> SynthesizeAsync(SegmentGroup group, IEnumerable<Character> library, CancellationToken ct = default)
    {
        var characters = library.ToList();
        var allGemini = group.Speakers.All(s => VoiceIds.ProviderOf(VoiceFor(characters, s)) == TtsProvider.Gemini);
        if (allGemini)
        {
            return _rings[TtsProvider.Gemini].RunAsync("Gemini",
                (account, multi) => GeminiClient(account, multi).SynthesizeAsync(group, characters, ct), Notice, ct);
        }
        return SynthesizeTurnByTurnAsync(group, characters, ct);
    }

    private async Task<byte[]> SynthesizeTurnByTurnAsync(SegmentGroup group, List<Character> characters, CancellationToken ct)
    {
        var turns = PromptBuilder.BuildTurns(group, characters);
        var parts = new List<byte[]>();
        foreach (var turn in turns)
        {
            ct.ThrowIfCancellationRequested();
            parts.Add(await SynthesizeTextAsync(turn.Text, VoiceFor(characters, turn.Speaker), turn.Style, ct).ConfigureAwait(false));
        }
        return parts.Count == 1 ? parts[0] : WavAudio.MergePcm(parts, TurnGapSeconds);
    }

    /// <summary>Synthesizes a short text with one voice (voice preview, connection test).</summary>
    public Task<byte[]> SynthesizeTextAsync(string text, string voiceId, string? style = null, CancellationToken ct = default)
    {
        var provider = VoiceIds.ProviderOf(voiceId);
        var native = VoiceIds.NativeName(voiceId);
        switch (provider)
        {
            case TtsProvider.OpenAI:
                return _rings[provider].RunAsync("OpenAI",
                    (account, multi) => OpenAiClient(account, multi).SynthesizeAsync(text, native, style, ct), Notice, ct);
            case TtsProvider.ElevenLabs:
                return _rings[provider].RunAsync("ElevenLabs",
                    (account, multi) => ElevenClient(account, multi).SynthesizeAsync(text, native, style, ct), Notice, ct);
            default:
                return _rings[provider].RunAsync("Gemini",
                    (account, multi) => GeminiClient(account, multi).SynthesizeTextAsync(text, native, style, ct), Notice, ct);
        }
    }

    private GeminiTtsClient GeminiClient(ApiAccount account, bool multi) =>
        new(_http, account.Key, _models.Gemini)
        {
            MaxAttempts = MaxAttempts,
            RetryBaseDelay = RetryBaseDelay,
            FailFastOnRateLimit = multi,
            Notice = Notice,
        };

    private OpenAiTtsClient OpenAiClient(ApiAccount account, bool multi)
    {
        var client = new OpenAiTtsClient(_http, account.Key, _models.OpenAi);
        Configure(client.Retry, multi);
        return client;
    }

    private ElevenLabsClient ElevenClient(ApiAccount account, bool multi)
    {
        var client = new ElevenLabsClient(_http, account.Key, _models.Eleven);
        Configure(client.Retry, multi);
        return client;
    }

    private void Configure(RetryPolicy policy, bool multi)
    {
        policy.MaxAttempts = MaxAttempts;
        policy.RetryBaseDelay = RetryBaseDelay;
        policy.FailFastOnRateLimit = multi;
        policy.Notice = Notice;
    }

    /// <summary>Providers (other than ones with a key) that the given voices need – used to warn before generating.</summary>
    public IReadOnlyList<TtsProvider> MissingProviders(IEnumerable<string> voiceIds) =>
        voiceIds.Select(VoiceIds.ProviderOf).Distinct().Where(p => !Has(p)).ToList();
}
