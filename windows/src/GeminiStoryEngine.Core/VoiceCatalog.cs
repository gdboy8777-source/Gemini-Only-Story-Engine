namespace GeminiStoryEngine.Core;

public sealed record VoiceInfo(string Name, string Trait, bool IsFemale)
{
    public string Display => $"{Name} – {Trait} ({(IsFemale ? "female" : "male")})";
    public override string ToString() => Display;
}

/// <summary>Gemini TTS prebuilt voices (30), with the trait Google documents for each.</summary>
public static class VoiceCatalog
{
    public const string DefaultNarratorVoice = "Charon";

    public static IReadOnlyList<VoiceInfo> Infos { get; } = new VoiceInfo[]
    {
        new("Zephyr", "Bright", true), new("Puck", "Upbeat", false), new("Charon", "Informative", false),
        new("Kore", "Firm", true), new("Fenrir", "Excitable", false), new("Leda", "Youthful", true),
        new("Orus", "Firm", false), new("Aoede", "Breezy", true), new("Callirrhoe", "Easy-going", true),
        new("Autonoe", "Bright", true), new("Enceladus", "Breathy", false), new("Iapetus", "Clear", false),
        new("Umbriel", "Easy-going", false), new("Algieba", "Smooth", false), new("Despina", "Smooth", true),
        new("Erinome", "Clear", true), new("Algenib", "Gravelly", false), new("Rasalgethi", "Informative", false),
        new("Laomedeia", "Upbeat", true), new("Achernar", "Soft", true), new("Alnilam", "Firm", false),
        new("Schedar", "Even", false), new("Gacrux", "Mature", true), new("Pulcherrima", "Forward", true),
        new("Achird", "Friendly", false), new("Zubenelgenubi", "Casual", false), new("Vindemiatrix", "Gentle", true),
        new("Sadachbia", "Lively", false), new("Sadaltager", "Knowledgeable", false), new("Sulafat", "Warm", true),
    };

    public static IReadOnlyList<string> Voices { get; } = Infos.Select(v => v.Name).ToArray();

    public static VoiceInfo? Find(string? name) =>
        Infos.FirstOrDefault(v => v.Name.Equals(name, StringComparison.OrdinalIgnoreCase));

    /// <summary>Picks a distinct default voice, alternating male/female so neighbouring characters sound different.</summary>
    public static string PickVoice(int index, string name)
    {
        if (name.Equals(ScriptParser.Narrator, StringComparison.OrdinalIgnoreCase)) return DefaultNarratorVoice;
        var females = Infos.Where(v => v.IsFemale).Select(v => v.Name).ToArray();
        var males = Infos.Where(v => !v.IsFemale && v.Name != DefaultNarratorVoice).Select(v => v.Name).ToArray();
        var pool = index % 2 == 0 ? females : males;
        return pool[(index / 2) % pool.Length];
    }
}
