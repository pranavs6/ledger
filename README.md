# ledger

A casebook for interrupt-driven work. Every debug, review, feature, release or errand gets a reference like `C-2612-07`, a dated chronology, links, enclosures and a cause, decision and outcome. Each day has goals you tick off and notes you write, cases move across a board, and any date range prints as a report of what you did.

Server-rendered with govuk-frontend, Postgres underneath, and it works without JavaScript. Add it to the iPhone home screen and it runs as an app. Location comes from iPhone Shortcuts automations ([docs/shortcut.md](docs/shortcut.md)).

| Today | Case | Board | Day |
| --- | --- | --- | --- |
| ![Today](docs/img/today-iphone.png) | ![Case](docs/img/case-iphone.png) | ![Board](docs/img/board-iphone.png) | ![Day](docs/img/day-iphone.png) |

![Today on desktop](docs/img/today-desktop.png)

More in [docs/img](docs/img).

## Run locally

Needs Node 22 and Postgres.

```sh
createdb ledger_dev
cp .env.example .env
npm install
npm run ledger -- passwd pranav
npm run dev
```

Open http://localhost:6969.

Bring over the old SQLite ledger (tasks, goals, journal and visits) with `npm run ledger -- import`. It reads a copy and never writes to the original.

## Commands

```
npm run ledger -- serve | migrate | passwd [username] | import [file] | revoke | unlock
npm test                     vitest, against the ledger_test database
npm run typecheck
make check                   typecheck, tests, no dashes, no comments
make demo                    fake data in ledger_demo
npm run screenshots          seeds ledger_demo and rewrites docs/img
```

## Deploy

Runs on thinkeagle's k3s. See [DEPLOY.md](DEPLOY.md).
