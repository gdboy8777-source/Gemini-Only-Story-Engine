/**
 * Gemini TTS provider client.
 *
 * Primary request shape (Gemini 3.8 TTS — `gemini-3.8-flash-tts` /
 * `gemini-3.8-flash-lite-tts`, REST v1beta):
 *
 *   contents[].parts[].text            = verbatim transcript (one part per turn)
 *   contents[].parts[].speechMetadata  = { speaker?, style? }  turn-level delivery
 *   generationConfig.speechConfig      = voice configuration
 *
 * Stage directions are NEVER placed in spoken text: per-turn emotion/delivery
 * travels in `speechMetadata.style`. Inline angle-bracket vocal events
 * (<laugh>, <sigh>, <short pause>) stay in the transcript — that is what the
 * provider documents as verbatim-plus-tags.
 *
 * Legacy models (2.5/3.1 preview TTS) cannot carry per-turn metadata; for them
 * the client falls back to the v0.1 text style ("Speaker: [direction] text")
 * and documents the consistency trade-off (see docs/VOICE_GENERATION.md).
 */

import { classifyError, classifyHttpStatus, computeBackoff, shouldRetry, TtsError } from "./jobs.ts";
import { toPcm16, SAMPLE_RATE } from "./wav.ts";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models";

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export type SpeechPart = {
  text: string;
  /** Turn-level style (speechMetadata.style). Never spoken aloud. */
  style?: string;
  /** Required for multi-speaker requests (speechMetadata.speaker). */
  speaker?: string;
};

export type SpeakerVoice = { speaker: string; voice: string };

export type TtsRequestSpec = {
  provider: "gemini";
  model: string;
  /** Prebuilt voice name (Kore…) or custom voice ID (voice_…). */
  voice: string;
  language?: string | null;
  parts: SpeechPart[];
  /** Exactly 2 speaker→prebuilt-voice entries for scene mode. */
  multiSpeaker?: SpeakerVoice[];
  responseFormat?: "AUDIO_WAV" | "AUDIO_L16";
  sampleRate?: number;
  /** Legacy models: how to express per-turn style in plain text. */
  legacyStyleMode?: "inline_hints" | "ignore";
};

export type TtsAudioResult = {
  pcm: Buffer;
  sampleRate: number;
  /** The exact provider payload (WAV or L16) for storage/inspection. */
  raw: Buffer;
  usageMetadata?: Record<string, unknown>;
  model: string;
};

export function isStructuredModel(model: string): boolean {
  return model.includes("3.8");
}

/** Build the REST body for a TTS request. Pure — unit-tested. */
export function buildRequestBody(spec: TtsRequestSpec): Record<string, unknown> {
  const sampleRate = spec.sampleRate ?? SAMPLE_RATE;
  const structured = isStructuredModel(spec.model);

  const parts = structured
    ? spec.parts.map((p) => {
        const meta: Record<string, string> = {};
        if (p.style) meta.style = p.style;
        if (p.speaker || spec.multiSpeaker) meta.speaker = p.speaker ?? spec.parts[0]?.speaker ?? "";
        return { text: p.text, speechMetadata: meta };
      })
    : [legacyTextPart(spec)];

  const speechConfig: Record<string, unknown> = spec.multiSpeaker
    ? {
        multiSpeakerVoiceConfig: {
          speakerVoiceConfigs: spec.multiSpeaker.map((sv) => ({
            speaker: sv.speaker,
            voiceConfig: { prebuiltVoiceConfig: { voiceName: sv.voice } },
          })),
        },
      }
    : customVoice(spec.voice)
      ? { voiceConfig: { voice: spec.voice } }
      : { voiceConfig: { prebuiltVoiceConfig: { voiceName: spec.voice } } };

  if (spec.language) {
    (speechConfig as Record<string, unknown>).languageCode = spec.language;
  }

  const generationConfig: Record<string, unknown> = {
    responseModalities: ["AUDIO"],
    speechConfig,
    responseFormat: { audio: { mimeType: spec.responseFormat ?? "AUDIO_WAV", sampleRate } },
  };

  return {
    contents: [{ role: "user", parts }],
    generationConfig,
  };
}

function customVoice(voice: string): boolean {
  return voice.startsWith("voice_") || voice.startsWith("voicekey_");
}

/**
 * Provider-specific fallback for legacy models: one text block with speaker
 * prefixes and [direction] hints (the v0.1 behaviour). Trade-off: the model
 * MAY read hints aloud; documented in docs/VOICE_GENERATION.md.
 */
function legacyTextPart(spec: TtsRequestSpec): { text: string } {
  const mode = spec.legacyStyleMode ?? "inline_hints";
  const multi = Boolean(spec.multiSpeaker) || new Set(spec.parts.map((p) => p.speaker)).size > 1;
  const text = spec.parts
    .map((p) => {
      const hint = mode === "inline_hints" && p.style ? `[${p.style}] ` : "";
      const body = `${hint}${p.text}`;
      return multi && p.speaker ? `${p.speaker}: ${body}` : body;
    })
    .join("\n");
  return { text };
}

// ---------------------------------------------------------------------------
// Synthesis with error-aware retries
// ---------------------------------------------------------------------------

export type SynthesizeOptions = {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  timeoutMs?: number;
  /** Called before each attempt — allows callers to skip on cache hit. */
  signal?: AbortSignal;
};

const defaultSleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Execute a TTS request. Returns raw PCM (16-bit mono) plus the original
 * provider payload. Retries per `src/lib/jobs.ts` policy; a 200 response
 * without audio is treated as an incomplete generation, never as success.
 */
export async function synthesize(spec: TtsRequestSpec, opts: SynthesizeOptions = {}): Promise<TtsAudioResult> {
  const apiKey = opts.apiKey ?? process.env.GEMINI_API_KEY;
  if (!apiKey) throw new TtsError("GEMINI_API_KEY is not configured on the server.", "auth");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const maxAttempts = opts.maxAttempts ?? 4;
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const body = JSON.stringify(buildRequestBody(spec));
  const url = `${API_ROOT}/${spec.model}:generateContent`;

  let lastError: TtsError = new TtsError("Generation failed.", "unknown");
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body,
        signal: opts.signal ?? controller.signal,
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        const parts = json?.candidates?.[0]?.content?.parts ?? [];
        const data: string | undefined = parts.map((p: { inlineData?: { data?: string } }) => p?.inlineData?.data).find(Boolean);
        if (!data) {
          lastError = new TtsError(
            "Gemini returned HTTP 200 but no audio payload (incomplete generation).",
            "empty_audio",
          );
          if (shouldRetry({ kind: "empty_audio", retryable: true, message: lastError.message }, attempt, maxAttempts)) {
            await sleep(computeBackoff(attempt));
            continue;
          }
          throw lastError;
        }
        const raw = Buffer.from(data, "base64");
        let pcm: Buffer;
        let sampleRate: number;
        try {
          ({ pcm, sampleRate } = toPcm16(raw, spec.sampleRate ?? SAMPLE_RATE));
        } catch (e) {
          lastError = new TtsError(
            `Provider returned invalid audio data: ${e instanceof Error ? e.message : e}`,
            "invalid_audio",
          );
          if (shouldRetry({ kind: "invalid_audio", retryable: true, message: lastError.message }, attempt, maxAttempts)) {
            await sleep(computeBackoff(attempt));
            continue;
          }
          throw lastError;
        }
        return {
          pcm,
          sampleRate,
          raw,
          usageMetadata: json?.usageMetadata,
          model: spec.model,
        };
      }
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      const classified = classifyHttpStatus(res.status, res.headers.get("retry-after"));
      lastError = new TtsError(
        `${classified.message} ${detail}`.trim(),
        classified.kind,
        res.status,
        classified.retryAfterMs,
      );
      if (!shouldRetry(classified, attempt, maxAttempts)) throw lastError;
      await sleep(computeBackoff(attempt, classified.retryAfterMs));
    } catch (e) {
      if (e instanceof TtsError) {
        if (!shouldRetry(classifyError(e), attempt, maxAttempts)) throw e;
        lastError = e;
        await sleep(computeBackoff(attempt, e.retryAfterMs));
        continue;
      }
      const classified = classifyError(e);
      lastError = new TtsError(classified.message, classified.kind);
      if (!shouldRetry(classified, attempt, maxAttempts)) throw lastError;
      await sleep(computeBackoff(attempt));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

// ---------------------------------------------------------------------------
// Legacy API (v0.1) — kept so old stories/routes keep working
// ---------------------------------------------------------------------------

export type VoiceAssignment = { speaker: string; voice: string };

export function resolveVoices(speakers: string[], library: { name: string; voice: string }[]): VoiceAssignment[] {
  return speakers.map((speaker) => {
    const match = library.find((c) => c.name.toLowerCase() === speaker.toLowerCase());
    return { speaker, voice: match?.voice ?? "Kore" };
  });
}

export function buildPrompt(
  speakers: string[],
  text: string,
  library: { name: string; style?: string | null }[],
): string {
  const styleOf = (name: string) =>
    library.find((c) => c.name.toLowerCase() === name.toLowerCase())?.style?.trim();

  if (speakers.length === 1) {
    const style = styleOf(speakers[0]);
    return style ? `Say ${style}:\n\n${text}` : text;
  }
  const styled = speakers.filter((s) => styleOf(s));
  if (styled.length > 0) {
    const directions = styled.map((s) => `${s} sound ${styleOf(s)}`).join(", and ");
    return `Make ${directions}:\n\n${text}`;
  }
  return `TTS the following conversation between ${speakers.join(" and ")}:\n\n${text}`;
}

/** Legacy single-block synthesis used by the v0.1 segment pipeline. */
export async function synthesizeLegacy(
  prompt: string,
  voices: VoiceAssignment[],
  opts: SynthesizeOptions = {},
): Promise<Buffer> {
  // Legacy path sends one text block (v0.1 prompt style) and expects raw PCM
  // that the caller wraps itself.
  const legacySpec: TtsRequestSpec = {
    provider: "gemini",
    model: process.env.GEMINI_TTS_MODEL || "gemini-3.8-flash-lite-tts",
    voice: voices[0]?.voice ?? "Kore",
    parts: [{ text: prompt }],
    responseFormat: "AUDIO_L16",
  };
  const result = await synthesize(legacySpec, opts);
  return result.pcm;
}
