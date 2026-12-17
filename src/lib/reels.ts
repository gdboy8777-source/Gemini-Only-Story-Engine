/**
 * Character Master Reel engine.
 *
 * GENERATE BY CHARACTER — the central architectural principle.
 *
 * For every character, all their dialogue is grouped into ONE consolidated
 * request (fewest practical sections for long reels):
 *
 *   - one locked Voice Identity Profile for the complete reel
 *   - each dialogue = one structured part with its own performance metadata
 *     (speechMetadata.style), preserving the character's ORIGINAL dialogue order
 *   - sections split ONLY at dialogue boundaries, never mid-sentence
 *
 * The functions here are pure: given dialogue records + a voice profile they
 * produce the exact provider request specs. Persistence and queueing live in
 * the API layer.
 */

import { composeStyle, emotionByKey, type TurnPerformance } from "./emotions.ts";
import type { TtsRequestSpec } from "./gemini.ts";
import { requestHash } from "./jobs.ts";
import { applyPronunciations, type PronunciationEntry } from "./pronunciation.ts";

export type ReelTurn = {
  dialogueId: string;
  sequenceIndex: number;
  /** Original script text (never mutated). */
  originalText: string;
  /** Text actually sent to TTS (pronunciation overrides applied). */
  ttsText: string;
  /** Provider style string (speechMetadata.style) — never spoken. */
  style: string;
  performance: TurnPerformance;
  pauseBeforeMs: number;
  pauseAfterMs: number;
};

export type VoiceIdentityProfile = {
  characterId: string;
  characterName: string;
  voiceProvider: "gemini";
  voiceId: string;
  modelId: string;
  language?: string | null;
  voiceDescription?: string | null;
  defaultDelivery?: string | null;
  locked: boolean;
  approved: boolean;
};

export type ReelSectionPlan = {
  sectionIndex: number;
  /** Human label, e.g. "D002–D025". */
  label: string;
  turns: ReelTurn[];
  charCount: number;
};

export type ReelPlan = {
  profile: VoiceIdentityProfile;
  turns: ReelTurn[];
  sections: ReelSectionPlan[];
};

export type SectionBudget = {
  /** Conservative default; configurable in Advanced settings (see docs). */
  maxCharsPerSection: number;
  maxTurnsPerSection: number;
};

export const DEFAULT_SECTION_BUDGET: SectionBudget = {
  maxCharsPerSection: 3000,
  maxTurnsPerSection: 40,
};

export type DialogueInput = TurnPerformance & {
  dialogueId: string;
  sequenceIndex: number;
  text: string;
  pauseBeforeMs?: number | null;
  pauseAfterMs?: number | null;
};

/**
 * Build ordered reel turns for one character. `dialogues` must already be in
 * original story order for that character (the caller groups by character but
 * must NOT sort alphabetically/by emotion/by generation time).
 */
export function buildReelTurns(
  dialogues: DialogueInput[],
  profile: VoiceIdentityProfile,
  pronunciations: PronunciationEntry[] = [],
): ReelTurn[] {
  return dialogues.map((d) => {
    const performance: TurnPerformance = {
      emotion: d.emotion ?? null,
      delivery: d.delivery ?? null,
      intensity: d.intensity ?? null,
      pace: d.pace ?? null,
      pitchDirection: d.pitchDirection ?? null,
    };
    // Permanent identity never enters style (it lives in the voice config);
    // a short default delivery tweak may apply when a turn has none.
    const style = composeStyle(performance, emotionByKey) || profile.defaultDelivery?.trim() || "";
    return {
      dialogueId: d.dialogueId,
      sequenceIndex: d.sequenceIndex,
      originalText: d.text,
      ttsText: applyPronunciations(d.text, pronunciations),
      style,
      performance,
      pauseBeforeMs: d.pauseBeforeMs ?? 0,
      pauseAfterMs: d.pauseAfterMs ?? 0,
    };
  });
}

/**
 * Split a character's turns into the minimum practical number of sections.
 * Boundaries fall ONLY between dialogues — a sentence is never cut in half.
 * Turn order is preserved exactly.
 */
export function planSections(turns: ReelTurn[], budget: SectionBudget = DEFAULT_SECTION_BUDGET): ReelSectionPlan[] {
  if (turns.length === 0) return [];
  const sections: ReelSectionPlan[] = [];
  let current: ReelTurn[] = [];
  let chars = 0;

  const flush = () => {
    if (current.length === 0) return;
    const label =
      current.length === 1
        ? current[0].dialogueId
        : `${current[0].dialogueId}–${current[current.length - 1].dialogueId}`;
    sections.push({
      sectionIndex: sections.length,
      label,
      turns: current,
      charCount: chars,
    });
    current = [];
    chars = 0;
  };

  for (const turn of turns) {
    // A single turn longer than the budget becomes its own section (it can
    // never be split without cutting a sentence).
    const cost = turn.ttsText.length + turn.style.length + 8;
    if (current.length > 0 && (chars + cost > budget.maxCharsPerSection || current.length >= budget.maxTurnsPerSection)) {
      flush();
    }
    current.push(turn);
    chars += cost;
    if (chars >= budget.maxCharsPerSection || current.length >= budget.maxTurnsPerSection) {
      flush();
    }
  }
  flush();
  return sections;
}

/** Full plan for one character: turns (original order) + safe sections. */
export function planCharacterReel(
  dialogues: DialogueInput[],
  profile: VoiceIdentityProfile,
  budget: SectionBudget = DEFAULT_SECTION_BUDGET,
  pronunciations: PronunciationEntry[] = [],
): ReelPlan {
  const turns = buildReelTurns(dialogues, profile, pronunciations);
  return { profile, turns, sections: planSections(turns, budget) };
}

/**
 * Provider request spec for one section of a character reel.
 * ONE voice configuration for the whole section; each turn is its own part
 * with its own style. No speaker labels and no stage directions in text.
 */
export function sectionRequestSpec(
  plan: ReelPlan,
  section: ReelSectionPlan,
  opts: { responseFormat?: "AUDIO_WAV" | "AUDIO_L16"; sampleRate?: number; legacyStyleMode?: "inline_hints" | "ignore" } = {},
): TtsRequestSpec {
  const { profile } = plan;
  return {
    provider: "gemini",
    model: profile.modelId,
    voice: profile.voiceId,
    language: profile.language ?? null,
    parts: section.turns.map((t) => ({ text: t.ttsText, style: t.style || undefined })),
    responseFormat: opts.responseFormat ?? "AUDIO_WAV",
    sampleRate: opts.sampleRate,
    legacyStyleMode: opts.legacyStyleMode,
  };
}

/**
 * Deterministic cache key for a section generation. Includes everything that
 * can change the output: text, style, dialogue IDs, voice, model, language and
 * output settings. Regenerating identical content always hits the cache.
 */
export function sectionCacheKey(plan: ReelPlan, section: ReelSectionPlan, opts: Record<string, unknown> = {}): string {
  const { profile } = plan;
  return requestHash({
    type: "reel_section",
    provider: profile.voiceProvider,
    model: profile.modelId,
    voice: profile.voiceId,
    language: profile.language ?? null,
    turns: section.turns.map((t) => ({ id: t.dialogueId, text: t.ttsText, style: t.style })),
    output: opts,
  });
}

/** Rough spoken-duration estimate used ONLY for QC expectations (labelled estimate). */
export function estimateSpeechMs(text: string): number {
  // Wide band: ~8–20 chars/sec across languages. Return the midpoint; QC
  // checks use generous tolerances and always label this as an estimate.
  const chars = Math.max(1, text.replace(/\s+/g, " ").length);
  return Math.round((chars / 14) * 1000);
}
