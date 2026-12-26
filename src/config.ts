import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

if (!process.env.VITEST) {
  try {
    process.loadEnvFile(path.join(ROOT, ".env"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function timeZone(): string {
  const tz = process.env.LEDGER_TZ || process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz });
  } catch {
    throw new Error(`LEDGER_TZ: ${tz} is not a time zone`);
  }
  return tz;
}

export const TZ = timeZone();
process.env.TZ = TZ;

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://localhost:5432/ledger_dev";
export const LISTEN_HOST = process.env.LEDGER_LISTEN_HOST ?? "127.0.0.1";
export const PORT = Number(process.env.LEDGER_PORT ?? 6969);
export const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", ...list(process.env.LEDGER_ALLOWED_HOSTS)]);
export const TRUSTED_PROXIES = list(process.env.LEDGER_TRUSTED_PROXIES);
export const COOKIE_SECURE = process.env.LEDGER_COOKIE_SECURE === "true";
export const FILES_DIR = path.resolve(ROOT, process.env.LEDGER_FILES_DIR ?? "data/files");
export const MAX_UPLOAD_BYTES = Number(process.env.LEDGER_MAX_UPLOAD_MB ?? 15) * 1024 * 1024;
export const PUBLIC_URL = process.env.LEDGER_PUBLIC_URL ?? "";
