# HomeChore Manager — Architecture (Phase 1, final)

_Locked 2026-12-17. Where this file and `REFACTOR_PLAN.md` disagree, this file wins._

## Decisions

| # | Decision |
|---|---|
| 1 | **Native app first (Expo, iOS/Android).** Web comes in a later phase. Push notifications may come later. |
| 2 | **Next due is always "date completed + interval".** No fixed-calendar mode. |
| 3 | **Due dates only, no time of day.** One morning email digest per household. |
| 4 | **One household, 2 users** (you and your wife). Both can complete chores and both get the digest. No per-person assignment. |
| 5 | **No Firebase migration.** Start fresh and seed D1 with your chore list. |
| 6 | **No domain yet.** Use `*.workers.dev`. Resend sends from `onboarding@resend.dev`, which can only deliver to **your** Resend account email. Your wife starts getting the digest once a domain is verified in Resend. Nothing else in the code changes. |
| 7 | **Dark, minimal UI** with muted state accents and one-tap completion (see "Design system" below). |

## How the pieces fit

```
 ┌──────────────────────┐      HTTPS + Bearer token       ┌──────────────────────────────────┐
 │  Expo app (iOS/And.) │ ─────────────────────────────▶ │  Cloudflare Worker  (workers.dev) │
 │  Expo Router         │                                 │  Hono  /api/*                     │
 │  TanStack Query      │ ◀───────────── JSON ─────────── │  auth middleware (token → user)   │
 │  SecureStore (token) │                                 │  scheduled()  ← Cron "0 * * * *"  │
 └──────────────────────┘                                 └───────┬──────────────┬───────────┘
            ▲                                                     │              │
            │   (later) Expo Push                                  ▼              ▼
            └──────────────────────────────────────────────  D1 (SQLite)    Resend API
                                                                              (morning digest)
                     packages/core  ← the same scheduling logic is imported by both the app and the Worker
```

### Repo layout (npm workspaces)
```
apps/mobile/     Expo app. The old app's screens get rebuilt here in M3; legacy code is then deleted.
apps/api/        Cloudflare Worker: Hono routes, cron, D1 migrations, seed.     (M2)
packages/core/   Pure TypeScript with no dependencies: dates, recurrence,
                 due status, shared types.                                     (M1, done)
```
`packages/core` is consumed as TypeScript source. Metro (Expo SDK 58 understands workspaces) and Wrangler's esbuild both compile it directly, so there's no build step.

The old Firebase app is kept in `legacy/expo-firebase-app` for reference only (outside the workspaces), and can be deleted.

## Auth (phase 1): personal API tokens
Cloudflare Access is built around browser cookies and doesn't fit a native app well, so phase 1 uses per-user bearer tokens:
- `npm run token:create -- --email you@…` generates a 32-byte random token. Only its SHA-256 hash is stored in `api_tokens`. The plain token is printed once.
- In the app, a **"Connect"** screen on first launch takes the token (paste it, or scan a QR code later) and stores it in `expo-secure-store`.
- Every `/api/*` request sends `Authorization: Bearer <token>`. The middleware hashes the token, looks up the user and their household, and updates `last_used_at`. A missing or unknown token gets a 401.
- To revoke a lost phone's access, delete its row.
- **M7, invite-only sign-in.** There is no sign-up. Every route ends in the same bearer token, so the middleware is unchanged.
  - **Email code:** 6 digits, 10 minutes, newest only, 5 wrong guesses burn it, at most 3 per person per 15 minutes. `/auth/email/start` answers the same for unknown addresses. Until a Resend domain is verified it only reaches the owner.
  - **Join codes:** 8 characters from a 32-letter alphabet without look-alikes ("ABCD-EFGH", 40 bits), single use, stored hashed in `sign_in_codes`.
    - *Pairing* (`/auth/pair`, 10 minutes) signs another device in as yourself.
    - *Invite* (`/invites`, 7 days, **owner only**) signs in another member, or adds a new person. Owner-only because an invite signs in *as* that person; a member making one for the owner would be a takeover.
  - **Devices:** `/auth/devices` lists your tokens (id = first 16 hex chars of the hash, not secret) and lets you sign one out; `/auth/sign-out` forgets the current one.
  - **Abuse limits:** a Workers rate-limit binding caps the public sign-in endpoints at 10 requests/minute per IP. Expired codes are deleted by the hourly cron a day after expiry.
- **Web app:** the Expo web export is served by the same Worker as static assets (`run_worker_first: ["/api/*"]`, SPA fallback), so it calls the API on its own origin and needs no CORS. Tokens live in `localStorage` on web.

## D1 schema v1
Compared with the earlier plan: `schedule_mode` and `anchor_date` are dropped (decision 2), and `api_tokens` is added.

```sql
CREATE TABLE households (
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'Europe/Berlin',
  digest_hour INTEGER NOT NULL DEFAULT 7 CHECK (digest_hour BETWEEN 0 AND 23),
  weekly_digest_dow INTEGER CHECK (weekly_digest_dow BETWEEN 0 AND 6),     -- M6; NULL = off
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, display_name TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE household_members (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner','member')),
  email_digest INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (household_id, user_id)
);
CREATE TABLE api_tokens (
  token_hash TEXT PRIMARY KEY,                        -- hex SHA-256
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT,                                          -- "Pixel 8", "iPhone"
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_used_at TEXT
);
CREATE TABLE chores (
  id TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  title TEXT NOT NULL, category TEXT, notes TEXT,
  interval_unit TEXT NOT NULL CHECK (interval_unit IN ('day','week','month')),
  interval_count INTEGER NOT NULL CHECK (interval_count BETWEEN 1 AND 365),
  next_due_date TEXT NOT NULL,                         -- YYYY-MM-DD, household-local
  last_completed_on TEXT,
  version INTEGER NOT NULL DEFAULT 0,                  -- optimistic concurrency guard
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_chores_due ON chores (household_id, is_active, next_due_date);
CREATE TABLE completions (
  id TEXT PRIMARY KEY,
  chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  completed_on TEXT NOT NULL,                          -- when it was actually done (can be backdated)
  due_date TEXT NOT NULL,                              -- next_due_date before this completion → exact undo
  completed_by TEXT REFERENCES users(id),
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX idx_completions_chore ON completions (chore_id, completed_on DESC);
CREATE TABLE digest_log (
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('daily','weekly')),
  local_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','skipped','failed')),
  resend_id TEXT, error TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (household_id, kind, local_date)
);
```
**M6 (`0002_weekly_push.sql`):** a `push_tokens (token PK, user_id, platform, last_sent_at)` table; `digest_log.kind` also allows `'push'` (the table is rebuilt, since SQLite can't alter a CHECK); existing households get the weekly recap on Sunday (`weekly_digest_dow = 0`).

## Scheduling rules (implemented in `packages/core`)
| Action | Result |
|---|---|
| Create | If you give a "last done on" date: next due = that date + interval. Otherwise next due = the first due date (defaults to today). |
| Complete (on any date ≤ today) | Next due = completion date + interval. Backfilling a date older than the latest completion changes nothing. |
| Undo the latest completion | Restores that completion's `due_date` exactly. |
| Skip this cycle | Next due = max(today, next due) + interval. Not logged as a completion. |
| Postpone N days | Next due = max(today, next due) + N days. |
| Change interval | Recalculated from the last completion if there is one; otherwise the due date stays. |
| Month math | Clamps to the end of the month (Jan 31 + 1 month = Feb 28/29). |
| "Today" | The calendar date in `households.timezone` (DST-safe, via `Intl`). |

Presets: daily = 1 day, weekly = 1 week, biweekly = 2 weeks, monthly = 1 month. Custom = any unit × 1–365.

## API (M2, built; the exact contract is in README.md)

```
GET    /api/me                          user + household
GET    /api/chores                      active chores with due status, sorted by urgency
POST   /api/chores                      {title, category?, notes?, interval, lastDoneOn? | firstDueOn?}
PATCH  /api/chores/:id                  title / category / notes / interval / isActive / nextDueDate
DELETE /api/chores/:id
POST   /api/chores/:id/complete         {completedOn?}            → updated chore + completion id (for undo)
POST   /api/chores/:id/skip
POST   /api/chores/:id/postpone         {days}
DELETE /api/completions/:id             undo
GET    /api/chores/:id/history?limit=
PATCH  /api/household                   timezone, digest_hour, weekly_digest_dow
PATCH  /api/me                          own emailDigest / displayName
POST   /api/push-tokens, DELETE same     register / unregister this phone
GET    /api/stats?days=7|30|90          handled, shared, on time, overdue now, rhythm suggestions
POST   /api/digest/preview              renders today's email without sending it
POST   /api/digest/test                 sends today's email to the caller only (doesn't touch digest_log); ?kind=weekly for the recap
POST   /api/push/test                   pushes to the caller's phones now
```
Writes run inside `env.DB.batch()`, so the completion row and the chore update commit together.

## Cron and email (M5)
The hourly cron (`0 * * * *`, UTC) works out each household's local hour.
- **When to send:** when the local hour is in `[digest_hour, digest_hour + 4)`, it claims a `digest_log` row for (household, 'daily', local date) with `INSERT … ON CONFLICT DO UPDATE`. A sent or skipped row stops repeats. A failed row, or one stuck in 'pending' for 30+ minutes, is retried the next hour. After the 4-hour catch-up window that day is given up.
- **What it sends:** chores with `next_due_date <= today`, rendered by `src/digest/render.ts` (subject like "3 chores to do today (1 overdue)"). If there are none, it marks 'skipped' and sends nothing.
- **Recipients:** members with `email_digest = 1`, **one email each**, with `Idempotency-Key: household:daily:date:userId`. One rejected address doesn't block the others: if at least one send succeeds the row is 'sent' (failures are kept in `digest_log.error`), so nobody gets a second copy.
- **Until a domain is verified,** Resend (`onboarding@resend.dev`) only delivers to the Resend account email. Sends to anyone else fail and are recorded; nothing else breaks. After verifying a domain, change `MAIL_FROM` in `wrangler.jsonc` and redeploy.
- **Config:** `MAIL_FROM` var in `wrangler.jsonc`; `RESEND_API_KEY` is a Worker secret. Without the key the cron records 'failed' and retries each hour.

## Push, weekly recap and stats (M6)
- **Three jobs per household per day**, each with its own `digest_log` claim: `daily` (email), `push` and, on `weekly_digest_dow`, `weekly` (email). They succeed or fail independently, so a failed email retrying next hour never repeats a push.
- **Push:** the app gets an Expo push token (needs FCM on Android: `google-services.json` in the build, FCM v1 key uploaded to Expo) and registers it. The cron sends one push per registered phone through `https://exp.host/--/api/v2/push/send` on the `digest` Android channel. Tokens Expo reports as `DeviceNotRegistered` are deleted. The app re-registers on launch.
- **Weekly recap:** last 7 days (count, on time, how it was shared, what got done) + still open + coming up in the next 7 days + "worth adjusting".
- **Stats, framed around mental load, not scorekeeping:** "handled" (things nobody had to keep in their head), how it was shared, on track right now, and **rhythm suggestions**. `rhythmOf` (core) takes the median of the last 6 gaps between completions and suggests a tidier interval when it's ≥25% and ≥2 days off the set one, e.g. towels set to every 5 days but done weekly. One tap applies it, so the app stops nagging about chores that are fine. No streaks.

## Mobile app (M3)
- **Stack:** Expo SDK 58, Expo Router (file-based: `index` Today, `chore/[id]`, `chore/new`, `settings`, `connect`), TanStack Query, `expo-secure-store`, `expo-haptics`, `@expo/vector-icons` (Material Community) for icons, Inter via `@expo-google-fonts/inter`.
- **One-tap completion:**
  - Tapping the ring on the right of a row completes the chore. It's optimistic (the row animates out of Overdue/Today), comes with a light haptic, and shows a 5-second **Undo** snackbar.
  - Long-press opens a sheet: *Done on…* (backdate) · *Skip* · *Postpone 1/3/7 days* · *Edit*.
  - Pull to refresh, and refetch when the app comes back to the foreground.
- **Today screen:** sections are Overdue → Today → Upcoming (next 14 days) → Later (collapsed).

### Design system: dark and minimal
| Token | Value | Use |
|---|---|---|
| `bg` | `#0E0F11` | screen |
| `surface` | `#16181B` | rows, sheets |
| `surfaceRaised` | `#1E2024` | pressed state, inputs |
| `border` | `#26292E` | hairlines (`StyleSheet.hairlineWidth`) |
| `text` | `#ECEAE6` | primary (warm off-white) |
| `textMuted` | `#9A9CA1` | secondary |
| `textFaint` | `#5F6268` | tertiary, "Later" |
| `overdue` | `#C98A7E` | muted terracotta, used only on the dot and the "3d late" label |
| `today` | `#CDB27A` | muted sand |
| `upcoming` | `#7E8C9A` | slate |
| `done` | `#8FAE94` | sage, for the completion ring fill |

- **Typography:** Inter. 28/600 screen title, 13/600 tracked uppercase section labels, 17/500 chore titles, 13/400 meta text, tabular numbers for day counts.
- **Spacing:** a 4-pt scale. Rows are 64 high with 20 px horizontal padding and no card chrome; flat rows with hairline separators.
- **Accents are small:** a 6-px state dot and a coloured meta label. No coloured backgrounds or badges.

## Seed data (M2)
| Chore | Category | Interval |
|---|---|---|
| Bedsheets | bedding | every 15 days ✓ |
| Kids' bedsheets | bedding | weekly |
| Pillowcases | bedding | weekly |
| Duvets | bedding | every 15 days ✓ |
| Bath towels | towels | every 5 days ✓ |
| Hand towels | towels | every 3 days |
| Kitchen hand towel | kitchen | every 2 days |
| Sofa covers | furniture | monthly |
| Home appliance cleaning / maintenance | appliance | monthly |
| Hair oil | personal_care | weekly |

✓ = confirmed by you. The others are my defaults and can be edited in the app at any time.

The seed sets everything due today. On day one, use *Done on…* to backdate the chores that are already fresh.

## Milestones (revised)
| # | Milestone | Status |
|---|---|---|
| M0 | done: git connected to GitHub, `legacy-expo-firebase` tag, `.env` untracked | **done** |
| M1 | `packages/core`: dates, timezone, recurrence, due status + tests | **done** |
| M2 | Workspaces restructure; `apps/api` Worker + D1 migration + seed + token auth + routes + tests | **done**: 37 API tests in the Workers runtime |
| M3 | `apps/mobile` rebuilt in the dark design; Connect, Today, Add/Edit, History, Settings | **done**: Expo SDK 58; checked on web against the local API, and the Android bundle builds. Not yet run on a phone. |
| M4 | Deploy the Worker to workers.dev + remote D1; build an Android APK (EAS `preview` profile, internal distribution) and sideload it on both phones. No Play Store and no fees. | **done**: Worker live at `homechore-api.veenamounica.workers.dev`, D1 `homechore` (WEUR) seeded with 2 members and 10 chores; app in use on Android. |
| M5 | Morning digest: cron + Resend + digest_log + preview | **done**: hourly cron deployed; one email per member with idempotency keys; `/api/digest/preview` and `/api/digest/test` |
| M6 | Weekly digest, completion stats, push notifications via Expo | **built**: API, migration and app done; needs Firebase/FCM setup and a new APK |
| M7 | Web app, email OTP sign-in, invites | **done**: invite-only; email codes, pairing and invite codes, devices; web app served from the Worker |
