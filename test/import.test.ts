import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getCase, listEvents } from "../src/cases.ts";
import { closeDb, rows } from "../src/db.ts";
import { importSqlite } from "../src/import.ts";
import { reset } from "./helpers.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-old-"));
const file = path.join(dir, "ledger.db");
const sha = (f: string) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

beforeAll(async () => {
  await reset();
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE statuses (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, colour TEXT, sort_order INTEGER, is_closed INTEGER, archived_at TEXT);
    CREATE TABLE domains (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, colour TEXT, sort_order INTEGER, archived_at TEXT);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, description TEXT, domain_id INTEGER, timeline TEXT, status_id INTEGER,
      board_position REAL, assigned_at TEXT, due_by TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE task_events (id INTEGER PRIMARY KEY, task_id INTEGER, from_status_id INTEGER, to_status_id INTEGER, at TEXT);
    CREATE TABLE task_domains (task_id INTEGER, domain_id INTEGER);
    CREATE TABLE goals (id INTEGER PRIMARY KEY, user_id INTEGER, goal_date TEXT, title TEXT, task_id INTEGER, done_at TEXT, carried_from TEXT, created_at TEXT);
    CREATE TABLE journal_entries (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, body TEXT, entry_date TEXT, created_at TEXT, updated_at TEXT, deleted_at TEXT);
    CREATE TABLE places (id INTEGER PRIMARY KEY, user_id INTEGER, name TEXT, created_at TEXT, deleted_at TEXT);
    CREATE TABLE visits (id INTEGER PRIMARY KEY, place_id INTEGER, entered_at TEXT, exited_at TEXT, source TEXT);
    INSERT INTO statuses VALUES (1, 1, 'Yet to begin', 'grey', 0, 0, NULL), (2, 1, 'In progress', 'blue', 1, 0, NULL),
      (3, 1, 'In review', 'purple', 2, 0, NULL), (5, 1, 'Done', 'green', 4, 1, NULL), (6, 1, 'Dropped', 'red', 5, 1, NULL);
    INSERT INTO domains VALUES (1, 1, 'App', 'blue', 0, NULL), (5, 1, 'Debugging', 'red', 4, NULL);
    INSERT INTO tasks VALUES
      (1, 1, 'Route Pass Backend', 'Backend for route passes', NULL, '', 3, 0, '2026-09-15', '2026-10-29', '2026-09-27T16:34:31.619Z', '2026-09-27T16:34:31.619Z', NULL),
      (2, 1, 'GIMS DB Optimisation', '', NULL, 'By today', 5, 0, '2026-10-26', NULL, '2026-10-26T05:32:43.877Z', '2026-10-26T05:32:43.877Z', NULL),
      (3, 1, 'Deleted task', '', NULL, '', 1, 0, NULL, NULL, '2026-10-01T10:00:00.000Z', '2026-10-01T10:00:00.000Z', '2026-10-02T10:00:00.000Z');
    INSERT INTO task_events VALUES (1, 1, NULL, 2, '2026-09-27T16:34:31.619Z'), (2, 1, 2, 3, '2026-10-29T08:34:37.840Z'),
      (3, 2, NULL, 1, '2026-10-26T05:32:43.877Z'), (4, 2, 1, 5, '2026-10-29T08:34:19.546Z');
    INSERT INTO task_domains VALUES (1, 1), (2, 5);
    INSERT INTO goals VALUES (1, 1, '2026-10-29', 'Finish route pass PR', 1, '2026-10-29T08:34:29.481Z', NULL, '2026-10-26T05:44:07.891Z'),
      (2, 1, '2026-10-16', 'Merge depot PR', NULL, NULL, NULL, '2026-10-16T10:17:37.763Z');
    INSERT INTO journal_entries VALUES (1, 1, 'Standup', 'Talked about passes', '2026-10-20', '2026-10-20T09:00:00.000Z', '2026-10-20T09:00:00.000Z', NULL),
      (2, 1, 'Gone', 'deleted', '2026-10-21', '2026-10-21T09:00:00.000Z', '2026-10-21T09:00:00.000Z', '2026-10-22T09:00:00.000Z');
    INSERT INTO places VALUES (1, 1, 'Office', '2026-09-27T18:23:48.276Z', NULL);
    INSERT INTO visits VALUES (1, 1, '2026-10-01T04:00:00.000Z', '2026-10-01T12:30:00.000Z', 'helper');
  `);
  db.close();
});
afterAll(async () => {
  fs.rmSync(dir, { recursive: true, force: true });
  await closeDb();
});

describe("import", () => {
  it("moves tasks into cases with their history and never touches the old file", async () => {
    const before = sha(file);
    const r = await importSqlite(file);
    expect(sha(file)).toBe(before);
    expect(r).toMatchObject({ cases: 2, places: 1, visits: 1, goals: 2, notes: 1, skipped: 0 });
    const goals = await rows<{ day: string; title: string; ref: string | null; done: boolean }>(
      "SELECT g.day::text AS day, g.title, c.ref, g.done_at IS NOT NULL AS done FROM goals g LEFT JOIN cases c ON c.id = g.case_id ORDER BY g.day",
    );
    expect(goals).toEqual([
      { day: "2026-10-16", title: "Merge depot PR", ref: null, done: false },
      { day: "2026-10-29", title: "Finish route pass PR", ref: "C-2609-01", done: true },
    ]);
    expect(await rows("SELECT day::text AS day, title, body FROM notes")).toEqual([{ day: "2026-10-20", title: "Standup", body: "Talked about passes" }]);

    const cases = await rows<{ ref: string; title: string; kind: string; status: string; summary: string }>(
      "SELECT ref, title, kind, status, summary FROM cases ORDER BY ref",
    );
    expect(cases).toEqual([
      { ref: "C-2609-01", title: "Route Pass Backend", kind: "feature", status: "waiting", summary: "Backend for route passes" },
      { ref: "C-2610-01", title: "GIMS DB Optimisation", kind: "debug", status: "closed", summary: "" },
    ]);
    const closed = await getCase("C-2610-01");
    expect(closed!.closed_at?.toISOString()).toBe("2026-10-29T08:34:19.546Z");
    const events = await listEvents((await getCase("C-2609-01"))!.id);
    expect(events.map((e) => e.body)).toEqual(
      expect.arrayContaining([
        "Status set to In progress.",
        "Status changed from In progress to In review.",
        expect.stringContaining("Due by 29 October 2026."),
      ]),
    );
  });

  it("skips what it has already imported", async () => {
    const r = await importSqlite(file);
    expect(r).toMatchObject({ cases: 0, visits: 0, goals: 0, notes: 0, skipped: 6 });
  });

  it("fails clearly when the file is missing", async () => {
    await expect(importSqlite(path.join(dir, "missing.db"))).rejects.toThrow(/does not exist/);
  });
});
