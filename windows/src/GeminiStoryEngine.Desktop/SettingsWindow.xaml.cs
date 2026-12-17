using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using GeminiStoryEngine.Core;

namespace GeminiStoryEngine.Desktop;

public partial class SettingsWindow : Window
{
    private readonly AppSettings _settings;

    public SettingsWindow(AppSettings settings)
    {
        InitializeComponent();
        _settings = settings;

        ModelBox.ItemsSource = GeminiModels.Available;
        ModelBox.SelectedValue = settings.Model;
        if (ModelBox.SelectedItem == null) ModelBox.SelectedIndex = 0;
        OpenAiModelBox.ItemsSource = OpenAiModels.Suggestions;
        OpenAiModelBox.Text = settings.OpenAiModel;
        ElevenModelBox.ItemsSource = ElevenLabsModels.Suggestions;
        ElevenModelBox.Text = settings.ElevenModel;
        Mp3Box.ItemsSource = new[] { 96, 128, 192, 256, 320 };
        Mp3Box.SelectedItem = settings.Mp3Kbps;
        if (Mp3Box.SelectedItem == null) Mp3Box.SelectedItem = 128;
        GapBox.Text = settings.GapSeconds.ToString("0.0#", CultureInfo.CurrentCulture);
        MaxCharsBox.Text = settings.MaxChars.ToString(CultureInfo.CurrentCulture);
        DelayBox.Text = settings.RequestDelaySeconds.ToString("0.0#", CultureInfo.CurrentCulture);
        NormalizeBox.IsChecked = settings.Normalize;
    }

    private void ModelBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (ModelBox.SelectedItem is ModelInfo m) ModelHint.Text = m.Description;
    }

    private static bool TryNumber(string text, double min, double max, out double value) =>
        (double.TryParse(text, NumberStyles.Float, CultureInfo.CurrentCulture, out value) ||
         double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out value)) && value >= min && value <= max;

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        if (!TryNumber(GapBox.Text, 0, 5, out var gap))
        {
            MessageBox.Show(this, "The pause must be a number between 0 and 5 seconds.", "Settings");
            return;
        }
        if (!TryNumber(MaxCharsBox.Text, 200, 4000, out var maxChars))
        {
            MessageBox.Show(this, "Max characters must be a number between 200 and 4000.", "Settings");
            return;
        }
        if (!TryNumber(DelayBox.Text, 0, 60, out var delay))
        {
            MessageBox.Show(this, "The wait between requests must be between 0 and 60 seconds.", "Settings");
            return;
        }
        _settings.Model = (string?)ModelBox.SelectedValue ?? GeminiModels.Default;
        _settings.OpenAiModel = string.IsNullOrWhiteSpace(OpenAiModelBox.Text) ? OpenAiModels.Default : OpenAiModelBox.Text.Trim();
        _settings.ElevenModel = string.IsNullOrWhiteSpace(ElevenModelBox.Text) ? ElevenLabsModels.Default : ElevenModelBox.Text.Trim();
        _settings.GapSeconds = gap;
        _settings.MaxChars = (int)maxChars;
        _settings.RequestDelaySeconds = delay;
        _settings.Mp3Kbps = Mp3Box.SelectedItem is int k ? k : 128;
        _settings.Normalize = NormalizeBox.IsChecked == true;
        DialogResult = true;
    }

    private static void OpenPath(string path)
    {
        try { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
        catch (Exception ex) { Log.Error("Could not open " + path, ex); }
    }

    private void OpenData_Click(object sender, RoutedEventArgs e) => OpenPath(AppPaths.DataDir);

    private void OpenLog_Click(object sender, RoutedEventArgs e)
    {
        if (!File.Exists(AppPaths.LogFile)) Log.Info("Log opened from settings.");
        OpenPath(AppPaths.LogFile);
    }
}
