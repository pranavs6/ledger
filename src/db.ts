import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { DATABASE_URL, ROOT, TZ } from "./config.ts";
import { zone } from "./zone.ts";

export type Db = pg.Pool | pg.PoolClient;

let pool: pg.Pool | undefined;
const zones = new WeakMap<pg.PoolClient, string>();

async function ensureZone(client: pg.PoolClient): Promise<void> {
  const z = zone();
  if (zones.get(client) === z) return;
  try {
    await client.query("SELECT set_config('TimeZone', $1, false)", [z]);
    zones.set(client, z);
  } catch {
    await client.query("SELECT set_config('TimeZone', $1, false)", [TZ]);
    zones.set(client, TZ);
  }
}

async function query(sql: string, params: unknown[], on: Db): Promise<pg.QueryResult> {
  if (!(on instanceof pg.Pool)) return on.query(sql, params);
  const client = await on.connect();
  try {
    await ensureZone(client);
    return await client.query(sql, params);
  } finally {
    client.release();
  }
}

export function db(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: DATABASE_URL, max: 8, options: `-c timezone=${TZ}` });
    pool.on("error", (err) => console.error("postgres:", err.message));
    pool.on("connect", (client) => zones.set(client, TZ));
  }
  return pool;
}

export async function closeDb(): Promise<void> {
  const p = pool;
  pool = undefined;
  await p?.end();
}

export async function rows<T>(sql: string, params: unknown[] = [], on: Db = db()): Promise<T[]> {
  const res = await query(sql, params, on);
  return res.rows as T[];
}

export async function row<T>(sql: string, params: unknown[] = [], on: Db = db()): Promise<T | undefined> {
  const res = await query(sql, params, on);
  return res.rows[0] as T | undefined;
}

export async function exec(sql: string, params: unknown[] = [], on: Db = db()): Promise<number> {
  const res = await query(sql, params, on);
  return res.rowCount ?? 0;
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db().connect();
  try {
    await ensureZone(client);
    await client.query("BEGIN");
    const out = await fn(client);
    await client.query("COMMIT");
    return out;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}

export const MIGRATIONS_DIR = path.join(ROOT, "migrations");

export async function migrate(): Promise<string[]> {
  return tx(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(7105)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    const done = new Set((await rows<{ version: string }>("SELECT version FROM schema_migrations", [], client)).map((r) => r.version));
    const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const applied: string[] = [];
    for (const file of files) {
      const version = file.replace(/\.sql$/, "");
      if (done.has(version)) continue;
      await client.query(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
      applied.push(version);
    }
    return applied;
  });
}
