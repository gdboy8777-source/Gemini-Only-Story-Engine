import type { Character } from "@/db/schema";

const API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models";

export function geminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

export type VoiceAssignment = { speaker: string; voice: string };

export function resolveVoices(speakers: string[], library: Character[]): VoiceAssignment[] {
  return speakers.map((speaker) => {
    const match = library.find((c) => c.name.toLowerCase() === speaker.toLowerCase());
    return { speaker, voice: match?.voice ?? "Kore" };
  });
}

export function buildPrompt(speakers: string[], text: string, library: Character[]): string {
  const styleOf = (name: string) =>
    library.find((c) => c.name.toLowerCase() === name.toLowerCase())?.style?.trim();

  if (speakers.length === 1) {
    const style = styleOf(speakers[0]);
    return style ? `Say ${style}:\n\n${text}` : text;
  }
  const styled = speakers.filter((s) => styleOf(s));
  if (styled.length > 0) {
    const directions = styled.map((s) => `${s} sound ${styleOf(s)}`).join(", and ");
    return `Make ${directions}:\n\n${text}`;
  }
  return `TTS the following conversation between ${speakers.join(" and ")}:\n\n${text}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Returns raw 16-bit mono 24kHz PCM. Retries on 429/5xx with exponential backoff. */
export async function synthesize(
  prompt: string,
  voices: VoiceAssignment[],
): Promise<Buffer> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured on the server.");
  const model = process.env.GEMINI_TTS_MODEL || "gemini-2.5-flash-preview-tts";

  const speechConfig =
    voices.length === 1
      ? { voiceConfig: { prebuiltVoiceConfig: { voiceName: voices[0].voice } } }
      : {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: voices.map((v) => ({
              speaker: v.speaker,
              voiceConfig: { prebuiltVoiceConfig: { voiceName: v.voice } },
            })),
          },
        };

  const body = JSON.stringify({
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ["AUDIO"], speechConfig },
  });

  let lastError = "Unknown error";
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${API_ROOT}/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body,
    });
    if (res.ok) {
      const json = await res.json();
      const data: string | undefined =
        json?.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!data) throw new Error("Gemini returned no audio data.");
      return Buffer.from(data, "base64");
    }
    const detail = (await res.text()).slice(0, 300);
    lastError = `Gemini API ${res.status}: ${detail}`;
    if (res.status !== 429 && res.status < 500) break;
    await sleep(1500 * 2 ** attempt);
  }
  throw new Error(lastError);
}
