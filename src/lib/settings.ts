/**
 * Application settings & model registry.
 *
 * NOTHING here is a hardcoded claim about permanent availability: models are a
 * configurable registry, quotas are never assumed, and request-size budgets are
 * conservative defaults that users can change in Advanced settings.
 */

export type ModelDef = {
  id: string;
  label: string;
  tier: "quality" | "volume" | "legacy";
  notes: string;
};

/** Registry of TTS models known at release time. Users can add/replace IDs. */
export const MODEL_REGISTRY: ModelDef[] = [
  {
    id: "gemini-3.8-flash-tts",
    label: "Gemini 3.8 Flash TTS",
    tier: "quality",
    notes: "Studio-grade fidelity and expressive control; 130+ languages incl. Bangla. Per-turn speech_metadata supported.",
  },
  {
    id: "gemini-3.8-flash-lite-tts",
    label: "Gemini 3.8 Flash-Lite TTS",
    tier: "volume",
    notes: "Cost-efficient, high-volume synthesis; 100+ languages. Same request schema as Flash TTS.",
  },
  {
    id: "gemini-2.5-flash-preview-tts",
    label: "Gemini 2.5 Flash TTS (legacy preview)",
    tier: "legacy",
    notes: "Legacy model kept for compatibility. No per-turn metadata — legacy style hints are used (may be spoken aloud).",
  },
  {
    id: "gemini-2.5-pro-preview-tts",
    label: "Gemini 2.5 Pro TTS (legacy preview)",
    tier: "legacy",
    notes: "Legacy single-speaker preview model. No per-turn metadata.",
  },
];

export const DEFAULT_MODEL_ID = "gemini-3.8-flash-tts";
export const DEFAULT_VOLUME_MODEL_ID = "gemini-3.8-flash-lite-tts";

export type AppSettings = {
  /** Active default TTS model (per-character overrides live in voice profiles). */
  ttsModel: string;
  apiVersion: "v1beta";
  requestTimeoutMs: number;
  maxAttempts: number;
  maxConcurrency: number;
  /** Conservative request-size budget; safety margin for provider limits. */
  maxCharsPerSection: number;
  maxTurnsPerSection: number;
  audioFormat: "AUDIO_WAV" | "AUDIO_L16";
  sampleRate: number;
  /** Alignment controls. */
  vadThresholdDb: number;
  minGapMs: number;
  safetyMarginMs: number;
  /** Timeline. */
  defaultGapMs: number;
  legacyStyleMode: "inline_hints" | "ignore";
  cachePolicy: "use" | "bypass";
};

export const DEFAULT_SETTINGS: AppSettings = {
  ttsModel: DEFAULT_MODEL_ID,
  apiVersion: "v1beta",
  requestTimeoutMs: 120_000,
  maxAttempts: 4,
  maxConcurrency: 1,
  maxCharsPerSection: 3000,
  maxTurnsPerSection: 40,
  audioFormat: "AUDIO_WAV",
  sampleRate: 24000,
  vadThresholdDb: -45,
  minGapMs: 250,
  safetyMarginMs: 60,
  defaultGapMs: 250,
  legacyStyleMode: "inline_hints",
  cachePolicy: "use",
};

export function mergeSettings(stored: Partial<AppSettings> | null | undefined): AppSettings {
  return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
}

export function isModelInRegistry(id: string): boolean {
  return MODEL_REGISTRY.some((m) => m.id === id);
}
