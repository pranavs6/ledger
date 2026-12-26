import { Hono } from "hono";
import {
  changePassword,
  countSessions,
  createLocationToken,
  endOtherSessions,
  getAccount,
  revokeLocationToken,
  validatePassword,
} from "../auth.ts";
import { addKind, InputError, listKinds, moveKind, removeKind, renameKind } from "../cases.ts";
import { getCookie } from "hono/cookie";
import { PUBLIC_URL, TZ } from "../config.ts";
import { validZone } from "../zone.ts";
import { addStatus, CATEGORIES, CATEGORY_NAMES, type Category, listStatuses, moveStatus, removeStatus, updateStatus } from "../statuses.ts";
import { fmtDate } from "../time.ts";
import { Button, ErrorSummary, type Errors, Input, kindName } from "../views/components.tsx";
import { type Ctx, type Env, flash, form, page } from "../web.tsx";

export const settingsRoutes = new Hono<Env>();

const CategorySelect = ({ id, value }: { id: string; value: Category }) => (
  <select class="govuk-select lg-catselect" id={id} name="category">
    {CATEGORIES.map((cat) => (
      <option value={cat} selected={cat === value}>
        {CATEGORY_NAMES[cat]}
      </option>
    ))}
  </select>
);

async function settingsPage(c: Ctx, opts: { errors?: Errors; token?: string; values?: Record<string, string> } = {}) {
  const errors = opts.errors ?? {};
  const [kinds, statusList, account, sessions] = await Promise.all([listKinds(), listStatuses(), getAccount(), countSessions()]);
  const origin = PUBLIC_URL || new URL(c.req.url).origin;
  const deviceZone = validZone(getCookie(c, "tz"));
  return page(
    c,
    { title: "Settings", nav: "settings", error: Object.keys(errors).length > 0 },
    <div class="govuk-grid-row">
      <div class="govuk-grid-column-two-thirds">
        <ErrorSummary errors={errors} />
        <h1 class="govuk-heading-l">Settings</h1>

        <h2 class="govuk-heading-m lg-section" id="kinds">
          Kinds of case
        </h2>
        <table class="govuk-table lg-kinds">
          <caption class="govuk-visually-hidden">Kinds of case</caption>
          <thead class="govuk-table__head">
            <tr class="govuk-table__row">
              <th scope="col" class="govuk-table__header">Name</th>
              <th scope="col" class="govuk-table__header govuk-table__header--numeric">Cases</th>
              <th scope="col" class="govuk-table__header">
                <span class="govuk-visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody class="govuk-table__body">
            {kinds.map((k, i) => (
              <tr class="govuk-table__row">
                <td class="govuk-table__cell">
                  <form method="post" action="/settings/kinds/rename" class="lg-kinds__rename" novalidate>
                    <input type="hidden" name="from" value={k.name} />
                    <label class="govuk-visually-hidden" for={`kind-${i}`}>
                      Name of {k.name}
                    </label>
                    <input class="govuk-input" id={`kind-${i}`} name="name" value={k.name} autocomplete="off" />
                    <button type="submit" class="govuk-button govuk-button--secondary lg-button-small" data-module="govuk-button">
                      Rename
                    </button>
                  </form>
                </td>
                <td class="govuk-table__cell govuk-table__cell--numeric">
                  {k.cases}
                  <span class="lg-kinds__unit"> {k.cases === 1 ? "case" : "cases"}</span>
                </td>
                <td class="govuk-table__cell lg-kinds__actions">
                  <form method="post" action="/settings/kinds/move" class="lg-inline-form">
                    <input type="hidden" name="name" value={k.name} />
                    {i > 0 && (
                      <button type="submit" name="by" value="-1" class="lg-link-button govuk-link lg-small-action">
                        Up<span class="govuk-visually-hidden"> {k.name}</span>
                      </button>
                    )}
                    {i < kinds.length - 1 && (
                      <button type="submit" name="by" value="1" class="lg-link-button govuk-link lg-small-action">
                        Down<span class="govuk-visually-hidden"> {k.name}</span>
                      </button>
                    )}
                  </form>
                  <form
                    method="post"
                    action="/settings/kinds/remove"
                    class="lg-inline-form"
                    data-confirm={k.cases ? `${k.cases} cases will have no kind. Remove ${k.name}?` : undefined}
                  >
                    <input type="hidden" name="name" value={k.name} />
                    <button type="submit" class="lg-link-button govuk-link lg-small-action">
                      Remove<span class="govuk-visually-hidden"> {k.name}</span>
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form method="post" action="/settings/kinds" class="lg-quick" novalidate>
          <Input name="kind" label="Add a kind" value={opts.values?.kind} error={errors.kind} width="20" autocomplete="off" />
          <Button variant="secondary">Add kind</Button>
        </form>

        <h2 class="govuk-heading-m lg-section" id="statuses">
          Statuses
        </h2>
        <p class="govuk-body">
          Each status counts as open, waiting, closed or dropped. Open and waiting cases are pending and show on Today and the Board.
        </p>
        <table class="govuk-table lg-kinds lg-statuses">
          <caption class="govuk-visually-hidden">Statuses</caption>
          <thead class="govuk-table__head">
            <tr class="govuk-table__row">
              <th scope="col" class="govuk-table__header">Name and what it counts as</th>
              <th scope="col" class="govuk-table__header govuk-table__header--numeric">Cases</th>
              <th scope="col" class="govuk-table__header">
                <span class="govuk-visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody class="govuk-table__body">
            {statusList.map((st, i) => (
              <tr class="govuk-table__row">
                <td class="govuk-table__cell">
                  <form method="post" action="/settings/statuses/update" class="lg-kinds__rename" novalidate>
                    <input type="hidden" name="name" value={st.name} />
                    <label class="govuk-visually-hidden" for={`status-${i}`}>
                      Name of {st.label}
                    </label>
                    <input class="govuk-input" id={`status-${i}`} name="label" value={st.label} autocomplete="off" />
                    <label class="govuk-visually-hidden" for={`status-cat-${i}`}>
                      What {st.label} counts as
                    </label>
                    <CategorySelect id={`status-cat-${i}`} value={st.category} />
                    <button type="submit" class="govuk-button govuk-button--secondary lg-button-small" data-module="govuk-button">
                      Save
                    </button>
                  </form>
                </td>
                <td class="govuk-table__cell govuk-table__cell--numeric">
                  {st.cases}
                  <span class="lg-kinds__unit"> {st.cases === 1 ? "case" : "cases"}</span>
                </td>
                <td class="govuk-table__cell lg-kinds__actions">
                  <form method="post" action="/settings/statuses/move" class="lg-inline-form">
                    <input type="hidden" name="name" value={st.name} />
                    {i > 0 && (
                      <button type="submit" name="by" value="-1" class="lg-link-button govuk-link lg-small-action">
                        Up<span class="govuk-visually-hidden"> {st.label}</span>
                      </button>
                    )}
                    {i < statusList.length - 1 && (
                      <button type="submit" name="by" value="1" class="lg-link-button govuk-link lg-small-action">
                        Down<span class="govuk-visually-hidden"> {st.label}</span>
                      </button>
                    )}
                  </form>
                  <form method="post" action="/settings/statuses/remove" class="lg-inline-form">
                    <input type="hidden" name="name" value={st.name} />
                    <button type="submit" class="lg-link-button govuk-link lg-small-action">
                      Remove<span class="govuk-visually-hidden"> {st.label}</span>
                    </button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form method="post" action="/settings/statuses" class="lg-quick lg-addstatus" novalidate>
          <Input name="status" label="Add a status" value={opts.values?.status} error={errors.status} width="20" autocomplete="off" />
          <div class="govuk-form-group">
            <label class="govuk-label" for="category">
              Counts as
            </label>
            <CategorySelect id="category" value={(opts.values?.category as Category) || "open"} />
          </div>
          <Button variant="secondary">Add status</Button>
        </form>

        <h2 class="govuk-heading-m lg-section" id="time-zone">
          Time zone
        </h2>
        <p class="govuk-body">
          {deviceZone
            ? `Times are shown in ${deviceZone}, this device's time zone.`
            : `Times are shown in ${TZ}. This device has not reported its time zone yet.`}{" "}
          Without one, Ledger uses {TZ}. Each entry keeps the zone it was written in.
        </p>

        <h2 class="govuk-heading-m lg-section" id="location">
          Location Shortcut
        </h2>
        <p class="govuk-body">
          An iPhone Shortcut automation posts to Ledger when you arrive at or leave a place. The steps are in{" "}
          <code class="lg-code">docs/shortcut.md</code>.
        </p>
        {opts.token ? (
          <div class="govuk-panel lg-token">
            <h3 class="govuk-heading-s">Your new token</h3>
            <p class="govuk-body">Copy it into the Shortcut now. It will not be shown again.</p>
            <p class="lg-token__value">
              <code>{opts.token}</code>
            </p>
          </div>
        ) : null}
        <dl class="govuk-summary-list">
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Address</dt>
            <dd class="govuk-summary-list__value lg-break">
              <code class="lg-code">POST {origin}/api/location</code>
            </dd>
          </div>
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Header</dt>
            <dd class="govuk-summary-list__value lg-break">
              <code class="lg-code">Authorization: Bearer &lt;token&gt;</code>
            </dd>
          </div>
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Body</dt>
            <dd class="govuk-summary-list__value lg-break">
              <code class="lg-code">{`{"place": "Office", "event": "arrive"}`}</code>
            </dd>
          </div>
          <div class="govuk-summary-list__row">
            <dt class="govuk-summary-list__key">Token</dt>
            <dd class="govuk-summary-list__value">
              {account?.location_token_created_at ? `Created ${fmtDate(account.location_token_created_at)}` : "Not created yet"}
            </dd>
          </div>
        </dl>
        <div class="govuk-button-group">
          <form method="post" action="/settings/location-token" class="lg-inline-form" data-confirm={account?.location_token_created_at ? "The old token will stop working. Continue?" : undefined}>
            <Button variant="secondary">{account?.location_token_created_at ? "Replace token" : "Create token"}</Button>
          </form>
          {account?.location_token_created_at && (
            <form method="post" action="/settings/location-token/revoke" class="lg-inline-form">
              <button type="submit" class="lg-link-button govuk-link">
                Revoke token
              </button>
            </form>
          )}
        </div>

        <h2 class="govuk-heading-m lg-section" id="password">
          Change password
        </h2>
        <form method="post" action="/settings/password" novalidate>
          <input type="text" name="username" value={account?.username} autocomplete="username" hidden />
          <Input name="current" label="Current password" type="password" error={errors.current} width="20" autocomplete="current-password" />
          <Input name="password" label="New password" hint="At least 8 characters" type="password" error={errors.password} width="20" autocomplete="new-password" />
          <Input name="confirm" label="Confirm new password" type="password" error={errors.confirm} width="20" autocomplete="new-password" />
          <Button variant="secondary">Change password</Button>
        </form>

        <h2 class="govuk-heading-m lg-section" id="sessions">
          Signed in
        </h2>
        <p class="govuk-body">
          {account?.username ? `Signed in as ${account.username}. ` : ""}
          {sessions === 1 ? "This is the only device signed in." : `${sessions} devices are signed in.`}
        </p>
        <div class="govuk-button-group">
          {sessions > 1 && (
            <form method="post" action="/settings/sessions/end-others" class="lg-inline-form">
              <Button variant="secondary">Sign out other devices</Button>
            </form>
          )}
          <form method="post" action="/logout" class="lg-inline-form">
            <Button variant="secondary">Sign out</Button>
          </form>
        </div>
      </div>
    </div>,
  );
}

settingsRoutes.get("/", (c) => settingsPage(c));

async function kindAction(c: Ctx, f: Record<string, string>, fn: () => Promise<string | void>) {
  try {
    const msg = await fn();
    if (msg) flash(c, msg);
    return c.redirect("/settings#kinds");
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return settingsPage(c, { errors: { kind: e.message }, values: f });
  }
}

settingsRoutes.post("/kinds", async (c) => {
  const f = await form(c);
  return kindAction(c, f, async () => `Added ${kindName(await addKind(f.kind))}`);
});

settingsRoutes.post("/kinds/rename", async (c) => {
  const f = await form(c);
  return kindAction(c, {}, async () => `Renamed to ${kindName(await renameKind(f.from ?? "", f.name))}`);
});

settingsRoutes.post("/kinds/remove", async (c) => {
  const f = await form(c);
  return kindAction(c, {}, async () => ((await removeKind(f.name ?? "")) ? `Removed ${kindName(f.name)}` : undefined));
});

settingsRoutes.post("/kinds/move", async (c) => {
  const f = await form(c);
  return kindAction(c, {}, async () => {
    await moveKind(f.name ?? "", f.by === "-1" ? -1 : 1);
  });
});

async function statusAction(c: Ctx, f: Record<string, string>, fn: () => Promise<string | void>) {
  try {
    const msg = await fn();
    if (msg) flash(c, msg);
    return c.redirect("/settings#statuses");
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    c.status(400);
    return settingsPage(c, { errors: { status: e.message }, values: f });
  }
}

settingsRoutes.post("/statuses", async (c) => {
  const f = await form(c);
  return statusAction(c, f, async () => `Added ${(await addStatus(f.status, f.category)).label}`);
});

settingsRoutes.post("/statuses/update", async (c) => {
  const f = await form(c);
  return statusAction(c, {}, async () => `Saved ${(await updateStatus(f.name ?? "", f.label, f.category)).label}`);
});

settingsRoutes.post("/statuses/remove", async (c) => {
  const f = await form(c);
  return statusAction(c, {}, async () => {
    const gone = await removeStatus(f.name ?? "");
    return gone ? `Removed ${gone.label}` : undefined;
  });
});

settingsRoutes.post("/statuses/move", async (c) => {
  const f = await form(c);
  return statusAction(c, {}, async () => {
    await moveStatus(f.name ?? "", f.by === "-1" ? -1 : 1);
  });
});

settingsRoutes.post("/location-token", async (c) => {
  const token = await createLocationToken();
  return settingsPage(c, { token });
});

settingsRoutes.post("/location-token/revoke", async (c) => {
  await revokeLocationToken();
  flash(c, "Location token revoked");
  return c.redirect("/settings#location");
});

settingsRoutes.post("/password", async (c) => {
  const f = await form(c);
  const errors: Errors = {};
  if (!f.current) errors.current = "Enter your current password";
  const problem = validatePassword(f.password ?? "");
  if (!f.password) errors.password = "Enter a new password";
  else if (problem) errors.password = problem;
  if (!errors.password && f.confirm !== f.password) errors.confirm = "Passwords do not match";
  if (!Object.keys(errors).length && (await changePassword(f.current, f.password, c.get("session")!)) === "wrong") {
    errors.current = "Your current password is incorrect";
  }
  if (Object.keys(errors).length) {
    c.status(400);
    return settingsPage(c, { errors });
  }
  flash(c, "Password changed. Other devices have been signed out");
  return c.redirect("/settings");
});

settingsRoutes.post("/sessions/end-others", async (c) => {
  const n = await endOtherSessions(c.get("session")!);
  flash(c, `Signed out ${n} other ${n === 1 ? "device" : "devices"}`);
  return c.redirect("/settings#sessions");
});
