# Voice Generation

## Gemini TTS models (as of 2026-12)

| Model ID | Tier | Per-turn `speech_metadata` | Notes |
|---|---|---|---|
| `gemini-3.8-flash-tts` | quality (default) | ✅ | Studio-grade fidelity/acting, 130+ languages incl. Bangla |
| `gemini-3.8-flash-lite-tts` | volume | ✅ | High-volume, low-latency, 100+ languages |
| `gemini-2.5-flash-preview-tts` | legacy | ❌ | Compatibility fallback with documented trade-offs |
| `gemini-2.5-pro-preview-tts` | legacy | ❌ | Compatibility fallback |

The registry is configurable (`Settings → API & model configuration`); model
IDs are never assumed permanently available. All requests go to REST
`v1beta/models/<model>:generateContent` with `x-goog-api-key` (the key stays
server-side only).

## Request shape (Gemini 3.8)

```jsonc
{
  "contents": [{
    "role": "user",
    "parts": [
      { "text": "করিম, তুমি এখানে কী করছ?", "speechMetadata": { "style": "curious, intrigued, whispered quietly" } },
      { "text": "তুমি আমাকে আগে বলোনি কেন?", "speechMetadata": { "style": "angry, sharp tone" } }
    ]
  }],
  "generationConfig": {
    "responseModalities": ["AUDIO"],
    "speechConfig": { "voiceConfig": { "prebuiltVoiceConfig": { "voiceName": "Fenrir" } } },
    "responseFormat": { "audio": { "mimeType": "AUDIO_WAV", "sampleRate": 24000 } }
  }
}
```

- `text` is the **verbatim transcript** only — speaker labels and stage
  directions are never included (Gemini 3.8 reads such prefixes aloud).
- Per-turn emotion/delivery travels in `speechMetadata.style` (turn-level
  sustained delivery). Point-in-time vocal events (`<laugh>`, `<sigh>`,
  `<short pause>`, `<long pause>` …) stay inline in the transcript — that is
  the documented "verbatim plus inline tags" contract.
- Unary responses return a complete WAV (24 kHz mono 16-bit); `AUDIO_L16` can
  be requested for raw PCM. The client normalises both (`wav.toPcm16`).
- Word timestamps are **not** returned; alignment is a separate stage
  (see `AUDIO_SEGMENTATION.md`).

## Per-turn style composition (`src/lib/emotions.ts`)

Application-level controls are translated into short style strings:

| Control | Translation |
|---|---|
| `emotion` (library key) | default style phrase ("sad, subdued") |
| `delivery` | appended ("crying while speaking") |
| `pace` | "speaking slowly" / "speaking rapidly" |
| `pitch_direction` | appended verbatim ("naturally lowered") |
| `intensity` ≥ 0.75 / ≤ 0.3 | "intense" / "subtle" |

Rules enforced by construction:
- the permanent voice identity is **never** in style (it lives in
  `speechConfig`); meta-instructions ("keep the voice steady") are never
  emitted — per Google's guidance they *increase* voice drift;
- emotion changes never create a new character voice;
- a neutral turn with no performance sends an empty style (most turns need
  none).

The emotion library (30 entries: neutral, sad, deeply sad, crying, crying
while speaking, suppressed crying, angry, furious, shouting, screaming,
whispering, curious, confused, nervous, hesitant, terrified, panicked,
laughing, laughing while speaking, sarcastic, emotional but restrained,
exhausted, breathless, pleading, begging, shaken, relieved, joyful, cold and
emotionless, mysterious) is editable in **Settings → Emotion & performance
library** — including each emotion's provider style instruction and Bengali
tag aliases (কান্না, রাগ, ভয়, ফিসফিস …).

## Voice Identity Profiles

A fixed voice name is **not** a guarantee of identical acoustics. Each
character stores a persistent profile: provider, exact voice ID (prebuilt name
or `voice_…` custom ID), model ID, language, voice description, default
delivery, settings, `locked`, `approved`. Once approved and locked:

- automatic changes are refused (HTTP 409) — only an explicit **Replace
  voice…** action (with `force`) changes it;
- a model that becomes unavailable produces a warning and a requested
  replacement — never a silent swap;
- the exact profile is snapshotted into every reel (`reels.voice_snapshot`),
  so regeneration always reproduces the approved identity.

## Voice options

1. **30 prebuilt studio voices** (Zephyr … Sulafat) — searchable with
   descriptions in the Characters & Voices pane.
2. **Extended Voice Library** (2,000+ voices: languages, accents, personas) —
   fetched live server-side via `GET /v1beta/voices` (search/filter supported).
3. **Voice design / remixing / replication** (`voice_…` / `voicekey_…` IDs) —
   supported by the request schema (custom voice IDs pass through
   `voiceConfig.voice`). Creating them is done in Google AI Studio or the
   Voices API (`POST /v1beta/voices`) and depends on account/tier; the studio
   accepts their IDs and never claims they are available everywhere. Custom
   voices require the global endpoint.

## Voice previews

- **Compare voices** speaks the SAME fixed line for every candidate (fair A/B).
- Preview lines cover normal / emotional / whisper / sad / excited delivery.
- Samples are cached (`voice_previews` + `.data/projects/0/previews/`) so the
  free quota is not spent twice.
- The UI states explicitly that previews are illustrative — full-story
  performance is not a guarantee.

## Legacy models (2.5/3.1)

They cannot carry per-turn metadata. The fallback (`legacyStyleMode`) is
configurable:

- `inline_hints` (default): `[style] text` hints + `Speaker:` prefixes —
  trade-off: the model MAY read hints aloud (v0.1 behaviour, preserved);
- `ignore`: per-turn style is dropped for consistency-first generation.

This trade-off is documented rather than hidden; for full per-turn control use
Gemini 3.8 models.
