import { db } from "@/db";
import { dialogues, projectCharacters, stories } from "@/db/schema";
import { asc, eq } from "drizzle-orm";
import { validateScript } from "@/lib/validation";
import { checkAudio, REVIEW_FLAGS } from "@/lib/qc";
import { readProjectFile } from "@/lib/storage";
import { clips } from "@/db/schema";
import { and } from "drizzle-orm";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Script integrity validation report (run before generation). */
export async function GET(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const [story] = await db.select().from(stories).where(eq(stories.id, id)).limit(1);
  if (!story) return Response.json({ error: "Not found" }, { status: 404 });
  const dialogueRows = await db.select().from(dialogues).where(eq(dialogues.storyId, id)).orderBy(asc(dialogues.sequenceIndex));
  const characterRows = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, id));

  const report = validateScript(
    dialogueRows.map((d) => ({
      dialogueId: d.dialogueId,
      sequenceIndex: d.sequenceIndex,
      speaker: d.speakerName,
      speakerKey: d.speakerKey,
      text: d.text,
      emotion: d.emotion,
      needsReview: d.needsReview,
    })),
    characterRows.map((c) => ({
      name: c.name,
      voiceId: c.voiceId,
      locked: c.locked,
      approved: c.approved,
      dialogueCount: dialogueRows.filter((d) => d.speakerKey === c.name.toLowerCase()).length,
    })),
  );
  return Response.json(report);
}

/**
 * Automated QC over all active clips (audio validity, duration estimates,
 * clipping, silence) plus per-clip human review flags.
 */
export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const rows = await db
    .select({ clip: clips, dialogue: dialogues })
    .from(clips)
    .innerJoin(dialogues, and(eq(clips.storyId, dialogues.storyId), eq(clips.dialogueId, dialogues.dialogueId)))
    .where(and(eq(clips.storyId, id), eq(clips.active, true)));

  const results = [];
  for (const row of rows) {
    let payload: Buffer | null = null;
    try {
      payload = row.clip.audioFile ? await readProjectFile(id, row.clip.audioFile) : null;
    } catch {
      payload = null;
    }
    const report = checkAudio(payload, row.dialogue.text);
    results.push({
      dialogueId: row.dialogue.dialogueId,
      speaker: row.dialogue.speakerName,
      reviewFlag: row.clip.reviewFlag,
      alignmentStatus: row.clip.alignmentStatus,
      confidence: row.clip.confidence,
      durationMs: report.durationMs,
      ok: report.ok,
      issues: report.issues,
      estimates: report.estimates,
    });
  }
  const flags = REVIEW_FLAGS;
  return Response.json({
    clips: results,
    summary: {
      total: results.length,
      passing: results.filter((r) => r.ok).length,
      failing: results.filter((r) => !r.ok).length,
      unreviewed: results.filter((r) => !r.reviewFlag).length,
    },
    reviewFlags: flags,
  });
}
