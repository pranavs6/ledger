import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLink, addNote, createCase, setStatus, updateField } from "../src/cases.ts";
import { closeDb } from "../src/db.ts";
import { HL_START, prefixQuery, search } from "../src/search.ts";
import { reset } from "./helpers.ts";

let refs: Record<string, string> = {};

beforeAll(async () => {
  await reset();
  const a = await createCase({ title: "Shuttle pass bookings stuck in pending", kind: "debug", requested_by: "Asha" });
  await addNote(a.id, "Ran the query:\n\n```sql\nSELECT count(*) FROM bookings WHERE status = 'PENDING';\n```");
  await updateField(a.id, "cause", "The gateway timed out during status polling.");
  const b = await createCase({ title: "Review fare cap", kind: "review" });
  await addLink(b.id, "https://github.com/acme/rider-app/pull/17526");
  await setStatus(b.id, "closed");
  const c = await createCase({ title: "Depot list endpoint", kind: "feature" });
  await addNote(c.id, "Load tested the depots endpoint at 200 rps.");
  refs = { a: a.ref, b: b.ref, c: c.ref };
});
afterAll(closeDb);

const titles = async (q: string, opts = {}) => (await search({ q, ...opts })).map((h) => h.ref);

describe("search", () => {
  it("finds titles, notes, fields and links", async () => {
    expect(await titles("shuttle")).toEqual([refs.a]);
    expect(await titles("bookings pending")).toEqual([refs.a]);
    expect(await titles("polling")).toEqual([refs.a]);
    expect(await titles("17526")).toEqual([refs.b]);
    expect(await titles("rider-app")).toEqual([refs.b]);
    expect(await titles("Asha")).toEqual([refs.a]);
  });

  it("stems and matches prefixes", async () => {
    expect(await titles("depot")).toEqual([refs.c]);
    expect(await titles("tested")).toEqual([refs.c]);
    expect(await titles("shutt")).toEqual([refs.a]);
  });

  it("matches a reference exactly", async () => {
    expect((await titles(refs.b))[0]).toBe(refs.b);
  });

  it("filters by status and kind", async () => {
    expect(await titles("", { status: "closed" })).toEqual([refs.b]);
    expect((await titles("", { status: "pending" })).sort()).toEqual([refs.a, refs.c].sort());
    expect(await titles("", { kind: "feature" })).toEqual([refs.c]);
    expect(await titles("fare", { status: "open" })).toEqual([]);
  });

  it("highlights the matching note", async () => {
    const [hit] = await search({ q: "200 rps" });
    expect(hit.snippet).toContain(HL_START);
  });

  it("survives punctuation and operators", async () => {
    await expect(search({ q: "'); DROP TABLE cases; --" })).resolves.toEqual([]);
    await expect(search({ q: "a & | ! :* ()" })).resolves.toBeInstanceOf(Array);
    expect(prefixQuery("C-2612 / foo")).toBe("c:* & 2612:* & foo:*");
  });
});
