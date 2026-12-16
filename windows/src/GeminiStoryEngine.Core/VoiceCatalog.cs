namespace GeminiStoryEngine.Core;

/// <summary>Gemini TTS prebuilt voices.</summary>
public static class VoiceCatalog
{
    public const string DefaultNarratorVoice = "Charon";

    public static IReadOnlyList<string> Voices { get; } = new[]
    {
        "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
        "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
        "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
        "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
        "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
    };

    public static string PickVoice(int index, string name)
    {
        if (name.Equals(ScriptParser.Narrator, StringComparison.OrdinalIgnoreCase)) return DefaultNarratorVoice;
        var pool = Voices.Where(v => v != DefaultNarratorVoice).ToArray();
        return pool[index % pool.Length];
    }
}
