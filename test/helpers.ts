import fs from "node:fs";
import { createSession, setAccount } from "../src/auth.ts";
import { FILES_DIR } from "../src/config.ts";
import { exec, migrate } from "../src/db.ts";
import { createApp } from "../src/server.tsx";

export const PASSWORD = "correct horse battery";

export async function reset(): Promise<void> {
  await migrate();
  await exec(
    "TRUNCATE account, sessions, login_failures, cases, case_events, case_links, attachments, case_ref_counters, places, place_events, visits, imports, goals, notes RESTART IDENTITY CASCADE",
  );
  await exec(
    `INSERT INTO statuses (name, label, position, category) VALUES
       ('open', 'Open', 1, 'open'), ('waiting', 'Waiting', 2, 'waiting'), ('closed', 'Closed', 3, 'closed'), ('dropped', 'Dropped', 4, 'dropped')
     ON CONFLICT (name) DO UPDATE SET label = excluded.label, position = excluded.position, category = excluded.category`,
  );
  await exec("DELETE FROM statuses WHERE name NOT IN ('open', 'waiting', 'closed', 'dropped')");
  await exec("DELETE FROM kinds");
  await exec(
    "INSERT INTO kinds (name, position) VALUES ('debug', 1), ('review', 2), ('feature', 3), ('release', 4), ('ops', 5), ('personal', 6)",
  );
  fs.rmSync(FILES_DIR, { recursive: true, force: true });
  await setAccount("pranav", PASSWORD);
}

export const app = createApp({ hosts: new Set(["localhost", "ledger.local"]), trusted: [] });

export async function signedIn(): Promise<string> {
  const { token } = await createSession("vitest");
  return `ledger_session=${token}`;
}

export function req(path: string, init: RequestInit & { cookie?: string; form?: Record<string, string> } = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("host")) headers.set("host", "localhost");
  if (init.cookie) headers.set("cookie", init.cookie);
  let body = init.body;
  if (init.form) {
    body = new URLSearchParams(init.form);
    headers.set("content-type", "application/x-www-form-urlencoded");
    if (!headers.has("origin")) headers.set("origin", "http://localhost");
  }
  return app.request(`http://localhost${path}`, { method: init.form ? "POST" : (init.method ?? "GET"), headers, body });
}
