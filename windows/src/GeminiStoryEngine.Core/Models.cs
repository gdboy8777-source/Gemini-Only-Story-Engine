namespace GeminiStoryEngine.Core;

/// <summary>A single parsed line of a script.</summary>
public sealed record ScriptLine(string Speaker, string Text, string? Direction = null);

/// <summary>One Gemini TTS request: up to two speakers and a bounded amount of text.</summary>
public sealed record SegmentGroup(int Position, IReadOnlyList<string> Speakers, string Text)
{
    public int CharCount => Text.Length;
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
