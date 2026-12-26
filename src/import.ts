import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { addEvent, type Case, createCase, listKinds } from "./cases.ts";
import { type Category, firstStatus, isPendingCategory } from "./statuses.ts";
import { exec, row, tx } from "./db.ts";
import { fmtDate, zonedTime } from "./time.ts";

export interface ImportResult {
  cases: number;
  events: number;
  places: number;
  visits: number;
  goals: number;
  notes: number;
  skipped: number;
  ignored: Record<string, number>;
}

interface OldTask {
  id: number;
  title: string;
  description: string;
  timeline: string;
  status_id: number;
  assigned_at: string | null;
  due_by: string | null;
  created_at: string;
}

interface OldStatus {
  id: number;
  name: string;
  is_closed: number;
}

interface OldEvent {
  task_id: number;
  from_status_id: number | null;
  to_status_id: number;
  at: string;
}

function copyForReading(file: string): { dir: string; copy: string } {
  if (!fs.existsSync(file)) throw new Error(`${file} does not exist`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-import-"));
  const copy = path.join(dir, "ledger.db");
  fs.copyFileSync(file, copy);
  for (const suffix of ["-wal", "-shm"]) {
    if (fs.existsSync(file + suffix)) fs.copyFileSync(file + suffix, copy + suffix);
  }
  return { dir, copy };
}

function mapStatus(s: OldStatus): Category {
  if (s.is_closed) return /drop|cancel|abandon/i.test(s.name) ? "dropped" : "closed";
  if (/^(yet to begin|to do|todo|in progress|doing)$/i.test(s.name.trim())) return "open";
  return "waiting";
}

function mapKind(domains: string[], kinds: Set<string>): string | undefined {
  const pick = (k: string) => (kinds.has(k) ? k : undefined);
  if (domains.some((d) => /debug|incident|bug/i.test(d))) return pick("debug");
  if (domains.some((d) => /review/i.test(d))) return pick("review");
  return pick("feature");
}

const asDate = (s: string) => new Date(s);

function openedAt(t: OldTask): Date {
  if (t.assigned_at && /^\d{4}-\d{2}-\d{2}$/.test(t.assigned_at)) {
    const [y, m, d] = t.assigned_at.split("-").map(Number);
    const created = asDate(t.created_at);
    const assigned = zonedTime(y, m, d, 9, 0);
    return assigned < created ? assigned : created;
  }
  return asDate(t.created_at);
}

export async function importSqlite(file: string): Promise<ImportResult> {
  const { dir, copy } = copyForReading(file);
  let old: import("node:sqlite").DatabaseSync | undefined;
  try {
    const { DatabaseSync } = await import("node:sqlite");
    old = new DatabaseSync(copy, { readOnly: true });
    const all = <T>(sql: string, ...params: (string | number)[]) => old!.prepare(sql).all(...params) as unknown as T[];
    const tables = new Set(all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((t) => t.name));
    const count = (t: string, where = "") =>
      tables.has(t) ? Number((old!.prepare(`SELECT count(*) AS n FROM ${t} ${where}`).get() as { n: number }).n) : 0;

    const result: ImportResult = {
      cases: 0,
      events: 0,
      places: 0,
      visits: 0,
      goals: 0,
      notes: 0,
      skipped: 0,
      ignored: {
        links: count("links", "WHERE deleted_at IS NULL"),
      },
    };

    const statuses = new Map(all<OldStatus>("SELECT id, name, is_closed FROM statuses").map((s) => [s.id, s]));
    const tasks = all<OldTask>(
      "SELECT id, title, description, timeline, status_id, assigned_at, due_by, created_at FROM tasks WHERE deleted_at IS NULL ORDER BY created_at, id",
    );
    const kinds = new Set((await listKinds()).map((k) => k.name));

    for (const t of tasks) {
      if (await row("SELECT 1 FROM imports WHERE source = 'task' AND source_id = $1", [t.id])) {
        result.skipped++;
        continue;
      }
      const domains = tables.has("task_domains")
        ? all<{ name: string }>(
            "SELECT d.name FROM task_domains td JOIN domains d ON d.id = td.domain_id WHERE td.task_id = ? ORDER BY d.sort_order",
            t.id,
          ).map((d) => d.name)
        : [];
      const events = all<OldEvent>("SELECT task_id, from_status_id, to_status_id, at FROM task_events WHERE task_id = ? ORDER BY at, id", t.id);
      const status = statuses.get(t.status_id);
      const finalCategory: Category = status ? mapStatus(status) : "open";
      const name = (id: number | null) => (id ? (statuses.get(id)?.name ?? "unknown") : "");

      await tx(async (c) => {
        const kase: Case = await createCase(
          {
            title: t.title.slice(0, 300) || `Task ${t.id}`,
            kind: mapKind(domains, kinds),
            opened_at: openedAt(t),
            status: await firstStatus(finalCategory, c),
          },
          c,
        );
        const details = [
          "Imported from the old ledger.",
          domains.length ? `Domains: ${domains.join(", ")}.` : "",
          t.timeline ? `Timeline: ${t.timeline}.` : "",
          t.due_by ? `Due by ${fmtDate(t.due_by)}.` : "",
        ].filter(Boolean);
        await addEvent(c, kase.id, "edit", details.join(" "), asDate(t.created_at));
        result.events++;
        if (t.description.trim()) {
          await exec("UPDATE cases SET summary = $2 WHERE id = $1", [kase.id, t.description.trim()], c);
        }
        let closedAt: Date | null = null;
        for (const e of events) {
          const at = asDate(e.at);
          const body = e.from_status_id
            ? `Status changed from ${name(e.from_status_id)} to ${name(e.to_status_id)}.`
            : `Status set to ${name(e.to_status_id)}.`;
          await addEvent(c, kase.id, "status", body, at);
          result.events++;
          if (statuses.get(e.to_status_id)?.is_closed) closedAt = at;
          else closedAt = null;
        }
        if (!isPendingCategory(finalCategory)) {
          await exec("UPDATE cases SET closed_at = $2 WHERE id = $1", [kase.id, closedAt ?? asDate(t.created_at)], c);
        }
        await exec("INSERT INTO imports (source, source_id, target_id) VALUES ('task', $1, $2)", [t.id, kase.id], c);
      });
      result.cases++;
    }

    if (tables.has("places") && tables.has("visits")) {
      const places = all<{ id: number; name: string }>("SELECT id, name FROM places WHERE deleted_at IS NULL ORDER BY id");
      for (const p of places) {
        const name = p.name.trim().slice(0, 80);
        if (!name) continue;
        let target = await row<{ id: number }>("SELECT id FROM places WHERE lower(name) = lower($1)", [name]);
        if (!target) {
          target = await row<{ id: number }>("INSERT INTO places (name) VALUES ($1) RETURNING id", [name]);
          result.places++;
        }
        const visits = all<{ id: number; entered_at: string; exited_at: string | null }>(
          "SELECT id, entered_at, exited_at FROM visits WHERE place_id = ? ORDER BY entered_at",
          p.id,
        );
        for (const v of visits) {
          if (await row("SELECT 1 FROM imports WHERE source = 'visit' AND source_id = $1", [v.id])) {
            result.skipped++;
            continue;
          }
          const arrived = asDate(v.entered_at);
          const left = v.exited_at ? asDate(v.exited_at) : arrived;
          await tx(async (c) => {
            const created = await row<{ id: number }>(
              "INSERT INTO visits (place_id, arrived_at, left_at) VALUES ($1, $2, $3) RETURNING id",
              [target!.id, arrived, left < arrived ? arrived : left],
              c,
            );
            await exec("INSERT INTO imports (source, source_id, target_id) VALUES ('visit', $1, $2)", [v.id, created!.id], c);
          });
          result.visits++;
        }
      }
    }
    const caseFor = async (taskId: number | null) =>
      taskId ? ((await row<{ target_id: number }>("SELECT target_id FROM imports WHERE source = 'task' AND source_id = $1", [taskId]))?.target_id ?? null) : null;

    if (tables.has("goals")) {
      const goals = all<{ id: number; goal_date: string; title: string; task_id: number | null; done_at: string | null; created_at: string }>(
        "SELECT id, goal_date, title, task_id, done_at, created_at FROM goals ORDER BY goal_date, id",
      );
      for (const g of goals) {
        if (await row("SELECT 1 FROM imports WHERE source = 'goal' AND source_id = $1", [g.id])) {
          result.skipped++;
          continue;
        }
        const title = g.title.replace(/\s+/g, " ").trim().slice(0, 300);
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(g.goal_date)) continue;
        const caseId = await caseFor(g.task_id);
        await tx(async (c) => {
          const created = await row<{ id: number }>(
            "INSERT INTO goals (day, title, case_id, done_at, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING id",
            [g.goal_date, title, caseId, g.done_at ? asDate(g.done_at) : null, asDate(g.created_at)],
            c,
          );
          await exec("INSERT INTO imports (source, source_id, target_id) VALUES ('goal', $1, $2)", [g.id, created!.id], c);
        });
        result.goals++;
      }
    }

    if (tables.has("journal_entries")) {
      const entries = all<{ id: number; entry_date: string; title: string; body: string; created_at: string; updated_at: string }>(
        "SELECT id, entry_date, title, body, created_at, updated_at FROM journal_entries WHERE deleted_at IS NULL ORDER BY entry_date, id",
      );
      for (const j of entries) {
        if (await row("SELECT 1 FROM imports WHERE source = 'journal' AND source_id = $1", [j.id])) {
          result.skipped++;
          continue;
        }
        const body = (j.body || j.title).trim().slice(0, 50_000);
        if (!body || !/^\d{4}-\d{2}-\d{2}$/.test(j.entry_date)) continue;
        await tx(async (c) => {
          const created = await row<{ id: number }>(
            "INSERT INTO notes (day, title, body, created_at, updated_at) VALUES ($1, $2, $3, $4, $5) RETURNING id",
            [j.entry_date, j.body ? j.title.trim().slice(0, 200) : "", body, asDate(j.created_at), asDate(j.updated_at)],
            c,
          );
          await exec("INSERT INTO imports (source, source_id, target_id) VALUES ('journal', $1, $2)", [j.id, created!.id], c);
        });
        result.notes++;
      }
    }
    return result;
  } finally {
    old?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
