import { updateCharacterProfile } from "@/lib/story-service";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; cid: string }> };

/**
 * Update a character's Voice Identity Profile (voice, model, language,
 * description, lock/approve). Locked voices require `force: true` — the
 * explicit "Replace voice" action.
 */
export async function PATCH(req: Request, { params }: Ctx) {
  const p = await params;
  const body = await req.json().catch(() => ({}));
  const patch: Record<string, unknown> = {};
  for (const key of [
    "name", "voiceId", "modelId", "language", "accent", "description",
    "voiceDescription", "defaultDelivery", "aliases", "locked", "approved",
  ]) {
    if (body?.[key] !== undefined) patch[key] = body[key];
  }
  const result = await updateCharacterProfile(Number(p.cid), patch, { force: Boolean(body?.force) });
  if ("error" in result) return Response.json({ error: result.error }, { status: result.status });
  return Response.json(result.character);
}
