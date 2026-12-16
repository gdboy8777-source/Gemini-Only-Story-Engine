namespace GeminiStoryEngine.Core;

/// <summary>Helpers for the 24 kHz 16-bit mono PCM returned by Gemini TTS.</summary>
public static class WavAudio
{
    public const int SampleRate = 24000;
    public const int HeaderSize = 44;

    public static byte[] WrapPcm(byte[] pcm, int sampleRate = SampleRate)
    {
        using var ms = new MemoryStream();
        using (var w = new BinaryWriter(ms, System.Text.Encoding.ASCII, leaveOpen: true))
        {
            w.Write("RIFF"u8.ToArray());
            w.Write(36 + pcm.Length);
            w.Write("WAVE"u8.ToArray());
            w.Write("fmt "u8.ToArray());
            w.Write(16);
            w.Write((short)1);          // PCM
            w.Write((short)1);          // mono
            w.Write(sampleRate);
            w.Write(sampleRate * 2);    // byte rate
            w.Write((short)2);          // block align
            w.Write((short)16);         // bits per sample
            w.Write("data"u8.ToArray());
            w.Write(pcm.Length);
            w.Write(pcm);
        }
        return ms.ToArray();
    }

    public static byte[] StripHeader(byte[] wav) => wav.AsSpan(HeaderSize).ToArray();

    public static byte[] Merge(IEnumerable<byte[]> wavs, double gapSeconds = 0.6)
    {
        var gap = new byte[(int)Math.Round(SampleRate * gapSeconds) * 2];
        using var pcm = new MemoryStream();
        var first = true;
        foreach (var wav in wavs)
        {
            if (!first) pcm.Write(gap);
            pcm.Write(StripHeader(wav));
            first = false;
        }
        return WrapPcm(pcm.ToArray());
    }
}
