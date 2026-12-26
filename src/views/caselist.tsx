import type { FC } from "hono/jsx";
import { raw } from "hono/html";
import type { Case } from "../cases.ts";
import { HL_START, HL_STOP } from "../search.ts";
import { isPending } from "../statuses.ts";
import { age, ago, fmtShortDate } from "../time.ts";
import { kindName, StatusTag } from "./components.tsx";

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export const highlight = (s: string) =>
  raw(escapeHtml(s).replaceAll(HL_START, "<mark>").replaceAll(HL_STOP, "</mark>"));

export const STALE_DAYS = 7;

export const isStale = (c: Case, now: Date = new Date()) =>
  isPending(c.status) && now.getTime() - c.last_activity_at.getTime() >= STALE_DAYS * 86_400_000;

export const oldness = (d: Date, now: Date = new Date()) => {
  const a = age(d, now);
  return a === "just now" ? "new" : `${a} old`;
};

type Row = Case & { snippet?: string | null };

export const CaseRows: FC<{ cases: Row[]; showStatus?: boolean; now?: Date; head?: boolean }> = ({
  cases,
  showStatus = false,
  now = new Date(),
  head = true,
}) => (
  <ul class={`lg-rows${showStatus ? " lg-rows--status" : ""}`}>
    {head && (
      <li class="lg-row lg-row--head" aria-hidden="true">
        <span class="lg-row__title">Case</span>
        <span class="lg-row__meta">
          <span class="lg-row__ref">Reference</span>
          {showStatus && <span class="lg-row__status">Status</span>}
          <span class="lg-row__kind">Kind</span>
          <span class="lg-row__who">Requested by</span>
          <span class="lg-row__age">Opened</span>
          <span class="lg-row__activity">Last activity</span>
        </span>
      </li>
    )}
    {cases.map((c) => {
      const pending = isPending(c.status);
      const stale = isStale(c, now);
      return (
        <li class={`lg-row${stale ? " lg-row--stale" : ""}`}>
          <a class="govuk-link lg-row__title" href={`/cases/${c.ref}`}>
            {c.title}
          </a>
          <span class="lg-row__meta">
            <span class="lg-row__ref">{c.ref}</span>
            {showStatus && (
              <span class="lg-row__status">
                <StatusTag status={c.status} />
              </span>
            )}
            <span class="lg-row__kind">{kindName(c.kind)}</span>
            {c.requested_by ? <span class="lg-row__who">{c.requested_by}</span> : <span class="lg-row__who lg-row__none"></span>}
            <span class="lg-row__age">{pending ? oldness(c.opened_at, now) : fmtShortDate(c.opened_at)}</span>
            <span class={`lg-row__activity${stale ? " lg-stale" : ""}`}>
              {stale ? `quiet ${age(c.last_activity_at, now)}` : <span class="lg-row__wide">{ago(c.last_activity_at, now)}</span>}
            </span>
          </span>
          {c.snippet && <span class="lg-row__snippet">{highlight(c.snippet)}</span>}
        </li>
      );
    })}
  </ul>
);
