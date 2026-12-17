export const SAMPLE_RATE = 24000;

export function wrapPcm(pcm: Buffer, sampleRate = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function isWav(data: Buffer): boolean {
  return data.length >= 12 && data.toString("ascii", 0, 4) === "RIFF" && data.toString("ascii", 8, 12) === "WAVE";
}

/** PCM payload of a WAV file (walks the chunks); data that is not a WAV file is assumed to be raw PCM. */
export function readPcm(data: Buffer): Buffer {
  if (!isWav(data)) return data;
  let offset = 12;
  while (offset + 8 <= data.length) {
    const id = data.toString("ascii", offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === "data") return data.subarray(start, Math.min(data.length, start + size));
    const next = start + size + (size % 2);
    if (next > data.length) break;
    offset = next;
  }
  return data.subarray(Math.min(44, data.length));
}

export const stripWavHeader = readPcm;

export function mergePcm(parts: Buffer[], gapSeconds = 0.6): Buffer {
  const gap = Buffer.alloc(Math.round(SAMPLE_RATE * Math.max(0, gapSeconds)) * 2);
  const out: Buffer[] = [];
  parts.forEach((p, i) => {
    if (i > 0 && gap.length > 0) out.push(gap);
    out.push(p);
  });
  return Buffer.concat(out);
}

export function mergeWavs(wavs: Buffer[], gapSeconds = 0.6): Buffer {
  return wrapPcm(mergePcm(wavs.map(readPcm), gapSeconds));
}

/** Scales 16-bit PCM so its loudest sample reaches `targetPeakDb` dBFS. */
export function normalizePeak(pcm: Buffer, targetPeakDb = -1): Buffer {
  const samples = Math.floor(pcm.length / 2);
  let peak = 0;
  for (let i = 0; i < samples; i++) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i * 2)));
  if (peak < 100) return pcm;
  const gain = (10 ** (targetPeakDb / 20) * 32767) / peak;
  if (Math.abs(gain - 1) < 0.01) return pcm;
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(pcm.readInt16LE(i * 2) * gain);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i * 2);
  }
  return out;
}

export function durationSeconds(pcmBytes: number): number {
  return pcmBytes / 2 / SAMPLE_RATE;
}
