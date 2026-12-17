// Gemini TTS prebuilt voices (30) with the trait Google documents for each.
export type VoiceInfo = { name: string; trait: string; female: boolean };

export const VOICE_INFOS: VoiceInfo[] = [
  { name: "Zephyr", trait: "Bright", female: true },
  { name: "Puck", trait: "Upbeat", female: false },
  { name: "Charon", trait: "Informative", female: false },
  { name: "Kore", trait: "Firm", female: true },
  { name: "Fenrir", trait: "Excitable", female: false },
  { name: "Leda", trait: "Youthful", female: true },
  { name: "Orus", trait: "Firm", female: false },
  { name: "Aoede", trait: "Breezy", female: true },
  { name: "Callirrhoe", trait: "Easy-going", female: true },
  { name: "Autonoe", trait: "Bright", female: true },
  { name: "Enceladus", trait: "Breathy", female: false },
  { name: "Iapetus", trait: "Clear", female: false },
  { name: "Umbriel", trait: "Easy-going", female: false },
  { name: "Algieba", trait: "Smooth", female: false },
  { name: "Despina", trait: "Smooth", female: true },
  { name: "Erinome", trait: "Clear", female: true },
  { name: "Algenib", trait: "Gravelly", female: false },
  { name: "Rasalgethi", trait: "Informative", female: false },
  { name: "Laomedeia", trait: "Upbeat", female: true },
  { name: "Achernar", trait: "Soft", female: true },
  { name: "Alnilam", trait: "Firm", female: false },
  { name: "Schedar", trait: "Even", female: false },
  { name: "Gacrux", trait: "Mature", female: true },
  { name: "Pulcherrima", trait: "Forward", female: true },
  { name: "Achird", trait: "Friendly", female: false },
  { name: "Zubenelgenubi", trait: "Casual", female: false },
  { name: "Vindemiatrix", trait: "Gentle", female: true },
  { name: "Sadachbia", trait: "Lively", female: false },
  { name: "Sadaltager", trait: "Knowledgeable", female: false },
  { name: "Sulafat", trait: "Warm", female: true },
];

export const GEMINI_VOICES: string[] = VOICE_INFOS.map((v) => v.name);

export const DEFAULT_NARRATOR_VOICE = "Charon";

export function voiceLabel(name: string): string {
  const v = VOICE_INFOS.find((x) => x.name === name);
  return v ? `${v.name} – ${v.trait} (${v.female ? "female" : "male"})` : name;
}

/** Picks a distinct default voice, alternating female/male so neighbouring characters sound different. */
export function pickVoice(index: number, name: string, used?: Set<string>): string {
  if (name.toLowerCase() === "narrator") return DEFAULT_NARRATOR_VOICE;
  const females = VOICE_INFOS.filter((v) => v.female).map((v) => v.name);
  const males = VOICE_INFOS.filter((v) => !v.female && v.name !== DEFAULT_NARRATOR_VOICE).map((v) => v.name);
  const pick = (i: number) => {
    const pool = i % 2 === 0 ? females : males;
    return pool[Math.floor(i / 2) % pool.length];
  };
  if (used) {
    for (let i = index; i < index + 60; i++) {
      const v = pick(i);
      if (!used.has(v)) return v;
    }
  }
  return pick(index);
}
