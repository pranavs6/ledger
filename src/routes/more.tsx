import { Hono } from "hono";
import { type Env, page } from "../web.tsx";

export const moreRoutes = new Hono<Env>();

const LINKS: [string, string, string][] = [
  ["/search", "Search", "Every case, note and link, with filters."],
  ["/report", "Report", "What happened this week, last month or since June."],
  ["/day", "Day view", "Goals, notes, case activity and places for any day."],
  ["/location", "Places", "Visits and hours from the iPhone automation."],
  ["/settings", "Settings", "Kinds, location token, password and sessions."],
];

moreRoutes.get("/", (c) =>
  page(
    c,
    { title: "More", nav: "more" },
    <>
      <h1 class="govuk-heading-l govuk-visually-hidden">More</h1>
      <form method="get" action="/search" class="lg-searchform lg-more__search" role="search">
        <label class="govuk-label govuk-label--s" for="q">
          Search cases, notes and links
        </label>
        <div class="lg-quick__row">
          <input class="govuk-input" id="q" name="q" type="search" enterkeyhint="search" autocomplete="off" spellcheck={false} />
          <button type="submit" class="govuk-button lg-quick__button" data-module="govuk-button">
            Search
          </button>
        </div>
      </form>
      <ul class="lg-more">
        {LINKS.map(([href, text, hint]) => (
          <li>
            <a class="lg-more__link" href={href}>
              <span class="lg-more__text">{text}</span>
              <span class="lg-more__hint">{hint}</span>
            </a>
          </li>
        ))}
      </ul>
    </>,
  ),
);
