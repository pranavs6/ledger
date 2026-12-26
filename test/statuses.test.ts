import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createCase, getCase, InputError, listBoard, listEvents, listPending, setStatus } from "../src/cases.ts";
import { closeDb, MIGRATIONS_DIR } from "../src/db.ts";
import { disclosure } from "../src/report.ts";
import { search } from "../src/search.ts";
import { addStatus, listStatuses, loadStatuses, moveStatus, removeStatus, slug, updateStatus } from "../src/statuses.ts";
import { isoDate } from "../src/time.ts";
import { reset, req, signedIn } from "./helpers.ts";

beforeEach(async () => {
  await reset();
  await loadStatuses();
});
afterAll(closeDb);

describe("migration", () => {
  it("keeps the status of existing cases and turns the check into a foreign key", async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const sql = (f: string) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    try {
      await client.query("DROP SCHEMA IF EXISTS mig CASCADE; CREATE SCHEMA mig; SET search_path TO mig");
      await client.query(sql("001_init.sql"));
      await client.query(sql("002_goals_notes.sql"));
      await client.query(
        `INSERT INTO cases (ref, title, status, closed_at) VALUES
           ('C-2612-01', 'a', 'open', NULL), ('C-2612-02', 'b', 'waiting', NULL),
           ('C-2612-03', 'c', 'closed', now()), ('C-2612-04', 'd', 'dropped', now())`,
      );
      await client.query(sql("003_statuses.sql"));
      const cases = await client.query("SELECT c.ref, c.status, s.category FROM cases c JOIN statuses s ON s.name = c.status ORDER BY c.ref");
      expect(cases.rows.map((r) => [r.status, r.category])).toEqual([
        ["open", "open"],
        ["waiting", "waiting"],
        ["closed", "closed"],
        ["dropped", "dropped"],
      ]);
      await expect(client.query("INSERT INTO cases (ref, title, status) VALUES ('C-2612-05', 'e', 'nope')")).rejects.toThrow(/foreign key/);
      await client.query("UPDATE statuses SET name = 'paused' WHERE name = 'waiting'");
      expect((await client.query("SELECT status FROM cases WHERE ref = 'C-2612-02'")).rows[0].status).toBe("paused");
    } finally {
      await client.query("DROP SCHEMA IF EXISTS mig CASCADE");
      await client.end();
    }
  });
});

describe("statuses", () => {
  it("adds a status with a slug name and the next position", async () => {
    const s = await addStatus("In UAT", "waiting");
    expect(s).toMatchObject({ name: "in-uat", label: "In UAT", category: "waiting", position: 5 });
    expect(slug("  Ready / to ship! ")).toBe("ready-to-ship");
    await expect(addStatus("in uat", "open")).rejects.toThrow("That status already exists");
    await expect(addStatus("Later", "soon")).rejects.toThrow("Choose what the status counts as");
  });

  it("treats every open or waiting status as pending and every closed or dropped one as done", async () => {
    await addStatus("In review", "open");
    await addStatus("Shipped", "closed");
    const a = await createCase({ title: "Review me", status: "in-review" });
    const b = await createCase({ title: "Shipped one" });
    await setStatus(b.id, "shipped");
    expect((await listPending()).map((k) => k.ref)).toEqual([a.ref]);
    const board = await listBoard();
    expect(board.cases.map((k) => k.ref).sort()).toEqual([a.ref, b.ref].sort());
    expect((await search({ status: "pending" })).map((k) => k.ref)).toEqual([a.ref]);
    expect((await search({ status: "is:closed" })).map((k) => k.ref)).toEqual([b.ref]);
    const today = isoDate(new Date());
    const d = await disclosure(today, today);
    expect(d.closed.map((k) => [k.ref, k.status_label])).toEqual([[b.ref, "Shipped"]]);
    expect(d.open.map((k) => k.ref)).toEqual([a.ref]);
  });

  it("sets closed_at when a case moves to a done status and clears it when it comes back", async () => {
    await addStatus("In UAT", "waiting");
    const k = await createCase({ title: "Lifecycle" });
    await setStatus(k.id, "in-uat");
    expect((await getCase(k.ref))?.closed_at).toBeNull();
    await setStatus(k.id, "dropped");
    expect((await getCase(k.ref))?.closed_at).toBeInstanceOf(Date);
    await setStatus(k.id, "open");
    expect((await getCase(k.ref))?.closed_at).toBeNull();
    expect((await listEvents(k.id)).filter((e) => e.type === "status").map((e) => e.body)).toEqual([
      "Status changed from Open to In UAT.",
      "Status changed from In UAT to Dropped.",
      "Status changed from Dropped to Open.",
    ]);
    await expect(setStatus(k.id, "nope")).rejects.toThrow(InputError);
  });

  it("moves closed_at with the cases when a status changes category", async () => {
    await addStatus("Parked", "waiting");
    const k = await createCase({ title: "Parked one" });
    await setStatus(k.id, "parked");
    await updateStatus("parked", "Parked", "dropped");
    expect((await getCase(k.ref))?.closed_at).toBeInstanceOf(Date);
    await updateStatus("parked", "On hold", "waiting");
    expect((await getCase(k.ref))?.closed_at).toBeNull();
    expect((await listStatuses()).find((s) => s.name === "parked")?.label).toBe("On hold");
  });

  it("refuses to delete a status in use and keeps one open and one closed status", async () => {
    const k = await createCase({ title: "Busy" });
    await createCase({ title: "Busy too" });
    await expect(removeStatus("open")).rejects.toThrow("2 cases use Open. Move them to another status first");
    await setStatus(k.id, "waiting");
    await expect(removeStatus("closed")).rejects.toThrow("Keep at least one status that counts as closed");
    await expect(updateStatus("closed", "Closed", "dropped")).rejects.toThrow("Keep at least one status that counts as closed");
    await addStatus("Done", "closed");
    expect((await removeStatus("closed"))?.label).toBe("Closed");
    expect((await listStatuses()).map((s) => s.name)).toEqual(["open", "waiting", "dropped", "done"]);
    await moveStatus("done", -1);
    expect((await listStatuses()).map((s) => s.name)).toEqual(["open", "waiting", "done", "dropped"]);
  });

  it("drives the case page buttons, Today chips and settings from the table", async () => {
    const cookie = await signedIn();
    await addStatus("In review", "open");
    const k = await createCase({ title: "Buttons" });
    await createCase({ title: "Reviewing", status: "in-review" });
    const page = await (await req(`/cases/${k.ref}`, { cookie })).text();
    expect(page).toMatch(/value="in-review"[^>]*>\s*In review/);
    expect(page).not.toMatch(/name="status" value="open"/);
    const today = await (await req("/", { cookie })).text();
    expect(today).toContain("In review");
    expect(today).not.toContain(">Waiting<");
    const res = await req("/settings/statuses/remove", { cookie, form: { name: "in-review" } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("1 case uses In review. Move it to another status first");
    const added = await req("/settings/statuses", { cookie, form: { status: "In UAT", category: "waiting" } });
    expect(added.status).toBe(302);
    const settings = await (await req("/settings", { cookie })).text();
    expect(settings).toContain('value="In UAT"');
  });
});
