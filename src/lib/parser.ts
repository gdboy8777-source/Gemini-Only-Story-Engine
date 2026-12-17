export type ScriptLine = { speaker: string; text: string; direction?: string };

export const NARRATOR = "Narrator";

// \p{M} (combining marks) is required for Indic scripts such as Bengali ("মারা" contains vowel signs).
const LINE_RE =
  /^\s*([\p{L}\p{N}][\p{L}\p{M}\p{N} .'_-]{0,39}?)\s*(?:[(（]([^)）]*)[)）])?\s*[:：]\s*(\S.*)$/u;
const BOLD_INSIDE = /^\s*\*{1,2}([^*]+?)\s*[:：]\s*\*{1,2}\s*(.*)$/u;
const BOLD_OUTSIDE = /^\s*\*{1,2}([^*]+?)\*{1,2}\s*[:：]\s*(.*)$/u;

/** First words that mark headings/metadata ("Chapter 1: The storm") rather than speakers. */
const HEADING_WORDS = new Set([
  "chapter", "scene", "part", "act", "note", "notes", "title", "prologue", "epilogue", "section",
  "episode", "volume", "book", "setting", "location", "summary", "time", "date",
  "অধ্যায়", "দৃশ্য", "পর্ব", "খণ্ড", "অঙ্ক", "শিরোনাম", "টীকা",
]);

export function normalizeName(name: string): string {
  const collapsed = name.trim().replace(/\s+/g, " ");
  return collapsed.toLowerCase() === "narrator" ? NARRATOR : collapsed;
}

function stripMarkdown(line: string): string {
  const m = BOLD_INSIDE.exec(line) ?? BOLD_OUTSIDE.exec(line);
  return m ? `${m[1].trim()}: ${m[2].trim()}` : line;
}

function plausibleSpeaker(name: string): boolean {
  const words = name.split(" ").filter(Boolean);
  return words.length > 0 && words.length <= 4 && !HEADING_WORDS.has(words[0].toLowerCase());
}

export function parseScript(script: string): ScriptLine[] {
  const result: ScriptLine[] = [];
  for (const raw of (script ?? "").replace(/\r\n?/g, "\n").split("\n")) {
    let line = raw.trim().replace(/^\uFEFF/, "");
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = stripMarkdown(line);

    const m = LINE_RE.exec(line);
    if (m && plausibleSpeaker(m[1])) {
      const direction = m[2]?.trim();
      const entry: ScriptLine = { speaker: normalizeName(m[1]), text: m[3].trim() };
      if (direction) entry.direction = direction;
      result.push(entry);
    } else {
      result.push({ speaker: NARRATOR, text: line });
    }
  }
  // "mara" and "Mara" are the same speaker: always use the first spelling seen.
  const first = new Map<string, string>();
  for (const l of result) {
    const key = l.speaker.toLowerCase();
    if (!first.has(key)) first.set(key, l.speaker);
    l.speaker = first.get(key)!;
  }
  return result;
}

export function uniqueSpeakers(lines: ScriptLine[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lines) {
    if (!seen.has(l.speaker.toLowerCase())) {
      seen.add(l.speaker.toLowerCase());
      out.push(l.speaker);
    }
  }
  return out;
}

export type ScriptStats = { lines: number; words: number; characters: number; speakers: number; seconds: number };

export function analyzeScript(lines: ScriptLine[]): ScriptStats {
  let words = 0;
  let characters = 0;
  for (const l of lines) {
    words += l.text.split(/\s+/).filter(Boolean).length;
    characters += l.text.length;
  }
  return {
    lines: lines.length,
    words,
    characters,
    speakers: uniqueSpeakers(lines).length,
    seconds: words / 2.5 + lines.length * 0.3,
  };
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}
