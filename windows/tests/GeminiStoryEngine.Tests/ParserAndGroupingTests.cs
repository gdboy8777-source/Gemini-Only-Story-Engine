using GeminiStoryEngine.Core;
using Xunit;

namespace GeminiStoryEngine.Tests;

public class ParserAndGroupingTests
{
    [Fact]
    public void Parse_DetectsSpeakersDirectionsAndNarration()
    {
        var lines = ScriptParser.Parse("Mara (whispering): Hello there\nThe door creaked.\n# comment\nTobias: Hi");

        Assert.Equal(3, lines.Count);
        Assert.Equal("Mara", lines[0].Speaker);
        Assert.Equal("whispering", lines[0].Direction);
        Assert.Equal("Hello there", lines[0].Text);
        Assert.Equal(ScriptParser.Narrator, lines[1].Speaker);
        Assert.Equal(new[] { "Mara", "Narrator", "Tobias" }, ScriptParser.UniqueSpeakers(lines));
    }

    [Fact]
    public void Parse_LongPrefixIsTreatedAsNarration()
    {
        var lines = ScriptParser.Parse("He turned around and said: hello");
        Assert.Single(lines);
        Assert.Equal(ScriptParser.Narrator, lines[0].Speaker);
    }

    [Fact]
    public void Parse_EmptyScriptReturnsNoLines()
    {
        Assert.Empty(ScriptParser.Parse("  \n\n"));
        Assert.Empty(ScriptParser.Parse(null));
    }

    [Fact]
    public void Parse_SupportsBengaliNamesWithVowelSigns()
    {
        var lines = ScriptParser.Parse("মারা (ফিসফিস করে): তুমি কি শুনেছ?\nটোবিয়াস: এটা শুধু বাতাস।");
        Assert.Equal(2, lines.Count);
        Assert.Equal("মারা", lines[0].Speaker);
        Assert.Equal("ফিসফিস করে", lines[0].Direction);
        Assert.Equal("টোবিয়াস", lines[1].Speaker);
        Assert.Equal("তুমি কি শুনেছ?", lines[0].Text);
    }

    [Fact]
    public void Parse_UnifiesSpeakerCasingAndSupportsFullwidthColon()
    {
        var lines = ScriptParser.Parse("Mara: one\nmara: two\nMARA：three");
        Assert.All(lines, l => Assert.Equal("Mara", l.Speaker));
        Assert.Equal("three", lines[2].Text);
    }

    [Fact]
    public void Parse_HeadingsAndMarkdownBold()
    {
        var lines = ScriptParser.Parse("Chapter 1: The storm\n**Mara**: hello\n**Tobias:** hi");
        Assert.Equal(ScriptParser.Narrator, lines[0].Speaker);
        Assert.Equal("Chapter 1: The storm", lines[0].Text);
        Assert.Equal("Mara", lines[1].Speaker);
        Assert.Equal("Tobias", lines[2].Speaker);
        Assert.Equal("hi", lines[2].Text);
    }

    [Fact]
    public void Analyze_CountsWordsAndSpeakers()
    {
        var stats = ScriptParser.Analyze(ScriptParser.Parse("A: one two three\nB: four five"));
        Assert.Equal(2, stats.Lines);
        Assert.Equal(5, stats.Words);
        Assert.Equal(2, stats.Speakers);
        Assert.True(stats.EstimatedSeconds > 0);
    }

    [Fact]
    public void Group_MergesSameSpeakerAndCapsAtTwoSpeakers()
    {
        var lines = ScriptParser.Parse("A: one\nA: two\nB: three\nC: four");
        var groups = SmartGrouper.Group(lines);

        Assert.Equal(2, groups.Count);
        Assert.Equal(new[] { "A", "B" }, groups[0].Speakers);
        Assert.Contains("A: one", groups[0].Text);
        Assert.Equal(3, groups[0].Lines.Count);
        Assert.Equal(new[] { "C" }, groups[1].Speakers);
        Assert.Equal("four", groups[1].Text);
    }

    [Fact]
    public void Group_RespectsCharacterBudget()
    {
        var text = string.Join(" ", Enumerable.Range(0, 40).Select(i => $"Sentence number {i}."));
        var groups = SmartGrouper.Group(new[] { new ScriptLine("Narrator", text) }, new GroupingOptions(200, 2));

        Assert.True(groups.Count > 1);
        Assert.All(groups, g => Assert.True(g.CharCount <= 200));
        Assert.All(SmartGrouper.SplitLongText(new string('x', 500), 100), c => Assert.True(c.Length <= 100));
    }

    [Fact]
    public void SplitLongText_BreaksBengaliSentencesAtDanda()
    {
        var text = string.Join(" ", Enumerable.Range(0, 30).Select(i => $"এটি একটি বাক্য নম্বর {i}।"));
        var chunks = SmartGrouper.SplitLongText(text, 120);
        Assert.True(chunks.Count > 1);
        Assert.All(chunks, c => Assert.EndsWith("।", c));
    }

    [Fact]
    public void Group_UsesOneSpellingPerSpeakerInsideARequest()
    {
        var lines = new[] { new ScriptLine("Mara", "hi"), new ScriptLine("mara", "again"), new ScriptLine("Tobias", "yo") };
        var groups = SmartGrouper.Group(lines);
        Assert.Single(groups);
        Assert.Equal(new[] { "Mara", "Tobias" }, groups[0].Speakers);
        Assert.DoesNotContain("mara:", groups[0].Text);
    }

    [Fact]
    public void Group_InlinesDirectionsForMultiSpeakerGroups()
    {
        var lines = ScriptParser.Parse("A (softly): hi\nB: hello");
        var groups = SmartGrouper.Group(lines);
        Assert.Single(groups);
        Assert.Contains("A: [softly] hi", groups[0].Text);
    }

    [Fact]
    public void PromptBuilder_LegacyUsesStyleAndConversationTemplates()
    {
        var library = new[] { new Character { Name = "Mara", Voice = "Leda", Style = "warmly" } };

        Assert.Equal("Say warmly:\n\nhello", PromptBuilder.Build(new[] { "Mara" }, "hello", library));
        Assert.StartsWith("TTS the following conversation between A and B", PromptBuilder.Build(new[] { "A", "B" }, "x", library));
        Assert.StartsWith("Make Mara sound warmly", PromptBuilder.Build(new[] { "Mara", "B" }, "x", library));

        var voices = PromptBuilder.ResolveVoices(new[] { "mara", "Unknown" }, library);
        Assert.Equal("Leda", voices[0].Voice);
        Assert.Equal("Kore", voices[1].Voice);
    }

    [Fact]
    public void PromptBuilder_StructuredTurnsCombineCharacterStyleAndDirection()
    {
        var library = new[] { new Character { Name = "Mara", Voice = "Leda", Style = "warm" } };
        var groups = SmartGrouper.Group(ScriptParser.Parse("Mara (whispering): hi\nMara (whispering): there\nTobias: hello"));
        var turns = PromptBuilder.BuildTurns(groups[0], library);

        Assert.Equal(2, turns.Count);
        Assert.Equal("Mara", turns[0].Speaker);
        Assert.Equal("hi\nthere", turns[0].Text);
        Assert.Equal("warm, whispering", turns[0].Style);
        Assert.Null(turns[1].Style);
    }

    [Fact]
    public void PromptBuilder_SignatureChangesWithVoice()
    {
        var group = SmartGrouper.Group(ScriptParser.Parse("Mara: hi"))[0];
        var a = PromptBuilder.Signature(group, new[] { new Character { Name = "Mara", Voice = "Leda" } });
        var b = PromptBuilder.Signature(group, new[] { new Character { Name = "Mara", Voice = "Kore" } });
        Assert.NotEqual(a, b);
    }

    [Fact]
    public void SegmentMatcher_KeepsUnchangedAudioAndOrphansTheRest()
    {
        var before = SmartGrouper.Group(ScriptParser.Parse("A: one\nB: two\nA: three"), new GroupingOptions(1500, 1));
        var previous = before.Select((g, i) => new SegmentSnapshot(g.ContentKey, SegmentStatus.Done, $"f{i}.wav", "sig")).ToList();

        var after = SmartGrouper.Group(ScriptParser.Parse("A: one\nB: CHANGED\nA: three"), new GroupingOptions(1500, 1));
        var match = SegmentMatcher.Match(previous, after, _ => "sig", _ => true);

        Assert.Equal(SegmentStatus.Done, match.Segments[0].Status);
        Assert.Equal("f0.wav", match.Segments[0].AudioPath);
        Assert.Equal(SegmentStatus.Pending, match.Segments[1].Status);
        Assert.Equal("f2.wav", match.Segments[2].AudioPath);
        Assert.Equal(new[] { "f1.wav" }, match.OrphanedAudio);
    }

    [Fact]
    public void SegmentMatcher_InvalidatesAudioWhenVoiceChanged()
    {
        var groups = SmartGrouper.Group(ScriptParser.Parse("A: one"));
        var previous = new[] { new SegmentSnapshot(groups[0].ContentKey, SegmentStatus.Done, "f.wav", "old") };
        var match = SegmentMatcher.Match(previous, groups, _ => "new", _ => true);
        Assert.Equal(SegmentStatus.Pending, match.Segments[0].Status);
        Assert.Contains("f.wav", match.OrphanedAudio);
    }
}
