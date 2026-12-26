import { InputError } from "./cases.ts";
import { type Db, exec, row, rows, tx } from "./db.ts";

export const CATEGORIES = ["open", "waiting", "closed", "dropped"] as const;
export type Category = (typeof CATEGORIES)[number];
export const CATEGORY_NAMES: Record<Category, string> = { open: "Open", waiting: "Waiting", closed: "Closed", dropped: "Dropped" };
export const isCategory = (s: unknown): s is Category => (CATEGORIES as readonly unknown[]).includes(s);
export const isPendingCategory = (c: Category) => c === "open" || c === "waiting";

export const inCategory = (column: string, ...cats: Category[]) =>
  `${column} IN (SELECT name FROM statuses WHERE category IN (${cats.map((c) => `'${c}'`).join(", ")}))`;
export const PENDING = (column = "c.status") => inCategory(column, "open", "waiting");

export interface StatusDef {
  name: string;
  label: string;
  position: number;
  category: Category;
}

export interface StatusWithCount extends StatusDef {
  cases: number;
}

let cache: StatusDef[] = [];

export async function loadStatuses(on?: Db): Promise<StatusDef[]> {
  cache = await rows<StatusDef>("SELECT name, label, position, category FROM statuses ORDER BY position, name", [], on);
  return cache;
}

export const statuses = () => cache;
export const pendingStatuses = () => cache.filter((s) => isPendingCategory(s.category));

export function statusOf(name: string): StatusDef {
  return cache.find((s) => s.name === name) ?? { name, label: name.charAt(0).toUpperCase() + name.slice(1), position: 0, category: "open" };
}

export const statusLabel = (name: string) => statusOf(name).label;
export const categoryOf = (name: string) => statusOf(name).category;
export const isPending = (name: string) => isPendingCategory(categoryOf(name));
export const isStatus = (s: unknown): boolean => typeof s === "string" && cache.some((x) => x.name === s);

export async function firstStatus(category: Category, on?: Db): Promise<string> {
  const r = await row<{ name: string }>(
    `SELECT name FROM statuses ORDER BY (category = $1) DESC, (category = 'open') DESC, position, name LIMIT 1`,
    [category],
    on,
  );
  if (!r) throw new InputError("status", "There are no statuses");
  return r.name;
}

export const listStatuses = () =>
  rows<StatusWithCount>(
    `SELECT s.name, s.label, s.position, s.category, (SELECT count(*)::int FROM cases c WHERE c.status = s.name) AS cases
     FROM statuses s ORDER BY s.position, s.name`,
  );

function cleanLabel(label: string | undefined): string {
  const l = (label ?? "").replace(/\s+/g, " ").trim();
  if (!l) throw new InputError("status", "Enter a name for the status");
  if (l.length > 40) throw new InputError("status", "Status must be 40 characters or fewer");
  return l;
}

function checkCategory(category: unknown): Category {
  if (!isCategory(category)) throw new InputError("category", "Choose what the status counts as");
  return category;
}

export function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "status"
  );
}

async function labelTaken(label: string, except: string | null, on: Db): Promise<boolean> {
  return !!(await row("SELECT 1 FROM statuses WHERE lower(label) = lower($1) AND name IS DISTINCT FROM $2", [label, except], on));
}

async function checkCoverage(on: Db): Promise<void> {
  const r = await row<{ open: number; closed: number }>(
    `SELECT count(*) FILTER (WHERE category = 'open')::int AS open, count(*) FILTER (WHERE category = 'closed')::int AS closed FROM statuses`,
    [],
    on,
  );
  if (!r?.open) throw new InputError("status", "Keep at least one status that counts as open");
  if (!r?.closed) throw new InputError("status", "Keep at least one status that counts as closed");
}

export async function addStatus(rawLabel: string | undefined, rawCategory: unknown): Promise<StatusDef> {
  const label = cleanLabel(rawLabel);
  const category = checkCategory(rawCategory);
  return tx(async (c) => {
    if (await labelTaken(label, null, c)) throw new InputError("status", "That status already exists");
    const base = slug(label);
    let name = base;
    for (let i = 2; await row("SELECT 1 FROM statuses WHERE name = $1", [name], c); i++) name = `${base}-${i}`;
    const s = await row<StatusDef>(
      `INSERT INTO statuses (name, label, position, category)
       SELECT $1, $2, coalesce(max(position), 0) + 1, $3 FROM statuses RETURNING name, label, position, category`,
      [name, label, category],
      c,
    );
    return s!;
  });
}

export async function updateStatus(name: string, rawLabel: string | undefined, rawCategory: unknown): Promise<StatusDef> {
  const label = cleanLabel(rawLabel);
  const category = checkCategory(rawCategory);
  return tx(async (c) => {
    const cur = await row<StatusDef>("SELECT name, label, position, category FROM statuses WHERE name = $1 FOR UPDATE", [name], c);
    if (!cur) throw new InputError("status", "That status no longer exists");
    if (await labelTaken(label, name, c)) throw new InputError("status", "That status already exists");
    await exec("UPDATE statuses SET label = $2, category = $3 WHERE name = $1", [name, label, category], c);
    if (isPendingCategory(cur.category) !== isPendingCategory(category)) {
      await exec(
        `UPDATE cases SET closed_at = CASE WHEN $2 THEN NULL ELSE coalesce(closed_at, last_activity_at) END WHERE status = $1`,
        [name, isPendingCategory(category)],
        c,
      );
    }
    await checkCoverage(c);
    return { ...cur, label, category };
  });
}

export async function removeStatus(name: string): Promise<StatusDef | undefined> {
  return tx(async (c) => {
    const cur = await row<StatusDef>("SELECT name, label, position, category FROM statuses WHERE name = $1 FOR UPDATE", [name], c);
    if (!cur) return undefined;
    const used = (await row<{ n: number }>("SELECT count(*)::int AS n FROM cases WHERE status = $1", [name], c))?.n ?? 0;
    if (used) {
      throw new InputError(
        "status",
        `${used} ${used === 1 ? "case uses" : "cases use"} ${cur.label}. Move ${used === 1 ? "it" : "them"} to another status first`,
      );
    }
    await exec("DELETE FROM statuses WHERE name = $1", [name], c);
    await checkCoverage(c);
    return cur;
  });
}

export async function moveStatus(name: string, by: -1 | 1): Promise<void> {
  await tx(async (c) => {
    const list = await rows<{ name: string }>("SELECT name FROM statuses ORDER BY position, name", [], c);
    const i = list.findIndex((s) => s.name === name);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (const [pos, s] of list.entries()) await exec("UPDATE statuses SET position = $2 WHERE name = $1", [s.name, pos + 1], c);
  });
}
