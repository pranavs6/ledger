import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createCase, getCase, listBoard, setStatus } from "../src/cases.ts";
import { closeDb, exec } from "../src/db.ts";
import { addGoal, caseGoalToday, listEarlier, listGoals, moveGoal, setGoalDone } from "../src/goals.ts";
import { addEntry, entriesForCase, excerpt, listEntries } from "../src/journal.ts";
import { reportRef } from "../src/report.ts";
import { search, searchCount } from "../src/search.ts";
import { isoDate, shiftDays } from "../src/time.ts";
import { oldness } from "../src/views/caselist.tsx";
import { pageList } from "../src/views/components.tsx";
import { req, reset, signedIn } from "./helpers.ts";

let cookie = "";
beforeEach(async () => {
  await reset();
  cookie = await signedIn();
});
afterAll(closeDb);

const today = isoDate();

describe("goals", () => {
  it("adds goals for a day, ticks them and lists them in order", async () => {
    const a = await addGoal({ title: "  Review   the PR " });
    await addGoal({ title: "Standup notes" });
    expect(a.title).toBe("Review the PR");
    await setGoalDone(a.id, true);
    const goals = await listGoals(today);
    expect(goals.map((g) => [g.title, Boolean(g.done_at)])).toEqual([
      ["Review the PR", true],
      ["Standup notes", false],
    ]);
    await setGoalDone(a.id, false);
    expect((await listGoals(today))[0].done_at).toBeNull();
  });

  it("links a goal to a case by id or by a reference in the text", async () => {
    const k = await createCase({ title: "Gateway timeouts" });
    const byId = await addGoal({ caseId: k.id });
    expect(byId).toMatchObject({ title: "Gateway timeouts", case_ref: k.ref });
    const byRef = await addGoal({ title: `${k.ref.toLowerCase()}: write the outcome` });
    expect(byRef).toMatchObject({ title: "write the outcome", case_ref: k.ref });
    expect(await caseGoalToday(k.id)).toMatchObject({ id: byId.id });
  });

  it("rejects an empty goal", async () => {
    await expect(addGoal({ title: "   " })).rejects.toThrow("Enter a goal");
  });

  it("keeps unfinished goals from the last week under earlier until moved", async () => {
    const old = await addGoal({ title: "Old and open", day: shiftDays(today, -3) });
    const done = await addGoal({ title: "Old and done", day: shiftDays(today, -2) });
    await addGoal({ title: "Too old", day: shiftDays(today, -9) });
    await setGoalDone(done.id, true);
    expect((await listEarlier(today)).map((g) => g.title)).toEqual(["Old and open"]);
    expect(await listGoals(today)).toEqual([]);
    await moveGoal(old.id, today);
    expect(await listEarlier(today)).toEqual([]);
    expect((await listGoals(today)).map((g) => g.title)).toEqual(["Old and open"]);
  });

  it("ticks a goal through the form and through fetch", async () => {
    const g = await addGoal({ title: "Ship it" });
    const plain = await req(`/goals/${g.id}/done`, { form: { done: "1", next: "/#today" }, cookie });
    expect(plain.status).toBe(302);
    expect(plain.headers.get("location")).toBe("/#today");
    const json = await req(`/goals/${g.id}/done`, { form: { done: "0" }, cookie, headers: { accept: "application/json" } });
    expect(await json.json()).toEqual({ ok: true, done: false });
  });

  it("does not follow an outside next address", async () => {
    const res = await req("/goals", { form: { title: "x", next: "//evil.example" }, cookie });
    expect(res.headers.get("location")).toBe("/#today");
  });

  it("filters pending cases by status and kind together", async () => {
    await createCase({ title: "Open debug", kind: "debug" });
    const w = await createCase({ title: "Waiting review", kind: "review" });
    await setStatus(w.id, "waiting");
    const both = await (await req("/?status=waiting&kind=review", { cookie })).text();
    expect(both).toContain("Waiting review");
    expect(both).not.toContain("Open debug");
    const none = await (await req("/?status=waiting&kind=debug", { cookie })).text();
    expect(none).toContain("No pending cases match these filters.");
    expect(none).not.toContain("None.");
  });

  it("shows today's goals and earlier goals on the home page", async () => {
    const k = await createCase({ title: "Board case" });
    await addGoal({ title: "Morning goal" });
    await addGoal({ title: "Yesterday goal", day: shiftDays(today, -1) });
    const html = await (await req("/", { cookie })).text();
    expect(html).toContain("Morning goal");
    expect(html).toContain("From earlier (1)");
    expect(html).toContain("Board case");
    const casePage = await (await req(`/cases/${k.ref}`, { cookie })).text();
    expect(casePage).toContain("Add to today&#39;s goals");
    await req("/goals", { form: { case_id: String(k.id), next: `/cases/${k.ref}` }, cookie });
    expect(await (await req(`/cases/${k.ref}`, { cookie })).text()).toContain("On today&#39;s goals");
  });
});

describe("quick add", () => {
  it("sends an empty quick add to the full form without an error", async () => {
    const res = await req("/cases", { form: { title: "  " }, cookie });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/cases/new");
  });

  it("uses the last kind when the quick add has none", async () => {
    await createCase({ title: "Earlier", kind: "review" });
    const res = await req("/cases", { form: { title: "Quick" }, cookie });
    const k = await getCase(res.headers.get("location")!.split("/").pop()!);
    expect(k!.kind).toBe("review");
  });

  it("says new instead of just now ago", () => {
    const now = new Date();
    expect(oldness(now, now)).toBe("new");
    expect(oldness(new Date(now.getTime() - 3 * 86_400_000), now)).toBe("3 days old");
  });
});

describe("board", () => {
  it("shows pending cases and recent closures, and moves cards by form or JSON", async () => {
    const a = await createCase({ title: "Alpha" });
    const b = await createCase({ title: "Beta" });
    const old = await createCase({ title: "Old closed" });
    await setStatus(old.id, "closed", new Date(Date.now() - 30 * 86_400_000));
    const board = await listBoard();
    expect(board.cases.map((c) => c.title).sort()).toEqual(["Alpha", "Beta"]);
    expect(board.olderClosed).toBe(1);

    const moved = await req(`/cases/${a.ref}/status`, { form: { status: "waiting", next: "/board" }, cookie });
    expect(moved.headers.get("location")).toBe("/board");
    const json = await req(`/cases/${b.ref}/status`, {
      method: "POST",
      cookie,
      headers: { "content-type": "application/json", origin: "http://localhost" },
      body: JSON.stringify({ status: "closed" }),
    });
    expect(await json.json()).toEqual({ ok: true, status: "closed" });
    expect((await getCase(a.ref))!.status).toBe("waiting");
    expect((await getCase(b.ref))!.status).toBe("closed");
    const html = await (await req("/board", { cookie })).text();
    expect(html).toContain("1 closed earlier");
  });
});

describe("notes and days", () => {
  it("writes notes, links them to cases and finds them", async () => {
    const k = await createCase({ title: "Linked" });
    await addEntry({ body: "Standup: talked about **passes**", title: "Standup" });
    await addEntry({ body: "Kafka lag again", day: shiftDays(today, -1), case_ref: k.ref.toLowerCase() });
    await expect(addEntry({ body: "x", case_ref: "C-9999-99" })).rejects.toThrow("There is no case");
    await expect(addEntry({ body: "  " })).rejects.toThrow("Enter the note");
    expect((await entriesForCase(k.id)).map((n) => n.body)).toEqual(["Kafka lag again"]);
    const found = await listEntries({ q: "kafka" });
    expect(found.total).toBe(1);
    expect((await listEntries({})).notes.map((n) => n.title)).toEqual(["Standup", ""]);
  });

  it("shows goals, notes, case activity and visits on the day page", async () => {
    const k = await createCase({ title: "Busy day" });
    await addGoal({ title: "Day goal" });
    await addEntry({ body: "Day note body" });
    await exec("INSERT INTO places (name) VALUES ('Office')");
    await exec("INSERT INTO visits (place_id, arrived_at, left_at) VALUES (1, $1::date + time '09:00', $1::date + time '10:30')", [today]);
    const html = await (await req(`/day/${today}`, { cookie })).text();
    expect(html).toContain("Day goal");
    expect(html).toContain("Day note body");
    expect(html).toContain(k.ref);
    expect(html).toContain("Office");
    expect(html).toContain("1h 30m");
    expect((await req("/day/2026-02-30", { cookie })).status).toBe(404);
  });

  it("saves a note from the form and shows errors", async () => {
    const bad = await req("/notes", { form: { body: "", day: today }, cookie });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("Enter the note");
    const ok = await req("/notes", { form: { body: "Written", day: today, title: "", case_ref: "" }, cookie });
    expect(ok.headers.get("location")).toMatch(new RegExp(`^/day/${today}#n-\\d+$`));
  });

  it("turns Markdown into a plain excerpt", () => {
    expect(excerpt("## Plan\n- one\n```sql\nSELECT 1;\n```\nsnake_case stays")).toBe("Plan one (code) snake_case stays");
  });
});

describe("search paging", () => {
  it("counts every match and pages through them", async () => {
    for (let i = 0; i < 35; i++) await createCase({ title: `kafka lag ${i}` });
    await createCase({ title: "unrelated" });
    expect(await searchCount({ q: "kafka" })).toBe(35);
    expect(await searchCount({})).toBe(36);
    expect(await searchCount({ q: "kafka", status: "closed" })).toBe(0);
    const second = await search({ q: "kafka", limit: 30, offset: 30 });
    expect(second).toHaveLength(5);
    const html = await (await req("/search?q=kafka&page=2", { cookie })).text();
    expect(html).toContain("35 results");
    expect(html).toContain("showing 31 to 35");
    expect(html).toContain('aria-current="page"');
  });

  it("names reports after the week, month or range", () => {
    expect(reportRef("2026-12-21", "2026-12-27")).toBe("R-2612-W52");
    expect(reportRef("2026-12-21", "2026-12-23")).toBe("R-2612-W52");
    expect(reportRef("2026-11-01", "2026-11-30")).toBe("R-2611-M");
    expect(reportRef("2026-06-01", "2026-12-26")).toBe("R-260601-261226");
  });

  it("lists page numbers with gaps", () => {
    expect(pageList(1, 1)).toEqual([1]);
    expect(pageList(1, 5)).toEqual([1, 2, null, 5]);
    expect(pageList(5, 10)).toEqual([1, null, 4, 5, 6, null, 10]);
  });
});
