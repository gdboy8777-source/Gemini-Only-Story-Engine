import { db } from "@/db";
import { clips, dialogues } from "@/db/schema";
import { and, desc, eq } from "drizzle-orm";
import { readProjectFile, saveProjectFile } from "@/lib/storage";
import { parseWav, wrapPcm, slicePcm, pcmDurationMs } from "@/lib/wav";
import { REVIEW_FLAGS } from "@/lib/qc";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; dialogueId: string }> };

/** Play the active clip for a dialogue (manual edits become new versions). */
export async function GET(_req: Request, { params }: Ctx) {
  const p = await params;
  const storyId = Number(p.id);
  const [clip] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.storyId, storyId), eq(clips.dialogueId, p.dialogueId), eq(clips.active, true)))
    .orderBy(desc(clips.version))
    .limit(1);
  if (!clip?.audioFile) return Response.json({ error: "No clip yet." }, { status: 404 });
  try {
    const buf = await readProjectFile(storyId, clip.audioFile);
    return new Response(new Uint8Array(buf), {
      headers: { "Content-Type": "audio/wav", "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "Audio file missing." }, { status: 404 });
  }
}

/**
 * Manual correction: trim boundaries and/or set review flags. Non-destructive —
 * a trimmed clip is saved as a NEW version; the previous version is preserved.
 */
export async function PATCH(req: Request, { params }: Ctx) {
  const p = await params;
  const storyId = Number(p.id);
  const body = await req.json().catch(() => ({}));
  const [clip] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.storyId, storyId), eq(clips.dialogueId, p.dialogueId), eq(clips.active, true)))
    .orderBy(desc(clips.version))
    .limit(1);
  if (!clip) return Response.json({ error: "No clip yet." }, { status: 404 });

  // Review flags can be updated in place (they are metadata, not audio).
  const meta: Record<string, unknown> = { updatedAt: new Date() };
  if (body?.reviewFlag !== undefined) {
    if (!REVIEW_FLAGS.includes(body.reviewFlag)) {
      return Response.json({ error: "Unknown review flag." }, { status: 400 });
    }
    meta.reviewFlag = body.reviewFlag;
    meta.status = body.reviewFlag === "approved" ? "approved" : "needs_correction";
  }
  if (body?.reviewNote !== undefined) meta.reviewNote = String(body.reviewNote).slice(0, 2000);

  const wantsTrim =
    body?.startMs !== undefined || body?.endMs !== undefined || body?.trimStartMs !== undefined || body?.trimEndMs !== undefined;

  if (!wantsTrim) {
    const [updated] = await db.update(clips).set(meta).where(eq(clips.id, clip.id)).returning();
    return Response.json(updated);
  }

  // Boundary edit → new audio version (original clip preserved).
  const source = await readProjectFile(storyId, clip.audioFile!);
  const parsed = parseWav(source);
  const pcm = parsed ? parsed.pcm : source;
  const startMs = body?.startMs !== undefined ? Number(body.startMs) : clip.startMs;
  const endMs = body?.endMs !== undefined ? Number(body.endMs) : clip.endMs;
  if (!(endMs > startMs)) return Response.json({ error: "endMs must be greater than startMs." }, { status: 400 });

  const [turn] = await db
    .select()
    .from(dialogues)
    .where(and(eq(dialogues.storyId, storyId), eq(dialogues.dialogueId, p.dialogueId)))
    .limit(1);

  const cut = slicePcm(pcm, startMs, endMs);
  const wav = wrapPcm(cut);
  const version = clip.version + 1;
  const relPath = `audio/clips/${(turn?.speakerKey ?? "character").replace(/[^\w-]+/g, "_")}/${p.dialogueId}_v${String(version).padStart(3, "0")}_manual.wav`;
  const saved = await saveProjectFile(storyId, relPath, wav);

  await db.update(clips).set({ active: false }).where(eq(clips.id, clip.id));
  const [row] = await db
    .insert(clips)
    .values({
      storyId,
      reelId: clip.reelId,
      dialogueDbId: clip.dialogueDbId,
      dialogueId: p.dialogueId,
      version,
      startMs,
      endMs,
      trimStartMs: body?.trimStartMs !== undefined ? Number(body.trimStartMs) : clip.trimStartMs,
      trimEndMs: body?.trimEndMs !== undefined ? Number(body.trimEndMs) : clip.trimEndMs,
      alignmentStatus: "manual",
      confidence: 1,
      method: "manual-edit",
      audioFile: saved.file,
      audioHash: saved.hash,
      status: "approved",
      reviewFlag: "approved",
      active: true,
    })
    .returning();

  const { audioVersions } = await import("@/db/schema");
  await db
    .update(audioVersions)
    .set({ active: false })
    .where(and(eq(audioVersions.assetType, "clip"), eq(audioVersions.assetKey, p.dialogueId)));
  await db.insert(audioVersions).values({
    storyId,
    assetType: "clip",
    assetKey: p.dialogueId,
    version,
    file: saved.file,
    hash: saved.hash,
    bytes: saved.bytes,
    durationMs: pcmDurationMs(cut),
    note: "manual boundary edit",
    active: true,
  });
  return Response.json(row);
}
