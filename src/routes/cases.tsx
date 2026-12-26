import fs from "node:fs";
import { Hono } from "hono";
import { raw } from "hono/html";
import { bodyLimit } from "hono/body-limit";
import type { Child, FC } from "hono/jsx";
import { type Attachment, attachmentPath, getAttachment, isImage, listAttachments, removeAttachment, saveAttachment, servesInline } from "../attachments.ts";
import {
  addLink,
  addNote,
  type Case,
  type CaseEvent,
  type CaseLink,
  createCase,
  deleteCase,
  deleteNote,
  type Editable,
  FIELD_NAMES,
  getCase,
  InputError,
  isEditable,
  lastUsedKind,
  listEvents,
  listKinds,
  listLinks,
  removeLink,
  requesters,
  setStatus,
  TEXT_FIELDS,
  type TextField,
  updateField,
} from "../cases.ts";
import { MAX_UPLOAD_BYTES } from "../config.ts";
import { isPending, isPendingCategory, isStatus, statuses, statusLabel } from "../statuses.ts";
import { LINK_TYPE_NAMES, parseLink } from "../links.ts";
import { fmtBytes, fmtDate, fmtDateTime, fmtShortDate, fmtTime, isoDate, localInput, parseLocal } from "../time.ts";
import { Button, ErrorSummary, pageBoxes, type Errors, Input, kindName, Markdown, StatusTag, Textarea, Written } from "../views/components.tsx";
import { caseGoalToday } from "../goals.ts";
import { entriesForCase, excerpt } from "../journal.ts";
import { type Ctx, type Env, flash, form, intParam, page, safeNext } from "../web.tsx";

export const caseRoutes = new Hono<Env>();

const KindRadios: FC<{ kinds: string[]; value?: string; error?: string }> = ({ kinds, value, error }) => (
  <div class={`govuk-form-group${error ? " govuk-form-group--error" : ""}`}>
    <fieldset class="govuk-fieldset">
      <legend class="govuk-fieldset__legend govuk-fieldset__legend--s">Kind</legend>
      {error && (
        <p id="kind-error" class="govuk-error-message">
          <span class="govuk-visually-hidden">Error:</span> {error}
        </p>
      )}
      <div class="govuk-radios govuk-radios--small govuk-radios--inline lg-radios" data-module="govuk-radios">
        {kinds.map((k, i) => (
          <div class="govuk-radios__item">
            <input class="govuk-radios__input" id={i === 0 ? "kind" : `kind-${i}`} name="kind" type="radio" value={k} checked={value === k} />
            <label class="govuk-label govuk-radios__label" for={i === 0 ? "kind" : `kind-${i}`}>
              {kindName(k)}
            </label>
          </div>
        ))}
      </div>
    </fieldset>
  </div>
);

const Requesters: FC<{ names: string[] }> = ({ names }) => (
  <datalist id="requesters">
    {names.map((n) => (
      <option value={n} />
    ))}
  </datalist>
);

async function newCasePage(c: Ctx, values: Record<string, string> = {}, errors: Errors = {}) {
  const [kinds, names, lastKind] = await Promise.all([listKinds(), requesters(), lastUsedKind()]);
  return page(
    c,
    { title: "New case", nav: "new", error: Object.keys(errors).length > 0 },
    <div class="govuk-grid-row">
      <div class="govuk-grid-column-two-thirds">
        <ErrorSummary errors={errors} />
        <h1 class="govuk-heading-l">New case</h1>
        <form method="post" action="/cases" novalidate>
          <input type="hidden" name="from" value="new" />
          <Input name="title" label="Title" hint="What is it, in a few words." value={values.title} error={errors.title} autocomplete="off" autofocus />
          <KindRadios kinds={kinds.map((k) => k.name)} value={values.kind ?? lastKind} error={errors.kind} />
          <Input
            name="requested_by"
            label="Requested by (optional)"
            value={values.requested_by}
            error={errors.requested_by}
            list="requesters"
            autocomplete="off"
            width="20"
          />
          <Requesters names={names} />
          <Textarea name="note" label="First note (optional)" hint="Markdown works." value={values.note} error={errors.note} rows={4} />
          <Button>Open case</Button>
        </form>
      </div>
    </div>,
  );
}

caseRoutes.get("/new", (c) => newCasePage(c));

caseRoutes.post("/", async (c) => {
  const f = await form(c);
  if (f.from !== "new" && !(f.title ?? "").trim()) return c.redirect("/cases/new");
  try {
    const kind = f.kind ?? (f.from === "new" ? undefined : await lastUsedKind());
    const created = await createCase({ title: f.title, kind, requested_by: f.requested_by, note: f.note });
    return c.redirect(`/cases/${created.ref}`);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return newCasePage(c, f, { [e.field]: e.message });
  }
});

const caseUrl = (k: Case, hash = "") => `/cases/${k.ref}${hash ? `#${hash}` : ""}`;

function eventLabel(e: CaseEvent): string {
  return { opened: "Opened", note: "Note", status: "Status", edit: "Edit", link: "Link", attachment: "Enclosure" }[e.type];
}

interface View {
  kase: Case;
  edit?: string;
  errors?: Errors;
  values?: Record<string, string>;
}

const EditRow: FC<{
  kase: Case;
  field: Editable;
  editing: boolean;
  display: Child;
  input: Child;
  error?: string;
}> = ({ kase, field, editing, display, input, error }) => (
  <div class="govuk-summary-list__row" id={`f-${field}`} data-edit-row={field}>
    <dt class="govuk-summary-list__key">{FIELD_NAMES[field]}</dt>
    <dd class="govuk-summary-list__value">
      <div data-view hidden={editing}>
        {display}
      </div>
      <form method="post" action={`/cases/${kase.ref}/fields/${field}`} class="lg-inline-edit" data-edit hidden={!editing} novalidate>
        <div class={`govuk-form-group${error ? " govuk-form-group--error" : ""}`}>
          {error && (
            <p id={`${field}-error`} class="govuk-error-message">
              <span class="govuk-visually-hidden">Error:</span> {error}
            </p>
          )}
          {input}
        </div>
        <div class="govuk-button-group">
          <button type="submit" class="govuk-button lg-button-small" data-module="govuk-button">
            Save
          </button>
          <a class="govuk-link" href={caseUrl(kase, `f-${field}`)} data-edit-cancel>
            Cancel
          </a>
        </div>
      </form>
    </dd>
    <dd class="govuk-summary-list__actions">
      <a class="govuk-link" href={`/cases/${kase.ref}?edit=${field}#f-${field}`} data-edit-toggle hidden={editing}>
        Change<span class="govuk-visually-hidden"> {FIELD_NAMES[field].toLowerCase()}</span>
      </a>
    </dd>
  </div>
);

const TextSection: FC<{ kase: Case; field: TextField; editing: boolean; error?: string; value?: string; hint: string }> = ({
  kase,
  field,
  editing,
  error,
  value,
  hint,
}) => (
  <section class="lg-text-section" id={`f-${field}`} data-edit-row={field}>
    <div class="lg-text-section__head">
      <h3 class="govuk-heading-s">{FIELD_NAMES[field]}</h3>
      <a class="govuk-link lg-print-hide" href={`/cases/${kase.ref}?edit=${field}#f-${field}`} data-edit-toggle hidden={editing}>
        {kase[field] ? "Change" : "Add"}
        <span class="govuk-visually-hidden"> {FIELD_NAMES[field].toLowerCase()}</span>
      </a>
    </div>
    <div data-view hidden={editing}>
      <Markdown src={kase[field]} empty="Not recorded." />
    </div>
    <form method="post" action={`/cases/${kase.ref}/fields/${field}`} data-edit hidden={!editing} novalidate>
      <Textarea
        name="value"
        id={`${field}-value`}
        label={FIELD_NAMES[field]}
        hideLabel
        hint={hint}
        value={value ?? kase[field]}
        error={error}
        rows={field === "summary" ? 4 : 5}
      />
      <div class="govuk-button-group">
        <button type="submit" class="govuk-button lg-button-small" data-module="govuk-button">
          Save
        </button>
        <a class="govuk-link" href={caseUrl(kase, `f-${field}`)} data-edit-cancel>
          Cancel
        </a>
      </div>
    </form>
  </section>
);

const LinkItem: FC<{ kase: Case; link: CaseLink }> = ({ kase, link }) => {
  const p = parseLink(link.url);
  return (
    <li class="lg-links__item">
      <span class="lg-links__type">{LINK_TYPE_NAMES[link.type]}</span>
      <a class="govuk-link lg-links__title" href={link.url} rel="noreferrer noopener" target="_blank">
        {link.label || p.title}
      </a>
      <span class="lg-links__detail">{link.label ? p.title : p.detail}</span>
      <span class="lg-links__url">{link.url}</span>
      <form method="post" action={`/cases/${kase.ref}/links/${link.id}/delete`} class="lg-inline-form lg-links__remove lg-print-hide">
        <button type="submit" class="lg-link-button govuk-link">
          Remove<span class="govuk-visually-hidden"> link {link.label || p.title}</span>
        </button>
      </form>
    </li>
  );
};

const Enclosures: FC<{ kase: Case; files: Attachment[] }> = ({ kase, files }) => {
  const images = files.filter(isImage);
  return (
    <>
      {files.length > 0 ? (
        <ol class="govuk-list govuk-list--number lg-enclosures">
          {files.map((a) => (
            <li>
              <a class="govuk-link" href={`/cases/${kase.ref}/files/${a.id}/${encodeURIComponent(a.filename)}`}>
                {a.filename}
              </a>{" "}
              <span class="lg-muted">
                {fmtBytes(a.size_bytes)}, added {fmtShortDate(a.created_at)}
              </span>{" "}
              <form method="post" action={`/cases/${kase.ref}/files/${a.id}/delete`} class="lg-inline-form lg-print-hide" data-confirm={`Remove ${a.filename}?`}>
                <button type="submit" class="lg-link-button govuk-link lg-small-action">
                  Remove<span class="govuk-visually-hidden"> {a.filename}</span>
                </button>
              </form>
            </li>
          ))}
        </ol>
      ) : (
        <p class="govuk-body lg-muted">None.</p>
      )}
      {images.length > 0 && (
        <div class="lg-thumbs">
          {images.map((a) => (
            <a href={`/cases/${kase.ref}/files/${a.id}/${encodeURIComponent(a.filename)}`} class="lg-thumbs__item">
              <img src={`/cases/${kase.ref}/files/${a.id}/${encodeURIComponent(a.filename)}`} alt={a.filename} />
            </a>
          ))}
        </div>
      )}
    </>
  );
};

const FIELD_HINTS: Record<TextField, string> = {
  summary: "What this is about and what was asked. Markdown works.",
  cause: "Root cause, once known.",
  decision: "What was decided, by whom, and why.",
  outcome: "How it ended. PRs merged, released, closed as expected.",
};

const SYSTEM_TYPES = new Set(["opened", "status", "edit", "link", "attachment"]);

const ChronRow: FC<{ kase: Case; e: CaseEvent }> = ({ kase, e }) => (
  <tr class={`govuk-table__row lg-chron__row lg-chron__row--${e.type}${SYSTEM_TYPES.has(e.type) ? " lg-chron__row--system" : ""}`} id={`e-${e.id}`}>
    <td class="govuk-table__cell lg-chron__when">
      <span class="lg-chron__date">{fmtShortDate(e.at)}</span> <span class="lg-chron__time">{fmtTime(e.at)}</span>
      <Written at={e.at} tz={e.recorded_tz} />
    </td>
    <td class="govuk-table__cell lg-chron__entry">
      {e.type === "note" ? (
        <>
          <Markdown src={e.body} />
          <form method="post" action={`/cases/${kase.ref}/notes/${e.id}/delete`} class="lg-inline-form lg-print-hide lg-chron__delete" data-confirm="Delete this note?">
            <button type="submit" class="lg-link-button govuk-link lg-small-action">
              Delete<span class="govuk-visually-hidden"> note from {fmtDateTime(e.at)}</span>
            </button>
          </form>
        </>
      ) : (
        <span class="lg-chron__system">
          <span class="govuk-visually-hidden">{eventLabel(e)}: </span>
          {e.body}
        </span>
      )}
    </td>
  </tr>
);

async function casePage(c: Ctx, view: View) {
  const { kase, edit, errors = {}, values = {} } = view;
  const [events, links, files, kinds, names, goal, journal] = await Promise.all([
    listEvents(kase.id),
    listLinks(kase.id),
    listAttachments(kase.id),
    listKinds(),
    requesters(),
    caseGoalToday(kase.id),
    entriesForCase(kase.id),
  ]);
  const is = (f: string) => edit === f || Boolean(values.field === f && errors.value);
  const err = (f: string) => (values.field === f ? errors.value : undefined);
  const val = (f: string, fallback: string) => (values.field === f ? values.value : fallback);
  const summaryErrors: Errors = {};
  for (const [k, v] of Object.entries(errors)) summaryErrors[k === "value" && values.field ? `f-${values.field}` : k] = v;
  const printStyle = pageBoxes(kase.ref, "Ledger case file");
  const newest = [...events].reverse();
  const notes = events.filter((e) => e.type === "note").length;
  const filled = (f: TextField) => Boolean(kase[f]) || is(f);
  const empty = TEXT_FIELDS.filter((f) => !filled(f));
  const findings = (["cause", "decision", "outcome"] as const).filter(filled);
  const section = (f: TextField) => (
    <TextSection kase={kase} field={f} editing={is(f)} error={err(f)} value={val(f, kase[f])} hint={FIELD_HINTS[f]} />
  );

  return page(
    c,
    { title: `${kase.ref} ${kase.title}`, error: Object.keys(errors).length > 0, head: <style>{raw(printStyle)}</style> },
    <div class="lg-measure">
      <ErrorSummary errors={summaryErrors} />
      <div class="lg-casehead">
        <p class="lg-casehead__ref">
          Case reference <strong class="lg-ref">{kase.ref}</strong>
        </p>
        <div id="f-title" data-edit-row="title">
          <div data-view hidden={is("title")}>
            <h1 class="govuk-heading-l lg-casehead__title">{kase.title}</h1>
            <p class="lg-casehead__tags">
              <StatusTag status={kase.status} />
              <span class="lg-casehead__kind">{kindName(kase.kind)}</span>
            </p>
            <div class="lg-casehead__actions lg-print-hide">
              <a class="govuk-link lg-small-action" href={`/cases/${kase.ref}?edit=title#f-title`} data-edit-toggle>
                Change title
              </a>
              {goal ? (
                <a class="govuk-link lg-small-action lg-goalmark" href="/#today">
                  {goal.done_at ? "Today's goal, done" : "On today's goals"}
                </a>
              ) : (
                <form method="post" action="/goals" class="lg-inline-form">
                  <input type="hidden" name="case_id" value={String(kase.id)} />
                  <input type="hidden" name="next" value={`/cases/${kase.ref}`} />
                  <button type="submit" class="lg-link-button govuk-link lg-small-action">
                    Add to today's goals
                  </button>
                </form>
              )}
            </div>
          </div>
          <form method="post" action={`/cases/${kase.ref}/fields/title`} data-edit hidden={!is("title")} novalidate>
            <Input name="value" id="title-value" label="Title" value={val("title", kase.title)} error={err("title")} autocomplete="off" />
            <div class="govuk-button-group">
              <button type="submit" class="govuk-button lg-button-small" data-module="govuk-button">
                Save
              </button>
              <a class="govuk-link" href={caseUrl(kase)} data-edit-cancel>
                Cancel
              </a>
            </div>
          </form>
        </div>
      </div>

      <form method="post" action={`/cases/${kase.ref}/status`} class="lg-status lg-print-hide">
        <span class="lg-status__label">Mark as</span>
        {[statuses().filter((s) => isPendingCategory(s.category)), statuses().filter((s) => !isPendingCategory(s.category))].map((group) => {
          const others = group.filter((s) => s.name !== kase.status);
          return others.length ? (
            <span class="lg-status__group">
              {others.map((s) => (
                <button
                  type="submit"
                  name="status"
                  value={s.name}
                  class={`govuk-button govuk-button--secondary lg-button-small lg-status__btn lg-status__btn--${s.category}`}
                  data-module="govuk-button"
                >
                  {s.label}
                </button>
              ))}
            </span>
          ) : null;
        })}
      </form>

      <form method="post" action={`/cases/${kase.ref}/notes`} class="lg-note lg-print-hide" id="add-note" novalidate>
        <Textarea
          name="note"
          label="Add a note"
          hint="Markdown works. Wrap queries in ``` lines."
          value={values.note}
          error={errors.note}
          rows={2}
        />
        <div class="lg-note__foot">
          <Button class="lg-note__button">Add note</Button>
          <details class="govuk-details lg-note__when" open={Boolean(errors.at || values.at)}>
            <summary class="govuk-details__summary">
              <span class="govuk-details__summary-text">It happened earlier</span>
            </summary>
            <div class="govuk-details__text">
              <Input name="at" label="Date and time" type="datetime-local" value={values.at ?? localInput(new Date())} error={errors.at} />
            </div>
          </details>
        </div>
      </form>

      <dl class="govuk-summary-list lg-summary">
        <div class="govuk-summary-list__row lg-summary__dup">
          <dt class="govuk-summary-list__key">Reference</dt>
          <dd class="govuk-summary-list__value lg-ref">{kase.ref}</dd>
          <dd class="govuk-summary-list__actions"></dd>
        </div>
        <div class="govuk-summary-list__row lg-summary__dup">
          <dt class="govuk-summary-list__key">Status</dt>
          <dd class="govuk-summary-list__value">
            {statusLabel(kase.status)}
            {kase.closed_at && !isPending(kase.status) ? ` on ${fmtDate(kase.closed_at)}` : ""}
          </dd>
          <dd class="govuk-summary-list__actions"></dd>
        </div>
        <EditRow
          kase={kase}
          field="kind"
          editing={is("kind")}
          error={err("kind")}
          display={kindName(kase.kind)}
          input={
            <select class="govuk-select" name="value" id="kind-value" aria-label="Kind">
              <option value="">No kind</option>
              {kinds.map((k) => (
                <option value={k.name} selected={val("kind", kase.kind ?? "") === k.name}>
                  {kindName(k.name)}
                </option>
              ))}
            </select>
          }
        />
        <EditRow
          kase={kase}
          field="requested_by"
          editing={is("requested_by")}
          error={err("requested_by")}
          display={kase.requested_by || <span class="lg-muted">Not recorded</span>}
          input={
            <>
              <input
                class="govuk-input"
                name="value"
                id="requested_by-value"
                aria-label="Requested by"
                value={val("requested_by", kase.requested_by)}
                list="requesters"
                autocomplete="off"
              />
              <Requesters names={names} />
            </>
          }
        />
        <EditRow
          kase={kase}
          field="opened_at"
          editing={is("opened_at")}
          error={err("opened_at")}
          display={fmtDate(kase.opened_at)}
          input={
            <input
              class="govuk-input govuk-input--width-10"
              type="date"
              name="value"
              id="opened_at-value"
              aria-label="Opened"
              value={val("opened_at", isoDate(kase.opened_at))}
              max={isoDate()}
            />
          }
        />
        <div class="govuk-summary-list__row">
          <dt class="govuk-summary-list__key">Last activity</dt>
          <dd class="govuk-summary-list__value">{fmtDateTime(kase.last_activity_at)}</dd>
          <dd class="govuk-summary-list__actions"></dd>
        </div>
      </dl>

      {empty.length > 0 && (
        <p class="govuk-body lg-addfields lg-print-hide">
          {empty.map((f) => (
            <a class="govuk-link lg-addfields__link" href={`/cases/${kase.ref}?edit=${f}#f-${f}`} data-edit-open={f}>
              Add {FIELD_NAMES[f].toLowerCase()}
            </a>
          ))}
        </p>
      )}
      {empty.map((f) => (
        <div class="lg-emptyfield" data-empty-field={f} hidden>
          {section(f)}
        </div>
      ))}

      {filled("summary") && section("summary")}

      <h2 class="govuk-heading-m lg-section" id="chronology">
        Chronology <span class="lg-count">{notes === 1 ? "1 note" : `${notes} notes`}</span>
      </h2>
      <table class="govuk-table lg-chron">
        <caption class="govuk-visually-hidden">Chronology of the case, newest first</caption>
        <thead class="govuk-table__head">
          <tr class="govuk-table__row">
            <th scope="col" class="govuk-table__header lg-chron__when">Date</th>
            <th scope="col" class="govuk-table__header">Entry</th>
          </tr>
        </thead>
        <tbody class="govuk-table__body">
          {newest.map((e) => (
            <ChronRow kase={kase} e={e} />
          ))}
        </tbody>
      </table>

      {findings.length > 0 && (
        <>
          <h2 class="govuk-heading-m lg-section" id="findings">
            Findings
          </h2>
          {findings.map((f) => section(f))}
        </>
      )}

      <h2 class="govuk-heading-m lg-section" id="links">
        Links <span class="lg-count">{links.length || ""}</span>
      </h2>
      {links.length > 0 && (
        <ul class="lg-links">
          {links.map((l) => (
            <LinkItem kase={kase} link={l} />
          ))}
        </ul>
      )}
      <form method="post" action={`/cases/${kase.ref}/links`} class="lg-addlink lg-print-hide" novalidate>
        <div class="lg-addlink__fields">
          <Input
            name="url"
            label="Add a link"
            hint="PRs, Kibana, Metabase, Grafana or anything else."
            type="url"
            inputmode="url"
            autocomplete="off"
            spellcheck={false}
            value={values.url}
            error={errors.url}
            class="lg-addlink__url"
          />
          <Input name="label" label="Label (optional)" value={values.label} error={errors.label} autocomplete="off" class="lg-addlink__label" />
        </div>
        <Button variant="secondary">Add link</Button>
      </form>

      {journal.length > 0 && (
        <>
          <h2 class="govuk-heading-m lg-section" id="journal">
            Notes about this case
          </h2>
          <ul class="lg-mininotes lg-mininotes--case">
            {journal.map((n) => (
              <li>
                <a class="govuk-link" href={`/notes/${n.id}`}>
                  {n.title || excerpt(n.body, 90)}
                </a>{" "}
                <span class="lg-muted">{fmtShortDate(n.day)}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2 class="govuk-heading-m lg-section" id="enclosures">
        Enclosures <span class="lg-count">{files.length || ""}</span>
      </h2>
      {files.length > 0 && <Enclosures kase={kase} files={files} />}
      <form method="post" action={`/cases/${kase.ref}/files`} enctype="multipart/form-data" class="lg-upload lg-print-hide" novalidate>
        <div class={`govuk-form-group${errors.file ? " govuk-form-group--error" : ""}`}>
          <label class="govuk-label govuk-label--s" for="file">
            Add a screenshot or file
          </label>
          <div id="file-hint" class="govuk-hint">
            Up to {fmtBytes(MAX_UPLOAD_BYTES)}.
          </div>
          {errors.file && (
            <p id="file-error" class="govuk-error-message">
              <span class="govuk-visually-hidden">Error:</span> {errors.file}
            </p>
          )}
          <input class={`govuk-file-upload${errors.file ? " govuk-file-upload--error" : ""}`} id="file" name="file" type="file" aria-describedby="file-hint" />
        </div>
        <Button variant="secondary">Upload</Button>
      </form>

      <p class="govuk-body lg-print-hide lg-case-foot">
        <a class="govuk-link" href={`/notes/new?case=${kase.ref}`}>
          Write a longer note about this case
        </a>
      </p>

      <details class="govuk-details lg-print-hide lg-danger">
        <summary class="govuk-details__summary">
          <span class="govuk-details__summary-text">Delete this case</span>
        </summary>
        <div class="govuk-details__text">
          <p class="govuk-body">This removes the case, its chronology, links and enclosures. To keep a record, mark it as dropped instead.</p>
          <form method="post" action={`/cases/${kase.ref}/delete`}>
            <input type="hidden" name="confirm" value={kase.ref} />
            <Button variant="warning">Delete {kase.ref}</Button>
          </form>
        </div>
      </details>
    </div>,
  );
}

const inSentence = (label: string) => (/^[A-Z][a-z]/.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label);

async function loadCase(c: Ctx): Promise<Case | undefined> {
  return getCase(c.req.param("ref") ?? "");
}

caseRoutes.get("/:ref", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  if (kase.ref !== c.req.param("ref")) return c.redirect(caseUrl(kase), 301);
  const edit = c.req.query("edit");
  return casePage(c, { kase, edit: edit && (isEditable(edit) ? edit : undefined) });
});

async function handle(c: Ctx, kase: Case, values: Record<string, string>, action: () => Promise<string | undefined>) {
  try {
    const hash = await action();
    return c.redirect(caseUrl(kase, hash));
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    const fresh = (await getCase(kase.ref)) ?? kase;
    return casePage(c, { kase: fresh, errors: { [e.field]: e.message }, values });
  }
}

caseRoutes.post("/:ref/status", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  if (c.req.header("content-type")?.startsWith("application/json")) {
    const body = (await c.req.json().catch(() => ({}))) as { status?: string };
    if (!body.status || !isStatus(body.status)) return c.json({ ok: false }, 400);
    await setStatus(kase.id, body.status);
    return c.json({ ok: true, status: body.status });
  }
  const f = await form(c);
  if (!f.status || !isStatus(f.status)) return c.redirect(caseUrl(kase));
  const status = f.status;
  if (f.next) {
    if (await setStatus(kase.id, status)) flash(c, `${kase.ref} moved to ${inSentence(statusLabel(status))}`);
    return c.redirect(safeNext(f.next));
  }
  return handle(c, kase, f, async () => {
    if (await setStatus(kase.id, status)) flash(c, `${kase.ref} is now ${inSentence(statusLabel(status))}`);
    return undefined;
  });
});

caseRoutes.post("/:ref/fields/:field", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  const field = c.req.param("field");
  if (!isEditable(field)) return c.notFound();
  const f = await form(c);
  return handle(c, kase, { ...f, field }, async () => {
    try {
      await updateField(kase.id, field, f.value);
    } catch (e) {
      if (e instanceof InputError) throw new InputError("value", e.message);
      throw e;
    }
    return field === "title" ? undefined : `f-${field}`;
  });
});

caseRoutes.post("/:ref/notes", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  const f = await form(c);
  return handle(c, kase, f, async () => {
    let at: Date | undefined;
    if (f.at) {
      at = parseLocal(f.at);
      if (!at) throw new InputError("at", "Enter a real date and time");
      if (Math.abs(at.getTime() - Date.now()) < 2 * 60_000) at = undefined;
    }
    const ev = await addNote(kase.id, f.note, at);
    return `e-${ev.id}`;
  });
});

caseRoutes.post("/:ref/notes/:id/delete", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  await deleteNote(kase.id, intParam(c));
  flash(c, "Note deleted");
  return c.redirect(caseUrl(kase, "chronology"));
});

caseRoutes.post("/:ref/links", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  const f = await form(c);
  return handle(c, kase, f, async () => {
    await addLink(kase.id, f.url, f.label);
    return "links";
  });
});

caseRoutes.post("/:ref/links/:id/delete", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  await removeLink(kase.id, intParam(c));
  return c.redirect(caseUrl(kase, "links"));
});

caseRoutes.post(
  "/:ref/files",
  bodyLimit({
    maxSize: MAX_UPLOAD_BYTES + 64 * 1024,
    onError: (c) => c.text(`The file must be smaller than ${fmtBytes(MAX_UPLOAD_BYTES)}`, 413),
  }),
  async (c) => {
    const kase = await loadCase(c);
    if (!kase) return c.notFound();
    const body = await c.req.parseBody();
    const file = body.file;
    return handle(c, kase, {}, async () => {
      if (!(file instanceof File)) throw new InputError("file", "Choose a file to upload");
      await saveAttachment(kase.id, file);
      return "enclosures";
    });
  },
);

caseRoutes.get("/:ref/files/:id/:name?", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  const a = await getAttachment(kase.id, intParam(c));
  if (!a || !fs.existsSync(attachmentPath(a))) return c.notFound();
  const inline = servesInline(a);
  return new Response(fs.readFileSync(attachmentPath(a)), {
    headers: {
      "Content-Type": inline ? a.content_type : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
      "Cache-Control": "private, max-age=86400",
    },
  });
});

caseRoutes.post("/:ref/files/:id/delete", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  await removeAttachment(kase.id, intParam(c));
  return c.redirect(caseUrl(kase, "enclosures"));
});

caseRoutes.post("/:ref/delete", async (c) => {
  const kase = await loadCase(c);
  if (!kase) return c.notFound();
  const f = await form(c);
  if (f.confirm !== kase.ref) return c.redirect(caseUrl(kase));
  await deleteCase(kase.id);
  flash(c, `${kase.ref} deleted`);
  return c.redirect("/");
});
