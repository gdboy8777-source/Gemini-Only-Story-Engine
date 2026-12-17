using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Media;
using System.Windows.Navigation;
using GeminiStoryEngine.Core;

namespace GeminiStoryEngine.Desktop;

/// <summary>Adds, tests, pauses and removes API keys for all services, and loads the voices that come with them.</summary>
public partial class AccountsWindow : Window
{
    private sealed record ProviderItem(TtsProvider Provider)
    {
        public string Name => $"{ProviderInfo.Icon(Provider)}  {ProviderInfo.Name(Provider)}";
    }

    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(60) };

    private readonly ObservableCollection<ApiAccount> _accounts;
    private readonly VoiceRegistry _registry;
    private readonly AppSettings _settings;

    public AccountsWindow(AppSettings settings, VoiceRegistry registry)
    {
        InitializeComponent();
        _settings = settings;
        _registry = registry;
        _accounts = new ObservableCollection<ApiAccount>(AccountStore.Load());

        var view = (ListCollectionView)new CollectionViewSource { Source = _accounts }.View;
        view.GroupDescriptions.Add(new PropertyGroupDescription(nameof(ApiAccount.ProviderName)));
        view.SortDescriptions.Add(new SortDescription(nameof(ApiAccount.Provider), ListSortDirection.Ascending));
        AccountList.ItemsSource = view;

        ProviderBox.ItemsSource = ProviderInfo.All.Select(p => new ProviderItem(p)).ToList();
        ProviderBox.SelectedIndex = 0;
        _accounts.CollectionChanged += (_, _) => RefreshState();
        RefreshState();
    }

    private TtsProvider SelectedProvider => (ProviderBox.SelectedItem as ProviderItem)?.Provider ?? TtsProvider.Gemini;

    private void RefreshState()
    {
        EmptyText.Visibility = _accounts.Count == 0 ? Visibility.Visible : Visibility.Collapsed;
        RefreshButton.IsEnabled = _accounts.Any(a => a.Provider == TtsProvider.ElevenLabs && a.Enabled);
        var count = (TtsProvider p) => _registry.Options.Count(o => o.Provider == p && !o.Detail.StartsWith("not loaded", StringComparison.Ordinal));
        VoiceSummary.Text = $"Voices available:  Gemini {count(TtsProvider.Gemini)}  ·  OpenAI {count(TtsProvider.OpenAI)}  ·  ElevenLabs {count(TtsProvider.ElevenLabs)}";
    }

    private void Show(string text, string brushKey)
    {
        ResultText.Text = text;
        ResultText.Foreground = (Brush)FindResource(brushKey);
    }

    private void Link_Navigate(object sender, RequestNavigateEventArgs e)
    {
        try { Process.Start(new ProcessStartInfo(e.Uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception ex) { Log.Error("Could not open link", ex); }
        e.Handled = true;
    }

    private void ProviderBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        var p = SelectedProvider;
        ProviderHelp.Text = ProviderInfo.KeyHelp(p);
        KeyLink.NavigateUri = new Uri(ProviderInfo.KeyUrl(p));
        KeyLink.Inlines.Clear();
        KeyLink.Inlines.Add($"Get a {ProviderInfo.Name(p)} key");
        LabelBox.Text = "";
        ResultText.Text = "";
    }

    private void Save() => AccountStore.Save(_accounts);

    private void Toggle_Click(object sender, RoutedEventArgs e)
    {
        Save();
        RefreshState();
    }

    private void Remove_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: ApiAccount account }) return;
        var answer = MessageBox.Show(this, $"Remove “{account.Label}” ({account.ProviderName}, {account.KeyTail})?", "Remove key",
            MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No);
        if (answer != MessageBoxResult.Yes) return;
        _accounts.Remove(account);
        Save();
    }

    private string DefaultLabel(TtsProvider provider)
    {
        var n = _accounts.Count(a => a.Provider == provider) + 1;
        return $"{ProviderInfo.Name(provider)} key {n}";
    }

    private async void Add_Click(object sender, RoutedEventArgs e)
    {
        var key = KeyBox.Password.Trim();
        if (key.Length == 0)
        {
            Show("Please paste your API key first.", "DangerBrush");
            return;
        }
        var provider = SelectedProvider;
        if (_accounts.Any(a => a.Provider == provider && a.Key == key))
        {
            Show("This key is already in your list.", "DangerBrush");
            return;
        }

        var account = new ApiAccount
        {
            Provider = provider,
            Key = key,
            Label = string.IsNullOrWhiteSpace(LabelBox.Text) ? DefaultLabel(provider) : LabelBox.Text.Trim(),
        };

        AddButton.IsEnabled = false;
        Show("Testing the key…", "MutedBrush");
        try
        {
            var message = await TestAsync(account);
            Accept(account, message);
        }
        catch (GeminiApiException ex) when (provider == TtsProvider.Gemini && ex.StatusCode == HttpStatusCode.TooManyRequests)
        {
            // The server knows the key (the quota is merely used up right now): keep it.
            Accept(account, "✔ Key saved. (Google reports the quota is used up right now – that is fine, it works again later.)");
        }
        catch (Exception ex)
        {
            Log.Error("API key test failed", ex);
            Show("✖ " + ex.Message, "DangerBrush");
            var save = MessageBox.Show(this, "The test did not succeed. Save this key anyway?", "API key",
                MessageBoxButton.YesNo, MessageBoxImage.Question, MessageBoxResult.No);
            if (save == MessageBoxResult.Yes) Accept(account, "Key saved without a successful test.");
        }
        finally
        {
            AddButton.IsEnabled = true;
        }
    }

    private void Accept(ApiAccount account, string message)
    {
        _accounts.Add(account);
        Save();
        KeyBox.Clear();
        LabelBox.Text = "";
        Show(message, "SuccessBrush");
        if (account.Provider == TtsProvider.OpenAI) _registry.AddVoices(OpenAiVoices.All);
        RefreshState();
    }

    private async Task<string> TestAsync(ApiAccount account)
    {
        switch (account.Provider)
        {
            case TtsProvider.OpenAI:
                await new OpenAiTtsClient(Http, account.Key, _settings.OpenAiModel).TestKeyAsync();
                return $"✔ The key works. {OpenAiVoices.All.Count} OpenAI voices were added to your voice lists.";

            case TtsProvider.ElevenLabs:
                var voices = await new ElevenLabsClient(Http, account.Key, _settings.ElevenModel).ListVoicesAsync();
                MergeElevenVoices(voices);
                return $"✔ The key works. {voices.Count} ElevenLabs voices were added to your voice lists.";

            default:
                var router = new TtsRouter(Http, new[] { account }, _settings.RouterModels) { MaxAttempts = 2, RetryBaseDelay = TimeSpan.FromSeconds(1) };
                var pcm = await router.SynthesizeTextAsync("Hello!", "Kore");
                return $"✔ The key works ({pcm.Length / 1024} KB of audio received).";
        }
    }

    private void MergeElevenVoices(IReadOnlyList<VoiceOption> voices)
    {
        _registry.AddVoices(voices);
        VoiceCache.SaveEleven(_registry.Options.Where(o => o.Provider == TtsProvider.ElevenLabs && !o.Detail.StartsWith("not loaded", StringComparison.Ordinal)));
    }

    private async void Refresh_Click(object sender, RoutedEventArgs e)
    {
        RefreshButton.IsEnabled = false;
        VoiceSummary.Text = "Loading voices from ElevenLabs…";
        try
        {
            var total = 0;
            foreach (var account in _accounts.Where(a => a.Provider == TtsProvider.ElevenLabs && a.Enabled))
            {
                var voices = await new ElevenLabsClient(Http, account.Key, _settings.ElevenModel).ListVoicesAsync();
                MergeElevenVoices(voices);
                total += voices.Count;
            }
            Show($"✔ {total} ElevenLabs voices loaded.", "SuccessBrush");
        }
        catch (Exception ex)
        {
            Log.Error("Loading ElevenLabs voices failed", ex);
            Show("✖ " + ex.Message, "DangerBrush");
        }
        finally
        {
            RefreshState();
        }
    }

    private void Close_Click(object sender, RoutedEventArgs e) => DialogResult = true;
}
