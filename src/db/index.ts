/**
 * PostgreSQL access (Drizzle + node-postgres).
 *
 * The pool is created lazily and schema migrations run automatically before
 * the first query (`src/db/migrate.ts` — idempotent, version-tracked).
 *
 * Configuration:
 *   - Production: set DATABASE_URL (see .env.example).
 *   - Local/dev without a server: `npm run db:start` boots an embedded
 *     PostgreSQL instance and writes .env.local automatically.
 */

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { ensureMigrated } from "./migrate.ts";

const globalForDb = globalThis as typeof globalThis & {
  __storyEnginePool?: Pool;
  __storyEngineMigrated?: Promise<void>;
};

const databaseUrl = process.env.DATABASE_URL;
const configured = Boolean(databaseUrl);

function rawConnect(pool: Pool): Promise<PoolClient> {
  return Object.getPrototypeOf(pool).connect.call(pool) as Promise<PoolClient>;
}

function createPool(): Pool {
  const pool = new Pool({
    // A placeholder keeps module import safe at build time; the wrapped
    // connect/query below fail with a clear message when unconfigured.
    connectionString: databaseUrl ?? "postgresql://127.0.0.1:0/unconfigured",
    max: 10,
  });

  const ensureReady = (): Promise<void> => {
    if (!configured) {
      return Promise.reject(
        new Error(
          "DATABASE_URL is not configured. Run `npm run db:start` to boot a local embedded PostgreSQL " +
            "(it writes .env.local automatically), or set DATABASE_URL to your PostgreSQL server.",
        ),
      );
    }
    if (!globalForDb.__storyEngineMigrated) {
      globalForDb.__storyEngineMigrated = ensureMigrated(() => rawConnect(pool)).then(() => undefined);
    }
    return globalForDb.__storyEngineMigrated;
  };

  // Wrap connect so schema migrations run before the first query. Must
  // support BOTH pg call styles: promise (drizzle) and callback (pg's own
  // pool.query internally uses the callback form).
  const origConnect = Object.getPrototypeOf(pool).connect.bind(pool) as unknown as (
    cb?: (err: Error | undefined, client: PoolClient, done: () => void) => void,
  ) => void | Promise<PoolClient>;

  const wrappedConnect = ((cb?: unknown) => {
    if (typeof cb === "function") {
      const callback = cb as (err: Error | undefined, client: PoolClient, done: () => void) => void;
      ensureReady()
        .then(async () => {
          origConnect(callback);
        })
        .catch((e) => (callback as (e: Error) => void)(e as Error));
      return;
    }
    return ensureReady().then(async () => (await origConnect()) as PoolClient);
  }) as typeof pool.connect;
  pool.connect = wrappedConnect;

  return pool;
}

export function getPool(): Pool {
  if (!globalForDb.__storyEnginePool) {
    globalForDb.__storyEnginePool = createPool();
  }
  return globalForDb.__storyEnginePool;
}

export const pool = new Proxy({} as Pool, {
  get(_t, prop) {
    const real = getPool() as unknown as Record<string | symbol, unknown>;
    const value = real[prop];
    return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(real) : value;
  },
}) as Pool;

export const db = drizzle(pool);

export function dbConfigured(): boolean {
  return configured;
}
