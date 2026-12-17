# HomeChore Manager — Revival & Cloudflare Refactor Plan

> **Superseded in part.** The Phase 1 decisions taken on 2026-12-17 are in [ARCHITECTURE.md](ARCHITECTURE.md): Expo native app, no fixed-calendar mode, token auth, 2 users. Where the two files disagree, ARCHITECTURE.md wins.

_Written 2026-12-17, from a full read of the repo (about 3.9k lines of TS/TSX)._

---

## 1. Audit

### Current stack
| Layer | What's there |
|---|---|
| App shell | Expo SDK 54, React Native 0.81, React 19.1, react-native-web 0.21 |
| Navigation | `@react-navigation/native-stack` v7 (Login → Home → AddTask / EditTask) |
| State | One 384-line hook (`src/hooks/useTaskManager.ts`) wrapped in a context |
| Data | Firebase JS SDK v11 (Firestore + Email/Password Auth), with local fallbacks to localStorage, AsyncStorage and SecureStore |
| Scheduling | `src/utils/recurrence.ts`: strict calendar recurrence from `startDate` |
| Tests | Jest + ts-jest, 7 tests on recurrence only |
| Backend / notifications | **None.** No server code, no emails, no push. |

The dependencies aren't old: Expo 54 and React 19 are recent. What's wrong is the architecture and the logic, not the versions.

### Broken or wrong
1. **The core requirement isn't implemented.** `getNextDueDate` steps forward from `startDate` and never looks at `completions`. Washing the bedsheets 2 days late doesn't move the next due date. ([recurrence.ts](src/utils/recurrence.ts))
2. **`dayOfWeek` and `dayOfMonth` are collected and saved, but the scheduler never reads them.** The schedule always follows the weekday of `startDate`.
3. **A missed chore stops counting as overdue after one day.** `isTaskOverdue` returns false unless the last due date is today ([recurrence.ts:85](src/utils/recurrence.ts:85)). A chore missed yesterday shows as "Next due in N days".
4. **Timezone bugs.** Times are set in local time (`setHours`, [:11](src/utils/recurrence.ts:11)) but compared as UTC date keys (`toISOString`, [:15](src/utils/recurrence.ts:15)). In Germany (UTC+1/+2), chores near midnight land on the wrong day. The tests run with `Z` times, so they don't catch this.
5. **Monthly overflow.** `setMonth(+1)` on the 31st jumps into the following month (Jan 31 → Mar 3) ([:22](src/utils/recurrence.ts:22)).
6. **Every save deletes and recreates all your tasks.** `saveTasks` removes every Firestore document and re-adds them with **new IDs** ([firebaseTasks.ts:67](src/services/firebaseTasks.ts:67)). After that, `updateTask` ([useTaskManager.ts:259](src/hooks/useTaskManager.ts:259)) calls `updateDoc` on IDs that no longer exist. If a save fails partway through, data is lost, and concurrent edits race each other.
7. **The Firebase API key is probably undefined at runtime.** Expo only inlines env vars that start with `EXPO_PUBLIC_`, so `process.env.FIREBASE_API_KEY` ([firebase.ts:17](src/config/firebase.ts:17)) never makes it into the bundle.
8. **Security hole in the Firestore rules.** `match /tasks/{taskId} { allow read, write: if request.auth != null; }` ([firestore.rules:7](firestore.rules:7)) lets any signed-in user read and write everyone's tasks, and sign-up is open to anyone.
9. **Three overlapping storage paths.** Firebase auth user, an anonymous `demo_user_*` mode ("skip login", [LoginScreen.tsx:112](src/screens/LoginScreen.tsx:112)), and local storage, with merge logic between them. The demo user queries Firestore without being signed in, which always fails and falls back to local storage.
10. **Duplicated UI.** The date/time picker and frequency picker in `AddTaskScreen` are copy-pasted instead of using `ChoreConfig`. `<input>` elements are mixed into RN components through `Platform.OS` branches.
11. **Housekeeping problems.**
    - The folder isn't a git repo.
    - `.env` isn't covered by `.gitignore` (only `.env*.local` is).
    - `uuid` is installed but never used.
    - The package is still named `moms-chore-app`.
    - About 150 `console.log` calls, some of which log full task payloads.
    - The README lists features that don't exist (ESLint, Husky, `npm run build`/`deploy`, tab navigation, deep linking, crash reporting).
12. **Scope creep.** "Personal goals" (`type: "personal"`, `personalGoalType`) don't fit the chore use case and add branches everywhere.

### Compatibility with Cloudflare Workers
There's nothing server-side to port, so there are no Node APIs, ORMs or file storage to fight with. What can't move:
- **The Firebase SDK and Firestore.** These get replaced by D1 plus your own API; it's not a port.
- **AsyncStorage, SecureStore and `@react-native-community/datetimepicker`.** These are native-only.
- **Cron triggers only exist on Workers.** Pages Functions don't have them. Cloudflare also now points new full-stack projects at **Workers with static assets** rather than Pages, so this plan uses **one Worker** that serves the SPA, the `/api/*` routes and the `scheduled()` cron handler.

---

## 2. Refactor or rebuild

**Recommendation: start a fresh Cloudflare-native project and port the parts that are worth keeping.** It's faster, for these reasons:
- **The data layer gets deleted.** `firebase.ts`, `firebaseTasks.ts`, `storageService.ts` and `useTaskManager.ts` are about 650 lines, and all of them are replaced by a thin `fetch` client.
- **The recurrence logic gets rewritten.** Its model (calendar-from-start, completions ignored) is the opposite of what you need.
- **The UI is small.** It's 4 screens. Porting it is a day's work, and it's simpler in plain React with native `<input type="date">` than in RN-web with `Platform` forks.
- **A PWA covers phone use.** "Add to home screen" gives you an app icon. The only reason to keep Expo is if you really want App Store or Play Store apps later. Even then, the Worker API in this plan works unchanged as that app's backend.

**What to keep and port:**
- Theme tokens: `src/theme/*` (colors, spacing, typography)
- Card and badge visual design: `TaskCard`, the OVERDUE / DUE TODAY badges, `ProgressRing`
- `getTaskIcon` (extend it with towels, duvet, sofa, oil, appliance) and `formatDateDisplay`
- Screen flows: list sorted by urgency, the add/edit form, the "due tomorrow" section
- Test scenarios from `recurrence.test.ts`, rewritten for the new rules

**What to drop:** Firebase, the login screen, demo-user mode, personal goals, the native pickers, and the per-chore time of day. Chores like bedsheets are date-based; the reminder time becomes one setting per household.

### Target stack
- **Worker:** Hono (routing), D1 (SQLite), zod (input validation), plain SQL with `wrangler d1 migrations`. An ORM isn't worth it for 6 tables; Drizzle is an easy add later.
- **Frontend:** Vite + React + TypeScript, built with `@cloudflare/vite-plugin` into the same Worker as static assets.
- **Tests:** Vitest. Pure recurrence tests run on Node; API and cron tests use `@cloudflare/vitest-pool-workers` against a local D1.
- **Auth (phase 1):** Cloudflare Access (Zero Trust free tier). It sits in front of the whole hostname, with a policy allowing your email and one-time-PIN login. The Worker verifies the `Cf-Access-Jwt-Assertion` JWT with `jose`, maps the email to a `users` row, then to a `household_members` row. Cron runs inside Cloudflare, so Access doesn't affect it.
  - Turn on Access for the `*.workers.dev` URL as well, or disable that URL, so it isn't left open.
- **Email:** Resend REST API called with `fetch`; no SDK needed. For phase 1, `onboarding@resend.dev` can send to your own Resend account email, so you don't need a domain yet. Verify a domain when other people get emails.

---

## 3. D1 schema

Design rules:
- Every row is scoped by `household_id`.
- Dates are `TEXT 'YYYY-MM-DD'` in the household's local timezone. Timestamps are ISO UTC.
- `next_due_date` is stored (denormalized), so the cron job and the list view are one indexed query.

```sql
-- migrations/0001_init.sql
CREATE TABLE households (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  timezone          TEXT NOT NULL DEFAULT 'Europe/Berlin',
  digest_hour       INTEGER NOT NULL DEFAULT 7 CHECK (digest_hour BETWEEN 0 AND 23),
  weekly_digest_dow INTEGER          CHECK (weekly_digest_dow BETWEEN 0 AND 6), -- NULL = off; 0 = Sunday
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE household_members (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users(id)      ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','member')),
  email_digest INTEGER NOT NULL DEFAULT 1,  -- opt in/out per person
  PRIMARY KEY (household_id, user_id)
);

CREATE TABLE chores (
  id                TEXT PRIMARY KEY,
  household_id      TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  category          TEXT,            -- 'linen','towels','kitchen','appliance','furniture',... → icon
  notes             TEXT,
  interval_unit     TEXT NOT NULL CHECK (interval_unit IN ('day','week','month')),
  interval_count    INTEGER NOT NULL DEFAULT 1 CHECK (interval_count >= 1),
  schedule_mode     TEXT NOT NULL DEFAULT 'from_completion'
                    CHECK (schedule_mode IN ('from_completion','fixed')),
  anchor_date       TEXT NOT NULL,   -- first due date; the calendar anchor for 'fixed'
  next_due_date     TEXT NOT NULL,
  last_completed_on TEXT,
  is_active         INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_chores_due ON chores (household_id, is_active, next_due_date);

CREATE TABLE completions (
  id           TEXT PRIMARY KEY,
  chore_id     TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  completed_on TEXT NOT NULL,       -- the local date it was actually done (can be backdated)
  due_date     TEXT,                -- what it was due on at the time, for lateness stats
  completed_by TEXT REFERENCES users(id),
  note         TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_completions_chore ON completions (chore_id, completed_on DESC);

CREATE TABLE digest_log (            -- makes sending idempotent, plus an audit trail
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('daily','weekly')),
  local_date   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed')),
  resend_id    TEXT,
  error        TEXT,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (household_id, kind, local_date)
);
```

**How the presets map:** daily = `(day,1)`, weekly = `(week,1)`, biweekly = `(week,2)`, monthly = `(month,1)`. Custom intervals are any combination, for example "every 10 days" = `(day,10)` and "every 3 months" = `(month,3)`.

### Recurrence rules
This goes in `shared/recurrence.ts`: pure, date-only functions with no `Date` timezone traps, shared by the UI and the Worker.
```
complete(chore, completedOn):
  insert completion(completed_on, due_date = chore.next_due_date)
  next = schedule_mode == 'from_completion'
           ? addInterval(completedOn, unit, count)            // late → shifts later
           : first anchor + k·interval strictly > completedOn  // fixed calendar slot
  update chore set next_due_date = next, last_completed_on = completedOn

addInterval for months clamps to the end of the month (Jan 31 + 1 month = Feb 28/29).
'fixed' computes from anchor_date, so 31 → 28 → 31 doesn't drift.

Undo = delete the latest completion, then recompute from the previous completion (or the anchor).
Skip = advance next_due_date without inserting a completion.
Status: next_due < today → overdue (N days); == today → due today; otherwise upcoming.
"today" = the local date in households.timezone, via Intl.DateTimeFormat (supported in Workers).
```
Example: bedsheets every 2 weeks, due Dec 1, washed Dec 3 → next due Dec 17 (in `fixed` mode it would be Dec 15).

Do the insert and update together in one `env.DB.batch([...])` so they commit atomically.

---

## 4. Cron and Resend flow

**wrangler.jsonc**
```jsonc
{
  "name": "homechore",
  "main": "worker/index.ts",
  "compatibility_date": "2026-12-01",
  "assets": { "not_found_handling": "single-page-application" },
  "d1_databases": [{ "binding": "DB", "database_name": "homechore", "database_id": "…" }],
  "triggers": { "crons": ["0 * * * *"] },   // hourly, in UTC
  "vars": { "APP_URL": "https://chores.example.com", "MAIL_FROM": "HomeChore <onboarding@resend.dev>" }
  // secrets: RESEND_API_KEY, ACCESS_AUD, ACCESS_TEAM_DOMAIN
}
```

**Why hourly instead of `0 6 * * *`:** cron triggers run in UTC. An hourly run that checks each household's local hour handles daylight saving time and per-household timezones correctly. That's 24 tiny invocations a day, well inside the free plan.

**`scheduled()` handler**
```
for each household h:
  local = { date, hour, dow } of now in h.timezone
  if local.hour < h.digest_hour: continue          // ">=" lets a later hour catch up if a run failed
  kind  = (local.dow == h.weekly_digest_dow) ? 'weekly' : 'daily'
  claim = INSERT INTO digest_log (h.id, kind, local.date, 'pending')
          ON CONFLICT DO UPDATE SET status='pending' WHERE status='failed'
  if claim.meta.changes == 0: continue             // already sent or skipped today
  horizon = kind == 'weekly' ? local.date + 6 days : local.date
  chores  = SELECT … WHERE household_id=? AND is_active=1 AND next_due_date <= horizon
            ORDER BY next_due_date
  if chores is empty: mark 'skipped'; continue     // no "nothing to do" spam
  to = members with email_digest = 1 → users.email
  POST https://api.resend.com/emails
       Authorization: Bearer RESEND_API_KEY
       Idempotency-Key: `${h.id}:${kind}:${local.date}`
       { from, to, subject, html, text }
  mark 'sent' (resend_id) or 'failed' (error); a failure gets retried next hour
```
Use `ctx.waitUntil` for each household, or a simple loop; at personal scale this finishes in milliseconds.

**Email content**
- Subject: "🧺 3 chores due today (1 overdue)".
- Sections: Overdue (with days late), Due today, and Coming up this week (weekly digest only).
- Each row links to `APP_URL`.
- Milestone 6 adds signed one-click **"Mark done"** links (HMAC token on an `/email-action/*` path that Access lets through).

**Testing:**
- `wrangler dev --test-scheduled`, then `curl "http://localhost:8787/__scheduled?cron=0+*+*+*+*"`.
- An owner-only `POST /api/digest/preview` renders today's email without sending it.

---

## 5. Milestone roadmap
Each milestone ends with something you can run and check.

| # | Milestone | Done when | Size |
|---|---|---|---|
| **M0** | **Housekeeping.** `git init`; commit the current code as a `legacy` tag; add `.env` to `.gitignore`; export your Firestore tasks to JSON (or plan to re-enter about 15 chores); lock down or delete the Firebase project. | The repo is under version control; the old app is preserved; no open Firestore rules | ½ day |
| **M1** | **Recurrence engine.** `shared/recurrence.ts` + Vitest: presets, custom intervals, late completion shifts, `fixed` mode, month-end clamping, undo, skip, overdue N days, DST and timezone date keys. | ~25 tests green; no `Date` in UTC/local mixes | ½–1 day |
| **M2** | **Worker + D1 API.** Scaffold (Vite + React + Hono + `@cloudflare/vite-plugin`); migration `0001`; seed script (one household, you, your chore list); routes: `GET/POST/PATCH/DELETE /api/chores`, `POST /api/chores/:id/complete {completed_on?}`, `POST /api/chores/:id/skip`, `DELETE /api/completions/:id` (undo), `GET /api/chores/:id/history`. Auth middleware is stubbed to a dev user locally. | `npm run dev`; API tests pass against local D1 | 1 day |
| **M3** | **UI port.** Today view (Overdue / Due today / Upcoming), one-tap Done plus "done on…" for backdating, add/edit form with preset and custom interval pickers, history list, ported theme and cards, PWA manifest and icon. | You can manage all your chores locally on desktop and phone width | 1–2 days |
| **M4** | **Go live (personal).** `wrangler d1 create` + remote migrations; deploy; custom domain or workers.dev; Cloudflare Access policy for your email; JWT verification middleware; seed production. | Usable on your phone behind Access. **← working personal version** | ½ day |
| **M5** | **Morning digest.** Hourly cron, `digest_log` idempotency, Resend HTML and text template, preview endpoint, household settings (timezone, hour). | A real email at 07:00 local; re-running the cron doesn't send twice | 1 day |
| **M6** | **Polish.** Weekly digest, signed "Mark done" links in emails, snooze, completion stats (on-time %, average days late), JSON export. | — | 1–2 days |
| **M7** | **Multi-user (later).** Swap Access for magic-link auth (Resend + `sessions` table), household invites, a household switcher. The schema already supports this; only the identity middleware changes. | — | later |

**Critical path to "live and emailing me": M0 → M5, about 5–6 focused days.**

### Proposed layout
```
/shared/recurrence.ts, types.ts        ← pure logic, tested on its own
/worker/index.ts                       ← Hono app + scheduled()
/worker/routes/chores.ts, auth.ts, digest.ts
/worker/email/digest.tsx               ← HTML/text renderer
/migrations/0001_init.sql
/src/ (React SPA)  pages/Today, ChoreForm, History; components/ChoreCard, Badge; theme/
/legacy/ (or git tag)                  ← old Expo app, kept for reference only
```

### Open decisions
1. **Native app later?** If yes, keep the Expo UI as a client of the same API; it's a separate effort, not on the critical path. If no (recommended), go with the PWA.
2. **Personal goals:** drop them (recommended) or keep them as a separate list type.
3. **Default `schedule_mode`:** `from_completion` for linen and towels. Something like "descale the coffee machine on the 1st" might want `fixed`. It's a per-chore toggle, so no need to decide globally.
