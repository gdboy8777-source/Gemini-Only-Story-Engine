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
    public void Group_MergesSameSpeakerAndCapsAtTwoSpeakers()
    {
        var lines = ScriptParser.Parse("A: one\nA: two\nB: three\nC: four");
        var groups = SmartGrouper.Group(lines);

        Assert.Equal(2, groups.Count);
        Assert.Equal(new[] { "A", "B" }, groups[0].Speakers);
        Assert.Contains("A: one", groups[0].Text);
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
    public void Group_InlinesDirectionsForMultiSpeakerGroups()
    {
        var lines = ScriptParser.Parse("A (softly): hi\nB: hello");
        var groups = SmartGrouper.Group(lines);
        Assert.Single(groups);
        Assert.Contains("A: [softly] hi", groups[0].Text);
    }

    [Fact]
    public void PromptBuilder_UsesStyleAndConversationTemplates()
    {
        var library = new[] { new Character { Name = "Mara", Voice = "Leda", Style = "warmly" } };

        Assert.Equal("Say warmly:\n\nhello", PromptBuilder.Build(new[] { "Mara" }, "hello", library));
        Assert.StartsWith("TTS the following conversation between A and B", PromptBuilder.Build(new[] { "A", "B" }, "x", library));
        Assert.StartsWith("Make Mara sound warmly", PromptBuilder.Build(new[] { "Mara", "B" }, "x", library));

        var voices = PromptBuilder.ResolveVoices(new[] { "mara", "Unknown" }, library);
        Assert.Equal("Leda", voices[0].Voice);
        Assert.Equal("Kore", voices[1].Voice);
    }
}
