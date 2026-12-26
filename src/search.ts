import type { Case } from "./cases.ts";
import { rows } from "./db.ts";
import { type Category, inCategory, isCategory, PENDING } from "./statuses.ts";

export interface SearchHit extends Case {
  rank: number;
  snippet: string | null;
}

export interface SearchOpts {
  q?: string;
  status?: string;
  kind?: string;
  limit?: number;
  offset?: number;
}

export const HL_START = "\u0002";
export const HL_STOP = "\u0003";

export function prefixQuery(q: string): string {
  const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return words
    .slice(0, 12)
    .map((w) => `${w}:*`)
    .join(" & ");
}

export async function searchCount(opts: SearchOpts): Promise<number> {
  const r = await run(opts, true);
  return (r[0] as unknown as { n: number } | undefined)?.n ?? 0;
}

export const search = (opts: SearchOpts) => run(opts, false);

async function run(opts: SearchOpts, counting: boolean): Promise<SearchHit[]> {
  const q = (opts.q ?? "").trim().slice(0, 200);
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const filters: string[] = [];
  const params: unknown[] = [];
  const add = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const cat = opts.status?.startsWith("is:") ? opts.status.slice(3) : undefined;
  if (opts.status === "pending") filters.push(PENDING());
  else if (cat !== undefined) filters.push(isCategory(cat) ? inCategory("c.status", cat as Category) : "false");
  else if (opts.status) filters.push(`c.status = ${add(opts.status)}`);
  if (opts.kind) filters.push(`c.kind = ${add(opts.kind)}`);

  const cols = `c.id, c.ref, c.title, c.kind, c.status, c.requested_by, c.opened_at, c.closed_at, c.summary, c.cause,
                c.decision, c.outcome, c.created_at, c.last_activity_at`;

  if (!q) {
    const where = filters.length ? `WHERE ${filters.join(" AND ")}` : "";
    if (counting) return rows<SearchHit>(`SELECT count(*)::int AS n FROM cases c ${where}`, params);
    return rows<SearchHit>(
      `SELECT ${cols}, 0 AS rank, NULL AS snippet FROM cases c ${where}
       ORDER BY c.last_activity_at DESC, c.id DESC LIMIT ${add(limit)} OFFSET ${add(offset)}`,
      params,
    );
  }

  const prefix = prefixQuery(q);
  const tsq = `(websearch_to_tsquery('english', ${add(q)}) || CASE WHEN ${add(prefix)} = '' THEN ''::tsquery ELSE to_tsquery('simple', $${params.length}) END)`;
  const refMatch = add(q.toUpperCase());
  const where = filters.length ? `AND ${filters.join(" AND ")}` : "";
  const base = `WITH q AS (SELECT ${tsq} AS tsq),
     hits AS (
       SELECT c.id AS case_id, ts_rank(c.search, q.tsq) * 2 AS rank FROM cases c, q WHERE c.search @@ q.tsq
       UNION ALL
       SELECT c.id, 5 FROM cases c WHERE upper(c.ref) = ${refMatch}
       UNION ALL
       SELECT e.case_id, ts_rank(e.search, q.tsq) FROM case_events e, q WHERE e.search @@ q.tsq
       UNION ALL
       SELECT l.case_id, ts_rank(l.search, q.tsq) FROM case_links l, q WHERE l.search @@ q.tsq
     ),
     ranked AS (SELECT case_id, sum(rank) AS rank FROM hits GROUP BY case_id)`;
  if (counting) {
    return rows<SearchHit>(`${base} SELECT count(*)::int AS n FROM ranked r JOIN cases c ON c.id = r.case_id WHERE true ${where}`, params);
  }
  const hl = `'StartSel=${HL_START}, StopSel=${HL_STOP}, MaxWords=30, MinWords=12, MaxFragments=1'`;

  return rows<SearchHit>(
    `${base}
     SELECT ${cols}, r.rank,
       coalesce(
         (SELECT ts_headline('english', e.body, q.tsq, ${hl})
            FROM case_events e WHERE e.case_id = c.id AND e.type = 'note' AND e.search @@ q.tsq
            ORDER BY e.at DESC LIMIT 1),
         (SELECT ts_headline('english', t.body, q.tsq, ${hl})
            FROM (SELECT concat_ws(' ', nullif(c.summary, ''), nullif(c.cause, ''), nullif(c.decision, ''), nullif(c.outcome, '')) AS body) t
            WHERE to_tsvector('english', t.body) @@ q.tsq)
       ) AS snippet
     FROM ranked r JOIN cases c ON c.id = r.case_id, q
     WHERE true ${where}
     ORDER BY r.rank DESC, c.last_activity_at DESC
     LIMIT ${add(limit)} OFFSET ${add(offset)}`,
    params,
  );
}
