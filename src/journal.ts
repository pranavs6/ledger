import { InputError, getCase } from "./cases.ts";
import { exec, row, rows } from "./db.ts";
import { prefixQuery } from "./search.ts";
import { isDate, isoDate } from "./time.ts";
import { presentZone } from "./zone.ts";

export interface Note {
  id: number;
  day: string;
  title: string;
  body: string;
  case_id: number | null;
  case_ref: string | null;
  case_title: string | null;
  created_at: Date;
  recorded_tz: string | null;
  updated_at: Date;
}

const COLUMNS = `n.id, n.day::text AS day, n.title, n.body, n.case_id, c.ref AS case_ref, c.title AS case_title, n.created_at, n.updated_at, n.recorded_tz`;
const FROM = "FROM notes n LEFT JOIN cases c ON c.id = n.case_id";

export interface NoteInput {
  title?: string;
  body?: string;
  day?: string;
  case_ref?: string;
}

interface Clean {
  title: string;
  body: string;
  day: string;
  caseId: number | null;
}

async function clean(input: NoteInput): Promise<Clean> {
  const title = (input.title ?? "").replace(/\s+/g, " ").trim();
  const body = (input.body ?? "").replace(/\r\n/g, "\n").trim();
  const day = (input.day ?? "").trim() || isoDate();
  if (title.length > 200) throw new InputError("title", "Title must be 200 characters or fewer");
  if (!body) throw new InputError("body", "Enter the note");
  if (body.length > 50_000) throw new InputError("body", "The note is too long");
  if (!isDate(day)) throw new InputError("day", "Enter a real date");
  let caseId: number | null = null;
  const ref = (input.case_ref ?? "").trim();
  if (ref) {
    const k = await getCase(ref);
    if (!k) throw new InputError("case_ref", "There is no case with that reference");
    caseId = k.id;
  }
  return { title, body, day, caseId };
}

export async function addEntry(input: NoteInput): Promise<Note> {
  const v = await clean(input);
  const r = await row<{ id: number }>("INSERT INTO notes (day, title, body, case_id, recorded_tz) VALUES ($1, $2, $3, $4, $5) RETURNING id", [
    v.day,
    v.title,
    v.body,
    v.caseId,
    presentZone(),
  ]);
  return (await getEntry(r!.id))!;
}

export async function updateEntry(id: number, input: NoteInput): Promise<boolean> {
  const v = await clean(input);
  return (
    (await exec("UPDATE notes SET day = $2, title = $3, body = $4, case_id = $5, updated_at = now() WHERE id = $1", [
      id,
      v.day,
      v.title,
      v.body,
      v.caseId,
    ])) > 0
  );
}

export const deleteEntry = async (id: number) => (await exec("DELETE FROM notes WHERE id = $1", [id])) > 0;

export const getEntry = (id: number) => row<Note>(`SELECT ${COLUMNS} ${FROM} WHERE n.id = $1`, [id]);

export const entriesOn = (day: string) => rows<Note>(`SELECT ${COLUMNS} ${FROM} WHERE n.day = $1 ORDER BY n.created_at, n.id`, [day]);

export const entriesForCase = (caseId: number) =>
  rows<Note>(`SELECT ${COLUMNS} ${FROM} WHERE n.case_id = $1 ORDER BY n.day DESC, n.id DESC`, [caseId]);

export async function listEntries(opts: { q?: string; limit?: number; offset?: number }): Promise<{ notes: Note[]; total: number }> {
  const q = (opts.q ?? "").trim().slice(0, 200);
  const params: unknown[] = [];
  let where = "";
  if (q) {
    params.push(q, prefixQuery(q));
    where = `WHERE n.search @@ (websearch_to_tsquery('english', $1) || CASE WHEN $2 = '' THEN ''::tsquery ELSE to_tsquery('simple', $2) END)`;
  }
  const total = (await row<{ n: number }>(`SELECT count(*)::int AS n FROM notes n ${where}`, params))!.n;
  const notes = await rows<Note>(
    `SELECT ${COLUMNS} ${FROM} ${where} ORDER BY n.day DESC, n.created_at DESC, n.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, Math.min(opts.limit ?? 20, 100), Math.max(opts.offset ?? 0, 0)],
  );
  return { notes, total };
}

export function excerpt(s: string, n = 160): string {
  const plain = s
    .replace(/```[\s\S]*?(```|$)/g, "\n(code)\n")
    .split("\n")
    .map((line) => line.replace(/^\s*([-*+>#]+|\d+\.)\s*/, "").replace(/[*`]|(^|\s)_+|_+(\s|$)/g, "$1$2").trim())
    .filter(Boolean)
    .join(" ");
  return plain.length > n ? `${plain.slice(0, n).trimEnd()}...` : plain;
}

export interface DayEvent {
  id: number;
  at: Date;
  type: "opened" | "note" | "status";
  body: string;
  recorded_tz: string | null;
  ref: string;
  title: string;
}

export const caseEventsOn = (day: string) =>
  rows<DayEvent>(
    `SELECT e.id, e.at, e.type, e.body, e.recorded_tz, c.ref, c.title FROM case_events e JOIN cases c ON c.id = e.case_id
     WHERE e.at >= $1::date AND e.at < $1::date + 1 AND e.type IN ('opened', 'note', 'status')
     ORDER BY e.at, e.id`,
    [day],
  );

export interface DayVisit {
  id: number;
  place: string;
  arrived_at: Date | null;
  left_at: Date | null;
  seconds: number;
}

export const visitsOn = (day: string) =>
  rows<DayVisit>(
    `SELECT v.id, p.name AS place, v.arrived_at, v.left_at,
       extract(epoch FROM least(coalesce(v.left_at, now()), $1::date + 1) - greatest(v.arrived_at, $1::date))::int AS seconds
     FROM visits v JOIN places p ON p.id = v.place_id
     WHERE v.arrived_at IS NOT NULL AND v.arrived_at < $1::date + 1 AND coalesce(v.left_at, now()) > $1::date
     ORDER BY v.arrived_at`,
    [day],
  );
