import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  addKind,
  addLink,
  addNote,
  createCase,
  deleteCase,
  deleteNote,
  formatRef,
  getCase,
  InputError,
  listEvents,
  listKinds,
  listLinks,
  listPending,
  removeKind,
  removeLink,
  renameKind,
  setStatus,
  updateField,
} from "../src/cases.ts";
import { closeDb } from "../src/db.ts";
import { reset } from "./helpers.ts";

beforeEach(reset);
afterAll(closeDb);

describe("references", () => {
  it("formats year, month and a two digit sequence", () => {
    expect(formatRef("2612", 7)).toBe("C-2612-07");
    expect(formatRef("2701", 123)).toBe("C-2701-123");
  });

  it("counts within the month the case was opened and restarts each month", async () => {
    const a = await createCase({ title: "One", opened_at: new Date(2026, 11, 3) });
    const b = await createCase({ title: "Two", opened_at: new Date(2026, 11, 20) });
    const c = await createCase({ title: "Three", opened_at: new Date(2027, 0, 2) });
    const d = await createCase({ title: "Four", opened_at: new Date(2026, 10, 30) });
    expect([a.ref, b.ref, c.ref, d.ref]).toEqual(["C-2612-01", "C-2612-02", "C-2701-01", "C-2611-01"]);
  });

  it("stays unique when cases are created at the same time", async () => {
    const when = new Date(2026, 11, 25);
    const made = await Promise.all(Array.from({ length: 12 }, (_, i) => createCase({ title: `Case ${i}`, opened_at: when })));
    expect(new Set(made.map((m) => m.ref)).size).toBe(12);
  });

  it("finds a case by reference in any case", async () => {
    const k = await createCase({ title: "Find me", opened_at: new Date(2026, 5, 1) });
    expect((await getCase(k.ref.toLowerCase()))?.id).toBe(k.id);
  });
});

describe("creating cases", () => {
  it("needs only a title", async () => {
    const k = await createCase({ title: "  Duplicate   tickets  " });
    expect(k.title).toBe("Duplicate tickets");
    expect(k.status).toBe("open");
    expect(k.kind).toBeNull();
    const events = await listEvents(k.id);
    expect(events.map((e) => e.type)).toEqual(["opened"]);
  });

  it("rejects an empty title and an unknown kind", async () => {
    await expect(createCase({ title: "  " })).rejects.toMatchObject({ field: "title" });
    await expect(createCase({ title: "x", kind: "nope" })).rejects.toBeInstanceOf(InputError);
  });

  it("records who asked and the first note", async () => {
    const k = await createCase({ title: "Fare cap", kind: "review", requested_by: "Meera", note: "PR is up" });
    const events = await listEvents(k.id);
    expect(events[0].body).toBe("Case opened. Requested by Meera.");
    expect(events[1]).toMatchObject({ type: "note", body: "PR is up" });
  });
});

describe("chronology", () => {
  it("logs status changes and sets and clears closed_at", async () => {
    const k = await createCase({ title: "Status" });
    expect(await setStatus(k.id, "waiting")).toBe(true);
    expect(await setStatus(k.id, "waiting")).toBe(false);
    await setStatus(k.id, "closed");
    expect((await getCase(k.ref))?.closed_at).toBeInstanceOf(Date);
    await setStatus(k.id, "open");
    expect((await getCase(k.ref))?.closed_at).toBeNull();
    const bodies = (await listEvents(k.id)).filter((e) => e.type === "status").map((e) => e.body);
    expect(bodies).toEqual([
      "Status changed from Open to Waiting.",
      "Status changed from Waiting to Closed.",
      "Status changed from Closed to Open.",
    ]);
  });

  it("logs field edits and skips no-op edits", async () => {
    const k = await createCase({ title: "Fields" });
    await updateField(k.id, "requested_by", "Ravi");
    await updateField(k.id, "requested_by", "Ravi (ops)");
    expect(await updateField(k.id, "requested_by", "Ravi (ops)")).toBe(false);
    await updateField(k.id, "kind", "debug");
    await updateField(k.id, "cause", "Retry gave up after three tries");
    await updateField(k.id, "cause", "Retry gave up");
    await updateField(k.id, "title", "Fields renamed");
    await updateField(k.id, "opened_at", "2026-06-02");
    const edits = (await listEvents(k.id)).filter((e) => e.type === "edit").map((e) => e.body);
    expect(edits).toEqual([
      "Requested by set to Ravi.",
      "Requested by changed from Ravi to Ravi (ops).",
      "Kind set to debug.",
      "Cause added.",
      "Cause updated.",
      "Title changed from Fields to Fields renamed.",
      expect.stringMatching(/^Opened changed from .* to 2 June 2026\.$/),
    ]);
    const after = await getCase(k.ref);
    expect(after).toMatchObject({ title: "Fields renamed", kind: "debug", cause: "Retry gave up" });
    expect(after!.ref).toBe(k.ref);
  });

  it("rejects bad dates and future dates", async () => {
    const k = await createCase({ title: "Dates" });
    await expect(updateField(k.id, "opened_at", "2026-02-30")).rejects.toBeInstanceOf(InputError);
    await expect(updateField(k.id, "opened_at", "2999-01-01")).rejects.toBeInstanceOf(InputError);
  });

  it("adds backdated notes in time order and bumps last activity", async () => {
    const k = await createCase({ title: "Notes", opened_at: new Date(2026, 11, 1, 9) });
    await addNote(k.id, "later");
    await addNote(k.id, "earlier", new Date(2026, 11, 1, 10));
    const notes = (await listEvents(k.id)).filter((e) => e.type === "note").map((e) => e.body);
    expect(notes).toEqual(["earlier", "later"]);
    await expect(addNote(k.id, "   ")).rejects.toMatchObject({ field: "note" });
    const fresh = await getCase(k.ref);
    expect(fresh!.last_activity_at.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it("deletes notes but not system entries", async () => {
    const k = await createCase({ title: "Delete" });
    const n = await addNote(k.id, "oops");
    const opened = (await listEvents(k.id))[0];
    expect(await deleteNote(k.id, opened.id)).toBe(false);
    expect(await deleteNote(k.id, n.id)).toBe(true);
  });
});

describe("links", () => {
  it("detects the type, refuses duplicates and logs adds and removals", async () => {
    const k = await createCase({ title: "Links" });
    const l = await addLink(k.id, "github.com/acme/rider-app/pull/1842");
    expect(l).toMatchObject({ type: "pr", url: "https://github.com/acme/rider-app/pull/1842" });
    await expect(addLink(k.id, "https://github.com/acme/rider-app/pull/1842")).rejects.toMatchObject({ field: "url" });
    await expect(addLink(k.id, "javascript:alert(1)")).rejects.toMatchObject({ field: "url" });
    await addLink(k.id, "https://grafana.example.internal/d/abc/eta-accuracy", "ETA panel");
    expect((await listLinks(k.id)).map((x) => x.type)).toEqual(["pr", "grafana"]);
    await removeLink(k.id, l.id);
    const bodies = (await listEvents(k.id)).filter((e) => e.type === "link").map((e) => e.body);
    expect(bodies).toEqual(["Link added: acme/rider-app #1842.", "Link added: ETA panel.", "Link removed: acme/rider-app #1842."]);
  });
});

describe("pending list", () => {
  it("lists open and waiting cases, oldest activity first", async () => {
    const a = await createCase({ title: "A", opened_at: new Date(2026, 11, 1) });
    const b = await createCase({ title: "B", opened_at: new Date(2026, 11, 2) });
    const c = await createCase({ title: "C", opened_at: new Date(2026, 11, 3) });
    await setStatus(c.id, "closed");
    await addNote(a.id, "touch");
    await setStatus(b.id, "waiting");
    const pending = await listPending();
    expect(pending.map((p) => [p.title, p.status])).toEqual([
      ["A", "open"],
      ["B", "waiting"],
    ]);
  });

  it("deletes a case and everything in it", async () => {
    const k = await createCase({ title: "Gone", note: "x" });
    await addLink(k.id, "https://example.com/a");
    expect(await deleteCase(k.id)).toBe(true);
    expect(await getCase(k.ref)).toBeUndefined();
  });
});

describe("kinds", () => {
  it("adds, renames with cascade and removes", async () => {
    const k = await createCase({ title: "Kinds", kind: "ops" });
    expect(await addKind("Incident")).toBe("incident");
    await expect(addKind("incident")).rejects.toBeInstanceOf(InputError);
    await renameKind("ops", "infra");
    expect((await getCase(k.ref))?.kind).toBe("infra");
    await removeKind("infra");
    expect((await getCase(k.ref))?.kind).toBeNull();
    expect((await listKinds()).map((x) => x.name)).toEqual(["debug", "review", "feature", "release", "personal", "incident"]);
  });
});
