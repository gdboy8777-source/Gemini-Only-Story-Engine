import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Legacy v0.1 tables (kept readable forever — old projects stay compatible)
// ---------------------------------------------------------------------------

export const characters = pgTable("characters", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 80 }).notNull().unique(),
  voice: varchar("voice", { length: 40 }).notNull().default("Kore"),
  style: text("style"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const stories = pgTable("stories", {
  id: serial("id").primaryKey(),
  title: varchar("title", { length: 200 }).notNull(),
  script: text("script").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const segments = pgTable("segments", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id")
    .notNull()
    .references(() => stories.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  speakers: jsonb("speakers").$type<string[]>().notNull(),
  text: text("text").notNull(),
  charCount: integer("char_count").notNull().default(0),
  status: varchar("status", { length: 20 }).notNull().default("pending"),
  audioFile: text("audio_file"),
  error: text("error"),
  attempts: integer("attempts").notNull().default(0),
});

// ---------------------------------------------------------------------------
// Studio schema
// ---------------------------------------------------------------------------

export const projectCharacters = pgTable(
  "project_characters",
  {
    id: serial("id").primaryKey(),
    storyId: integer("story_id")
      .notNull()
      .references(() => stories.id, { onDelete: "cascade" }),
    characterId: varchar("character_id", { length: 64 }).notNull(),
    name: varchar("name", { length: 120 }).notNull(),
    aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
    description: text("description"),
    voiceProvider: varchar("voice_provider", { length: 20 }).notNull().default("gemini"),
    voiceId: varchar("voice_id", { length: 80 }),
    modelId: varchar("model_id", { length: 80 }),
    language: varchar("language", { length: 20 }),
    accent: varchar("accent", { length: 60 }),
    voiceDescription: text("voice_description"),
    defaultDelivery: text("default_delivery"),
    voiceSettings: jsonb("voice_settings").$type<Record<string, unknown>>(),
    locked: boolean("locked").notNull().default(false),
    approved: boolean("approved").notNull().default(false),
    lockedAt: timestamp("locked_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("project_characters_story_char_idx").on(t.storyId, t.characterId)],
);

export const dialogues = pgTable(
  "dialogues",
  {
    id: serial("id").primaryKey(),
    storyId: integer("story_id")
      .notNull()
      .references(() => stories.id, { onDelete: "cascade" }),
    dialogueId: varchar("dialogue_id", { length: 16 }).notNull(),
    sequenceIndex: integer("sequence_index").notNull(),
    speakerName: varchar("speaker_name", { length: 120 }).notNull(),
    speakerKey: varchar("speaker_key", { length: 120 }).notNull(),
    characterId: integer("character_id").references(() => projectCharacters.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    ttsText: text("tts_text"),
    emotion: varchar("emotion", { length: 40 }),
    delivery: text("delivery"),
    intensity: doublePrecision("intensity"),
    pace: varchar("pace", { length: 8 }),
    pitchDirection: text("pitch_direction"),
    pauseBeforeMs: integer("pause_before_ms"),
    pauseAfterMs: integer("pause_after_ms"),
    rawDirection: text("raw_direction"),
    needsReview: boolean("needs_review").notNull().default(false),
    reviewReason: text("review_reason"),
    status: varchar("status", { length: 20 }).notNull().default("parsed"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("dialogues_story_dialogue_idx").on(t.storyId, t.dialogueId),
    uniqueIndex("dialogues_story_seq_idx").on(t.storyId, t.sequenceIndex),
  ],
);

export const reels = pgTable("reels", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id")
    .notNull()
    .references(() => stories.id, { onDelete: "cascade" }),
  characterId: integer("character_id")
    .notNull()
    .references(() => projectCharacters.id, { onDelete: "cascade" }),
  reelKey: varchar("reel_key", { length: 80 }).notNull().unique(),
  version: integer("version").notNull().default(1),
  status: varchar("status", { length: 20 }).notNull().default("not_started"),
  sectionCount: integer("section_count").notNull().default(0),
  dialogueCount: integer("dialogue_count").notNull().default(0),
  voiceSnapshot: jsonb("voice_snapshot").$type<Record<string, unknown>>(),
  active: boolean("active").notNull().default(true),
  combinedFile: text("combined_file"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const reelSections = pgTable(
  "reel_sections",
  {
    id: serial("id").primaryKey(),
    reelId: integer("reel_id")
      .notNull()
      .references(() => reels.id, { onDelete: "cascade" }),
    sectionIndex: integer("section_index").notNull(),
    label: varchar("label", { length: 60 }).notNull(),
    dialogueIds: jsonb("dialogue_ids").$type<string[]>().notNull().default([]),
    status: varchar("status", { length: 20 }).notNull().default("not_started"),
    requestHash: varchar("request_hash", { length: 64 }),
    audioFile: text("audio_file"),
    audioHash: varchar("audio_hash", { length: 64 }),
    audioVersion: integer("audio_version").notNull().default(1),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    errorCode: varchar("error_code", { length: 40 }),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    usage: jsonb("usage").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("reel_sections_reel_section_idx").on(t.reelId, t.sectionIndex)],
);

export const clips = pgTable(
  "clips",
  {
    id: serial("id").primaryKey(),
    storyId: integer("story_id")
      .notNull()
      .references(() => stories.id, { onDelete: "cascade" }),
    reelId: integer("reel_id").references(() => reels.id, { onDelete: "cascade" }),
    dialogueDbId: integer("dialogue_db_id").references(() => dialogues.id, { onDelete: "set null" }),
    dialogueId: varchar("dialogue_id", { length: 16 }).notNull(),
    version: integer("version").notNull().default(1),
    startMs: integer("start_ms").notNull().default(0),
    endMs: integer("end_ms").notNull().default(0),
    trimStartMs: integer("trim_start_ms").notNull().default(0),
    trimEndMs: integer("trim_end_ms").notNull().default(0),
    alignmentStatus: varchar("alignment_status", { length: 20 }).notNull().default("estimated"),
    confidence: doublePrecision("confidence").notNull().default(0),
    method: varchar("method", { length: 30 }),
    audioFile: text("audio_file"),
    audioHash: varchar("audio_hash", { length: 64 }),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    reviewFlag: varchar("review_flag", { length: 30 }),
    reviewNote: text("review_note"),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("clips_story_dialogue_version_idx").on(t.storyId, t.dialogueId, t.version)],
);

export const audioVersions = pgTable(
  "audio_versions",
  {
    id: serial("id").primaryKey(),
    storyId: integer("story_id")
      .notNull()
      .references(() => stories.id, { onDelete: "cascade" }),
    assetType: varchar("asset_type", { length: 20 }).notNull(),
    assetKey: varchar("asset_key", { length: 80 }).notNull(),
    version: integer("version").notNull(),
    file: text("file").notNull(),
    hash: varchar("hash", { length: 64 }),
    bytes: integer("bytes"),
    durationMs: integer("duration_ms"),
    note: text("note"),
    active: boolean("active").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("audio_versions_key_idx").on(t.assetType, t.assetKey, t.version)],
);

export const jobs = pgTable(
  "jobs",
  {
    id: serial("id").primaryKey(),
    jobKey: varchar("job_key", { length: 80 }).notNull().unique(),
    storyId: integer("story_id").references(() => stories.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 30 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("not_started"),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    requestHash: varchar("request_hash", { length: 64 }),
    provider: varchar("provider", { length: 20 }),
    model: varchar("model", { length: 80 }),
    voiceId: varchar("voice_id", { length: 80 }),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(4),
    errorCode: varchar("error_code", { length: 40 }),
    errorMessage: text("error_message"),
    fileLocation: text("file_location"),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("jobs_hash_idx").on(t.requestHash)],
);

export const audioCache = pgTable("audio_cache", {
  requestHash: varchar("request_hash", { length: 64 }).primaryKey(),
  file: text("file").notNull(),
  storyId: integer("story_id"),
  bytes: integer("bytes"),
  durationMs: integer("duration_ms"),
  hitCount: integer("hit_count").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const apiUsage = pgTable("api_usage", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id"),
  requestHash: varchar("request_hash", { length: 64 }),
  model: varchar("model", { length: 80 }),
  status: varchar("status", { length: 20 }).notNull(),
  promptChars: integer("prompt_chars"),
  outputMs: integer("output_ms"),
  cacheHit: boolean("cache_hit").notNull().default(false),
  usageMetadata: jsonb("usage_metadata").$type<Record<string, unknown>>(),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const emotions = pgTable("emotions", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 40 }).notNull().unique(),
  label: varchar("label", { length: 80 }).notNull(),
  style: text("style").notNull().default(""),
  aliases: jsonb("aliases").$type<string[]>().notNull().default([]),
  isBuiltin: boolean("is_builtin").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(100),
});

export const pronunciations = pgTable("pronunciations", {
  id: serial("id").primaryKey(),
  storyId: integer("story_id").references(() => stories.id, { onDelete: "cascade" }),
  pattern: text("pattern").notNull(),
  replacement: text("replacement").notNull(),
  isRegex: boolean("is_regex").notNull().default(false),
  caseSensitive: boolean("case_sensitive").notNull().default(false),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: varchar("key", { length: 60 }).primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export const storyProgress = pgTable(
  "story_progress",
  {
    id: serial("id").primaryKey(),
    storyId: integer("story_id")
      .notNull()
      .references(() => stories.id, { onDelete: "cascade" }),
    stage: varchar("stage", { length: 40 }).notNull(),
    status: varchar("status", { length: 20 }).notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("story_progress_story_stage_idx").on(t.storyId, t.stage)],
);

export const voicePreviews = pgTable(
  "voice_previews",
  {
    id: serial("id").primaryKey(),
    voiceId: varchar("voice_id", { length: 80 }).notNull(),
    modelId: varchar("model_id", { length: 80 }).notNull(),
    previewKey: varchar("preview_key", { length: 40 }).notNull(),
    language: varchar("language", { length: 20 }).notNull().default(""),
    file: text("file").notNull(),
    hash: varchar("hash", { length: 64 }),
    durationMs: integer("duration_ms"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("voice_previews_key_idx").on(t.voiceId, t.modelId, t.previewKey, t.language)],
);

export type Character = typeof characters.$inferSelect;
export type Story = typeof stories.$inferSelect;
export type Segment = typeof segments.$inferSelect;
export type ProjectCharacter = typeof projectCharacters.$inferSelect;
export type Dialogue = typeof dialogues.$inferSelect;
export type Reel = typeof reels.$inferSelect;
export type ReelSection = typeof reelSections.$inferSelect;
export type Clip = typeof clips.$inferSelect;
export type AudioVersion = typeof audioVersions.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type ApiUsage = typeof apiUsage.$inferSelect;
export type EmotionRow = typeof emotions.$inferSelect;
export type PronunciationRow = typeof pronunciations.$inferSelect;
export type StoryProgress = typeof storyProgress.$inferSelect;
export type VoicePreview = typeof voicePreviews.$inferSelect;
