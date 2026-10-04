// Page chrome, after loci's base.html: a blue header with the service name,
// a Menu button that opens a grouped panel, then GOV.UK Service Navigation
// for the everyday pages. No Crown, no GOV.UK wordmark.
import type { Child, FC, PropsWithChildren } from "hono/jsx";
import { raw } from "hono/html";
import type { Theme } from "../auth.ts";

export type Nav = "today" | "calendar" | "journal" | "tasks" | "links" | "places" | "settings" | "account";

const PRIMARY: [Nav, string, string][] = [
  ["today", "Today", "/"],
  ["calendar", "Calendar", "/calendar"],
  ["journal", "Journal", "/journal"],
  ["tasks", "Tasks", "/tasks/board"],
  ["links", "Links", "/links"],
  ["places", "My locations", "/places"],
];

// The tab bar along the bottom of a phone's screen. Links is in the Menu.
const TABS: [Nav, string, string, string][] = [
  ["today", "Today", "/", "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"],
  ["calendar", "Calendar", "/calendar", "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"],
  ["journal", "Journal", "/journal", "M6 3h12v18H6zM9 8h6M9 12h6M9 16h3"],
  ["tasks", "Tasks", "/tasks/board", "M4 4h5v16H4zM10 4h5v10h-5zM16 4h4v13h-4z"],
  ["places", "Places", "/places", "M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"],
];

const MENU: { heading: string; items: [string, string, string][] }[] = [
  {
    heading: "Work",
    items: [
      ["/calendar", "Calendar", "Goals, journal and due dates by month"],
      ["/journal/new", "Write in journal", "Add an entry for today or another day"],
      ["/tasks/board", "Task board", "Tasks as columns, plus statuses and domains"],
      ["/tasks", "All tasks", "Filter and sort as a list"],
      ["/links", "Links", "Docs, dashboards and references"],
    ],
  },
  {
    heading: "Places",
    items: [
      ["/places", "My locations", "Places, their geofences and logging"],
      ["/places/log", "Location log", "Every arrival and departure"],
    ],
  },
  {
    heading: "Account",
    items: [
      ["/profile", "Profile", "Password, appearance and sessions"],
      ["/activity", "Activity", "Everything done on this service"],
    ],
  },
];

// Runs before first paint: tells govuk-frontend JS is on, and resolves
// "system" so the dark theme does not flash.
const BOOT = `document.body.className += ' js-enabled' + ('noModule' in HTMLScriptElement.prototype ? ' govuk-frontend-supported' : '');`;

export const Flash: FC<{ text: string }> = ({ text }) => (
  <div class="govuk-notification-banner govuk-notification-banner--success" role="alert" data-module="govuk-notification-banner">
    <div class="govuk-notification-banner__header">
      <h2 class="govuk-notification-banner__title">Success</h2>
    </div>
    <div class="govuk-notification-banner__content">
      <p class="govuk-notification-banner__heading">{text}</p>
    </div>
  </div>
);

export const Layout: FC<
  PropsWithChildren<{
    title: string;
    nav?: Nav;
    wide?: boolean;
    /** Full-width band above the page content, as on the GOV.UK homepage. */
    hero?: Child;
    /** Load MapLibre and client/map.ts. */
    map?: boolean;
    username?: string;
    theme: Theme;
    flash?: string;
  }>
> = ({ title, nav, wide, hero, map, username, theme, flash, children }) => (
  <html lang="en-GB" class="govuk-template" data-theme={theme}>
    <head>
      <meta charset="utf-8" />
      <title>{title} - Ledger</title>
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="theme-color" content="#1d70b8" />
      <meta name="color-scheme" content={theme === "system" ? "light dark" : theme} />
      <link rel="icon" type="image/svg+xml" href="/static/favicon.svg" />
      <link rel="apple-touch-icon" href="/static/icon-180.png" />
      <link rel="manifest" href="/static/manifest.webmanifest" />
      <meta name="apple-mobile-web-app-title" content="Ledger" />
      <meta name="mobile-web-app-capable" content="yes" />
      <link rel="stylesheet" href="/assets/govuk-frontend.min.css" />
      {map && <link rel="stylesheet" href="/assets/maplibre/maplibre-gl.css" />}
      <link rel="stylesheet" href="/static/ledger.css" />
    </head>
    <body class="govuk-template__body">
      <script>{raw(BOOT)}</script>
      <a href="#main-content" class="govuk-skip-link" data-module="govuk-skip-link">
        Skip to main content
      </a>

      <header class="lg-header">
        <div class="govuk-width-container lg-header__inner">
          <a href="/" class="lg-header__brand">
            LEDGER
          </a>
          {username && (
            <button type="button" class="lg-header__menu" id="menu-toggle" aria-controls="menu-panel" aria-expanded="false">
              <svg class="lg-header__chev" width="16" height="10" viewBox="0 0 16 10" fill="none" focusable="false" aria-hidden="true">
                <path d="M1.5 1.5 8 8l6.5-6.5" stroke="currentColor" stroke-width="2.5" />
              </svg>
              Menu
            </button>
          )}
        </div>
      </header>

      {username && (
        <nav class="lg-menu" id="menu-panel" aria-label="Menu" hidden>
          <div class="govuk-width-container">
            <div class="govuk-grid-row">
              {MENU.map((g) => (
                <div class="govuk-grid-column-one-third">
                  <h2 class="lg-menu__heading">{g.heading}</h2>
                  <ul class="lg-menu__list">
                    {g.items.map(([href, text, desc]) => (
                      <li>
                        <a href={href} class="lg-menu__link">
                          {text}
                        </a>
                        <span class="lg-menu__desc">{desc}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            <div class="lg-menu__foot">
              <form method="post" action="/profile/theme" class="lg-menu__themes" aria-label="Appearance">
                <span class="lg-menu__desc">Appearance:</span>
                {(["system", "light", "dark"] as Theme[]).map((t) => (
                  <button type="submit" name="theme" value={t} class="lg-menu__theme" aria-pressed={String(theme === t)}>
                    {t === "system" ? "Match system" : t === "light" ? "Light" : "Dark"}
                  </button>
                ))}
              </form>
              <form method="post" action="/logout" class="lg-inline-form">
                <button type="submit" class="lg-menu__link lg-link-button">
                  Sign out
                </button>
                <span class="lg-menu__desc"> Signed in as {username}</span>
              </form>
            </div>
          </div>
        </nav>
      )}

      {username && (
        <section aria-label="Service information" class="govuk-service-navigation" data-module="govuk-service-navigation">
          <div class="govuk-width-container">
            <div class="govuk-service-navigation__container">
              <nav aria-label="Menu" class="govuk-service-navigation__wrapper">
                <ul class="govuk-service-navigation__list" id="navigation">
                  {PRIMARY.map(([key, text, href]) => (
                    <li class={`govuk-service-navigation__item${nav === key ? " govuk-service-navigation__item--active" : ""}`}>
                      <a class="govuk-service-navigation__link" href={href} aria-current={nav === key ? "true" : undefined}>
                        {nav === key ? <strong class="govuk-service-navigation__active-fallback">{text}</strong> : text}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
            </div>
          </div>
        </section>
      )}

      {hero}
      <div class={`lg-page ${wide ? "lg-wide-container" : "govuk-width-container"}`}>
        <main class="govuk-main-wrapper" id="main-content">
          {flash && <Flash text={flash} />}
          {children}
        </main>
      </div>

      {username && (
        <nav class="lg-tabbar" aria-label="Sections">
          <ul class="lg-tabbar__list">
            {TABS.map(([key, text, href, d]) => (
              <li>
                <a class={`lg-tabbar__link${nav === key ? " lg-tabbar__link--active" : ""}`} href={href} aria-current={nav === key ? "true" : undefined}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" focusable="false" aria-hidden="true">
                    <path d={d} stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
                  </svg>
                  {text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {username && (
        <footer class="govuk-footer">
          <div class="govuk-width-container">
            <div class="govuk-footer__navigation">
              {MENU.map((g) => (
                <div class="govuk-footer__section govuk-grid-column-one-third">
                  <h2 class="govuk-footer__heading govuk-heading-m">{g.heading}</h2>
                  <ul class="govuk-footer__list">
                    {g.items.map(([href, text]) => (
                      <li class="govuk-footer__list-item">
                        <a class="govuk-footer__link" href={href}>
                          {text}
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </footer>
      )}

      <script type="module" src="/static/build/boot.js"></script>
      {map && <script type="module" src="/static/build/map.js"></script>}
    </body>
  </html>
);
