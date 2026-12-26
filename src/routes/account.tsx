import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createSession, endSession, LOCKOUT_MINUTES, lockedOut, sessionHash, verifyLogin } from "../auth.ts";
import { COOKIE_SECURE } from "../config.ts";
import { Button, ErrorSummary, type Errors, Input } from "../views/components.tsx";
import { type Ctx, type Env, form, page, safeNext } from "../web.tsx";

export const SESSION_COOKIE = "ledger_session";

export const authRoutes = new Hono<Env>();

function loginPage(c: Ctx, opts: { username?: string; errors?: Errors; next?: string }) {
  const errors = opts.errors ?? {};
  return page(
    c,
    { title: "Sign in", error: Object.keys(errors).length > 0 },
    <div class="govuk-grid-row">
      <div class="govuk-grid-column-two-thirds">
        <ErrorSummary errors={errors} />
        <h1 class="govuk-heading-l">Sign in</h1>
        <form method="post" action="/login" novalidate>
          <input type="hidden" name="next" value={opts.next ?? "/"} />
          <Input name="username" label="Username" value={opts.username} error={errors.username} width="20" autocomplete="username" spellcheck={false} />
          <Input name="password" label="Password" type="password" error={errors.password} width="20" autocomplete="current-password" />
          <Button>Sign in</Button>
        </form>
      </div>
    </div>,
  );
}

authRoutes.get("/login", async (c) => {
  if (await sessionHash(getCookie(c, SESSION_COOKIE))) return c.redirect(safeNext(c.req.query("next")));
  return loginPage(c, { next: c.req.query("next") });
});

authRoutes.post("/login", async (c) => {
  const f = await form(c);
  const ip = c.get("ip");
  const next = safeNext(f.next);
  const username = (f.username ?? "").trim();
  if (await lockedOut(ip)) {
    c.status(429);
    return loginPage(c, { username, next, errors: { username: `Too many failed attempts. Try again in ${LOCKOUT_MINUTES} minutes` } });
  }
  const errors: Errors = {};
  if (!username) errors.username = "Enter your username";
  if (!f.password) errors.password = "Enter your password";
  if (!Object.keys(errors).length) {
    if (await verifyLogin(username, f.password, ip)) {
      const { token, expires } = await createSession(c.req.header("user-agent"));
      setCookie(c, SESSION_COOKIE, token, { path: "/", httpOnly: true, sameSite: "Lax", secure: COOKIE_SECURE, expires });
      return c.redirect(next);
    }
    errors.username = "Enter a correct username and password";
  }
  c.status(400);
  return loginPage(c, { username, errors, next });
});

authRoutes.post("/logout", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await endSession(token);
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.redirect("/login");
});
