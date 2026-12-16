# API Configuration

## API key (Gemini API — the supported workflow)

1. Create a free key at <https://aistudio.google.com/apikey>.
2. Put it in `.env` (never in code):
   ```
   GEMINI_API_KEY=your_key_here
   ```
   `.env`, `.env.local`, `.data/` are all gitignored. The key is read only on
   the server (`process.env` in API routes); no client component ever receives
   it, it is never logged, and settings responses only report
   `api.keyConfigured` + `keySource`.
3. If a key is ever found in tracked files: remove it and **rotate it** in
   Google AI Studio immediately.

Without a key the studio still runs: parsing, character/voice planning, reel
planning, segmentation, assembly planning, validation and QC all work. Only
generation and voice previews return a clear 503 with setup instructions.

## Model registry

Models are configured, not hardcoded assumptions (`src/lib/settings.ts` +
**Settings → API & model configuration**):

| Model | Role | Per-turn metadata |
|---|---|---|
| `gemini-3.8-flash-tts` | primary (default) | ✅ |
| `gemini-3.8-flash-lite-tts` | high-volume | ✅ |
| `gemini-2.5-flash-preview-tts` | legacy fallback | ❌ (`legacyStyleMode`) |
| `gemini-2.5-pro-preview-tts` | legacy fallback | ❌ (`legacyStyleMode`) |

If a configured model disappears from the provider, generation fails with a
clear `model` error asking for a replacement — never a silent swap. Free-tier
limits and billing are not assumptions in the code; the usage dashboard shows
**recorded facts** and explicitly states that remaining free quota is not
exposed by the provider API.

## Endpoints used

| Purpose | Endpoint |
|---|---|
| Generation | `POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` (`x-goog-api-key`) |
| Extended voice library | `GET /v1beta/voices` (search, language_code, gender, …; page_size ≤ 1000) |
| Voice design/remix | `POST /v1beta/voices` (type `prompted`/`replicated`) — account/tier dependent |

Vertex AI / Cloud TTS are NOT switched to blindly; only `generativelanguage`
(Gemini API) is used.

## Output formats

| Format | Bytes | Use |
|---|---|---|
| `AUDIO_WAV` (default) | WAV container | wide compatibility |
| `AUDIO_L16` | raw PCM | smaller; wrapped to WAV on save |

`sampleRate` is configurable (default 24000 mono 16-bit; the pipeline
downmixes/resamples for mixed sources). WAV over MP3: MP3 is lossy and
attaches audio to every request.

## Generation settings (studio, configurable)

`temperature` is supported by Gemini 3.8 TTS (`generationConfig`) and is
exposed as a stability parameter; `responseFormat` is set explicitly
(Gemini 3.8 uses `responseFormat`, not `speechConfig.speakingRate` etc.).
Application-level pace/pitch controls translate into style strings
(`VOICE_GENERATION.md`), and unsupported parameters are never claimed.

## Rate limits & retries

Configurable: requests-per-minute, concurrent requests (default 2), retry
attempts (3), backoff base (2000 ms), max backoff (60 s), `Retry-After`
honoured. The smart queue processes sections sequentially with cache reuse
and error-aware retry (`REGENERATION_AND_RECOVERY.md`).

## Security checklist

- [x] API key server-side only; client receives `keyConfigured: false/true`
- [x] `.env*` / `.data/` / logs gitignored; no key in source or history
- [x] export manifest contains no secrets
- [x] storage paths traversal-guarded; file writes atomic
- [x] pronunciations and settings inputs validated server-side
