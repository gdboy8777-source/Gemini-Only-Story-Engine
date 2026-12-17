/**
 * Story service: persistence-backed orchestration used by the API routes.
 *
 * Wires the pure engine (parser → reels → generator → alignment → timeline)
 * to the database and project storage. All state transitions are checkpointed
 * in `story_progress`, every asset is versioned, and generation dependencies
 * are invalidated by content hash — editing one dialogue never regenerates
 * unrelated characters.
 */

import { asc, eq, and, desc, sql, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import {
  apiUsage,
  audioCache,
  audioVersions,
  clips,
  dialogues,
  jobs,
  projectCharacters,
  pronunciations,
  reels,
  reelSections,
  settings as settingsTable,
  stories,
  storyProgress,
  voicePreviews,
  segments as legacySegments,
} from "@/db/schema";
import { parseScriptDetailed, nameKey } from "./parser.ts";
import { planCharacterReel, sectionRequestSpec, sectionCacheKey, buildReelTurns, type VoiceIdentityProfile } from "./reels.ts";
import { generateSection, jobKeyFor, type GeneratorStore, type GenerateSectionResult } from "./generator.ts";
import { alignTurns, extractClip } from "./alignment.ts";
import { assembleTimeline, combineSections } from "./timeline.ts";
import { parseWav, wrapPcm, pcmDurationMs, SAMPLE_RATE } from "./wav.ts";
import { sha256 } from "./jobs.ts";
import {
  readProjectFile,
  saveProjectFile,
  projectFileExists,
  STORAGE_ROOT,
} from "./storage.ts";
import { DEFAULT_SETTINGS, mergeSettings, type AppSettings } from "./settings.ts";
import { COMPARE_TEXT, PREVIEW_LINES, isAcceptableVoiceId, autoPickVoice, DEFAULT_NARRATOR_VOICE } from "./voices.ts";
import type { TtsRequestSpec } from "./gemini.ts";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(): Promise<AppSettings> {
  const [row] = await db.select().from(settingsTable).where(eq(settingsTable.key, "app")).limit(1);
  return mergeSettings((row?.value ?? null) as Partial<AppSettings> | null);
}

export async function saveSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const next = mergeSettings({ ...current, ...patch });
  await db
    .insert(settingsTable)
    .values({ key: "app", value: next, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: settingsTable.key,
      set: { value: next, updatedAt: new Date() },
    });
  return next;
}

// ---------------------------------------------------------------------------
// Checkpoints
// ---------------------------------------------------------------------------

export type StageStatus = "pending" | "done" | "failed" | "in_progress";

export async function setStage(storyId: number, stage: string, status: StageStatus, detail?: Record<string, unknown>) {
  await db
    .insert(storyProgress)
    .values({ storyId, stage, status, detail: detail ?? {}, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [storyProgress.storyId, storyProgress.stage],
      set: { status, detail: detail ?? {}, updatedAt: new Date() },
    });
}

// ---------------------------------------------------------------------------
// Script parsing & character synchronisation
// ---------------------------------------------------------------------------

export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || "character";
}

export type ParseOutcome = {
  dialogues: number;
  charactersCreated: number;
  charactersKept: number;
  charactersUnused: string[];
  needsReview: number;
};

/**
 * Parse the script into canonical dialogue records and synchronise the
 * project's character list with it:
 *   - remaining characters keep their voice assignments;
 *   - new speakers are created with an empty voice (flagged for assignment);
 *   - characters no longer present are reported (never deleted silently).
 */
export async function parseAndSaveScript(storyId: number, script: string): Promise<ParseOutcome> {
  const parsed = parseScriptDetailed(script);

  const existing = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, storyId));
  const byKey = new Map(existing.map((c) => [c.name.toLowerCase(), c]));

  let created = 0;
  const usedKeys = new Set<string>();
  // Every new speaker gets a distinct voice out of the box (gender-alternating),
  // so multi-character stories work end-to-end without manual hunting first.
  // Auto-assignments are unapproved/unlocked — the user can change them any time.
  const takenVoices = new Set<string>(existing.map((c) => c.voiceId).filter(Boolean) as string[]);
  let autoIndex = 0;
  for (const speaker of parsed.speakers) {
    usedKeys.add(speaker.key);
    if (!byKey.has(speaker.key)) {
      let slug = slugify(speaker.name);
      const slugs = new Set(existing.map((c) => c.characterId));
      while (slugs.has(slug)) slug = `${slug}-${created + 2}`;
      const isNarrator = speaker.name.toLowerCase() === "narrator";
      const autoVoice = isNarrator
        ? DEFAULT_NARRATOR_VOICE
        : autoPickVoice(takenVoices, autoIndex++);
      takenVoices.add(autoVoice);
      const [row] = await db
        .insert(projectCharacters)
        .values({
          storyId,
          characterId: slug,
          name: speaker.name,
          description: null,
          voiceId: autoVoice,
          modelId: (await getSettings()).ttsModel,
          language: null,
        })
        .returning();
      byKey.set(speaker.key, row);
      created += 1;
    }
  }

  // Replace dialogue records (original script is preserved in stories.script).
  await db.delete(dialogues).where(eq(dialogues.storyId, storyId));
  if (parsed.dialogues.length > 0) {
    await db.insert(dialogues).values(
      parsed.dialogues.map((d) => {
        const char = byKey.get(d.speakerKey);
        return {
          storyId,
          dialogueId: d.dialogueId,
          sequenceIndex: d.sequenceIndex,
          speakerName: d.speaker,
          speakerKey: d.speakerKey,
          characterId: char?.id ?? null,
          text: d.text,
          emotion: d.emotion ?? null,
          delivery: d.delivery ?? null,
          intensity: d.intensity ?? null,
          pace: d.pace ?? null,
          pitchDirection: d.pitchDirection ?? null,
          pauseBeforeMs: d.pauseBeforeMs ?? null,
          pauseAfterMs: d.pauseAfterMs ?? null,
          rawDirection: d.rawDirection ?? null,
          needsReview: d.needsReview,
          reviewReason: d.reviewReason ?? null,
          status: "parsed",
        };
      }),
    );
  }

  const unused = existing.filter((c) => !usedKeys.has(c.name.toLowerCase())).map((c) => c.name);
  await setStage(storyId, "script", "done", {
    dialogues: parsed.dialogues.length,
    needsReview: parsed.dialogues.filter((d) => d.needsReview).length,
    unusedCharacters: unused,
  });

  return {
    dialogues: parsed.dialogues.length,
    charactersCreated: created,
    charactersKept: existing.length - unused.length,
    charactersUnused: unused,
    needsReview: parsed.dialogues.filter((d) => d.needsReview).length,
  };
}

// ---------------------------------------------------------------------------
// Voice identity profiles
// ---------------------------------------------------------------------------

export function toProfile(c: typeof projectCharacters.$inferSelect): VoiceIdentityProfile {
  return {
    characterId: c.characterId,
    characterName: c.name,
    voiceProvider: "gemini",
    voiceId: c.voiceId ?? "Kore",
    modelId: c.modelId ?? DEFAULT_SETTINGS.ttsModel,
    language: c.language ?? null,
    voiceDescription: c.voiceDescription ?? null,
    defaultDelivery: c.defaultDelivery ?? null,
    locked: c.locked,
    approved: c.approved,
  };
}

/**
 * Update a character's Voice Identity Profile. Locked profiles refuse
 * automatic changes — the API returns 409 unless `force: true` (explicit
 * user action: replace voice).
 */
export async function updateCharacterProfile(
  characterDbId: number,
  patch: Partial<{
    name: string;
    voiceId: string;
    modelId: string;
    language: string | null;
    accent: string | null;
    description: string | null;
    voiceDescription: string | null;
    defaultDelivery: string | null;
    aliases: string[];
    locked: boolean;
    approved: boolean;
  }>,
  opts: { force?: boolean } = {},
) {
  const [c] = await db.select().from(projectCharacters).where(eq(projectCharacters.id, characterDbId)).limit(1);
  if (!c) return { error: "Character not found.", status: 404 as const };
  const voiceChanging = patch.voiceId !== undefined && patch.voiceId !== c.voiceId;
  if (voiceChanging && c.locked && !opts.force) {
    return {
      error:
        "This voice is locked (approved assignment). Use an explicit Replace voice action to change it — approved voices never change automatically.",
      status: 409 as const,
    };
  }
  if (patch.voiceId !== undefined && !isAcceptableVoiceId(patch.voiceId)) {
    return { error: "Unknown voice ID.", status: 400 as const };
  }
  const [row] = await db
    .update(projectCharacters)
    .set({
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.voiceId !== undefined ? { voiceId: patch.voiceId } : {}),
      ...(patch.modelId !== undefined ? { modelId: patch.modelId } : {}),
      ...(patch.language !== undefined ? { language: patch.language } : {}),
      ...(patch.accent !== undefined ? { accent: patch.accent } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.voiceDescription !== undefined ? { voiceDescription: patch.voiceDescription } : {}),
      ...(patch.defaultDelivery !== undefined ? { defaultDelivery: patch.defaultDelivery } : {}),
      ...(patch.aliases !== undefined ? { aliases: patch.aliases } : {}),
      ...(patch.locked !== undefined ? { locked: patch.locked, lockedAt: patch.locked ? new Date() : null } : {}),
      ...(patch.approved !== undefined ? { approved: patch.approved } : {}),
      updatedAt: new Date(),
    })
    .where(eq(projectCharacters.id, characterDbId))
    .returning();
  return { character: row, status: 200 as const };
}

// ---------------------------------------------------------------------------
// Reel planning & dependency-aware invalidation
// ---------------------------------------------------------------------------

async function pronunciationsFor(storyId: number) {
  const rows = await db
    .select()
    .from(pronunciations)
    .where(or(isNull(pronunciations.storyId), eq(pronunciations.storyId, storyId)));
  return rows.map((r) => ({
    id: r.id,
    pattern: r.pattern,
    replacement: r.replacement,
    isRegex: r.isRegex,
    caseSensitive: r.caseSensitive,
    note: r.note,
  }));
}


/**
 * Build/rebuild the reel plan for every character that has a voice.
 * Sections whose request hash is unchanged keep their status and audio —
 * editing one dialogue only resets the sections actually affected.
 */
export async function buildStoryReels(storyId: number): Promise<{
  reels: { reelKey: string; character: string; sections: number; reset: number; kept: number }[];
  autoAssigned: string[];
  skipped: string[];
}> {
  const appSettings = await getSettings();
  const chars = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, storyId));
  const allDialogues = await db
    .select()
    .from(dialogues)
    .where(eq(dialogues.storyId, storyId))
    .orderBy(asc(dialogues.sequenceIndex));
  const pron = await pronunciationsFor(storyId);

  const results = [];
  const skipped: string[] = [];
  const autoAssigned: string[] = [];
  const takenVoices = new Set<string>(chars.map((c) => c.voiceId).filter(Boolean) as string[]);
  let autoIndex = 0;

  for (const c of chars) {
    const turns = allDialogues.filter((d) => d.characterId === c.id || d.speakerKey === c.name.toLowerCase());
    if (turns.length === 0) {
      skipped.push(`${c.name} (no dialogues)`);
      continue;
    }
    let voiceId = c.voiceId;
    if (!voiceId) {
      // Never drop a speaking character: auto-assign a fresh voice and persist it.
      voiceId = autoPickVoice(takenVoices, autoIndex++);
      takenVoices.add(voiceId);
      await db.update(projectCharacters).set({ voiceId }).where(eq(projectCharacters.id, c.id));
      autoAssigned.push(`${c.name} → ${voiceId}`);
    }
    const profile = toProfile({ ...c, voiceId });
    const plan = planCharacterReel(
      turns.map((d) => ({
        dialogueId: d.dialogueId,
        sequenceIndex: d.sequenceIndex,
        text: d.text,
        emotion: d.emotion,
        delivery: d.delivery,
        intensity: d.intensity,
        pace: d.pace as "slow" | "normal" | "fast" | null,
        pitchDirection: d.pitchDirection,
        pauseBeforeMs: d.pauseBeforeMs,
        pauseAfterMs: d.pauseAfterMs,
      })),
      profile,
      { maxCharsPerSection: appSettings.maxCharsPerSection, maxTurnsPerSection: appSettings.maxTurnsPerSection },
      pron,
    );

    const reelKey = `${profile.characterId}_reel_v${String(1).padStart(3, "0")}`;
    const [reelRow] = await db
      .insert(reels)
      .values({
        storyId,
        characterId: c.id,
        reelKey,
        version: 1,
        status: "not_started",
        sectionCount: plan.sections.length,
        dialogueCount: plan.turns.length,
        voiceSnapshot: { ...profile },
        active: true,
      })
      .onConflictDoUpdate({
        target: reels.reelKey,
        set: {
          sectionCount: plan.sections.length,
          dialogueCount: plan.turns.length,
          voiceSnapshot: { ...profile },
          updatedAt: new Date(),
        },
      })
      .returning();

    let reset = 0;
    let kept = 0;
    const existingSections = await db.select().from(reelSections).where(eq(reelSections.reelId, reelRow.id));

    for (const section of plan.sections) {
      const spec = sectionRequestSpec(plan, section, {
        responseFormat: appSettings.audioFormat,
        sampleRate: appSettings.sampleRate,
        legacyStyleMode: appSettings.legacyStyleMode,
      });
      const hash = sectionCacheKey(plan, section, {
        format: appSettings.audioFormat,
        sampleRate: appSettings.sampleRate,
      });
      const prev = existingSections.find((s) => s.sectionIndex === section.sectionIndex);
      const unchanged = prev && prev.requestHash === hash;
      if (unchanged) {
        kept += 1;
        await db
          .update(reelSections)
          .set({ label: section.label, dialogueIds: section.turns.map((t) => t.dialogueId) })
          .where(eq(reelSections.id, prev.id));
      } else {
        reset += 1;
        await db
          .insert(reelSections)
          .values({
            reelId: reelRow.id,
            sectionIndex: section.sectionIndex,
            label: section.label,
            dialogueIds: section.turns.map((t) => t.dialogueId),
            status: "not_started",
            requestHash: hash,
            attempts: 0,
          })
          .onConflictDoUpdate({
            target: [reelSections.reelId, reelSections.sectionIndex],
            set: {
              label: section.label,
              dialogueIds: section.turns.map((t) => t.dialogueId),
              status: "not_started",
              requestHash: hash,
              audioFile: null,
              audioHash: null,
              error: null,
              errorCode: null,
              attempts: 0,
            },
          });
      }
    }
    // Remove sections that no longer exist in the plan.
    for (const s of existingSections) {
      if (s.sectionIndex >= plan.sections.length) {
        await db.delete(reelSections).where(eq(reelSections.id, s.id));
      }
    }
    await setStage(storyId, `reel:${profile.characterId}`, "pending", {
      sections: plan.sections.length,
      reset,
      kept,
    });
    results.push({ reelKey, character: c.name, sections: plan.sections.length, reset, kept });
  }

  return { reels: results, autoAssigned, skipped };
}

// ---------------------------------------------------------------------------
// Generation (DB-backed store for src/lib/generator.ts)
// ---------------------------------------------------------------------------

export function dbStore(): GeneratorStore & { resetStaleGenerations(): Promise<{ jobs: number; sections: number }> } {
  return {
    async findCached(hash) {
      const [row] = await db.select().from(audioCache).where(eq(audioCache.requestHash, hash)).limit(1);
      if (!row) return null;
      return { file: row.file, storyId: row.storyId, durationMs: row.durationMs, bytes: row.bytes ?? 0 };
    },
    async storeCache(hash, rec) {
      await db
        .insert(audioCache)
        .values({
          requestHash: hash,
          file: rec.file,
          storyId: rec.storyId,
          bytes: rec.bytes,
          durationMs: rec.durationMs,
          hitCount: 0,
        })
        .onConflictDoUpdate({
          target: audioCache.requestHash,
          set: { file: rec.file, bytes: rec.bytes, durationMs: rec.durationMs },
        });
    },
    async bumpCacheHit(hash) {
      await db.update(audioCache).set({ hitCount: sql`${audioCache.hitCount} + 1` }).where(eq(audioCache.requestHash, hash));
    },
    async saveFile(storyId, relPath, data) {
      return saveProjectFile(storyId, relPath, data);
    },
    async upsertJob(jobKey, fields) {
      const row = { jobKey, ...(fields as object) } as unknown as typeof jobs.$inferInsert;
      await db
        .insert(jobs)
        .values(row)
        .onConflictDoUpdate({ target: jobs.jobKey, set: { ...(row as object), updatedAt: new Date() } as never });
    },
    async recordUsage(row) {
      await db.insert(apiUsage).values(row as unknown as typeof apiUsage.$inferInsert);
    },
    async setSectionState(reelKey, sectionIndex, fields) {
      const [reelRow] = await db.select().from(reels).where(eq(reels.reelKey, reelKey)).limit(1);
      if (!reelRow) return;
      await db
        .update(reelSections)
        .set(fields as Partial<typeof reelSections.$inferInsert>)
        .where(and(eq(reelSections.reelId, reelRow.id), eq(reelSections.sectionIndex, sectionIndex)));
    },
    async resetStaleGenerations() {
      const j = await db.update(jobs).set({ status: "waiting" }).where(eq(jobs.status, "generating")).returning();
      const s = await db
        .update(reelSections)
        .set({ status: "not_started" })
        .where(eq(reelSections.status, "generating"))
        .returning();
      return { jobs: j.length, sections: s.length };
    },
  };
}

/** Generate ONE reel section. `deps.synthesize` is injectable for tests only. */
export async function generateReelSection(
  storyId: number,
  reelKey: string,
  sectionIndex: number,
  deps: Record<string, unknown> = {},
): Promise<GenerateSectionResult & { cacheKey?: string }> {
  const appSettings = await getSettings();
  const [reelRow] = await db.select().from(reels).where(eq(reels.reelKey, reelKey)).limit(1);
  if (!reelRow) return { status: "failed", cacheHit: false, attempts: 0, error: "Reel not found." };
  const [section] = await db
    .select()
    .from(reelSections)
    .where(and(eq(reelSections.reelId, reelRow.id), eq(reelSections.sectionIndex, sectionIndex)))
    .limit(1);
  if (!section) return { status: "failed", cacheHit: false, attempts: 0, error: "Section not found." };

  const [character] = await db
    .select()
    .from(projectCharacters)
    .where(eq(projectCharacters.id, reelRow.characterId))
    .limit(1);
  const profile = toProfile(character);
  const sectionDialogueIds = (section.dialogueIds ?? []) as string[];
  const rows = await db
    .select()
    .from(dialogues)
    .where(and(eq(dialogues.storyId, storyId), inArray(dialogues.dialogueId, sectionDialogueIds)))
    .orderBy(asc(dialogues.sequenceIndex));
  const pron = await pronunciationsFor(storyId);

  const plan = planCharacterReel(
    rows.map((d) => ({
      dialogueId: d.dialogueId,
      sequenceIndex: d.sequenceIndex,
      text: d.text,
      emotion: d.emotion,
      delivery: d.delivery,
      intensity: d.intensity,
      pace: d.pace as "slow" | "normal" | "fast" | null,
      pitchDirection: d.pitchDirection,
      pauseBeforeMs: d.pauseBeforeMs,
      pauseAfterMs: d.pauseAfterMs,
    })),
    profile,
    { maxCharsPerSection: appSettings.maxCharsPerSection, maxTurnsPerSection: appSettings.maxTurnsPerSection },
    pron,
  );
  const sectionPlan = plan.sections[0];
  if (!sectionPlan) return { status: "failed", cacheHit: false, attempts: 0, error: "Section plan is empty." };

  const spec = sectionRequestSpec(plan, sectionPlan, {
    responseFormat: appSettings.audioFormat,
    sampleRate: appSettings.sampleRate,
    legacyStyleMode: appSettings.legacyStyleMode,
  });
  const cacheKey = section.requestHash ?? sectionCacheKey(plan, sectionPlan, {});

  const charSlug = profile.characterId;
  const result = await generateSection(
    {
      storyId,
      jobKey: jobKeyFor(reelKey, sectionIndex, reelRow.version),
      reelKey,
      sectionIndex,
      spec,
      cacheKey,
      outputRelPath: `audio/sections/${charSlug}/${reelKey}_s${String(sectionIndex + 1).padStart(2, "0")}.wav`,
      spokenChars: sectionPlan.turns.reduce((n, t) => n + t.ttsText.length, 0),
      maxAttempts: appSettings.maxAttempts,
      timeoutMs: appSettings.requestTimeoutMs,
      cachePolicy: appSettings.cachePolicy,
    },
    dbStore(),
    deps,
  );
  return { ...result, cacheKey };
}

// ---------------------------------------------------------------------------
// Segmentation (never calls TTS — Test D)
// ---------------------------------------------------------------------------

export type SegmentOutcome = {
  reels: { reelKey: string; clips: number; method: string; warnings: string[] }[];
  totalClips: number;
};

export async function segmentStory(storyId: number): Promise<SegmentOutcome> {
  const appSettings = await getSettings();
  const reelRows = await db.select().from(reels).where(eq(reels.storyId, storyId));
  const outcomes: SegmentOutcome["reels"] = [];
  let totalClips = 0;

  for (const reelRow of reelRows.filter((r) => r.active)) {
    const [character] = await db
      .select()
      .from(projectCharacters)
      .where(eq(projectCharacters.id, reelRow.characterId))
      .limit(1);
    const sections = await db
      .select()
      .from(reelSections)
      .where(eq(reelSections.reelId, reelRow.id))
      .orderBy(asc(reelSections.sectionIndex));

    const ready = sections.filter((s) => s.status === "completed" && s.audioFile);
    if (ready.length !== sections.length || ready.length === 0) {
      outcomes.push({ reelKey: reelRow.reelKey, clips: 0, method: "skipped", warnings: ["Reel is not fully generated yet."] });
      continue;
    }

    const pcms: Buffer[] = [];
    for (const s of ready) {
      const buf = await readProjectFile(storyId, s.audioFile!);
      const parsed = parseWav(buf);
      pcms.push(parsed ? parsed.pcm : buf);
    }
    const combined = combineSections(pcms, 0, 3, SAMPLE_RATE);

    const turns = await db
      .select()
      .from(dialogues)
      .where(and(eq(dialogues.storyId, storyId), eq(dialogues.characterId, reelRow.characterId)))
      .orderBy(asc(dialogues.sequenceIndex));

    const alignment = alignTurns(
      turns.map((t) => ({ dialogueId: t.dialogueId })),
      combined,
      {
        sampleRate: appSettings.sampleRate,
        thresholdDb: appSettings.vadThresholdDb,
        minGapMs: appSettings.minGapMs,
        safetyMarginMs: appSettings.safetyMarginMs,
      },
    );

    const charSlug = character?.characterId ?? "character";
    for (let i = 0; i < alignment.clips.length; i++) {
      const bound = alignment.clips[i];
      const turn = turns[i];
      const clipPcm = extractClip(combined, bound, appSettings.sampleRate);
      const wav = wrapPcm(clipPcm, appSettings.sampleRate);

      const [prev] = await db
        .select()
        .from(clips)
        .where(and(eq(clips.storyId, storyId), eq(clips.dialogueId, turn.dialogueId)))
        .orderBy(desc(clips.version))
        .limit(1);
      const version = (prev?.version ?? 0) + 1;
      const relPath = `audio/clips/${charSlug}/${turn.dialogueId}_v${String(version).padStart(3, "0")}.wav`;
      const saved = await saveProjectFile(storyId, relPath, wav);

      if (prev) {
        await db.update(clips).set({ active: false }).where(eq(clips.id, prev.id));
      }
      await db.insert(clips).values({
        storyId,
        reelId: reelRow.id,
        dialogueDbId: turn.id,
        dialogueId: turn.dialogueId,
        version,
        startMs: Math.round(bound.startMs),
        endMs: Math.round(bound.endMs),
        trimStartMs: bound.trimStartMs,
        trimEndMs: bound.trimEndMs,
        alignmentStatus: bound.alignmentStatus,
        confidence: bound.confidence,
        method: bound.method,
        audioFile: saved.file,
        audioHash: saved.hash,
        status: "pending",
        active: true,
      });
      await db.insert(audioVersions).values({
        storyId,
        assetType: "clip",
        assetKey: `${turn.dialogueId}`,
        version,
        file: saved.file,
        hash: saved.hash,
        bytes: saved.bytes,
        durationMs: pcmDurationMs(clipPcm, appSettings.sampleRate),
        note: `segmented via ${bound.method}`,
        active: true,
      });
      totalClips += 1;
    }

    // Preserve the combined logical master reel as a file too.
    const combinedWav = wrapPcm(combined, appSettings.sampleRate);
    const combinedPath = `audio/master_reels/${reelRow.reelKey}_combined_v${String(reelRow.version).padStart(3, "0")}.wav`;
    const savedCombined = await saveProjectFile(storyId, combinedPath, combinedWav);
    await db.update(reels).set({ combinedFile: savedCombined.file, status: "segmented", updatedAt: new Date() }).where(eq(reels.id, reelRow.id));
    await db.insert(audioVersions).values({
      storyId,
      assetType: "reel",
      assetKey: reelRow.reelKey,
      version: reelRow.version,
      file: savedCombined.file,
      hash: savedCombined.hash,
      bytes: savedCombined.bytes,
      durationMs: alignment.durationMs,
      note: "combined logical master reel",
      active: true,
    });

    outcomes.push({
      reelKey: reelRow.reelKey,
      clips: alignment.clips.length,
      method: alignment.method,
      warnings: alignment.warnings,
    });
  }

  await setStage(storyId, "segmentation", "done", { totalClips });
  return { reels: outcomes, totalClips };
}

// ---------------------------------------------------------------------------
// Timeline assembly & export
// ---------------------------------------------------------------------------

export async function assembleFinalStory(storyId: number): Promise<{ file: string; durationMs: number; placements: number }> {
  const appSettings = await getSettings();
  const rows = await db
    .select({
      clip: clips,
      dialogue: dialogues,
    })
    .from(clips)
    .innerJoin(dialogues, and(eq(clips.storyId, dialogues.storyId), eq(clips.dialogueId, dialogues.dialogueId)))
    .where(and(eq(clips.storyId, storyId), eq(clips.active, true)))
    .orderBy(asc(dialogues.sequenceIndex));

  if (rows.length === 0) throw new Error("No segmented clips yet — run segmentation first.");

  const timelineClips = [];
  for (const row of rows) {
    const buf = await readProjectFile(storyId, row.clip.audioFile!);
    const parsed = parseWav(buf);
    timelineClips.push({
      dialogueId: row.dialogue.dialogueId,
      sequenceIndex: row.dialogue.sequenceIndex,
      characterName: row.dialogue.speakerName,
      pcm: parsed ? parsed.pcm : buf,
      pauseAfterMs: row.dialogue.pauseAfterMs,
      pauseBeforeMs: row.dialogue.pauseBeforeMs,
    });
  }

  const assembled = assembleTimeline(timelineClips, {
    sampleRate: appSettings.sampleRate,
    defaultGapMs: appSettings.defaultGapMs,
  });
  const wav = wrapPcm(assembled.pcm, appSettings.sampleRate);
  const [prev] = await db
    .select()
    .from(audioVersions)
    .where(and(eq(audioVersions.storyId, storyId), eq(audioVersions.assetType, "final")))
    .orderBy(desc(audioVersions.version))
    .limit(1);
  const version = (prev?.version ?? 0) + 1;
  const relPath = `audio/final/final_story_v${String(version).padStart(3, "0")}.wav`;
  const saved = await saveProjectFile(storyId, relPath, wav);
  await db.insert(audioVersions).values({
    storyId,
    assetType: "final",
    assetKey: "final_story",
    version,
    file: saved.file,
    hash: saved.hash,
    bytes: saved.bytes,
    durationMs: assembled.durationMs,
    note: `timeline assembly of ${rows.length} clips`,
    active: true,
  });
  if (prev) await db.update(audioVersions).set({ active: false }).where(eq(audioVersions.id, prev.id));
  await setStage(storyId, "assembly", "done", { clips: rows.length, durationMs: assembled.durationMs });
  return { file: saved.file, durationMs: assembled.durationMs, placements: rows.length };
}

export async function latestFinalFile(storyId: number): Promise<{ file: string; version: number } | null> {
  const [row] = await db
    .select()
    .from(audioVersions)
    .where(and(eq(audioVersions.storyId, storyId), eq(audioVersions.assetType, "final"), eq(audioVersions.active, true)))
    .orderBy(desc(audioVersions.version))
    .limit(1);
  return row ? { file: row.file, version: row.version } : null;
}

// ---------------------------------------------------------------------------
// Targeted single-dialogue regeneration (consistency-aware, Part 7)
// ---------------------------------------------------------------------------

export async function regenerateDialogueClip(
  storyId: number,
  dialogueId: string,
  deps: Record<string, unknown> = {},
): Promise<{ result: GenerateSectionResult; clipVersion?: number; tradeOff: string }> {
  const appSettings = await getSettings();
  const [turn] = await db
    .select()
    .from(dialogues)
    .where(and(eq(dialogues.storyId, storyId), eq(dialogues.dialogueId, dialogueId)))
    .limit(1);
  if (!turn) throw new Error(`Dialogue ${dialogueId} not found.`);
  const [character] = await db
    .select()
    .from(projectCharacters)
    .where(eq(projectCharacters.id, turn.characterId!))
    .limit(1);
  if (!character?.voiceId) throw new Error("The speaker has no assigned voice.");

  const profile = toProfile(character);
  const pron = await pronunciationsFor(storyId);
  const plan = planCharacterReel(
    [
      {
        dialogueId: turn.dialogueId,
        sequenceIndex: turn.sequenceIndex,
        text: turn.text,
        emotion: turn.emotion,
        delivery: turn.delivery,
        intensity: turn.intensity,
        pace: turn.pace as "slow" | "normal" | "fast" | null,
        pitchDirection: turn.pitchDirection,
        pauseBeforeMs: turn.pauseBeforeMs,
        pauseAfterMs: turn.pauseAfterMs,
      },
    ],
    profile,
    { maxCharsPerSection: appSettings.maxCharsPerSection, maxTurnsPerSection: appSettings.maxTurnsPerSection },
    pron,
  );

  const [prev] = await db
    .select()
    .from(clips)
    .where(and(eq(clips.storyId, storyId), eq(clips.dialogueId, dialogueId)))
    .orderBy(desc(clips.version))
    .limit(1);
  const version = (prev?.version ?? 0) + 1;
  const charSlug = profile.characterId;
  const relPath = `audio/clips/${charSlug}/${dialogueId}_v${String(version).padStart(3, "0")}_targeted.wav`;

  const spec = sectionRequestSpec(plan, plan.sections[0], {
    responseFormat: appSettings.audioFormat,
    sampleRate: appSettings.sampleRate,
    legacyStyleMode: appSettings.legacyStyleMode,
  });
  const cacheKey = sectionCacheKey(plan, plan.sections[0], { mode: "targeted", version });

  const result = await generateSection(
    {
      storyId,
      jobKey: jobKeyFor(`clip:${dialogueId}`, 0, version),
      reelKey: `clip:${dialogueId}`,
      sectionIndex: 0,
      spec,
      cacheKey,
      outputRelPath: relPath,
      spokenChars: turn.text.length,
      maxAttempts: appSettings.maxAttempts,
      timeoutMs: appSettings.requestTimeoutMs,
    },
    dbStore(),
    deps,
  );

  let clipVersion: number | undefined;
  if (result.status === "completed" && result.file) {
    if (prev) await db.update(clips).set({ active: false }).where(eq(clips.id, prev.id));
    const [row] = await db
      .insert(clips)
      .values({
        storyId,
        reelId: prev?.reelId ?? null,
        dialogueDbId: turn.id,
        dialogueId,
        version,
        startMs: 0,
        endMs: result.durationMs ?? 0,
        trimStartMs: 0,
        trimEndMs: 0,
        alignmentStatus: "manual",
        confidence: 1,
        method: "targeted-regeneration",
        audioFile: result.file,
        audioHash: result.hash ?? null,
        status: "pending",
        active: true,
      })
      .returning();
    clipVersion = row.version;
    await db.insert(audioVersions).values({
      storyId,
      assetType: "clip",
      assetKey: dialogueId,
      version,
      file: result.file,
      hash: result.hash ?? null,
      bytes: 0,
      durationMs: result.durationMs ?? null,
      note: "targeted single-dialogue regeneration (same locked voice profile)",
      active: true,
    });
    if (prev) await db.update(audioVersions).set({ active: false }).where(and(eq(audioVersions.assetType, "clip"), eq(audioVersions.assetKey, dialogueId), eq(audioVersions.version, prev.version)));
  }

  return {
    result,
    clipVersion,
    tradeOff:
      "Targeted replacement uses the same locked voice profile but is synthesised outside the original reel, " +
      "so it may have a slight acoustic mismatch (room tone) versus neighbouring clips. " +
      "Choose Whole-reel replacement in the reel actions when seamless consistency matters more.",
  };
}

// ---------------------------------------------------------------------------
// Voice preview (cached samples)
// ---------------------------------------------------------------------------

export async function generateVoicePreview(input: {
  voiceId: string;
  modelId: string;
  previewKey: string;
  language?: string | null;
  text?: string;
  style?: string;
}): Promise<{ file: string; cacheHit: boolean; durationMs?: number }> {
  const language = input.language ?? "";
  const line =
    input.text ??
    (input.previewKey === "compare"
      ? COMPARE_TEXT
      : PREVIEW_LINES.find((l) => l.key === input.previewKey)?.text ?? PREVIEW_LINES[0].text);
  const style =
    input.style ??
    (input.previewKey === "whisper"
      ? "whispered quietly"
      : input.previewKey === "sad"
        ? "sad, subdued"
        : input.previewKey === "excited"
          ? "joyful, bright"
          : input.previewKey === "emotional"
            ? "emotional but restrained, composed"
            : "");

  const [existing] = await db
    .select()
    .from(voicePreviews)
    .where(
      and(
        eq(voicePreviews.voiceId, input.voiceId),
        eq(voicePreviews.modelId, input.modelId),
        eq(voicePreviews.previewKey, input.previewKey),
        eq(voicePreviews.language, language),
      ),
    )
    .limit(1);
  if (existing && (await projectFileExists(0, existing.file))) {
    return { file: existing.file, cacheHit: true, durationMs: existing.durationMs ?? undefined };
  }

  const spec: TtsRequestSpec = {
    provider: "gemini",
    model: input.modelId,
    voice: input.voiceId,
    language: language || null,
    parts: [{ text: line, style: style || undefined }],
    responseFormat: "AUDIO_WAV",
    sampleRate: 24000,
  };
  const { synthesize } = await import("./gemini.ts");
  const audio = await synthesize(spec, { maxAttempts: 2 });
  const wav = wrapPcm(audio.pcm, audio.sampleRate);
  const relPath = `previews/${input.voiceId}_${input.modelId}_${input.previewKey}_${sha256(wav).slice(0, 8)}.wav`;
  // Previews live outside projects — store under project 0 reserved folder.
  const saved = await saveProjectFile(0, relPath, wav);
  await db
    .insert(voicePreviews)
    .values({
      voiceId: input.voiceId,
      modelId: input.modelId,
      previewKey: input.previewKey,
      language,
      file: saved.file,
      hash: saved.hash,
      durationMs: pcmDurationMs(audio.pcm, audio.sampleRate),
    })
    .onConflictDoUpdate({
      target: [voicePreviews.voiceId, voicePreviews.modelId, voicePreviews.previewKey, voicePreviews.language],
      set: { file: saved.file, hash: saved.hash },
    });
  return { file: saved.file, cacheHit: false, durationMs: pcmDurationMs(audio.pcm, audio.sampleRate) };
}

// ---------------------------------------------------------------------------
// Full state for the studio UI
// ---------------------------------------------------------------------------

export async function getStoryState(storyId: number) {
  const [story] = await db.select().from(stories).where(eq(stories.id, storyId)).limit(1);
  if (!story) return null;
  const dialogueRows = await db.select().from(dialogues).where(eq(dialogues.storyId, storyId)).orderBy(asc(dialogues.sequenceIndex));
  const characterRows = await db.select().from(projectCharacters).where(eq(projectCharacters.storyId, storyId)).orderBy(asc(projectCharacters.name));
  const reelRows = await db.select().from(reels).where(eq(reels.storyId, storyId));
  const sectionRows = reelRows.length
    ? await db.select().from(reelSections).where(inArray(reelSections.reelId, reelRows.map((r) => r.id))).orderBy(asc(reelSections.sectionIndex))
    : [];
  const clipRows = await db.select().from(clips).where(and(eq(clips.storyId, storyId), eq(clips.active, true))).orderBy(asc(clips.version));
  const progressRows = await db.select().from(storyProgress).where(eq(storyProgress.storyId, storyId));
  const jobRows = await db.select().from(jobs).where(eq(jobs.storyId, storyId)).orderBy(desc(jobs.createdAt)).limit(50);
  const usageRows = await db.select().from(apiUsage).where(eq(apiUsage.storyId, storyId)).orderBy(desc(apiUsage.createdAt)).limit(50);
  const pronRows = await db.select().from(pronunciations).where(or(isNull(pronunciations.storyId), eq(pronunciations.storyId, storyId)));
  const legacyRows = await db.select().from(legacySegments).where(eq(legacySegments.storyId, storyId)).orderBy(asc(legacySegments.position));
  const final = await latestFinalFile(storyId);
  const audioCounts = await db
    .select({ type: audioVersions.assetType, count: sql<number>`count(*)::int` })
    .from(audioVersions)
    .where(eq(audioVersions.storyId, storyId))
    .groupBy(audioVersions.assetType);

  return {
    story,
    dialogues: dialogueRows,
    characters: characterRows.map((c) => ({ ...c, dialogueCount: dialogueRows.filter((d) => d.speakerKey === c.name.toLowerCase()).length })),
    reels: reelRows.map((r) => ({
      ...r,
      sections: sectionRows.filter((s) => s.reelId === r.id),
    })),
    clips: clipRows,
    progress: progressRows,
    jobs: jobRows,
    usage: usageRows,
    pronunciations: pronRows,
    legacySegments: legacyRows,
    final,
    assetCounts: Object.fromEntries(audioCounts.map((r) => [r.type, r.count])),
  };
}
