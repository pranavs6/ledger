import type { Case, CaseLink } from "./cases.ts";
import { rows } from "./db.ts";
import { type Category, isPendingCategory } from "./statuses.ts";
import { isoDate, monthEnd, shiftDays, shiftMonths, startOfWeek, weekdayOf } from "./time.ts";

export interface ReportCase extends Case {
  category: Category;
  status_label: string;
  notes: number;
  links: CaseLink[];
}

export interface ReportGroup {
  kind: string | null;
  cases: ReportCase[];
}

export interface Preset {
  id: string;
  label: string;
  from: string;
  to: string;
}

export function presets(today: Date = new Date()): Preset[] {
  const t = isoDate(today);
  const week = startOfWeek(today);
  const monthStart = shiftMonths(t, 0);
  const lastMonthStart = shiftMonths(t, -1);
  const lastMonthEnd = shiftDays(monthStart, -1);
  return [
    { id: "this-week", label: "This week", from: week, to: t },
    { id: "last-week", label: "Last week", from: shiftDays(week, -7), to: shiftDays(week, -1) },
    { id: "this-month", label: "This month", from: monthStart, to: t },
    { id: "last-month", label: "Last month", from: lastMonthStart, to: lastMonthEnd },
    { id: "since-june", label: "Since 1 June 2026", from: "2026-06-01", to: t },
  ];
}

export async function report(from: string, to: string): Promise<ReportGroup[]> {
  const cases = await rows<ReportCase>(
    `SELECT c.id, c.ref, c.title, c.kind, c.status, c.requested_by, c.opened_at, c.closed_at, c.summary, c.cause,
            c.decision, c.outcome, c.created_at, c.last_activity_at, s.category, s.label AS status_label,
            (SELECT count(*)::int FROM case_events e WHERE e.case_id = c.id AND e.type = 'note'
               AND e.at >= $1::date AND e.at < $2::date + 1) AS notes,
            coalesce((SELECT json_agg(json_build_object('id', l.id, 'url', l.url, 'type', l.type, 'label', l.label) ORDER BY l.created_at)
               FROM case_links l WHERE l.case_id = c.id), '[]') AS links
     FROM cases c
     JOIN statuses s ON s.name = c.status
     LEFT JOIN kinds k ON k.name = c.kind
     WHERE (c.opened_at >= $1::date AND c.opened_at < $2::date + 1)
        OR (c.closed_at >= $1::date AND c.closed_at < $2::date + 1)
        OR EXISTS (SELECT 1 FROM case_events e WHERE e.case_id = c.id AND e.at >= $1::date AND e.at < $2::date + 1)
     ORDER BY k.position NULLS LAST, c.kind NULLS LAST,
              CASE s.category WHEN 'closed' THEN 0 WHEN 'open' THEN 1 WHEN 'waiting' THEN 2 ELSE 3 END, s.position, c.opened_at`,
    [from, to],
  );
  const groups: ReportGroup[] = [];
  for (const c of cases) {
    const last = groups.at(-1);
    if (last && last.kind === c.kind) last.cases.push(c);
    else groups.push({ kind: c.kind, cases: [c] });
  }
  return groups;
}

export interface PeriodLink {
  id: number;
  url: string;
  type: CaseLink["type"];
  label: string;
  created_at: Date;
  ref: string;
  case_title: string;
}

export interface PeriodGoal {
  day: string;
  title: string;
  done: boolean;
  ref: string | null;
}

export interface PeriodNote {
  id: number;
  day: string;
  title: string;
  body: string;
  ref: string | null;
}

export interface PlaceHours {
  place: string;
  seconds: number;
  visits: number;
}

export interface Disclosure {
  worked: ReportCase[];
  closed: ReportCase[];
  open: ReportCase[];
  notes: number;
  links: PeriodLink[];
  goals: PeriodGoal[];
  journal: PeriodNote[];
  places: PlaceHours[];
}

export async function disclosure(from: string, to: string): Promise<Disclosure> {
  const worked = (await report(from, to)).flatMap((g) => g.cases);
  const inRange = (d: Date | null) => Boolean(d && isoDate(d) >= from && isoDate(d) <= to);
  const closed = worked
    .filter((c) => !isPendingCategory(c.category) && inRange(c.closed_at))
    .sort((a, b) => a.closed_at!.getTime() - b.closed_at!.getTime());
  const shut = new Set(closed.map((c) => c.id));
  const open = worked
    .filter((c) => !shut.has(c.id) && (isPendingCategory(c.category) || (c.closed_at && isoDate(c.closed_at) > to)))
    .sort((a, b) => b.last_activity_at.getTime() - a.last_activity_at.getTime());
  const [links, goals, journal, places] = await Promise.all([
    rows<PeriodLink>(
      `SELECT l.id, l.url, l.type, l.label, l.created_at, c.ref, c.title AS case_title
       FROM case_links l JOIN cases c ON c.id = l.case_id
       WHERE l.created_at >= $1::date AND l.created_at < $2::date + 1 ORDER BY l.url`,
      [from, to],
    ),
    rows<PeriodGoal>(
      `SELECT g.day::text AS day, g.title, g.done_at IS NOT NULL AS done, c.ref
       FROM goals g LEFT JOIN cases c ON c.id = g.case_id WHERE g.day BETWEEN $1::date AND $2::date ORDER BY g.day, g.id`,
      [from, to],
    ),
    rows<PeriodNote>(
      `SELECT n.id, n.day::text AS day, n.title, n.body, c.ref
       FROM notes n LEFT JOIN cases c ON c.id = n.case_id WHERE n.day BETWEEN $1::date AND $2::date ORDER BY n.day, n.id`,
      [from, to],
    ),
    rows<PlaceHours>(
      `SELECT p.name AS place, count(*)::int AS visits,
         sum(extract(epoch FROM least(coalesce(v.left_at, now()), $2::date + 1) - greatest(v.arrived_at, $1::date)))::int AS seconds
       FROM visits v JOIN places p ON p.id = v.place_id
       WHERE v.arrived_at IS NOT NULL AND v.arrived_at < $2::date + 1 AND coalesce(v.left_at, now()) > $1::date
       GROUP BY p.name ORDER BY seconds DESC`,
      [from, to],
    ),
  ]);
  return { worked, closed, open, notes: worked.reduce((n, c) => n + c.notes, 0), links, goals, journal, places };
}

function isoWeek(date: string): [number, number] {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(t.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((t.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return [t.getUTCFullYear(), week];
}

export function reportRef(from: string, to: string): string {
  const yymm = (s: string) => s.slice(2, 4) + s.slice(5, 7);
  const compact = (s: string) => s.slice(2).replaceAll("-", "");
  const d = Number(from.slice(8, 10));
  const monday = weekdayOf(from) === 1;
  if (monday && to >= from && to <= shiftDays(from, 6)) {
    const [, week] = isoWeek(from);
    return `R-${yymm(from)}-W${String(week).padStart(2, "0")}`;
  }
  const end = monthEnd(from);
  if (d === 1 && (to === end || (to.slice(0, 7) === from.slice(0, 7) && to < end))) return `R-${yymm(from)}-M`;
  return `R-${compact(from)}-${compact(to)}`;
}
