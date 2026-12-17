import { db } from "@/db";
import { stories } from "@/db/schema";
import { desc } from "drizzle-orm";
import { parseAndSaveScript, getStoryState, setStage } from "@/lib/story-service";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(stories).orderBy(desc(stories.createdAt));
  return Response.json(rows);
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const title = String(body?.title ?? "").trim() || "Untitled story";
  const script = String(body?.script ?? "");

  if (!script.trim()) {
    return Response.json({ error: "The script is empty." }, { status: 400 });
  }

  const [story] = await db
    .insert(stories)
    .values({ title: title.slice(0, 200), script })
    .returning();

  const outcome = await parseAndSaveScript(story.id, script);
  await setStage(story.id, "created", "done");
  return Response.json(
    { id: story.id, dialogues: outcome.dialogues, charactersCreated: outcome.charactersCreated, needsReview: outcome.needsReview },
    { status: 201 },
  );
}

export async function PUT(req: Request) {
  // Import a previously exported project manifest (restore as a new story).
  const body = await req.json().catch(() => null);
  const manifest = body?.manifest ?? body;
  if (!manifest?.script && !manifest?.story?.script) {
    return Response.json({ error: "Invalid manifest: missing script." }, { status: 400 });
  }
  const script = String(manifest.script ?? manifest.story.script);
  const title = String(manifest.title ?? manifest.story?.title ?? "Restored story");
  const [story] = await db.insert(stories).values({ title: title.slice(0, 200), script }).returning();
  const outcome = await parseAndSaveScript(story.id, script);

  // Restore dialogue-level metadata (emotions, delivery, pauses) when provided.
  const rows = Array.isArray(manifest.dialogues) ? manifest.dialogues : [];
  if (rows.length > 0) {
    const { dialogues: dialogueTable } = await import("@/db/schema");
    const { eq: eqOp, and: andOp } = await import("drizzle-orm");
    for (const d of rows) {
      if (!d.dialogueId) continue;
      await db
        .update(dialogueTable)
        .set({
          emotion: d.emotion ?? null,
          delivery: d.delivery ?? null,
          intensity: d.intensity ?? null,
          pace: d.pace ?? null,
          pitchDirection: d.pitchDirection ?? null,
          pauseBeforeMs: d.pauseBeforeMs ?? null,
          pauseAfterMs: d.pauseAfterMs ?? null,
          ttsText: d.ttsText ?? null,
        })
        .where(andOp(eqOp(dialogueTable.storyId, story.id), eqOp(dialogueTable.dialogueId, d.dialogueId)));
    }
  }
  return Response.json({ id: story.id, dialogues: outcome.dialogues, restored: rows.length }, { status: 201 });
}
