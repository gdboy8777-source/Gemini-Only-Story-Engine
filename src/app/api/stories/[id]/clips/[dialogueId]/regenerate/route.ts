import { regenerateDialogueClip } from "@/lib/story-service";
import { geminiConfigured } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string; dialogueId: string }> };

/**
 * Consistency-aware regeneration of a single dialogue (targeted replacement).
 * Uses the same locked voice profile; never touches other clips. The response
 * explains the acoustic-consistency trade-off so the user can choose
 * whole-reel replacement instead when seamless consistency matters more.
 */
export async function POST(req: Request, { params }: Ctx) {
  const p = await params;
  const storyId = Number(p.id);
  const body = await req.json().catch(() => ({}));

  if (!geminiConfigured()) {
    return Response.json({ status: "failed", error: "GEMINI_API_KEY is not configured on the server.", errorCode: "auth" }, { status: 503 });
  }

  try {
    const { result, clipVersion, tradeOff } = await regenerateDialogueClip(storyId, p.dialogueId);
    return Response.json({ ...result, clipVersion, tradeOff }, { status: result.status === "completed" ? 200 : 502 });
  } catch (e) {
    return Response.json({ status: "failed", error: e instanceof Error ? e.message : "Regeneration failed." }, { status: 400 });
  }
}
