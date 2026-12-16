import { segmentStory, setStage } from "@/lib/story-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/**
 * Re-run alignment & clip extraction from EXISTING master reels.
 * This NEVER calls the TTS API (Test D) — a segmentation bug can always be
 * fixed without spending generation quota.
 */
export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  await setStage(id, "segmentation", "in_progress");
  try {
    const result = await segmentStory(id);
    return Response.json(result);
  } catch (e) {
    await setStage(id, "segmentation", "failed", { error: e instanceof Error ? e.message : String(e) });
    return Response.json({ error: e instanceof Error ? e.message : "Segmentation failed." }, { status: 500 });
  }
}
