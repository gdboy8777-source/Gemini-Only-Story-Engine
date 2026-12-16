# Changelog

All notable changes are documented here. This project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
