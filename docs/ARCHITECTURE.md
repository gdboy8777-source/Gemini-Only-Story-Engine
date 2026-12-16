# Architecture — Gemini-Only Story Engine

**Central principle: GENERATE BY CHARACTER · SEGMENT BY DIALOGUE · ASSEMBLE BY ORIGINAL STORY ORDER.**

```
Script text
   │  parse (src/lib/parser.ts)  →  dialogue records D001… with sequence_index,
   │                                emotion/delivery metadata (never spoken)
   ▼
Project characters (project-scoped)  ←→  Voice Identity Profiles (locked/approved)
   │
   ▼
Character Master Reel plans (src/lib/reels.ts)
   │  per character: ALL their dialogue in original order,
   │  one locked voice config, one part per turn with speech_metadata.style,
   │  sections split ONLY at dialogue boundaries when size demands
   ▼
Generation (src/lib/gemini.ts + src/lib/generator.ts)
   │  request-hash idempotency → audio cache, error-aware retries,
   │  QC validation before success, job records + checkpoints
   ▼
Master reels (audio/master_reels/, audio/sections/) — preserved forever
   │
   ▼
Alignment & segmentation (src/lib/alignment.ts) — NO TTS calls
   │  silence/VAD boundary detection against the known turn list,
   │  confidence scoring, safety margins, manual correction
   ▼
Dialogue clips (audio/clips/<character>/Dxxx_vNNN.wav) — versioned
   │
   ▼
Timeline assembly (src/lib/timeline.ts)
   │  reassembly strictly by sequence_index, configurable pauses,
   │  micro-fades against clicks, non-destructive
   ▼
Final story (audio/final/final_story_vNNN.wav) + project export (tar + manifest)
```

## Repository layout

```
src/lib/            pure engine modules (fully unit-tested, provider-injectable)
  parser.ts         canonical script parsing (bn + en, emotion/delivery tags)
  emotions.ts       emotion & performance library + provider style composition
  reels.ts          Character Master Reel planning + sectioning
  gemini.ts         Gemini TTS client (v1beta, speech_metadata parts, retries)
  generator.ts      job orchestration (cache, statuses, QC gating, recovery)
  jobs.ts           status vocabulary, error classification, request hashing
  alignment.ts      reel → clip segmentation (silence-VAD + estimated fallback)
  timeline.ts       chronological assembly
  wav.ts            WAV/PCM utilities (robust RIFF parsing, VAD, fades)
  qc.ts             automated audio checks + review flags
  validation.ts     script integrity report
  pronunciation.ts  TTS-text overrides (original script untouched)
  storage.ts        project tree, atomic writes, path-traversal guards
  settings.ts       model registry + configurable defaults
  story-service.ts  persistence-backed orchestration used by the API routes
  tarball.ts        pure-JS tar for project export
src/db/             Drizzle schema + idempotent versioned migrations
  index.ts          lazy pg pool; migrations run before the first query
  migrate.ts        SQL migrations (schema_migrations table)
src/app/            Next.js App Router (server routes + client studio UI)
scripts/start-db.mjs  embedded PostgreSQL bootstrap for local dev
tests/              60+ automated tests (node --test, type-stripped TS)
docs/               this documentation set
windows/            v0.1 WPF desktop app (baseline — see below)
```

## Data model (PostgreSQL)

| Table | Purpose |
|---|---|
| `stories` | project container (title + original script text) |
| `dialogues` | canonical records: `dialogue_id` (D001…), `sequence_index`, speaker, `text`, `tts_text`, emotion/delivery/intensity/pace/pauses, review flags |
| `project_characters` | project-scoped characters + Voice Identity Profile (voiceId, modelId, language, description, defaults, `locked`, `approved`) |
| `reels` / `reel_sections` | one active reel per character; sections carry `request_hash`, status, attempts, usage |
| `clips` | dialogue clips with boundary metadata (`start_ms`, `end_ms`, trims, `alignment_status`, confidence) + review flags; **versioned** (`(story, dialogue, version)` unique) |
| `audio_versions` | every saved asset version (reel/clip/final/preview) with hash + active flag |
| `jobs` | full job record: type, status (13-state vocabulary), request hash, attempts, errors, file location |
| `audio_cache` | request-hash → file (idempotency; duplicate work is reused, never re-billed) |
| `api_usage` | recorded request facts incl. provider `usageMetadata` |
| `emotions` | editable emotion library (key, label, provider style string) |
| `pronunciations` | global/project pronunciation dictionary |
| `settings` | studio settings (model registry, budgets, alignment knobs) |
| `story_progress` | checkpoint stages (script / reels / segmentation / assembly) |
| `voice_previews` | cached preview samples |
| `characters`, `stories`, `segments` | legacy v0.1 tables — kept readable forever |

Migrations are idempotent (`CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT
EXISTS`) and tracked in `schema_migrations`; a v0.1 database upgrades in place.

## Storage layout

```
.data/                          (gitignored; STORY_STORAGE_DIR overrides)
  projects/<storyId>/
    audio/master_reels/         combined logical reels
    audio/sections/<character>/ section WAVs (source of truth for recovery)
    audio/clips/<character>/    Dxxx_vNNN.wav, …_vNNN_manual.wav, …_vNNN_targeted.wav
    audio/final/                final_story_vNNN.wav
    previews/                   cached voice samples (project 0)
  audio/                        legacy v0.1 flat storage (read-only compat)
  embedded-pg/                  dev PostgreSQL cluster (npm run dev)
```

Write safety: every file is written to a temp name and `rename()`d (atomic);
paths are traversal-guarded; content hashes are stored in the DB.

## Provider abstraction

`src/lib/gemini.ts` is the only module that knows the wire schema. The
generator takes an injectable `synthesize` function (tests inject fakes — the
app itself never produces placeholder audio). Model IDs come from a
configurable registry (`src/lib/settings.ts`); nothing is assumed to be
permanently available.

## Windows desktop app (`windows/`)

The WPF desktop app is the v0.1 baseline (chronological grouping pipeline,
SQLite). It cannot be built or executed in this Linux environment (WPF
requires Windows), so it was deliberately left at baseline rather than given
untested changes. The porting map for bringing the studio engine to the
desktop is 1:1: `parser.ts` ↔ `ScriptParser.cs`, `reels.ts` + `generator.ts`
↔ `SmartGrouper.cs` + `GenerationQueue.cs` (replaced by character-reel
planning), `gemini.ts` ↔ `GeminiTtsClient.cs` (new request schema),
`alignment.ts`/`timeline.ts` ↔ new, `wav.ts` ↔ `WavAudio.cs`. The web
companion is the reference implementation of the upgraded engine.
