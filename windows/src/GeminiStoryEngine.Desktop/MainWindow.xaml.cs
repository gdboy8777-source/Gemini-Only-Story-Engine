using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using GeminiStoryEngine.Core;
using GeminiStoryEngine.Core.Data;
using Microsoft.Win32;

namespace GeminiStoryEngine.Desktop;

public sealed class StoryItem
{
    public long Id { get; init; }
    public string Title { get; init; } = "";
    public override string ToString() => Title;
}

public sealed class CharacterRow : INotifyPropertyChanged
{
    private string _voice = "Kore";
    private string? _style;

    /// <summary>Shared list of all voices, used to show a friendly name for the stored voice id.</summary>
    public static VoiceRegistry? Registry { get; set; }

    public string Name { get; init; } = "";

    public string Voice
    {
        get => _voice;
        set
        {
            if (string.IsNullOrEmpty(value) || _voice == value) return;
            _voice = value;
            Raise(nameof(Voice));
            Raise(nameof(VoiceDisplay));
        }
    }

    public string VoiceDisplay
    {
        get
        {
            var option = Registry?.Find(_voice);
            return option == null ? _voice : $"{ProviderInfo.Icon(option.Provider)}  {option.Display}";
        }
    }

    public string? Style
    {
        get => _style;
        set { if (_style != value) { _style = value; Raise(nameof(Style)); } }
    }

    /// <summary>Re-reads the voice name (e.g. after the voice list finished loading).</summary>
    public void RefreshDisplay() => Raise(nameof(VoiceDisplay));

    public event PropertyChangedEventHandler? PropertyChanged;
    private void Raise(string name) => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}

public sealed class SegmentRow : INotifyPropertyChanged
{
    private SegmentStatus _status;
    private string? _error;

    public required SegmentGroup Group { get; init; }
    public long DbId { get; set; }
    public string? AudioPath { get; set; }
    public string? VoiceSig { get; set; }

    public int Number => Group.Position + 1;
    public string Speakers => string.Join(" + ", Group.Speakers);
    public int Chars => Group.CharCount;

    public string Preview
    {
        get
        {
            var text = Group.Text.Replace("\n", " ⏎ ");
            return text.Length > 220 ? text[..220] + "…" : text;
        }
    }

    public string? Error
    {
        get => _error;
        set { _error = value; Raise(nameof(Error)); }
    }

    public SegmentStatus Status
    {
        get => _status;
        set
        {
            _status = value;
            Raise(nameof(Status));
            Raise(nameof(StatusLabel));
            Raise(nameof(StatusBrush));
        }
    }

    public string StatusLabel => Status switch
    {
        SegmentStatus.Done => "✔ Ready",
        SegmentStatus.Generating => "🎙 Generating…",
        SegmentStatus.Failed => "✖ Failed",
        _ => "⏳ Waiting",
    };

    public Brush StatusBrush => Status switch
    {
        SegmentStatus.Done => Brushes.SeaGreen,
        SegmentStatus.Generating => Brushes.RoyalBlue,
        SegmentStatus.Failed => Brushes.Crimson,
        _ => Brushes.Gray,
    };

    public event PropertyChangedEventHandler? PropertyChanged;
    private void Raise(string name) => PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(name));
}

public partial class MainWindow : Window
{
    private const string EnglishSample =
        "# Lines starting with # are notes and are not spoken.\n" +
        "The lighthouse stood alone against the storm.\n" +
        "Mara (nervously): Did you hear that? Something is out there.\n" +
        "Tobias: It's only the wind, Mara. It's always the wind.\n" +
        "Mara (whispering): The wind doesn't knock.\n" +
        "Three slow knocks echoed through the tower.\n";

    private const string BengaliSample =
        "# # দিয়ে শুরু হওয়া লাইন শুধু নোট, পড়া হবে না।\n" +
        "ঝড়ের রাতে বাতিঘরটা একা দাঁড়িয়ে ছিল।\n" +
        "মারা (ভয় পেয়ে): তুমি কি শব্দটা শুনেছ? বাইরে কেউ আছে।\n" +
        "টোবিয়াস: ওটা শুধু বাতাস, মারা। সবসময় বাতাসই হয়।\n" +
        "মারা (ফিসফিস করে): বাতাস তো দরজায় কড়া নাড়ে না।\n" +
        "টাওয়ারের ভেতরে তিনটি ধীর টোকা প্রতিধ্বনিত হলো।\n";

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromMinutes(5) };

    private readonly StoryDatabase _db;
    private readonly VoiceRegistry _registry = new();
    private List<ApiAccount> _accounts = new();
    private AppSettings _settings;
    private IReadOnlyList<Character> _library;
    private readonly ObservableCollection<CharacterRow> _cast = new();
    private readonly ObservableCollection<SegmentRow> _segments = new();
    private readonly ObservableCollection<StoryItem> _stories = new();
    private readonly Dictionary<string, SegmentSnapshot> _pool = new();
    private readonly DispatcherTimer _debounce = new() { Interval = TimeSpan.FromMilliseconds(450) };
    private readonly DispatcherTimer _autosave = new() { Interval = TimeSpan.FromSeconds(15) };
    private readonly MediaPlayer _player = new();

    private CancellationTokenSource? _cts;
    private long _storyId;
    private bool _loading;
    private bool _running;
    private bool _dirty;
    private bool _closeAfterRun;
    private bool _playing;
    private int _lastPlayMode; // 1 = selected, 2 = whole story

    public MainWindow()
    {
        InitializeComponent();
        VersionRun.Text = "  v" + AppInfo.Version;

        _db = new StoryDatabase(AppPaths.DatabasePath);
        _settings = AppSettings.Load(_db);
        _library = _db.GetCharacters();

        CharacterRow.Registry = _registry;
        ReloadAccounts();
        LoadProviderVoices();

        CastList.ItemsSource = _cast;
        SegmentsList.ItemsSource = _segments;
        StoryCombo.ItemsSource = _stories;

        _debounce.Tick += (_, _) => { _debounce.Stop(); RebuildSegments(); };
        _autosave.Tick += (_, _) => { if (_dirty && !_running) PersistStory(); };
        _player.MediaEnded += (_, _) => StopPlayback("Playback finished.");
        _player.MediaFailed += (_, e) =>
        {
            Log.Error("Playback failed", e.ErrorException);
            StopPlayback("Could not play this audio file.");
        };
    }

    // ---------- Startup / shutdown ----------

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        _autosave.Start();
        CleanTempFiles();

        var stories = _db.GetStories();
        var last = stories.FirstOrDefault(s => s.Id == _settings.LastStoryId) ?? stories.FirstOrDefault();
        if (last != null)
        {
            LoadStory(last.Id);
        }
        else
        {
            _loading = true;
            ScriptBox.Text = EnglishSample;
            TitleBox.Text = "My first story";
            _loading = false;
            RebuildSegments();
            RefreshStoryList();
        }

        UpdateKeyButton();
        UpdateBanner();
        if (_accounts.Count == 0) SetStatus("Welcome! Connect an API key to get started (top right).");
        else SetStatus("Ready.");
        _ = RefreshElevenVoicesAsync();
    }

    private void Window_Closing(object? sender, CancelEventArgs e)
    {
        if (_running)
        {
            var answer = MessageBox.Show(this,
                "Audio is still being generated.\n\nStop and close? Everything finished so far is already saved.",
                "Gemini-Only Story Engine", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (answer != MessageBoxResult.Yes)
            {
                e.Cancel = true;
                return;
            }
            _closeAfterRun = true;
            _cts?.Cancel();
            e.Cancel = true;
            SetStatus("Finishing the current request, then closing…");
            return;
        }

        try
        {
            _player.Close();
            _debounce.Stop();
            PersistStory();
            _settings.LastStoryId = _storyId;
            _settings.Save(_db);
            CleanTempFiles();
        }
        catch (Exception ex)
        {
            Log.Error("Saving on exit failed", ex);
        }
    }

    private static void CleanTempFiles()
    {
        try
        {
            foreach (var file in Directory.GetFiles(AppPaths.TempDir)) File.Delete(file);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // files may still be in use by the player
        }
    }

    private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.S && Keyboard.Modifiers == ModifierKeys.Control)
        {
            PersistStory();
            SetStatus("Story saved.");
            e.Handled = true;
        }
        else if (e.Key == Key.F5 && !_running)
        {
            Generate_Click(sender, e);
            e.Handled = true;
        }
    }

    // ---------- Helpers ----------

    private void SetStatus(string text) => StatusText.Text = text;

    private List<Character> CurrentLibrary() =>
        _cast.Select(c => new Character { Name = c.Name, Voice = c.Voice, Style = string.IsNullOrWhiteSpace(c.Style) ? null : c.Style!.Trim() }).ToList();

    private static SegmentSnapshot Snapshot(SegmentRow r) => new(r.Group.ContentKey, r.Status, r.AudioPath, r.VoiceSig, r.Error);

    private void MarkDirty()
    {
        if (_loading) return;
        _dirty = true;
        _debounce.Stop();
        _debounce.Start();
    }

    private void ReloadAccounts() => _accounts = AccountStore.LoadEffective();

    /// <summary>Makes the voices of connected services (OpenAI built-ins, cached ElevenLabs list) selectable.</summary>
    private void LoadProviderVoices()
    {
        if (_accounts.Any(a => a.Provider == TtsProvider.OpenAI)) _registry.AddVoices(OpenAiVoices.All);
        if (_accounts.Any(a => a.Provider == TtsProvider.ElevenLabs)) _registry.AddVoices(VoiceCache.LoadEleven());
    }

    /// <summary>Quietly refreshes the ElevenLabs voice list in the background (new or cloned voices).</summary>
    private async Task RefreshElevenVoicesAsync()
    {
        try
        {
            foreach (var account in _accounts.Where(a => a.Provider == TtsProvider.ElevenLabs && a.Enabled).ToList())
            {
                var voices = await new ElevenLabsClient(Http, account.Key, _settings.ElevenModel).ListVoicesAsync();
                if (_registry.AddVoices(voices) > 0)
                {
                    foreach (var row in _cast) row.RefreshDisplay();
                    VoiceCache.SaveEleven(_registry.Options.Where(o => o.Provider == TtsProvider.ElevenLabs && !o.Detail.StartsWith("not loaded", StringComparison.Ordinal)));
                }
            }
        }
        catch (Exception ex)
        {
            Log.Error("Refreshing ElevenLabs voices failed", ex);
        }
    }

    private void UpdateKeyButton()
    {
        var active = _accounts.Count(a => a.Enabled);
        ApiKeyButton.Content = active == 0 ? "🔑 API keys  (needed)" : $"🔑 API keys  ✔ {active}";
    }

    private bool ShowApiKeyDialog()
    {
        var dialog = new AccountsWindow(_settings, _registry) { Owner = this };
        dialog.ShowDialog();
        ReloadAccounts();
        LoadProviderVoices();
        foreach (var row in _cast) row.RefreshDisplay();
        UpdateKeyButton();
        UpdateBanner();
        return _accounts.Count > 0;
    }

    private bool EnsureAccounts()
    {
        if (_accounts.Any(a => a.Enabled)) return true;
        ShowApiKeyDialog();
        return _accounts.Any(a => a.Enabled);
    }

    private TtsRouter CreateRouter(int maxAttempts = 5) => new(Http, _accounts, _settings.RouterModels)
    {
        MaxAttempts = maxAttempts,
        Notice = m => Dispatcher.BeginInvoke(() => SetStatus(m)),
    };

    // ---------- Script, cast and segments ----------

    private void ScriptBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        ScriptPlaceholder.Visibility = ScriptBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        MarkDirty();
    }

    private void TitleBox_TextChanged(object sender, TextChangedEventArgs e)
    {
        Title = string.IsNullOrWhiteSpace(TitleBox.Text) ? "Gemini-Only Story Engine" : $"{TitleBox.Text.Trim()} – Gemini-Only Story Engine";
        if (!_loading) _dirty = true;
    }

    private string ChooseVoice(string name)
    {
        var used = new HashSet<string>(_cast.Select(c => c.Voice), StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < 64; i++)
        {
            var voice = VoiceCatalog.PickVoice(i, name);
            if (!used.Contains(voice)) return voice;
            if (name.Equals(ScriptParser.Narrator, StringComparison.OrdinalIgnoreCase)) return voice;
        }
        return VoiceCatalog.PickVoice(_cast.Count, name);
    }

    private void SyncCast(IReadOnlyList<ScriptLine> lines)
    {
        var speakers = ScriptParser.UniqueSpeakers(lines);
        for (var i = _cast.Count - 1; i >= 0; i--)
        {
            if (!speakers.Contains(_cast[i].Name, StringComparer.OrdinalIgnoreCase)) _cast.RemoveAt(i);
        }
        foreach (var speaker in speakers)
        {
            if (_cast.Any(c => c.Name.Equals(speaker, StringComparison.OrdinalIgnoreCase))) continue;
            var saved = _library.FirstOrDefault(c => c.Name.Equals(speaker, StringComparison.OrdinalIgnoreCase));
            var voice = saved?.Voice ?? ChooseVoice(speaker);
            _registry.Ensure(voice);
            var row = new CharacterRow { Name = speaker, Voice = voice, Style = saved?.Style };
            row.PropertyChanged += (_, args) =>
            {
                if (args.PropertyName is nameof(CharacterRow.Voice) or nameof(CharacterRow.Style)) { PersistCharacters(); MarkDirty(); }
            };
            _cast.Add(row);
        }
        CastEmpty.Visibility = _cast.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
    }

    private void PersistCharacters()
    {
        if (_loading) return;
        foreach (var c in _cast)
        {
            _db.UpsertCharacter(c.Name, c.Voice, string.IsNullOrWhiteSpace(c.Style) ? null : c.Style!.Trim());
        }
        _library = _db.GetCharacters();
    }

    /// <summary>Re-parses the script and keeps already generated audio for every part that did not change.</summary>
    private void RebuildSegments()
    {
        if (_running) return;

        var lines = ScriptParser.Parse(ScriptBox.Text);
        var stats = ScriptParser.Analyze(lines);
        SyncCast(lines);
        var library = CurrentLibrary();
        var groups = SmartGrouper.Group(lines, new GroupingOptions(_settings.MaxChars, 2));

        var previous = _segments.Select(Snapshot).Concat(_pool.Values).ToList();
        var match = SegmentMatcher.Match(previous, groups, g => PromptBuilder.Signature(g, library), File.Exists);

        _segments.Clear();
        for (var i = 0; i < groups.Count; i++)
        {
            var snap = match.Segments[i];
            _segments.Add(new SegmentRow
            {
                Group = groups[i],
                Status = snap.Status,
                AudioPath = snap.AudioPath,
                VoiceSig = snap.VoiceSig,
                Error = snap.Error,
            });
            if (snap.Status == SegmentStatus.Done) _pool[snap.ContentKey + "|" + snap.VoiceSig] = snap;
        }

        StatsText.Text = lines.Count == 0
            ? "Nothing written yet."
            : $"{stats.Lines} lines · {stats.Words} words · {stats.Speakers} speaker(s) · about {stats.EstimatedDuration} of audio · {groups.Count} request(s)";
        UpdateSummary();
    }

    private double ReadySeconds()
    {
        double seconds = 0;
        foreach (var s in _segments.Where(s => s.Status == SegmentStatus.Done && s.AudioPath != null))
        {
            try { seconds += WavAudio.DurationSeconds((int)Math.Max(0, new FileInfo(s.AudioPath!).Length - WavAudio.HeaderSize)); }
            catch (IOException) { }
        }
        return seconds;
    }

    private void UpdateSummary()
    {
        var total = _segments.Count;
        var done = _segments.Count(s => s.Status == SegmentStatus.Done);
        var failed = _segments.Count(s => s.Status == SegmentStatus.Failed);
        GenProgress.Value = total == 0 ? 0 : 100.0 * done / total;
        ProgressText.Text = total == 0
            ? ""
            : $"{done} / {total} parts ready" + (failed > 0 ? $" · {failed} failed" : "") + (done > 0 ? $" · {ScriptStats.FormatDuration(ReadySeconds())} of audio" : "");
        ExportButton.IsEnabled = done > 0 && !_running;
        PlayAllButton.IsEnabled = done > 0 && !_running;
        PlayButton.IsEnabled = _segments.Count > 0;
        RedoButton.IsEnabled = !_running && _segments.Count > 0;
        GenerateButton.IsEnabled = !_running && _segments.Count > 0;
        UpdateBanner();
    }

    private void UpdateBanner()
    {
        var total = _segments.Count;
        var done = _segments.Count(s => s.Status == SegmentStatus.Done);
        if (_running) NextStepText.Text = "🎙 Creating your voices… you can leave this window open and do something else. The app waits automatically if Google asks it to slow down.";
        else if (!_accounts.Any(a => a.Enabled)) NextStepText.Text = "👉 Step 1 – Connect an API key (a free Gemini key is enough): press “🔑 API keys” at the top right. It takes one minute.";
        else if (total == 0) NextStepText.Text = "✍ Step 2 – Write your story on the left (Name: dialogue), or press “✨ Sample” to see how it works.";
        else if (done == 0) NextStepText.Text = "🎭 Step 3 – Check the voices on the right (▶ plays a preview), then press “▶ Generate audio”.";
        else if (done < total) NextStepText.Text = $"⏳ {done} of {total} parts are ready. Press “▶ Generate audio” to create the rest.";
        else NextStepText.Text = "✅ Step 4 – All parts are ready! Press “💾 Export audio…” to save your story as MP3 or WAV.";
    }

    // ---------- Stories ----------

    private void RefreshStoryList()
    {
        var wasLoading = _loading;
        _loading = true;
        _stories.Clear();
        if (_storyId == 0) _stories.Add(new StoryItem { Id = 0, Title = "✎ " + (string.IsNullOrWhiteSpace(TitleBox.Text) ? "New story (not saved yet)" : TitleBox.Text.Trim() + " (not saved yet)") });
        foreach (var s in _db.GetStories()) _stories.Add(new StoryItem { Id = s.Id, Title = s.Title });
        StoryCombo.SelectedItem = _stories.FirstOrDefault(s => s.Id == _storyId);
        DeleteStoryButton.IsEnabled = true;
        _loading = wasLoading;
    }

    private void PersistStory()
    {
        if (_running || _loading) return;
        if (string.IsNullOrWhiteSpace(ScriptBox.Text)) return;

        try
        {
            _debounce.Stop();
            RebuildSegments();
            PersistCharacters();

            var title = string.IsNullOrWhiteSpace(TitleBox.Text) ? "Untitled story" : TitleBox.Text.Trim();
            var groups = _segments.Select(s => s.Group).ToList();
            var states = _segments.Select(Snapshot).ToList();

            if (_storyId == 0) _storyId = _db.SaveStory(title, ScriptBox.Text, groups, _settings.MaxChars);
            else _db.UpdateStory(_storyId, title, ScriptBox.Text, _settings.MaxChars);

            var ids = _db.ReplaceSegments(_storyId, groups, states);
            for (var i = 0; i < ids.Count && i < _segments.Count; i++) _segments[i].DbId = ids[i];

            _settings.LastStoryId = _storyId;
            _settings.Save(_db);
            _dirty = false;
            RefreshStoryList();
        }
        catch (Exception ex)
        {
            Log.Error("Saving the story failed", ex);
            SetStatus("Could not save the story: " + ex.Message);
        }
    }

    private void LoadStory(long id)
    {
        var story = _db.GetStory(id);
        if (story == null) return;

        _loading = true;
        _storyId = id;
        TitleBox.Text = story.Title;
        ScriptBox.Text = story.Script;
        _settings.MaxChars = story.MaxChars;
        _segments.Clear();
        _cast.Clear();
        _pool.Clear();
        foreach (var seg in _db.GetSegments(id))
        {
            _pool[seg.ContentKey + "|" + seg.VoiceSig] = new SegmentSnapshot(seg.ContentKey, seg.Status, seg.AudioPath, seg.VoiceSig, seg.Error);
        }
        _library = _db.GetCharacters();
        _loading = false;

        RebuildSegments();
        RefreshStoryList();
        RemoveUnreferencedAudio(id);
        _dirty = false;
        SetStatus($"Opened “{story.Title}”.");
    }

    private void RemoveUnreferencedAudio(long id)
    {
        try
        {
            var dir = AppPaths.AudioDir(id);
            var used = new HashSet<string>(_segments.Where(s => s.AudioPath != null).Select(s => s.AudioPath!), StringComparer.OrdinalIgnoreCase);
            foreach (var file in Directory.GetFiles(dir, "*.wav"))
            {
                if (!used.Contains(file)) File.Delete(file);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            Log.Error("Audio cleanup failed", ex);
        }
    }

    private void StoryCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_loading || StoryCombo.SelectedItem is not StoryItem item || item.Id == _storyId) return;
        if (_running) { RefreshStoryList(); return; }
        StopPlayback();
        PersistStory();
        if (item.Id == 0) return;
        LoadStory(item.Id);
    }

    private void NewStory_Click(object sender, RoutedEventArgs e)
    {
        if (_running) { SetStatus("Wait until the generation has finished (or press Stop)."); return; }
        StopPlayback();
        PersistStory();
        _loading = true;
        _storyId = 0;
        TitleBox.Text = "Untitled story";
        ScriptBox.Text = "";
        _segments.Clear();
        _cast.Clear();
        _pool.Clear();
        _loading = false;
        RebuildSegments();
        RefreshStoryList();
        _dirty = false;
        ScriptBox.Focus();
        SetStatus("New story. Start writing, or press “✨ Sample”.");
    }

    private void DeleteStory_Click(object sender, RoutedEventArgs e)
    {
        if (_running) { SetStatus("Stop the generation first."); return; }
        var name = string.IsNullOrWhiteSpace(TitleBox.Text) ? "this story" : $"“{TitleBox.Text.Trim()}”";
        var answer = MessageBox.Show(this, $"Delete {name} and all of its audio?\n\nThis cannot be undone.", "Delete story",
            MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No);
        if (answer != MessageBoxResult.Yes) return;

        StopPlayback();
        if (_storyId != 0)
        {
            _db.DeleteStory(_storyId);
            try
            {
                var dir = AppPaths.AudioDir(_storyId);
                if (Directory.Exists(dir)) Directory.Delete(dir, true);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                Log.Error("Could not delete audio folder", ex);
            }
        }

        var next = _db.GetStories().FirstOrDefault();
        _storyId = 0;
        _dirty = false;
        if (next != null) LoadStory(next.Id);
        else NewStory_Click(sender, e);
        SetStatus("Story deleted.");
    }

    // ---------- Open / save / sample ----------

    private void LoadScriptText(string text, string? titleHint)
    {
        if (_running) return;
        if (!string.IsNullOrWhiteSpace(ScriptBox.Text) && _storyId != 0)
        {
            var answer = MessageBox.Show(this, "Replace the current script with the new text?\n\n(Tip: press “＋ New story” first to keep the current one.)",
                "Replace script", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (answer != MessageBoxResult.Yes) return;
        }
        ScriptBox.Text = text;
        if (!string.IsNullOrWhiteSpace(titleHint)) TitleBox.Text = titleHint;
        ScriptBox.Focus();
    }

    private void OpenScript_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog { Filter = "Text files (*.txt;*.md)|*.txt;*.md|All files (*.*)|*.*", Title = "Open a script" };
        if (dialog.ShowDialog(this) != true) return;
        try
        {
            LoadScriptText(File.ReadAllText(dialog.FileName, Encoding.UTF8), Path.GetFileNameWithoutExtension(dialog.FileName));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, "Could not read the file:\n" + ex.Message, "Open a script");
        }
    }

    private void SaveScript_Click(object sender, RoutedEventArgs e)
    {
        var dialog = new SaveFileDialog
        {
            Filter = "Text file (*.txt)|*.txt",
            FileName = SafeFileName(TitleBox.Text, "script") + ".txt",
            Title = "Save the script as a text file",
        };
        if (dialog.ShowDialog(this) != true) return;
        try
        {
            File.WriteAllText(dialog.FileName, ScriptBox.Text, new UTF8Encoding(true));
            SetStatus("Script saved to " + dialog.FileName);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            MessageBox.Show(this, "Could not save the file:\n" + ex.Message, "Save script");
        }
    }

    private void Sample_Click(object sender, RoutedEventArgs e)
    {
        if (SampleButton.ContextMenu is { } menu)
        {
            menu.PlacementTarget = SampleButton;
            menu.Placement = System.Windows.Controls.Primitives.PlacementMode.Bottom;
            menu.IsOpen = true;
        }
    }

    private void SampleEnglish_Click(object sender, RoutedEventArgs e) => LoadScriptText(EnglishSample, "The Lighthouse");

    private void SampleBengali_Click(object sender, RoutedEventArgs e) => LoadScriptText(BengaliSample, "বাতিঘর");

    private void Script_DragOver(object sender, DragEventArgs e)
    {
        e.Effects = e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None;
        e.Handled = true;
    }

    private void Script_Drop(object sender, DragEventArgs e)
    {
        if (e.Data.GetData(DataFormats.FileDrop) is not string[] { Length: > 0 } files) return;
        try
        {
            LoadScriptText(File.ReadAllText(files[0], Encoding.UTF8), Path.GetFileNameWithoutExtension(files[0]));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            SetStatus("Could not read the dropped file: " + ex.Message);
        }
        e.Handled = true;
    }

    private static string SafeFileName(string? name, string fallback)
    {
        var text = string.IsNullOrWhiteSpace(name) ? fallback : name.Trim();
        foreach (var c in Path.GetInvalidFileNameChars()) text = text.Replace(c, '_');
        return text;
    }

    // ---------- Header buttons ----------

    private void ApiKey_Click(object sender, RoutedEventArgs e)
    {
        if (ShowApiKeyDialog()) SetStatus($"{_accounts.Count(a => a.Enabled)} API key(s) active – saved encrypted for this Windows account.");
    }

    private void Settings_Click(object sender, RoutedEventArgs e)
    {
        var copy = _settings.Clone();
        var dialog = new SettingsWindow(copy) { Owner = this };
        if (dialog.ShowDialog() != true) return;
        var regroup = copy.MaxChars != _settings.MaxChars;
        _settings = copy;
        _settings.Save(_db);
        SetStatus("Settings saved.");
        if (regroup) { _dirty = true; RebuildSegments(); }
    }

    private void Help_Click(object sender, RoutedEventArgs e)
    {
        var help = new HelpWindow { Owner = this };
        if (help.ShowDialog() == true && help.InsertExample) SampleEnglish_Click(sender, e);
    }

    // ---------- Voice preview ----------

    private string SampleFor(string characterName)
    {
        var sample = ScriptParser.Parse(ScriptBox.Text)
            .FirstOrDefault(l => l.Speaker.Equals(characterName, StringComparison.OrdinalIgnoreCase))?.Text;
        if (string.IsNullOrWhiteSpace(sample)) sample = "Hello! This is how I sound in your story.";
        return sample.Length > 160 ? sample[..160] : sample;
    }

    /// <summary>Creates a short clip with the given voice and plays it. Returns a problem description, or null when playing.</summary>
    private async Task<string?> PlayPreviewAsync(string voiceId, string? style, string sample)
    {
        var provider = VoiceIds.ProviderOf(voiceId);
        var router = CreateRouter(3);
        if (!router.Has(provider))
        {
            return $"No {ProviderInfo.Name(provider)} key yet – add one under “🔑 API keys”.";
        }
        try
        {
            var pcm = await router.SynthesizeTextAsync(sample, voiceId, style);
            var path = Path.Combine(AppPaths.TempDir, $"voice-{Guid.NewGuid():N}.wav");
            await File.WriteAllBytesAsync(path, WavAudio.WrapPcm(pcm));
            PlayFile(path, 1);
            return null;
        }
        catch (Exception ex)
        {
            Log.Error("Voice preview failed", ex);
            return "Voice preview failed: " + ex.Message;
        }
    }

    private async void PreviewVoice_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: CharacterRow row } button) return;
        if (!EnsureAccounts()) return;

        button.IsEnabled = false;
        var name = _registry.Find(row.Voice)?.Name ?? row.Voice;
        SetStatus($"Creating a preview of {name}…");
        try
        {
            var problem = await PlayPreviewAsync(row.Voice, row.Style, SampleFor(row.Name));
            SetStatus(problem ?? $"Playing the voice “{name}” for {row.Name}.");
        }
        finally
        {
            button.IsEnabled = true;
        }
    }

    private void ChooseVoice_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: CharacterRow row }) return;
        var picker = new VoicePickerWindow(row.Name, _registry, row.Voice,
            async voice => await PlayPreviewAsync(voice.Id, row.Style, SampleFor(row.Name))) { Owner = this };
        if (picker.ShowDialog() == true && picker.SelectedVoiceId is { } id)
        {
            _registry.Ensure(id);
            row.Voice = id;
            SetStatus($"{row.Name} now speaks with {_registry.Find(id)?.Name ?? id}.");
        }
    }

    private void AutoAssign_Click(object sender, RoutedEventArgs e)
    {
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var row in _cast)
        {
            var voice = VoiceCatalog.PickVoice(0, row.Name);
            for (var i = 0; i < 64; i++)
            {
                var candidate = VoiceCatalog.PickVoice(i, row.Name);
                voice = candidate;
                if (!used.Contains(candidate) || row.Name.Equals(ScriptParser.Narrator, StringComparison.OrdinalIgnoreCase)) break;
            }
            used.Add(voice);
            row.Voice = voice;
        }
        SetStatus("Every character now has a different Gemini voice.");
    }

    // ---------- Generation ----------

    private void SetRunning(bool running)
    {
        _running = running;
        CancelButton.IsEnabled = running;
        ScriptBox.IsReadOnly = running;
        TitleBox.IsReadOnly = running;
        StoryCombo.IsEnabled = !running;
        CastList.IsEnabled = !running;
        AutoAssignButton.IsEnabled = !running;
        SettingsButton.IsEnabled = !running;
        UpdateSummary();
    }

    private async void Generate_Click(object sender, RoutedEventArgs e) => await RunGenerationAsync(null);

    private async void Redo_Click(object sender, RoutedEventArgs e)
    {
        if (_running) return;
        var selected = SegmentsList.SelectedItems.OfType<SegmentRow>().ToList();
        if (selected.Count == 0)
        {
            SetStatus("Select one or more parts in the list first.");
            return;
        }
        foreach (var row in selected)
        {
            var key = row.Group.ContentKey;
            foreach (var k in _pool.Keys.Where(k => k.StartsWith(key + "|", StringComparison.Ordinal)).ToList()) _pool.Remove(k);
            row.AudioPath = null;
            row.Error = null;
            row.Status = SegmentStatus.Pending;
        }
        await RunGenerationAsync(new HashSet<int>(selected.Select(s => s.Group.Position)));
    }

    private async Task RunGenerationAsync(HashSet<int>? onlyPositions)
    {
        if (_running) return;
        if (string.IsNullOrWhiteSpace(ScriptBox.Text))
        {
            SetStatus("Write or open a script first.");
            return;
        }
        if (!EnsureAccounts()) return;

        StopPlayback();
        PersistStory();
        var targets = _segments
            .Where(s => s.Status != SegmentStatus.Done && (onlyPositions == null || onlyPositions.Contains(s.Group.Position)))
            .ToList();
        if (_segments.Count == 0 || targets.Count == 0)
        {
            SetStatus(_segments.Count == 0 ? "Nothing to generate yet." : "Everything is already generated. Press “Export audio”.");
            return;
        }

        var library = CurrentLibrary();
        var router = CreateRouter();
        var missing = router.MissingProviders(targets.SelectMany(t => t.Group.Speakers).Distinct()
            .Select(speaker => TtsRouter.VoiceFor(library, speaker)));
        if (missing.Count > 0)
        {
            var names = string.Join(" and ", missing.Select(ProviderInfo.Name));
            SetStatus($"Missing {names} key.");
            MessageBox.Show(this,
                $"Some characters use {names} voices, but no {names} key is connected.\n\nOpen “🔑 API keys” and add one, or choose another voice for those characters.",
                "Gemini-Only Story Engine", MessageBoxButton.OK, MessageBoxImage.Information);
            ShowApiKeyDialog();
            return;
        }
        var audioDir = AppPaths.AudioDir(_storyId);
        var rows = _segments.ToDictionary(s => s.Group.Position);
        var alreadyDone = _segments.Count(s => s.Status == SegmentStatus.Done);
        var total = _segments.Count;
        string? fatalMessage = null;

        var queue = new GenerationQueue { MinInterval = TimeSpan.FromSeconds(_settings.RequestDelaySeconds) };

        _cts = new CancellationTokenSource();
        SetRunning(true);
        SetStatus($"Generating {targets.Count} part(s)…");

        var progress = new Progress<QueueProgress>(p =>
        {
            if (rows.TryGetValue(p.Position, out var row) && row.Status != SegmentStatus.Done) row.Status = p.Status;
            GenProgress.Value = 100.0 * (alreadyDone + p.Completed) / Math.Max(1, total);
            ProgressText.Text = $"{alreadyDone + p.Completed} / {total} parts";
            SetStatus(p.Status == SegmentStatus.Generating
                ? $"Generating part {p.Position + 1} of {total}…"
                : $"Part {p.Position + 1}: {p.Status}{(p.Error is null ? "" : " – " + p.Error)}");
        });

        IReadOnlyList<QueueItemResult> results = Array.Empty<QueueItemResult>();
        try
        {
            results = await queue.RunAsync(
                targets.Select(t => t.Group).ToList(),
                (group, ct) => router.SynthesizeAsync(group, library, ct),
                progress,
                _cts.Token,
                async r =>
                {
                    var row = rows[r.Position];
                    string? path = null;
                    if (r.Status == SegmentStatus.Done && r.Pcm != null)
                    {
                        // Save immediately so finished audio survives a crash, Stop, or closing the app.
                        path = Path.Combine(audioDir, $"seg-{Guid.NewGuid():N}.wav");
                        await File.WriteAllBytesAsync(path, WavAudio.WrapPcm(r.Pcm));
                    }
                    var oldPath = row.AudioPath;
                    if (r.Status != SegmentStatus.Pending) _db.UpdateSegment(row.DbId, r.Status, path, r.Error, row.VoiceSig);

                    await Dispatcher.InvokeAsync(() =>
                    {
                        row.Status = r.Status;
                        row.Error = r.Error;
                        if (r.Status == SegmentStatus.Done)
                        {
                            row.AudioPath = path;
                            _pool[row.Group.ContentKey + "|" + row.VoiceSig] = Snapshot(row);
                        }
                        UpdateSummary();
                    });
                    if (path != null && oldPath != null && !oldPath.Equals(path, StringComparison.OrdinalIgnoreCase))
                    {
                        try { File.Delete(oldPath); } catch (IOException) { }
                    }
                    if (r.Fatal) fatalMessage = r.Error;
                });
        }
        catch (Exception ex)
        {
            Log.Error("Generation crashed", ex);
            SetStatus("Generation error: " + ex.Message);
            MessageBox.Show(this, "Generation stopped unexpectedly:\n\n" + ex.Message, "Gemini-Only Story Engine", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        finally
        {
            _cts?.Dispose();
            _cts = null;
            SetRunning(false);
        }

        var ready = _segments.Count(s => s.Status == SegmentStatus.Done);
        var failed = results.Count(r => r.Status == SegmentStatus.Failed);
        if (fatalMessage != null)
        {
            SetStatus("Stopped: " + fatalMessage);
            MessageBox.Show(this, fatalMessage, "Generation stopped", MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        else if (results.Any(r => r.Status == SegmentStatus.Pending) || (_closeAfterRun))
        {
            SetStatus($"Stopped. {ready} of {_segments.Count} parts are ready – press “Generate audio” to continue.");
        }
        else if (failed > 0)
        {
            SetStatus($"{failed} part(s) failed. Select a failed part to see why, then press “Generate audio” to retry them.");
        }
        else
        {
            SetStatus($"🎉 Done! {ready} of {_segments.Count} parts are ready. Press “Export audio” to save the story.");
        }

        if (_closeAfterRun) Close();
    }

    private void Cancel_Click(object sender, RoutedEventArgs e)
    {
        _cts?.Cancel();
        SetStatus("Stopping…");
    }

    // ---------- Playback ----------

    private void PlayFile(string path, int mode)
    {
        _player.Stop();
        _player.Open(new Uri(path));
        _player.Play();
        _playing = true;
        _lastPlayMode = mode;
        UpdatePlayButtons();
    }

    private void StopPlayback(string? status = null)
    {
        if (_playing) _player.Stop();
        _playing = false;
        UpdatePlayButtons();
        if (status != null) SetStatus(status);
    }

    private void UpdatePlayButtons()
    {
        PlayButton.Content = _playing && _lastPlayMode == 1 ? "⏹ Stop audio" : "🔊 Play selected";
        PlayAllButton.Content = _playing && _lastPlayMode == 2 ? "⏹ Stop audio" : "🎧 Play whole story";
    }

    private void Play_Click(object sender, RoutedEventArgs e)
    {
        if (_playing && _lastPlayMode == 1 && sender == PlayButton)
        {
            StopPlayback("Stopped.");
            return;
        }
        if (SegmentsList.SelectedItem is SegmentRow { AudioPath: { } path } && File.Exists(path))
        {
            PlayFile(path, 1);
            SetStatus("Playing the selected part…");
        }
        else
        {
            SetStatus("Select a part that is “✔ Ready” to play it.");
        }
    }

    private void Segments_DoubleClick(object sender, MouseButtonEventArgs e)
    {
        if (SegmentsList.SelectedItem is SegmentRow { AudioPath: { } path } && File.Exists(path))
        {
            PlayFile(path, 1);
            SetStatus("Playing the selected part…");
        }
    }

    private void Segments_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (SegmentsList.SelectedItem is SegmentRow { Status: SegmentStatus.Failed, Error: { } err }) SetStatus("This part failed: " + err);
    }

    private void CopyText_Click(object sender, RoutedEventArgs e)
    {
        if (SegmentsList.SelectedItem is SegmentRow row)
        {
            try { Clipboard.SetText(row.Group.Text); SetStatus("Text copied."); }
            catch (System.Runtime.InteropServices.COMException) { SetStatus("Could not access the clipboard."); }
        }
    }

    private async void PlayAll_Click(object sender, RoutedEventArgs e)
    {
        if (_playing && _lastPlayMode == 2)
        {
            StopPlayback("Stopped.");
            return;
        }
        var files = ReadyFiles();
        if (files.Count == 0)
        {
            SetStatus("Nothing generated yet.");
            return;
        }
        try
        {
            SetStatus("Preparing the whole story…");
            var gap = _settings.GapSeconds;
            var wav = await Task.Run(() => WavAudio.Merge(files.Select(File.ReadAllBytes), gap));
            var path = Path.Combine(AppPaths.TempDir, $"story-{Guid.NewGuid():N}.wav");
            await File.WriteAllBytesAsync(path, wav);
            PlayFile(path, 2);
            SetStatus("Playing the whole story…");
        }
        catch (Exception ex)
        {
            Log.Error("Play all failed", ex);
            SetStatus("Could not play the story: " + ex.Message);
        }
    }

    // ---------- Export ----------

    private List<string> ReadyFiles() => _segments
        .Where(s => s.Status == SegmentStatus.Done && s.AudioPath != null && File.Exists(s.AudioPath))
        .OrderBy(s => s.Group.Position)
        .Select(s => s.AudioPath!)
        .ToList();

    private async void Export_Click(object sender, RoutedEventArgs e)
    {
        var files = ReadyFiles();
        if (files.Count == 0)
        {
            SetStatus("Nothing to export yet. Press “Generate audio” first.");
            return;
        }
        if (files.Count < _segments.Count)
        {
            var answer = MessageBox.Show(this,
                $"Only {files.Count} of {_segments.Count} parts are generated. The export will skip the missing parts.\n\nExport anyway?",
                "Export audio", MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (answer != MessageBoxResult.Yes) return;
        }

        var dialog = new SaveFileDialog
        {
            Title = "Export your audio story",
            Filter = "MP3 audio (*.mp3)|*.mp3|WAV audio – best quality (*.wav)|*.wav|FLAC audio – needs FFmpeg (*.flac)|*.flac|OGG audio – needs FFmpeg (*.ogg)|*.ogg",
            FileName = SafeFileName(TitleBox.Text, "story"),
            AddExtension = true,
            DefaultExt = ".mp3",
            OverwritePrompt = true,
        };
        if (dialog.ShowDialog(this) != true) return;

        var target = dialog.FileName;
        var extension = Path.GetExtension(target).ToLowerInvariant();
        var gap = _settings.GapSeconds;
        var normalize = _settings.Normalize;
        var kbps = _settings.Mp3Kbps;
        var title = TitleBox.Text.Trim();

        ExportButton.IsEnabled = false;
        SetStatus("Exporting…");
        try
        {
            var pcm = await Task.Run(() =>
            {
                var merged = WavAudio.MergePcm(files.Select(f => WavAudio.ReadPcm(File.ReadAllBytes(f))), gap);
                return normalize ? WavAudio.NormalizePeak(merged) : merged;
            });

            switch (extension)
            {
                case ".wav":
                    await File.WriteAllBytesAsync(target, WavAudio.WrapPcm(pcm));
                    break;
                case ".mp3":
                    await Task.Run(() => Mp3Encoder.EncodePcm(pcm, target, kbps, title));
                    break;
                default:
                    await ExportWithFfmpegAsync(pcm, target);
                    break;
            }

            SetStatus("Exported to " + target);
            var open = MessageBox.Show(this, $"Your story was exported:\n\n{target}\n\nShow it in the folder?", "Export finished",
                MessageBoxButton.YesNo, MessageBoxImage.Information);
            if (open == MessageBoxResult.Yes)
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{target}\"") { UseShellExecute = true });
            }
        }
        catch (Exception ex)
        {
            Log.Error("Export failed", ex);
            SetStatus("Export failed: " + ex.Message);
            MessageBox.Show(this, "The export did not work:\n\n" + ex.Message + "\n\nTip: choose WAV, which always works.", "Export failed",
                MessageBoxButton.OK, MessageBoxImage.Warning);
        }
        finally
        {
            UpdateSummary();
        }
    }

    private static async Task ExportWithFfmpegAsync(byte[] pcm, string target)
    {
        var ffmpeg = new FfmpegAudioProcessor();
        if (!await ffmpeg.IsAvailableAsync())
        {
            throw new InvalidOperationException("FFmpeg was not found. MP3 and WAV need no extra software – choose one of those, or install FFmpeg for FLAC/OGG.");
        }
        var temp = Path.Combine(AppPaths.TempDir, $"export-{Guid.NewGuid():N}.wav");
        try
        {
            await File.WriteAllBytesAsync(temp, WavAudio.WrapPcm(pcm));
            await ffmpeg.ConvertAsync(temp, target, normalize: false);
        }
        finally
        {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }
}
