import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import { sessionHash } from "./auth.ts";
import { ALLOWED_HOSTS, ROOT, TRUSTED_PROXIES, TZ } from "./config.ts";
import { authRoutes, SESSION_COOKIE } from "./routes/account.tsx";
import { apiRoutes } from "./routes/api.ts";
import { caseRoutes } from "./routes/cases.tsx";
import { locationRoutes } from "./routes/location.tsx";
import { boardRoutes } from "./routes/board.tsx";
import { dayRoutes } from "./routes/day.tsx";
import { goalRoutes } from "./routes/goals.tsx";
import { moreRoutes } from "./routes/more.tsx";
import { noteRoutes } from "./routes/notes.tsx";
import { todayRoutes } from "./routes/today.tsx";
import { reportRoutes } from "./routes/report.tsx";
import { searchRoutes } from "./routes/search.tsx";
import { settingsRoutes } from "./routes/settings.tsx";
import { loadStatuses } from "./statuses.ts";
import { inZone, validZone } from "./zone.ts";
import { BOOT_HASH } from "./views/layout.tsx";
import { type Env, page } from "./web.tsx";

const TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};

const GOVUK_CSS = path.join(ROOT, "node_modules/govuk-frontend/dist/govuk/govuk-frontend.min.css");

const CSP = [
  "default-src 'self'",
  `script-src 'self' '${BOOT_HASH}'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

function sendFile(file: string): Response {
  return new Response(fs.readFileSync(file), {
    headers: { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache" },
  });
}

function ipv4ToInt(ip: string): number | undefined {
  if (!net.isIPv4(ip)) return;
  return ip.split(".").reduce((n, o) => (n << 8) + Number(o), 0) >>> 0;
}

export function inCidr(ip: string, cidr: string): boolean {
  const [base, bits = "32"] = cidr.split("/");
  const a = ipv4ToInt(ip.replace(/^::ffff:/, ""));
  const b = ipv4ToInt(base);
  if (a === undefined || b === undefined) return ip === base;
  const n = Number(bits);
  const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
  return (a & mask) === (b & mask);
}

export function clientIp(peer: string, forwarded: string | undefined, trusted: string[]): string {
  if (!trusted.some((c) => inCidr(peer, c))) return peer;
  const hops = (forwarded ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = hops.length - 1; i >= 0; i--) {
    if (!trusted.some((c) => inCidr(hops[i], c))) return hops[i];
  }
  return hops[0] ?? peer;
}

export function createApp(opts: { hosts?: Set<string>; trusted?: string[] } = {}) {
  const app = new Hono<Env>();
  app.use("*", (c, next) => inZone(validZone(getCookie(c, "tz")) ?? TZ, next));
  const hosts = opts.hosts ?? ALLOWED_HOSTS;
  const trusted = opts.trusted ?? TRUSTED_PROXIES;

  app.use("*", async (c, next) => {
    let peer = "";
    try {
      peer = getConnInfo(c).remote.address ?? "";
    } catch {
      peer = "";
    }
    if (c.req.path === "/healthz") return c.text("ok");
    const host = (c.req.header("host") ?? "").toLowerCase();
    if (!hosts.has(host.replace(/:\d+$/, ""))) return c.text("Forbidden host", 403);
    c.set("ip", clientIp(peer, c.req.header("x-forwarded-for"), trusted));

    if (!["GET", "HEAD"].includes(c.req.method) && !c.req.path.startsWith("/api/")) {
      const origin = c.req.header("origin");
      const site = c.req.header("sec-fetch-site");
      let sameOrigin = true;
      if (origin) {
        try {
          sameOrigin = new URL(origin).host === host;
        } catch {
          sameOrigin = false;
        }
      } else if (site) {
        sameOrigin = site === "same-origin" || site === "none";
      }
      if (!sameOrigin) return c.text("Cross-origin request refused", 403);
    }

    await next();
    c.header("X-Frame-Options", "DENY");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "same-origin");
    if (!c.res.headers.get("Content-Security-Policy")) c.header("Content-Security-Policy", CSP);
    if (!c.res.headers.get("Cache-Control")) c.header("Cache-Control", "no-store");
  });

  app.get("/assets/govuk-frontend.min.css", () => sendFile(GOVUK_CSS));
  app.get("/assets/*", (c) => c.notFound());
  app.get("/static/*", (c) => {
    const rel = path.normalize(c.req.path.slice("/static/".length));
    const file = path.join(ROOT, "static", rel);
    if (rel.startsWith("..") || path.isAbsolute(rel) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return c.notFound();
    return sendFile(file);
  });

  app.route("/api", apiRoutes);
  app.route("/", authRoutes);

  app.use("*", async (c, next) => {
    const hash = await sessionHash(getCookie(c, SESSION_COOKIE));
    if (!hash) {
      if (c.req.method !== "GET") return c.text("Signed out", 401);
      const url = new URL(c.req.url);
      const target = url.pathname + url.search;
      return c.redirect(target === "/" ? "/login" : `/login?next=${encodeURIComponent(target)}`);
    }
    c.set("session", hash);
    await loadStatuses();
    await next();
  });

  app.route("/", todayRoutes);
  app.route("/board", boardRoutes);
  app.route("/goals", goalRoutes);
  app.route("/notes", noteRoutes);
  app.route("/day", dayRoutes);
  app.route("/more", moreRoutes);
  app.route("/cases", caseRoutes);
  app.route("/search", searchRoutes);
  app.route("/report", reportRoutes);
  app.route("/location", locationRoutes);
  app.route("/settings", settingsRoutes);

  app.notFound((c) => {
    c.status(404);
    return page(
      c,
      { title: "Page not found" },
      <>
        <h1 class="govuk-heading-l">Page not found</h1>
        <p class="govuk-body">If you typed the web address, check it is correct.</p>
        <p class="govuk-body">
          <a class="govuk-link" href="/">
            Go to today
          </a>
        </p>
      </>,
    );
  });

  app.onError((err, c) => {
    console.error(err);
    c.status(500);
    return page(
      c,
      { title: "Sorry, there is a problem" },
      <>
        <h1 class="govuk-heading-l">Sorry, there is a problem</h1>
        <p class="govuk-body">Try again later. The error has been written to the server log.</p>
      </>,
    );
  });

  return app;
}
