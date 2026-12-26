import { InputError, REF_PATTERN, getCase, getCaseById } from "./cases.ts";
import { exec, row, rows } from "./db.ts";
import { isDate, isoDate, shiftDays } from "./time.ts";
import { presentZone } from "./zone.ts";

export interface Goal {
  id: number;
  day: string;
  title: string;
  case_id: number | null;
  case_ref: string | null;
  case_title: string | null;
  done_at: Date | null;
}

const COLUMNS = `g.id, g.day::text AS day, g.title, g.case_id, c.ref AS case_ref, c.title AS case_title, g.done_at`;
const FROM = "FROM goals g LEFT JOIN cases c ON c.id = g.case_id";

export const EARLIER_DAYS = 7;

export const listGoals = (day: string) => rows<Goal>(`SELECT ${COLUMNS} ${FROM} WHERE g.day = $1 ORDER BY g.id`, [day]);

export const listEarlier = (today: string = isoDate()) =>
  rows<Goal>(
    `SELECT ${COLUMNS} ${FROM} WHERE g.day >= $1 AND g.day < $2 AND g.done_at IS NULL ORDER BY g.day DESC, g.id`,
    [shiftDays(today, -EARLIER_DAYS), today],
  );

export const getGoal = (id: number) => row<Goal>(`SELECT ${COLUMNS} ${FROM} WHERE g.id = $1`, [id]);

export interface NewGoal {
  title?: string;
  caseId?: number;
  day?: string;
}

const REF_IN_TEXT = /\bC-\d{4}-\d{2,}\b/i;

export async function addGoal(input: NewGoal): Promise<Goal> {
  const day = input.day ?? isoDate();
  if (!isDate(day)) throw new InputError("goal", "Enter a real date");
  let title = (input.title ?? "").replace(/\s+/g, " ").trim();
  let caseId = input.caseId;
  if (caseId) {
    const k = await getCaseById(caseId);
    if (!k) throw new InputError("goal", "That case no longer exists");
    if (!title) title = k.title;
  } else {
    const m = REF_IN_TEXT.exec(title);
    if (m && REF_PATTERN.test(m[0])) {
      const k = await getCase(m[0]);
      if (k) {
        caseId = k.id;
        const rest = title.replace(m[0], "").replace(/^[\s:,-]+|[\s:,-]+$/g, "");
        title = rest || k.title;
      }
    }
  }
  if (!title) throw new InputError("goal", "Enter a goal");
  if (title.length > 300) throw new InputError("goal", "Goal must be 300 characters or fewer");
  const g = await row<{ id: number }>("INSERT INTO goals (day, title, case_id, recorded_tz) VALUES ($1, $2, $3, $4) RETURNING id", [
    day,
    title,
    caseId ?? null,
    presentZone(),
  ]);
  return (await getGoal(g!.id))!;
}

export async function setGoalDone(id: number, done: boolean): Promise<boolean> {
  return (await exec(`UPDATE goals SET done_at = CASE WHEN $2 THEN coalesce(done_at, now()) ELSE NULL END WHERE id = $1`, [id, done])) > 0;
}

export async function moveGoal(id: number, day: string = isoDate()): Promise<boolean> {
  if (!isDate(day)) return false;
  return (await exec("UPDATE goals SET day = $2 WHERE id = $1", [id, day])) > 0;
}

export async function deleteGoal(id: number): Promise<boolean> {
  return (await exec("DELETE FROM goals WHERE id = $1", [id])) > 0;
}

export const caseGoalToday = (caseId: number, day: string = isoDate()) =>
  row<Goal>(`SELECT ${COLUMNS} ${FROM} WHERE g.case_id = $1 AND g.day = $2 ORDER BY g.id LIMIT 1`, [caseId, day]);

export interface DaySummary {
  day: string;
  goals: number;
  done: number;
  notes: number;
  events: number;
}

export async function daySummaries(from: string, to: string): Promise<Map<string, DaySummary>> {
  const list = await rows<DaySummary>(
    `WITH days AS (SELECT d::date AS day FROM generate_series($1::date, $2::date, interval '1 day') d)
     SELECT d.day::text AS day,
       (SELECT count(*)::int FROM goals g WHERE g.day = d.day) AS goals,
       (SELECT count(*)::int FROM goals g WHERE g.day = d.day AND g.done_at IS NOT NULL) AS done,
       (SELECT count(*)::int FROM notes n WHERE n.day = d.day) AS notes,
       (SELECT count(*)::int FROM case_events e WHERE e.at >= d.day AND e.at < d.day + 1 AND e.type IN ('note', 'status', 'opened')) AS events
     FROM days d`,
    [from, to],
  );
  return new Map(list.map((s) => [s.day, s]));
}
