using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using GeminiStoryEngine.Core;
using GeminiStoryEngine.Core.Data;

namespace GeminiStoryEngine.Desktop;

public static class AppPaths
{
    public static string DataDir { get; } = EnsureDir(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GeminiStoryEngine"));

    public static string DatabasePath => Path.Combine(DataDir, "story-engine.db");

    public static string LogFile => Path.Combine(EnsureDir(Path.Combine(DataDir, "logs")), "app.log");

    public static string TempDir => EnsureDir(Path.Combine(Path.GetTempPath(), "GeminiStoryEngine"));

    public static string AudioDir(long storyId) => EnsureDir(Path.Combine(DataDir, "audio", $"story-{storyId}"));

    public static string AudioRoot => EnsureDir(Path.Combine(DataDir, "audio"));

    private static string EnsureDir(string path)
    {
        Directory.CreateDirectory(path);
        return path;
    }
}

/// <summary>Tiny file logger. Never logs API keys or script text.</summary>
public static class Log
{
    private static readonly object Gate = new();

    public static void Info(string message) => Write("INFO", message, null);

    public static void Error(string message, Exception? exception = null) => Write("ERROR", message, exception);

    private static void Write(string level, string message, Exception? exception)
    {
        try
        {
            lock (Gate)
            {
                var file = new FileInfo(AppPaths.LogFile);
                if (file.Exists && file.Length > 1_000_000) file.Delete();
                File.AppendAllText(AppPaths.LogFile,
                    $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} [{level}] {message}{(exception == null ? "" : Environment.NewLine + exception)}{Environment.NewLine}");
            }
        }
        catch (IOException)
        {
            // logging must never crash the app
        }
    }
}

/// <summary>
/// Stores the Gemini API key encrypted with Windows DPAPI (current user only) under %LocalAppData%.
/// The key is never written to the repository, installer, or logs. GEMINI_API_KEY is used as a fallback.
/// </summary>
public static class ApiKeyStore
{
    private static string FilePath => Path.Combine(AppPaths.DataDir, "apikey.bin");

    public static string? Load()
    {
        try
        {
            if (File.Exists(FilePath))
            {
                var plain = ProtectedData.Unprotect(File.ReadAllBytes(FilePath), null, DataProtectionScope.CurrentUser);
                var key = Encoding.UTF8.GetString(plain).Trim();
                if (key.Length > 0) return key;
            }
        }
        catch (CryptographicException)
        {
            // Unreadable (e.g. different Windows user): fall through to the environment variable.
        }
        var fromEnv = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
        return string.IsNullOrWhiteSpace(fromEnv) ? null : fromEnv.Trim();
    }

    public static void Save(string apiKey)
    {
        var protectedBytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(apiKey.Trim()), null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(FilePath, protectedBytes);
    }

    public static void Clear()
    {
        if (File.Exists(FilePath)) File.Delete(FilePath);
    }
}

/// <summary>User preferences, stored in the local SQLite database.</summary>
public sealed class AppSettings
{
    public string Model { get; set; } = GeminiModels.Default;
    public double GapSeconds { get; set; } = 0.6;
    public int Mp3Kbps { get; set; } = 128;
    public bool Normalize { get; set; } = true;
    public int MaxChars { get; set; } = 1500;
    public double RequestDelaySeconds { get; set; } = 1.0;
    public long LastStoryId { get; set; }

    public AppSettings Clone() => (AppSettings)MemberwiseClone();

    public static AppSettings Load(StoryDatabase db)
    {
        var s = new AppSettings();
        s.Model = db.GetSetting("model") is { Length: > 0 } m ? m : s.Model;
        s.GapSeconds = ReadDouble(db, "gap", s.GapSeconds, 0, 5);
        s.Mp3Kbps = (int)ReadDouble(db, "mp3kbps", s.Mp3Kbps, 32, 320);
        s.Normalize = db.GetSetting("normalize") is not "0";
        s.MaxChars = (int)ReadDouble(db, "maxchars", s.MaxChars, 200, 4000);
        s.RequestDelaySeconds = ReadDouble(db, "delay", s.RequestDelaySeconds, 0, 60);
        s.LastStoryId = (long)ReadDouble(db, "laststory", 0, 0, long.MaxValue);
        return s;
    }

    public void Save(StoryDatabase db)
    {
        db.SetSetting("model", Model);
        db.SetSetting("gap", GapSeconds.ToString(CultureInfo.InvariantCulture));
        db.SetSetting("mp3kbps", Mp3Kbps.ToString(CultureInfo.InvariantCulture));
        db.SetSetting("normalize", Normalize ? "1" : "0");
        db.SetSetting("maxchars", MaxChars.ToString(CultureInfo.InvariantCulture));
        db.SetSetting("delay", RequestDelaySeconds.ToString(CultureInfo.InvariantCulture));
        db.SetSetting("laststory", LastStoryId.ToString(CultureInfo.InvariantCulture));
    }

    private static double ReadDouble(StoryDatabase db, string key, double fallback, double min, double max) =>
        double.TryParse(db.GetSetting(key), NumberStyles.Float, CultureInfo.InvariantCulture, out var v)
            ? Math.Clamp(v, min, max)
            : fallback;
}
