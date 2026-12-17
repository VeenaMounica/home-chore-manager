# HomeChore Manager

Tracks recurring household chores. Each chore's next due date counts from the day it was actually done, and a morning email digest lists what's due.
See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and milestones.

| Path | What |
|---|---|
| `packages/core` | Pure TypeScript scheduling logic: dates, timezones, recurrence, due status |
| `apps/api` | Cloudflare Worker (Hono + D1): token auth and the chores API |
| `apps/mobile` | Expo app. Still the legacy Firebase version; it gets rebuilt in M3 |

## Develop

```powershell
npm install
npm test                      # core + API tests (the API tests run inside the Workers runtime)
npm run typecheck
```

Run the API locally:

```powershell
cd apps/api
npx wrangler d1 migrations apply homechore --local
npm run seed -- --owner you@example.com:You --member partner@example.com:Partner
npm run dev                   # http://localhost:8787/api/health
```

`seed` prints one API token per person. Send it as `Authorization: Bearer <token>`.
To give someone another device: `npm run token -- --email you@example.com --label "Pixel 8"`.
Add `--remote` to either command to run it against the production D1 database.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/health` | no auth |
| GET | `/api/me` | user, household, members, today |
| PATCH | `/api/household` | `{name?, timezone?, digestHour?}` |
| GET | `/api/chores` | active chores, most urgent first (`?include=inactive` adds paused ones) |
| POST | `/api/chores` | `{title, interval:{unit,count}, category?, notes?, lastDoneOn? \| firstDueOn?}` |
| GET / PATCH / DELETE | `/api/chores/:id` | PATCH: `title, category, notes, interval, isActive, nextDueDate` |
| POST | `/api/chores/:id/complete` | `{completedOn?, note?}`. Completing again on the same day is a no-op |
| POST | `/api/chores/:id/skip` | next due = max(today, due) + interval |
| POST | `/api/chores/:id/postpone` | `{days}` |
| GET | `/api/chores/:id/completions` | history, newest first (`?limit=`) |
| DELETE | `/api/completions/:id` | undo: restores the previous due date exactly |

Errors look like `{ "error": { "code", "message", "details?" } }`. Status codes: 400 invalid input, 401 bad token, 404 not found, and 409 when someone else changed the chore at the same moment (refresh and retry).
