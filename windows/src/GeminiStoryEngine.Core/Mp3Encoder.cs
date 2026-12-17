using NAudio.Lame;
using NAudio.Wave;

namespace GeminiStoryEngine.Core;

/// <summary>Built-in MP3 export (LAME). No FFmpeg or other install is required.</summary>
public static class Mp3Encoder
{
    public static void EncodePcm(byte[] pcm, string outputPath, int bitrateKbps = 128, string? title = null)
    {
        var format = new WaveFormat(WavAudio.SampleRate, 16, 1);
        var tag = new ID3TagData { Title = title ?? "", Artist = "Gemini-Only Story Engine" };
        using var file = File.Create(outputPath);
        using var writer = new LameMP3FileWriter(file, format, bitrateKbps, tag);
        writer.Write(pcm, 0, pcm.Length);
    }
}
