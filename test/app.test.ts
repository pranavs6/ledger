import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { addLink, createCase, getCase, listEvents, setStatus, updateField } from "../src/cases.ts";
import { closeDb } from "../src/db.ts";
import { req, reset, signedIn } from "./helpers.ts";

let cookie = "";
beforeEach(async () => {
  await reset();
  cookie = await signedIn();
});
afterAll(closeDb);

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);

describe("pages", () => {
  it("creates a case from the quick form and lands on it", async () => {
    const res = await req("/cases", { form: { title: "Gateway timeouts" }, cookie });
    expect(res.status).toBe(302);
    const loc = res.headers.get("location")!;
    expect(loc).toMatch(/^\/cases\/C-\d{4}-01$/);
    const page = await (await req(loc, { cookie })).text();
    expect(page).toContain("Gateway timeouts");
    expect(page).toContain("Case opened.");
    const open = await (await req("/", { cookie })).text();
    expect(open).toContain("Gateway timeouts");
  });

  it("shows the new case form again with an error when the title is missing", async () => {
    const res = await req("/cases", { form: { title: "", from: "new" }, cookie });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Enter a title");
  });

  it("adds notes, changes status and edits fields inline", async () => {
    const k = await createCase({ title: "Inline" });
    const note = await req(`/cases/${k.ref}/notes`, { form: { note: "Checked **Kibana**", at: "" }, cookie });
    expect(note.headers.get("location")).toMatch(new RegExp(`/cases/${k.ref}#e-\\d+`));
    await req(`/cases/${k.ref}/status`, { form: { status: "waiting" }, cookie });
    await req(`/cases/${k.ref}/fields/requested_by`, { form: { value: "Ravi" }, cookie });
    const bad = await req(`/cases/${k.ref}/fields/opened_at`, { form: { value: "nope" }, cookie });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain("Enter a real date");
    const after = await getCase(k.ref);
    expect(after).toMatchObject({ status: "waiting", requested_by: "Ravi" });
    const html = await (await req(`/cases/${k.ref}`, { cookie })).text();
    expect(html).toContain("<strong>Kibana</strong>");
    expect(html).toContain("Status changed from Open to Waiting.");
  });

  it("renders the edit form without JavaScript", async () => {
    const k = await createCase({ title: "Edit" });
    const html = await (await req(`/cases/${k.ref}?edit=cause`, { cookie })).text();
    expect(html).toMatch(/action="\/cases\/[^"]+\/fields\/cause" data-edit="true" novalidate=""/);
  });

  it("sanitises Markdown", async () => {
    const k = await createCase({ title: "XSS" });
    await updateField(k.id, "summary", "<script>alert(1)</script>[x](javascript:alert(1)) <img src=x onerror=alert(1)>");
    const html = await (await req(`/cases/${k.ref}`, { cookie })).text();
    const prose = /<div class="lg-prose">(.*?)<\/div>/.exec(html)![1];
    expect(prose).not.toMatch(/<script|<img|onerror|href="javascript/);
    expect(html).not.toContain("<script>alert");
  });

  it("adds and removes links", async () => {
    const k = await createCase({ title: "Links" });
    await req(`/cases/${k.ref}/links`, { form: { url: "https://github.com/acme/app/pull/12", label: "" }, cookie });
    const html = await (await req(`/cases/${k.ref}`, { cookie })).text();
    expect(html).toContain("acme/app #12");
    const bad = await req(`/cases/${k.ref}/links`, { form: { url: "not a url", label: "" }, cookie });
    expect(bad.status).toBe(400);
  });

  it("uploads, serves and removes an enclosure", async () => {
    const k = await createCase({ title: "Files" });
    const fd = new FormData();
    fd.append("file", new File([PNG], "shot.png", { type: "image/png" }));
    const up = await req(`/cases/${k.ref}/files`, { method: "POST", body: fd, cookie, headers: { origin: "http://localhost" } });
    expect(up.status).toBe(302);
    const html = await (await req(`/cases/${k.ref}`, { cookie })).text();
    const href = /href="(\/cases\/[^"]+\/files\/\d+\/shot\.png)"/.exec(html)![1];
    const file = await req(href, { cookie });
    expect(file.headers.get("content-type")).toBe("image/png");
    expect(file.headers.get("content-security-policy")).toContain("sandbox");
    expect(Buffer.from(await file.arrayBuffer()).equals(PNG)).toBe(true);

    const html2 = new FormData();
    html2.append("file", new File(["<script>alert(1)</script>"], "x.html", { type: "text/html" }));
    await req(`/cases/${k.ref}/files`, { method: "POST", body: html2, cookie, headers: { origin: "http://localhost" } });
    const page = await (await req(`/cases/${k.ref}`, { cookie })).text();
    const second = /href="(\/cases\/[^"]+\/files\/\d+\/x\.html)"/.exec(page)![1];
    const served = await req(second, { cookie });
    expect(served.headers.get("content-type")).toBe("application/octet-stream");
    expect(served.headers.get("content-disposition")).toMatch(/^attachment/);

    const id = /files\/(\d+)\/shot/.exec(href)![1];
    await req(`/cases/${k.ref}/files/${id}/delete`, { form: {}, cookie });
    expect((await req(href, { cookie })).status).toBe(404);
    expect((await listEvents(k.id)).filter((e) => e.type === "attachment").map((e) => e.body)).toEqual([
      "Enclosure added: shot.png.",
      "Enclosure added: x.html.",
      "Enclosure removed: shot.png.",
    ]);
  });

  it("refuses uploads over the limit", async () => {
    const k = await createCase({ title: "Big" });
    const fd = new FormData();
    fd.append("file", new File([Buffer.alloc(1024 * 1024 + 10)], "big.bin"));
    const res = await req(`/cases/${k.ref}/files`, { method: "POST", body: fd, cookie, headers: { origin: "http://localhost" } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("smaller than");
  });

  it("deletes a case only with the confirmation", async () => {
    const k = await createCase({ title: "Delete" });
    await req(`/cases/${k.ref}/delete`, { form: { confirm: "no" }, cookie });
    expect(await getCase(k.ref)).toBeDefined();
    await req(`/cases/${k.ref}/delete`, { form: { confirm: k.ref }, cookie });
    expect(await getCase(k.ref)).toBeUndefined();
  });

  it("jumps straight to a case when searching for its reference", async () => {
    const k = await createCase({ title: "Jump" });
    const res = await req(`/search?q=${k.ref.toLowerCase()}`, { cookie });
    expect(res.headers.get("location")).toBe(`/cases/${k.ref}`);
  });

  it("reports a period like a disclosure pack", async () => {
    const k = await createCase({ title: "Shipped thing", kind: "feature", requested_by: "Meera" });
    await addLink(k.id, "https://github.com/acme/app/pull/99", "retry fix");
    await updateField(k.id, "outcome", "Live in two cities.");
    await setStatus(k.id, "closed");
    await createCase({ title: "Still going", kind: "debug" });
    const html = await (await req("/report?preset=since-june", { cookie })).text();
    expect(html).toMatch(/Report reference <strong class="lg-ref">R-260601-\d{6}<\/strong>/);
    expect(html).toContain("Prepared for");
    expect(html).toContain("2 cases had activity in this period. 1 case was closed and 1 is still open.");
    expect(html).toContain("1. Cases closed");
    expect(html).toContain("2. Still open");
    expect(html).toContain("3. Enclosures");
    expect(html).toContain("acme/app");
    expect(html).toContain("#99");
    expect(html).toContain("Live in two cities.");
    expect(html).not.toContain("Goals and notes");
    expect(html).toContain('"Page " counter(page) " of " counter(pages)');
    const bad = await req("/report?from=2026-13-01&to=2026-01-01", { cookie });
    expect(await bad.text()).toContain("Enter a real start date");
  });

  it("renders location and settings", async () => {
    expect((await req("/location", { cookie })).status).toBe(200);
    const s = await req("/settings/location-token", { form: {}, cookie });
    expect(await s.text()).toContain("Your new token");
    await req("/settings/kinds", { form: { kind: "Incident" }, cookie });
    expect(await (await req("/settings", { cookie })).text()).toContain('value="incident"');
  });

  it("has no footer credits or version text", async () => {
    const html = await (await req("/", { cookie })).text();
    expect(html).not.toMatch(/v\d+\.\d+\.\d+|licen[cs]e|Mac\b|\u2014/i);
  });
});
