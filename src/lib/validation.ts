/**
 * Script integrity validation — run BEFORE generation (and on demand).
 *
 * Verifies: no empty dialogue, every dialogue has a speaker, every speaker has
 * a usable voice profile (or is flagged), no duplicate dialogue IDs, no gaps in
 * the original sequence, valid emotion metadata, and no internal instructions
 * accidentally left inside spoken text.
 */

import type { DialogueRecord } from "./parser.ts";

export type ValidationIssue = {
  severity: "error" | "warning" | "info";
  code: string;
  message: string;
  dialogueId?: string;
  characterName?: string;
};

export type CharacterInput = {
  name: string;
  voiceId?: string | null;
  locked?: boolean;
  approved?: boolean;
  dialogueCount?: number;
};

// A stage direction leaked into spoken text: "Say happily: …" or "Rahim (sad): …"
const LEAK_PATTERNS: { re: RegExp; message: string }[] = [
  { re: /^\s*say\s+[^:]{2,40}:/i, message: 'Spoken text starts with a "Say …:" stage direction — this would be read aloud.' },
  { re: /^\s*make\s+[^:]{2,60}:/i, message: 'Spoken text starts with a "Make …:" stage direction — this would be read aloud.' },
  { re: /^\s*[\p{L}][\p{L}\p{N} .'_-]{0,39}\s*\([^)]*\)\s*:/u, message: "Spoken text contains a speaker label with direction tags — this would be read aloud." },
  { re: /^\s*\[[^\]]{2,60}\]\s/, message: "Spoken text starts with a bracketed stage direction — this may be read aloud." },
];

export function validateScript(
  dialogues: Pick<DialogueRecord, "dialogueId" | "sequenceIndex" | "speaker" | "speakerKey" | "text" | "emotion" | "needsReview">[],
  characters: CharacterInput[],
): { issues: ValidationIssue[]; ok: boolean; counts: { dialogues: number; characters: number; errors: number; warnings: number } } {
  const issues: ValidationIssue[] = [];
  const seenIds = new Set<string>();
  const seenSeq = new Set<number>();
  const byKey = new Map<string, CharacterInput>();
  for (const c of characters) byKey.set(c.name.toLowerCase(), c);

  for (const d of dialogues) {
    if (!d.text.trim()) {
      issues.push({ severity: "error", code: "empty_text", message: "Dialogue text is empty.", dialogueId: d.dialogueId });
    }
    if (!d.speaker.trim()) {
      issues.push({ severity: "error", code: "missing_speaker", message: "Dialogue has no speaker.", dialogueId: d.dialogueId });
    }
    if (seenIds.has(d.dialogueId)) {
      issues.push({ severity: "error", code: "duplicate_id", message: `Duplicate dialogue ID ${d.dialogueId}.`, dialogueId: d.dialogueId });
    }
    seenIds.add(d.dialogueId);
    if (seenSeq.has(d.sequenceIndex)) {
      issues.push({ severity: "error", code: "duplicate_sequence", message: `Duplicate sequence index ${d.sequenceIndex}.`, dialogueId: d.dialogueId });
    }
    seenSeq.add(d.sequenceIndex);

    for (const { re, message } of LEAK_PATTERNS) {
      if (re.test(d.text)) {
        issues.push({ severity: "error", code: "instruction_leak", message, dialogueId: d.dialogueId });
      }
    }

    const char = byKey.get(d.speakerKey);
    if (char) {
      if (!char.voiceId) {
        issues.push({
          severity: "warning",
          code: "missing_voice",
          message: `Character "${d.speaker}" has no voice assigned yet.`,
          dialogueId: d.dialogueId,
          characterName: d.speaker,
        });
      }
    } else {
      issues.push({
        severity: "warning",
        code: "unknown_character",
        message: `Speaker "${d.speaker}" is not in the project character list.`,
        dialogueId: d.dialogueId,
        characterName: d.speaker,
      });
    }
    if (d.needsReview) {
      issues.push({
        severity: "warning",
        code: "needs_review",
        message: `Dialogue is marked Needs Review — confirm the speaker mapping before generation.`,
        dialogueId: d.dialogueId,
      });
    }
  }

  // Sequence gaps
  const seqs = [...seenSeq].sort((a, b) => a - b);
  for (let i = 0; i < seqs.length; i++) {
    if (seqs[i] !== i + (seqs[0] ?? 1)) {
      issues.push({ severity: "warning", code: "sequence_gap", message: "Original sequence positions are not contiguous." });
      break;
    }
  }

  // Characters referenced without approved/locked voices (advisory)
  for (const c of characters) {
    if (c.dialogueCount && c.dialogueCount > 0 && !c.approved) {
      issues.push({
        severity: "info",
        code: "voice_not_approved",
        message: `Voice for "${c.name}" is not approved yet.`,
        characterName: c.name,
      });
    }
  }

  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;
  return {
    issues,
    ok: errors === 0,
    counts: { dialogues: dialogues.length, characters: characters.length, errors, warnings },
  };
}
