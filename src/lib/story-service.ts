import { db } from "@/db";
import { characters, segments, stories } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { groupLines } from "./grouping";
import { parseScript, uniqueSpeakers } from "./parser";
import { pickVoice } from "./voices";
import { contentKey } from "./grouping";
import { voiceSignature } from "./tts-request";
import { deleteAudio } from "./storage";

export const clampMaxChars = (v: unknown) => Math.min(4000, Math.max(200, Number(v) || 1500));

/** Adds every speaker of the script to the voice library (with a distinct default voice) if it is new. */
export async function ensureCharacters(speakers: string[]) {
  const existing = await db.select().from(characters);
  const known = new Set(existing.map((c) => c.name.toLowerCase()));
  const used = new Set(existing.map((c) => c.voice));
  const missing = speakers.filter((s) => !known.has(s.toLowerCase()));
  const rows = missing.map((name, i) => {
    const voice = pickVoice(existing.length + i, name, used);
    used.add(voice);
    return { name, voice };
  });
  if (rows.length > 0) await db.insert(characters).values(rows).onConflictDoNothing();
  return db.select().from(characters);
}

function buildSegmentRows(storyId: number, script: string, maxChars: number, library: { name: string; voice: string; style: string | null }[]) {
  const lines = parseScript(script);
  const groups = groupLines(lines, { maxChars, maxSpeakers: 2 });
  return {
    lines,
    groups,
    rows: groups.map((g) => ({
      storyId,
      position: g.position,
      speakers: g.speakers,
      text: g.text,
      lines: g.lines,
      charCount: g.charCount,
      voiceSig: voiceSignature(g.speakers, library),
    })),
  };
}

export async function createStory(title: string, script: string, maxChars: number) {
  const lines = parseScript(script);
  if (lines.length === 0) throw new Error("The script is empty.");
  const library = await ensureCharacters(uniqueSpeakers(lines));
  const [story] = await db.insert(stories).values({ title: title.slice(0, 200), script, maxChars }).returning();
  const { rows } = buildSegmentRows(story.id, script, maxChars, library);
  await db.insert(segments).values(rows);
  return { id: story.id, segments: rows.length };
}

/** Saves an edited script. Parts whose text and voices did not change keep their audio. */
export async function updateStory(id: number, title: string, script: string, maxChars: number) {
  const lines = parseScript(script);
  if (lines.length === 0) throw new Error("The script is empty.");
  const library = await ensureCharacters(uniqueSpeakers(lines));
  const old = await db.select().from(segments).where(eq(segments.storyId, id));
  const { rows } = buildSegmentRows(id, script, maxChars, library);

  const claimed = new Set<number>();
  const keptFiles = new Set<string>();
  const merged = rows.map((row) => {
    const key = contentKey(row.speakers, row.text);
    const match = old.find((o) => !claimed.has(o.id) && o.status === "done" && o.audioFile && o.voiceSig === row.voiceSig && contentKey(o.speakers, o.text) === key);
    if (!match) return row;
    claimed.add(match.id);
    keptFiles.add(match.audioFile!);
    return { ...row, status: "done", audioFile: match.audioFile, attempts: match.attempts };
  });

  await db.transaction(async (tx) => {
    await tx.update(stories).set({ title: title.slice(0, 200), script, maxChars, updatedAt: new Date() }).where(eq(stories.id, id));
    await tx.delete(segments).where(eq(segments.storyId, id));
    if (merged.length > 0) await tx.insert(segments).values(merged);
  });
  await Promise.all(old.filter((o) => o.audioFile && !keptFiles.has(o.audioFile)).map((o) => deleteAudio(o.audioFile!)));
  return { id, segments: merged.length, reused: keptFiles.size };
}

export async function getStorySegments(storyId: number) {
  return db.select().from(segments).where(and(eq(segments.storyId, storyId)));
}
