/**
 * Emotion & performance library.
 *
 * Each emotion maps to a short provider-specific `speech_metadata.style` string
 * for Gemini 3.8 TTS. Style strings follow Google's prompting guidance:
 * short sustained-delivery descriptions only — no meta-instructions such as
 * "keep the voice steady" (those increase voice drift) and no immutable traits
 * (age/gender/name) which belong to voice selection.
 *
 * Application-level controls (intensity, pace, pitch_direction, pauses) are
 * translated into this vocabulary by `composeStyle()` — they are NOT claims
 * that the provider accepts numeric parameters.
 */

export type EmotionDef = {
  key: string;
  label: string;
  /** Default turn-level style string sent as speechMetadata.style. */
  style: string;
  /** Alternate spellings accepted from script tags (lowercase). */
  aliases: string[];
  sortOrder: number;
};

export const EMOTION_LIBRARY: EmotionDef[] = [
  { key: "neutral", label: "Neutral", style: "", aliases: ["normal", "calm", "neutral tone"], sortOrder: 1 },
  { key: "sad", label: "Sad", style: "sad, subdued", aliases: ["sorrowful"], sortOrder: 2 },
  { key: "deeply_sad", label: "Deeply sad", style: "deeply sad, heavy-hearted", aliases: ["deep sadness", "heartbroken", "grief"], sortOrder: 3 },
  { key: "crying", label: "Crying", style: "crying, voice trembling", aliases: ["in tears"], sortOrder: 4 },
  { key: "crying_while_speaking", label: "Crying while speaking", style: "crying while speaking, voice breaking", aliases: ["crying and speaking", "sobbing while speaking", "weeping"], sortOrder: 5 },
  { key: "suppressed_crying", label: "Suppressed crying", style: "holding back tears, voice tight", aliases: ["holding back tears", "choked up", "teary but restrained"], sortOrder: 6 },
  { key: "angry", label: "Angry", style: "angry, sharp tone", aliases: ["anger", "annoyed", "irritated"], sortOrder: 7 },
  { key: "furious", label: "Furious", style: "furious, seething", aliases: ["rage", "enraged", "livid"], sortOrder: 8 },
  { key: "shouting", label: "Shouting", style: "shouting", aliases: ["yelling", "loud", "shouts"], sortOrder: 9 },
  { key: "screaming", label: "Screaming", style: "screaming in terror", aliases: ["screams", "shrieking"], sortOrder: 10 },
  { key: "whispering", label: "Whispering", style: "whispered quietly", aliases: ["whisper", "whispers", "softly", "hushed"], sortOrder: 11 },
  { key: "curious", label: "Curious", style: "curious, intrigued", aliases: ["wondering", "inquisitive"], sortOrder: 12 },
  { key: "confused", label: "Confused", style: "confused, uncertain", aliases: ["puzzled", "bewildered"], sortOrder: 13 },
  { key: "nervous", label: "Nervous", style: "nervous, anxious", aliases: ["anxious", "uneasy", "worried"], sortOrder: 14 },
  { key: "hesitant", label: "Hesitant", style: "hesitant, unsure", aliases: ["reluctant", "tentative"], sortOrder: 15 },
  { key: "terrified", label: "Terrified", style: "terrified, frightened", aliases: ["scared", "fearful", "afraid"], sortOrder: 16 },
  { key: "panicked", label: "Panicked", style: "panicked, frantic", aliases: ["panic", "desperate panic"], sortOrder: 17 },
  { key: "laughing", label: "Laughing", style: "laughing, amused", aliases: ["laughs", "chuckling"], sortOrder: 18 },
  { key: "laughing_while_speaking", label: "Laughing while speaking", style: "laughing while speaking", aliases: ["laughing and speaking", "giggling while speaking"], sortOrder: 19 },
  { key: "sarcastic", label: "Sarcastic", style: "sarcastic, dry", aliases: ["sarcasm", "mocking", "ironic"], sortOrder: 20 },
  { key: "emotional_restrained", label: "Emotional but restrained", style: "emotional but restrained, composed", aliases: ["restrained emotion", "quietly emotional", "stoic"], sortOrder: 21 },
  { key: "exhausted", label: "Exhausted", style: "exhausted, weary", aliases: ["tired", "weary", "drained"], sortOrder: 22 },
  { key: "breathless", label: "Breathless", style: "breathless, panting", aliases: ["out of breath", "panting", "gasping"], sortOrder: 23 },
  { key: "pleading", label: "Pleading", style: "pleading", aliases: ["imploring", "beseeching"], sortOrder: 24 },
  { key: "begging", label: "Begging", style: "begging desperately", aliases: ["begs", "supplicating"], sortOrder: 25 },
  { key: "shaken", label: "Shaken", style: "shaken, still recovering", aliases: ["trembling", "rattled"], sortOrder: 26 },
  { key: "relieved", label: "Relieved", style: "relieved, easing", aliases: ["relief", "exhaling with relief"], sortOrder: 27 },
  { key: "joyful", label: "Joyful", style: "joyful, bright", aliases: ["happy", "cheerful", "delighted", "excited"], sortOrder: 28 },
  { key: "cold", label: "Cold and emotionless", style: "cold, flat and emotionless", aliases: ["cold", "emotionless", "flat", "monotone"], sortOrder: 29 },
  { key: "mysterious", label: "Mysterious", style: "mysterious, hushed and knowing", aliases: ["enigmatic", "cryptic"], sortOrder: 30 },
];

/**
 * A small Bengali alias set so common script tags map onto the same library
 * entries (the library itself stays provider-language-neutral).
 */
const BN_ALIASES: Record<string, string[]> = {
  crying: ["কান্না", "কাঁদছে", "কাঁদতে"],
  crying_while_speaking: ["কান্নায় কথা"],
  angry: ["রাগ", "রাগান্বিত", "ক্রুদ্ধ"],
  furious: ["ক্ষিপ্ত"],
  terrified: ["ভয়", "আতঙ্কিত", "শঙ্কিত"],
  laughing: ["হাসি", "হাস্য", "হাসছে"],
  laughing_while_speaking: ["হাসতে হাসতে কথা"],
  whispering: ["ফিসফিস", "ফিসফিসানি", "চাপা কণ্ঠে"],
  sad: ["দুঃখ", "বিষণ্ণ", "ম্লান"],
  exhausted: ["ক্লান্ত", "পরিশ্রান্ত"],
  pleading: ["মিনতি", "প্রার্থনা"],
  relieved: ["স্বস্তি", "উপশম"],
  joyful: ["খুশি", "আনন্দিত"],
  nervous: ["অস্থির", "উদ্বিগ্ন"],
  shaken: ["কাঁপা", "ভীতসন্ত্রস্ত"],
  mysterious: ["রহস্যময়"],
};

const INDEX = new Map<string, EmotionDef>();
for (const e of EMOTION_LIBRARY) {
  INDEX.set(e.key, e);
  INDEX.set(e.label.toLowerCase(), e);
  for (const a of e.aliases) INDEX.set(a.toLowerCase(), e);
}
for (const [key, aliases] of Object.entries(BN_ALIASES)) {
  const def = INDEX.get(key);
  if (def) for (const a of aliases) INDEX.set(a.toLowerCase(), def);
}

export function findEmotion(tag: string): EmotionDef | undefined {
  return INDEX.get(tag.trim().toLowerCase());
}

export function emotionByKey(key: string | null | undefined): EmotionDef | undefined {
  return key ? INDEX.get(key) : undefined;
}

/** Delivery words that are kept as free text (no emotion match). */
export function isPaceWord(word: string): boolean {
  return ["slow", "slowly", "fast", "quick", "quickly", "rapid", "rapidly", "normal"].includes(
    word.trim().toLowerCase(),
  );
}

export type TurnPerformance = {
  emotion?: string | null;
  delivery?: string | null;
  /** 0..1 application-level control. */
  intensity?: number | null;
  pace?: "slow" | "normal" | "fast" | null;
  pitchDirection?: string | null;
};

/**
 * Translate application-level performance metadata into a provider style
 * string (speechMetadata.style). Deterministic and side-effect free.
 *
 * Rules:
 * - permanent voice identity is NOT included here (voice config carries it);
 * - no meta-instructions ("keep the voice steady") — per Gemini guidance these
 *   increase drift;
 * - intensity maps to a mild qualifier only.
 */
export function composeStyle(perf: TurnPerformance, emotionStyleOf = emotionByKey): string {
  const parts: string[] = [];
  const def = perf.emotion ? emotionStyleOf(perf.emotion) : undefined;
  if (def?.style) parts.push(def.style);
  const delivery = perf.delivery?.trim();
  if (delivery && !def?.style.toLowerCase().includes(delivery.toLowerCase())) {
    parts.push(delivery);
  }
  if (perf.pace === "slow") parts.push("speaking slowly");
  if (perf.pace === "fast") parts.push("speaking rapidly");
  const pitch = perf.pitchDirection?.trim();
  if (pitch) parts.push(pitch);
  const intensity = typeof perf.intensity === "number" ? perf.intensity : null;
  if (intensity !== null) {
    if (intensity >= 0.75) parts.push("intense");
    else if (intensity <= 0.3) parts.push("subtle");
  }
  // De-duplicate while preserving order; cap length (guidance: short style strings).
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const k = p.toLowerCase();
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out.join(", ").slice(0, 200);
}
