import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The environment as started, before .env, for install-launchd to copy. */
export const SHELL_ENV: Readonly<Record<string, string | undefined>> = { ...process.env };

// Settings can live in .env next to package.json (see .env.example). A
// variable already set in the environment wins. Tests ignore the file.
if (!process.env.VITEST) {
  try {
    process.loadEnvFile(path.join(ROOT, ".env"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

export const DATA_DIR =
  process.env.LEDGER_DATA ?? path.join(os.homedir(), "Library", "Application Support", "ledger");
export const DB_PATH = process.env.LEDGER_DB ?? path.join(DATA_DIR, "ledger.db");

export const HOST = process.env.LEDGER_HOST ?? "127.0.0.1";
export const PORT = Number(process.env.LEDGER_PORT ?? 4545);

export const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);
export const isLoopback = (host: string) => LOOPBACK.has(host);

// Public addresses that forward to this server, such as an ngrok tunnel:
// LEDGER_PUBLIC_ORIGINS="https://name.ngrok-free.app", comma separated.
// Their Host is accepted alongside loopback, and their pages may post.
export const PUBLIC_ORIGINS = (process.env.LEDGER_PUBLIC_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    try {
      return new URL(s).origin;
    } catch {
      throw new Error(`LEDGER_PUBLIC_ORIGINS: ${s} is not a URL like https://name.ngrok-free.app`);
    }
  });
