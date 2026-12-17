# Changelog

All notable changes to the Gemini-Only Story Engine. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are
calendrical where meaningful.

## [0.2.4] — 2026-12-17 — Every character works + live voice library + shared-memory startup fix

### Fixed
- **Big multi-character scripts produced audio for only a few characters.**
  Characters without a manually assigned voice were silently skipped when
  reel plans were built. Now every speaking character gets a distinct
  auto-assigned voice at parse time (gender-alternating), reel building never
  drops a speaking character, and the result report lists exactly which
  voices were auto-assigned and what (if anything) was skipped.
- **Startup error "pre-existing shared memory block is still in use."** A
  force-closed or crashed session could leave postgres.exe worker processes
  alive that lock the data directory's shared memory. The app now kills
  leftover database processes belonging to its own install (matched by data
  directory / bundled runtime — a system-wide PostgreSQL is never touched),
  retries the start once automatically, and does the same cleanup on exit.

### Added
- **Gender labels** for all 30 prebuilt Gemini 3.8 TTS voices (Female/Male)
  shown in every voice picker.
- **Extended Voice Library improvements**: live `GET /v1beta/voices` fetch
  (the same current catalog Google AI Studio shows — 2,000+ curated voices
  with language, accent, gender, pitch), a gender filter (female/male/neutral)
  and one-click assignment of any library voice to any character via a
  dropdown (no more typing character names).
- CI smoke now runs a 5-speaker Bengali script as a regression test and
  asserts every speaker becomes a character with a voice and gets its own
  reel (checks `multi-character-voices`, `all-character-reels`).

## [0.2.3] — 2026-12-17 — Automatic database repair + startup splash

### Fixed
- **Startup loop on real machines** ("PostgreSQL could not start … could not
  open file …/global/pg_control"): an interrupted first-time database
  initialisation left a non-empty `pgdata` that is not a database; the app
  now detects it (missing `global/pg_control`), moves it aside as
  `pgdata.broken-<timestamp>` (never deleted) and starts a fresh cluster.
- A startup splash ("Starting the studio and its database… First run can take
  up to a minute") prevents users from force-closing the app during the slow
  first-run initialisation — the main cause of that debris.
- CI smoke now seeds the exact debris as a regression test and asserts the
  automatic repair (backup kept, fresh cluster created).

## [0.2.2] — 2026-12-16 — Startup reliability on real Windows machines

### Fixed
- Startup failure reports now include the actual PostgreSQL output, exit
  code and the `startup-log.txt` path (previously the error dialog said only
  "see its output above" with nothing shown).
- The app de-elevates BEFORE touching the database (PostgreSQL refuses
  administrative tokens): relaunch via a least-privilege scheduled task
  (robust with spaces in user names such as `C:\Users\istiak ali\…`),
  runas SAFER fallback; single-instance lock prevents two copies fighting
  over the database.
- Stale `postmaster.pid` from interrupted sessions is detected (tasklist
  liveness check) and cleared before starting PostgreSQL.
- Log renamed to `startup-log.txt` (written next to the exe for support).

## [0.2.1] — 2026-12-16 — Native Windows Desktop Application

### Added
- **GeminiStoryStudio native Windows app** (`desktop/`): the complete upgraded
  Professional Studio as a standalone desktop application — native window (no
  browser/localhost/batch files), auto-managed backend + embedded PostgreSQL
  (UTF-8 cluster), private bundled Node.js runtime.
- Gemini API key stored with **Windows DPAPI** (Electron safeStorage /
  CryptProtectData) — survives upgrades and reinstalls; in-app key management
  (Settings → Windows desktop app card via context-isolated bridge).
- Inno Setup installer `GeminiStoryStudio-Setup-0.2.1-win-x64.exe` (Desktop +
  Start Menu shortcuts, uninstaller) + portable ZIP + SHA256 checksums.
- Per-user data in `%LOCALAPPDATA%\GeminiStoryStudio` (projects, audio, key)
  preserved across upgrades AND uninstall.
- `desktop/scripts/assemble.ps1` (build) and `smoke.ps1` (verification): the
  built installer is tested end-to-end on a clean Windows x64 VM — silent
  install → run with stripped PATH (no system Node/PG) → DPAPI + embedded DB +
  engine (Bengali project creation) + window checks → silent uninstall → data
  preservation. `studio-desktop` workflow publishes only verified artifacts.
- App self-de-elevates (RELAPUNCH) when launched from an elevated shell —
  PostgreSQL refuses administrative tokens.

### Fixed
- Embedded PostgreSQL clusters are created with `--encoding=UTF8` on all
  platforms (default locale encoding broke Bengali script data).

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
