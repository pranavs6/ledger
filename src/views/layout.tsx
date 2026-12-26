import crypto from "node:crypto";
import { zone } from "../zone.ts";
import type { Child, FC, PropsWithChildren } from "hono/jsx";
import { raw } from "hono/html";

export type Nav = "today" | "board" | "new" | "notes" | "more" | "search" | "report" | "location" | "settings";

const PRIMARY: [Nav, string, string][] = [
  ["today", "Today", "/"],
  ["board", "Board", "/board"],
  ["notes", "Notes", "/notes"],
  ["search", "Search", "/search"],
  ["report", "Report", "/report"],
  ["location", "Places", "/location"],
];

const TABS: [Nav, string, string, string][] = [
  ["today", "Today", "/", "M5 12.5l4.5 4.5L19 7.5"],
  ["board", "Board", "/board", "M4 4h4.5v16H4zM10 4h4.5v10H10zM16 4h4v7h-4z"],
  ["new", "New", "/cases/new", "M12 5v14M5 12h14"],
  ["notes", "Notes", "/notes", "M6 3h9l3 3v15H6zM9 11h6M9 15h6"],
  ["more", "More", "/more", "M5 12h.01M12 12h.01M19 12h.01"],
];

const MORE: Nav[] = ["more", "search", "report", "location", "settings"];

export const BOOT = `document.body.className += ' js-enabled' + ('noModule' in HTMLScriptElement.prototype ? ' govuk-frontend-supported' : '');`;
export const BOOT_HASH = `sha256-${crypto.createHash("sha256").update(BOOT).digest("base64")}`;

export const Flash: FC<{ text: string }> = ({ text }) => (
  <div class="govuk-notification-banner govuk-notification-banner--success" role="alert" data-module="govuk-notification-banner">
    <div class="govuk-notification-banner__header">
      <h2 class="govuk-notification-banner__title">Done</h2>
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
    signedIn: boolean;
    flash?: string;
    head?: Child;
  }>
> = ({ title, nav, signedIn, flash, head, children }) => (
  <html lang="en-GB" class="govuk-template" data-tz={zone()}>
    <head>
      <meta charset="utf-8" />
      <script src="/static/tz.js"></script>
      <title>{title} - Ledger</title>
      <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
      <meta name="theme-color" content="#1d70b8" />
      <meta name="format-detection" content="telephone=no" />
      <link rel="icon" type="image/svg+xml" href="/static/favicon.svg" />
      <link rel="apple-touch-icon" href="/static/icon-180.png" />
      <link rel="manifest" href="/static/manifest.webmanifest" />
      <meta name="apple-mobile-web-app-title" content="Ledger" />
      <meta name="mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-capable" content="yes" />
      <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
      <link rel="stylesheet" href="/assets/govuk-frontend.min.css" />
      <link rel="stylesheet" href="/static/ledger.css" />
      {head}
    </head>
    <body class={`govuk-template__body${signedIn ? " lg-signed-in" : ""}`}>
      <script>{raw(BOOT)}</script>
      <a href="#main-content" class="govuk-skip-link" data-module="govuk-skip-link">
        Skip to main content
      </a>

      <header class="lg-header">
        <div class="govuk-width-container lg-header__inner">
          <a href="/" class="lg-header__brand">
            Ledger
          </a>
          {signedIn && (
            <a href="/settings" class={`lg-header__link${nav === "settings" ? " lg-header__link--active" : ""}`}>
              Settings
            </a>
          )}
        </div>
      </header>

      {signedIn && (
        <nav class="lg-nav" aria-label="Sections">
          <div class="govuk-width-container">
            <ul class="lg-nav__list">
              {PRIMARY.map(([key, text, href]) => (
                <li class={`lg-nav__item${nav === key ? " lg-nav__item--active" : ""}`}>
                  <a class="lg-nav__link" href={href} aria-current={nav === key ? "page" : undefined}>
                    {text}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </nav>
      )}

      <div class="govuk-width-container lg-page">
        <main class="govuk-main-wrapper" id="main-content">
          {flash && <Flash text={flash} />}
          {children}
        </main>
      </div>

      {signedIn && (
        <nav class="lg-tabbar" aria-label="Sections">
          <ul class="lg-tabbar__list">
            {TABS.map(([key, text, href, d]) => {
              const on = nav === key || (key === "more" && nav !== undefined && MORE.includes(nav));
              return (
              <li>
                <a class={`lg-tabbar__link${on ? " lg-tabbar__link--active" : ""}`} href={href} aria-current={on ? "page" : undefined}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" focusable="false" aria-hidden="true">
                    <path d={d} stroke="currentColor" stroke-width={key === "more" ? "3.5" : "2"} stroke-linejoin="round" stroke-linecap="round" />
                  </svg>
                  {text}
                </a>
              </li>
              );
            })}
          </ul>
        </nav>
      )}

      <script type="module" src="/static/build/boot.js"></script>
    </body>
  </html>
);
