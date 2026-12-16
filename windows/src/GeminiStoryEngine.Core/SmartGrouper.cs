using System.Text.RegularExpressions;

namespace GeminiStoryEngine.Core;

public sealed record GroupingOptions(int MaxChars = 1500, int MaxSpeakers = 2);

/// <summary>
/// Smart Grouping: merges consecutive script lines into as few Gemini requests as possible while
/// respecting a character budget and the two-speaker limit of Gemini multi-speaker TTS.
/// </summary>
public static class SmartGrouper
{
    public static IReadOnlyList<SegmentGroup> Group(IEnumerable<ScriptLine> lines, GroupingOptions? options = null)
    {
        options ??= new GroupingOptions();
        var groups = new List<SegmentGroup>();
        var items = new List<ScriptLine>();
        var speakers = new List<string>();
        var size = 0;

        void Flush()
        {
            if (items.Count == 0) return;
            var multi = speakers.Count > 1;
            var text = string.Join("\n", items.Select(i => Format(i, multi)));
            groups.Add(new SegmentGroup(groups.Count, speakers.ToArray(), text));
            items.Clear();
            speakers.Clear();
            size = 0;
        }

        foreach (var line in lines)
        {
            var budget = Math.Max(50, options.MaxChars - line.Speaker.Length - 4);
            foreach (var chunk in SplitLongText(line.Text, budget))
            {
                var cost = chunk.Length + line.Speaker.Length + 2;
                var known = speakers.Contains(line.Speaker, StringComparer.OrdinalIgnoreCase);
                var speakerCount = known ? speakers.Count : speakers.Count + 1;

                if (items.Count > 0 && (size + cost > options.MaxChars || speakerCount > options.MaxSpeakers))
                {
                    Flush();
                    known = false;
                }
                if (!known) speakers.Add(line.Speaker);
                items.Add(line with { Text = chunk });
                size += cost;
            }
        }
        Flush();
        return groups;
    }

    public static IReadOnlyList<string> SplitLongText(string text, int max)
    {
        if (text.Length <= max) return new[] { text };

        var chunks = new List<string>();
        var current = "";
        void Push()
        {
            if (current.Length > 0) chunks.Add(current);
            current = "";
        }

        foreach (var sentence in Regex.Split(text, @"(?<=[.!?…])\s+"))
        {
            if (sentence.Length > max)
            {
                Push();
                var rest = sentence;
                while (rest.Length > max)
                {
                    var cut = rest.LastIndexOf(' ', max);
                    if (cut <= 0) cut = max;
                    chunks.Add(rest[..cut].Trim());
                    rest = rest[cut..].Trim();
                }
                current = rest;
                continue;
            }
            if (current.Length > 0 && current.Length + 1 + sentence.Length > max) Push();
            current = current.Length > 0 ? current + " " + sentence : sentence;
        }
        Push();
        return chunks;
    }

    private static string Format(ScriptLine line, bool multi)
    {
        var body = string.IsNullOrEmpty(line.Direction) ? line.Text : $"[{line.Direction}] {line.Text}";
        return multi ? $"{line.Speaker}: {body}" : body;
    }
}
