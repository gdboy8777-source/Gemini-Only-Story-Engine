using System.Threading;
using System.Windows;
using System.Windows.Threading;

namespace GeminiStoryEngine.Desktop;

public partial class App : Application
{
    private Mutex? _singleInstance;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        DispatcherUnhandledException += OnDispatcherUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
            Log.Error("Unhandled exception", args.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, args) =>
        {
            Log.Error("Unobserved task exception", args.Exception);
            args.SetObserved();
        };

        _singleInstance = new Mutex(true, "GeminiOnlyStoryEngine.SingleInstance", out var isFirst);
        if (!isFirst)
        {
            MessageBox.Show(
                "Gemini-Only Story Engine is already running.\n\nLook for its window on the taskbar.",
                "Already running", MessageBoxButton.OK, MessageBoxImage.Information);
            Shutdown();
            return;
        }

        try
        {
            new MainWindow().Show();
        }
        catch (Exception ex)
        {
            Log.Error("Startup failed", ex);
            MessageBox.Show(
                $"The app could not start:\n\n{ex.Message}\n\nDetails were written to:\n{AppPaths.LogFile}",
                "Gemini-Only Story Engine", MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown(1);
        }
    }

    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        Log.Error("UI exception", e.Exception);
        MessageBox.Show(
            $"Something went wrong, but your work is safe:\n\n{e.Exception.Message}\n\nDetails were written to:\n{AppPaths.LogFile}",
            "Gemini-Only Story Engine", MessageBoxButton.OK, MessageBoxImage.Warning);
        e.Handled = true;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _singleInstance?.ReleaseMutex();
        _singleInstance?.Dispose();
        base.OnExit(e);
    }
}
