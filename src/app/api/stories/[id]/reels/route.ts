import { buildStoryReels } from "@/lib/story-service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Build/rebuild character master reel plans (dependency-aware invalidation). */
export async function POST(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  const result = await buildStoryReels(id);
  return Response.json(result);
}
