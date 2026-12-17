# Testing

## Run everything

```bash
npm test          # node --test tests/*.test.mjs  (60 tests)
npm run typecheck # tsc --noEmit
npm run lint      # eslint
```

Embedded-PostgreSQL tests boot their own cluster on port 55433
(`STORY_TEST_DB_PORT` overrides) in `.data/test-pg`, recreated per run — the
app database on 55432 is never touched. Tests inject fake TTS providers
**only inside the test process**; the application itself never produces
placeholder audio.

## Coverage map (required categories A–I)

### A. Parsing & script data model (`tests/parser.test.mjs`, `tests/engine.test.mjs`)
- Bengali + English: speaker, dialogue, emotion, delivery, intensity, pace,
  pitch, pauses; `char_count` and monospaced plot reference
- edge cases: missing speakers, empty dialogue, mixed emotion+delivery,
  ambiguous/malformed lines → `needs_review` (never silent), stable D001 IDs,
  duplicate-ID warnings, sequence integrity

### B. Character grouping (tests above + reels tests)
- assigned / unnamed / Narrator handling; two-way mapping to the Voice
  Identity store; preserved dialogue order

### C. Character Master Reel generation (`tests/reels.test.mjs`)
- per-character consolidated requests with per-turn performance metadata
- long-reel section fallback splits ONLY at dialogue boundaries
- one stable voice per character across turns with different emotions
- request-hash idempotency (cache reuse) and duplicate work detection

### D. Segmentation & dialogue boundaries (`tests/alignment.test.mjs`)
- synthetic ground-truth audio; expected vs extracted boundaries (±20 ms)
- first/last words preserved; no clipped syllables; extra-gap selection
- mixed-gap → `suggested`; too-few → `estimated` (never `verified`);
  single-turn reuses the whole reel

### E. Assembly (`tests/timeline.test.mjs`)
- final order == story order regardless of generation completion order
- muted clips keep their slot; configurable pauses; micro-fades don't cut
  first/last words

### F. Regeneration (`tests/jobs.test.mjs`, `tests/generator.test.mjs`)
- regenerated dialogue → exactly one new version; previous files preserved
- sections unaffected by others' failures; retries hit the cache (no
  duplicate spend); retry-after + backoff; every failure leaves a version
  and a job record (complete failure history)

### G. Editing → dependency invalidation (`tests/generator.test.mjs` +
live smoke)
- editing dialogue metadata invalidates ONLY the affected character's
  sections; character renaming keeps voice mapping; regenerating an unchanged
  approved section is refused/cheap

### H. Validation, QC, recovery (`tests/qc.test.mjs`, `tests/generator.test.mjs`)
- duplicate IDs, order changes, empty dialogue, missing speaker, mismatched
  text/metadata → validate endpoint issues
- missing WAV, short/long clip, empty/truncated output, low alignment
  confidence, failed generation, missing voice → explicit state (never
  `completed`)
- simulated crash → recover → previously successful sections are NOT
  regenerated

### I. Bengali pronunciation dictionary (`tests/pronunciation.test.mjs`)
- normalisation, matching, `tts_text` override leaves `text` untouched

## Live smoke test (manual, performed in this session)

With an embedded PostgreSQL and the dev server: created a Bengali sample
project → parser flagged the ambiguous `Chapter 1: Intro` line as Needs
Review → assigned+locked voices (auto-change refused 409, explicit replace
worked) → built 4 reels → edited D002 → rebuild reset ONLY Rahim's section →
generation returned a clear 503 without an API key → settings/usage/emotions/
pronunciations round-trips → export tar with manifest → legacy redirect.
Everything user-visible in the studio is wired to these verified flows.
Live Gemini generation itself requires a real API key (none present in this
environment) and is reported as such — never claimed working.

## Engine contracts (from `tests/engine.test.mjs`)
- emotion library (30) + style composition; `speech_metadata` style strings
- provider parsing (structured parts, inline-tags legacy, normalized PCM)
- request hashes: same input → identical; any change → different
- 200-without-audio is a failure, not a success

## CI

`.github/workflows/ci.yml` runs all three on Node 22: tests, typecheck, lint.
