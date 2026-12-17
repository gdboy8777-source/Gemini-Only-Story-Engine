import type { ScriptLine } from "./parser";

export type Turn = { speaker: string; text: string; style: string | null };
export type VoiceAssignment = { speaker: string; voice: string };
export type CharacterLike = { name: string; voice: string; style: string | null };

export type ModelInfo = { id: string; name: string; description: string };

export const DEFAULT_MODEL = "gemini-3.8-flash-tts";

export const MODELS: ModelInfo[] = [
  { id: "gemini-3.8-flash-tts", name: "Gemini 3.8 Flash TTS (recommended)", description: "Best quality, expressive acting, 130+ languages including Bengali." },
  { id: "gemini-3.8-flash-lite-tts", name: "Gemini 3.8 Flash-Lite TTS", description: "Faster and cheaper; good for long stories and drafts." },
  { id: "gemini-3.1-flash-tts-preview", name: "Gemini 3.1 Flash TTS (preview, legacy)", description: "Older preview model. May be retired by Google." },
  { id: "gemini-2.5-pro-preview-tts", name: "Gemini 2.5 Pro TTS (legacy)", description: "Older high-quality model. May be retired by Google." },
  { id: "gemini-2.5-flash-preview-tts", name: "Gemini 2.5 Flash TTS (legacy)", description: "Original model from v0.1. Scheduled for shutdown by Google." },
];

/** Gemini 3.8+ takes one structured part per turn (speech_metadata) and returns WAV; older models take one text prompt. */
export function usesStructuredTurns(model: string): boolean {
  const m = /gemini-(\d+)\.(\d+)/.exec(model);
  if (!m) return true;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  return major > 3 || (major === 3 && minor >= 8);
}

export function fallbackChain(preferred: string): string[] {
  return [preferred, ...MODELS.map((m) => m.id).filter((id) => id !== preferred)];
}

const styleOf = (lib: CharacterLike[], name: string) =>
  lib.find((c) => c.name.toLowerCase() === name.toLowerCase())?.style?.trim() || null;

export function resolveVoices(speakers: string[], lib: CharacterLike[]): VoiceAssignment[] {
  return speakers.map((speaker) => ({
    speaker,
    voice: lib.find((c) => c.name.toLowerCase() === speaker.toLowerCase())?.voice ?? "Kore",
  }));
}

/** Legacy (Gemini 2.5 / 3.1) single-text prompt. */
export function buildPrompt(speakers: string[], text: string, lib: CharacterLike[]): string {
  if (speakers.length === 1) {
    const style = styleOf(lib, speakers[0]);
    return style ? `Say ${style}:\n\n${text}` : text;
  }
  const styled = speakers.filter((s) => styleOf(lib, s));
  if (styled.length > 0) {
    return `Make ${styled.map((s) => `${s} sound ${styleOf(lib, s)}`).join(", and ")}:\n\n${text}`;
  }
  return `TTS the following conversation between ${speakers.join(" and ")}:\n\n${text}`;
}

/** Structured turns for Gemini 3.8+: consecutive lines with the same speaker and style are merged. */
export function buildTurns(speakers: string[], text: string, lines: ScriptLine[] | null | undefined, lib: CharacterLike[]): Turn[] {
  const source: ScriptLine[] = lines && lines.length > 0 ? lines : [{ speaker: speakers[0] ?? "Narrator", text }];
  const turns: Turn[] = [];
  for (const l of source) {
    const style = [styleOf(lib, l.speaker), l.direction?.trim() || null].filter(Boolean).join(", ") || null;
    const last = turns[turns.length - 1];
    if (last && last.speaker.toLowerCase() === l.speaker.toLowerCase() && last.style === style) {
      last.text += `\n${l.text}`;
    } else {
      turns.push({ speaker: l.speaker, text: l.text, style });
    }
  }
  return turns;
}

/** Changes whenever a voice or style used by the group changes, so stale audio can be detected. */
export function voiceSignature(speakers: string[], lib: CharacterLike[]): string {
  return speakers
    .map((s) => {
      const c = lib.find((x) => x.name.toLowerCase() === s.toLowerCase());
      return `${s}=${c?.voice ?? "Kore"}/${c?.style?.trim() ?? ""}`;
    })
    .join(";");
}

export function buildLegacyBody(prompt: string, voices: VoiceAssignment[]) {
  const speechConfig =
    voices.length === 1
      ? { voiceConfig: { prebuiltVoiceConfig: { voiceName: voices[0].voice } } }
      : {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: voices.map((v) => ({
              speaker: v.speaker,
              voiceConfig: { prebuiltVoiceConfig: { voiceName: v.voice } },
            })),
          },
        };
  return {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig },
  };
}

export function buildStructuredBody(turns: Turn[], voices: VoiceAssignment[]) {
  const multi = voices.length > 1;
  const parts = turns.map((t) => {
    const meta: Record<string, string> = {};
    if (multi) meta.speaker = t.speaker;
    if (t.style) meta.style = t.style;
    return Object.keys(meta).length > 0 ? { text: t.text, speech_metadata: meta } : { text: t.text };
  });
  const speechConfig = !multi
    ? { voiceConfig: { voice: voices[0].voice } }
    : {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: voices.map((v) => ({ speaker: v.speaker, voiceConfig: { voice: v.voice } })),
        },
      };
  return {
    contents: [{ role: "user", parts }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig },
  };
}

export class GeminiError extends Error {
  status?: number;
  retryable: boolean;
  fatal: boolean;
  retryAfterMs?: number;
  constructor(message: string, opts: { status?: number; retryable?: boolean; fatal?: boolean; retryAfterMs?: number } = {}) {
    super(message);
    this.name = "GeminiError";
    this.status = opts.status;
    this.retryable = opts.retryable ?? false;
    this.fatal = opts.fatal ?? false;
    this.retryAfterMs = opts.retryAfterMs;
  }
}

/** Extracts 16-bit mono PCM from a response; accepts raw PCM (audio/L16) and WAV (audio/wav) parts. */
export function extractPcm(json: unknown, decode: (b64: string) => Buffer, readPcm: (b: Buffer) => Buffer): Buffer {
  const root = json as {
    candidates?: { finishReason?: string; content?: { parts?: { inlineData?: { data?: string } }[] } }[];
    promptFeedback?: { blockReason?: string };
  };
  const candidate = root?.candidates?.[0];
  const chunks: Buffer[] = [];
  for (const part of candidate?.content?.parts ?? []) {
    const data = part.inlineData?.data;
    if (data) chunks.push(readPcm(decode(data)));
  }
  const pcm = Buffer.concat(chunks);
  if (pcm.length > 0) return pcm;

  const reason = candidate?.finishReason;
  if (root?.promptFeedback?.blockReason) {
    throw new GeminiError(`Gemini blocked this text (${root.promptFeedback.blockReason}). Rephrase the passage and try again.`);
  }
  if (reason && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION"].includes(reason)) {
    throw new GeminiError(`Gemini refused to read this passage (${reason}). Rephrase it and try again.`);
  }
  // TTS models sometimes answer with text only (finishReason OTHER); a retry usually works.
  throw new GeminiError(`Gemini returned no audio${reason ? ` (reason: ${reason})` : ""}.`, { retryable: true });
}

export function describeHttpError(status: number, body: string, retryAfterHeaderMs?: number): GeminiError {
  let apiMessage: string | undefined;
  let apiStatus: string | undefined;
  try {
    const e = JSON.parse(body)?.error;
    apiMessage = e?.message;
    apiStatus = e?.status;
  } catch {
    /* not JSON */
  }
  const detail = (apiMessage ?? body).slice(0, 300);
  const delay = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  const retryAfterMs = retryAfterHeaderMs ?? (delay ? Number(delay[1]) * 1000 : undefined);
  const daily = /perday|per day/i.test(body);

  if (status === 429) {
    if (daily) {
      return new GeminiError(`Daily quota for this API key is used up (HTTP 429). Try again tomorrow, switch model, or enable billing. ${detail}`, { status, fatal: true });
    }
    return new GeminiError(`Rate limit reached (HTTP 429). ${detail}`, { status, retryable: true, retryAfterMs });
  }
  if (status >= 500) {
    return new GeminiError(`Gemini is busy or had an internal error (HTTP ${status}). ${detail}`, { status, retryable: true, retryAfterMs });
  }
  if (status === 401 || status === 403 || /API key not valid/i.test(detail) || apiStatus === "PERMISSION_DENIED") {
    return new GeminiError(`The Gemini API key was rejected (HTTP ${status}). Open Settings, paste a valid key from aistudio.google.com/apikey and make sure the Generative Language API is enabled. ${detail}`, { status, fatal: true });
  }
  if (status === 404) return new GeminiError(`Model not found (HTTP 404). Pick another model in Settings. ${detail}`, { status });
  return new GeminiError(`Gemini API ${status}: ${detail}`, { status });
}
