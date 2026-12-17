using System.Text.RegularExpressions;

namespace GeminiStoryEngine.Core;

/// <summary>
/// Parses scripts made of "Name: text" and "Name (direction): text" lines.
/// Lines without a speaker are attributed to the Narrator. Lines starting with # or // are comments.
/// Works with any Unicode script (including Bengali, whose vowel signs are combining marks).
/// </summary>
public static class ScriptParser
{
    public const string Narrator = "Narrator";

    // \p{M} (combining marks) is required for Indic scripts such as Bengali: "মারা" contains vowel signs.
    private static readonly Regex LineRegex = new(
        @"^\s*(?<name>[\p{L}\p{N}][\p{L}\p{M}\p{N} .'_-]{0,39}?)\s*(?:[(（](?<dir>[^)）]*)[)）])?\s*[:：]\s*(?<text>\S.*)$",
        RegexOptions.CultureInvariant);

    private static readonly Regex BoldNameColonInside = new(@"^\s*\*{1,2}(?<n>[^*]+?)\s*[:：]\s*\*{1,2}\s*(?<t>.*)$", RegexOptions.CultureInvariant);
    private static readonly Regex BoldNameColonOutside = new(@"^\s*\*{1,2}(?<n>[^*]+?)\*{1,2}\s*[:：]\s*(?<t>.*)$", RegexOptions.CultureInvariant);

    /// <summary>First words that mark headings/metadata ("Chapter 1: The storm") rather than speakers.</summary>
    private static readonly HashSet<string> HeadingWords = new(StringComparer.OrdinalIgnoreCase)
    {
        "chapter", "scene", "part", "act", "note", "notes", "title", "prologue", "epilogue", "section",
        "episode", "volume", "book", "setting", "location", "summary", "time", "date",
        "অধ্যায়", "দৃশ্য", "পর্ব", "খণ্ড", "অঙ্ক", "শিরোনাম", "টীকা",
    };

    public static IReadOnlyList<ScriptLine> Parse(string? script)
    {
        var result = new List<ScriptLine>();
        if (string.IsNullOrWhiteSpace(script)) return result;

        foreach (var raw in script.Replace("\r\n", "\n").Replace('\r', '\n').Split('\n'))
        {
            var line = raw.Trim().TrimStart('\uFEFF');
            if (line.Length == 0 || line.StartsWith('#') || line.StartsWith("//")) continue;

            line = StripMarkdownSpeaker(line);

            var match = LineRegex.Match(line);
            if (match.Success && IsPlausibleSpeaker(match.Groups["name"].Value))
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
        return Canonicalize(result);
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

    public static ScriptStats Analyze(IReadOnlyList<ScriptLine> lines)
    {
        var words = 0;
        var chars = 0;
        foreach (var line in lines)
        {
            words += line.Text.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries).Length;
            chars += line.Text.Length;
        }
        // ~150 words per minute plus a short pause between lines.
        var seconds = words / 2.5 + lines.Count * 0.3;
        return new ScriptStats(lines.Count, words, chars, UniqueSpeakers(lines).Count, seconds);
    }

    private static string StripMarkdownSpeaker(string line)
    {
        var m = BoldNameColonInside.Match(line);
        if (!m.Success) m = BoldNameColonOutside.Match(line);
        return m.Success ? $"{m.Groups["n"].Value.Trim()}: {m.Groups["t"].Value.Trim()}" : line;
    }

    private static bool IsPlausibleSpeaker(string name)
    {
        var words = name.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (words.Length == 0 || words.Length > 4) return false;
        return !HeadingWords.Contains(words[0]);
    }

    /// <summary>"mara" and "Mara" are the same speaker: always use the first spelling seen.</summary>
    private static IReadOnlyList<ScriptLine> Canonicalize(List<ScriptLine> lines)
    {
        var first = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < lines.Count; i++)
        {
            var spelling = first.TryGetValue(lines[i].Speaker, out var known) ? known : (first[lines[i].Speaker] = lines[i].Speaker);
            if (spelling != lines[i].Speaker) lines[i] = lines[i] with { Speaker = spelling };
        }
        return lines;
    }
}
