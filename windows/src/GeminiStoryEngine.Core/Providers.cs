using System.Collections.ObjectModel;
using System.Text.Json.Serialization;

namespace GeminiStoryEngine.Core;

/// <summary>The text-to-speech services the app can talk to.</summary>
public enum TtsProvider
{
    Gemini = 0,
    OpenAI = 1,
    ElevenLabs = 2,
}

public static class ProviderInfo
{
    public static IReadOnlyList<TtsProvider> All { get; } = new[] { TtsProvider.Gemini, TtsProvider.OpenAI, TtsProvider.ElevenLabs };

    public static string Name(TtsProvider p) => p switch
    {
        TtsProvider.Gemini => "Google Gemini",
        TtsProvider.OpenAI => "OpenAI",
        TtsProvider.ElevenLabs => "ElevenLabs",
        _ => p.ToString(),
    };

    public static string Icon(TtsProvider p) => p switch
    {
        TtsProvider.Gemini => "✦",
        TtsProvider.OpenAI => "◎",
        TtsProvider.ElevenLabs => "▮▮",
        _ => "•",
    };

    public static string KeyUrl(TtsProvider p) => p switch
    {
        TtsProvider.Gemini => "https://aistudio.google.com/apikey",
        TtsProvider.OpenAI => "https://platform.openai.com/api-keys",
        TtsProvider.ElevenLabs => "https://elevenlabs.io/app/settings/api-keys",
        _ => "",
    };

    public static string KeyHelp(TtsProvider p) => p switch
    {
        TtsProvider.Gemini => "Free keys work. Add several keys: when one runs out of quota the app switches to the next one automatically.",
        TtsProvider.OpenAI => "Adds the OpenAI voices (alloy, coral, marin, cedar …). Billed by OpenAI, the account needs credit.",
        TtsProvider.ElevenLabs => "Adds every voice of your ElevenLabs account (hundreds of voices, many languages). They are loaded as soon as the key is added.",
        _ => "",
    };

    public static string VoiceGroup(TtsProvider p) => p switch
    {
        TtsProvider.Gemini => "Google Gemini voices",
        TtsProvider.OpenAI => "OpenAI voices",
        TtsProvider.ElevenLabs => "ElevenLabs voices",
        _ => p.ToString(),
    };
}

/// <summary>One saved API key. The key itself is only ever stored encrypted (see the desktop AccountStore).</summary>
public sealed class ApiAccount
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");

    [JsonConverter(typeof(JsonStringEnumConverter))]
    public TtsProvider Provider { get; set; } = TtsProvider.Gemini;

    public string Label { get; set; } = "";
    public string Key { get; set; } = "";
    public bool Enabled { get; set; } = true;

    [JsonIgnore]
    public string KeyTail => Key.Length <= 4 ? "••••" : "…" + Key[^4..];

    [JsonIgnore]
    public string ProviderName => ProviderInfo.Name(Provider);

    [JsonIgnore]
    public string ProviderIcon => ProviderInfo.Icon(Provider);

    [JsonIgnore]
    public string Summary => $"{(string.IsNullOrWhiteSpace(Label) ? "Key" : Label)}   ·   {KeyTail}";
}

public enum VoiceGender
{
    Unknown = 0,
    Female = 1,
    Male = 2,
}

/// <summary>
/// A voice the user can pick. <see cref="Id"/> is what is stored in the database:
/// plain names (“Kore”) are Gemini voices (as in older versions), others are prefixed (“openai:coral”, “eleven:&lt;voice id&gt;”).
/// </summary>
public sealed class VoiceOption
{
    public required string Id { get; init; }
    public required TtsProvider Provider { get; init; }
    public required string Name { get; init; }
    public string Detail { get; init; } = "";
    public VoiceGender Gender { get; init; }

    public string Group => ProviderInfo.VoiceGroup(Provider);

    public string GenderIcon => Gender switch { VoiceGender.Female => "♀", VoiceGender.Male => "♂", _ => "•" };

    public string GenderText => Gender switch { VoiceGender.Female => "female", VoiceGender.Male => "male", _ => "" };

    /// <summary>Text shown on buttons and in lists, e.g. “Puck – Upbeat (male)”.</summary>
    public string Display
    {
        get
        {
            var text = Name;
            if (!string.IsNullOrWhiteSpace(Detail)) text += " – " + Detail;
            if (Gender != VoiceGender.Unknown) text += $" ({GenderText})";
            return text;
        }
    }

    public string SearchText => $"{Name} {Detail} {GenderText} {ProviderInfo.Name(Provider)}".ToLowerInvariant();

    public override string ToString() => Display;
}

/// <summary>Helpers for the voice id format used across providers.</summary>
public static class VoiceIds
{
    public const string OpenAiPrefix = "openai:";
    public const string ElevenPrefix = "eleven:";

    public static TtsProvider ProviderOf(string? voiceId)
    {
        if (voiceId != null)
        {
            if (voiceId.StartsWith(OpenAiPrefix, StringComparison.OrdinalIgnoreCase)) return TtsProvider.OpenAI;
            if (voiceId.StartsWith(ElevenPrefix, StringComparison.OrdinalIgnoreCase)) return TtsProvider.ElevenLabs;
        }
        return TtsProvider.Gemini;
    }

    /// <summary>The name the provider's own API expects (without our prefix).</summary>
    public static string NativeName(string? voiceId)
    {
        if (string.IsNullOrEmpty(voiceId)) return "";
        return ProviderOf(voiceId) switch
        {
            TtsProvider.OpenAI => voiceId[OpenAiPrefix.Length..],
            TtsProvider.ElevenLabs => voiceId[ElevenPrefix.Length..],
            _ => voiceId,
        };
    }

    public static string OpenAi(string name) => OpenAiPrefix + name;

    public static string Eleven(string voiceId) => ElevenPrefix + voiceId;
}

/// <summary>Built-in OpenAI voices (the API has no “list voices” call).</summary>
public static class OpenAiVoices
{
    public static IReadOnlyList<VoiceOption> All { get; } = new VoiceOption[]
    {
        V("marin", "Natural, clear (best quality)", VoiceGender.Female),
        V("cedar", "Warm, deep (best quality)", VoiceGender.Male),
        V("alloy", "Neutral, balanced", VoiceGender.Unknown),
        V("ash", "Soft, confident", VoiceGender.Male),
        V("ballad", "Gentle, expressive", VoiceGender.Unknown),
        V("coral", "Friendly, warm", VoiceGender.Female),
        V("echo", "Calm, steady", VoiceGender.Male),
        V("fable", "Storyteller, British", VoiceGender.Male),
        V("nova", "Bright, energetic", VoiceGender.Female),
        V("onyx", "Deep, authoritative", VoiceGender.Male),
        V("sage", "Wise, composed", VoiceGender.Female),
        V("shimmer", "Light, cheerful", VoiceGender.Female),
        V("verse", "Dramatic, poetic", VoiceGender.Male),
    };

    private static VoiceOption V(string name, string detail, VoiceGender g) =>
        new() { Id = VoiceIds.OpenAi(name), Provider = TtsProvider.OpenAI, Name = name, Detail = detail, Gender = g };
}

/// <summary>The live list of all voices the user can choose from (grows when an account is connected).</summary>
public sealed class VoiceRegistry
{
    public ObservableCollection<VoiceOption> Options { get; } = new();

    public VoiceRegistry()
    {
        foreach (var v in VoiceCatalog.Infos) Options.Add(FromGemini(v));
    }

    public static VoiceOption FromGemini(VoiceInfo v) => new()
    {
        Id = v.Name,
        Provider = TtsProvider.Gemini,
        Name = v.Name,
        Detail = v.Trait,
        Gender = v.IsFemale ? VoiceGender.Female : VoiceGender.Male,
    };

    public VoiceOption? Find(string? id) =>
        string.IsNullOrEmpty(id) ? null : Options.FirstOrDefault(o => o.Id.Equals(id, StringComparison.OrdinalIgnoreCase));

    /// <summary>Adds voices that are not in the list yet (never removes anything, so selections stay valid).</summary>
    public int AddVoices(IEnumerable<VoiceOption> voices)
    {
        var added = 0;
        foreach (var v in voices)
        {
            if (Find(v.Id) is { } existing)
            {
                // A placeholder created by Ensure() is replaced by the real voice.
                if (existing.Detail != "not loaded – connect the key") continue;
                Options.Remove(existing);
            }
            Options.Insert(InsertIndex(v.Provider), v);
            added++;
        }
        return added;
    }

    /// <summary>Makes sure a voice id that is stored in a story can be displayed even if its provider is not loaded.</summary>
    public VoiceOption Ensure(string id)
    {
        var existing = Find(id);
        if (existing != null) return existing;
        var provider = VoiceIds.ProviderOf(id);
        var native = VoiceIds.NativeName(id);
        var option = new VoiceOption
        {
            Id = id,
            Provider = provider,
            Name = provider == TtsProvider.ElevenLabs && native.Length > 8 ? native[..8] + "…" : native,
            Detail = provider == TtsProvider.Gemini ? "unknown voice" : "not loaded – connect the key",
        };
        Options.Insert(InsertIndex(provider), option);
        return option;
    }

    /// <summary>Position after the last voice of the same provider, keeping providers in a fixed order.</summary>
    private int InsertIndex(TtsProvider provider)
    {
        var index = 0;
        for (var i = 0; i < Options.Count; i++)
        {
            if ((int)Options[i].Provider <= (int)provider) index = i + 1;
        }
        return index;
    }
}
