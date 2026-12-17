# Initial Audit — Gemini-Only Story Engine

**Baseline commit:** `fb532c7af43d97cd4837c6c68932f4f94ff922af` (branch `arena/059e9a85-gemini-only-story-engine`)
**Audit date:** 2026-12-16
**Scope:** full repository — Windows desktop app (`windows/`), Next.js web companion (`src/`, `tests/`), CI, docs.

Every item below was verified by reading the actual source code (not just README files) and, for the
web companion, by running the test suite and tracing one script end-to-end
(`Script input → parseScript → groupLines → segments table → POST /api/segments/:id/generate → buildPrompt → synthesize → wrapPcm → mergeWavs → export`).

Legend: **[C]** confirmed bug (verified in code/tests), **[S]** suspected (needs live API / runtime to confirm).

---

## 1. Existing architecture

| Layer | Implementation |
|---|---|
| Desktop app | C# / .NET 8 WPF (`windows/src/GeminiStoryEngine.Desktop`), SQLite via `StoryDatabase.cs`, DPAPI-encrypted API key |
| Web companion | Next.js 16 (App Router) + React 19 + Tailwind 4, Drizzle ORM + PostgreSQL (`src/db`), all logic in `src/lib` |
| Script parsing | `src/lib/parser.ts` / `ScriptParser.cs` — regex `Name (direction): text`, 4-word name cap, `Narrator` fallback |
| Request building | `src/lib/grouping.ts` / `SmartGrouper.cs` — merges lines into ≤1500-char, ≤2-speaker groups |
| TTS | `src/lib/gemini.ts` / `GeminiTtsClient.cs` — REST `v1beta …:generateContent`, `responseModalities:["AUDIO"]`, `speechConfig`, 4 attempts with backoff on 429/5xx |
| Audio | `src/lib/wav.ts` / `WavAudio.cs` — hand-rolled 44-byte WAV header, PCM merge with fixed 0.6 s gap |
| Queue | Web: client-side sequential loop in `story-runner.tsx` (`src/app/stories/[id]/story-runner.tsx`); Desktop: `GenerationQueue.cs` |
| Persistence | Web: `characters`, `stories`, `segments` tables; Desktop: SQLite |
| Tests | `tests/engine.test.mjs` (node:test, 5 tests), `windows/tests` (xUnit) |
| CI | `.github/workflows/windows-build.yml` (build + xUnit), `release.yml` (installer + portable ZIP) |

## 2. Existing working features (verified)

- Parser correctly detects `Name: text`, `Name (direction): text`, comments, and narration fallback (tests pass).
- Long-prefix safety: `He turned around and said: hello` is treated as narration (≤4-word name cap).
- Grouping engine: budget splitting at sentence boundaries, ≤2 speakers per request (matches the
  `multiSpeakerVoiceConfig` constraint of the older Gemini TTS schema).
- Sequential queue with per-segment status, retry/backoff on 429/5xx, Stop-after-current, retry-failed, resume of unfinished segments (web UI).
- WAV header generation and gap-merge round-trip (test asserts RIFF layout).
- Character library CRUD with 30 Gemini prebuilt voices; narrator defaults to `Charon`.
- Story export as merged WAV; delete story cascades segments and removes audio files.
- API key never shipped to the client (server env only); `.gitignore` covers `.env`, audio, DB files.
- Storage writes audio under `.data/audio` with `path.basename` sanitisation (path traversal guarded for reads).

## 3. Critical problems (by area)

### 3.1 Generation architecture — voice consistency is lost by design **[C]**

This is the core defect the rewrite addresses.

- `groupLines` groups **chronologically adjacent** lines, so a character's turns are scattered across
  many independent requests (`D001–D003` in one request, `D004–D006` in the next, …). Each request is an
  independent sampling from the TTS model; the same voice name in request #7 is **not** acoustically
  identical to request #1 (model-side drift). Verified: `segments` rows are built per chronological
  group (`src/app/api/stories/route.ts`), never per character.
- Multi-speaker groups use `multiSpeakerVoiceConfig` with `Speaker: text` prefixes embedded in one text
  block. Gemini 3.8 TTS treats text as **verbatim transcript**, so prefixes and `[direction]` hints can
  be spoken aloud (confirmed by current Gemini docs: *"Inline text directions like 'Say cheerfully: …'
  or 'Speaker 1: Hello!' may be spoken aloud"*). The `fmt()` function in `grouping.ts` therefore risks
  leaking stage directions and speaker labels into the spoken audio **[C for 3.8 models]**.
- Directions are one global style string per group (`buildPrompt`), so per-line emotion is flattened —
  a whisper line and a shout line in the same group get one delivery **[C]**.
- `splitLongText` can split a single dialogue into multiple chunks fed as separate segments — cut-off
  words at chunk boundaries are possible and there is no re-alignment afterwards **[C]**.

### 3.2 Script processing

- No dialogue IDs, no `sequence_index`, no structured metadata — everything lives in a concatenated
  text blob per segment. Editing one line means regenerating the whole group **[C]**.
- Multiline dialogues are not supported: every physical line becomes a new record **[C]**.
- Case handling: `normalizeName` lowercases only for "narrator", but speaker matching in `resolveVoices`
  / `buildPrompt` uses `toLowerCase()` compare while `uniqueSpeakers` keeps first-seen casing — two
  spellings ("Rahim"/"rahim") create **two character rows** in the DB (`characters.name` is unique but
  case-**sensitive** in Postgres) **[C]**.
- `Chapter 1: Intro` is parsed as a speaker named "Chapter 1" (README admits it). No Needs-Review
  heuristic exists **[C]**.
- Emotion tags are free text in `direction` with no vocabulary, no defaults, no editing support **[C]**.

### 3.3 Voice management

- Character library is **global**, not project-scoped: every story pollutes one shared `characters`
  table; deleting a character used by a story silently breaks that story's voice assignment
  (no FK, no sync, no "unused character" detection) **[C]**.
- Voice is a bare string; no locking, no approval, no provider/model/language persistence, no preview
  caching, no comparison **[C]**.
- `pickVoice(index, name)` assigns voices by insertion order — stable per row but arbitrary; no
  user-facing confirmation step.
- No voice preview at all in the web UI (desktop has none either) **[C]**.

### 3.4 Audio processing

- `stripWavHeader` blindly cuts 44 bytes; `mergeWavs` assumes every input is 24 kHz mono 16-bit.
  Gemini 3.8 unary responses return WAV **with** header while older models return raw PCM — the code
  handles only the old raw-PCM shape and would corrupt 3.8 output if the response already has a header
  (currently masked because the default model is `gemini-2.5-flash-preview-tts`) **[C for 3.8 migration]**.
- No segmentation of generated audio back into dialogue clips at all — there is nothing to segment,
  because there are no per-dialogue assets **[C]** (feature gap).
- Fixed 0.6 s gap between merged segments regardless of context; no intentional-silence support,
  no click guard (PCM discontinuities at splice points can click) **[C]**.
- No QC: empty audio, clipping, sample-rate mismatches, and missing dialogue go undetected
  (`synthesize` returns `Buffer.from(data)` without validating it decodes to PCM) **[C]**.

### 3.5 Persistence & recovery

- Statuses are `pending | generating | done | failed` only; a process killed mid-request leaves
  `generating` rows forever (web maps them back to `pending` on reload — desktop does not) **[C for desktop]**.
- No idempotency: pressing "regenerate" on a done segment replaces `segment-{id}.wav`, destroying the
  previous audio **[C]** (violates the version-preservation requirement).
- No job IDs, request hashes, attempt logs, or cache; every refresh of the queue can re-send requests
  (the UI loop re-generates `!== done` rows on "Generate all") **[C]**.
- `deleteAudio` on story delete is fine, but `saveAudio` uses plain `writeFile` — an interrupted write
  can leave a truncated file that later merges silently **[C]**.
- No version history, no checkpoints, no project export/backup **[C]** (feature gap).

### 3.6 API client (`src/lib/gemini.ts`)

- Retries only 429/5xx; ignores `Retry-After`, 400/401/403/404 get one shot with a truncated raw body
  as the error message (can leak partial response content; key itself is not logged — OK).
- 4-attempt fixed loop with `1500·2^n` ms sleep, no jitter, no timeout on `fetch` (a hung connection
  stalls the segment forever) **[C]**.
- "HTTP 200 but no audio" throws immediately — acceptable, but it is not retried and not
  distinguished from invalid audio data **[C]** (partial).
- Model ID hardcoded default `gemini-2.5-flash-preview-tts` (now superseded by `gemini-3.8-flash-tts` /
  `gemini-3.8-flash-lite-tts`); no model registry **[C]** (stale).
- No usage accounting, no request hashing, no output validation **[C]** (feature gap).

### 3.7 UI/UX

- Single crowded page: script + grouping preview + queue + voices intermixed; no workflow steps **[C]**.
- No per-dialogue editing, no emotion editing, no manual review flags, no timeline, no QC view **[C]**.
- Progress is per-chronological-group only ("3/7 segments") — meaningless for per-character work **[C]**.
- Positive: empty states, tooltips-lite (labels), confirmation on story delete exist.

### 3.8 Security

- No key leakage found in tracked files or history (checked `git log -p` for `AIza` patterns and
  `GEMINI_API_KEY=` with a value — none). `.gitignore` and `.env.example` are correct.
- `/api/segments/:id/generate` executes on any numeric id with no project ownership concept — fine for
  a single-user local app, but there is no auth boundary; documented as a local-studio assumption.
- `readAudio` basenames input (traversal-safe); `saveAudio` callers pass fixed names (safe today, but
  the function itself does not sanitise — fragile) **[S: latent]**.

### 3.9 Windows desktop app

- Mirrors the web pipeline with the same architectural defects (chronological grouping, no dialogue
  IDs, destructive regeneration). Cannot be built or executed in this Linux environment (no .NET
  Windows targeting pack / WPF runtime here), so it is **left at baseline** and its tests remain as-is;
  all studio upgrades land in the web companion first. See `docs/ARCHITECTURE.md` for the porting map.

## 4. Severity summary

| # | Problem | Severity | Fix phase |
|---|---|---|---|
| 1 | Per-group generation destroys voice consistency | **Critical** | Character Master Reel engine |
| 2 | Stage directions / speaker labels can be spoken aloud | **Critical** | `speech_metadata`-based requests |
| 3 | No dialogue IDs / metadata / per-turn emotion | **Critical** | Canonical script data model |
| 4 | Destructive regeneration, no versions/cache | **Critical** | Versioning + idempotency |
| 5 | No segmentation/alignment of generated audio | **Critical** | Alignment engine |
| 6 | Global character library cross-contaminates projects | **High** | Project-scoped characters |
| 7 | WAV handling assumes raw-PCM-only responses | **High** | WAV parser + normalisation |
| 8 | Retry policy ignores Retry-After / timeouts / classes | **High** | Job + retry engine |
| 9 | No QC / validation / usage accounting | **High** | QC + usage modules |
| 10 | Interrupted writes, `generating` limbo | **Medium** | Atomic writes + checkpoint recovery |
| 11 | Case-sensitive character duplication | **Medium** | Canonical IDs |
| 12 | UI crowding, no workflow guidance | **Medium** | Studio UI (simple/advanced modes) |
| 13 | Stale default TTS model | **Medium** | Model registry |
| 14 | Clicks at merge boundaries, fixed gap | **Low** | Timeline assembly |
| 15 | `Chapter 1: Intro` parsed as speaker | **Low** | Needs-Review heuristics |

## 5. Fix dependencies

```
Canonical dialogue model (IDs, sequence, emotion)
   └── Project-scoped characters + voice profiles
          └── Character Master Reel engine (grouping by character, per-turn metadata)
                 └── Gemini 3.8 client (parts[].speechMetadata, WAV-aware)
                        └── Job queue (hash idempotency, cache, retries, checkpoints)
                               └── Alignment & segmentation (from master reels, no re-TTS)
                                      └── Timeline assembly (original story order)
                                             └── QC / regeneration / versions
                                                    └── Studio UI (simple + advanced modes)
```

## 6. Provider research (verified 2026-12-16)

Gemini 3.8 TTS (GA 2026-09-22, free tier) natively supports the target architecture
(see `docs/API_CONFIGURATION.md` for details):

- Per-turn parts: `contents[].parts[].text` = verbatim transcript, `parts[].speechMetadata` =
  `{ speaker?, style? }` — turn-level emotion/delivery **without leaking into spoken text**.
- Single-speaker requests with `speechConfig.voiceConfig.voice` (prebuilt name or `voice_…` ID) —
  exactly one voice config for a whole character reel.
- Unary responses return complete WAV (24 kHz mono 16-bit PCM); `responseFormat.audio.mimeType`
  can request raw `AUDIO_L16`. Word timestamps are **not** returned → a separate alignment stage is
  required (as this audit's alignment design assumes).
- Inline vocal events (`<laugh>`, `<sigh>`, `<short pause>` …) belong in the transcript; sustained
  style belongs in `speechMetadata.style`.
- `GET /v1beta/voices` exposes a 2,000+ Extended Voice Library; Voice design/remixing/replication via
  `POST /v1beta/voices` (optional advanced capability).

The old `multiSpeakerVoiceConfig` + `Speaker: text` path is kept as a **legacy scene mode** for old
projects, but per-character single-speaker reels are the primary generation mode.

## 7. Recommended repair (implemented in this upgrade)

1. **Canonical script model** — `dialogues` records (`D001…`, `sequence_index`, `speaker_id`, `text`,
   `emotion`, `delivery`, `intensity`, `pace`, `pitch_direction`, pauses, `tts_text` override,
   review flags). Parser keeps its public API but emits full records; multiline + Bengali punctuation
   supported.
2. **Project-scoped characters + persistent voice profiles** (provider, voice ID, model, language,
   description, defaults, `locked`, `approved`) with preview/compare/lock and sample caching.
3. **Character Master Reel engine** — one consolidated single-speaker request per character (per-part
   `speechMetadata.style`), sectioned at dialogue boundaries only when size demands; identical voice
   profile across sections; sections preserved.
4. **Alignment engine** — silence/VAD boundary detection against the known turn list (with confidence
   scoring and configurable safety margins), proportional fallback explicitly marked `estimated`,
   manual correction, rebuild-without-TTS.
5. **Chronological timeline** — reassembly by `sequence_index`, configurable pauses, micro-fades for
   click prevention, non-destructive, per-clip versions.
6. **Job/recovery engine** — job rows with the full status vocabulary, request-hash idempotency,
   audio cache, error-class retries with `Retry-After` + jitter, checkpoints, atomic file writes.
7. **QC + pronunciation + usage** — automated audio checks, review flags, editable pronunciation
   dictionary (original script text untouched), usage dashboard with honest labels.
8. **Studio UI** — dashboard + step-based workspace with Simple/Advanced modes.

Confirmed-vs-suspected: all problems in §3 marked **[C]** were located in code and, where noted,
reproduced through the test suite or a traced run; **[S]** items are latent risks. Live-API behaviour
(noise floor of VAD thresholds, actual free-tier rate limits) cannot be exercised in this environment
because no `GEMINI_API_KEY` is configured; those knobs are exposed as settings with conservative
defaults and are documented in `docs/TESTING.md`.
