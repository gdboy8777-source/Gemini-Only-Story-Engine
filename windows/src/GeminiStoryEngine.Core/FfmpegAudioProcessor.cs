using System.Diagnostics;

namespace GeminiStoryEngine.Core;

/// <summary>
/// Optional FFmpeg post-processing (MP3/FLAC/OGG export with loudness normalisation).
/// FFmpeg is NOT bundled; the app falls back to plain WAV export when it is not installed.
/// </summary>
public sealed class FfmpegAudioProcessor
{
    public string FfmpegPath { get; }

    public FfmpegAudioProcessor(string? ffmpegPath = null)
    {
        FfmpegPath = ffmpegPath ?? Locate();
    }

    /// <summary>Finds ffmpeg next to the app, in common install folders, or falls back to the PATH.</summary>
    public static string Locate()
    {
        var exe = OperatingSystem.IsWindows() ? "ffmpeg.exe" : "ffmpeg";
        var candidates = new List<string>
        {
            Path.Combine(AppContext.BaseDirectory, exe),
            Path.Combine(AppContext.BaseDirectory, "ffmpeg", exe),
            Path.Combine(AppContext.BaseDirectory, "ffmpeg", "bin", exe),
        };
        if (OperatingSystem.IsWindows())
        {
            var programFiles = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            candidates.Add(Path.Combine(programFiles, "ffmpeg", "bin", exe));
            candidates.Add(Path.Combine(userProfile, "scoop", "shims", exe));
            candidates.Add(Path.Combine(Environment.GetEnvironmentVariable("ChocolateyInstall") ?? @"C:\ProgramData\chocolatey", "bin", exe));
        }
        return candidates.FirstOrDefault(File.Exists) ?? "ffmpeg";
    }

    public static IReadOnlyList<string> BuildArguments(string inputWav, string output, bool normalize = true)
    {
        var args = new List<string> { "-y", "-i", inputWav };
        if (normalize) args.AddRange(new[] { "-af", "loudnorm=I=-16:TP=-1.5:LRA=11" });

        switch (Path.GetExtension(output).ToLowerInvariant())
        {
            case ".mp3": args.AddRange(new[] { "-codec:a", "libmp3lame", "-q:a", "2" }); break;
            case ".flac": args.AddRange(new[] { "-codec:a", "flac" }); break;
            case ".ogg": args.AddRange(new[] { "-codec:a", "libvorbis", "-q:a", "5" }); break;
        }
        args.Add(output);
        return args;
    }

    public async Task<bool> IsAvailableAsync()
    {
        try
        {
            var (code, _) = await RunAsync(new[] { "-version" }, CancellationToken.None).ConfigureAwait(false);
            return code == 0;
        }
        catch (Exception)
        {
            return false;
        }
    }

    public async Task ConvertAsync(string inputWav, string output, bool normalize = true, CancellationToken cancellationToken = default)
    {
        var (code, log) = await RunAsync(BuildArguments(inputWav, output, normalize), cancellationToken).ConfigureAwait(false);
        if (code != 0) throw new InvalidOperationException($"FFmpeg failed (exit {code}): {log}");
    }

    private async Task<(int ExitCode, string Log)> RunAsync(IEnumerable<string> arguments, CancellationToken cancellationToken)
    {
        var info = new ProcessStartInfo(FfmpegPath)
        {
            RedirectStandardError = true,
            RedirectStandardOutput = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var a in arguments) info.ArgumentList.Add(a);

        using var process = Process.Start(info) ?? throw new InvalidOperationException("Could not start FFmpeg.");
        var stderr = process.StandardError.ReadToEndAsync(cancellationToken);
        var stdout = process.StandardOutput.ReadToEndAsync(cancellationToken);
        await process.WaitForExitAsync(cancellationToken).ConfigureAwait(false);
        await Task.WhenAll(stderr, stdout).ConfigureAwait(false);
        var log = stderr.Result;
        return (process.ExitCode, log.Length > 500 ? log[^500..] : log);
    }
}
