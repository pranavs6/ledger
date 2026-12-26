import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { serve } from "@hono/node-server";
import { clearLockouts, getAccount, revokeSessions, setAccount, validatePassword, validUsername } from "./auth.ts";
import { LISTEN_HOST, PORT } from "./config.ts";
import { closeDb, migrate } from "./db.ts";
import { importSqlite } from "./import.ts";
import { createApp } from "./server.tsx";

const OLD_DB = path.join(os.homedir(), "Library", "Application Support", "ledger", "ledger.db");

const USAGE = `Usage: ledger <command>

  serve               Run migrations, then the web app
  migrate             Run database migrations
  passwd [username]   Set the username and password (asks for the password)
  import [file]       Copy cases and visits from the old SQLite ledger (default ${OLD_DB})
  revoke              Sign out every device
  unlock              Clear sign-in lockouts

Settings come from the environment or .env: DATABASE_URL, LEDGER_PORT, LEDGER_LISTEN_HOST,
LEDGER_ALLOWED_HOSTS, LEDGER_TRUSTED_PROXIES, LEDGER_FILES_DIR, LEDGER_TZ.`;

function die(msg: string): never {
  console.error(`ledger: ${msg}`);
  process.exit(1);
}

let piped: AsyncIterator<string> | undefined;

async function ask(prompt: string, hidden = true): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    piped ??= readline.createInterface({ input: stdin })[Symbol.asyncIterator]();
    const { value, done } = await piped.next();
    return done ? "" : value;
  }
  if (!hidden) {
    const rl = readline.createInterface({ input: stdin, output: process.stdout });
    return new Promise((resolve) => rl.question(prompt, (a) => (rl.close(), resolve(a.trim()))));
  }
  process.stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve) => {
    let s = "";
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(s);
        }
        if (ch === "\u0003") {
          process.stdout.write("\n");
          process.exit(130);
        }
        if (ch === "\u007f") s = s.slice(0, -1);
        else s += ch;
      }
    };
    stdin.on("data", onData);
  });
}

async function main(): Promise<void> {
  const [cmd, arg] = process.argv.slice(2);
  switch (cmd) {
    case "serve": {
      const applied = await migrate();
      if (applied.length) console.log(`ledger: applied ${applied.join(", ")}`);
      if (!(await getAccount())) console.warn("ledger: no account yet. Run `ledger passwd <username>` to create one.");
      const app = createApp();
      const server = serve({ fetch: app.fetch, hostname: LISTEN_HOST, port: PORT }, (info) =>
        console.log(`ledger: listening on http://${LISTEN_HOST === "0.0.0.0" ? "localhost" : info.address}:${info.port}`),
      );
      const stop = () => {
        server.close();
        void closeDb().finally(() => process.exit(0));
      };
      process.on("SIGTERM", stop);
      process.on("SIGINT", stop);
      return;
    }
    case "migrate": {
      const applied = await migrate();
      console.log(applied.length ? `applied ${applied.join(", ")}` : "up to date");
      break;
    }
    case "passwd": {
      await migrate();
      const current = await getAccount();
      const username = arg ?? current?.username ?? (await ask("Username: ", false));
      if (!validUsername(username)) die("username must be 1 to 32 letters, digits, '.', '_' or '-'");
      const pw = await ask("New password: ");
      const problem = validatePassword(pw);
      if (problem) die(problem.toLowerCase());
      if ((await ask("Again: ")) !== pw) die("passwords do not match");
      await setAccount(username, pw);
      console.log(`${current ? "updated" : "created"} ${username}; every device is signed out`);
      break;
    }
    case "import": {
      await migrate();
      const r = await importSqlite(arg ?? OLD_DB);
      console.log(
        `imported ${r.cases} cases (${r.events} chronology entries), ${r.goals} goals, ${r.notes} notes, ${r.places} places, ${r.visits} visits; skipped ${r.skipped} already imported`,
      );
      const ignored = Object.entries(r.ignored).filter(([, n]) => n > 0);
      if (ignored.length) console.log(`not imported: ${ignored.map(([k, n]) => `${n} ${k}`).join(", ")}`);
      break;
    }
    case "revoke":
      console.log(`signed out ${await revokeSessions()} sessions`);
      break;
    case "unlock":
      console.log(`cleared ${await clearLockouts()} failed attempts`);
      break;
    default:
      console.log(USAGE);
      if (cmd && cmd !== "help" && cmd !== "--help") process.exitCode = 1;
  }
  await closeDb();
}

main().catch((e) => die(e instanceof Error ? e.message : String(e)));
