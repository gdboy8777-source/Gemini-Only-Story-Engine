<p align="center"><img src="docs/icon.png" width="110" alt="Gemini-Only Story Engine"></p>

# 🎙️ Gemini-Only Story Engine

Turn a plain-text script into a fully voiced, multi-character audio story using **Google Gemini text-to-speech only**.
Write `Name: dialogue`, give every character a voice, press one button, export an MP3 or WAV.

| | |
|---|---|
| **Current version** | `0.4.0` |
| **Windows desktop app** | Windows 10 / 11 (x64) – installer or portable ZIP, nothing else to install |
| **Web companion** | Next.js + PostgreSQL (optional, for running in a browser) |
| **Download** | [Releases page](../../releases) |

---

## ⬇️ Install on your laptop (Windows)

1. Open the **[Releases page](../../releases)** and take the newest version.
2. Download **`GeminiOnlyStoryEngine-Setup-<version>.exe`** and double-click it.
   *(No admin rights, no Visual Studio, no .NET install needed – everything is included.)*
   Prefer no installation? Download **`GeminiOnlyStoryEngine-Portable-<version>-win-x64.zip`**, unzip it anywhere and run `GeminiStoryEngine.exe`.
3. Start **Gemini-Only Story Engine** from the Start menu.
4. Press **🔑 API keys**, paste your free key from <https://aistudio.google.com/apikey> and press *Test & add key*. You can add several keys (and OpenAI / ElevenLabs keys for more voices).
5. Press **✨ Sample**, then **▶ Generate audio**, then **💾 Export audio…** – that's the whole workflow.

> **Good to know**
> - The repository is private by default, so sign in to GitHub to see the Releases.
> - `v0.x` releases are flagged *pre-release* on GitHub; just use the newest entry on the Releases page.
> - The installer is not code-signed, so Windows SmartScreen may say "Unknown publisher": choose **More info → Run anyway**.
> - `SHA256SUMS.txt` next to the downloads lets you verify the files.

### 🇧🇩 বাংলায় ইনস্টল গাইড
1. **Releases** পাতা থেকে নতুন ভার্সনের `GeminiOnlyStoryEngine-Setup-….exe` ডাউনলোড করে ডাবল-ক্লিক করুন (অন্য কিছু ইনস্টল করতে হবে না)।
2. Start menu থেকে **Gemini-Only Story Engine** খুলুন।
3. **🔑 API keys** চাপুন → <https://aistudio.google.com/apikey> থেকে বিনামূল্যের key নিয়ে বসান (একাধিক key যোগ করা যায়; OpenAI/ElevenLabs key দিলে আরও ভয়েস পাবেন)।
4. **✨ Sample → বাংলা নমুনা** চাপুন, তারপর **▶ Generate audio**, শেষে **💾 Export audio…**।
5. Windows SmartScreen সতর্ক করলে **More info → Run anyway** চাপুন (ইনস্টলারে ডিজিটাল সাইন নেই)।

---

## ✨ Features

- **Easy 4-step UI** with a "next step" hint bar, tooltips, built-in English + বাংলা help (❓ Help).
- **Script parser** – `Name: dialogue`, `Name (whispering): dialogue`, plain lines → *Narrator*, `#` / `//` notes.
  Works with **any language** (including Bengali names), full-width colons, Markdown `**Name**:`, and treats `Chapter 1: …` as narration.
- **Smart Grouping** – merges consecutive lines into as few Gemini requests as possible (character budget + Gemini's 2-speaker limit); splits long text at sentence ends, including the Bengali `।`.
- **Current Gemini models** – defaults to **Gemini 3.8 Flash TTS** with structured turns (speaker + style per line); older 2.5 / 3.1 models still work; automatic model fallback if a model is retired.
- **Robust queue** – one request at a time, retries with the server's own `retryDelay` on rate limits, network/timeout retries, clear error messages, stops early on a rejected key / used-up daily quota.
- **Never lose work** – every finished part is written to disk immediately; stories are saved automatically and listed under *My stories*; edit one line and **only that part is regenerated**.
- **Voice library** – 30 Gemini voices with their traits (Bright, Warm, Gravelly…), per-character delivery style, **▶ voice preview**.
- **Playback** – play a part, redo selected parts, play the whole story before exporting.
- **Export** – **MP3 built in** (no FFmpeg needed), WAV, optional FLAC/OGG with FFmpeg; adjustable pause between parts; volume normalisation.
- **Privacy** – the API key is stored encrypted for your Windows account (DPAPI), never in the installer, source or logs.

### Script format

```text
# Lines starting with # are notes and are not spoken.
The lighthouse stood alone against the storm.
Mara (nervously): Did you hear that? Something is out there.
Tobias: It's only the wind, Mara.
Mara (whispering): The wind doesn't knock.
```

Speaker names are at most 4 words. With the default model you can also write sounds in the text: `<laugh>`, `<sigh>`, `<breath>`, `<short pause>`, `<long pause>`.

---

## 🌐 Web companion (optional)

The same pipeline as a browser app (Next.js + PostgreSQL), with story editing, voice library, settings page (paste your key in the browser) and WAV download.

```bash
docker compose up -d            # PostgreSQL (or use your own; see DATABASE_URL)
cp .env.example .env            # optional: add GEMINI_API_KEY (or paste it on the Settings page)
npm install
npx drizzle-kit push            # create the tables
npm run build && npm start      # http://localhost:3000   (or: npm run dev)
```

It is designed for **local use** (no login). Do not expose it to the internet.

## 🛠 Building from source

**Desktop** (Windows, .NET 8 SDK):

```powershell
dotnet test windows/GeminiStoryEngine.sln -c Release
./windows/scripts/run-from-source.ps1                 # run the app (or double-click Run-From-Source.bat)
./windows/scripts/build-installer.ps1 -Version 0.4.0  # installer + portable ZIP (needs Inno Setup 6)
```

**Web:** `npm test` (engine unit tests), `npx tsc --noEmit`, `npm run build`.

## 🚀 Releasing

```bash
git tag v0.4.0 && git push origin v0.4.0
```

`release.yml` builds, runs all tests, produces the installer, portable ZIP and `SHA256SUMS.txt`, and only then creates the GitHub Release.

## Repository layout

```
windows/                         C# / .NET 8 solution (GeminiStoryEngine.sln)
  src/GeminiStoryEngine.Core       parser, grouping, Gemini client, queue, WAV/MP3, SQLite
  src/GeminiStoryEngine.Desktop    WPF application
  tests/GeminiStoryEngine.Tests    xUnit tests (36)
  installer/  scripts/             Inno Setup script, build + run scripts
src/  tests/                     Next.js + PostgreSQL web companion (+ node:test engine tests)
.github/workflows/               windows-build.yml (CI) and release.yml (tagged releases)
```

## Status

| Area | Status |
|---|---|
| Core library + 36 xUnit tests | Passing |
| Desktop app (WPF) | Compiles; installer + ZIP are built by CI. **Please report anything odd on a real laptop** (open Settings → *Open log file*) |
| Web companion | Type-checks, builds, 10 engine tests pass, pages/APIs smoke-tested |
| Live Gemini audio | Request formats follow Google's current docs for Gemini 3.8 and 2.5/3.1; verify with your key via *Test & save* |
| Code signing | Not included (SmartScreen warning) |

## Troubleshooting

| Problem | Fix |
|---|---|
| "API key rejected" | Press **🔑 API key** and paste a valid key; make sure the Generative Language API is enabled. |
| "Rate limit" / "quota" | The app waits and retries by itself. Daily quota used up → try tomorrow or switch model. Finished parts are never lost. |
| "Model not found" | Settings → choose another model (the app also tries the others automatically). |
| MP3 export fails | Export WAV instead and send the log file (Settings → Open log file). |
| SmartScreen warning | Unsigned installer: **More info → Run anyway**. |
| Reset all data | Close the app and delete `%LocalAppData%\GeminiStoryEngine`. |

## Security

Never commit API keys or tokens. `.gitignore` excludes `.env`, databases and audio. **Rotate any token that was ever pasted into a chat or log.**

See [CHANGELOG.md](CHANGELOG.md).
