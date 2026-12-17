using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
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
/// Stores all API keys (Gemini, OpenAI, ElevenLabs) in one file, encrypted with Windows DPAPI (current user only)
/// under %LocalAppData%. Keys are never written to the repository, installer, or logs.
/// An older single-key file (v0.3) is migrated automatically; GEMINI_API_KEY is used as a fallback.
/// </summary>
public static class AccountStore
{
    private static string FilePath => Path.Combine(AppPaths.DataDir, "accounts.bin");
    private static string LegacyFilePath => Path.Combine(AppPaths.DataDir, "apikey.bin");

    /// <summary>The keys the user saved.</summary>
    public static List<ApiAccount> Load()
    {
        var list = new List<ApiAccount>();
        try
        {
            if (File.Exists(FilePath))
            {
                var plain = ProtectedData.Unprotect(File.ReadAllBytes(FilePath), null, DataProtectionScope.CurrentUser);
                list = JsonSerializer.Deserialize<List<ApiAccount>>(Encoding.UTF8.GetString(plain)) ?? new List<ApiAccount>();
            }
            else if (File.Exists(LegacyFilePath))
            {
                var plain = ProtectedData.Unprotect(File.ReadAllBytes(LegacyFilePath), null, DataProtectionScope.CurrentUser);
                var key = Encoding.UTF8.GetString(plain).Trim();
                if (key.Length > 0)
                {
                    list.Add(new ApiAccount { Provider = TtsProvider.Gemini, Label = "Gemini key 1", Key = key });
                    Save(list);
                    File.Delete(LegacyFilePath);
                }
            }
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException or IOException)
        {
            // Unreadable (e.g. different Windows user): behave as if nothing was saved.
            Log.Error("Could not read the saved API keys", ex);
        }
        return list.Where(a => !string.IsNullOrWhiteSpace(a.Key)).ToList();
    }

    /// <summary>Saved keys plus the GEMINI_API_KEY environment variable when no Gemini key is saved.</summary>
    public static List<ApiAccount> LoadEffective()
    {
        var list = Load();
        if (!list.Any(a => a.Provider == TtsProvider.Gemini))
        {
            var fromEnv = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
            if (!string.IsNullOrWhiteSpace(fromEnv))
            {
                list.Add(new ApiAccount { Id = "env", Provider = TtsProvider.Gemini, Label = "GEMINI_API_KEY", Key = fromEnv.Trim() });
            }
        }
        return list;
    }

    public static void Save(IEnumerable<ApiAccount> accounts)
    {
        var json = JsonSerializer.Serialize(accounts.ToList());
        var protectedBytes = ProtectedData.Protect(Encoding.UTF8.GetBytes(json), null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(FilePath, protectedBytes);
    }
}

/// <summary>Keeps the ElevenLabs voice list on disk so it is available instantly (and offline) at the next start.</summary>
public static class VoiceCache
{
    private sealed record Entry(string Id, string Name, string Detail, int Gender);

    private static string FilePath => Path.Combine(AppPaths.DataDir, "voices-elevenlabs.json");

    public static IReadOnlyList<VoiceOption> LoadEleven()
    {
        try
        {
            if (!File.Exists(FilePath)) return Array.Empty<VoiceOption>();
            var entries = JsonSerializer.Deserialize<List<Entry>>(File.ReadAllText(FilePath, Encoding.UTF8)) ?? new List<Entry>();
            return entries.Select(e => new VoiceOption
            {
                Id = e.Id,
                Provider = TtsProvider.ElevenLabs,
                Name = e.Name,
                Detail = e.Detail,
                Gender = (VoiceGender)e.Gender,
            }).ToList();
        }
        catch (Exception ex) when (ex is JsonException or IOException)
        {
            return Array.Empty<VoiceOption>();
        }
    }

    public static void SaveEleven(IEnumerable<VoiceOption> voices)
    {
        try
        {
            var entries = voices.Select(v => new Entry(v.Id, v.Name, v.Detail, (int)v.Gender)).ToList();
            File.WriteAllText(FilePath, JsonSerializer.Serialize(entries), Encoding.UTF8);
        }
        catch (IOException ex)
        {
            Log.Error("Could not cache the ElevenLabs voices", ex);
        }
    }
}

/// <summary>User preferences, stored in the local SQLite database.</summary>
public sealed class AppSettings
{
    public string Model { get; set; } = GeminiModels.Default;
    public string OpenAiModel { get; set; } = OpenAiModels.Default;
    public string ElevenModel { get; set; } = ElevenLabsModels.Default;
    public double GapSeconds { get; set; } = 0.6;
    public int Mp3Kbps { get; set; } = 128;
    public bool Normalize { get; set; } = true;
    public int MaxChars { get; set; } = 1500;
    public double RequestDelaySeconds { get; set; } = 1.0;
    public long LastStoryId { get; set; }

    public RouterModels RouterModels => new(Model, OpenAiModel, ElevenModel);

    public AppSettings Clone() => (AppSettings)MemberwiseClone();

    public static AppSettings Load(StoryDatabase db)
    {
        var s = new AppSettings();
        s.Model = db.GetSetting("model") is { Length: > 0 } m ? m : s.Model;
        s.OpenAiModel = db.GetSetting("openaimodel") is { Length: > 0 } om ? om : s.OpenAiModel;
        s.ElevenModel = db.GetSetting("elevenmodel") is { Length: > 0 } em ? em : s.ElevenModel;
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
        db.SetSetting("openaimodel", OpenAiModel);
        db.SetSetting("elevenmodel", ElevenModel);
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
