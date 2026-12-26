import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.resolve(process.argv[2] ?? path.join(ROOT, "docs/img"));
const FULL = process.argv[3] ? path.resolve(process.argv[3]) : undefined;
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const DB = process.env.DEMO_DATABASE_URL ?? "postgres://localhost:5432/ledger_demo";
const PORT = 6971;
const DEBUG_PORT = 9333;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-shots-"));
const ENV: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: DB, LEDGER_FILES_DIR: path.join(TMP, "files"), LEDGER_PORT: String(PORT) };

const children: ChildProcess[] = [];
const run = (cmd: string, args: string[], env = ENV) => {
  const child = spawn(cmd, args, { cwd: ROOT, env, stdio: ["ignore", "inherit", "inherit"] });
  children.push(child);
  return child;
};
const done = (child: ChildProcess) => new Promise<void>((resolve, reject) => child.on("exit", (code) => (code ? reject(new Error(`exit ${code}`)) : resolve())));

class Cdp {
  private id = 0;
  private waiters = new Map<number, (v: unknown) => void>();
  private listeners: ((m: { method: string; params: unknown; sessionId?: string }) => void)[] = [];
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", (e) => {
      const msg = JSON.parse(String(e.data));
      if (msg.id && this.waiters.has(msg.id)) {
        if (msg.error) console.error(msg.error);
        this.waiters.get(msg.id)!(msg.result);
        this.waiters.delete(msg.id);
      } else if (msg.method) this.listeners.forEach((l) => l(msg));
    });
  }
  static async connect(url: string) {
    const ws = new WebSocket(url);
    await new Promise((r) => ws.addEventListener("open", r));
    return new Cdp(ws);
  }
  send<T = Record<string, unknown>>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.id;
    this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    return new Promise((resolve) => this.waiters.set(id, resolve as (v: unknown) => void));
  }
  once(method: string, sessionId: string) {
    return new Promise<void>((resolve) => {
      const l = (m: { method: string; sessionId?: string }) => {
        if (m.method === method && m.sessionId === sessionId) {
          this.listeners = this.listeners.filter((x) => x !== l);
          resolve();
        }
      };
      this.listeners.push(l);
    });
  }
  close() {
    this.ws.close();
  }
}

async function page(cdp: Cdp) {
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
  await cdp.send("Page.enable", {}, sessionId);
  return sessionId;
}

async function shoot(cdp: Cdp, s: string, url: string, file: string, opts: { width: number; height: number; mobile: boolean; full?: boolean }) {
  await cdp.send(
    "Emulation.setDeviceMetricsOverride",
    { width: opts.width, height: opts.height, deviceScaleFactor: opts.mobile ? 3 : 2, mobile: opts.mobile, screenWidth: opts.width, screenHeight: opts.height },
    s,
  );
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: opts.mobile }, s);
  const loaded = cdp.once("Page.loadEventFired", s);
  await cdp.send("Page.navigate", { url }, s);
  await loaded;
  await sleep(300);
  let clip;
  if (opts.full) {
    const m = await cdp.send<{ cssContentSize: { width: number; height: number } }>("Page.getLayoutMetrics", {}, s);
    clip = { x: 0, y: 0, width: opts.width, height: Math.ceil(m.cssContentSize.height), scale: 1 };
  }
  const shot = await cdp.send<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: Boolean(opts.full), clip }, s);
  fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
}

const LOG_PANEL = `<body style="margin:0;background:#1d1e20;color:#d8d9da;font:13px/1.55 Menlo,monospace;padding:14px">
${Array.from({ length: 22 }, (_, i) => {
  const t = `09:${String(5 + i).padStart(2, "0")}:${String((i * 17) % 60).padStart(2, "0")}`;
  const bad = i % 4 === 1;
  return `<div><span style="color:#8e8e8e">${t}</span> <span style="color:${bad ? "#ff7383" : "#73bf69"}">${bad ? "WARN " : "INFO "}</span>order-status ${bad ? "status poll timeout after 10000ms order=" : "poll ok order="}${(48213 + i * 7).toString(16)}</div>`;
}).join("")}</body>`;

const GRAFANA_PANEL = `<body style="margin:0;background:#181b1f;color:#ccccdc;font:13px Arial;padding:16px">
<div style="font-weight:bold;margin-bottom:10px">Gateway status poll p95 (ms)</div>
<svg width="560" height="300" viewBox="0 0 560 300"><g stroke="#2c3235">${Array.from({ length: 6 }, (_, i) => `<line x1="40" x2="560" y1="${20 + i * 50}" y2="${20 + i * 50}"/>`).join("")}</g>
<polyline fill="none" stroke="#5794f2" stroke-width="2" points="${Array.from({ length: 53 }, (_, i) => {
  const x = 40 + i * 10;
  const y = i > 18 && i < 30 ? 40 + ((i * 37) % 25) : 230 + ((i * 29) % 30);
  return `${x},${y}`;
}).join(" ")}"/>
<g fill="#8e8e8e" font-size="11">${["10s", "8s", "6s", "4s", "2s", "0"].map((t, i) => `<text x="0" y="${24 + i * 50}">${t}</text>`).join("")}</g></svg></body>`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  if (FULL) fs.mkdirSync(FULL, { recursive: true });
  const chrome = run(CHROME, [
    "--headless=new",
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${path.join(TMP, "chrome")}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--force-color-profile=srgb",
  ]);
  let version: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 50 && !version; i++) {
    await sleep(200);
    version = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((r) => r.json() as Promise<{ webSocketDebuggerUrl: string }>).catch(() => undefined);
  }
  if (!version) throw new Error("Chrome did not start");
  const cdp = await Cdp.connect(version.webSocketDebuggerUrl);
  const s = await page(cdp);

  const images = path.join(TMP, "images");
  fs.mkdirSync(images);
  for (const [name, htmlDoc, w, h] of [
    ["log-panel.png", LOG_PANEL, 390, 520],
    ["grafana-panel.png", GRAFANA_PANEL, 600, 360],
  ] as const) {
    await shoot(cdp, s, `data:text/html,${encodeURIComponent(htmlDoc)}`, path.join(images, name), { width: w, height: h, mobile: false });
  }

  await done(run("npx", ["tsx", "scripts/demo.ts"], { ...ENV, DEMO_IMAGES: images }));
  run("npx", ["tsx", "src/cli.ts", "serve"]);
  const base = `http://localhost:${PORT}`;
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    if (await fetch(`${base}/healthz`).then((r) => r.ok).catch(() => false)) break;
  }

  process.env.DATABASE_URL = DB;
  const { createSession } = await import("../src/auth.ts");
  const { row, closeDb } = await import("../src/db.ts");
  const { token } = await createSession("screenshots");
  const featured = (await row<{ ref: string }>("SELECT ref FROM cases WHERE title LIKE 'Shuttle pass bookings%'"))!.ref;
  await closeDb();
  await cdp.send("Network.enable", {}, s);
  await cdp.send("Network.setCookie", { name: "ledger_session", value: token, domain: "localhost", path: "/", httpOnly: true }, s);

  const pages: [string, string][] = [
    ["today", "/"],
    ["board", "/board"],
    ["case", `/cases/${featured}`],
    ["new-case", "/cases/new"],
    ["report", "/report?preset=since-june"],
    ["location", "/location"],
    ["search", "/search?q=gateway"],
    ["notes", "/notes"],
    ["day", "/day"],
    ["more", "/more"],
    ["settings", "/settings"],
  ];
  for (const [name, p] of pages) {
    await shoot(cdp, s, base + p, path.join(OUT, `${name}-desktop.png`), { width: 1280, height: 860, mobile: false });
    await shoot(cdp, s, base + p, path.join(OUT, `${name}-iphone.png`), { width: 390, height: 844, mobile: true });
    if (FULL) {
      await shoot(cdp, s, base + p, path.join(FULL, `${name}-desktop-full.png`), { width: 1280, height: 860, mobile: false, full: true });
      await shoot(cdp, s, base + p, path.join(FULL, `${name}-iphone-full.png`), { width: 390, height: 844, mobile: true, full: true });
    }
    console.log(`shot ${name}`);
  }
  if (FULL) {
    for (const [name, p] of [["case", `/cases/${featured}`], ["report", "/report?preset=since-june"]]) {
      await shoot(cdp, s, base + p, path.join(FULL, `${name}-print.png`), { width: 1280, height: 860, mobile: false });
      const pdf = await cdp.send<{ data: string }>("Page.printToPDF", { preferCSSPageSize: true, printBackground: false }, s);
      fs.writeFileSync(path.join(FULL, `${name}.pdf`), Buffer.from(pdf.data, "base64"));
    }
  }
  cdp.close();
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const c of children) c.kill();
    setTimeout(() => fs.rmSync(TMP, { recursive: true, force: true }), 500);
  });
