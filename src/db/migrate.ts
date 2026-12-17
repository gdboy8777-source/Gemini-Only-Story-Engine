/**
 * Idempotent schema migrations (PostgreSQL).
 *
 * Every statement is safe to re-run (IF NOT EXISTS / ADD COLUMN IF NOT EXISTS),
 * so v0.1 databases created with `drizzle-kit push` upgrade in place and old
 * projects remain readable. Applied versions are tracked in
 * `schema_migrations`; each entry runs in a transaction.
 */

import type { PoolClient } from "pg";

type Migration = { version: number; name: string; sql: string };

const MIGRATIONS: Migration[] = [
  {
    version: 0,
    name: "legacy-v0.1-tables",
    sql: `
CREATE TABLE IF NOT EXISTS characters (
  id         SERIAL PRIMARY KEY,
  name       VARCHAR(80) NOT NULL UNIQUE,
  voice      VARCHAR(40) NOT NULL DEFAULT 'Kore',
  style      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS stories (
  id         SERIAL PRIMARY KEY,
  title      VARCHAR(200) NOT NULL,
  script     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS segments (
  id         SERIAL PRIMARY KEY,
  story_id   INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  position   INTEGER NOT NULL,
  speakers   JSONB NOT NULL,
  text       TEXT NOT NULL,
  char_count INTEGER NOT NULL DEFAULT 0,
  status     VARCHAR(20) NOT NULL DEFAULT 'pending',
  audio_file TEXT,
  error      TEXT,
  attempts   INTEGER NOT NULL DEFAULT 0
);
`,
  },
  {
    version: 1,
    name: "studio-core",
    sql: `
CREATE TABLE IF NOT EXISTS project_characters (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  character_id  VARCHAR(64) NOT NULL,
  name          VARCHAR(120) NOT NULL,
  aliases       JSONB NOT NULL DEFAULT '[]',
  description   TEXT,
  voice_provider VARCHAR(20) NOT NULL DEFAULT 'gemini',
  voice_id      VARCHAR(80),
  model_id      VARCHAR(80),
  language      VARCHAR(20),
  accent        VARCHAR(60),
  voice_description TEXT,
  default_delivery  TEXT,
  voice_settings    JSONB,
  locked        BOOLEAN NOT NULL DEFAULT FALSE,
  approved      BOOLEAN NOT NULL DEFAULT FALSE,
  locked_at     TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS project_characters_story_char_idx
  ON project_characters (story_id, character_id);

CREATE TABLE IF NOT EXISTS dialogues (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  dialogue_id   VARCHAR(16) NOT NULL,
  sequence_index INTEGER NOT NULL,
  speaker_name  VARCHAR(120) NOT NULL,
  speaker_key   VARCHAR(120) NOT NULL,
  character_id  INTEGER REFERENCES project_characters(id) ON DELETE SET NULL,
  text          TEXT NOT NULL,
  tts_text      TEXT,
  emotion       VARCHAR(40),
  delivery      TEXT,
  intensity     DOUBLE PRECISION,
  pace          VARCHAR(8),
  pitch_direction TEXT,
  pause_before_ms INTEGER,
  pause_after_ms  INTEGER,
  raw_direction TEXT,
  needs_review  BOOLEAN NOT NULL DEFAULT FALSE,
  review_reason TEXT,
  status        VARCHAR(20) NOT NULL DEFAULT 'parsed',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS dialogues_story_dialogue_idx ON dialogues (story_id, dialogue_id);
CREATE UNIQUE INDEX IF NOT EXISTS dialogues_story_seq_idx ON dialogues (story_id, sequence_index);

CREATE TABLE IF NOT EXISTS reels (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  character_id  INTEGER NOT NULL REFERENCES project_characters(id) ON DELETE CASCADE,
  reel_key      VARCHAR(80) NOT NULL UNIQUE,
  version       INTEGER NOT NULL DEFAULT 1,
  status        VARCHAR(20) NOT NULL DEFAULT 'not_started',
  section_count INTEGER NOT NULL DEFAULT 0,
  dialogue_count INTEGER NOT NULL DEFAULT 0,
  voice_snapshot JSONB,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  combined_file TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS reel_sections (
  id            SERIAL PRIMARY KEY,
  reel_id       INTEGER NOT NULL REFERENCES reels(id) ON DELETE CASCADE,
  section_index INTEGER NOT NULL,
  label         VARCHAR(60) NOT NULL,
  dialogue_ids  JSONB NOT NULL DEFAULT '[]',
  status        VARCHAR(20) NOT NULL DEFAULT 'not_started',
  request_hash  VARCHAR(64),
  audio_file    TEXT,
  audio_hash    VARCHAR(64),
  audio_version INTEGER NOT NULL DEFAULT 1,
  attempts      INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  error_code    VARCHAR(40),
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  usage         JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS reel_sections_reel_section_idx ON reel_sections (reel_id, section_index);

CREATE TABLE IF NOT EXISTS clips (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  reel_id       INTEGER REFERENCES reels(id) ON DELETE CASCADE,
  dialogue_db_id INTEGER REFERENCES dialogues(id) ON DELETE SET NULL,
  dialogue_id   VARCHAR(16) NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  start_ms      INTEGER NOT NULL DEFAULT 0,
  end_ms        INTEGER NOT NULL DEFAULT 0,
  trim_start_ms INTEGER NOT NULL DEFAULT 0,
  trim_end_ms   INTEGER NOT NULL DEFAULT 0,
  alignment_status VARCHAR(20) NOT NULL DEFAULT 'estimated',
  confidence    DOUBLE PRECISION NOT NULL DEFAULT 0,
  method        VARCHAR(30),
  audio_file    TEXT,
  audio_hash    VARCHAR(64),
  status        VARCHAR(20) NOT NULL DEFAULT 'pending',
  review_flag   VARCHAR(30),
  review_note   TEXT,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS clips_story_dialogue_version_idx ON clips (story_id, dialogue_id, version);

CREATE TABLE IF NOT EXISTS audio_versions (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  asset_type    VARCHAR(20) NOT NULL,
  asset_key     VARCHAR(80) NOT NULL,
  version       INTEGER NOT NULL,
  file          TEXT NOT NULL,
  hash          VARCHAR(64),
  bytes         INTEGER,
  duration_ms   INTEGER,
  note          TEXT,
  active        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS audio_versions_key_idx ON audio_versions (asset_type, asset_key, version);

CREATE TABLE IF NOT EXISTS jobs (
  id            SERIAL PRIMARY KEY,
  job_key       VARCHAR(80) NOT NULL UNIQUE,
  story_id      INTEGER REFERENCES stories(id) ON DELETE CASCADE,
  type          VARCHAR(30) NOT NULL,
  status        VARCHAR(20) NOT NULL DEFAULT 'not_started',
  payload       JSONB,
  request_hash  VARCHAR(64),
  provider      VARCHAR(20),
  model         VARCHAR(80),
  voice_id      VARCHAR(80),
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts  INTEGER NOT NULL DEFAULT 4,
  error_code    VARCHAR(40),
  error_message TEXT,
  file_location TEXT,
  started_at    TIMESTAMPTZ,
  completed_at  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS jobs_hash_idx ON jobs (request_hash);
CREATE INDEX IF NOT EXISTS jobs_story_idx ON jobs (story_id);

CREATE TABLE IF NOT EXISTS audio_cache (
  request_hash  VARCHAR(64) PRIMARY KEY,
  file          TEXT NOT NULL,
  story_id      INTEGER,
  bytes         INTEGER,
  duration_ms   INTEGER,
  hit_count     INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS api_usage (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER,
  request_hash  VARCHAR(64),
  model         VARCHAR(80),
  status        VARCHAR(20) NOT NULL,
  prompt_chars  INTEGER,
  output_ms     INTEGER,
  cache_hit     BOOLEAN NOT NULL DEFAULT FALSE,
  usage_metadata JSONB,
  error         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS api_usage_story_idx ON api_usage (story_id);

CREATE TABLE IF NOT EXISTS emotions (
  id            SERIAL PRIMARY KEY,
  key           VARCHAR(40) NOT NULL UNIQUE,
  label         VARCHAR(80) NOT NULL,
  style         TEXT NOT NULL DEFAULT '',
  aliases       JSONB NOT NULL DEFAULT '[]',
  is_builtin    BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order    INTEGER NOT NULL DEFAULT 100
);

CREATE TABLE IF NOT EXISTS pronunciations (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER REFERENCES stories(id) ON DELETE CASCADE,
  pattern       TEXT NOT NULL,
  replacement   TEXT NOT NULL,
  is_regex      BOOLEAN NOT NULL DEFAULT FALSE,
  case_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  key           VARCHAR(60) PRIMARY KEY,
  value         JSONB NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS story_progress (
  id            SERIAL PRIMARY KEY,
  story_id      INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  stage         VARCHAR(40) NOT NULL,
  status        VARCHAR(20) NOT NULL,
  detail        JSONB,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS story_progress_story_stage_idx ON story_progress (story_id, stage);

CREATE TABLE IF NOT EXISTS voice_previews (
  id            SERIAL PRIMARY KEY,
  voice_id      VARCHAR(80) NOT NULL,
  model_id      VARCHAR(80) NOT NULL,
  preview_key   VARCHAR(40) NOT NULL,
  language      VARCHAR(20) NOT NULL DEFAULT '',
  file          TEXT NOT NULL,
  hash          VARCHAR(64),
  duration_ms   INTEGER,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS voice_previews_key_idx
  ON voice_previews (voice_id, model_id, preview_key, language);
`,
  },
];

export async function migrate(client: PoolClient): Promise<number[]> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
       version INTEGER PRIMARY KEY,
       name TEXT NOT NULL,
       applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
     )`,
  );
  const { rows } = await client.query<{ version: number }>("SELECT version FROM schema_migrations");
  const applied = new Set(rows.map((r) => r.version));
  const ran: number[] = [];
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    await client.query("BEGIN");
    try {
      await client.query(m.sql);
      await client.query("INSERT INTO schema_migrations (version, name) VALUES ($1, $2)", [m.version, m.name]);
      await client.query("COMMIT");
      ran.push(m.version);
    } catch (e) {
      await client.query("ROLLBACK");
      throw new Error(`Migration ${m.version} (${m.name}) failed: ${e instanceof Error ? e.message : e}`);
    }
  }
  return ran;
}

export async function ensureMigrated(connect: () => Promise<PoolClient>): Promise<number[]> {
  const client = await connect();
  try {
    return await migrate(client);
  } finally {
    // PoolClient.release is optional so plain pg.Client also works in tests.
    (client as PoolClient & { release?: () => void }).release?.();
  }
}
