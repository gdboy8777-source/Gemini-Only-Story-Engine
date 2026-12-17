/**
 * PCM/WAV utilities for the audio pipeline.
 *
 * All internal audio handling is 16-bit signed little-endian mono PCM at
 * `SAMPLE_RATE` (Gemini TTS native rate). Provider responses may be complete
 * WAV files (Gemini 3.8 unary default) or headerless PCM (streaming / older
 * models / AUDIO_L16) — `toPcm16` normalises both.
 */

export const SAMPLE_RATE = 24000;
const HEADER = 44;

export type WavInfo = {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  /** Raw PCM payload. */
  pcm: Buffer;
  /** Byte offset where PCM starts in the original buffer. */
  dataOffset: number;
};

/** Parse a RIFF/WAVE buffer robustly (walks chunks, not a fixed 44-byte header). */
export function parseWav(buf: Buffer): WavInfo | null {
  if (buf.length < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let offset = 12;
  let fmt: { sampleRate: number; channels: number; bits: number } | null = null;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && size >= 16) {
      fmt = {
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === "data") {
      const pcm = buf.subarray(body, Math.min(body + size, buf.length));
      if (!fmt) return null;
      return { ...fmt, bitsPerSample: fmt.bits, pcm, dataOffset: body };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/**
 * Normalise a provider audio payload to raw 16-bit mono PCM.
 * - WAV input: strip container (must be 16-bit PCM).
 * - Anything else: treated as headerless 16-bit PCM (Gemini L16).
 * Throws on payloads that are clearly not decodable audio.
 */
export function toPcm16(buf: Buffer, expectedRate = SAMPLE_RATE): { pcm: Buffer; sampleRate: number } {
  const wav = parseWav(buf);
  if (wav) {
    if (wav.bitsPerSample !== 16) {
      throw new Error(`Unsupported WAV bit depth: ${wav.bitsPerSample} (expected 16-bit PCM).`);
    }
    if (wav.channels !== 1) {
      throw new Error(`Unsupported channel count: ${wav.channels} (expected mono).`);
    }
    if (wav.pcm.length === 0) throw new Error("Audio payload contains no PCM data.");
    return { pcm: Buffer.from(wav.pcm), sampleRate: wav.sampleRate };
  }
  // Headerless PCM. Reject payloads that are almost certainly not audio
  // (e.g. an HTML/JSON error body): text is mostly small ASCII bytes.
  if (buf.length < 160) throw new Error("Audio payload is too small to be valid PCM.");
  if (looksLikeText(buf)) {
    throw new Error("Payload is not audio (looks like a text/JSON body).");
  }
  return { pcm: Buffer.from(buf), sampleRate: expectedRate };
}

function looksLikeText(buf: Buffer): boolean {
  const n = Math.min(buf.length, 512);
  let ascii = 0;
  for (let i = 0; i < n; i++) {
    const b = buf[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b < 127)) ascii++;
  }
  return ascii / n > 0.9;
}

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
  const parsed = parseWav(wav);
  return parsed ? Buffer.from(parsed.pcm) : wav.subarray(HEADER);
}

export function pcmDurationMs(pcm: Buffer, sampleRate = SAMPLE_RATE): number {
  return Math.round((pcm.length / 2 / sampleRate) * 1000);
}

export function msToSamples(ms: number, sampleRate = SAMPLE_RATE): number {
  return Math.round((ms / 1000) * sampleRate);
}

/** Slice raw PCM by milliseconds (clamped). */
export function slicePcm(pcm: Buffer, startMs: number, endMs: number, sampleRate = SAMPLE_RATE): Buffer {
  const start = Math.max(0, msToSamples(startMs, sampleRate) * 2);
  const end = Math.min(pcm.length, msToSamples(endMs, sampleRate) * 2);
  if (end <= start) return Buffer.alloc(0);
  return Buffer.from(pcm.subarray(start, end - (end - start) % 2));
}

/** Concatenate PCM buffers with an optional silent gap between them. */
export function concatPcm(parts: Buffer[], gapMs = 0, sampleRate = SAMPLE_RATE): Buffer {
  const gap = Buffer.alloc(Math.round(sampleRate * (gapMs / 1000)) * 2);
  const out: Buffer[] = [];
  parts.forEach((p, i) => {
    if (i > 0 && gapMs > 0) out.push(gap);
    out.push(p);
  });
  return Buffer.concat(out);
}

/**
 * Apply a short linear fade-in/out to a PCM buffer. Used only at splice
 * boundaries to prevent clicks — never across speech (the fade default is a
 * few milliseconds).
 */
export function microFade(pcm: Buffer, fadeMs = 3, sampleRate = SAMPLE_RATE): Buffer {
  const fadeSamples = Math.min(msToSamples(fadeMs, sampleRate), Math.floor(pcm.length / 4));
  if (fadeSamples <= 1) return pcm;
  const out = Buffer.from(pcm);
  for (let i = 0; i < fadeSamples; i++) {
    const g = Math.round((i / fadeSamples) * 32767) / 32767;
    const inIdx = i * 2;
    const outIdx = (out.length / 2 - 1 - i) * 2;
    const inS = out.readInt16LE(inIdx);
    const outS = out.readInt16LE(outIdx);
    out.writeInt16LE(Math.round(inS * g), inIdx);
    out.writeInt16LE(Math.round(outS * g), outIdx);
  }
  return out;
}

/** RMS level in dBFS over a sample range. */
export function rmsDb(pcm: Buffer, startByte = 0, endByte = pcm.length): number {
  const s = Math.max(0, startByte - (startByte % 2));
  const e = Math.min(pcm.length, endByte - (endByte % 2));
  if (e <= s) return -100;
  let sum = 0;
  let n = 0;
  for (let i = s; i + 1 < e; i += 2) {
    const v = pcm.readInt16LE(i) / 32768;
    sum += v * v;
    n++;
  }
  if (n === 0) return -100;
  return 10 * Math.log10(sum / n + 1e-12);
}

export type SilenceGap = { startMs: number; endMs: number; durationMs: number; avgDb: number };

/**
 * Detect silence gaps in PCM using frame RMS with an adaptive floor.
 *
 * This is the primary boundary evidence for master-reel segmentation: the
 * engine knows the exact number of turns and maps detected gaps onto turn
 * boundaries in `src/lib/alignment.ts`. It is NOT crude character-count
 * timing — boundaries are found from the actual audio.
 */
export function detectSilences(
  pcm: Buffer,
  opts: {
    sampleRate?: number;
    thresholdDb?: number;
    minGapMs?: number;
    frameMs?: number;
  } = {},
): SilenceGap[] {
  const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
  const thresholdDb = opts.thresholdDb ?? -45;
  const minGapMs = opts.minGapMs ?? 250;
  const frameMs = opts.frameMs ?? 10;
  const frameBytes = Math.max(2, msToSamples(frameMs, sampleRate) * 2);
  const totalFrames = Math.floor(pcm.length / frameBytes);
  if (totalFrames === 0) return [];

  const gaps: SilenceGap[] = [];
  let gapStart: number | null = null;
  let gapDbSum = 0;
  let gapFrames = 0;

  const flushGap = (endFrame: number) => {
    if (gapStart === null) return;
    const startMs = (gapStart * frameBytes) / 2 / sampleRate * 1000;
    const endMs = (endFrame * frameBytes) / 2 / sampleRate * 1000;
    const durationMs = endMs - startMs;
    if (durationMs >= minGapMs) {
      gaps.push({
        startMs: Math.round(startMs),
        endMs: Math.round(endMs),
        durationMs: Math.round(durationMs),
        avgDb: gapFrames ? gapDbSum / gapFrames : thresholdDb,
      });
    }
    gapStart = null;
    gapDbSum = 0;
    gapFrames = 0;
  };

  for (let f = 0; f < totalFrames; f++) {
    const db = rmsDb(pcm, f * frameBytes, (f + 1) * frameBytes);
    if (db < thresholdDb) {
      if (gapStart === null) gapStart = f;
      gapDbSum += db;
      gapFrames++;
    } else {
      flushGap(f);
    }
  }
  flushGap(totalFrames);
  return gaps;
}

/** Peak absolute amplitude (0..32767) — used for clipping detection. */
export function peakLevel(pcm: Buffer): number {
  let peak = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) {
    const v = Math.abs(pcm.readInt16LE(i));
    if (v > peak) peak = v;
  }
  return peak;
}

/** Legacy merge used by the v0.1 segment pipeline. */
export function mergeWavs(wavs: Buffer[], gapSeconds = 0.6): Buffer {
  const gap = Buffer.alloc(Math.round(SAMPLE_RATE * gapSeconds) * 2);
  const parts: Buffer[] = [];
  wavs.forEach((w, i) => {
    if (i > 0) parts.push(gap);
    parts.push(stripWavHeader(w));
  });
  return wrapPcm(Buffer.concat(parts));
}
