import fs from "node:fs";
import path from "node:path";
import { setAccount } from "../src/auth.ts";
import { addEvent, createCase } from "../src/cases.ts";
import { DATABASE_URL, FILES_DIR } from "../src/config.ts";
import { closeDb, exec, migrate, row, rows, tx } from "../src/db.ts";
import { parseLink } from "../src/links.ts";
import { isoDate } from "../src/time.ts";

const dbName = new URL(DATABASE_URL).pathname.slice(1);
if (!dbName.endsWith("_demo")) {
  console.error(`demo: refusing to seed ${dbName}; the database name must end in _demo`);
  process.exit(1);
}

const now = new Date();
const daysAgo = (d: number, h = 10, m = 0) => {
  const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() - d, h, m);
  return x;
};

interface Entry {
  at: Date;
  note?: string;
  status?: Status;
  link?: [string, string?];
}

interface Demo {
  title: string;
  kind: string;
  by?: string;
  opened: Date;
  summary?: string;
  cause?: string;
  decision?: string;
  outcome?: string;
  entries?: Entry[];
  images?: string[];
}

type Status = "open" | "waiting" | "closed" | "dropped";

const STATUS_NAMES: Record<Status, string> = { open: "Open", waiting: "Waiting", closed: "Closed", dropped: "Dropped" };

const CASES: Demo[] = [
  {
    title: "Shuttle pass bookings stuck in pending after gateway timeout",
    kind: "debug",
    by: "Asha (support)",
    opened: daysAgo(3, 9, 40),
    summary: "Support reported 14 shuttle pass bookings in PENDING for more than an hour on 22 December. Riders were charged.",
    cause: "The payment gateway timed out on status polls between 09:05 and 09:40. The order-status job gave up after three tries and never re-queued, so bookings stayed pending although the payment had succeeded.",
    decision: "Retry with backoff up to 30 minutes, then hand the order to the reconciliation job instead of dropping it. Agreed with Karthik on the call.",
    entries: [
      { at: daysAgo(3, 9, 52), note: "Confirmed in logs: every stuck order has three `status poll timeout` lines and nothing after.", link: ["https://kibana.example.internal/app/discover#/?_a=(query:'order_status AND timeout')", "Timeout lines, 22 Dec 09:00 to 10:00"] },
      {
        at: daysAgo(3, 10, 25),
        note: "Count of affected bookings:\n\n```sql\nSELECT count(*)\nFROM bookings\nWHERE status = 'PENDING'\n  AND created_at BETWEEN '2026-12-22 09:00' AND '2026-12-22 10:00'\n  AND payment_status = 'CHARGED';\n```\n\n14 rows, all shuttle passes.",
        link: ["https://metabase.example.internal/question/4182-stuck-pass-bookings"],
      },
      { at: daysAgo(3, 15, 10), note: "Call with Karthik. Agreed to re-queue instead of giving up. Manual fix for the 14 today." },
      { at: daysAgo(2, 11, 5), note: "Ran the manual reconciliation for the 14 bookings. All moved to CONFIRMED, tickets issued.", status: "open" },
      { at: daysAgo(1, 16, 30), note: "PR up for the retry change.", link: ["https://github.com/acme-transit/rider-app/pull/1842"] },
      { at: daysAgo(0, 9, 15), status: "waiting", note: "Waiting on review from Karthik." },
    ],
    images: ["log-panel.png", "grafana-panel.png"],
  },
  {
    title: "Review fare cap per pass term",
    kind: "review",
    by: "Meera",
    opened: daysAgo(6, 14, 20),
    summary: "Meera asked for a review of the per-term fare cap before the January pass launch.",
    entries: [
      { at: daysAgo(6, 14, 22), link: ["https://github.com/acme-transit/rider-app/pull/1817"] },
      { at: daysAgo(5, 11, 0), note: "First pass done. Two comments: the cap key ignores the term start, and the overlap check runs a query per leg." },
      { at: daysAgo(4, 17, 45), status: "waiting", note: "Waiting for Meera's changes." },
    ],
  },
  {
    title: "Bus ETA drift on route 21G after timetable import",
    kind: "debug",
    by: "Ops channel",
    opened: daysAgo(9, 8, 30),
    summary: "ETAs on 21G are 6 to 9 minutes late since the 15 December timetable import.",
    entries: [
      { at: daysAgo(9, 9, 10), link: ["https://grafana.example.internal/d/eta-accuracy/eta-accuracy?var-route=21G", "ETA error by route"] },
      { at: daysAgo(8, 12, 0), note: "Stop sequence for trips after 14:00 is reversed in the import. Suspect the new CSV column order." },
      { at: daysAgo(7, 10, 30), note: "Asked the data team for the raw file from 15 December." },
    ],
  },
  {
    title: "Release 26.12.2 rider app",
    kind: "release",
    opened: daysAgo(2, 10, 0),
    summary: "Fortnightly release. Includes the pass instant-book flow and the payment retry fix if it is reviewed in time.",
    entries: [
      { at: daysAgo(2, 10, 5), note: "Cut the release branch. Migrations listed in the PR." },
      { at: daysAgo(1, 13, 0), status: "waiting", note: "Waiting for QA sign-off on sandbox." },
    ],
  },
  {
    title: "Depot list endpoint v2",
    kind: "feature",
    by: "Product",
    opened: daysAgo(12, 11, 0),
    summary: "New depot list with vehicle counts, for the fleet dashboard.",
    entries: [
      { at: daysAgo(12, 11, 30), note: "Design agreed: paginate by depot code, counts from the live store." },
      { at: daysAgo(8, 18, 10), link: ["https://github.com/acme-transit/fleet-service/pull/245"] },
      { at: daysAgo(4, 10, 0), note: "Addressed review comments. Load-tested at 200 rps, p95 41 ms." },
    ],
  },
  {
    title: "Rotate the Valkey password on the home server",
    kind: "ops",
    opened: daysAgo(15, 21, 0),
    entries: [{ at: daysAgo(15, 21, 5), note: "Update the secret in both namespaces, then restart the two consumers." }],
  },
  {
    title: "Ledger casebook rebuild",
    kind: "personal",
    opened: daysAgo(1, 20, 0),
    summary: "Turn the old ledger into a casebook I will actually use.",
    entries: [{ at: daysAgo(0, 8, 30), link: ["https://github.com/example/ledger/pull/12"] }],
  },
];

const CLOSED: [string, string, number, number, string, string?][] = [
  ["Pass trip counter out of sync after top-up", "debug", 190, 2, "Top-ups written only to Postgres were invisible to the counter in Valkey. Backfilled 312 passes and now write both in one call.", "https://github.com/acme-transit/rider-app/pull/1503"],
  ["Review ONDC search signing change", "review", 182, 1, "Approved after fixing the subscriber id in the signing key lookup.", "https://github.com/acme-transit/rider-app/pull/1511"],
  ["Release 26.06.2 rider app", "release", 176, 1, "Shipped on time. One hotfix the next day for a missing config value."],
  ["Payment gateway outage triage", "debug", 150, 0, "One gateway returned 502 for 40 minutes. Switched traffic to the backup gateway and wrote the runbook.", "https://github.com/acme-transit/rider-app/pull/1588"],
  ["Multimodal journey refund for failed legs", "feature", 140, 12, "Whole-order refund when any leg fails. Live for all cities.", "https://github.com/acme-transit/rider-app/pull/1602"],
  ["GIMS DB query optimisation", "feature", 120, 3, "Added two indexes and removed an N+1 in the trip lookup. p95 down from 380 ms to 45 ms.", "https://github.com/acme-transit/gims/pull/274"],
  ["Review vehicle tag erasure on waybill refresh", "review", 101, 1, "Approved. The null case only happens for CSV-only tags, which are out of scope.", "https://github.com/acme-transit/gims/pull/263"],
  ["GPS server alert at 3am", "ops", 88, 0, "Parse error rate crosses the 20% alert at the nightly trough. Raised the threshold for 02:00 to 05:00."],
  ["Pass instant-book flow", "feature", 70, 18, "Instant booking for pass holders, behind a city flag. Enabled in two cities.", "https://github.com/acme-transit/rider-app/pull/1730"],
  ["Release 26.10.1 rider app", "release", 60, 1, "Shipped. Migrations ran before deploy."],
  ["Sign-on for the new internal dashboard host", "ops", 45, 1, "Added the certificate, ingress annotation and SSO route."],
  ["Rider blocked but still able to book", "debug", 30, 2, "Blocking did not revoke tokens. Tokens are now revoked on block and the endpoint is rate limited.", "https://github.com/acme-transit/rider-app/pull/1796"],
  ["Old ticket QR codes after cancellation", "debug", 20, 1, "Dropped. The behaviour was intended: cancelled tickets fail at the validator."],
];

async function main() {
  await migrate();
  await exec(
    "TRUNCATE cases, case_events, case_links, attachments, case_ref_counters, places, place_events, visits, sessions, login_failures, imports, goals, notes RESTART IDENTITY CASCADE",
  );
  fs.rmSync(FILES_DIR, { recursive: true, force: true });
  const password = process.env.DEMO_PASSWORD ?? crypto.randomUUID();
  await setAccount("demo", password);

  const imageDir = process.env.DEMO_IMAGES;

  for (const [title, kind, ago, days, outcome, pr] of CLOSED) {
    const opened = daysAgo(ago, 10, 15);
    const dropped = outcome.startsWith("Dropped");
    await tx(async (c) => {
      const k = await createCase({ title, kind, opened_at: opened, requested_by: ago % 3 === 0 ? "Karthik" : "" }, c);
      await addEvent(c, k.id, "note", "Picked up. Notes and queries in the thread.", daysAgo(ago, 11, 0));
      if (pr) {
        await exec("INSERT INTO case_links (case_id, url, type, created_at) VALUES ($1, $2, $3, $4)", [k.id, pr, parseLink(pr).type, daysAgo(ago - days, 12)], c);
        await addEvent(c, k.id, "link", `Link added: ${parseLink(pr).title}.`, daysAgo(ago - days, 12));
      }
      const closedAt = daysAgo(ago - days, 17, 30);
      const status: Status = dropped ? "dropped" : "closed";
      await exec("UPDATE cases SET status = $2, closed_at = $3, outcome = $4 WHERE id = $1", [k.id, status, closedAt, outcome], c);
      await addEvent(c, k.id, "status", `Status changed from Open to ${STATUS_NAMES[status]}.`, closedAt);
    });
  }

  for (const d of CASES) {
    await tx(async (c) => {
      const k = await createCase({ title: d.title, kind: d.kind, requested_by: d.by, opened_at: d.opened }, c);
      await exec("UPDATE cases SET summary = $2, cause = $3, decision = $4, outcome = $5 WHERE id = $1", [
        k.id,
        d.summary ?? "",
        d.cause ?? "",
        d.decision ?? "",
        d.outcome ?? "",
      ], c);
      let status: Status = "open";
      for (const e of d.entries ?? []) {
        if (e.note) await addEvent(c, k.id, "note", e.note, e.at);
        if (e.link) {
          const [url, label] = e.link;
          const p = parseLink(url);
          await exec("INSERT INTO case_links (case_id, url, type, label, created_at) VALUES ($1, $2, $3, $4, $5)", [k.id, url, p.type, label ?? "", e.at], c);
          await addEvent(c, k.id, "link", `Link added: ${label || p.title}.`, e.at);
        }
        if (e.status && e.status !== status) {
          await addEvent(c, k.id, "status", `Status changed from ${STATUS_NAMES[status]} to ${STATUS_NAMES[e.status]}.`, e.at);
          await exec("UPDATE cases SET status = $2 WHERE id = $1", [k.id, e.status], c);
          status = e.status;
        }
      }
      for (const img of d.images ?? []) {
        const src = imageDir && path.join(imageDir, img);
        if (!src || !fs.existsSync(src)) continue;
        const key = `demo/${img}`;
        fs.mkdirSync(path.join(FILES_DIR, "demo"), { recursive: true });
        fs.copyFileSync(src, path.join(FILES_DIR, key));
        const at = daysAgo(3, 10, 40);
        await exec("INSERT INTO attachments (case_id, filename, content_type, size_bytes, storage_key, created_at) VALUES ($1, $2, 'image/png', $3, $4, $5)", [
          k.id,
          img,
          fs.statSync(src).size,
          key,
          at,
        ], c);
        await addEvent(c, k.id, "attachment", `Enclosure added: ${img}.`, at);
      }
    });
  }

  const places = ["Office", "Home", "Gym"];
  const ids: Record<string, number> = {};
  for (const p of places) ids[p] = (await row<{ id: number }>("INSERT INTO places (name) VALUES ($1) RETURNING id", [p]))!.id;
  const visit = (place: string, a: Date, b: Date | null) =>
    exec("INSERT INTO visits (place_id, arrived_at, left_at) VALUES ($1, $2, $3)", [ids[place], a, b]);
  for (let d = 56; d >= 1; d--) {
    const day = daysAgo(d);
    const dow = day.getDay();
    if (dow >= 1 && dow <= 5 && d % 11 !== 0) {
      const inM = 5 + ((d * 7) % 35);
      const outM = (d * 13) % 50;
      await visit("Office", daysAgo(d, 9, inM), daysAgo(d, 18, outM));
      await visit("Home", daysAgo(d, 19, 10 + (d % 30)), daysAgo(d - 1, 8, 30 + (d % 20)));
    } else if (dow === 6 && d % 2 === 0) {
      await visit("Gym", daysAgo(d, 10, 0), daysAgo(d, 11, 20));
    }
  }
  await visit("Home", daysAgo(0, 8, 40), null);

  const pending = (await rows<{ id: number; title: string }>("SELECT id, title FROM cases WHERE status IN ('open', 'waiting') ORDER BY last_activity_at DESC")).map((r) => r.id);
  const goal = (d: number, title: string, caseId: number | null, done: boolean) =>
    exec("INSERT INTO goals (day, title, case_id, done_at) VALUES ($1, $2, $3, $4)", [isoDate(daysAgo(d)), title, caseId, done ? daysAgo(d, 17, 0) : null]);
  await goal(0, "Reply to Karthik about the refund batch", pending[0] ?? null, true);
  await goal(0, "Get the depot list PR reviewed", pending[1] ?? null, false);
  await goal(0, "Write up the GPS feed findings", pending[2] ?? null, false);
  await goal(0, "1:1 prep", null, false);
  await goal(1, "Check Grafana after the hotpush", pending[3] ?? null, false);
  await goal(2, "Book the dentist", null, false);
  for (let d = 3; d <= 40; d++) {
    if ([0, 6].includes(daysAgo(d).getDay())) continue;
    await goal(d, "Standup notes", null, true);
    await goal(d, "Clear review queue", null, d % 4 !== 0);
  }
  const note = (d: number, title: string, body: string, caseId: number | null = null) =>
    exec("INSERT INTO notes (day, title, body, case_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $5)", [isoDate(daysAgo(d)), title, body, caseId, daysAgo(d, 9, 30)]);
  await note(0, "Standup", "- Yesterday: refund batch query, depot list review\n- Today: GPS feed write-up\n- Blocked: waiting on ops for the raw feed");
  await note(1, "Ops sync", "Ops want the shuttle pass fix before Thursday. Karthik will share the failing booking IDs.", pending[0] ?? null);
  await note(4, "", "Idea: cache the route lookup per depot instead of per request. Check the hit rate first.");
  await note(8, "Retro", "The hotpush took longer because the branch lagged main by two weeks. Rebase earlier next time.");

  const counts = await row<{ cases: number; visits: number }>("SELECT (SELECT count(*)::int FROM cases) AS cases, (SELECT count(*)::int FROM visits) AS visits");
  console.log(`demo: seeded ${counts!.cases} cases and ${counts!.visits} visits into ${dbName}; sign in as demo`);
  await closeDb();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
