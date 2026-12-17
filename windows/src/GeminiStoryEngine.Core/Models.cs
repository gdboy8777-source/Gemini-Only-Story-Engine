namespace GeminiStoryEngine.Core;

/// <summary>A single parsed line of a script.</summary>
public sealed record ScriptLine(string Speaker, string Text, string? Direction = null);

/// <summary>One Gemini TTS request: up to two speakers and a bounded amount of text.</summary>
public sealed record SegmentGroup(int Position, IReadOnlyList<string> Speakers, string Text)
{
    public int CharCount => Text.Length;

    /// <summary>The structured script lines this request was built from (used by Gemini 3.x structured turns).</summary>
    public IReadOnlyList<ScriptLine> Lines { get; init; } = Array.Empty<ScriptLine>();

    /// <summary>Content identity used to re-attach already generated audio after the script is edited.</summary>
    public string ContentKey => string.Join("|", Speakers) + "\u001F" + Text;
}

public enum SegmentStatus
{
    Pending = 0,
    Generating = 1,
    Done = 2,
    Failed = 3,
}

/// <summary>A character in the voice library.</summary>
public sealed class Character
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Voice { get; set; } = "Kore";
    public string? Style { get; set; }
}

public sealed record VoiceAssignment(string Speaker, string Voice);

/// <summary>One spoken turn sent to Gemini 3.x TTS (a request "part" with speech metadata).</summary>
public sealed record SpeechTurn(string Speaker, string Text, string? Style);

/// <summary>Quick statistics about a script, shown live in the editor.</summary>
public sealed record ScriptStats(int Lines, int Words, int Characters, int Speakers, double EstimatedSeconds)
{
    public string EstimatedDuration => FormatDuration(EstimatedSeconds);

    public static string FormatDuration(double seconds)
    {
        var t = TimeSpan.FromSeconds(Math.Max(0, seconds));
        return t.TotalHours >= 1 ? $"{(int)t.TotalHours}:{t.Minutes:D2}:{t.Seconds:D2}" : $"{t.Minutes}:{t.Seconds:D2}";
    }
}
