using System.ComponentModel;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Data;
using System.Windows.Input;
using GeminiStoryEngine.Core;

namespace GeminiStoryEngine.Desktop;

/// <summary>A searchable, scrollable list of every voice from every connected provider.</summary>
public partial class VoicePickerWindow : Window
{
    private readonly ListCollectionView _view;
    private readonly Func<VoiceOption, Task<string?>> _previewer;

    public string? SelectedVoiceId { get; private set; }

    public VoicePickerWindow(string characterName, VoiceRegistry registry, string? currentVoiceId, Func<VoiceOption, Task<string?>> previewer)
    {
        InitializeComponent();
        _previewer = previewer;
        HeaderText.Text = $"Choose a voice for “{characterName}”";

        ProviderFilter.ItemsSource = new[] { "All services" }.Concat(ProviderInfo.All.Select(ProviderInfo.Name)).ToList();
        ProviderFilter.SelectedIndex = 0;
        GenderFilter.ItemsSource = new[] { "Any voice", "Female", "Male" };
        GenderFilter.SelectedIndex = 0;

        // Own view so grouping and filtering never affect other windows.
        _view = (ListCollectionView)new CollectionViewSource { Source = registry.Options }.View;
        _view.GroupDescriptions.Add(new PropertyGroupDescription(nameof(VoiceOption.Group)));
        _view.Filter = Matches;
        VoiceList.ItemsSource = _view;

        var current = registry.Find(currentVoiceId);
        if (current != null)
        {
            VoiceList.SelectedItem = current;
            Loaded += (_, _) => VoiceList.ScrollIntoView(current);
        }
        UpdateCount();
        Loaded += (_, _) => SearchBox.Focus();
    }

    private bool Matches(object item)
    {
        if (item is not VoiceOption v) return false;

        var provider = ProviderFilter?.SelectedIndex ?? 0;
        if (provider > 0 && v.Provider != ProviderInfo.All[provider - 1]) return false;

        var gender = GenderFilter?.SelectedIndex ?? 0;
        if (gender == 1 && v.Gender != VoiceGender.Female) return false;
        if (gender == 2 && v.Gender != VoiceGender.Male) return false;

        var query = (SearchBox?.Text ?? "").Trim().ToLowerInvariant();
        if (query.Length == 0) return true;
        return query.Split(' ', StringSplitOptions.RemoveEmptyEntries).All(word => v.SearchText.Contains(word));
    }

    private void Filter_Changed(object sender, RoutedEventArgs e)
    {
        if (_view == null) return;
        SearchHint.Visibility = SearchBox.Text.Length == 0 ? Visibility.Visible : Visibility.Collapsed;
        _view.Refresh();
        UpdateCount();
    }

    private void UpdateCount()
    {
        var total = ((System.Collections.ObjectModel.ObservableCollection<VoiceOption>)_view.SourceCollection).Count;
        CountText.Text = _view.Count == total ? $"{total} voices available" : $"{_view.Count} of {total} voices shown";
        UseButton.IsEnabled = VoiceList.SelectedItem is VoiceOption;
    }

    private void VoiceList_SelectionChanged(object sender, SelectionChangedEventArgs e) =>
        UseButton.IsEnabled = VoiceList.SelectedItem is VoiceOption;

    private void VoiceList_DoubleClick(object sender, MouseButtonEventArgs e)
    {
        // Ignore double clicks on the ▶ button itself.
        if (e.OriginalSource is DependencyObject d && FindParent<Button>(d) != null) return;
        if (VoiceList.SelectedItem is VoiceOption) Use_Click(sender, e);
    }

    private static T? FindParent<T>(DependencyObject child) where T : DependencyObject
    {
        for (var node = child; node != null; node = System.Windows.Media.VisualTreeHelper.GetParent(node) ?? LogicalTreeHelper.GetParent(node))
        {
            if (node is T t) return t;
        }
        return null;
    }

    private void Use_Click(object sender, RoutedEventArgs e)
    {
        if (VoiceList.SelectedItem is not VoiceOption v) return;
        SelectedVoiceId = v.Id;
        DialogResult = true;
    }

    private async void Hear_Click(object sender, RoutedEventArgs e)
    {
        if (sender is not Button { Tag: VoiceOption voice } button) return;
        VoiceList.SelectedItem = voice;
        button.IsEnabled = false;
        PreviewStatus.Text = $"Creating a preview of {voice.Name}…";
        try
        {
            var problem = await _previewer(voice);
            PreviewStatus.Text = problem ?? $"Playing {voice.Name}.";
        }
        catch (Exception ex)
        {
            Log.Error("Voice preview failed", ex);
            PreviewStatus.Text = "Preview failed: " + ex.Message;
        }
        finally
        {
            button.IsEnabled = true;
        }
    }
}
