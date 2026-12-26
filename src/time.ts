import { zone } from "./zone.ts";

const MONTHS = "January February March April May June July August September October November December".split(" ");
const WEEKDAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");

type When = Date | string | null | undefined;

export interface Parts {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

export function partsIn(at: Date, tz: string = zone()): Parts {
  const out: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(at)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return { y: out.year, m: out.month, d: out.day, h: out.hour % 24, mi: out.minute, s: out.second };
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

function cal(d: Exclude<When, null | undefined>, tz?: string): Parts {
  if (typeof d === "string" && DATE_ONLY.test(d)) {
    const [y, m, dd] = d.split("-").map(Number);
    return { y, m, d: dd, h: 0, mi: 0, s: 0 };
  }
  return partsIn(d instanceof Date ? d : new Date(d), tz);
}

export function offsetMinutes(at: Date, tz: string = zone()): number {
  const p = partsIn(at, tz);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

export function zonedTime(y: number, m: number, d: number, h = 0, mi = 0, tz: string = zone()): Date {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const first = guess - offsetMinutes(new Date(guess), tz) * 60_000;
  return new Date(guess - offsetMinutes(new Date(first), tz) * 60_000);
}

const abbrs = new Map<string, string>();

export function tzAbbr(at: Date = new Date(), tz: string = zone()): string {
  const key = `${tz}|${offsetMinutes(at, tz)}`;
  const hit = abbrs.get(key);
  if (hit) return hit;
  let found = "";
  for (const locale of ["en-GB", "en-IN", "en-US", "en-AU"]) {
    const name = new Intl.DateTimeFormat(locale, { timeZone: tz, timeZoneName: "short" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
    if (!found) found = name;
    if (name && !/^(GMT|UTC)[+-]/.test(name)) {
      found = name;
      break;
    }
  }
  abbrs.set(key, found);
  return found;
}

export function fmtDate(d: When, tz?: string): string {
  if (!d) return "";
  const x = cal(d, tz);
  return `${x.d} ${MONTHS[x.m - 1]} ${x.y}`;
}

export function fmtShortDate(d: When, tz?: string): string {
  if (!d) return "";
  const x = cal(d, tz);
  return `${x.d} ${MONTHS[x.m - 1].slice(0, 3)} ${x.y}`;
}

export function fmtDayMonth(d: When, tz?: string): string {
  if (!d) return "";
  const x = cal(d, tz);
  return `${x.d} ${MONTHS[x.m - 1].slice(0, 3)}`;
}

export function fmtTime(d: When, tz?: string): string {
  if (!d) return "";
  const { h, mi } = cal(d, tz);
  if (mi === 0 && h === 12) return "midday";
  if (mi === 0 && h === 0) return "midnight";
  return `${h % 12 || 12}:${pad(mi)}${h < 12 ? "am" : "pm"}`;
}

export const fmtDateTime = (d: When, tz?: string) => (d ? `${fmtDate(d, tz)} at ${fmtTime(d, tz)}` : "");

export function isoDate(d: Date = new Date(), tz?: string): string {
  const x = partsIn(d, tz);
  return ymd(x.y, x.m, x.d);
}

export function localInput(d: Date, tz?: string): string {
  const x = partsIn(d, tz);
  return `${ymd(x.y, x.m, x.d)}T${pad(x.h)}:${pad(x.mi)}`;
}

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_ONLY.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export function parseLocal(s: string, tz?: string): Date | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(s);
  if (!m || !isDate(m[1])) return;
  const [y, mo, d] = m[1].split("-").map(Number);
  const h = Number(m[2]);
  const mi = Number(m[3]);
  if (h > 23 || mi > 59) return;
  return zonedTime(y, mo, d, h, mi, tz);
}

export function shiftDays(date: string, by: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + by));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function shiftMonths(date: string, by: number): string {
  const [y, m] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + by, 1));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, 1);
}

export function monthEnd(date: string): string {
  return shiftDays(shiftMonths(date, 1), -1);
}

export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  return weekday(y, m, d);
}

export function startOfDay(date: string, tz?: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return zonedTime(y, m, d, 0, 0, tz);
}

export function startOfWeek(d: Date = new Date()): string {
  const today = isoDate(d);
  return shiftDays(today, -((weekdayOf(today) + 6) % 7));
}

export function age(from: Date, to: Date = new Date()): string {
  const mins = Math.max(0, Math.floor((to.getTime() - from.getTime()) / 60_000));
  if (mins < 60) return mins <= 1 ? "just now" : `${mins} minutes`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? "1 day" : `${days} days`;
  const weeks = Math.floor(days / 7);
  if (days < 60) return weeks === 1 ? "1 week" : `${weeks} weeks`;
  const months = Math.floor(days / 30);
  return `${months} months`;
}

export function ago(from: Date, to: Date = new Date()): string {
  const a = age(from, to);
  return a === "just now" ? a : `${a} ago`;
}

export function fmtHours(seconds: number): string {
  const mins = Math.round(seconds / 60);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${String(m).padStart(2, "0")}m` : `${h}h`;
}

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function fmtDay(d: When, tz?: string): string {
  if (!d) return "";
  const x = cal(d, tz);
  const thisYear = partsIn(new Date(), tz).y;
  return `${WEEKDAYS[weekday(x.y, x.m, x.d)]} ${x.d} ${MONTHS[x.m - 1]}${x.y === thisYear ? "" : ` ${x.y}`}`;
}

export function fmtDayShort(d: When, tz?: string): string {
  if (!d) return "";
  const x = cal(d, tz);
  return `${WEEKDAYS[weekday(x.y, x.m, x.d)].slice(0, 3)} ${x.d} ${MONTHS[x.m - 1].slice(0, 3)}`;
}

export const monthName = (y: number, m: number) => `${MONTHS[m - 1]} ${y}`;
