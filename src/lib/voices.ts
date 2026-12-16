// Gemini TTS prebuilt voices.
export const GEMINI_VOICES = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede",
  "Callirrhoe", "Autonoe", "Enceladus", "Iapetus", "Umbriel", "Algieba",
  "Despina", "Erinome", "Algenib", "Rasalgethi", "Laomedeia", "Achernar",
  "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird", "Zubenelgenubi",
  "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
] as const;

export const DEFAULT_NARRATOR_VOICE = "Charon";

export function pickVoice(index: number, name: string): string {
  if (name.toLowerCase() === "narrator") return DEFAULT_NARRATOR_VOICE;
  const pool = GEMINI_VOICES.filter((v) => v !== DEFAULT_NARRATOR_VOICE);
  return pool[index % pool.length];
}
