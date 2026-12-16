using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Media;
using System.Net.Http;
using System.Windows;
using GeminiStoryEngine.Core;
using GeminiStoryEngine.Core.Data;
using Microsoft.Win32;

namespace GeminiStoryEngine.Desktop;

public sealed class CharacterRow
{
    public string Name { get; set; } = "";
    public string Voice { get; set; } = "Kore";
    public string? Style { get; set; }
}

public sealed class SegmentRow : INotifyPropertyChanged
{
    private SegmentStatus _status;

    public required SegmentGroup Group { get; init; }
    public long DbId { get; set; }
    public string? AudioPath { get; set; }

    public int Number => Group.Position + 1;
    public string Speakers => string.Join(" + ", Group.Speakers);
    public int Chars => Group.CharCount;
    public string Preview => Group.Text.Replace("\n", " ⏎ ");

    public SegmentStatus Status
    {
        get => _status;
        set
        {
            _status = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Status)));
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;
}

public partial class MainWindow : Window
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(5) };

    private readonly StoryDatabase _db = new(AppPaths.DatabasePath);
    private readonly ObservableCollection<CharacterRow> _characters = new();
    private readonly ObservableCollection<SegmentRow> _segments = new();
    private CancellationTokenSource? _cts;
    private long _storyId;

    public MainWindow()
    {
        InitializeComponent();
        foreach (var c in _db.GetCharacters())
        {
            _characters.Add(new CharacterRow { Name = c.Name, Voice = c.Voice, Style = c.Style });
        }
        CharactersGrid.ItemsSource = _characters;
        SegmentsList.ItemsSource = _segments;
        ScriptBox.Text =
            "The lighthouse stood alone against the storm.\n" +
            "Mara (nervously): Did you hear that? Something is out there.\n" +
            "Tobias: It's only the wind, Mara.\n" +
            "Mara: The wind doesn't knock.\n";
    }

    private void SetStatus(string text) => StatusText.Text = text;

    private int ReadMaxChars() =>
        int.TryParse(MaxCharsBox.Text, out var value) ? Math.Clamp(value, 200, 4000) : 1500;

    private void Parse_Click(object sender, RoutedEventArgs e)
    {
        var lines = ScriptParser.Parse(ScriptBox.Text);
        if (lines.Count == 0)
        {
            SetStatus("The script is empty.");
            return;
        }

        foreach (var speaker in ScriptParser.UniqueSpeakers(lines))
        {
            if (_characters.Any(c => c.Name.Equals(speaker, StringComparison.OrdinalIgnoreCase))) continue;
            _characters.Add(new CharacterRow { Name = speaker, Voice = VoiceCatalog.PickVoice(_characters.Count, speaker) });
        }
        PersistCharacters();

        var groups = SmartGrouper.Group(lines, new GroupingOptions(ReadMaxChars(), 2));
        _storyId = _db.SaveStory(string.IsNullOrWhiteSpace(TitleBox.Text) ? "Untitled story" : TitleBox.Text.Trim(), ScriptBox.Text, groups);

        _segments.Clear();
        var stored = _db.GetSegments(_storyId);
        foreach (var group in groups)
        {
            var dbRow = stored.FirstOrDefault(s => s.Position == group.Position);
            _segments.Add(new SegmentRow { Group = group, DbId = dbRow?.Id ?? 0 });
        }
        GenProgress.Value = 0;
        SetStatus($"{lines.Count} lines grouped into {groups.Count} Gemini requests.");
    }

    private void PersistCharacters()
    {
        foreach (var c in _characters)
        {
            _db.UpsertCharacter(c.Name, c.Voice, string.IsNullOrWhiteSpace(c.Style) ? null : c.Style!.Trim());
        }
    }

    private void SaveVoices_Click(object sender, RoutedEventArgs e)
    {
        CharactersGrid.CommitEdit(System.Windows.Controls.DataGridEditingUnit.Row, true);
        PersistCharacters();
        SetStatus("Voice library saved.");
    }

    private void ApiKey_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new ApiKeyWindow { Owner = this };
        if (dialog.ShowDialog() == true) SetStatus("API key saved (encrypted for this Windows account).");
    }

    private async void Generate_Click(object sender, RoutedEventArgs e)
    {
        if (_segments.Count == 0)
        {
            SetStatus("Parse the script first.");
            return;
        }
        var apiKey = ApiKeyStore.Load();
        if (string.IsNullOrEmpty(apiKey))
        {
            ApiKey_Click(sender, e);
            apiKey = ApiKeyStore.Load();
            if (string.IsNullOrEmpty(apiKey)) return;
        }

        CharactersGrid.CommitEdit(System.Windows.Controls.DataGridEditingUnit.Row, true);
        PersistCharacters();
        var library = _db.GetCharacters();
        var client = new GeminiTtsClient(Http, apiKey);
        var queue = new GenerationQueue { MinInterval = TimeSpan.FromSeconds(1) };
        var pending = _segments.Where(s => s.Status != SegmentStatus.Done).ToList();
        var audioDir = AppPaths.AudioDir(_storyId);

        _cts = new CancellationTokenSource();
        GenerateButton.IsEnabled = false;
        CancelButton.IsEnabled = true;

        var progress = new Progress<QueueProgress>(p =>
        {
            var row = _segments.FirstOrDefault(s => s.Group.Position == p.Position);
            if (row != null) row.Status = p.Status;
            GenProgress.Value = p.Total == 0 ? 0 : 100.0 * p.Completed / p.Total;
            SetStatus($"Segment {p.Position + 1}: {p.Status}{(p.Error is null ? "" : " – " + p.Error)}");
        });

        try
        {
            var results = await queue.RunAsync(
                pending.Select(s => s.Group).ToList(),
                async (group, ct) =>
                {
                    var prompt = PromptBuilder.Build(group.Speakers, group.Text, library);
                    var voices = PromptBuilder.ResolveVoices(group.Speakers, library);
                    return await client.SynthesizeAsync(prompt, voices, ct);
                },
                progress,
                _cts.Token);

            foreach (var result in results)
            {
                var row = _segments.First(s => s.Group.Position == result.Position);
                string? path = null;
                if (result.Status == SegmentStatus.Done && result.Pcm != null)
                {
                    path = Path.Combine(audioDir, $"segment-{result.Position + 1:D4}.wav");
                    await File.WriteAllBytesAsync(path, WavAudio.WrapPcm(result.Pcm));
                    row.AudioPath = path;
                }
                row.Status = result.Status;
                _db.UpdateSegment(row.DbId, result.Status, path, result.Error);
            }

            var done = _segments.Count(s => s.Status == SegmentStatus.Done);
            SetStatus($"Finished: {done}/{_segments.Count} segments generated.");
        }
        catch (Exception ex)
        {
            SetStatus("Generation error: " + ex.Message);
        }
        finally
        {
            GenerateButton.IsEnabled = true;
            CancelButton.IsEnabled = false;
            _cts?.Dispose();
            _cts = null;
        }
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        _cts?.Cancel();
        SetStatus("Stopping after the current request…");
    }

    private void Play_Click(object sender, RoutedEventArgs e)
    {
        if (SegmentsList.SelectedItem is SegmentRow { AudioPath: { } path } && File.Exists(path))
        {
            using var player = new SoundPlayer(path);
            player.Play();
        }
        else
        {
            SetStatus("Select a generated segment to play.");
        }
    }

    private async void Export_Click(object sender, RoutedEventArgs e)
    {
        var files = _segments
            .Where(s => s.Status == SegmentStatus.Done && s.AudioPath != null && File.Exists(s.AudioPath))
            .OrderBy(s => s.Group.Position)
            .Select(s => s.AudioPath!)
            .ToList();
        if (files.Count == 0)
        {
            SetStatus("Nothing to export yet.");
            return;
        }

        var dialog = new SaveFileDialog
        {
            Filter = "WAV audio (*.wav)|*.wav|MP3 audio – requires FFmpeg (*.mp3)|*.mp3",
            FileName = string.IsNullOrWhiteSpace(TitleBox.Text) ? "story" : TitleBox.Text.Trim(),
        };
        if (dialog.ShowDialog(this) != true) return;

        var merged = WavAudio.Merge(files.Select(File.ReadAllBytes));
        if (Path.GetExtension(dialog.FileName).Equals(".mp3", StringComparison.OrdinalIgnoreCase))
        {
            var temp = Path.Combine(Path.GetTempPath(), $"story-{Guid.NewGuid():N}.wav");
            try
            {
                await File.WriteAllBytesAsync(temp, merged);
                var ffmpeg = new FfmpegAudioProcessor();
                if (!await ffmpeg.IsAvailableAsync())
                {
                    MessageBox.Show(this, "FFmpeg was not found on your PATH. Install FFmpeg or export as WAV.", "MP3 export");
                    return;
                }
                await ffmpeg.ConvertAsync(temp, dialog.FileName);
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, ex.Message, "MP3 export failed");
                return;
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
        }
        else
        {
            await File.WriteAllBytesAsync(dialog.FileName, merged);
        }
        SetStatus("Exported to " + dialog.FileName);
    }
}
