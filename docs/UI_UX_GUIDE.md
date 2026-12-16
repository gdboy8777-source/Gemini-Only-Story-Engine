# UI / UX Guide

## Concept

A voice-production workspace, not a website: the left side is source material
(script and voice identity), the right side is generated output (reels, clips,
timeline), progress is always visible, and successful assets never disappear.

## Two modes

**Simple Mode** (default) — a guided 8-step workflow with plain-language
labels:

1. **Script** — paste a story (Bengali/English), sample provided; parse shows
   dialogue count and flags ambiguous lines *as review items*, never as silent
   rewrites.
2. **Characters & voices** — assign/preview/lock voices; approval requires an
   explicit action.
3. **Generate character reels** — sequential queue ("Stop after current"),
   cache-hit notices, error-aware retries, "Recover interrupted jobs".
4. **Review master reels** — listen to section WAVs and combined reels.
5. **Segment into clips** — TTS-free; shows boundary confidence + status.
6. **Assemble final story** — new version each time.
7. **Listen & fix** — per-dialogue clip player + targeted regenerate
   (trade-off dialog shown first).
8. **QC & export** — script report, audio checks, flags, project export tar.

**Advanced Mode** — the same engine behind an 8-tab workspace: Script Editor ·
Characters & Voices · Generation · Master Reels · Alignment & Clips · Timeline
· QC · Settings. The mode switch is a plain control that never alters content.

## Script editor conventions

- D001-style dialogue IDs stay stable during editing.
- Emotion/delivery tags parse into structured metadata (`text` stays clean);
  re-parse **merges** by dialogue ID and preserves human review flags.
- Plain narration lines get an explicit Narrator character.
- Edge cases (unnamed speakers, empty dialogue, inline direction) become
  `Needs Review` records — the original text is preserved.
- Undo/redo, split/merge controls; re-parsing keeps row identity.

## Audio UI rules

- Waveform + transcript time-aligned where clips exist.
- Every clip shows version, boundary confidence, alignment status, review
  state, regeneration controls.
- Comparing versions never deletes the older one.
- Targets have focused audio controls (play, pause, loop, volume, seek),
  never generic "proceed" buttons alone.
- Regeneration never overwrites; new version files are always distinguished.

## Voice UX rules

- preview + explicit approval before locking;
- locked voices cannot be silently changed (dialog explains the Replace
  action);
- comparing voices always speaks the same fixed line;
- previews are labelled illustrative.

## Error-state language

| Situation | UI behaviour |
|---|---|
| no GEMINI_API_KEY | amber banner + setup link; everything else works |
| generation failure | section stays visible with last error, retry & reset |
| failed parse | clear warnings; script never silently rewritten |
| duplicate dialogue ID | forces review; never auto-rewrites silently |
| unclear boundaries | "estimated" badge + request for manual confirmation |

## Accessibility & performance

Progress bars reflect **real** job states. Audio is lazy-loaded. Local draft
preservation in the editor. Not dependent on colour alone. Layout is
responsive (sidebar collapse). Icons are illustrative; labels carry meaning.
