import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { html } from "hono/html";
import type { Child } from "hono/jsx";
import { COOKIE_SECURE } from "./config.ts";
import { Layout, type Nav } from "./views/layout.tsx";

export type Env = {
  Variables: {
    ip: string;
    session?: string;
  };
};
export type Ctx = Context<Env>;

const FLASH = "ledger_flash";

export function flash(c: Ctx, text: string): void {
  setCookie(c, FLASH, encodeURIComponent(text), { path: "/", httpOnly: true, sameSite: "Lax", secure: COOKIE_SECURE, maxAge: 60 });
}

export function page(c: Ctx, opts: { title: string; nav?: Nav; error?: boolean; head?: Child }, body: Child) {
  const message = getCookie(c, FLASH);
  if (message) deleteCookie(c, FLASH, { path: "/" });
  return c.html(
    html`<!DOCTYPE html>${(
      <Layout
        title={opts.error ? `Error: ${opts.title}` : opts.title}
        nav={opts.nav}
        signedIn={Boolean(c.get("session"))}
        flash={message ? decodeURIComponent(message) : undefined}
        head={opts.head}
      >
        {body}
      </Layout>
    )}`,
  );
}

export type Form = Record<string, string>;

export async function form(c: Ctx): Promise<Form> {
  const body = await c.req.parseBody({ all: true });
  const out: Form = {};
  for (const [k, v] of Object.entries(body)) {
    const values = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === "string");
    if (values.length) out[k] = values.join(",");
  }
  return out;
}

export const intParam = (c: Ctx, name = "id"): number => {
  const n = Number(c.req.param(name));
  return Number.isInteger(n) && n > 0 ? n : -1;
};

export const safeNext = (next: string | undefined, fallback = "/") =>
  next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : fallback;

export const wantsJson = (c: Ctx) => (c.req.header("accept") ?? "").includes("application/json");
