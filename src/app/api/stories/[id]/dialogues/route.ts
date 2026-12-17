import { db } from "@/db";
import { dialogues } from "@/db/schema";
import { and, asc, eq } from "drizzle-orm";
import { parseAndSaveScript } from "@/lib/story-service";
import { parseScriptDetailed } from "@/lib/parser";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Re-parse the stored script text (or a new script body) into dialogue records. */
export async function POST(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = await req.json().catch(() => ({}));
  const { stories } = await import("@/db/schema");
  const [story] = await db.select().from(stories).where(eq(stories.id, id)).limit(1);
  if (!story) return Response.json({ error: "Not found" }, { status: 404 });

  const script = typeof body?.script === "string" ? body.script : story.script;
  if (typeof body?.script === "string") {
    await db.update(stories).set({ script }).where(eq(stories.id, id));
  }
  const outcome = await parseAndSaveScript(id, script);
  return Response.json(outcome);
}

/**
 * Append new dialogue lines at the end of the current script (preserving all
 * existing dialogue IDs and sequence indices).
 */
export async function PUT(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = await req.json().catch(() => ({}));
  const text = String(body?.text ?? "").trim();
  if (!text) return Response.json({ error: "text is required" }, { status: 400 });
  const speaker = String(body?.speaker ?? "Narrator").trim() || "Narrator";

  const existing = await db
    .select()
    .from(dialogues)
    .where(eq(dialogues.storyId, id))
    .orderBy(asc(dialogues.sequenceIndex));
  const nextSeq = (existing[existing.length - 1]?.sequenceIndex ?? 0) + 1;
  const parsed = parseScriptDetailed(`${speaker}${body?.direction ? ` (${body.direction})` : ""}: ${text}`, {
    startSequence: nextSeq,
  });
  const rec = parsed.dialogues[0];
  if (!rec) return Response.json({ error: "Could not parse the dialogue." }, { status: 400 });
  if (body?.emotion !== undefined) rec.emotion = body.emotion ? String(body.emotion) : undefined;
  if (body?.delivery !== undefined) rec.delivery = body.delivery ? String(body.delivery) : undefined;

  const { projectCharacters } = await import("@/db/schema");
  const chars = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, id));
  const match = chars.find((c) => c.name.toLowerCase() === rec.speakerKey) ?? null;

  const [row] = await db
    .insert(dialogues)
    .values({
      storyId: id,
      dialogueId: rec.dialogueId,
      sequenceIndex: rec.sequenceIndex,
      speakerName: rec.speaker,
      speakerKey: rec.speakerKey,
      characterId: match?.id ?? null,
      text: rec.text,
      emotion: rec.emotion ?? null,
      delivery: rec.delivery ?? null,
      intensity: rec.intensity ?? null,
      pace: rec.pace ?? null,
      pitchDirection: rec.pitchDirection ?? null,
      rawDirection: rec.rawDirection ?? null,
      needsReview: rec.needsReview,
      reviewReason: rec.reviewReason ?? null,
      status: "parsed",
    })
    .returning();
  return Response.json(row, { status: 201 });
}

/** Edit one dialogue (text, emotion, delivery, speaker, pauses, split/merge helpers). */
export async function PATCH(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = await req.json().catch(() => ({}));
  const dialogueId = String(body?.dialogueId ?? "");
  const [row] = await db
    .select()
    .from(dialogues)
    .where(and(eq(dialogues.storyId, id), eq(dialogues.dialogueId, dialogueId)))
    .limit(1);
  if (!row) return Response.json({ error: "Dialogue not found." }, { status: 404 });

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (body?.text !== undefined) patch.text = String(body.text);
  if (body?.emotion !== undefined) patch.emotion = body.emotion ? String(body.emotion) : null;
  if (body?.delivery !== undefined) patch.delivery = body.delivery ? String(body.delivery) : null;
  if (body?.intensity !== undefined) patch.intensity = body.intensity === null ? null : Number(body.intensity);
  if (body?.pace !== undefined) patch.pace = body.pace ? String(body.pace) : null;
  if (body?.pitchDirection !== undefined) patch.pitchDirection = body.pitchDirection ? String(body.pitchDirection) : null;
  if (body?.pauseBeforeMs !== undefined) patch.pauseBeforeMs = body.pauseBeforeMs === null ? null : Number(body.pauseBeforeMs);
  if (body?.pauseAfterMs !== undefined) patch.pauseAfterMs = body.pauseAfterMs === null ? null : Number(body.pauseAfterMs);
  if (body?.needsReview !== undefined) patch.needsReview = Boolean(body.needsReview);
  if (body?.status !== undefined) patch.status = String(body.status);
  if (body?.speaker !== undefined) {
    const name = String(body.speaker).trim();
    const { projectCharacters } = await import("@/db/schema");
    const chars = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, id));
    const match = chars.find((c) => c.name.toLowerCase() === name.toLowerCase());
    patch.speakerName = match?.name ?? name;
    patch.speakerKey = name.toLowerCase();
    patch.characterId = match?.id ?? null;
  }

  const [updated] = await db.update(dialogues).set(patch).where(eq(dialogues.id, row.id)).returning();
  return Response.json(updated);
}

/** Delete one dialogue (its audio versions are preserved until project delete). */
export async function DELETE(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const body = await req.json().catch(() => ({}));
  const dialogueId = String(body?.dialogueId ?? "");
  const deleted = await db
    .delete(dialogues)
    .where(and(eq(dialogues.storyId, id), eq(dialogues.dialogueId, dialogueId)))
    .returning();
  if (deleted.length === 0) return Response.json({ error: "Dialogue not found." }, { status: 404 });
  return Response.json({ ok: true });
}
