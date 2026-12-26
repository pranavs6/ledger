import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocationToken } from "../src/auth.ts";
import { addNote, createCase, listEvents } from "../src/cases.ts";
import { closeDb, row } from "../src/db.ts";
import { addGoal } from "../src/goals.ts";
import { addEntry } from "../src/journal.ts";
import { loadStatuses } from "../src/statuses.ts";
import { isoDate, startOfWeek, tzAbbr } from "../src/time.ts";
import { writtenElsewhere } from "../src/views/components.tsx";
import { inZone, validZone } from "../src/zone.ts";
import { req, reset, signedIn } from "./helpers.ts";

beforeEach(async () => {
  await reset();
  await loadStatuses();
});
afterEach(() => vi.useRealTimers());
afterAll(closeDb);

const withCookie = (cookie: string, tz: string) => `${cookie}; tz=${encodeURIComponent(tz)}`;

describe("present zone", () => {
  it("accepts real zones and rejects anything else", () => {
    expect(validZone("Asia/Kolkata")).toBe("Asia/Kolkata");
    expect(validZone("Europe/London")).toBe("Europe/London");
    expect(validZone("Mars/Olympus")).toBeUndefined();
    expect(validZone("../../etc/passwd")).toBeUndefined();
    expect(validZone("")).toBeUndefined();
    expect(validZone(42)).toBeUndefined();
  });

  it("renders in the cookie's zone and falls back to LEDGER_TZ, even signed out", async () => {
    const cookie = await signedIn();
    const india = await (await req("/", { cookie: withCookie(cookie, "Asia/Kolkata") })).text();
    expect(india).toContain('data-tz="Asia/Kolkata"');
    expect(india).toContain('src="/static/tz.js"');
    const junk = await (await req("/", { cookie: withCookie(cookie, "Nowhere/Land") })).text();
    expect(junk).toContain('data-tz="Europe/London"');
    const login = await (await req("/login", { cookie: "tz=Asia/Kolkata" })).text();
    expect(login).toContain('data-tz="Asia/Kolkata"');
  });

  it("puts a goal on the day it is where you are", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T23:30:00Z") });
    const london = await inZone("Europe/London", () => addGoal({ title: "Late in London" }));
    const india = await inZone("Asia/Kolkata", () => addGoal({ title: "Early in India" }));
    expect(london.day).toBe("2026-12-26");
    expect(india.day).toBe("2026-12-27");
    expect(inZone("Asia/Kolkata", () => startOfWeek())).toBe("2026-12-21");
    expect(inZone("Europe/London", () => isoDate())).toBe("2026-12-26");
  });

  it("uses the present zone for day boundaries in Postgres too", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-26T23:30:00Z") });
    const london = await inZone("Europe/London", () => row<{ d: string }>("SELECT (timestamptz '2026-12-26 23:30:00+00')::date::text AS d"));
    const india = await inZone("Asia/Kolkata", () => row<{ d: string }>("SELECT (timestamptz '2026-12-26 23:30:00+00')::date::text AS d"));
    expect([london?.d, india?.d]).toEqual(["2026-12-26", "2026-12-27"]);
  });
});

describe("recorded zone", () => {
  it("stores the present zone on everything written and leaves it empty without one", async () => {
    const k = await inZone("Asia/Kolkata", async () => {
      const kase = await createCase({ title: "Written in Bengaluru" });
      await addNote(kase.id, "first look");
      await addEntry({ body: "travel day" });
      await addGoal({ title: "Pack" });
      return kase;
    });
    expect((await row<{ recorded_tz: string }>("SELECT recorded_tz FROM cases WHERE id = $1", [k.id]))?.recorded_tz).toBe("Asia/Kolkata");
    expect((await listEvents(k.id)).map((e) => e.recorded_tz)).toEqual(["Asia/Kolkata", "Asia/Kolkata"]);
    expect((await row<{ recorded_tz: string }>("SELECT recorded_tz FROM notes"))?.recorded_tz).toBe("Asia/Kolkata");
    expect((await row<{ recorded_tz: string }>("SELECT recorded_tz FROM goals"))?.recorded_tz).toBe("Asia/Kolkata");
    const plain = await createCase({ title: "From a script" });
    expect((await row<{ recorded_tz: string | null }>("SELECT recorded_tz FROM cases WHERE id = $1", [plain.id]))?.recorded_tz).toBeNull();
  });

  it("takes an optional tz from the Shortcut and rejects a bad one", async () => {
    const token = await createLocationToken();
    const post = (body: object) =>
      req("/api/location", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", authorization: `Bearer ${token}` } });
    expect((await post({ place: "Office", event: "arrive", tz: "Asia/Kolkata" })).status).toBe(200);
    expect((await row<{ recorded_tz: string }>("SELECT recorded_tz FROM visits"))?.recorded_tz).toBe("Asia/Kolkata");
    const bad = await post({ place: "Office", event: "leave", tz: "Not/AZone" });
    expect(bad.status).toBe(400);
    expect((await post({ place: "Gym", event: "arrive" })).status).toBe(200);
  });
});

describe("written elsewhere hint", () => {
  const at = new Date("2026-12-26T09:30:00Z");

  it("shows the written time only when the offsets differ", () => {
    inZone("Europe/London", () => {
      expect(writtenElsewhere(at, "Asia/Kolkata")).toBe("3:00pm IST where written");
      expect(writtenElsewhere(at, "Europe/London")).toBe("");
      expect(writtenElsewhere(at, "Africa/Abidjan")).toBe("");
      expect(writtenElsewhere(at, null)).toBe("");
      expect(tzAbbr(at)).toBe("GMT");
    });
    inZone("Asia/Kolkata", () => {
      expect(writtenElsewhere(at, "Europe/London")).toBe("9:30am GMT where written");
      expect(writtenElsewhere(at, "Asia/Calcutta")).toBe("");
      expect(writtenElsewhere(new Date("2026-12-26T20:00:00Z"), "Europe/London")).toBe("26 Dec 8:00pm GMT where written");
    });
  });

  it("adds the hint to the chronology when viewed from another zone", async () => {
    const cookie = await signedIn();
    const k = await inZone("Asia/Kolkata", async () => {
      const kase = await createCase({ title: "Hinted" });
      await addNote(kase.id, "noted in India");
      return kase;
    });
    const fromLondon = await (await req(`/cases/${k.ref}`, { cookie: withCookie(cookie, "Europe/London") })).text();
    expect(fromLondon).toMatch(/IST where written/);
    const fromIndia = await (await req(`/cases/${k.ref}`, { cookie: withCookie(cookie, "Asia/Kolkata") })).text();
    expect(fromIndia).not.toContain("where written");
  });
});
