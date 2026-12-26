import type { Child, FC, PropsWithChildren } from "hono/jsx";
import { raw } from "hono/html";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import { type Category, statusOf } from "../statuses.ts";
import { fmtDateTime, fmtDayMonth, fmtTime, isoDate, offsetMinutes, tzAbbr } from "../time.ts";

export type Errors = Record<string, string>;

export const CATEGORY_COLOURS: Record<Category, string> = { open: "blue", waiting: "yellow", closed: "green", dropped: "grey" };

export const Tag: FC<PropsWithChildren<{ colour?: string }>> = ({ colour, children }) => (
  <strong class={`govuk-tag${colour && colour !== "blue" ? ` govuk-tag--${colour}` : ""}`}>{children}</strong>
);

export const StatusTag: FC<{ status: string }> = ({ status }) => {
  const s = statusOf(status);
  return <Tag colour={CATEGORY_COLOURS[s.category]}>{s.label}</Tag>;
};

export const kindName = (k: string | null | undefined) => (k ? k.charAt(0).toUpperCase() + k.slice(1) : "No kind");

export const ErrorSummary: FC<{ errors: Errors }> = ({ errors }) => {
  const keys = Object.keys(errors);
  if (!keys.length) return null;
  return (
    <div class="govuk-error-summary" data-module="govuk-error-summary">
      <div role="alert">
        <h2 class="govuk-error-summary__title">There is a problem</h2>
        <div class="govuk-error-summary__body">
          <ul class="govuk-list govuk-error-summary__list">
            {keys.map((k) => (
              <li>
                <a href={`#${k}`}>{errors[k]}</a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};

interface FieldProps {
  name: string;
  id?: string;
  label: string;
  hint?: string;
  error?: string;
  labelClass?: string;
  hideLabel?: boolean;
}

const fieldId = (p: FieldProps) => p.id ?? p.name;

const describedBy = (p: FieldProps) =>
  [p.hint && `${fieldId(p)}-hint`, p.error && `${fieldId(p)}-error`].filter(Boolean).join(" ") || undefined;

const Group: FC<PropsWithChildren<FieldProps & { class?: string }>> = (p) => (
  <div class={`govuk-form-group${p.error ? " govuk-form-group--error" : ""}${p.class ? ` ${p.class}` : ""}`}>
    <label class={`govuk-label ${p.hideLabel ? "govuk-visually-hidden" : (p.labelClass ?? "govuk-label--s")}`} for={fieldId(p)}>
      {p.label}
    </label>
    {p.hint && (
      <div id={`${fieldId(p)}-hint`} class="govuk-hint">
        {p.hint}
      </div>
    )}
    {p.error && (
      <p id={`${fieldId(p)}-error`} class="govuk-error-message">
        <span class="govuk-visually-hidden">Error:</span> {p.error}
      </p>
    )}
    {p.children}
  </div>
);

export const Input: FC<
  FieldProps & {
    value?: string | null;
    type?: string;
    width?: string;
    autocomplete?: string;
    spellcheck?: boolean;
    list?: string;
    inputmode?: "decimal" | "email" | "none" | "numeric" | "search" | "tel" | "text" | "url";
    autofocus?: boolean;
    required?: boolean;
    class?: string;
  }
> = (p) => (
  <Group {...p} class={p.class}>
    <input
      class={`govuk-input${p.width ? ` govuk-input--width-${p.width}` : ""}${p.error ? " govuk-input--error" : ""}`}
      id={fieldId(p)}
      name={p.name}
      type={p.type ?? "text"}
      value={p.value ?? ""}
      autocomplete={p.autocomplete}
      spellcheck={p.spellcheck}
      list={p.list}
      inputmode={p.inputmode}
      autofocus={p.autofocus}
      required={p.required}
      aria-describedby={describedBy(p)}
    />
  </Group>
);

export const Textarea: FC<FieldProps & { value?: string | null; rows?: number; autofocus?: boolean }> = (p) => (
  <Group {...p}>
    <textarea
      class={`govuk-textarea lg-textarea${p.error ? " govuk-textarea--error" : ""}`}
      id={fieldId(p)}
      name={p.name}
      rows={p.rows ?? 5}
      autofocus={p.autofocus}
      aria-describedby={describedBy(p)}
      data-grow=""
    >
      {p.value ?? ""}
    </textarea>
  </Group>
);

export interface Option {
  value: string;
  text: string;
}

export const Select: FC<FieldProps & { options: Option[]; value?: string | null }> = (p) => (
  <Group {...p}>
    <select class={`govuk-select${p.error ? " govuk-select--error" : ""}`} id={fieldId(p)} name={p.name} aria-describedby={describedBy(p)}>
      {p.options.map((o) => (
        <option value={o.value} selected={String(p.value ?? "") === o.value}>
          {o.text}
        </option>
      ))}
    </select>
  </Group>
);

export const Button: FC<PropsWithChildren<{ variant?: "secondary" | "warning"; name?: string; value?: string; class?: string }>> = ({
  variant,
  name,
  value,
  class: cls,
  children,
}) => (
  <button
    type="submit"
    class={`govuk-button${variant ? ` govuk-button--${variant}` : ""}${cls ? ` ${cls}` : ""}`}
    data-module="govuk-button"
    data-prevent-double-click="true"
    name={name}
    value={value}
  >
    {children}
  </button>
);

export const LinkButton: FC<{ action: string; label: Child; hidden?: Record<string, string>; confirm?: string }> = ({
  action,
  label,
  hidden,
  confirm,
}) => (
  <form method="post" action={action} class="lg-inline-form" data-confirm={confirm}>
    {hidden && Object.entries(hidden).map(([k, v]) => <input type="hidden" name={k} value={v} />)}
    <button type="submit" class="lg-link-button govuk-link">
      {label}
    </button>
  </form>
);

export const Markdown: FC<{ src: string; empty?: string }> = ({ src, empty }) => {
  if (!src.trim()) return empty ? <p class="govuk-body lg-muted">{empty}</p> : null;
  return <div class="lg-prose">{raw(renderMarkdown(src))}</div>;
};

export function writtenElsewhere(at: Date | null | undefined, tz: string | null | undefined): string {
  if (!at || !tz) return "";
  try {
    if (offsetMinutes(at, tz) === offsetMinutes(at)) return "";
    const day = isoDate(at, tz) === isoDate(at) ? "" : `${fmtDayMonth(at, tz)} `;
    return `${day}${fmtTime(at, tz)} ${tzAbbr(at, tz)} where written`;
  } catch {
    return "";
  }
}

export const Written: FC<{ at: Date | null | undefined; tz: string | null | undefined }> = ({ at, tz }) => {
  const text = writtenElsewhere(at, tz);
  return text ? (
    <span class="lg-written">
      <span class="lg-written__sep"> · </span>
      {text}
    </span>
  ) : null;
};

export function pageBoxes(left: string, right: string, printed: Date = new Date()): string {
  const q = (t: string) => `"${t.replace(/["\\<>]/g, "")}"`;
  const box = "font-family: arial, sans-serif; font-size: 9pt; color: #0b0c0c;";
  return [
    "@page {",
    `@top-left { content: ${q(left)}; ${box} font-weight: bold; }`,
    `@top-right { content: ${q(right)}; ${box} }`,
    `@bottom-left { content: ${q(`Printed ${fmtDateTime(printed)} ${tzAbbr(printed)}`)}; ${box} }`,
    `@bottom-right { content: "Page " counter(page) " of " counter(pages); ${box} }`,
    "}",
  ].join(" ");
}

export function renderMarkdown(src: string): string {
  return sanitizeHtml(marked.parse(src, { async: false, gfm: true, breaks: true }), {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat(["del", "input"]),
    allowedAttributes: { a: ["href", "title"], input: ["type", "checked", "disabled"], code: ["class"] },
    allowedSchemes: ["http", "https", "mailto"],
    transformTags: { a: sanitizeHtml.simpleTransform("a", { class: "govuk-link", rel: "noreferrer noopener" }) },
  });
}

export const Pagination: FC<{ prev?: string; next?: string }> = ({ prev, next }) =>
  prev || next ? (
    <nav class="govuk-pagination govuk-pagination--block" aria-label="Pagination">
      {prev && (
        <div class="govuk-pagination__prev">
          <a class="govuk-link govuk-pagination__link" href={prev} rel="prev">
            <span class="govuk-pagination__link-title">Previous page</span>
          </a>
        </div>
      )}
      {next && (
        <div class="govuk-pagination__next">
          <a class="govuk-link govuk-pagination__link" href={next} rel="next">
            <span class="govuk-pagination__link-title">Next page</span>
          </a>
        </div>
      )}
    </nav>
  ) : null;

export function pageList(current: number, pages: number): (number | null)[] {
  const keep = new Set([1, pages, current - 1, current, current + 1].filter((n) => n >= 1 && n <= pages));
  const out: (number | null)[] = [];
  let last = 0;
  for (const n of [...keep].sort((a, b) => a - b)) {
    if (n - last > 1) out.push(null);
    out.push(n);
    last = n;
  }
  return out;
}

export const Pager: FC<{ current: number; pages: number; href: (n: number) => string }> = ({ current, pages, href }) =>
  pages > 1 ? (
    <nav class="govuk-pagination lg-pager" aria-label="Pages">
      {current > 1 && (
        <div class="govuk-pagination__prev">
          <a class="govuk-link govuk-pagination__link" href={href(current - 1)} rel="prev">
            <svg class="govuk-pagination__icon govuk-pagination__icon--prev" xmlns="http://www.w3.org/2000/svg" height="13" width="15" aria-hidden="true" focusable="false" viewBox="0 0 15 13">
              <path d="m6.5938-0.0078125-6.7266 6.7266 6.7441 6.4062 1.377-1.449-4.1856-3.9768h12.896v-2h-12.984l4.2931-4.293-1.414-1.414z"></path>
            </svg>
            <span class="govuk-pagination__link-title">
              Previous<span class="govuk-visually-hidden"> page</span>
            </span>
          </a>
        </div>
      )}
      <ul class="govuk-pagination__list">
        {pageList(current, pages).map((n) =>
          n === null ? (
            <li class="govuk-pagination__item govuk-pagination__item--ellipses">&#8943;</li>
          ) : (
            <li class={`govuk-pagination__item${n === current ? " govuk-pagination__item--current" : ""}`}>
              <a class="govuk-link govuk-pagination__link" href={href(n)} aria-label={`Page ${n}`} aria-current={n === current ? "page" : undefined}>
                {n}
              </a>
            </li>
          ),
        )}
      </ul>
      {current < pages && (
        <div class="govuk-pagination__next">
          <a class="govuk-link govuk-pagination__link" href={href(current + 1)} rel="next">
            <span class="govuk-pagination__link-title">
              Next<span class="govuk-visually-hidden"> page</span>
            </span>
            <svg class="govuk-pagination__icon govuk-pagination__icon--next" xmlns="http://www.w3.org/2000/svg" height="13" width="15" aria-hidden="true" focusable="false" viewBox="0 0 15 13">
              <path d="m8.107-0.0078125-1.4136 1.414 4.2926 4.293h-12.986v2h12.896l-4.1855 3.9766 1.377 1.4492 6.7441-6.4062-6.7246-6.7266z"></path>
            </svg>
          </a>
        </div>
      )}
    </nav>
  ) : null;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
