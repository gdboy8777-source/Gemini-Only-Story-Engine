using System.Text.RegularExpressions;

namespace GeminiStoryEngine.Core;

/// <summary>
/// Parses scripts made of "Name: text" and "Name (direction): text" lines.
/// Lines without a speaker are attributed to the Narrator. Lines starting with # or // are comments.
/// </summary>
public static class ScriptParser
{
    public const string Narrator = "Narrator";

    private static readonly Regex LineRegex = new(
        @"^\s*(?<name>\p{L}[\p{L}\p{N} .'_-]{0,39}?)\s*(?:\((?<dir>[^)]*)\))?\s*:\s*(?<text>\S.*)$",
        RegexOptions.CultureInvariant);

    public static IReadOnlyList<ScriptLine> Parse(string? script)
    {
        var result = new List<ScriptLine>();
        if (string.IsNullOrWhiteSpace(script)) return result;

        foreach (var raw in script.Replace("\r\n", "\n").Split('\n'))
        {
            var line = raw.Trim();
            if (line.Length == 0 || line.StartsWith('#') || line.StartsWith("//")) continue;

            var match = LineRegex.Match(line);
            if (match.Success && WordCount(match.Groups["name"].Value) <= 4)
            {
                var direction = match.Groups["dir"].Success ? match.Groups["dir"].Value.Trim() : null;
                result.Add(new ScriptLine(
                    NormalizeName(match.Groups["name"].Value),
                    match.Groups["text"].Value.Trim(),
                    string.IsNullOrEmpty(direction) ? null : direction));
            }
            else
            {
                result.Add(new ScriptLine(Narrator, line));
            }
        }
        return result;
    }

    public static IReadOnlyList<string> UniqueSpeakers(IEnumerable<ScriptLine> lines)
    {
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var result = new List<string>();
        foreach (var line in lines)
        {
            if (seen.Add(line.Speaker)) result.Add(line.Speaker);
        }
        return result;
    }

    public static string NormalizeName(string name)
    {
        var collapsed = Regex.Replace(name.Trim(), @"\s+", " ");
        return collapsed.Equals(Narrator, StringComparison.OrdinalIgnoreCase) ? Narrator : collapsed;
    }

    private static int WordCount(string value) =>
        value.Split(' ', StringSplitOptions.RemoveEmptyEntries).Length;
}
