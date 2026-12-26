import { InputError } from "./cases.ts";
import { exec, row, rows, tx } from "./db.ts";

export const DUPLICATE_SECONDS = 120;

export interface Place {
  id: number;
  name: string;
  created_at: Date;
}

export interface Visit {
  id: number;
  place_id: number;
  place: string;
  arrived_at: Date | null;
  left_at: Date | null;
  recorded_tz: string | null;
}

export type LocationEvent = "arrive" | "leave";

export interface Recorded {
  place: Place;
  duplicate: boolean;
  visit?: Visit;
}

export function cleanPlaceName(name: unknown): string {
  const n = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!n) throw new InputError("place", "Give the place a name");
  if (n.length > 80) throw new InputError("place", "Place names must be 80 characters or fewer");
  return n;
}

export function parseEvent(v: unknown): LocationEvent {
  const s = typeof v === "string" ? v.trim().toLowerCase() : "";
  if (["arrive", "arrived", "arrival", "enter", "entered", "in"].includes(s)) return "arrive";
  if (["leave", "left", "departure", "depart", "exit", "exited", "out"].includes(s)) return "leave";
  throw new InputError("event", "event must be arrive or leave");
}

export async function recordLocation(
  name: unknown,
  event: LocationEvent,
  at: Date = new Date(),
  source = "shortcut",
  tz: string | null = null,
): Promise<Recorded> {
  const placeName = cleanPlaceName(name);
  if (Number.isNaN(at.getTime())) throw new InputError("at", "at must be a date and time");
  if (at.getTime() > Date.now() + 5 * 60_000) throw new InputError("at", "at is in the future");
  return tx(async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(7106)");
    const place =
      (await row<Place>("SELECT id, name, created_at FROM places WHERE lower(name) = lower($1)", [placeName], c)) ??
      (await row<Place>("INSERT INTO places (name) VALUES ($1) RETURNING id, name, created_at", [placeName], c))!;

    const dup = await row(
      `SELECT 1 FROM place_events WHERE place_id = $1 AND type = $2 AND abs(extract(epoch FROM at - $3::timestamptz)) < $4`,
      [place.id, event, at, DUPLICATE_SECONDS],
      c,
    );
    if (dup) return { place, duplicate: true };
    await exec("INSERT INTO place_events (place_id, type, at, source) VALUES ($1, $2, $3, $4)", [place.id, event, at, source], c);

    const sel = "id, place_id, $2::text AS place, arrived_at, left_at, recorded_tz";
    if (event === "arrive") {
      await exec(
        `UPDATE visits SET left_at = $2 WHERE place_id <> $1 AND left_at IS NULL AND arrived_at IS NOT NULL AND arrived_at <= $2`,
        [place.id, at],
        c,
      );
      const open = await row<Visit>(
        `SELECT ${sel} FROM visits WHERE place_id = $1 AND left_at IS NULL AND arrived_at IS NOT NULL ORDER BY arrived_at DESC LIMIT 1`,
        [place.id, place.name],
        c,
      );
      if (open) return { place, duplicate: false, visit: open };
      const visit = await row<Visit>(
        `INSERT INTO visits (place_id, arrived_at, recorded_tz) VALUES ($1, $3, $4) RETURNING ${sel}`,
        [place.id, place.name, at, tz],
        c,
      );
      return { place, duplicate: false, visit };
    }

    const closed = await row<Visit>(
      `UPDATE visits SET left_at = $3, recorded_tz = coalesce(recorded_tz, $4) WHERE id = (
         SELECT id FROM visits WHERE place_id = $1 AND left_at IS NULL AND arrived_at IS NOT NULL AND arrived_at <= $3
         ORDER BY arrived_at DESC LIMIT 1
       ) RETURNING ${sel}`,
      [place.id, place.name, at, tz],
      c,
    );
    if (closed) return { place, duplicate: false, visit: closed };
    const orphan = await row<Visit>(
      `INSERT INTO visits (place_id, left_at, recorded_tz) VALUES ($1, $3, $4) RETURNING ${sel}`,
      [place.id, place.name, at, tz],
      c,
    );
    return { place, duplicate: false, visit: orphan };
  });
}

export const listPlaces = () =>
  rows<Place & { visits: number; last_at: Date | null }>(
    `SELECT p.id, p.name, p.created_at, count(v.id)::int AS visits,
            max(greatest(v.arrived_at, v.left_at)) AS last_at
     FROM places p LEFT JOIN visits v ON v.place_id = p.id GROUP BY p.id ORDER BY p.name`,
  );

export const recentVisits = (limit = 30) =>
  rows<Visit>(
    `SELECT v.id, v.place_id, p.name AS place, v.arrived_at, v.left_at, v.recorded_tz
     FROM visits v JOIN places p ON p.id = v.place_id
     ORDER BY coalesce(v.arrived_at, v.left_at) DESC, v.id DESC LIMIT $1`,
    [limit],
  );

export async function currentVisit(): Promise<Visit | undefined> {
  return row<Visit>(
    `SELECT v.id, v.place_id, p.name AS place, v.arrived_at, v.left_at, v.recorded_tz
     FROM visits v JOIN places p ON p.id = v.place_id
     WHERE v.left_at IS NULL AND v.arrived_at IS NOT NULL
     ORDER BY v.arrived_at DESC LIMIT 1`,
  );
}

export interface WeekHours {
  week: Date;
  place: string;
  seconds: number;
}

export async function weeklyHours(weeks = 8): Promise<WeekHours[]> {
  return rows<WeekHours>(
    `WITH w AS (
       SELECT generate_series(date_trunc('week', now()) - make_interval(weeks => $1 - 1), date_trunc('week', now()), interval '1 week') AS start
     ),
     v AS (
       SELECT place_id, arrived_at AS a, coalesce(left_at, greatest(now(), arrived_at)) AS b
       FROM visits WHERE arrived_at IS NOT NULL
     )
     SELECT w.start AS week, p.name AS place,
            sum(extract(epoch FROM least(v.b, w.start + interval '1 week') - greatest(v.a, w.start)))::float8 AS seconds
     FROM w JOIN v ON v.a < w.start + interval '1 week' AND v.b > w.start
     JOIN places p ON p.id = v.place_id
     GROUP BY w.start, p.name ORDER BY w.start DESC, p.name`,
    [weeks],
  );
}

export async function endVisit(id: number, at: Date = new Date()): Promise<boolean> {
  if (at.getTime() > Date.now() + 5 * 60_000) throw new InputError("left_at", "The time must be in the past");
  const v = await row<{ arrived_at: Date }>("SELECT arrived_at FROM visits WHERE id = $1 AND left_at IS NULL", [id]);
  if (!v) return false;
  if (at < v.arrived_at) throw new InputError("left_at", "The time must be after you arrived");
  return (await exec("UPDATE visits SET left_at = $2 WHERE id = $1 AND left_at IS NULL", [id, at])) > 0;
}

export async function deleteVisit(id: number): Promise<boolean> {
  return (await exec("DELETE FROM visits WHERE id = $1", [id])) > 0;
}

export async function renamePlace(id: number, raw: unknown): Promise<"renamed" | "merged" | "missing"> {
  const name = cleanPlaceName(raw);
  return tx(async (c) => {
    const place = await row<Place>("SELECT id, name FROM places WHERE id = $1", [id], c);
    if (!place) return "missing";
    const other = await row<Place>("SELECT id FROM places WHERE lower(name) = lower($1) AND id <> $2", [name, id], c);
    if (other) {
      await exec("UPDATE visits SET place_id = $2 WHERE place_id = $1", [id, other.id], c);
      await exec("UPDATE place_events SET place_id = $2 WHERE place_id = $1", [id, other.id], c);
      await exec("DELETE FROM places WHERE id = $1", [id], c);
      return "merged";
    }
    await exec("UPDATE places SET name = $2 WHERE id = $1", [id, name], c);
    return "renamed";
  });
}

export async function deletePlace(id: number): Promise<boolean> {
  return (await exec("DELETE FROM places WHERE id = $1", [id])) > 0;
}
