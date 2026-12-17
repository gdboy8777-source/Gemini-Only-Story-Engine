# Gemini-Only Story Engine — AI Story Voice Production Studio

Turn a bilingual (Bengali/English) story script into a complete multi-voice
audio story with Gemini TTS — generated **by character**, segmented **by
dialogue**, assembled **by original story order**.

```
Narrator — calm
Rahim (curious, whispering): করিম, তুমি এখানে কী করছ?
Karim: আমি তোমার জন্য অপেক্ষা করছিলাম।
Rahim (angry): তুমি আমাকে আগে বলোনি কেন?
```

becomes three **Character Master Voice Reels** (narrator, rahim, karim) with
one consistent voice per character, split into per-dialogue clips by real
audio alignment, and reassembled into the final story in the exact original
order. See [`docs/MASTER_REEL_SYSTEM.md`](docs/MASTER_REEL_SYSTEM.md).

---

## Quick start

```bash
npm install
npm run dev          # boots an embedded PostgreSQL + Next.js (zero config)
```

Open <http://localhost:3000>, create a project (a Bengali sample script is
provided), and follow Simple Mode. The studio runs fully without an API key —
parsing, character/voice planning, reel planning, segmentation and validation
all work. **Audio generation and voice previews need a Gemini API key**:

1. get a free key at <https://aistudio.google.com/apikey>;
2. put it in `.env` as `GEMINI_API_KEY=...`;
3. restart the server.

Without a key, generation endpoints return a clear error with setup
instructions — the app never fabricates success. *Note: free Gemini TTS is
free through 2026-12-31; billing afterwards is pay-as-you-go.*

### Native Windows desktop app

A standalone desktop build of the full studio (native window, auto-managed
backend + embedded PostgreSQL, DPAPI-protected API key, Start Menu/Desktop
shortcuts, uninstaller) is published on the
[Releases](https://github.com/gdboy8777-source/Gemini-Only-Story-Engine/releases)
page: `GeminiStoryStudio-Setup-<version>-win-x64.exe`. It is built and
**verified end-to-end by CI on a clean Windows x64 VM** (install → run →
uninstall → data preserved) before publishing. See
[`docs/CHANGELOG.md`](docs/CHANGELOG.md).

### Production

```bash
npm run build
npm run start        # or point DATABASE_URL at a real PostgreSQL first
```

### Tests

```bash
npm test             # 60 automated tests (parsing→reels→alignment→recovery)
npm run typecheck
npm run lint
```

## Why this architecture

Independent TTS requests drift: the same voice name sounds different between
requests, so a story generated dialogue-by-dialogue falls apart acoustically.
The engine therefore consolidates each character's dialogue into one
single-voice request with per-turn performance metadata (emotion, delivery,
pace as `speechMetadata.style` — Gemini 3.8; verbatim transcripts, so the
model never reads stage directions aloud), splits long reels only at dialogue
boundaries, then extracts clips by **real audio alignment** (silence/VAD with
verified/suggested/estimated confidence — never character-count timing) and
assembles strictly by `sequence_index`. Full architecture:
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Feature highlights

- **Script model** — stable dialogue IDs, emotion/delivery as structured
  metadata, Bengali parsing with explicit `Needs Review` flags (never silent
  rewrites), script editor with undo/redo, split/merge, merge-on-reparse.
- **Voice identity** — persistent profiles (voice, model, language,
  description, defaults), cached A/B previews on identical lines, approval +
  locking (approved voices never change automatically), 30 prebuilt voices +
  the live extended voice library.
- **Generation** — sequential smart queue with 13 job states, error-aware
  retries (`Retry-After` respected), request-hash caching (no duplicate
  spend), checkpoint recovery after crashes, per-section error surfaces.
- **Regeneration** — targeted per-dialogue (cheap, may mismatch neighbours) or
  whole-reel (max consistency, more quota) with the trade-off stated up front;
  every version preserved, nothing overwritten.
- **Audio** — 24 kHz mono WAV/L16, manual boundary editing with versioned
  trims, QC checks (cuts, silence, clipping, low confidence), review flag
  vocabulary, chronological final assembly with configurable pauses.
- **Bengali** — first-class parsing, pronunciation dictionary (original text
  untouched, `tts_text` overrides), Bengali emotion tag aliases.
- **Persistence** — PostgreSQL with tracked idempotent migrations (v0.1
  databases upgrade in place), atomic file writes, tar project export with a
  secret-free manifest.
- **UI** — guided Simple Mode and a full Advanced workspace (Script Editor ·
  Characters & Voices · Generation · Master Reels · Alignment & Clips ·
  Timeline · QC · Settings) with real progress states and a usage dashboard of
  recorded facts.

## Documentation

| Doc | Contents |
|---|---|
| [docs/INITIAL_AUDIT.md](docs/INITIAL_AUDIT.md) | what was wrong in the original repo |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | pipeline, data model, storage |
| [docs/VOICE_GENERATION.md](docs/VOICE_GENERATION.md) | Gemini TTS schema, emotions, voice profiles |
| [docs/MASTER_REEL_SYSTEM.md](docs/MASTER_REEL_SYSTEM.md) | character-wise generation |
| [docs/AUDIO_SEGMENTATION.md](docs/AUDIO_SEGMENTATION.md) | alignment & clipping rules |
| [docs/REGENERATION_AND_RECOVERY.md](docs/REGENERATION_AND_RECOVERY.md) | versions, retries, crash recovery |
| [docs/API_CONFIGURATION.md](docs/API_CONFIGURATION.md) | keys, models, limits, security |
| [docs/UI_UX_GUIDE.md](docs/UI_UX_GUIDE.md) | studio UX conventions |
| [docs/TESTING.md](docs/TESTING.md) | test categories A–I |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | release history |

## Configuration

See [`.env.example`](.env.example). Everything is configurable in
**Settings**: model registry (Gemini 3.8 primary, legacy fallbacks with
documented trade-offs — never silently switched), audio format, section size
budgets, alignment thresholds and safety margins, retry policy, pause
presets, cache policy. Model limits come from the current registry, never
hardcoded assumptions.

## Security

The Gemini API key lives only in server environment files (gitignored). It is
never exposed to the client, logs, exports, or Git history. If a key is found
in a tracked file: remove it and **rotate it immediately**.

## Windows desktop app (`windows/`)

The WPF desktop app is the v0.1 baseline and remains buildable on Windows with
Visual Studio + .NET 8 (`GeminiOnlyStoryEngine.sln`). It is not built in CI
(WPF requires Windows); the porting map for the upgraded engine is in
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).
