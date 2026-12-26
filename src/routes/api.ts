import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { checkLocationToken } from "../auth.ts";
import { InputError } from "../cases.ts";
import { parseEvent, recordLocation } from "../location.ts";
import type { Env } from "../web.tsx";
import { validZone } from "../zone.ts";

export const apiRoutes = new Hono<Env>();

apiRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

apiRoutes.post(
  "/location",
  bodyLimit({ maxSize: 4096, onError: (c) => c.json({ error: "body too large" }, 413) }),
  async (c) => {
    const auth = c.req.header("authorization") ?? "";
    const token = /^Bearer\s+(\S+)$/i.exec(auth)?.[1];
    if (!(await checkLocationToken(token))) return c.json({ error: "unauthorised" }, 401);

    let body: Record<string, unknown> = {};
    const type = c.req.header("content-type") ?? "";
    try {
      if (type.includes("application/json")) body = (await c.req.json()) ?? {};
      else body = await c.req.parseBody();
    } catch {
      return c.json({ error: "body must be JSON like {\"place\": \"Office\", \"event\": \"arrive\"}" }, 400);
    }
    try {
      const event = parseEvent(body.event);
      const at = typeof body.at === "string" && body.at.trim() ? new Date(body.at) : new Date();
      const rawTz = typeof body.tz === "string" ? body.tz.trim() : "";
      const tz = rawTz ? validZone(rawTz) : null;
      if (tz === undefined) return c.json({ error: "tz must be a time zone like Europe/London" }, 400);
      const r = await recordLocation(body.place, event, at, "shortcut", tz);
      return c.json({
        ok: true,
        place: r.place.name,
        event,
        duplicate: r.duplicate,
        visit: r.visit ? { arrived_at: r.visit.arrived_at, left_at: r.visit.left_at } : null,
      });
    } catch (e) {
      if (e instanceof InputError) return c.json({ error: e.message }, 400);
      throw e;
    }
  },
);

apiRoutes.all("*", (c) => c.json({ error: "not found" }, 404));
