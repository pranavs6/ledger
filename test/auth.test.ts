import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  changePassword,
  checkPassword,
  createSession,
  hashPassword,
  lockedOut,
  MAX_FAILURES,
  sessionHash,
  setAccount,
  verifyLogin,
} from "../src/auth.ts";
import { closeDb } from "../src/db.ts";
import { clientIp, inCidr } from "../src/server.tsx";
import { PASSWORD, req, reset, signedIn } from "./helpers.ts";

beforeEach(reset);
afterAll(closeDb);

describe("passwords and sessions", () => {
  it("hashes with scrypt and checks", async () => {
    const h = await hashPassword("hunter22hunter");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(await checkPassword(h, "hunter22hunter")).toBe(true);
    expect(await checkPassword(h, "wrong")).toBe(false);
  });

  it("verifies the single account, case-insensitive username", async () => {
    expect(await verifyLogin("Pranav", PASSWORD, "1.2.3.4")).toBe(true);
    expect(await verifyLogin("pranav", "nope", "1.2.3.4")).toBe(false);
    expect(await verifyLogin("someone", PASSWORD, "1.2.3.4")).toBe(false);
  });

  it("locks an address out after too many failures", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await verifyLogin("pranav", "nope", "9.9.9.9");
    expect(await lockedOut("9.9.9.9")).toBe(true);
    expect(await lockedOut("8.8.8.8")).toBe(false);
  });

  it("ends sessions when the password is set or changed", async () => {
    const { token } = await createSession();
    const keep = await createSession();
    const keepHash = (await sessionHash(keep.token))!;
    expect(await changePassword("wrong", "new password 1", keepHash)).toBe("wrong");
    expect(await changePassword(PASSWORD, "new password 1", keepHash)).toBe("ok");
    expect(await sessionHash(token)).toBeUndefined();
    expect(await sessionHash(keep.token)).toBe(keepHash);
    await setAccount("pranav", "another password");
    expect(await sessionHash(keep.token)).toBeUndefined();
  });

  it("refuses short passwords", async () => {
    await expect(setAccount("pranav", "short")).rejects.toThrow(/at least 8/);
  });
});

describe("client address", () => {
  it("only trusts X-Forwarded-For from trusted proxies", () => {
    expect(inCidr("10.42.0.7", "10.42.0.0/16")).toBe(true);
    expect(inCidr("10.43.0.7", "10.42.0.0/16")).toBe(false);
    expect(clientIp("10.42.0.7", "192.168.0.20, 10.42.0.9", ["10.42.0.0/16"])).toBe("192.168.0.20");
    expect(clientIp("192.168.0.5", "1.1.1.1", ["10.42.0.0/16"])).toBe("192.168.0.5");
  });
});

describe("HTTP", () => {
  it("sends signed-out visitors to sign in", async () => {
    const res = await req("/search?q=x");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login?next=%2Fsearch%3Fq%3Dx");
    expect((await req("/cases", { form: { title: "x" } })).status).toBe(401);
  });

  it("signs in and out", async () => {
    const bad = await req("/login", { form: { username: "pranav", password: "nope" } });
    expect(bad.status).toBe(400);
    const ok = await req("/login", { form: { username: "pranav", password: PASSWORD, next: "/report" } });
    expect(ok.status).toBe(302);
    expect(ok.headers.get("location")).toBe("/report");
    const cookie = ok.headers.get("set-cookie")!;
    expect(cookie).toMatch(/ledger_session=.+HttpOnly/);
    const session = cookie.split(";")[0];
    expect((await req("/", { cookie: session })).status).toBe(200);
    await req("/logout", { form: {}, cookie: session });
    expect((await req("/", { cookie: session })).status).toBe(302);
  });

  it("never redirects off site after sign in", async () => {
    const res = await req("/login", { form: { username: "pranav", password: PASSWORD, next: "//evil.example" } });
    expect(res.headers.get("location")).toBe("/");
  });

  it("refuses unknown hosts and cross-origin posts", async () => {
    expect((await req("/login", { headers: { host: "evil.example" } })).status).toBe(403);
    expect((await req("/login", { headers: { host: "ledger.local" } })).status).toBe(200);
    const cookie = await signedIn();
    const res = await req("/cases", { form: { title: "x" }, cookie, headers: { origin: "http://evil.example" } });
    expect(res.status).toBe(403);
    const site = await req("/cases", { method: "POST", cookie, headers: { "sec-fetch-site": "cross-site" } });
    expect(site.status).toBe(403);
  });

  it("sends security headers", async () => {
    const res = await req("/login");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
