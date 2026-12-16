using System.Windows;

namespace GeminiStoryEngine.Desktop;

public partial class ApiKeyWindow : Window
{
    public ApiKeyWindow()
    {
        InitializeComponent();
    }

    private void Save_Click(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(KeyBox.Password))
        {
            MessageBox.Show(this, "Please paste an API key.", "Gemini API key");
            return;
        }
        ApiKeyStore.Save(KeyBox.Password);
        DialogResult = true;
    }

    private void Clear_Click(object sender, RoutedEventArgs e)
    {
        ApiKeyStore.Clear();
        DialogResult = false;
    }
}
