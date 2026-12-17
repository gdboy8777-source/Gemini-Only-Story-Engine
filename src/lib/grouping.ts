import type { ScriptLine } from "./parser";

export type Group = {
  position: number;
  speakers: string[];
  text: string;
  charCount: number;
  lines: ScriptLine[];
};

export type GroupingOptions = { maxChars: number; maxSpeakers: number };

export const DEFAULT_GROUPING: GroupingOptions = { maxChars: 1500, maxSpeakers: 2 };

/** Splits at sentence ends (. ! ? … and the Bengali danda ।), then at spaces, never exceeding `max`. */
export function splitLongText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current) chunks.push(current);
    current = "";
  };
  for (const sentence of text.split(/(?<=[.!?…।॥])\s+/u)) {
    if (sentence.length > max) {
      push();
      let rest = sentence;
      while (rest.length > max) {
        let cut = rest.lastIndexOf(" ", max);
        if (cut <= 0) cut = max;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
      }
      current = rest;
      continue;
    }
    if (current && current.length + 1 + sentence.length > max) push();
    current = current ? `${current} ${sentence}` : sentence;
  }
  push();
  return chunks;
}

function format(line: ScriptLine, multi: boolean): string {
  const body = line.direction ? `[${line.direction}] ${line.text}` : line.text;
  return multi ? `${line.speaker}: ${body}` : body;
}

/** Smart Grouping: as few Gemini requests as possible within the character budget and the 2-speaker limit. */
export function groupLines(lines: ScriptLine[], options: GroupingOptions = DEFAULT_GROUPING): Group[] {
  const groups: Group[] = [];
  let items: ScriptLine[] = [];
  let speakers: string[] = [];
  let size = 0;

  const flush = () => {
    if (items.length === 0) return;
    const multi = speakers.length > 1;
    const text = items.map((i) => format(i, multi)).join("\n");
    groups.push({ position: groups.length, speakers: [...speakers], text, charCount: text.length, lines: items });
    items = [];
    speakers = [];
    size = 0;
  };

  for (const line of lines) {
    const budget = Math.max(50, options.maxChars - line.speaker.length - 4);
    for (const chunk of splitLongText(line.text, budget)) {
      const cost = chunk.length + line.speaker.length + 2;
      let existing = speakers.find((s) => s.toLowerCase() === line.speaker.toLowerCase());
      const speakerCount = existing ? speakers.length : speakers.length + 1;
      if (items.length > 0 && (size + cost > options.maxChars || speakerCount > options.maxSpeakers)) {
        flush();
        existing = undefined;
      }
      // Reuse the spelling registered for this request so labels match the voice configuration exactly.
      const speaker = existing ?? line.speaker;
      if (!existing) speakers.push(speaker);
      items.push({ ...line, speaker, text: chunk });
      size += cost;
    }
  }
  flush();
  return groups;
}

/** Identity of a group's content, used to re-attach generated audio after the script is edited. */
export function contentKey(speakers: string[], text: string): string {
  return `${speakers.join("|")}\u001f${text}`;
}
