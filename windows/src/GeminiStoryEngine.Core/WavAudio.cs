using System.Buffers.Binary;
using System.Text;

namespace GeminiStoryEngine.Core;

/// <summary>Helpers for the 24 kHz 16-bit mono audio returned by Gemini TTS (raw PCM or a WAV file).</summary>
public static class WavAudio
{
    public const int SampleRate = 24000;
    public const int HeaderSize = 44;

    public static bool IsWav(ReadOnlySpan<byte> data) =>
        data.Length >= 12 && data[..4].SequenceEqual("RIFF"u8) && data.Slice(8, 4).SequenceEqual("WAVE"u8);

    public static byte[] WrapPcm(byte[] pcm, int sampleRate = SampleRate)
    {
        using var ms = new MemoryStream();
        using (var w = new BinaryWriter(ms, Encoding.ASCII, leaveOpen: true))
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

    /// <summary>
    /// Returns the PCM payload of a WAV file by walking its chunks (so extra chunks such as LIST do not
    /// corrupt the audio). Data that is not a WAV file is assumed to already be raw PCM.
    /// </summary>
    public static byte[] ReadPcm(byte[] data)
    {
        if (!IsWav(data)) return data;
        var offset = 12;
        while (offset + 8 <= data.Length)
        {
            var id = Encoding.ASCII.GetString(data, offset, 4);
            var size = BinaryPrimitives.ReadUInt32LittleEndian(data.AsSpan(offset + 4, 4));
            var start = offset + 8;
            if (id == "data")
            {
                var available = (long)data.Length - start;
                var length = (int)Math.Min(size, available); // streamed WAVs may declare 0xFFFFFFFF
                return data.AsSpan(start, length).ToArray();
            }
            var next = (long)start + size + (size % 2);
            if (next > data.Length) break;
            offset = (int)next;
        }
        return data.Length > HeaderSize ? data.AsSpan(HeaderSize).ToArray() : Array.Empty<byte>();
    }

    public static byte[] StripHeader(byte[] wav) => ReadPcm(wav);

    public static double DurationSeconds(int pcmBytes, int sampleRate = SampleRate) =>
        pcmBytes / 2.0 / sampleRate;

    public static byte[] MergePcm(IEnumerable<byte[]> pcmParts, double gapSeconds = 0.6)
    {
        var gapSamples = (int)Math.Round(SampleRate * Math.Max(0, gapSeconds));
        var gap = new byte[gapSamples * 2];
        using var pcm = new MemoryStream();
        var first = true;
        foreach (var part in pcmParts)
        {
            if (!first && gap.Length > 0) pcm.Write(gap);
            pcm.Write(part);
            first = false;
        }
        return pcm.ToArray();
    }

    public static byte[] Merge(IEnumerable<byte[]> wavs, double gapSeconds = 0.6) =>
        WrapPcm(MergePcm(wavs.Select(ReadPcm), gapSeconds));

    /// <summary>Scales 16-bit PCM so its loudest sample reaches <paramref name="targetPeakDb"/> dBFS.</summary>
    public static byte[] NormalizePeak(byte[] pcm, double targetPeakDb = -1.0)
    {
        var samples = pcm.Length / 2;
        var peak = 0;
        for (var i = 0; i < samples; i++)
        {
            var s = BinaryPrimitives.ReadInt16LittleEndian(pcm.AsSpan(i * 2, 2));
            peak = Math.Max(peak, Math.Abs((int)s));
        }
        if (peak < 100) return pcm;
        var gain = Math.Pow(10, targetPeakDb / 20.0) * 32767.0 / peak;
        if (Math.Abs(gain - 1.0) < 0.01) return pcm;

        var result = new byte[pcm.Length];
        for (var i = 0; i < samples; i++)
        {
            var s = BinaryPrimitives.ReadInt16LittleEndian(pcm.AsSpan(i * 2, 2));
            var scaled = (short)Math.Clamp((int)Math.Round(s * gain), short.MinValue, short.MaxValue);
            BinaryPrimitives.WriteInt16LittleEndian(result.AsSpan(i * 2, 2), scaled);
        }
        return result;
    }
}
