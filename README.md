# 🎙️ Gemini-Only Story Engine

Turn a plain-text script into a fully voiced, multi-character audio story using **Google Gemini text-to-speech only**.

| | |
|---|---|
| **Current version** | `0.1.0` (initial development release) |
| **Platform** | Windows 10 / 11 (x64) desktop app, plus a Next.js web companion |
| **Latest release** | [Releases page](../../releases) · [Latest](../../releases/latest) |

## ⬇️ Download (Windows)

1. Open the **[Releases page](../../releases)** and pick the newest version.
2. Download `GeminiOnlyStoryEngine-Setup-<version>.exe` (installer) **or** `GeminiOnlyStoryEngine-Portable-<version>-win-x64.zip` (no install, unzip and run `GeminiStoryEngine.exe`).
3. Double-click the installer and follow the wizard. No Visual Studio, .NET install, or source editing is required (the app is self-contained).
4. Launch **Gemini-Only Story Engine** from the Windows Start Menu.

> The repository is private by default; you must be signed in to GitHub with access to see Releases.
> `v0.x` releases are flagged *pre-release* on GitHub, so "Latest" only points to a release once `v1.0.0` is published — use the Releases page until then.
> The installer is not code-signed, so Windows SmartScreen may show "Unknown publisher" (choose *More info → Run anyway*).

## Features

- **Script parser** – `Name: dialogue`, `Name (whispering): dialogue`, un-attributed lines → *Narrator*, `#` / `//` comments.
- **Smart Grouping** – merges consecutive lines into as few Gemini requests as possible, respecting a character budget and Gemini's 2-speaker limit per multi-speaker request; long passages are split at sentence boundaries.
- **Sequential generation queue** – one request at a time, in order, with retry/backoff on rate limits, per-segment status, resume of unfinished segments, and Stop.
- **Character & voice library** – assign any of the 30 Gemini prebuilt voices and an optional delivery style to each character; stored in SQLite (desktop) / PostgreSQL (web).
- **Export** – merged WAV; MP3 (with loudness normalisation) when FFmpeg is installed.
- **Privacy** – your API key is stored encrypted for your Windows account (DPAPI) and is never part of the installer, source, or logs.

### Script format

```text
The lighthouse stood alone against the storm.
Mara (nervously): Did you hear that? Something is out there.
Tobias: It's only the wind, Mara.
Mara: The wind doesn't knock.
```

Speaker names are at most 4 words. A line like `He said: hello` is therefore read as narration… but `Chapter 1: Intro` would be treated as a speaker called "Chapter 1".

## Gemini API setup

1. Create a free key at <https://aistudio.google.com/apikey>.
2. In the desktop app click **Gemini API key…** and paste it (or set the `GEMINI_API_KEY` environment variable).
3. Parse your script, press **Generate audio**, then **Export…**.

The default model is `gemini-2.5-flash-preview-tts`. Free-tier keys have low per-minute limits; the queue retries automatically with backoff.

## Repository layout

```
windows/                     C# / .NET 8 solution (GeminiStoryEngine.sln)
  src/GeminiStoryEngine.Core     parser, grouping, Gemini client, queue, WAV, FFmpeg, SQLite
  src/GeminiStoryEngine.Desktop  WPF application
  tests/GeminiStoryEngine.Tests  xUnit unit/integration tests
  installer/                     Inno Setup script
  scripts/build-installer.ps1    publish + installer + portable ZIP
src/  tests/                 Next.js + PostgreSQL web companion (same pipeline in TypeScript)
.github/workflows/           windows-build.yml (CI) and release.yml (tagged releases)
```

## Building from source

**Desktop (Windows, .NET 8 SDK):**

```powershell
dotnet test windows/GeminiStoryEngine.sln -c Release
./windows/scripts/build-installer.ps1 -Version 0.1.0   # needs Inno Setup 6
```

**Web companion (Node 22, PostgreSQL):**

```bash
cp .env.example .env       # set DATABASE_URL and GEMINI_API_KEY
npm install && npx drizzle-kit push
node --test tests/engine.test.mjs
npm run dev
```

## Releasing

```bash
git tag v0.1.0 && git push origin v0.1.0
```

`release.yml` builds, runs the tests, produces the installer and portable ZIP and only then creates the GitHub Release. Versions below 1.0.0 are published as pre-releases.

## Status

| Area | Status |
|---|---|
| Core library, tests, desktop app | Implemented. CI (Windows Build workflow) compiles the solution and passes the xUnit suite |
| Installer + portable ZIP | Built by CI; **not yet manually installed/launched on a clean Windows machine** |
| FFmpeg bundling | Not included (optional, PATH lookup) |
| Code signing | Not included |
| Audio quality tuning against live Gemini API | Not yet verified with a real key |

## Known limitations

- Gemini multi-speaker TTS accepts max 2 speakers per request; scenes with 3+ speakers are split across requests.
- Per-line directions are sent as `[direction]` hints; how strongly they are honoured depends on the model.
- Segment boundaries add a fixed 0.6 s pause when merging.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Gemini API 400/403" | Check the API key and that the Generative Language API is enabled for it. |
| "Gemini API 429" | Rate limit: wait; the queue retries automatically. Use *Generate audio* again to resume failed segments. |
| MP3 export says FFmpeg is missing | Install FFmpeg and make sure `ffmpeg` works in a terminal, or export WAV. |
| SmartScreen warning | The installer is unsigned; choose *More info → Run anyway*. |
| Reset all data | Delete `%LocalAppData%\GeminiStoryEngine`. |

## Security

Never commit API keys or tokens. `.gitignore` excludes `.env`, databases and audio files. Rotate any token that was ever pasted into a chat or log.

See [CHANGELOG.md](CHANGELOG.md).
