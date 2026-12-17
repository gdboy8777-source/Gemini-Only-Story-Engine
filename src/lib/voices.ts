/**
 * Voice catalog, preview lines and Extended Voice Library access.
 *
 * Gemini 3.8 TTS voice options (verified against the API docs, 2026-12):
 *   1. 30 prebuilt studio voices (below, with gender)
 *   2. Extended Voice Library (GET /v1beta/voices — 2,000+ curated voices)
 *   3. Voice design / remixing / replication (POST /v1beta/voices, voice_… IDs)
 *
 * A fixed voice name is NOT a guarantee of identical acoustics across requests;
 * persistent Voice Identity Profiles (see src/lib/reels.ts + the characters
 * API) pin the exact voice ID, model and settings so they never drift silently.
 */

export type VoiceGender = "female" | "male" | "neutral";

export type PrebuiltVoice = { name: string; description: string; gender: VoiceGender };

/**
 * The 30 prebuilt studio voices with their perceived gender presentation
 * (Google's own labels in the Gemini TTS docs + AI Studio voice picker).
 */
export const GEMINI_VOICES: PrebuiltVoice[] = [
  { name: "Zephyr", description: "Bright", gender: "female" },
  { name: "Puck", description: "Upbeat", gender: "male" },
  { name: "Charon", description: "Informative", gender: "male" },
  { name: "Kore", description: "Firm", gender: "female" },
  { name: "Fenrir", description: "Excitable", gender: "male" },
  { name: "Leda", description: "Youthful", gender: "female" },
  { name: "Orus", description: "Firm", gender: "male" },
  { name: "Aoede", description: "Breezy", gender: "female" },
  { name: "Callirrhoe", description: "Easy-going", gender: "female" },
  { name: "Autonoe", description: "Bright", gender: "female" },
  { name: "Enceladus", description: "Breathy", gender: "male" },
  { name: "Iapetus", description: "Clear", gender: "male" },
  { name: "Umbriel", description: "Easy-going", gender: "male" },
  { name: "Algieba", description: "Smooth", gender: "male" },
  { name: "Despina", description: "Smooth", gender: "female" },
  { name: "Erinome", description: "Clear", gender: "female" },
  { name: "Algenib", description: "Gravelly", gender: "male" },
  { name: "Rasalgethi", description: "Informative", gender: "male" },
  { name: "Laomedeia", description: "Upbeat", gender: "female" },
  { name: "Achernar", description: "Soft", gender: "female" },
  { name: "Alnilam", description: "Firm", gender: "male" },
  { name: "Schedar", description: "Even", gender: "male" },
  { name: "Gacrux", description: "Mature", gender: "female" },
  { name: "Pulcherrima", description: "Forward", gender: "female" },
  { name: "Achird", description: "Friendly", gender: "male" },
  { name: "Zubenelgenubi", description: "Casual", gender: "male" },
  { name: "Vindemiatrix", description: "Gentle", gender: "female" },
  { name: "Sadachbia", description: "Lively", gender: "male" },
  { name: "Sadaltager", description: "Knowledgeable", gender: "male" },
  { name: "Sulafat", description: "Warm", gender: "female" },
];

export const GEMINI_VOICE_NAMES: string[] = GEMINI_VOICES.map((v) => v.name);

export const DEFAULT_NARRATOR_VOICE = "Charon";

export function pickVoice(index: number, name: string): string {
  if (name.toLowerCase() === "narrator") return DEFAULT_NARRATOR_VOICE;
  const pool = GEMINI_VOICE_NAMES.filter((v) => v !== DEFAULT_NARRATOR_VOICE);
  return pool[index % pool.length];
}

/**
 * Deterministic auto-assignment for characters without an explicit voice:
 * alternates female/male pools so a multi-character story gets a balanced,
 * distinguishable cast out of the box. Never reuses a voice already taken.
 */
const FEMALE_POOL = GEMINI_VOICES.filter((v) => v.gender === "female").map((v) => v.name);
const MALE_POOL = GEMINI_VOICES.filter((v) => v.gender === "male").map((v) => v.name);

export function autoPickVoice(taken: Set<string>, assignmentIndex: number): string {
  const preferFemale = assignmentIndex % 2 === 0;
  const pools = preferFemale ? [FEMALE_POOL, MALE_POOL] : [MALE_POOL, FEMALE_POOL];
  for (const pool of pools) {
    for (const v of pool) {
      if (!taken.has(v)) {
        taken.add(v);
        return v;
      }
    }
  }
  const fallback = GEMINI_VOICE_NAMES[assignmentIndex % GEMINI_VOICE_NAMES.length];
  taken.add(fallback);
  return fallback;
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
