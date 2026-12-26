import { Hono } from "hono";
import { getAccount } from "../auth.ts";
import { InputError } from "../cases.ts";
import { currentVisit, deletePlace, deleteVisit, endVisit, listPlaces, recentVisits, renamePlace, weeklyHours } from "../location.ts";
import { ago, fmtDate, fmtDayMonth, fmtHours, fmtShortDate, fmtTime, isoDate, localInput, parseLocal } from "../time.ts";
import { type Errors, ErrorSummary, Written } from "../views/components.tsx";
import { type Ctx, type Env, flash, form, intParam, page } from "../web.tsx";

export const locationRoutes = new Hono<Env>();

const WEEKS = 8;

async function locationPage(c: Ctx, errors: Errors = {}) {
  const [now, hours, visits, places, account] = await Promise.all([
    currentVisit(),
    weeklyHours(WEEKS),
    recentVisits(14),
    listPlaces(),
    getAccount(),
  ]);
  const totals = new Map<string, number>();
  for (const h of hours) totals.set(h.place, (totals.get(h.place) ?? 0) + h.seconds);
  const names = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!);
  const weeks = [...new Set(hours.map((h) => h.week.getTime()))].sort((a, b) => b - a).map((t) => new Date(t));
  const cell = (w: Date, p: string) => hours.find((h) => h.week.getTime() === w.getTime() && h.place === p)?.seconds ?? 0;

  return page(
    c,
    { title: "Location", nav: "location", error: Object.keys(errors).length > 0 },
    <>
      <ErrorSummary errors={errors} />
      <h1 class="govuk-heading-l">Location</h1>
      {now ? (
        <div class="govuk-inset-text lg-now">
          At <strong>{now.place}</strong> since {fmtTime(now.arrived_at)}
          {isoDate(now.arrived_at!) !== isoDate() && ` on ${fmtDate(now.arrived_at)}`}.
          <details class="govuk-details lg-now__end">
            <summary class="govuk-details__summary">
              <span class="govuk-details__summary-text">I have left</span>
            </summary>
            <div class="govuk-details__text">
              <form method="post" action={`/location/visits/${now.id}/end`} novalidate>
                <div class={`govuk-form-group${errors.left_at ? " govuk-form-group--error" : ""}`}>
                  <label class="govuk-label govuk-label--s" for="left_at">
                    Left at
                  </label>
                  {errors.left_at && <p class="govuk-error-message">{errors.left_at}</p>}
                  <input class="govuk-input" type="datetime-local" id="left_at" name="left_at" value={localInput(new Date())} />
                </div>
                <button type="submit" class="govuk-button govuk-button--secondary lg-button-small" data-module="govuk-button">
                  End visit
                </button>
              </form>
            </div>
          </details>
        </div>
      ) : (
        <p class="govuk-body lg-muted">
          {places.length ? "Not at any of your places." : "No visits yet."}
          {!account?.location_token_created_at && (
            <>
              {" "}
              <a class="govuk-link" href="/settings#location">
                Set up the iPhone Shortcut
              </a>
              .
            </>
          )}
        </p>
      )}

      <h2 class="govuk-heading-m lg-section">Hours per week</h2>
      {weeks.length === 0 ? (
        <p class="govuk-body lg-muted">Nothing recorded in the last {WEEKS} weeks.</p>
      ) : (
        <div class="lg-scroll">
          <table class="govuk-table lg-hours">
            <thead class="govuk-table__head">
              <tr class="govuk-table__row">
                <th scope="col" class="govuk-table__header">Week of</th>
                {names.map((n) => (
                  <th scope="col" class="govuk-table__header govuk-table__header--numeric">
                    {n}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody class="govuk-table__body">
              {weeks.map((w) => (
                <tr class="govuk-table__row">
                  <th scope="row" class="govuk-table__header lg-nowrap">
                    {fmtDayMonth(w)}
                  </th>
                  {names.map((n) => (
                    <td class="govuk-table__cell govuk-table__cell--numeric lg-nowrap">{cell(w, n) ? fmtHours(cell(w, n)) : <span class="lg-muted">0</span>}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2 class="govuk-heading-m lg-section">Recent visits</h2>
      {visits.length === 0 ? (
        <p class="govuk-body lg-muted">None yet.</p>
      ) : (
        <ul class="lg-visits">
          {visits.map((v) => (
            <li class="lg-visits__item">
              <span class="lg-visits__place">{v.place}</span>
              <span class="lg-visits__time">
                {v.arrived_at ? `${fmtShortDate(v.arrived_at)}, ${fmtTime(v.arrived_at)}` : "Arrival not recorded"}
                {" to "}
                {v.left_at
                  ? isoDate(v.left_at) === (v.arrived_at && isoDate(v.arrived_at))
                    ? fmtTime(v.left_at)
                    : `${fmtShortDate(v.left_at)}, ${fmtTime(v.left_at)}`
                  : "now"}
                <Written at={v.arrived_at ?? v.left_at} tz={v.recorded_tz} />
              </span>
              <span class="lg-visits__dur">
                {v.arrived_at && v.left_at
                  ? fmtHours((v.left_at.getTime() - v.arrived_at.getTime()) / 1000)
                  : v.arrived_at
                    ? `${ago(v.arrived_at).replace(" ago", "")} so far`
                    : ""}
              </span>
              <form method="post" action={`/location/visits/${v.id}/delete`} class="lg-inline-form lg-visits__remove" data-confirm="Remove this visit?">
                <button type="submit" class="lg-link-button govuk-link lg-small-action">
                  Remove<span class="govuk-visually-hidden"> visit to {v.place}</span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}

      <h2 class="govuk-heading-m lg-section">Places</h2>
      <p class="govuk-body">Places are added the first time the Shortcut sends their name. Renaming one to an existing name merges them.</p>
      {places.length === 0 ? (
        <p class="govuk-body lg-muted">None yet.</p>
      ) : (
        <ul class="lg-places">
          {places.map((p) => (
            <li class="lg-places__item">
              <form method="post" action={`/location/places/${p.id}`} class="lg-places__form" novalidate>
                <label class="govuk-visually-hidden" for={`place-${p.id}`}>
                  Name of {p.name}
                </label>
                <input class="govuk-input" id={`place-${p.id}`} name="name" value={p.name} autocomplete="off" />
                <button type="submit" class="govuk-button govuk-button--secondary lg-button-small" data-module="govuk-button">
                  Rename
                </button>
              </form>
              <span class="lg-muted lg-places__meta">
                {p.visits === 1 ? "1 visit" : `${p.visits} visits`}
                {p.last_at && `, last ${fmtShortDate(p.last_at)}`}
              </span>
              <form method="post" action={`/location/places/${p.id}/delete`} class="lg-inline-form" data-confirm={`Delete ${p.name} and all its visits?`}>
                <button type="submit" class="lg-link-button govuk-link lg-small-action">
                  Delete<span class="govuk-visually-hidden"> {p.name}</span>
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>,
  );
}

locationRoutes.get("/", (c) => locationPage(c));

locationRoutes.post("/visits/:id/end", async (c) => {
  const f = await form(c);
  const at = f.left_at ? parseLocal(f.left_at) : new Date();
  if (!at) {
    c.status(400);
    return locationPage(c, { left_at: "Enter a real date and time" });
  }
  try {
    if (await endVisit(intParam(c), at)) flash(c, "Visit ended");
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return locationPage(c, { [e.field]: e.message });
  }
  return c.redirect("/location");
});

locationRoutes.post("/visits/:id/delete", async (c) => {
  await deleteVisit(intParam(c));
  return c.redirect("/location");
});

locationRoutes.post("/places/:id", async (c) => {
  const f = await form(c);
  try {
    const r = await renamePlace(intParam(c), f.name);
    if (r === "merged") flash(c, `Merged into ${f.name.trim()}`);
    if (r === "renamed") flash(c, "Place renamed");
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return locationPage(c, { place: e.message });
  }
  return c.redirect("/location");
});

locationRoutes.post("/places/:id/delete", async (c) => {
  await deletePlace(intParam(c));
  flash(c, "Place deleted");
  return c.redirect("/location");
});
