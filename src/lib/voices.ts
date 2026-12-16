/**
 * Voice catalog, preview lines and Extended Voice Library access.
 *
 * Gemini 3.8 TTS voice options (verified against the API docs, 2026-12):
 *   1. 30 prebuilt studio voices (below)
 *   2. Extended Voice Library (GET /v1beta/voices — 2,000+ curated voices)
 *   3. Voice design / remixing / replication (POST /v1beta/voices, voice_… IDs)
 *
 * A fixed voice name is NOT a guarantee of identical acoustics across requests;
 * persistent Voice Identity Profiles (see src/lib/reels.ts + the characters
 * API) pin the exact voice ID, model and settings so they never drift silently.
 */

export type PrebuiltVoice = { name: string; description: string };

export const GEMINI_VOICES: PrebuiltVoice[] = [
  { name: "Zephyr", description: "Bright" },
  { name: "Puck", description: "Upbeat" },
  { name: "Charon", description: "Informative" },
  { name: "Kore", description: "Firm" },
  { name: "Fenrir", description: "Excitable" },
  { name: "Leda", description: "Youthful" },
  { name: "Orus", description: "Firm" },
  { name: "Aoede", description: "Breezy" },
  { name: "Callirrhoe", description: "Easy-going" },
  { name: "Autonoe", description: "Bright" },
  { name: "Enceladus", description: "Breathy" },
  { name: "Iapetus", description: "Clear" },
  { name: "Umbriel", description: "Easy-going" },
  { name: "Algieba", description: "Smooth" },
  { name: "Despina", description: "Smooth" },
  { name: "Erinome", description: "Clear" },
  { name: "Algenib", description: "Gravelly" },
  { name: "Rasalgethi", description: "Informative" },
  { name: "Laomedeia", description: "Upbeat" },
  { name: "Achernar", description: "Soft" },
  { name: "Alnilam", description: "Firm" },
  { name: "Schedar", description: "Even" },
  { name: "Gacrux", description: "Mature" },
  { name: "Pulcherrima", description: "Forward" },
  { name: "Achird", description: "Friendly" },
  { name: "Zubenelgenubi", description: "Casual" },
  { name: "Vindemiatrix", description: "Gentle" },
  { name: "Sadachbia", description: "Lively" },
  { name: "Sadaltager", description: "Knowledgeable" },
  { name: "Sulafat", description: "Warm" },
];

export const GEMINI_VOICE_NAMES: string[] = GEMINI_VOICES.map((v) => v.name);

export const DEFAULT_NARRATOR_VOICE = "Charon";

export function pickVoice(index: number, name: string): string {
  if (name.toLowerCase() === "narrator") return DEFAULT_NARRATOR_VOICE;
  const pool = GEMINI_VOICE_NAMES.filter((v) => v !== DEFAULT_NARRATOR_VOICE);
  return pool[index % pool.length];
}

export function isKnownPrebuiltVoice(voice: string): boolean {
  return GEMINI_VOICE_NAMES.includes(voice);
}

/** Accepts prebuilt names and custom voice_… / voicekey_… IDs. */
export function isAcceptableVoiceId(voice: string): boolean {
  return isKnownPrebuiltVoice(voice) || /^voice(key)?_[A-Za-z0-9_-]+$/.test(voice);
}

/**
 * Fixed preview text — every voice candidate speaks the SAME line when
 * compared, so comparisons are fair.
 */
export const COMPARE_TEXT = "This is the same preview line for every voice, so you can compare them fairly.";

/** Several useful preview situations (normal / emotional / whisper / sad / excited). */
export const PREVIEW_LINES = [
  { key: "normal", label: "Normal speaking", text: "The story begins on a quiet evening, just like any other." },
  {
    key: "emotional",
    label: "Emotional speaking",
    text: "I never wanted it to end this way — not like this, not after everything.",
  },
  { key: "whisper", label: "Whispering", text: "Keep your voice down. The walls are thinner than you think." },
  { key: "sad", label: "Speaking with sadness", text: "I waited all day, but nobody came. Maybe they never meant to." },
  {
    key: "excited",
    label: "Speaking with excitement",
    text: "You won't believe it — it actually worked! Everything worked!",
  },
] as const;

export type ExtendedVoice = {
  id: string;
  displayName: string;
  languageCode?: string;
  accent?: string;
  gender?: string;
  pitch?: string;
  description?: string;
  type?: string;
};

/**
 * Fetch the Extended Voice Library server-side (GET /v1beta/voices).
 * Returns prebuilt catalog voices plus the account's custom stored voices.
 */
export async function fetchExtendedVoices(
  apiKey: string,
  filters: { search?: string; languageCode?: string; gender?: string; pageSize?: number } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<ExtendedVoice[]> {
  const params = new URLSearchParams();
  if (filters.search) params.set("search", filters.search);
  if (filters.languageCode) params.set("language_code", filters.languageCode);
  if (filters.gender) params.set("gender", filters.gender);
  params.set("page_size", String(Math.min(1000, filters.pageSize ?? 100)));
  const res = await fetchImpl(`https://generativelanguage.googleapis.com/v1beta/voices?${params}`, {
    headers: { "x-goog-api-key": apiKey },
  });
  if (!res.ok) {
    throw new Error(`Gemini voices API ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
  }
  const json = await res.json();
  const rows: unknown[] = json?.voices ?? [];
  return rows.map((r) => {
    const v = r as Record<string, string | undefined>;
    return {
      id: v.id ?? v.name ?? "",
      displayName: v.displayName ?? v.display_name ?? v.id ?? "",
      languageCode: v.languageCode ?? v.language_code,
      accent: v.accent,
      gender: v.gender,
      pitch: v.pitch,
      description: v.description,
      type: v.type,
    };
  });
}
