export const SAMPLE_RATE = 24000;
const HEADER = 44;

export function wrapPcm(pcm: Buffer, sampleRate = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(HEADER);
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

export function stripWavHeader(wav: Buffer): Buffer {
  return wav.subarray(HEADER);
}

export function mergeWavs(wavs: Buffer[], gapSeconds = 0.6): Buffer {
  const gap = Buffer.alloc(Math.round(SAMPLE_RATE * gapSeconds) * 2);
  const parts: Buffer[] = [];
  wavs.forEach((w, i) => {
    if (i > 0) parts.push(gap);
    parts.push(stripWavHeader(w));
  });
  return wrapPcm(Buffer.concat(parts));
}
