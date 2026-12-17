using System.Diagnostics;
using System.Net.Http;
using System.Windows;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Navigation;
using GeminiStoryEngine.Core;

namespace GeminiStoryEngine.Desktop;

public partial class ApiKeyWindow : Window
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(60) };
    private readonly string _model;

    public ApiKeyWindow(string model)
    {
        InitializeComponent();
        _model = model;
        var existing = ApiKeyStore.Load();
        CurrentKeyText.Text = existing == null
            ? "No key saved yet."
            : $"A key is saved (ends with …{existing[^Math.Min(4, existing.Length)..]}). Paste a new one to replace it.";
        ClearButton.IsEnabled = existing != null;
    }

    private void Link_Navigate(object sender, RequestNavigateEventArgs e)
    {
        try { Process.Start(new ProcessStartInfo(e.Uri.AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception ex) { Log.Error("Could not open link", ex); }
        e.Handled = true;
    }

    private void Show(string text, bool ok)
    {
        ResultText.Text = text;
        ResultText.Foreground = (Brush)FindResource(ok ? "SuccessBrush" : "DangerBrush");
    }

    private async void Save_Click(object sender, RoutedEventArgs e)
    {
        var key = KeyBox.Password.Trim();
        if (key.Length == 0)
        {
            Show("Please paste your API key first.", false);
            return;
        }

        SaveButton.IsEnabled = false;
        Show("Testing the key with a tiny request…", true);
        ResultText.Foreground = (Brush)FindResource("MutedBrush");
        try
        {
            var client = new GeminiTtsClient(Http, key, _model) { MaxAttempts = 2, RetryBaseDelay = TimeSpan.FromSeconds(1) };
            var pcm = await client.SynthesizeTextAsync("Hello!", "Kore");
            ApiKeyStore.Save(key);
            Show($"✔ The key works ({pcm.Length / 1024} KB of audio received). Saved.", true);
            await Task.Delay(900);
            DialogResult = true;
        }
        catch (GeminiApiException ex) when (ex.StatusCode is System.Net.HttpStatusCode.TooManyRequests)
        {
            // The key is valid (the server knows it) but the quota is currently used up: save anyway.
            ApiKeyStore.Save(key);
            Show("✔ Key saved. (Google reports the rate limit is reached right now – that is fine, try again in a minute.)", true);
        }
        catch (Exception ex)
        {
            Log.Error("API key test failed", ex);
            Show("✖ " + ex.Message, false);
            var save = MessageBox.Show(this, "The test did not succeed. Save this key anyway?", "Gemini API key",
                MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (save == MessageBoxResult.Yes)
            {
                ApiKeyStore.Save(key);
                DialogResult = true;
            }
        }
        finally
        {
            SaveButton.IsEnabled = true;
        }
    }

    private void Clear_Click(object sender, RoutedEventArgs e)
    {
        ApiKeyStore.Clear();
        DialogResult = false;
    }
}
