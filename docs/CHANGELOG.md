# Changelog

All notable changes to the Gemini-Only Story Engine. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are
calendrical where meaningful.

## [0.2.0] — 2026-12-16 — Professional Studio Upgrade

### Added — engine (`src/lib`, 15 modules)
- Canonical script data model: dialogue IDs (D001…), sequence_index,
  emotion/delivery/intensity/pace/pause metadata separate from spoken text;
  Bengali/English parsing with `needs_review` edge cases (never silent).
- Persistent Voice Identity Profiles: voiceId + modelId + language +
  description + defaults + locked/approved; approved voices never change
  automatically.
- Character Master Reel system: one consolidated request per character with
  per-turn performance metadata; long-reel section fallback splitting ONLY at
  dialogue boundaries; deterministic request hashes + audio caching.
- Gemini 3.8 TTS client: `v1beta` structured parts with
  `speechMetadata.style`, verbatim transcripts, inline tag support,
  `responseFormat` WAV/L16, full error classification; legacy 2.5 models
  supported with documented trade-offs.
- Silence-VAD alignment & dialogue segmentation (no character-count timing):
  verified/suggested/estimated statuses, safety margins, manual correction,
  versioned clips, word-level-timing seam for future forced alignment.
- Chronological timeline assembly (sequence_index only), configurable pauses,
  micro-fades, muted clips keeping slots, non-destructive export.
- Job system: 13-state vocabulary, error-aware retry (Retry-After + backoff),
  checkpoint recovery, idempotent request hashing, "200-without-audio =
  failure".
- Selective/versioned regeneration (targeted per-dialogue vs whole-reel with
  an explicit trade-off notice); version history never destroyed.
- Editable emotion library (30 entries, Bengali aliases), pronunciation
  dictionary, QC checks + review flag vocabulary, validation reports.
- Project export: tar + `manifest.json` (no secrets); atomic file writes and
  traversal-guarded storage.

### Added — persistence
- PostgreSQL (Drizzle) schema: 18 tables incl. jobs, audio_cache,
  audio_versions, story_progress, voice_previews, emotions, settings.
- Idempotent, tracked migrations that upgrade v0.1 databases in place.
- Embedded PostgreSQL dev bootstrap (`npm run dev`) — zero-config local setup.
- SQLite fallback kept for legacy reads.

### Added — API (Next.js server routes)
- Dialogues CRUD, reel build/section generate (with stale reset), segment,
  assemble, final audio (with legacy v0.1 merge fallback), clip regenerate,
  characters PATCH (locked-voice 409 + force), voice preview/catalog/extended
  library, settings, usage, pronunciations, emotions, validation/QC,
  project export.

### Added — UI
- Studio workspace at `/projects/[id]` with Simple Mode (guided 8-step
  workflow) and Advanced Mode (8 tabs): Script Editor, Character & Voice
  Studio, Generation Center, Master Reel Library, Alignment & Clips, Timeline,
  QC, Settings.
- New dashboard: quick create (Bengali sample), API-key status, project list.
- Legacy v0.1 projects open in their original runner (fully preserved).

### Fixed
- pg pool `connect` wrapper deadlock (pg's internal callback-style connect
  used by `pool.query`).
- Parser Bengali mark classes (`\p{M}`), multi-speaker direction parsing.

### Testing
- 60 automated tests (A–I categories) incl. ground-truth alignment
  benchmarks, dependency-invalidation and recovery contracts; live smoke test
  of the whole studio flow (documented in `docs/TESTING.md`).

## [0.1.0] — 2026-12-03 — Initial release
- WPF Windows desktop app (`windows/`): script grouping, Gemini/Cloud TTS
  clients, SQLite queue, WAV editor.
- Web companion (`src/`): chronological grouping pipeline (legacy scene
  mode), script editor, audio studio, voice picker.
- One-shot PostgreSQL setup script.
