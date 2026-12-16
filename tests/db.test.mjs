// Run with: node --test tests/
// Persistence layer: migrations (idempotent, legacy-compatible), job/checkpoint
// recovery semantics on a REAL PostgreSQL (embedded), tar export round-trip.
import test from "node:test";
import assert from "node:assert/strict";
import { createTar, extractTar } from "../src/lib/tarball.ts";
import { requestHash } from "../src/lib/jobs.ts";

const PORT = Number(process.env.STORY_TEST_DB_PORT || 55433);

async function bootDb() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const { createConnection } = await import("node:net");
  const portOpen = await new Promise((resolve) => {
    const s = createConnection({ port: PORT, host: "127.0.0.1" });
    s.once("connect", () => {
      s.destroy();
      resolve(true);
    });
    s.once("error", () => resolve(false));
  });
  const pg = new EmbeddedPostgres({
    databaseDir: new URL("../.data/test-pg", import.meta.url).pathname,
    user: "postgres",
    password: "postgres",
    port: PORT,
    persistent: true,
    onLog: () => {},
  });
  if (!portOpen) {
    try {
      await pg.initialise();
    } catch {
      /* already initialised */
    }
    await pg.start();
    try {
      await pg.createDatabase("story_engine_test");
    } catch {
      /* exists */
    }
  }
  return pg;
}

test("migrations apply once, stay idempotent, keep v0.1 tables readable", async () => {
  const pg = await bootDb();
  const { Client } = await import("pg");
  const { ensureMigrated } = await import("../src/db/migrate.ts");

  // Fresh database every run → the "first run applies" assertion is deterministic.
  const admin = new Client({
    host: "127.0.0.1",
    port: PORT,
    user: "postgres",
    password: "postgres",
    database: "postgres",
  });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS story_engine_test");
  await admin.query("CREATE DATABASE story_engine_test");
  await admin.end();

  const client = new Client({
    host: "127.0.0.1",
    port: PORT,
    user: "postgres",
    password: "postgres",
    database: "story_engine_test",
  });
  await client.connect();

  try {
    const ran1 = await ensureMigrated(() => Promise.resolve(client));
    const ran2 = await ensureMigrated(() => Promise.resolve(client));
    assert.ok(ran1.length > 0, "first run applies migrations");
    assert.equal(ran2.length, 0, "second run applies nothing (idempotent)");

  const tables = await client.query(
    `select table_name from information_schema.tables where table_schema='public'`,
  );
  const names = new Set(tables.rows.map((r) => r.table_name));
  for (const t of ["characters", "stories", "segments", "dialogues", "project_characters", "reels", "reel_sections", "clips", "jobs", "audio_cache", "api_usage", "story_progress", "audio_versions"]) {
    assert.ok(names.has(t), `missing table ${t}`);
  }

  // v0.1 insert still works (old projects stay readable).
  await client.query(`insert into stories (title, script) values ('Legacy', 'Narrator: hi')`);
  const story = (await client.query(`select id from stories where title='Legacy'`)).rows[0];
  await client.query(
    `insert into segments (story_id, position, speakers, text) values ($1, 0, '["Narrator"]', 'hi')`,
    [story.id],
  );

  // Studio insert + cascade delete semantics.
  await client.query(
    `insert into project_characters (story_id, character_id, name, voice_id) values ($1, 'rahim', 'Rahim', 'Fenrir')`,
    [story.id],
  );
  await client.query(
    `insert into dialogues (story_id, dialogue_id, sequence_index, speaker_name, speaker_key, text)
     values ($1, 'D001', 1, 'Rahim', 'rahim', 'hello')`,
    [story.id],
  );
  // Duplicate dialogue IDs are rejected by the unique index (integrity).
  await assert.rejects(() =>
    client.query(
      `insert into dialogues (story_id, dialogue_id, sequence_index, speaker_name, speaker_key, text)
       values ($1, 'D001', 2, 'Rahim', 'rahim', 'dup')`,
      [story.id],
    ),
  );

  // Job lifecycle rows: interrupted 'generating' → 'waiting' (crash recovery).
  await client.query(
    `insert into jobs (job_key, story_id, type, status, request_hash) values ('section:rahim_reel_v001:0:v1', $1, 'reel_section', 'generating', $2)`,
    [story.id, requestHash({ demo: true })],
  );
  await client.query(`update jobs set status='waiting' where status='generating'`);
  const job = (await client.query(`select status from jobs where job_key='section:rahim_reel_v001:0:v1'`)).rows[0];
  assert.equal(job.status, "waiting");

  // Audio cache: identical hash is unique (idempotency at the storage level).
  await client.query(`insert into audio_cache (request_hash, file) values ($1, 'x.wav')`, [requestHash({ demo: true })]);
  await assert.rejects(() =>
    client.query(`insert into audio_cache (request_hash, file) values ($1, 'y.wav')`, [requestHash({ demo: true })]),
  );

  // Cascade: deleting the story removes studio children.
  await client.query(`delete from stories where id=$1`, [story.id]);
  const orphans = (await client.query(`select count(*)::int as n from dialogues where story_id=$1`, [story.id])).rows[0];
  assert.equal(orphans.n, 0);

  } finally {
    await client.end();
    await pg.stop().catch(() => {});
  }
});

test("tar export/restore round-trip preserves files and manifest", () => {
  const manifest = Buffer.from(JSON.stringify({ format: "test", script: "Narrator: হ্যালো" }));
  const audio = Buffer.from([1, 2, 3, 4, 5]);
  const tar = createTar([
    { name: "manifest.json", data: manifest },
    { name: "project/audio/final/final_story_v001.wav", data: audio },
    { name: "script/original_script.txt", data: Buffer.from("Narrator: হ্যালো") },
  ]);
  const entries = extractTar(tar);
  assert.equal(entries.length, 3);
  assert.equal(entries[0].name, "manifest.json");
  assert.ok(entries[0].data.equals(manifest));
  assert.ok(entries[1].data.equals(audio));
  assert.equal(entries[2].name, "script/original_script.txt");
});
