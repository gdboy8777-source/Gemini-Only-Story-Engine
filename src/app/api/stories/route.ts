import { db } from "@/db";
import { characters, segments, stories } from "@/db/schema";
import { desc } from "drizzle-orm";
import { parseScript, uniqueSpeakers } from "@/lib/parser";
import { groupLines } from "@/lib/grouping";
import { pickVoice } from "@/lib/voices";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(stories).orderBy(desc(stories.createdAt));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const title = String(body?.title ?? "").trim() || "Untitled story";
  const script = String(body?.script ?? "");
  const maxChars = Math.min(4000, Math.max(200, Number(body?.maxChars) || 1500));

  const lines = parseScript(script);
  if (lines.length === 0) {
    return Response.json({ error: "The script is empty." }, { status: 400 });
  }
  const groups = groupLines(lines, { maxChars, maxSpeakers: 2 });

  const existing = await db.select().from(characters);
  const known = new Set(existing.map((c) => c.name.toLowerCase()));
  const missing = uniqueSpeakers(lines).filter((s) => !known.has(s.toLowerCase()));
  if (missing.length > 0) {
    await db
      .insert(characters)
      .values(
        missing.map((name, i) => ({ name, voice: pickVoice(existing.length + i, name) })),
      )
      .onConflictDoNothing();
  }

  const [story] = await db
    .insert(stories)
    .values({ title: title.slice(0, 200), script })
    .returning();
  await db.insert(segments).values(
    groups.map((g) => ({
      storyId: story.id,
      position: g.position,
      speakers: g.speakers,
      text: g.text,
      charCount: g.charCount,
    })),
  );
  return Response.json({ id: story.id, segments: groups.length }, { status: 201 });
}
