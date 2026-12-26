import { Hono } from "hono";
import { getCase, listKinds, REF_PATTERN } from "../cases.ts";
import { search, searchCount } from "../search.ts";
import { CATEGORIES, CATEGORY_NAMES, isCategory, isStatus, statuses } from "../statuses.ts";
import { CaseRows } from "../views/caselist.tsx";
import { kindName, Pager, plural } from "../views/components.tsx";
import { type Env, page } from "../web.tsx";

export const searchRoutes = new Hono<Env>();

const PAGE = 30;

searchRoutes.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const statusParam = c.req.query("status") ?? "";
  const status =
    statusParam === "pending" || isStatus(statusParam) || (statusParam.startsWith("is:") && isCategory(statusParam.slice(3)))
      ? statusParam
      : undefined;
  const all = statuses();
  const groups = CATEGORIES.filter((cat) => status === `is:${cat}` || all.filter((s) => s.category === cat).length > 1);
  const kinds = await listKinds();
  const kindParam = c.req.query("kind") ?? "";
  const kind = kinds.some((k) => k.name === kindParam) ? kindParam : undefined;
  const pageNo = Math.max(1, Number(c.req.query("page")) || 1);

  if (REF_PATTERN.test(q)) {
    const hit = await getCase(q);
    if (hit) return c.redirect(`/cases/${hit.ref}`);
  }

  const [shown, total] = await Promise.all([search({ q, status, kind, limit: PAGE, offset: (pageNo - 1) * PAGE }), searchCount({ q, status, kind })]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const from = (pageNo - 1) * PAGE + 1;
  const link = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (status) u.set("status", status);
    if (kind) u.set("kind", kind);
    if (p > 1) u.set("page", String(p));
    const s = u.toString();
    return `/search${s ? `?${s}` : ""}`;
  };

  return page(
    c,
    { title: q ? `Search: ${q}` : "Search", nav: "search" },
    <>
      <h1 class="govuk-heading-l">{q ? "Search results" : "All cases"}</h1>
      <form method="get" action="/search" class="lg-searchform" role="search">
        <div class="govuk-form-group lg-searchform__q">
          <label class="govuk-label govuk-label--s" for="q">
            Search cases, notes and links
          </label>
          <div class="lg-quick__row">
            <input class="govuk-input" id="q" name="q" type="search" value={q} enterkeyhint="search" autocomplete="off" spellcheck={false} />
            <button type="submit" class="govuk-button lg-quick__button" data-module="govuk-button">
              Search
            </button>
          </div>
        </div>
        <div class="lg-searchform__filters">
          <div class="govuk-form-group">
            <label class="govuk-label govuk-label--s" for="status">
              Status
            </label>
            <select class="govuk-select" id="status" name="status">
              <option value="">Any</option>
              <option value="pending" selected={status === "pending"}>
                Open or waiting
              </option>
              {groups.map((cat) => (
                <option value={`is:${cat}`} selected={status === `is:${cat}`}>
                  Any {CATEGORY_NAMES[cat].toLowerCase()}
                </option>
              ))}
              {all.map((s) => (
                <option value={s.name} selected={status === s.name}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div class="govuk-form-group">
            <label class="govuk-label govuk-label--s" for="kind">
              Kind
            </label>
            <select class="govuk-select" id="kind" name="kind">
              <option value="">Any</option>
              {kinds.map((k) => (
                <option value={k.name} selected={kind === k.name}>
                  {kindName(k.name)}
                </option>
              ))}
            </select>
          </div>
        </div>
      </form>
      {shown.length === 0 ? (
        <p class="govuk-body">{q ? "No cases match. Try fewer words, a PR number or a name." : "No cases yet."}</p>
      ) : (
        <>
          <p class="govuk-body lg-resultcount">
            <strong>{plural(total, q ? "result" : "case")}</strong>
            {pages > 1 && <span class="lg-muted">, showing {from} to {from + shown.length - 1}</span>}
            <span class="lg-muted">{q ? ", best match first." : ", most recent activity first."}</span>
          </p>
          <CaseRows cases={shown} showStatus />
          <Pager current={pageNo} pages={pages} href={link} />
        </>
      )}
    </>,
  );
});
