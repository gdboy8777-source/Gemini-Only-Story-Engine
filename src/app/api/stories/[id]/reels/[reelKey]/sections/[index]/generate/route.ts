import { generateReelSection, dbStore } from "@/lib/story-service";
import { geminiConfigured } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string; reelKey: string; index: string }> };

/**
 * Generate ONE reel section. The client-side queue loop calls this
 * sequentially; the engine guarantees idempotency (cache), per-section
 * failure isolation, and never touches other sections' audio.
 */
export async function POST(_req: Request, { params }: Ctx) {
  const p = await params;
  const storyId = Number(p.id);
  const sectionIndex = Number(p.index);

  if (!geminiConfigured()) {
    return Response.json(
      {
        status: "failed",
        error:
          "GEMINI_API_KEY is not configured on the server. Add it to .env (see .env.example) — generation cannot run without a key.",
        errorCode: "auth",
      },
      { status: 503 },
    );
  }

  const result = await generateReelSection(storyId, p.reelKey, sectionIndex);
  return Response.json(result, { status: result.status === "completed" ? 200 : 502 });
}

/** Crash recovery: reset interrupted jobs to a retryable state. */
export async function DELETE() {
  const recovered = await dbStore().resetStaleGenerations();
  return Response.json({ recovered });
}
