import { db } from "@/db";
import { apiUsage, stories } from "@/db/schema";
import { desc, eq, sql } from "drizzle-orm";

export const dynamic = "force-dynamic";

/**
 * Usage dashboard data. Everything shown is recorded fact (requests, cache
 * hits, output duration, provider usage metadata). The app does NOT know the
 * remaining free quota — the provider does not expose it here, so it is never
 * claimed.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const storyId = url.searchParams.get("storyId");
  const where = storyId ? eq(apiUsage.storyId, Number(storyId)) : undefined;
  const rows = await db
    .select()
    .from(apiUsage)
    .where(where)
    .orderBy(desc(apiUsage.createdAt))
    .limit(200);
  const [totals] = await db
    .select({
      total: sql<number>`count(*)::int`,
      ok: sql<number>`count(*) filter (where status = 'ok')::int`,
      failed: sql<number>`count(*) filter (where status = 'failed')::int`,
      cacheHits: sql<number>`count(*) filter (where cache_hit)::int`,
      outputMs: sql<number>`coalesce(sum(output_ms), 0)::int`,
      promptChars: sql<number>`coalesce(sum(prompt_chars), 0)::int`,
    })
    .from(apiUsage)
    .where(where);
  const perStory = await db
    .select({
      storyId: apiUsage.storyId,
      title: stories.title,
      total: sql<number>`count(*)::int`,
      outputMs: sql<number>`coalesce(sum(output_ms), 0)::int`,
    })
    .from(apiUsage)
    .leftJoin(stories, eq(apiUsage.storyId, stories.id))
    .groupBy(apiUsage.storyId, stories.title)
    .orderBy(desc(sql`count(*)`))
    .limit(20);
  return Response.json({
    totals: { ...totals, generatedAudioMinutes: Math.round((totals.outputMs ?? 0) / 60000 * 10) / 10 },
    recent: rows,
    perStory,
    note: "Figures are recorded request facts. Remaining free quota is not exposed by the provider and is therefore never estimated here.",
  });
}
