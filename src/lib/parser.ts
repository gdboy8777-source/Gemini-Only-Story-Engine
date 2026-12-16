export type ScriptLine = { speaker: string; text: string; direction?: string };

export const NARRATOR = "Narrator";

// "Name: text" or "Name (direction): text". Names are max 4 words.
const LINE_RE = /^\s*([\p{L}][\p{L}\p{N} .'_-]{0,39}?)\s*(?:\(([^)]*)\))?\s*:\s*(\S.*)$/u;

export function normalizeName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, " ");
  if (trimmed.toLowerCase() === "narrator") return NARRATOR;
  return trimmed;
}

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
