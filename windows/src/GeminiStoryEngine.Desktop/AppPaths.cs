using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace GeminiStoryEngine.Desktop;

public static class AppPaths
{
    public static string DataDir { get; } = EnsureDir(Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "GeminiStoryEngine"));

    public static string DatabasePath => Path.Combine(DataDir, "story-engine.db");

    public static string AudioDir(long storyId) => EnsureDir(Path.Combine(DataDir, "audio", $"story-{storyId}"));

    private static string EnsureDir(string path)
    {
        Directory.CreateDirectory(path);
        return path;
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
                return Encoding.UTF8.GetString(plain);
            }
        }
        catch (CryptographicException)
        {
            // Unreadable (e.g. different Windows user): fall through to the environment variable.
        }
        var fromEnv = Environment.GetEnvironmentVariable("GEMINI_API_KEY");
        return string.IsNullOrWhiteSpace(fromEnv) ? null : fromEnv;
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
