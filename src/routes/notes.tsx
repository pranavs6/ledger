import { Hono } from "hono";
import { getCase, InputError } from "../cases.ts";
import { addEntry, deleteEntry, excerpt, getEntry, listEntries, type Note, type NoteInput, updateEntry } from "../journal.ts";
import { fmtDay, isDate, isoDate } from "../time.ts";
import { calData, MiniCal, monthOf } from "../views/calendar.tsx";
import { Button, ErrorSummary, type Errors, Input, Markdown, Pager, plural, Textarea } from "../views/components.tsx";
import { type Ctx, type Env, flash, form, intParam, page } from "../web.tsx";

export const noteRoutes = new Hono<Env>();

const PAGE = 20;

export const NoteCard = ({ n, showDay = true }: { n: Note; showDay?: boolean }) => (
  <article class={`lg-notecard${n.title ? "" : " lg-notecard--untitled"}`}>
    <h3 class="lg-notecard__title">
      <a class="govuk-link" href={`/notes/${n.id}`}>
        {n.title || excerpt(n.body, 110)}
      </a>
    </h3>
    <p class="lg-notecard__meta">
      {showDay && (
        <a class="govuk-link lg-notecard__day" href={`/day/${n.day}`}>
          {fmtDay(n.day)}
        </a>
      )}
      {n.case_ref && (
        <a class="govuk-link lg-notecard__case" href={`/cases/${n.case_ref}`}>
          {n.case_ref}
        </a>
      )}
    </p>
    {n.title && <p class="lg-notecard__excerpt">{excerpt(n.body)}</p>}
  </article>
);

noteRoutes.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const pageNo = Math.max(1, Number(c.req.query("page")) || 1);
  const month = monthOf(c.req.query("month"), isoDate());
  const [{ notes, total }, cal] = await Promise.all([listEntries({ q, limit: PAGE, offset: (pageNo - 1) * PAGE }), calData(month)]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (p: number) => {
    const u = new URLSearchParams();
    if (q) u.set("q", q);
    if (p > 1) u.set("page", String(p));
    const s = u.toString();
    return `/notes${s ? `?${s}` : ""}`;
  };
  const byDay: [string, Note[]][] = [];
  for (const n of notes) {
    const last = byDay.at(-1);
    if (last && last[0] === n.day) last[1].push(n);
    else byDay.push([n.day, [n]]);
  }

  return page(
    c,
    { title: q ? `Notes: ${q}` : "Notes", nav: "notes" },
    <div class="lg-split">
      <div class="lg-split__main">
        <div class="lg-titlerow">
          <h1 class="govuk-heading-l">Notes</h1>
          <a class="govuk-button lg-titlerow__button" href={`/notes/new?day=${isoDate()}`} role="button" draggable="false" data-module="govuk-button">
            Write a note
          </a>
        </div>
        <form method="get" action="/notes" class="lg-searchform" role="search">
          <label class="govuk-label govuk-label--s" for="q">
            Search notes
          </label>
          <div class="lg-quick__row">
            <input class="govuk-input" id="q" name="q" type="search" value={q} enterkeyhint="search" autocomplete="off" />
            <button type="submit" class="govuk-button govuk-button--secondary lg-quick__button" data-module="govuk-button">
              Search
            </button>
          </div>
        </form>
        <p class="govuk-body lg-muted">
          {total === 0 ? (q ? "No notes match." : "No notes yet. Daily notes, standup prep and anything that is not a case go here.") : `${plural(total, "note")}${q ? " found" : ""}, newest first.`}
        </p>
        {byDay.map(([day, list]) => (
          <section class="lg-noteday">
            <h2 class="lg-noteday__title">
              <a class="govuk-link" href={`/day/${day}`}>
                {fmtDay(day)}
              </a>
            </h2>
            {list.map((n) => (
              <NoteCard n={n} showDay={false} />
            ))}
          </section>
        ))}
        <Pager current={pageNo} pages={pages} href={href} />
      </div>
      <aside class="lg-split__side">
        <section class="lg-sidebox" aria-label="Calendar">
          <MiniCal data={cal} monthHref={(m) => `/notes?month=${m}`} />
        </section>
      </aside>
    </div>,
  );
});

async function notePage(c: Ctx, opts: { note?: Note; values: Record<string, string>; errors?: Errors }) {
  const { note, values, errors = {} } = opts;
  const title = note ? "Change note" : "Write a note";
  return page(
    c,
    { title, nav: "notes", error: Object.keys(errors).length > 0 },
    <div class="govuk-grid-row">
      <div class="govuk-grid-column-two-thirds">
        <ErrorSummary errors={errors} />
        <h1 class="govuk-heading-l">{title}</h1>
        <form method="post" action={note ? `/notes/${note.id}` : "/notes"} novalidate>
          <Textarea name="body" label="Note" hint="Markdown works." value={values.body} error={errors.body} rows={8} autofocus />
          <Input name="title" label="Title (optional)" value={values.title} error={errors.title} autocomplete="off" />
          <div class="lg-fieldrow">
            <Input name="day" label="Date" type="date" value={values.day} error={errors.day} />
            <Input name="case_ref" label="Case (optional)" hint="Reference, like C-2612-04" value={values.case_ref} error={errors.case_ref} autocomplete="off" spellcheck={false} width="10" />
          </div>
          <div class="govuk-button-group">
            <Button>Save note</Button>
            <a class="govuk-link" href={note ? `/notes/${note.id}` : "/notes"}>
              Cancel
            </a>
          </div>
        </form>
      </div>
    </div>,
  );
}

noteRoutes.get("/new", async (c) => {
  const day = c.req.query("day");
  const ref = c.req.query("case") ?? "";
  const k = ref ? await getCase(ref) : undefined;
  return notePage(c, { values: { day: day && isDate(day) ? day : isoDate(), case_ref: k?.ref ?? "" } });
});

const input = (f: Record<string, string>): NoteInput => ({ title: f.title, body: f.body, day: f.day, case_ref: f.case_ref });

noteRoutes.post("/", async (c) => {
  const f = await form(c);
  try {
    const n = await addEntry(input(f));
    flash(c, "Note saved");
    return c.redirect(`/day/${n.day}#n-${n.id}`);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return notePage(c, { values: f, errors: { [e.field]: e.message } });
  }
});

noteRoutes.get("/:id", async (c) => {
  const n = await getEntry(intParam(c));
  if (!n) return c.notFound();
  return page(
    c,
    { title: n.title || `Note, ${fmtDay(n.day)}`, nav: "notes" },
    <div class="govuk-grid-row">
      <div class="govuk-grid-column-two-thirds">
        <span class="govuk-caption-l">
          <a class="govuk-link lg-quietlink" href={`/day/${n.day}`}>
            {fmtDay(n.day)}
          </a>
        </span>
        <h1 class="govuk-heading-l">{n.title || "Note"}</h1>
        {n.case_ref && (
          <p class="govuk-body">
            About{" "}
            <a class="govuk-link" href={`/cases/${n.case_ref}`}>
              {n.case_ref} {n.case_title}
            </a>
          </p>
        )}
        <Markdown src={n.body} />
        <div class="govuk-button-group lg-note-actions">
          <a class="govuk-button govuk-button--secondary" href={`/notes/${n.id}/edit`} role="button" draggable="false" data-module="govuk-button">
            Change
          </a>
          <form method="post" action={`/notes/${n.id}/delete`} class="lg-inline-form" data-confirm="Delete this note?">
            <button type="submit" class="lg-link-button govuk-link">
              Delete note
            </button>
          </form>
        </div>
      </div>
    </div>,
  );
});

noteRoutes.get("/:id/edit", async (c) => {
  const n = await getEntry(intParam(c));
  if (!n) return c.notFound();
  return notePage(c, { note: n, values: { title: n.title, body: n.body, day: n.day, case_ref: n.case_ref ?? "" } });
});

noteRoutes.post("/:id", async (c) => {
  const n = await getEntry(intParam(c));
  if (!n) return c.notFound();
  const f = await form(c);
  try {
    await updateEntry(n.id, input(f));
    flash(c, "Note saved");
    return c.redirect(`/notes/${n.id}`);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return notePage(c, { note: n, values: f, errors: { [e.field]: e.message } });
  }
});

noteRoutes.post("/:id/delete", async (c) => {
  const n = await getEntry(intParam(c));
  if (!n) return c.notFound();
  await deleteEntry(n.id);
  flash(c, "Note deleted");
  return c.redirect(`/day/${n.day}`);
});
