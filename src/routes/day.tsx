import { Hono } from "hono";
import { listGoals } from "../goals.ts";
import { caseEventsOn, type DayEvent, entriesOn, excerpt, visitsOn } from "../journal.ts";
import { fmtDay, fmtHours, fmtTime, isDate, isoDate, shiftDays, startOfDay } from "../time.ts";
import { calData, MiniCal, monthOf } from "../views/calendar.tsx";
import { plural, Written } from "../views/components.tsx";
import { AddGoal, GoalCount, GoalList } from "../views/goals.tsx";
import { type Env, page } from "../web.tsx";
import { NoteCard } from "./notes.tsx";

export const dayRoutes = new Hono<Env>();

dayRoutes.get("/", (c) => c.redirect(`/day/${isoDate()}`));

dayRoutes.get("/:date", async (c) => {
  const day = c.req.param("date");
  if (!isDate(day)) return c.notFound();
  const today = isoDate();
  const month = monthOf(c.req.query("month"), day);
  const [goals, notes, events, visits, cal] = await Promise.all([listGoals(day), entriesOn(day), caseEventsOn(day), visitsOn(day), calData(month)]);
  const byCase: { ref: string; title: string; events: DayEvent[] }[] = [];
  for (const e of events) {
    let g = byCase.find((x) => x.ref === e.ref);
    if (!g) byCase.push((g = { ref: e.ref, title: e.title, events: [] }));
    g.events.push(e);
  }
  const next = `/day/${day}`;
  const rel = day === today ? "Today" : day === shiftDays(today, -1) ? "Yesterday" : day === shiftDays(today, 1) ? "Tomorrow" : "";

  return page(
    c,
    { title: fmtDay(day), nav: day === today ? "today" : "notes" },
    <div class="lg-split">
      <div class="lg-split__main">
        <nav class="lg-daynav" aria-label="Days">
          <a class="govuk-link" href={`/day/${shiftDays(day, -1)}`} rel="prev">
            <span aria-hidden="true">&lsaquo; </span>Previous day
          </a>
          {day !== today && (
            <a class="govuk-link" href={`/day/${today}`}>
              Today
            </a>
          )}
          <a class="govuk-link" href={`/day/${shiftDays(day, 1)}`} rel="next">
            Next day<span aria-hidden="true"> &rsaquo;</span>
          </a>
        </nav>
        {rel && <span class="govuk-caption-l">{rel}</span>}
        <h1 class="govuk-heading-l">{fmtDay(day)}</h1>

        <section class="lg-daysec" id="goals" aria-labelledby="goals-title">
          <div class="lg-daysec__head">
            <h2 class="govuk-heading-m" id="goals-title">
              Goals
            </h2>
            <GoalCount goals={goals} />
          </div>
          {goals.length ? <GoalList goals={goals} next={`${next}#goals`} today={today} /> : <p class="govuk-body lg-muted">No goals.</p>}
          <AddGoal day={day} next={`${next}#goals`} label={day === today ? "Add a goal for today" : `Add a goal for ${fmtDay(day)}`} />
        </section>

        <section class="lg-daysec" id="notes" aria-labelledby="notes-title">
          <div class="lg-daysec__head">
            <h2 class="govuk-heading-m" id="notes-title">
              Notes
            </h2>
            <a class="govuk-link" href={`/notes/new?day=${day}`}>
              Write a note<span class="govuk-visually-hidden"> for {fmtDay(day)}</span>
            </a>
          </div>
          {notes.length ? (
            notes.map((n) => (
              <div id={`n-${n.id}`}>
                <NoteCard n={n} showDay={false} />
              </div>
            ))
          ) : (
            <p class="govuk-body lg-muted">No notes.</p>
          )}
        </section>

        <section class="lg-daysec" id="cases" aria-labelledby="cases-title">
          <div class="lg-daysec__head">
            <h2 class="govuk-heading-m" id="cases-title">
              Case activity
            </h2>
            {byCase.length > 0 && <span class="lg-muted">{plural(byCase.length, "case")}</span>}
          </div>
          {byCase.length ? (
            <ul class="lg-dayacts">
              {byCase.map((g) => (
                <li class="lg-dayact">
                  <a class="govuk-link lg-dayact__title" href={`/cases/${g.ref}`}>
                    <span class="lg-ref">{g.ref}</span> {g.title}
                  </a>
                  <ul class="lg-dayact__events">
                    {g.events.map((e) => (
                      <li class={`lg-dayact__event lg-dayact__event--${e.type}`}>
                        <span class="lg-dayact__time">{fmtTime(e.at)}</span>
                        <Written at={e.at} tz={e.recorded_tz} />
                        <span class="lg-dayact__body">{e.type === "note" ? excerpt(e.body, 200) : e.body}</span>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <p class="govuk-body lg-muted">No case activity.</p>
          )}
        </section>

        <section class="lg-daysec" id="places" aria-labelledby="places-title">
          <h2 class="govuk-heading-m" id="places-title">
            Places
          </h2>
          {visits.length ? (
            <ul class="lg-dayvisits">
              {visits.map((v) => (
                <li>
                  <strong>{v.place}</strong>{" "}
                  <span class="lg-muted">
                    {v.arrived_at && v.arrived_at.getTime() >= startOfDay(day).getTime() ? fmtTime(v.arrived_at) : "before midnight"} to{" "}
                    {v.left_at ? fmtTime(v.left_at) : "now"}, {fmtHours(Math.max(0, v.seconds))}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p class="govuk-body lg-muted">No visits recorded.</p>
          )}
        </section>
      </div>
      <aside class="lg-split__side">
        <section class="lg-sidebox" aria-label="Calendar">
          <MiniCal data={cal} selected={day} monthHref={(m) => `/day/${day}?month=${m}`} />
        </section>
      </aside>
    </div>,
  );
});
