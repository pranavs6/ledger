import { Hono } from "hono";
import type { FC } from "hono/jsx";
import { countClosedSince, type Kind, lastUsedKind, listKinds, listPending } from "../cases.ts";
import { listEarlier, listGoals } from "../goals.ts";
import { entriesOn, excerpt } from "../journal.ts";
import { pendingStatuses } from "../statuses.ts";
import { fmtDay, isoDate, startOfWeek } from "../time.ts";
import { calData, MiniCal, monthOf } from "../views/calendar.tsx";
import { CaseRows } from "../views/caselist.tsx";
import { kindName, plural } from "../views/components.tsx";
import { AddGoal, GoalCount, GoalList } from "../views/goals.tsx";
import type { Env } from "../web.tsx";
import { page } from "../web.tsx";

export const todayRoutes = new Hono<Env>();

export interface Chip {
  value?: string;
  text: string;
  n: number;
}

export const FilterChips: FC<{ label: string; chips: Chip[]; current?: string; href: (v?: string) => string }> = ({ label, chips, current, href }) => (
  <nav class="lg-chips" aria-label={label}>
    {chips.map((c) => {
      const on = (c.value ?? "") === (current ?? "");
      return (
        <a class={`lg-chip${on ? " lg-chip--on" : ""}`} href={href(c.value)} aria-current={on ? "true" : undefined}>
          {c.text} <span class="lg-chip__n">{c.n}</span>
        </a>
      );
    })}
  </nav>
);

export function kindChips(cases: { kind: string | null }[], kinds: Kind[]): Chip[] {
  const n = (k: string | null) => cases.filter((c) => c.kind === k).length;
  const out: Chip[] = [{ text: "All kinds", n: cases.length }];
  for (const k of kinds) if (n(k.name)) out.push({ value: k.name, text: kindName(k.name), n: n(k.name) });
  if (n(null)) out.push({ value: "none", text: "No kind", n: n(null) });
  return out;
}

export const matchKind = (kind: string | undefined) => (c: { kind: string | null }) =>
  !kind ? true : kind === "none" ? !c.kind : c.kind === kind;

export const validKind = (raw: string | undefined, kinds: Kind[]) =>
  raw && (raw === "none" || kinds.some((k) => k.name === raw)) ? raw : undefined;

export function filterHref(base: string, current: Record<string, string | undefined>, hash = "") {
  return (key: string) => (value?: string) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, [key]: value })) if (v) u.set(k, v);
    const s = u.toString();
    return `${base}${s ? `?${s}` : ""}${hash}`;
  };
}

const QuickCase: FC<{ kinds: Kind[]; kind?: string }> = ({ kinds, kind }) => (
  <form method="post" action="/cases" class="lg-quick" novalidate>
    <label class="govuk-label govuk-label--s" for="title">
      New case
    </label>
    <div class="lg-quick__row">
      <input class="govuk-input" id="title" name="title" type="text" autocomplete="off" enterkeyhint="go" maxlength={300} />
      <button type="submit" class="govuk-button lg-quick__button" data-module="govuk-button">
        Open case
      </button>
    </div>
    <fieldset class="lg-kindpick">
      <legend class="govuk-visually-hidden">Kind</legend>
      {kinds.map((k) => (
        <label class="lg-kindpick__item">
          <input type="radio" name="kind" value={k.name} checked={k.name === kind} />
          <span>{kindName(k.name)}</span>
        </label>
      ))}
    </fieldset>
    <p class="govuk-body-s lg-quick__more">
      <a class="govuk-link" href="/cases/new">
        Add details as well
      </a>
    </p>
  </form>
);

todayRoutes.get("/", async (c) => {
  const today = isoDate();
  const month = monthOf(c.req.query("month"), today);
  const [goals, earlier, pending, closed, kinds, lastKind, notes, cal] = await Promise.all([
    listGoals(today),
    listEarlier(today),
    listPending(),
    countClosedSince(startOfWeek()),
    listKinds(),
    lastUsedKind(),
    entriesOn(today),
    calData(month),
  ]);
  const now = new Date();
  const kind = validKind(c.req.query("kind"), kinds);
  const statusParam = c.req.query("status");
  const used = pendingStatuses().filter((st) => pending.some((x) => x.status === st.name));
  const status = used.some((st) => st.name === statusParam) ? statusParam : undefined;
  const byKind = pending.filter(matchKind(kind));
  const byStatus = pending.filter((x) => !status || x.status === status);
  const shown = byKind
    .filter((x) => !status || x.status === status)
    .sort((a, b) => b.last_activity_at.getTime() - a.last_activity_at.getTime() || b.id - a.id);
  const href = filterHref("/", { status, kind }, "#pending");

  return page(
    c,
    { title: "Today", nav: "today" },
    <div class="lg-today">
      <div class="lg-today__main">
        <section class="lg-goalbox lg-today__goals" id="today" aria-labelledby="today-title">
          <div class="lg-goalbox__head">
            <h1 class="govuk-heading-l lg-goalbox__title" id="today-title">
              Today
            </h1>
            <span class="lg-goalbox__date">{fmtDay(today)}</span>
            <GoalCount goals={goals} />
          </div>
          {goals.length > 0 ? (
            <GoalList goals={goals} next="/#today" />
          ) : (
            <p class="govuk-body lg-muted lg-goalbox__empty">No goals yet. What has to get done today?</p>
          )}
          <AddGoal day={today} next="/#today" label="Add a goal for today" />
          {earlier.length > 0 && (
            <details class="lg-earlier" data-remember="earlier">
              <summary class="lg-earlier__summary">From earlier ({earlier.length})</summary>
              <GoalList goals={earlier} next="/#today" earlier today={today} />
            </details>
          )}
        </section>

        <section class="lg-pending" id="pending" aria-labelledby="pending-title">
          <div class="lg-pending__head">
            <h2 class="govuk-heading-m lg-pending__title" id="pending-title">
              Pending cases <span class="lg-count">{pending.length}</span>
            </h2>
            <a class="govuk-link lg-pending__board" href={`/board${kind ? `?kind=${kind}` : ""}`}>
              Board view
            </a>
          </div>
          {pending.length > 0 && (
            <div class="lg-filters">
              <FilterChips
                label="Filter by status"
                current={status}
                href={href("status")}
                chips={[
                  { text: "All", n: byKind.length },
                  ...used.map((st) => ({ value: st.name, text: st.label, n: byKind.filter((x) => x.status === st.name).length })),
                ]}
              />
              <FilterChips label="Filter by kind" current={kind} href={href("kind")} chips={kindChips(byStatus, kinds)} />
            </div>
          )}
          {shown.length > 0 ? (
            <CaseRows cases={shown} now={now} showStatus />
          ) : (
            <p class="govuk-body lg-muted">{pending.length ? "No pending cases match these filters." : "Nothing pending."}</p>
          )}
          {closed > 0 && (
            <p class="govuk-body lg-muted lg-pending__closed">
              {plural(closed, "case")} closed this week.{" "}
              <a class="govuk-link" href="/report?preset=this-week">
                See this week
              </a>
            </p>
          )}
        </section>
      </div>

      <div class="lg-today__aside">
        <div class="lg-today__side">
          <QuickCase kinds={kinds} kind={lastKind} />
          <section class="lg-sidebox lg-today__notes" aria-labelledby="notes-title">
            <h2 class="govuk-heading-s lg-sidebox__title" id="notes-title">
              Notes today
            </h2>
            {notes.length > 0 ? (
              <ul class="lg-mininotes">
                {notes.map((n) => (
                  <li>
                    <a class="govuk-link" href={`/notes/${n.id}`}>
                      {n.title || excerpt(n.body, 70)}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p class="govuk-body-s lg-muted">Nothing written yet.</p>
            )}
            <p class="govuk-body-s lg-sidebox__links">
              <a class="govuk-link" href={`/notes/new?day=${today}`}>
                Write a note
              </a>
              <a class="govuk-link" href={`/day/${today}`}>
                See the whole day
              </a>
            </p>
          </section>
        </div>

        <section class="lg-sidebox lg-today__cal" id="calendar" aria-label="Calendar">
          <MiniCal data={cal} selected={today} monthHref={(m) => `/?month=${m}#calendar`} />
        </section>
      </div>
    </div>,
  );
});
