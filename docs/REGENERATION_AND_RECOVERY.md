# Regeneration & Recovery

## Version preservation (non-negotiable)

- New audio is **never** overwriting old audio: filenames embed versions
  (`D005_v002.wav`, `…_v002_manual.wav`, `…_v002_targeted.wav`,
  `final_story_v002.wav`), old rows flip `active=false` instead of being
  deleted, and `audio_versions` records every generation with its hash.
- A character with an approved (locked) voice is NEVER silently re-voiced:
  regeneration reuses the same voice profile or is refused (HTTP 409) until an
  explicit **Replace voice…** action.

## Job states

```
queued → waiting → generating → validating → saving → completed
                ↘ failed → retrying → waiting …
                ↘ cancelled
failed → requires_manual_review (after retries or manual trigger)
```

`completed` is only set after QC passes and the file is saved (atomic
temp+rename) and the DB row commits. There is no "Completed" before the audio
exists.

## Error classes (classification drives retries — never crash blindly)

| Class | Examples | Policy |
|---|---|---|
| `auth` | missing/invalid API key | fail immediately; clear fix hint |
| `quota` | quota exhausted, rate limited | backoff + `Retry-After` when present |
| `transient` | timeout, 5xx, network | exponential backoff |
| `content` | safety block, request rejected | NOT retried; manual review |
| `model` | model unavailable | fail with request to pick another model |
| `audio` | no audio in a "successful" response, truncated WAV | retried then manual review |

A 200 response without usable audio is explicitly treated as a **failure** —
never a silent success.

## Request identity & caching (`src/lib/jobs.ts`)

`request_hash = sha256(canonical JSON)` of (model, voice, language, all turn
id/text/style data, output format, generation settings). A cached artifact
with the same hash is reused (`cacheHit: true`) instead of generating again —
improvement loops that don't change content never burn quota. `cachePolicy:
bypass` forces real generation.

## Retry policy

`retryPolicy` is configurable: attempts, backoff base/cap. Formula:
`delay = Retry-After` when the provider sends one, else `base * 2^(n-1)` capped
at 60 s. Failures record `error_code`, `error_message`, attempt count. The UI
shows the last error per section and offers **Retry now** /
**Reset section → pending** (regenerates only that section).

## Targeted vs whole-reel regeneration

The user is told the trade-off before anything runs:

> **Targeted regeneration** costs less quota and keeps the rest of the reel,
> but the new performance may not perfectly match neighbouring dialogue
> (independent request sampling). **Regenerating the whole reel** maximizes
> performance consistency but costs more quota and time.

Targeted regeneration (`/api/clips/{id}/regenerate`):

- synthesises just that dialogue with the character's locked voice profile and
  current performance metadata;
- QC-validates it, saves `…_targeted.wav` as a new clip version;
- marks the clip `alignmentStatus: "targeted-regeneration"`;
- never touches the master reel;
- can be approved by the user and carried into the final timeline.

## Crash recovery & checkpointing (`src/lib/generator.ts`)

- Jobs for sections in `generating`/`validating`/`saving` are marked
  `interrupted` at recovery (`recoverInterrupted`).
- Every section whose content hash matches keeps its audio and `completed`
  status across restarts — **completed audio is never regenerated**.
- `story_progress` checkpoints stages (`script_validated`,
  `reels_generated`, `segmented`, `assembled`); the UI resumes from the
  current stage and never asks the user to repeat finished work.
- Segmentation is free (no TTS), so it can be re-run cheaply at any time.
- The Generation Center exposes "Recover interrupted jobs" and "Stop after
  current" (finish-safe cancellation).

## Sequence integrity

Final assembly renders strictly by `sequence_index`. Generation order,
alphabetical order and file order never affect story order (Test G). The
original script text is preserved on the story row alongside parsed metadata,
and project export bundles it (`script/original_script.txt`) plus a
`manifest.json` with dialogues, characters, voice profiles, sections, clip
boundaries and settings — **no secrets, no API keys**.
