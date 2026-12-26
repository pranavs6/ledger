import { Hono } from "hono";
import { raw } from "hono/html";
import type { Child, FC } from "hono/jsx";
import { getAccount } from "../auth.ts";
import { excerpt } from "../journal.ts";
import { LINK_TYPE_NAMES, parseLink } from "../links.ts";
import { type Disclosure, disclosure, type PeriodLink, presets, type ReportCase, reportRef } from "../report.ts";
import { isPendingCategory } from "../statuses.ts";
import { age, fmtDate, fmtDateTime, fmtDayShort, fmtHours, fmtShortDate, isDate, isoDate, tzAbbr } from "../time.ts";
import { ErrorSummary, type Errors, kindName, pageBoxes, plural, StatusTag } from "../views/components.tsx";
import { type Env, page } from "../web.tsx";

export const reportRoutes = new Hono<Env>();

const timeOpen = (k: ReportCase) => {
  if (!k.closed_at) return "";
  const a = age(k.opened_at, k.closed_at);
  return a === "just now" || a.endsWith("minutes") ? "under an hour" : a;
};

const CaseLink: FC<{ k: { ref: string; title: string } }> = ({ k }) => (
  <a class="govuk-link" href={`/cases/${k.ref}`}>
    {k.title}
  </a>
);

const Th: FC<{ text: string; num?: boolean; class?: string }> = ({ text, num, class: cls }) => (
  <th scope="col" class={`govuk-table__header${num ? " govuk-table__header--numeric" : ""}${cls ? ` ${cls}` : ""}`}>
    {text}
  </th>
);

function groupLinks(links: PeriodLink[]): [string, PeriodLink[]][] {
  const groups = new Map<string, PeriodLink[]>();
  const repos = new Set<string>();
  for (const l of links) {
    const p = parseLink(l.url);
    const repo = p.type === "pr" || p.type === "github";
    const key = repo ? p.detail : LINK_TYPE_NAMES[l.type];
    if (repo) repos.add(key);
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups.entries()].sort(
    (a, b) => Number(repos.has(b[0])) - Number(repos.has(a[0])) || b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
}

function summary(d: Disclosure): string[] {
  if (!d.worked.length && !d.goals.length && !d.journal.length) return ["Nothing was recorded in this period."];
  const cases: string[] = [];
  const writing: string[] = [];
  const evidence: string[] = [];
  const stillOpen = d.open.filter((c) => isPendingCategory(c.category)).length;
  if (d.worked.length) {
    cases.push(
      `${plural(d.worked.length, "case")} had activity in this period. ${plural(d.closed.length, "case was", "cases were")} closed and ${stillOpen} ${stillOpen === 1 ? "is" : "are"} still open.`,
    );
    const kinds = new Map<string, number>();
    for (const c of d.worked) kinds.set(kindName(c.kind), (kinds.get(kindName(c.kind)) ?? 0) + 1);
    cases.push(`By kind: ${[...kinds.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ")}.`);
  }
  const written = [d.notes ? plural(d.notes, "note") + " on cases" : "", d.journal.length ? plural(d.journal.length, "daily note") : ""].filter(Boolean);
  if (written.length) writing.push(`${written.join(" and ")} ${d.notes + d.journal.length === 1 ? "was" : "were"} written.`);
  if (d.goals.length) {
    const done = d.goals.filter((g) => g.done).length;
    writing.push(`${done} of ${plural(d.goals.length, "goal")} ${done === 1 ? "was" : "were"} done (${Math.round((done / d.goals.length) * 100)}%).`);
  }
  if (d.links.length) evidence.push(`${plural(d.links.length, "link")} ${d.links.length === 1 ? "was" : "were"} attached, ${d.links.filter((l) => l.type === "pr").length} of them pull requests.`);
  if (d.places.length) evidence.push(`Time at places: ${d.places.map((p) => `${p.place} ${fmtHours(p.seconds)}`).join(", ")}.`);
  return [cases, writing, evidence].filter((p) => p.length).map((p) => p.join(" "));
}

reportRoutes.get("/", async (c) => {
  const all = presets();
  const errors: Errors = {};
  let from = c.req.query("from") ?? "";
  let to = c.req.query("to") ?? "";
  let preset = all.find((p) => p.id === c.req.query("preset"));
  if (from || to) {
    if (!isDate(from)) errors.from = "Enter a real start date";
    if (!isDate(to)) errors.to = "Enter a real end date";
    if (!errors.from && !errors.to && from > to) errors.to = "The end date must be on or after the start date";
    preset = undefined;
  }
  if (Object.keys(errors).length || (!from && !to)) preset ??= all[0];
  if (preset) {
    from = preset.from;
    to = preset.to;
  }
  const valid = !Object.keys(errors).length;
  const [d, account] = await Promise.all([valid ? disclosure(from, to) : undefined, getAccount()]);
  const ref = reportRef(from, to);
  const period = `${fmtDate(from)} to ${fmtDate(to)}`;
  const printStyle = pageBoxes(ref, `Work report, ${period}`);
  const prepared = new Date();

  const sections: { id: string; title: string; count?: number; body: Child }[] = [];
  if (d?.closed.length) {
    sections.push({
      id: "closed",
      title: "Cases closed",
      count: d.closed.length,
      body: (
        <table class="govuk-table lg-doctable">
          <caption class="govuk-visually-hidden">Cases closed in the period</caption>
          <thead class="govuk-table__head">
            <tr class="govuk-table__row">
              <Th text="Reference" class="lg-doctable__ref" />
              <Th text="Case" />
              <Th text="Kind" />
              <Th text="Status" />
              <Th text="Requested by" />
              <Th text="Opened" />
              <Th text="Closed" />
              <Th text="Time open" />
              <Th text="Outcome" class="lg-doctable__wide" />
            </tr>
          </thead>
          <tbody class="govuk-table__body">
            {d.closed.map((k) => (
              <tr class="govuk-table__row">
                <td class="govuk-table__cell lg-doctable__ref" data-label="Reference">
                  <span class="lg-ref">{k.ref}</span>
                </td>
                <td class="govuk-table__cell lg-doctable__case" data-label="Case">
                  <CaseLink k={k} />
                </td>
                <td class="govuk-table__cell" data-label="Kind">
                  {kindName(k.kind)}
                </td>
                <td class="govuk-table__cell" data-label="Status">
                  <StatusTag status={k.status} />
                </td>
                <td class="govuk-table__cell" data-label="Requested by">
                  {k.requested_by || <span class="lg-muted">Not recorded</span>}
                </td>
                <td class="govuk-table__cell lg-nowrap" data-label="Opened">
                  {fmtShortDate(k.opened_at)}
                </td>
                <td class="govuk-table__cell lg-nowrap" data-label="Closed">
                  {fmtShortDate(k.closed_at)}
                </td>
                <td class="govuk-table__cell lg-nowrap" data-label="Time open">
                  {timeOpen(k)}
                </td>
                <td class="govuk-table__cell lg-doctable__wide" data-label="Outcome">
                  {k.outcome ? excerpt(k.outcome, 160) : <span class="lg-muted">No outcome recorded</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ),
    });
  }
  if (d?.open.length) {
    sections.push({
      id: "open",
      title: "Still open",
      count: d.open.length,
      body: (
        <table class="govuk-table lg-doctable">
          <caption class="govuk-visually-hidden">Cases worked in the period and not closed in it</caption>
          <thead class="govuk-table__head">
            <tr class="govuk-table__row">
              <Th text="Reference" class="lg-doctable__ref" />
              <Th text="Case" />
              <Th text="Kind" />
              <Th text="Status" />
              <Th text="Opened" />
              <Th text="Last activity" />
            </tr>
          </thead>
          <tbody class="govuk-table__body">
            {d.open.map((k) => (
              <tr class="govuk-table__row">
                <td class="govuk-table__cell lg-doctable__ref" data-label="Reference">
                  <span class="lg-ref">{k.ref}</span>
                </td>
                <td class="govuk-table__cell lg-doctable__case" data-label="Case">
                  <CaseLink k={k} />
                </td>
                <td class="govuk-table__cell" data-label="Kind">
                  {kindName(k.kind)}
                </td>
                <td class="govuk-table__cell" data-label="Status">
                  <StatusTag status={k.status} />
                </td>
                <td class="govuk-table__cell lg-nowrap" data-label="Opened">
                  {fmtShortDate(k.opened_at)}
                </td>
                <td class="govuk-table__cell lg-nowrap" data-label="Last activity">
                  {fmtShortDate(k.last_activity_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ),
    });
  }
  if (d?.links.length) {
    sections.push({
      id: "enclosures",
      title: "Enclosures",
      count: d.links.length,
      body: (
        <>
          <p class="govuk-body lg-muted lg-print-quiet">Pull requests and links attached to cases in the period, grouped by repository or tool.</p>
          {groupLinks(d.links).map(([group, list]) => (
            <div class="lg-encl">
              <h3 class="govuk-heading-s lg-encl__title">
                {group} <span class="lg-count">{list.length}</span>
              </h3>
              <ul class="lg-encl__list">
                {list.map((l) => {
                  const p = parseLink(l.url);
                  return (
                    <li class="lg-encl__item">
                      <span class="lg-encl__link">
                        <a class="govuk-link" href={l.url} rel="noreferrer noopener">
                          {p.pr ? `#${p.pr.number}` : p.title}
                        </a>
                        {l.label && l.label !== p.title ? <span class="lg-encl__label"> {l.label}</span> : null}
                      </span>
                      <span class="lg-encl__case">
                        <span class="lg-ref">{l.ref}</span> {l.case_title}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </>
      ),
    });
  }
  if (d && (d.goals.length || d.journal.length)) {
    const days: [string, typeof d.goals][] = [];
    for (const g of d.goals) {
      const last = days.at(-1);
      if (last && last[0] === g.day) last[1].push(g);
      else days.push([g.day, [g]]);
    }
    sections.push({
      id: "days",
      title: "Goals and notes",
      body: (
        <>
          {days.length > 0 && (
            <>
              <h3 class="govuk-heading-s">Daily goals</h3>
              <table class="govuk-table lg-doctable lg-goaltable">
                <caption class="govuk-visually-hidden">Goals by day</caption>
                <thead class="govuk-table__head">
                  <tr class="govuk-table__row">
                    <Th text="Day" />
                    <Th text="Done" num />
                    <Th text="Goals" class="lg-doctable__wide" />
                  </tr>
                </thead>
                <tbody class="govuk-table__body">
                  {days.map(([day, list]) => (
                    <tr class="govuk-table__row">
                      <td class="govuk-table__cell lg-nowrap" data-label="Day">
                        <a class="govuk-link" href={`/day/${day}`}>
                          {fmtDayShort(day)}
                        </a>
                      </td>
                      <td class="govuk-table__cell govuk-table__cell--numeric lg-nowrap" data-label="Done">
                        {list.filter((g) => g.done).length} of {list.length}
                      </td>
                      <td class="govuk-table__cell lg-doctable__wide" data-label="Goals">
                        <ul class="lg-goalline">
                          {list.map((g) => (
                            <li class={g.done ? "" : "lg-goalline--open"}>
                              {g.title}
                              {g.ref && <span class="lg-muted"> ({g.ref})</span>}
                              {!g.done && <span class="govuk-visually-hidden"> (not done)</span>}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          {d.journal.length > 0 && (
            <>
              <h3 class="govuk-heading-s">Daily notes</h3>
              <ul class="lg-notelist">
                {d.journal.map((n) => (
                  <li>
                    <span class="lg-notelist__day">{fmtDayShort(n.day)}</span>
                    <a class="govuk-link" href={`/notes/${n.id}`}>
                      {n.title || excerpt(n.body, 90)}
                    </a>
                    {n.ref && <span class="lg-muted"> ({n.ref})</span>}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ),
    });
  }

  return page(
    c,
    { title: `Work report ${ref}`, nav: "report", error: !valid, head: <style>{raw(printStyle)}</style> },
    <>
      <ErrorSummary errors={errors} />
      <div class="lg-reportbar lg-print-hide">
        <nav class="lg-chips lg-reportbar__presets" aria-label="Period">
          {all.map((p) => (
            <a class={`lg-chip${preset?.id === p.id ? " lg-chip--on" : ""}`} href={`/report?preset=${p.id}`} aria-current={preset?.id === p.id ? "true" : undefined}>
              {p.label}
            </a>
          ))}
        </nav>
        <form method="get" action="/report" class="lg-reportbar__range" novalidate>
          <label class="lg-reportbar__label" for="from">
            From
          </label>
          <input class={`govuk-input lg-reportbar__date${errors.from ? " govuk-input--error" : ""}`} type="date" id="from" name="from" value={from} max={isoDate()} />
          <label class="lg-reportbar__label" for="to">
            to
          </label>
          <input class={`govuk-input lg-reportbar__date${errors.to ? " govuk-input--error" : ""}`} type="date" id="to" name="to" value={to} />
          <button type="submit" class="govuk-button govuk-button--secondary lg-button-small" data-module="govuk-button">
            Show
          </button>
          <button type="button" class="govuk-button govuk-button--secondary lg-button-small lg-js-only" data-print>
            Print
          </button>
        </form>
      </div>

      {d && (
        <article class="lg-doc">
          <header class="lg-doc__head">
            <p class="lg-doc__ref">
              Report reference <strong class="lg-ref">{ref}</strong>
            </p>
            <h1 class="govuk-heading-l lg-doc__title">Work report</h1>
            <dl class="govuk-summary-list govuk-summary-list--no-border lg-doc__meta">
              <div class="govuk-summary-list__row">
                <dt class="govuk-summary-list__key">Period</dt>
                <dd class="govuk-summary-list__value">{period}</dd>
              </div>
              <div class="govuk-summary-list__row">
                <dt class="govuk-summary-list__key">Prepared</dt>
                <dd class="govuk-summary-list__value">
                  {fmtDateTime(prepared)} {tzAbbr(prepared)}
                </dd>
              </div>
              {account && (
                <div class="govuk-summary-list__row">
                  <dt class="govuk-summary-list__key">Prepared for</dt>
                  <dd class="govuk-summary-list__value">{account.username}</dd>
                </div>
              )}
              {sections.length > 0 && (
                <div class="govuk-summary-list__row">
                  <dt class="govuk-summary-list__key">Contents</dt>
                  <dd class="govuk-summary-list__value">
                    <ol class="lg-doc__contents">
                      {sections.map((s) => (
                        <li>
                          <a class="govuk-link" href={`#${s.id}`}>
                            {s.title}
                          </a>
                          {s.count !== undefined && <span class="lg-muted"> ({s.count})</span>}
                        </li>
                      ))}
                    </ol>
                  </dd>
                </div>
              )}
            </dl>
          </header>

          <section class="lg-doc__section" aria-labelledby="summary-title">
            <h2 class="govuk-heading-m lg-doc__h" id="summary-title">
              Summary
            </h2>
            {summary(d).map((line) => (
              <p class="govuk-body lg-doc__summary">{line}</p>
            ))}
          </section>

          {sections.map((s, i) => (
            <section class="lg-doc__section" id={s.id} aria-labelledby={`${s.id}-title`}>
              <h2 class="govuk-heading-m lg-doc__h" id={`${s.id}-title`}>
                {i + 1}. {s.title}
                {s.count !== undefined && <span class="lg-count"> {s.count}</span>}
              </h2>
              {s.body}
            </section>
          ))}

          <p class="govuk-body-s lg-muted lg-doc__end">
            End of report {ref}. {d.closed.length ? "Closed cases are listed by closing date." : ""}
          </p>
        </article>
      )}
    </>,
  );
});
