/**
 * Canonical script parser.
 *
 * Supports the established format:
 *   Name: text
 *   Name (whispering, curious): text
 *   Narrator: text            (case-insensitive, plus bn aliases)
 *   plain narration lines
 *   # / // comment lines
 *
 * Extended format:
 *   - Multiline dialogues: a line indented by 2+ spaces or starting with ">"
 *     continues the previous dialogue (joined with a space).
 *   - Parenthesised tags map onto the emotion library; unmatched tags become
 *     free-text delivery. Emotion/delivery NEVER leak into spoken text.
 *   - Dialogue IDs (D001…) and 1-based sequence_index are assigned in original
 *     script order. Order is never changed.
 *   - Suspicious "speakers" (e.g. "Chapter 1") are flagged Needs Review instead
 *     of silently accepted; the dialogue is never lost.
 */

import { findEmotion, isPaceWord, type TurnPerformance } from "./emotions.ts";

export type ScriptLine = { speaker: string; text: string; direction?: string };

export const NARRATOR = "Narrator";

const NARRATOR_ALIASES = new Set(["narrator", "ন্যারেটর", "বর্ণনাকারী", "সূত্রকথা"]);

// "Name: text" or "Name (direction): text". Names are max 4 words.
// \p{M} covers combining marks (essential for Bengali orthography).
const LINE_RE = /^\s*([\p{L}][\p{L}\p{M}\p{N} .'_-]{0,39}?)\s*(?:\(([^)]*)\))?\s*:\s*(\S.*)$/u;

// Heuristic: looks like a heading, not a speaker ("Chapter 1", "Scene 3", "Act II:").
const HEADING_RE = /^(chapter|scene|act|part|episode|prologue|epilogue|chapter|পর্ব|অধ্যায়)\b/i;

export type DialogueRecord = TurnPerformance & {
  dialogueId: string;
  sequenceIndex: number;
  speaker: string;
  speakerKey: string;
  /** Verbatim spoken text (never contains speaker labels or stage directions). */
  text: string;
  /** Raw direction tags as written in the script (display only). */
  rawDirection?: string;
  pauseBeforeMs?: number | null;
  pauseAfterMs?: number | null;
  needsReview: boolean;
  reviewReason?: string;
};

export type ParsedSpeaker = {
  name: string;
  key: string;
  lineCount: number;
  firstSequence: number;
  needsReview: boolean;
  reviewReason?: string;
};

export type ParseResult = {
  dialogues: DialogueRecord[];
  speakers: ParsedSpeaker[];
  issues: { sequenceIndex: number; dialogueId: string; message: string }[];
};

export function normalizeName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (NARRATOR_ALIASES.has(trimmed.toLowerCase())) return NARRATOR;
  return trimmed;
}

export function nameKey(name: string): string {
  return normalizeName(name).toLowerCase();
}

function dialogueIdFor(index: number): string {
  const width = Math.max(3, String(index).length);
  return `D${String(index).padStart(width, "0")}`;
}

/**
 * Delivery-mode keys: these describe HOW something is spoken and belong in the
 * `delivery` field when a core emotion is also present (e.g. "sad, crying while
 * speaking" → emotion=sad, delivery="crying while speaking").
 */
const MODE_KEYS = new Set([
  "whispering",
  "shouting",
  "screaming",
  "laughing",
  "laughing_while_speaking",
  "crying",
  "crying_while_speaking",
  "suppressed_crying",
  "breathless",
  "cold",
]);

/** Split "whispering, curious" style tags into emotion / delivery / pace. */
export function parseDirectionTags(raw: string | undefined): TurnPerformance & { rawDirection?: string } {
  if (!raw?.trim()) return {};
  const tags = raw.split(/[,;]+/).map((t) => t.trim()).filter(Boolean);
  const deliveryWords: string[] = [];
  let emotion: string | undefined;
  let pace: "slow" | "normal" | "fast" | undefined;
  for (const tag of tags) {
    const emo = findEmotion(tag);
    if (emo && !MODE_KEYS.has(emo.key) && !emotion) {
      emotion = emo.key;
      continue;
    }
    const lower = tag.toLowerCase();
    if (isPaceWord(lower)) {
      if (lower.startsWith("s") && !lower.startsWith("so")) pace = "slow";
      else if (lower.startsWith("n")) pace = "normal";
      else pace = "fast";
      continue;
    }
    deliveryWords.push(tag);
  }
  // A lone mode tag (e.g. "(Whispering)") becomes the emotion when no other
  // core emotion was present.
  if (!emotion && deliveryWords.length === 1) {
    const def = findEmotion(deliveryWords[0]);
    if (def) {
      emotion = def.key;
      deliveryWords.length = 0;
    }
  }
  return {
    emotion,
    delivery: deliveryWords.length ? deliveryWords.join(", ") : undefined,
    pace,
    rawDirection: raw.trim(),
  };
}

/**
 * Detailed parse producing canonical dialogue records.
 * `startSequence` allows appending to an existing script without renumbering.
 */
export function parseScriptDetailed(
  script: string,
  opts: { startSequence?: number } = {},
): ParseResult {
  const startSeq = opts.startSequence ?? 1;
  const dialogues: DialogueRecord[] = [];
  const issues: ParseResult["issues"] = [];
  let seq = startSeq - 1;

  const push = (speaker: string, text: string, direction?: string) => {
    const clean = text.trim();
    if (!clean) return;
    seq += 1;
    const perf = parseDirectionTags(direction);
    const name = normalizeName(speaker);
    const suspicious = name !== NARRATOR && (HEADING_RE.test(name) || /\d/.test(name));
    const rec: DialogueRecord = {
      dialogueId: dialogueIdFor(seq),
      sequenceIndex: seq,
      speaker: name,
      speakerKey: nameKey(name),
      text: clean,
      ...perf,
      needsReview: suspicious,
      reviewReason: suspicious
        ? `"${name}" looks like a heading rather than a character name. Confirm the speaker or mark as Narrator.`
        : undefined,
    };
    if (suspicious) {
      issues.push({ sequenceIndex: seq, dialogueId: rec.dialogueId, message: rec.reviewReason! });
    }
    dialogues.push(rec);
  };

  for (const raw of script.split(/\r?\n/)) {
    const isContinuation = /^\s{2,}\S/.test(raw) || /^\s*>\s*\S/.test(raw);
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;

    if (isContinuation && dialogues.length > 0) {
      const prev = dialogues[dialogues.length - 1];
      prev.text = `${prev.text} ${line.replace(/^\s*>\s*/, "")}`.trim();
      continue;
    }

    const m = LINE_RE.exec(line);
    if (m && m[1].trim().split(/\s+/).length <= 4) {
      push(m[1], m[3], m[2]?.trim() || undefined);
    } else {
      push(NARRATOR, line);
    }
  }

  // Speaker roll-up (first-seen order, case-insensitive keys).
  const byKey = new Map<string, ParsedSpeaker>();
  for (const d of dialogues) {
    const existing = byKey.get(d.speakerKey);
    if (existing) {
      existing.lineCount += 1;
      if (d.needsReview && !existing.needsReview) {
        existing.needsReview = true;
        existing.reviewReason = d.reviewReason;
      }
    } else {
      byKey.set(d.speakerKey, {
        name: d.speaker,
        key: d.speakerKey,
        lineCount: 1,
        firstSequence: d.sequenceIndex,
        needsReview: d.needsReview,
        reviewReason: d.reviewReason,
      });
    }
  }

  return { dialogues, speakers: [...byKey.values()], issues };
}

// ---------------------------------------------------------------------------
// Legacy API (kept for compatibility with existing callers/tests)
// ---------------------------------------------------------------------------

export function parseScript(script: string): ScriptLine[] {
  const out: ScriptLine[] = [];
  for (const raw of script.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    const m = LINE_RE.exec(line);
    if (m && m[1].trim().split(/\s+/).length <= 4) {
      out.push({
        speaker: normalizeName(m[1]),
        text: m[3].trim(),
        direction: m[2]?.trim() || undefined,
      });
    } else {
      out.push({ speaker: NARRATOR, text: line });
    }
  }
  return out;
}

export function uniqueSpeakers(lines: ScriptLine[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const l of lines) {
    const key = l.speaker.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(l.speaker);
    }
  }
  return result;
}
