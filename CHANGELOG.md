# Changelog

All notable changes are documented here. This project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.4.0] - Scrolling fix, several API keys and more voices

### Fixed
- **Characters list could not be scrolled** when a story had many characters (the list was clipped instead of scrolling). The right-hand side now uses a proper layout: the characters and the audio parts each scroll, and a drag handle between them (and between the script and the voices) lets you decide how much room each gets.
- Voice drop-down lists with 30+ voices were hard to use; replaced by a searchable voice browser.

### Added
- **Multiple API keys**: add as many Gemini keys as you like under *🔑 API keys*. A key that is rejected, out of daily quota or rate limited is skipped automatically and the next key takes over. Keys can be paused without deleting them. Old single keys are migrated.
- **More voice services**: OpenAI (13 voices) and ElevenLabs (every voice of your account, loaded and cached when the key is added). Characters can mix services; mixed parts are generated line by line.
- **Voice browser**: search by name or trait, filter by service and gender, preview any voice with *▶ Hear* before choosing it.
- **🎲 Auto-assign** gives every character a different voice.
- Settings: choose the OpenAI and ElevenLabs model.
- Unit tests for key rotation, request building, voice parsing and routing.

### Changed
- Keys are now stored together, encrypted with Windows DPAPI (`accounts.bin`).

## [0.3.0] - Reliability, current Gemini models and a friendlier UI

### Fixed
- **Default model**: `gemini-2.5-flash-preview-tts` is being shut down by Google. The default is now `gemini-3.8-flash-tts`, with the new structured request format (`speech_metadata` speaker/style per turn). Older models are still selectable, and the app falls back to another model if one is reported as not found.
- **WAV responses**: Gemini 3.8 returns complete WAV files, not raw PCM. These are now detected and unwrapped (previously the header would have been played as a click/noise).
- **Bengali / Indic scripts**: speaker names with vowel signs (combining marks) were not recognised; the Bengali danda `।` is now a sentence boundary.
- Speaker names that differ only by case (`mara` / `Mara`) no longer break multi-speaker requests.
- **Lost work**: audio was only saved after the whole queue finished. Each part is now saved immediately; interrupted runs recover cleanly.
- Every click on *Parse* created a duplicate story; stories are now one saved document that is updated in place and can be reopened.
- Audio playback was cut off (player disposed immediately).
- Network errors, timeouts and "no audio returned" responses are retried; Gemini's `retryDelay` / `Retry-After` is honoured; a rejected key or used-up daily quota stops the queue instead of failing every part.

### Added
- Redesigned desktop UI: step hint bar, story list, character cards with voice traits and ▶ preview, status icons, whole-story playback, drag & drop / open / save of scripts, English and Bengali samples, built-in help (English + বাংলা), settings window, API-key test.
- Only edited passages are regenerated; changing a character's voice invalidates only that character's parts.
- Built-in MP3 export (LAME, no FFmpeg needed), volume normalisation, configurable pause between parts, FLAC/OGG through FFmpeg when present.
- App icon, single-instance guard, crash log (`%LocalAppData%\GeminiStoryEngine\logs`), SHA-256 checksums for releases, `Run-From-Source.bat`.
- Web companion: new UI, settings page (key, model, pauses), voice preview, story editing with audio reuse, Bengali samples, help page, `docker-compose.yml` for PostgreSQL.
- 36 xUnit tests (was 15) and 10 web engine tests.

## [0.1.0] - Initial development release

### Added
- Windows WPF desktop app (`windows/`): script editor, character & voice library, generation queue, WAV/MP3 export.
- Core library: script parser, Smart Grouping engine (character budget + 2-speaker limit), Gemini TTS REST client
  with retry/backoff, sequential generation queue, WAV merging, optional FFmpeg post-processing, SQLite storage.
- Gemini API key stored encrypted per Windows user (DPAPI); never bundled in the installer.
- xUnit test suite for parser, grouping, prompt building, Gemini client (fake HTTP), queue, WAV and SQLite.
- Inno Setup installer, portable ZIP, GitHub Actions workflows for build/test/package and tagged releases.
- Next.js + PostgreSQL web companion with the same parser/grouping/queue pipeline.

### Known limitations
- The Windows build has been verified only through GitHub Actions; see the README status table.
- FFmpeg is not bundled; MP3 export needs FFmpeg on PATH.
- The installer is not code-signed, so Windows SmartScreen may warn.
