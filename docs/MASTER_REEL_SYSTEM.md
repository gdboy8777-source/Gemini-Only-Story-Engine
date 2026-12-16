# Character Master Reel System

This is the core of the engine: **the software must NOT generate a story's
dialogue as nine independent chronological requests.** Independent requests
sample the TTS model separately, so the same voice name drifts acoustically
between requests. Instead, each character gets one consolidated **Master Voice
Reel**.

## Example

Original story (9 turns: Narrator, Rahim, Karim, …) produces exactly three
reels, each holding that character's dialogue in **original appearance order**:

```
narrator_master  →  D001, D004, D007
rahim_master     →  D002, D005, D008
karim_master     →  D003, D006, D009
```

Never alphabetically sorted, never sorted by emotion, never sorted by
generation time. (`tests/reels.test.mjs` asserts this exactly.)

## Request construction (`src/lib/reels.ts`)

For each character:

1. Collect all dialogue records, preserving their internal sequence.
2. Apply pronunciation overrides to `tts_text` (original `text` untouched).
3. Compose each turn's style from its own performance metadata — a reel can
   contain curious-whispering (D002), angry (D005), terrified-shouting (D008)
   turns **in one reel with one voice identity**.
4. Emit ONE single-speaker request: one `speechConfig` for the whole section,
   one structured part per dialogue (`text` verbatim + `speechMetadata.style`).
5. Validate the response (QC) and save the complete section WAV.

Sections carry deterministic `request_hash` values (sha256 over model, voice,
language, every turn's id/text/style, output settings). Regenerating identical
content hits the audio cache — no duplicate API spend, ever.

## Long-reel fallback (intelligent sectioning)

A complete story can exceed safe request sizes. `planSections` splits ONLY at
dialogue boundaries (never mid-sentence — a single oversized dialogue becomes
its own section) with configurable budgets (`maxCharsPerSection`,
`maxTurnsPerSection`; conservative defaults, adjustable in Settings):

```
Rahim Master Reel
  ├── Section 01  (D002–D025)   audio/sections/rahim/rahim_reel_v001_s01.wav
  ├── Section 02  (D026–D047)   audio/sections/rahim/rahim_reel_v001_s02.wav
  ├── Section 03  (D048–D061)   audio/sections/rahim/rahim_reel_v001_s03.wav
  └── Combined logical reel     audio/master_reels/rahim_reel_v001_combined_v001.wav
```

- the same locked voice profile, model and settings are reused for every
  section (consistency across the reel);
- each section keeps its original dialogue IDs;
- sections are stored separately for recovery AND combined into one logical
  reel for listening;
- the minimum practical number of sections is generated (greedy fill).

## Dependency-aware invalidation (editing behaviour)

Rebuilding reel plans compares request hashes per section:

- a section whose content hash is unchanged **keeps its status and audio**
  (`kept`);
- only sections whose content actually changed are reset (`reset`).

So editing one dialogue resets only the affected character's affected
sections — other characters' approved audio stays intact (verified live in the
smoke test: after editing Rahim's D002, `rahim_reel: reset 1` while narrator,
karim, chapter-1 all reported `kept 1`).

## What is preserved

- every section WAV (versioned filenames — new generations never overwrite);
- the combined logical reel (`audio/master_reels/…`);
- per-section job records (status, attempts, request hash, usage metadata);
- the voice snapshot used at generation time.

## FAQ

**Why not one request per dialogue?** — maximum acoustic variation, maximum
cost. The whole point of the reel is voice consistency + fewer requests.

**Why not the old multi-speaker grouping?** — it embeds `Speaker:` prefixes
and stage directions in spoken text and flattens per-turn emotion. It remains
available as a legacy fallback for v0.1 projects (documented trade-offs in
`VOICE_GENERATION.md`), but character reels are the primary mode.

**Does one reel guarantee identical voice?** — it guarantees the strongest
available consistency: one voice config + one request per section. Even
Gemini 3.8's long-form stability guidance says to let the voice reference
carry identity and avoid re-sent persona text — which is exactly this design.
