import { fetchExtendedVoices } from "@/lib/voices";
import { geminiConfigured } from "@/lib/gemini";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Extended Voice Library (GET /v1beta/voices server-side). Returns 2,000+
 * curated voices + the account's custom designed/replicated voices. Requires
 * the API key; results are NOT cached in the DB (they change server-side).
 */
export async function GET(req: Request) {
  if (!geminiConfigured()) {
    return Response.json({ error: "GEMINI_API_KEY is not configured on the server." }, { status: 503 });
  }
  const url = new URL(req.url);
  try {
    const voices = await fetchExtendedVoices(process.env.GEMINI_API_KEY!, {
      search: url.searchParams.get("search") ?? undefined,
      languageCode: url.searchParams.get("languageCode") ?? undefined,
      gender: url.searchParams.get("gender") ?? undefined,
      pageSize: Number(url.searchParams.get("pageSize") ?? 100),
    });
    return Response.json({ voices, count: voices.length });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Voice library fetch failed." }, { status: 502 });
  }
}
