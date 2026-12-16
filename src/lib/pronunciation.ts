/**
 * Pronunciation dictionary.
 *
 * The ORIGINAL script text is never rewritten. Entries produce a separate
 * `tts_text` used only for synthesis (e.g. English words embedded in Bengali
 * speech, abbreviations, regional names). Before/after preview is provided by
 * the QC pane; entries can be global or project-scoped.
 */

export type PronunciationEntry = {
  id?: number;
  /** Literal string or regular expression source. */
  pattern: string;
  replacement: string;
  isRegex?: boolean;
  caseSensitive?: boolean;
  note?: string | null;
};

export function applyPronunciations(text: string, entries: PronunciationEntry[]): string {
  if (!entries.length) return text;
  let out = text;
  for (const e of entries) {
    if (!e.pattern) continue;
    try {
      if (e.isRegex) {
        const re = new RegExp(e.pattern, e.caseSensitive ? "g" : "gi");
        out = out.replace(re, e.replacement);
      } else {
        const escaped = e.pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const re = new RegExp(escaped, e.caseSensitive ? "g" : "gi");
        out = out.replace(re, e.replacement);
      }
    } catch {
      // A broken user regex must never break generation — skip it.
    }
  }
  return out;
}

export function validateEntry(e: PronunciationEntry): string | null {
  if (!e.pattern?.trim()) return "Pattern is required.";
  if (e.isRegex) {
    try {
      new RegExp(e.pattern);
    } catch (err) {
      return `Invalid regular expression: ${err instanceof Error ? err.message : err}`;
    }
  }
  return null;
}
