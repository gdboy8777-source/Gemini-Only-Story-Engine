import type { ScriptLine } from "./parser.ts";

export type Group = {
  position: number;
  speakers: string[];
  text: string;
  charCount: number;
};

export type GroupingOptions = { maxChars: number; maxSpeakers: number };

// Gemini multi-speaker TTS supports at most two speakers per request.
export const DEFAULT_GROUPING: GroupingOptions = { maxChars: 1500, maxSpeakers: 2 };

export function splitLongText(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const sentences = text.split(/(?<=[.!?…])\s+/);
  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current) chunks.push(current);
    current = "";
  };
  for (const sentence of sentences) {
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

function fmt(line: ScriptLine, multi: boolean): string {
  const body = line.direction ? `[${line.direction}] ${line.text}` : line.text;
  return multi ? `${line.speaker}: ${body}` : body;
}

export function groupLines(
  lines: ScriptLine[],
  options: GroupingOptions = DEFAULT_GROUPING,
): Group[] {
  const { maxChars, maxSpeakers } = options;
  const groups: Group[] = [];
  let items: ScriptLine[] = [];
  let size = 0;
  let speakers: string[] = [];

  const flush = () => {
    if (items.length === 0) return;
    const multi = speakers.length > 1;
    const text = items.map((i) => fmt(i, multi)).join("\n");
    groups.push({ position: groups.length, speakers, text, charCount: text.length });
    items = [];
    speakers = [];
    size = 0;
  };

  for (const line of lines) {
    const budget = Math.max(50, maxChars - line.speaker.length - 4);
    for (const chunk of splitLongText(line.text, budget)) {
      const piece: ScriptLine = { ...line, text: chunk };
      const cost = chunk.length + line.speaker.length + 2;
      const known = speakers.some((s) => s.toLowerCase() === line.speaker.toLowerCase());
      const newSpeakerCount = known ? speakers.length : speakers.length + 1;
      if (items.length > 0 && (size + cost > maxChars || newSpeakerCount > maxSpeakers)) {
        flush();
      }
      if (!speakers.some((s) => s.toLowerCase() === line.speaker.toLowerCase())) {
        speakers.push(line.speaker);
      }
      items.push(piece);
      size += cost;
    }
  }
  flush();
  return groups;
}
