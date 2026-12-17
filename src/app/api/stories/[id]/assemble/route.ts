import { assembleFinalStory } from "@/lib/story-service";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

/** Assemble all active clips into the final story in ORIGINAL script order. */
export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  try {
    const result = await assembleFinalStory(id);
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Assembly failed." }, { status: 400 });
  }
}
