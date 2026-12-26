import { Hono } from "hono";
import { BOARD_CLOSED_DAYS, type BoardCase, listBoard, listKinds } from "../cases.ts";
import { isPending, pendingStatuses, statuses } from "../statuses.ts";
import { fmtDayMonth } from "../time.ts";
import { oldness } from "../views/caselist.tsx";
import { kindName, StatusTag, Tag } from "../views/components.tsx";
import { type Env, page } from "../web.tsx";
import { FilterChips, filterHref, kindChips, matchKind, validKind } from "./today.tsx";

export const boardRoutes = new Hono<Env>();

interface Column {
  id: string;
  target: string;
  accepts: string[];
  category: string;
  title: string;
  label?: string;
}

boardRoutes.get("/", async (c) => {
  const [kinds, all] = await Promise.all([listKinds(), listBoard()]);
  const kind = validKind(c.req.query("kind"), kinds);
  const cases = all.cases.filter(matchKind(kind));
  const extra = kind && kind !== "none" ? await listBoard(kind) : all;
  const back = `/board${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`;
  const now = new Date();
  const allStatuses = statuses();
  const closedNames = allStatuses.filter((s) => s.category === "closed").map((s) => s.name);
  const columns: Column[] = [
    ...pendingStatuses().map((s) => ({ id: s.name, target: s.name, accepts: [s.name], category: s.category, title: "" })),
    { id: "closed", target: closedNames[0] ?? "", accepts: closedNames, category: "closed", title: `last ${BOARD_CLOSED_DAYS} days`, label: "Closed" },
  ];

  const Card = ({ k }: { k: BoardCase }) => (
    <li class="lg-card" draggable="true" data-ref={k.ref}>
      <a class="govuk-link lg-card__title" href={`/cases/${k.ref}`}>
        {k.title}
      </a>
      <span class="lg-card__meta">
        <span class="lg-ref">{k.ref}</span>
        <span>{kindName(k.kind)}</span>
        <span>{!isPending(k.status) && k.closed_at ? `closed ${fmtDayMonth(k.closed_at)}` : oldness(k.opened_at, now)}</span>
        {k.goal_today && <span class="lg-card__goal">today</span>}
      </span>
      <form method="post" action={`/cases/${k.ref}/status`} class="lg-card__move">
        <input type="hidden" name="next" value={back} />
        <label class="govuk-visually-hidden" for={`move-${k.ref}`}>
          Status of {k.title}
        </label>
        <select class="govuk-select lg-card__select" id={`move-${k.ref}`} name="status">
          {allStatuses.map((s) => (
            <option value={s.name} selected={s.name === k.status}>
              {s.label}
            </option>
          ))}
        </select>
        <button type="submit" class="govuk-button govuk-button--secondary lg-button-small lg-card__go" data-module="govuk-button">
          Move
        </button>
      </form>
    </li>
  );

  return page(
    c,
    { title: "Board", nav: "board" },
    <>
      <div class="lg-titlerow">
        <h1 class="govuk-heading-l">Board</h1>
        <a class="govuk-link" href="/cases/new">
          New case
        </a>
      </div>
      <FilterChips label="Filter by kind" current={kind} href={filterHref("/board", { kind })("kind")} chips={kindChips(all.cases, kinds)} />
      <p class="govuk-body-s lg-muted lg-board__hint">
        <span class="lg-hint-drag">Drag a card to another column, or change its status underneath.</span>
        <span class="lg-hint-touch">Swipe across for more columns. Change a status to move a card.</span>
      </p>
      <div class="lg-board" data-board style={`--cols: ${columns.length}`}>
        {columns.map(({ id, target, accepts, category, title, label }) => {
          const list = cases.filter((k) => accepts.includes(k.status));
          return (
            <section class={`lg-column lg-column--${category}`} aria-labelledby={`col-${id}`}>
              <h2 class="lg-column__title" id={`col-${id}`}>
                {label ? <Tag colour="green">{label}</Tag> : <StatusTag status={id} />}
                {title && <span class="lg-column__name">{title}</span>}
                <span class="lg-column__count" data-count>
                  {list.length}
                </span>
              </h2>
              <ol class="lg-column__list" data-status={target} data-accepts={accepts.join(" ")}>
                {list.map((k) => (
                  <Card k={k} />
                ))}
              </ol>
              {list.length === 0 && <p class="govuk-body-s lg-muted lg-column__empty">Nothing here.</p>}
              {id === "closed" && (extra.olderClosed > 0 || extra.dropped > 0) && (
                <p class="govuk-body-s lg-column__more">
                  {extra.olderClosed > 0 && (
                    <a class="govuk-link" href={`/search?status=is:closed${kind && kind !== "none" ? `&kind=${kind}` : ""}`}>
                      {extra.olderClosed} closed earlier
                    </a>
                  )}
                  {extra.dropped > 0 && (
                    <a class="govuk-link" href={`/search?status=is:dropped${kind && kind !== "none" ? `&kind=${kind}` : ""}`}>
                      {extra.dropped} dropped
                    </a>
                  )}
                </p>
              )}
            </section>
          );
        })}
      </div>
    </>,
  );
});
