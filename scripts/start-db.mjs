/**
 * Boot a local embedded PostgreSQL when DATABASE_URL is not set.
 *
 * Usage: node scripts/start-db.mjs   (also run automatically by npm scripts)
 *
 * - Reuses an already-running instance on the configured port.
 * - Persists data under .data/embedded-pg so projects survive restarts.
 * - Writes DATABASE_URL into .env.local for Next.js (never touches .env).
 */

import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";

const PORT = Number(process.env.STORY_DB_PORT || 55432);
const DB_NAME = "story_engine";
const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, ".data", "embedded-pg");
const ENV_LOCAL = path.join(ROOT, ".env.local");

function portOpen(port, host = "127.0.0.1", timeoutMs = 700) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (v) => {
      socket.destroy();
      resolve(v);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
    socket.setTimeout(timeoutMs, () => done(false));
  });
}

function readEnvLocalUrl() {
  try {
    const text = fs.readFileSync(ENV_LOCAL, "utf8");
    const m = text.match(/^DATABASE_URL=(.+)$/m);
    return m ? m[1].trim() : null;
  } catch {
    return null;
  }
}

function writeEnvLocal(url) {
  let text = "";
  try {
    text = fs.readFileSync(ENV_LOCAL, "utf8");
  } catch {
    /* fresh file */
  }
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith("DATABASE_URL="));
  lines.push(`DATABASE_URL=${url}`);
  fs.writeFileSync(ENV_LOCAL, lines.join("\n") + "\n");
}

async function main() {
  if (process.env.DATABASE_URL) {
    console.log("[db:start] DATABASE_URL already set in the environment — using it.");
    return;
  }

  const url = `postgresql://postgres:postgres@127.0.0.1:${PORT}/${DB_NAME}`;

  if (await portOpen(PORT)) {
    console.log(`[db:start] PostgreSQL already running on port ${PORT}.`);
    writeEnvLocal(url);
    return;
  }

  console.log(`[db:start] Booting embedded PostgreSQL on port ${PORT} (data: ${DATA_DIR})…`);
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: "postgres",
    password: "postgres",
    port: PORT,
    persistent: true,
    // Force a UTF-8 cluster — the default locale encoding (e.g. WIN1252)
    // breaks Bengali script data.
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    onLog: () => {},
  });

  try {
    await pg.initialise();
  } catch (e) {
    console.log("[db:start] Data directory already initialised — starting existing cluster.");
  }
  await pg.start();
  try {
    await pg.createDatabase(DB_NAME);
    console.log(`[db:start] Created database ${DB_NAME}.`);
  } catch {
    /* already exists */
  }

  writeEnvLocal(url);
  console.log(`[db:start] Ready. DATABASE_URL written to .env.local → ${url}`);
  // The cluster daemon keeps running after this script exits (pg_ctl daemon).
  process.exit(0);
}

main().catch((e) => {
  console.error("[db:start] Failed:", e?.message ?? e);
  console.error("[db:start] You can instead set DATABASE_URL to any PostgreSQL 14+ server.");
  process.exit(1);
});
