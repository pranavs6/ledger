import fs from "node:fs";
import path from "node:path";
import type pg from "pg";
import { FILES_DIR } from "./config.ts";
import { type Db, exec, row, rows, tx } from "./db.ts";
import { type LinkType, normaliseUrl, parseLink } from "./links.ts";
import { type Category, firstStatus, inCategory, isPendingCategory, PENDING } from "./statuses.ts";
import { fmtDate, isDate, isoDate, partsIn, zonedTime } from "./time.ts";
import { presentZone } from "./zone.ts";

export const TEXT_FIELDS = ["summary", "cause", "decision", "outcome"] as const;
export type TextField = (typeof TEXT_FIELDS)[number];
export const FIELD_NAMES: Record<string, string> = {
  title: "Title",
  kind: "Kind",
  requested_by: "Requested by",
  opened_at: "Opened",
  summary: "Summary",
  cause: "Cause",
  decision: "Decision",
  outcome: "Outcome",
};
export const EDITABLE = ["title", "kind", "requested_by", "opened_at", ...TEXT_FIELDS] as const;
export type Editable = (typeof EDITABLE)[number];
export const isEditable = (s: unknown): s is Editable => (EDITABLE as readonly unknown[]).includes(s);

export const MAX_TITLE = 300;
export const MAX_SHORT = 120;
export const MAX_TEXT = 50_000;

export interface Case {
  id: number;
  ref: string;
  title: string;
  kind: string | null;
  status: string;
  requested_by: string;
  opened_at: Date;
  closed_at: Date | null;
  summary: string;
  cause: string;
  decision: string;
  outcome: string;
  created_at: Date;
  last_activity_at: Date;
  recorded_tz?: string | null;
}

export type EventType = "opened" | "note" | "status" | "edit" | "link" | "attachment";

export interface CaseEvent {
  id: number;
  case_id: number;
  at: Date;
  type: EventType;
  body: string;
  recorded_tz: string | null;
}

export interface CaseLink {
  id: number;
  case_id: number;
  url: string;
  type: LinkType;
  label: string;
  created_at: Date;
}

export class InputError extends Error {
  constructor(
    public field: string,
    message: string,
  ) {
    super(message);
  }
}

const CASE_COLUMNS =
  "id, ref, title, kind, status, requested_by, opened_at, closed_at, summary, cause, decision, outcome, created_at, last_activity_at, recorded_tz";

export function formatRef(month: string, n: number): string {
  return `C-${month}-${String(n).padStart(2, "0")}`;
}

export function refMonth(d: Date): string {
  const day = isoDate(d);
  return day.slice(2, 4) + day.slice(5, 7);
}

export const REF_PATTERN = /^C-\d{4}-\d{2,}$/i;

export async function nextRef(client: Db, openedAt: Date): Promise<string> {
  const month = refMonth(openedAt);
  const r = await row<{ last: number }>(
    `INSERT INTO case_ref_counters (month, last) VALUES ($1, 1)
     ON CONFLICT (month) DO UPDATE SET last = case_ref_counters.last + 1 RETURNING last`,
    [month],
    client,
  );
  return formatRef(month, r!.last);
}

export async function addEvent(client: Db, caseId: number, type: EventType, body: string, at?: Date): Promise<CaseEvent> {
  const ev = await row<CaseEvent>(
    `INSERT INTO case_events (case_id, type, body, at, recorded_tz) VALUES ($1, $2, $3, coalesce($4, now()), $5)
     RETURNING id, case_id, at, type, body, recorded_tz`,
    [caseId, type, body, at ?? null, presentZone()],
    client,
  );
  await exec("UPDATE cases SET last_activity_at = greatest(last_activity_at, $2) WHERE id = $1", [caseId, ev!.at], client);
  return ev!;
}

function cleanTitle(title: string | undefined): string {
  const t = (title ?? "").replace(/\s+/g, " ").trim();
  if (!t) throw new InputError("title", "Enter a title");
  if (t.length > MAX_TITLE) throw new InputError("title", `Title must be ${MAX_TITLE} characters or fewer`);
  return t;
}

function cleanShort(field: string, value: string | undefined): string {
  const v = (value ?? "").replace(/\s+/g, " ").trim();
  if (v.length > MAX_SHORT) throw new InputError(field, `${FIELD_NAMES[field] ?? field} must be ${MAX_SHORT} characters or fewer`);
  return v;
}

function cleanText(field: string, value: string | undefined): string {
  const v = (value ?? "").replace(/\r\n/g, "\n").trim();
  if (v.length > MAX_TEXT) throw new InputError(field, `${FIELD_NAMES[field] ?? field} is too long`);
  return v;
}

async function checkKind(kind: string | undefined, client: Db): Promise<string | null> {
  if (!kind) return null;
  const k = await row<{ name: string }>("SELECT name FROM kinds WHERE name = $1", [kind], client);
  if (!k) throw new InputError("kind", "Choose a kind from the list");
  return k.name;
}

export interface NewCase {
  title?: string;
  kind?: string;
  requested_by?: string;
  note?: string;
  opened_at?: Date;
  status?: string;
}

export async function createCase(input: NewCase, client?: pg.PoolClient): Promise<Case> {
  const run = async (c: pg.PoolClient) => {
    const title = cleanTitle(input.title);
    const requestedBy = cleanShort("requested_by", input.requested_by);
    const note = cleanText("note", input.note);
    const kind = await checkKind(input.kind, c);
    const openedAt = input.opened_at ?? new Date();
    const status = input.status ?? (await firstStatus("open", c));
    if (!(await row("SELECT 1 FROM statuses WHERE name = $1", [status], c))) throw new InputError("status", "Choose a status");
    const ref = await nextRef(c, openedAt);
    const created = await row<Case>(
      `INSERT INTO cases (ref, title, kind, requested_by, opened_at, last_activity_at, status, recorded_tz)
       VALUES ($1, $2, $3, $4, $5, $5, $6, $7) RETURNING ${CASE_COLUMNS}`,
      [ref, title, kind, requestedBy, openedAt, status, presentZone()],
      c,
    );
    await addEvent(c, created!.id, "opened", requestedBy ? `Case opened. Requested by ${requestedBy}.` : "Case opened.", openedAt);
    if (note) await addEvent(c, created!.id, "note", note, openedAt);
    return (await row<Case>(`SELECT ${CASE_COLUMNS} FROM cases WHERE id = $1`, [created!.id], c))!;
  };
  return client ? run(client) : tx(run);
}

export const getCase = (ref: string) =>
  row<Case>(`SELECT ${CASE_COLUMNS} FROM cases WHERE upper(ref) = upper($1)`, [ref]);

export const getCaseById = (id: number) => row<Case>(`SELECT ${CASE_COLUMNS} FROM cases WHERE id = $1`, [id]);

export interface PendingCase extends Case {
  notes: number;
}

export const listPending = () =>
  rows<PendingCase>(
    `SELECT ${CASE_COLUMNS.split(", ").map((c) => `c.${c}`).join(", ")},
            (SELECT count(*)::int FROM case_events e WHERE e.case_id = c.id AND e.type = 'note') AS notes
     FROM cases c WHERE ${PENDING()} ORDER BY c.last_activity_at ASC, c.id ASC`,
  );

export const BOARD_CLOSED_DAYS = 14;

export interface BoardCase extends Case {
  goal_today: boolean;
}

export async function listBoard(kind?: string): Promise<{ cases: BoardCase[]; dropped: number; olderClosed: number }> {
  const params: unknown[] = [BOARD_CLOSED_DAYS];
  const kindSql = kind ? `AND c.kind = $2` : "";
  if (kind) params.push(kind);
  const cases = await rows<BoardCase>(
    `SELECT ${CASE_COLUMNS.split(", ").map((c) => `c.${c}`).join(", ")},
            EXISTS (SELECT 1 FROM goals g WHERE g.case_id = c.id AND g.day = current_date) AS goal_today
     FROM cases c
     WHERE (${PENDING()} OR (${inCategory("c.status", "closed")} AND c.closed_at >= now() - make_interval(days => $1))) ${kindSql}
     ORDER BY c.last_activity_at DESC, c.id DESC`,
    params,
  );
  const counts = await row<{ dropped: number; older: number }>(
    `SELECT count(*) FILTER (WHERE ${inCategory("c.status", "dropped")})::int AS dropped,
            count(*) FILTER (WHERE ${inCategory("c.status", "closed")} AND closed_at < now() - make_interval(days => $1))::int AS older
     FROM cases c WHERE true ${kindSql}`,
    params,
  );
  return { cases, dropped: counts?.dropped ?? 0, olderClosed: counts?.older ?? 0 };
}

export async function lastUsedKind(): Promise<string | undefined> {
  const r = await row<{ kind: string }>(
    `SELECT kind FROM (SELECT kind, created_at FROM cases WHERE kind IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1) x
     UNION ALL SELECT name FROM (SELECT name FROM kinds ORDER BY position, name LIMIT 1) k LIMIT 1`,
  );
  return r?.kind;
}

export const countClosedSince = async (since: string) =>
  (await row<{ n: number }>(`SELECT count(*)::int AS n FROM cases c WHERE ${inCategory("c.status", "closed")} AND closed_at >= $1::date`, [since]))?.n ?? 0;

export const listEvents = (caseId: number) =>
  rows<CaseEvent>("SELECT id, case_id, at, type, body, recorded_tz FROM case_events WHERE case_id = $1 ORDER BY at ASC, id ASC", [caseId]);

export const listLinks = (caseId: number) =>
  rows<CaseLink>("SELECT id, case_id, url, type, label, created_at FROM case_links WHERE case_id = $1 ORDER BY created_at, id", [caseId]);

export async function addNote(caseId: number, body: string | undefined, at?: Date): Promise<CaseEvent> {
  const text = cleanText("note", body);
  if (!text) throw new InputError("note", "Enter a note");
  if (at && at.getTime() > Date.now() + 5 * 60_000) throw new InputError("at", "The time must be in the past");
  return tx((c) => addEvent(c, caseId, "note", text, at));
}

export async function deleteNote(caseId: number, eventId: number): Promise<boolean> {
  return (await exec("DELETE FROM case_events WHERE id = $1 AND case_id = $2 AND type = 'note'", [eventId, caseId])) > 0;
}

export async function setStatus(caseId: number, status: string, at?: Date): Promise<boolean> {
  return tx(async (c) => {
    const next = await row<{ label: string; category: Category }>("SELECT label, category FROM statuses WHERE name = $1", [status], c);
    if (!next) throw new InputError("status", "Choose a status");
    const cur = await row<{ status: string; label: string }>(
      "SELECT c.status, s.label FROM cases c JOIN statuses s ON s.name = c.status WHERE c.id = $1 FOR UPDATE OF c",
      [caseId],
      c,
    );
    if (!cur || cur.status === status) return false;
    await exec(
      `UPDATE cases SET status = $2, closed_at = CASE WHEN $3 THEN coalesce($4, now()) ELSE NULL END WHERE id = $1`,
      [caseId, status, !isPendingCategory(next.category), at ?? null],
      c,
    );
    await addEvent(c, caseId, "status", `Status changed from ${cur.label} to ${next.label}.`, at);
    return true;
  });
}

function describeChange(field: Editable, before: string, after: string): string {
  const name = FIELD_NAMES[field];
  if ((TEXT_FIELDS as readonly string[]).includes(field)) {
    if (!after) return `${name} removed.`;
    return before ? `${name} updated.` : `${name} added.`;
  }
  if (!after) return `${name} cleared.`;
  if (!before) return `${name} set to ${after}.`;
  return `${name} changed from ${before} to ${after}.`;
}

export async function updateField(caseId: number, field: Editable, raw: string | undefined): Promise<boolean> {
  if (!isEditable(field)) throw new InputError("field", "That field cannot be changed");
  return tx(async (c) => {
    const cur = await row<Case>(`SELECT ${CASE_COLUMNS} FROM cases WHERE id = $1 FOR UPDATE`, [caseId], c);
    if (!cur) return false;
    let value: string | Date | null;
    let before: string;
    let after: string;
    if (field === "title") {
      value = cleanTitle(raw);
      before = cur.title;
      after = value;
    } else if (field === "kind") {
      value = await checkKind(raw, c);
      before = cur.kind ?? "";
      after = value ?? "";
    } else if (field === "requested_by") {
      value = cleanShort(field, raw);
      before = cur.requested_by;
      after = value;
    } else if (field === "opened_at") {
      const v = (raw ?? "").trim();
      if (!isDate(v)) throw new InputError("opened_at", "Enter a real date");
      if (v > isoDate()) throw new InputError("opened_at", "The date must be today or in the past");
      const [y, m, d] = v.split("-").map(Number);
      const keep = partsIn(cur.opened_at);
      const date = new Date(zonedTime(y, m, d, keep.h, keep.mi).getTime() + keep.s * 1000);
      value = date;
      before = fmtDate(cur.opened_at);
      after = fmtDate(date);
    } else {
      value = cleanText(field, raw);
      before = cur[field];
      after = value;
    }
    if (before === after) return false;
    await exec(`UPDATE cases SET ${field} = $2 WHERE id = $1`, [caseId, value], c);
    await addEvent(c, caseId, "edit", describeChange(field, before, after));
    return true;
  });
}

export async function addLink(caseId: number, rawUrl: string | undefined, rawLabel?: string): Promise<CaseLink> {
  const url = normaliseUrl(rawUrl ?? "");
  if (!url) throw new InputError("url", "Enter a web address, like https://github.com/owner/repo/pull/123");
  const label = cleanShort("label", rawLabel);
  const parsed = parseLink(url);
  return tx(async (c) => {
    const dup = await row<CaseLink>("SELECT id FROM case_links WHERE case_id = $1 AND url = $2", [caseId, url], c);
    if (dup) throw new InputError("url", "This link is already on the case");
    const link = await row<CaseLink>(
      `INSERT INTO case_links (case_id, url, type, label) VALUES ($1, $2, $3, $4)
       RETURNING id, case_id, url, type, label, created_at`,
      [caseId, url, parsed.type, label],
      c,
    );
    await addEvent(c, caseId, "link", `Link added: ${label || parsed.title}.`);
    return link!;
  });
}

export async function removeLink(caseId: number, linkId: number): Promise<boolean> {
  return tx(async (c) => {
    const link = await row<CaseLink>("DELETE FROM case_links WHERE id = $1 AND case_id = $2 RETURNING url, label", [linkId, caseId], c);
    if (!link) return false;
    await addEvent(c, caseId, "link", `Link removed: ${link.label || parseLink(link.url).title}.`);
    return true;
  });
}

export async function deleteCase(caseId: number): Promise<boolean> {
  const files = await rows<{ storage_key: string }>("SELECT storage_key FROM attachments WHERE case_id = $1", [caseId]);
  const n = await exec("DELETE FROM cases WHERE id = $1", [caseId]);
  for (const f of files) fs.rmSync(path.join(FILES_DIR, f.storage_key), { force: true });
  return n > 0;
}

export const requesters = async () =>
  (
    await rows<{ requested_by: string }>(
      `SELECT requested_by FROM cases WHERE requested_by <> '' GROUP BY requested_by ORDER BY max(last_activity_at) DESC LIMIT 50`,
    )
  ).map((r) => r.requested_by);

export interface Kind {
  name: string;
  position: number;
  cases: number;
}

export const listKinds = () =>
  rows<Kind>(
    `SELECT k.name, k.position, (SELECT count(*)::int FROM cases c WHERE c.kind = k.name) AS cases
     FROM kinds k ORDER BY k.position, k.name`,
  );

function cleanKind(name: string | undefined): string {
  const k = (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!k) throw new InputError("kind", "Enter a name for the kind");
  if (k.length > 30) throw new InputError("kind", "Kind must be 30 characters or fewer");
  return k;
}

export async function addKind(name: string | undefined): Promise<string> {
  const k = cleanKind(name);
  const n = await exec(
    "INSERT INTO kinds (name, position) SELECT $1, coalesce(max(position), 0) + 1 FROM kinds ON CONFLICT DO NOTHING",
    [k],
  );
  if (!n) throw new InputError("kind", "That kind already exists");
  return k;
}

export async function renameKind(from: string, to: string | undefined): Promise<string> {
  const k = cleanKind(to);
  if (k === from) return k;
  if (await row("SELECT 1 FROM kinds WHERE name = $1", [k])) throw new InputError("kind", "That kind already exists");
  const n = await exec("UPDATE kinds SET name = $2 WHERE name = $1", [from, k]);
  if (!n) throw new InputError("kind", "That kind no longer exists");
  return k;
}

export async function removeKind(name: string): Promise<boolean> {
  return tx(async (c) => {
    await exec("UPDATE cases SET kind = NULL WHERE kind = $1", [name], c);
    return (await exec("DELETE FROM kinds WHERE name = $1", [name], c)) > 0;
  });
}

export async function moveKind(name: string, by: -1 | 1): Promise<void> {
  await tx(async (c) => {
    const all = await rows<{ name: string }>("SELECT name FROM kinds ORDER BY position, name", [], c);
    const i = all.findIndex((k) => k.name === name);
    const j = i + by;
    if (i < 0 || j < 0 || j >= all.length) return;
    [all[i], all[j]] = [all[j], all[i]];
    for (const [pos, k] of all.entries()) await exec("UPDATE kinds SET position = $2 WHERE name = $1", [k.name, pos + 1], c);
  });
}
