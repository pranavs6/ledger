import crypto from "node:crypto";
import { promisify } from "node:util";
import { exec, row, rows } from "./db.ts";

const scrypt = promisify(crypto.scrypt) as (
  pw: string,
  salt: Buffer,
  len: number,
  opts: crypto.ScryptOptions,
) => Promise<Buffer>;

export const SESSION_DAYS = 30;
export const MAX_FAILURES = 10;
export const LOCKOUT_MINUTES = 15;
export const MIN_PASSWORD = 8;

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, KEYLEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function checkPassword(stored: string, password: string): Promise<boolean> {
  const [algo, n, r, p, salt, key] = stored.split("$");
  if (algo !== "scrypt" || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(expected, actual);
}

let decoy: Promise<string> | undefined;

export function validatePassword(password: string): string | undefined {
  if (password.length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters`;
}

export function validUsername(name: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,31}$/i.test(name);
}

export interface Account {
  username: string;
  location_token_created_at: Date | null;
  created_at: Date;
}

export const getAccount = () =>
  row<Account>("SELECT username, location_token_created_at, created_at FROM account WHERE id = 1");

export async function setAccount(username: string, password: string): Promise<void> {
  if (!validUsername(username)) throw new Error("Username must be 1 to 32 letters, digits, '.', '_' or '-'");
  const problem = validatePassword(password);
  if (problem) throw new Error(problem);
  const hash = await hashPassword(password);
  await exec(
    `INSERT INTO account (id, username, pw_hash) VALUES (1, $1, $2)
     ON CONFLICT (id) DO UPDATE SET username = EXCLUDED.username, pw_hash = EXCLUDED.pw_hash`,
    [username, hash],
  );
  await revokeSessions();
}

export async function changePassword(current: string, next: string, keepHash: string): Promise<"wrong" | "ok"> {
  const acc = await row<{ pw_hash: string }>("SELECT pw_hash FROM account WHERE id = 1");
  if (!acc || !(await checkPassword(acc.pw_hash, current))) return "wrong";
  await exec("UPDATE account SET pw_hash = $1 WHERE id = 1", [await hashPassword(next)]);
  await endOtherSessions(keepHash);
  return "ok";
}

export async function lockedOut(ip: string): Promise<boolean> {
  await exec("DELETE FROM login_failures WHERE at < now() - make_interval(mins => $1)", [LOCKOUT_MINUTES]);
  const r = await row<{ n: number }>(
    "SELECT count(*)::int AS n FROM login_failures WHERE ip = $1 AND at >= now() - make_interval(mins => $2)",
    [ip, LOCKOUT_MINUTES],
  );
  return (r?.n ?? 0) >= MAX_FAILURES;
}

export const clearLockouts = () => exec("DELETE FROM login_failures");

export async function verifyLogin(username: string, password: string, ip: string): Promise<boolean> {
  const acc = await row<{ username: string; pw_hash: string }>("SELECT username, pw_hash FROM account WHERE id = 1");
  const match = acc && acc.username.toLowerCase() === username.toLowerCase();
  const stored = match ? acc.pw_hash : await (decoy ??= hashPassword("_no_such_user_"));
  const ok = await checkPassword(stored, password);
  if (match && ok) {
    await exec("DELETE FROM login_failures WHERE ip = $1", [ip]);
    return true;
  }
  await exec("INSERT INTO login_failures (ip) VALUES ($1)", [ip]);
  return false;
}

export async function createSession(userAgent = ""): Promise<{ token: string; expires: Date }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await exec("INSERT INTO sessions (token_hash, expires_at, user_agent) VALUES ($1, $2, $3)", [
    sha256(token),
    expires,
    userAgent.slice(0, 300),
  ]);
  return { token, expires };
}

export async function sessionHash(token: string | undefined): Promise<string | undefined> {
  if (!token) return;
  const hash = sha256(token);
  const r = await row<{ token_hash: string }>("SELECT token_hash FROM sessions WHERE token_hash = $1 AND expires_at > now()", [hash]);
  return r?.token_hash;
}

export const endSession = (token: string) => exec("DELETE FROM sessions WHERE token_hash = $1", [sha256(token)]);

export const endOtherSessions = (keepHash: string) => exec("DELETE FROM sessions WHERE token_hash <> $1", [keepHash]);

export const revokeSessions = () => exec("DELETE FROM sessions");

export const countSessions = async () =>
  (await row<{ n: number }>("SELECT count(*)::int AS n FROM sessions WHERE expires_at > now()"))?.n ?? 0;

export async function createLocationToken(): Promise<string> {
  const token = crypto.randomBytes(24).toString("base64url");
  const n = await exec("UPDATE account SET location_token_hash = $1, location_token_created_at = now() WHERE id = 1", [sha256(token)]);
  if (!n) throw new Error("Set a password with `ledger passwd` first");
  return token;
}

export async function revokeLocationToken(): Promise<void> {
  await exec("UPDATE account SET location_token_hash = NULL, location_token_created_at = NULL WHERE id = 1");
}

export async function checkLocationToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const acc = await row<{ location_token_hash: string | null }>("SELECT location_token_hash FROM account WHERE id = 1");
  if (!acc?.location_token_hash) return false;
  return crypto.timingSafeEqual(Buffer.from(sha256(token)), Buffer.from(acc.location_token_hash));
}

export const sessionsList = () =>
  rows<{ token_hash: string; created_at: Date; user_agent: string | null }>(
    "SELECT token_hash, created_at, user_agent FROM sessions WHERE expires_at > now() ORDER BY created_at DESC",
  );
