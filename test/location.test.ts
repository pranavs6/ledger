import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createLocationToken } from "../src/auth.ts";
import { closeDb, rows } from "../src/db.ts";
import { currentVisit, endVisit, parseEvent, recordLocation, renamePlace, weeklyHours } from "../src/location.ts";
import { req, reset } from "./helpers.ts";

beforeEach(reset);
afterAll(closeDb);

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
const visits = () =>
  rows<{ place: string; arrived_at: Date | null; left_at: Date | null }>(
    "SELECT p.name AS place, v.arrived_at, v.left_at FROM visits v JOIN places p ON p.id = v.place_id ORDER BY v.id",
  );

describe("pairing", () => {
  it("pairs an arrival with the next departure", async () => {
    await recordLocation("Office", "arrive", at(14, 9));
    const r = await recordLocation("office", "leave", at(14, 18, 30));
    expect(r.place.name).toBe("Office");
    expect(await visits()).toEqual([{ place: "Office", arrived_at: at(14, 9), left_at: at(14, 18, 30) }]);
  });

  it("ignores a repeated event within two minutes", async () => {
    await recordLocation("Office", "arrive", at(14, 9));
    const dup = await recordLocation("Office", "arrive", at(14, 9, 1));
    expect(dup.duplicate).toBe(true);
    expect(await visits()).toHaveLength(1);
  });

  it("keeps one open visit when arriving twice", async () => {
    await recordLocation("Office", "arrive", at(14, 9));
    await recordLocation("Office", "arrive", at(14, 13));
    expect(await visits()).toEqual([{ place: "Office", arrived_at: at(14, 9), left_at: null }]);
  });

  it("closes the visit elsewhere when arriving at a new place", async () => {
    await recordLocation("Office", "arrive", at(14, 9));
    await recordLocation("Home", "arrive", at(14, 19));
    expect(await visits()).toEqual([
      { place: "Office", arrived_at: at(14, 9), left_at: at(14, 19) },
      { place: "Home", arrived_at: at(14, 19), left_at: null },
    ]);
    expect((await currentVisit())?.place).toBe("Home");
  });

  it("records a departure with no arrival as an orphan", async () => {
    await recordLocation("Gym", "leave", at(14, 8));
    expect(await visits()).toEqual([{ place: "Gym", arrived_at: null, left_at: at(14, 8) }]);
  });

  it("rejects bad input", async () => {
    await expect(recordLocation("  ", "arrive")).rejects.toMatchObject({ field: "place" });
    await expect(recordLocation("Office", "arrive", new Date(Date.now() + 3_600_000))).rejects.toMatchObject({ field: "at" });
    expect(parseEvent("Arrived")).toBe("arrive");
    expect(parseEvent("exit")).toBe("leave");
    expect(() => parseEvent("teleport")).toThrow();
  });

  it("ends a visit by hand and refuses times before arrival", async () => {
    const r = await recordLocation("Office", "arrive", at(14, 9));
    await expect(endVisit(r.visit!.id, at(14, 8))).rejects.toMatchObject({ field: "left_at" });
    expect(await endVisit(r.visit!.id, at(14, 17))).toBe(true);
    expect(await endVisit(r.visit!.id, at(14, 18))).toBe(false);
  });

  it("merges places on rename", async () => {
    await recordLocation("Ofice", "arrive", at(14, 9));
    await recordLocation("Office", "arrive", at(15, 9));
    const typo = (await rows<{ id: number }>("SELECT id FROM places WHERE name = 'Ofice'"))[0];
    expect(await renamePlace(typo.id, "office")).toBe("merged");
    expect(new Set((await visits()).map((v) => v.place))).toEqual(new Set(["Office"]));
  });
});

describe("weekly hours", () => {
  it("splits a visit across the Monday boundary", async () => {
    const now = new Date();
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) - 7);
    await recordLocation("Home", "arrive", new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 1, 22));
    await recordLocation("Home", "leave", new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 3));
    const hours = await weeklyHours(3);
    const byWeek = hours.map((h) => [h.week.getTime() === monday.getTime() ? "later" : "earlier", h.place, Math.round(h.seconds / 3600)]);
    expect(byWeek).toEqual([
      ["later", "Home", 3],
      ["earlier", "Home", 2],
    ]);
  });
});

describe("POST /api/location", () => {
  it("needs the bearer token", async () => {
    const res = await req("/api/location", { method: "POST", body: JSON.stringify({ place: "Office", event: "arrive" }), headers: { "content-type": "application/json" } });
    expect(res.status).toBe(401);
    await createLocationToken();
    const wrong = await req("/api/location", {
      method: "POST",
      body: JSON.stringify({ place: "Office", event: "arrive" }),
      headers: { "content-type": "application/json", authorization: "Bearer nope" },
    });
    expect(wrong.status).toBe(401);
  });

  it("records arrivals and departures from the Shortcut", async () => {
    const token = await createLocationToken();
    const post = (body: unknown) =>
      req("/api/location", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json", authorization: `Bearer ${token}`, origin: "null" },
      });
    const a = await post({ place: "Office", event: "arrive", at: at(14, 9).toISOString() });
    expect(a.status).toBe(200);
    expect(await a.json()).toMatchObject({ ok: true, place: "Office", event: "arrive", duplicate: false });
    const l = await post({ place: "Office", event: "leave", at: at(14, 18).toISOString() });
    expect((await l.json()).visit.left_at).toBe(at(14, 18).toISOString());
    const bad = await post({ place: "Office", event: "wander" });
    expect(bad.status).toBe(400);
  });

  it("stops accepting a replaced token", async () => {
    const first = await createLocationToken();
    await createLocationToken();
    const res = await req("/api/location", {
      method: "POST",
      body: JSON.stringify({ place: "Office", event: "arrive" }),
      headers: { "content-type": "application/json", authorization: `Bearer ${first}` },
    });
    expect(res.status).toBe(401);
  });
});
