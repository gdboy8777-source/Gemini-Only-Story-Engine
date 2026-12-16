# Audio Alignment & Segmentation

After a character's Master Reel is generated, it is split back into individual
dialogue clips — **without any further TTS requests**. A segmentation bug can
always be fixed by re-running this stage; it never costs generation quota
(Test D).

## Rules

- **Never crude character-count timing.** Bengali words do not all take the
  same time; equal division cuts words. Boundaries come from the actual audio.
- The engine knows the exact turn list (dialogue IDs, in order) that produced
  the reel.
- A boundary is only marked `verified` when there is real evidence for it.

## Method (`src/lib/alignment.ts`)

1. **Silence/VAD detection** (`wav.detectSilences`): frame-RMS analysis finds
   silence runs longer than `minGapMs` (default 250 ms) below `vadThresholdDb`
   (default −45 dBFS) — both configurable in Settings.
2. **Gap→boundary mapping**:
   - exactly N−1 gaps for N turns → direct mapping, `verified` (or `suggested`
     if a gap is shallow/short);
   - more gaps (in-speech pauses) → the best N−1 gaps are chosen in monotonic
     order (dynamic programming against an even-spacing prior), `suggested`;
   - too few gaps → detected gaps are used where they fit and the remaining
     boundaries are **proportional estimates explicitly labelled `estimated`**
     (never `verified`) with a loud warning to review them manually.
3. **Safety margins**: each cut keeps configurable silence padding (default
   60 ms, capped at half the gap) on both sides *inside the detected silence*,
   so a clip can never lose the first consonant or the last vowel.
4. Sanity pass enforces monotonic, non-overlapping clips.

Confidence scores (0–1) reflect gap depth and length; they are stored per clip
with the method used (`silence-vad`, `silence-vad-mixed`,
`proportional-estimated`, `manual`, `single-turn`, `targeted-regeneration`).

## Output metadata (per clip)

```json
{
  "dialogueId": "D005",
  "version": 1,
  "startMs": 12500,
  "endMs": 16800,
  "trimStartMs": 60,
  "trimEndMs": 60,
  "alignmentStatus": "verified",
  "confidence": 0.93,
  "method": "silence-vad",
  "audioFile": "audio/clips/rahim/D005_v001.wav"
}
```

## Word-level timing

Gemini TTS responses do not carry word timestamps (verified against the
current API schema). Dialogue-level timing is therefore what this stage can
verify. The `AlignmentMethod` seam exists so an external forced-aligner /
Bengali-capable ASR (e.g. a whisper-class model) can be plugged into
`alignTurns` without touching the rest of the pipeline. Until such a model is
connected, word timing is honestly absent — not faked.

## Manual correction

The Alignment & Clips pane shows every boundary (start/end ms, confidence,
method) and lets the user:

- edit start/end and **save as a new clip version** (the master reel and the
  previous clip version are preserved — trimming is non-destructive);
- flag review outcomes (cut-off word, unnatural pause, wrong pronunciation…).

Manual edits set `alignmentStatus: "manual"`.

## Preservation

- Master reels are NEVER modified by segmentation.
- Every extracted clip is a versioned file (`Dxxx_vNNN.wav`).
- The combined logical reel is saved alongside the sections.
- Re-running segmentation creates new clip versions; older versions remain
  restorable.

## Testing

`tests/alignment.test.mjs` builds synthetic PCM with KNOWN speech/silence
regions and asserts boundaries against ground truth (±20 ms frame
granularity): first word at 0 preserved, last word reaching the end, every
speech sample inside its clip, extra-gap selection, and the estimated-fallback
labelling rule. This is a boundary-accuracy test, not an "approximate timing"
test.
