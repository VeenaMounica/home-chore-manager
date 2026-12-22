# HomeChore Manager

Tracks recurring household chores. Each chore's next due date counts from the day it was actually done, and a morning email digest lists what's due.
See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and milestones.

| Path | What |
|---|---|
| `packages/core` | Pure TypeScript scheduling logic: dates, timezones, recurrence, due status |
| `apps/api` | Cloudflare Worker (Hono + D1): token auth and the chores API |
| `apps/mobile` | Expo app (Android): Today list, one-tap completion, add/edit, history, settings |
| `legacy/expo-firebase-app` | The old Firebase app, kept for reference only. Safe to delete |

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

Run the app (with the API running):

```powershell
cd apps/mobile
npm run start                 # scan the QR code with Expo Go, or press "a" for an Android emulator
npm run web                   # quick look in a browser (development only)
```

To sign in: email code, a code from Settings on a signed-in device ("Sign in another device"), or an invite. Under Advanced you can still paste a token. A phone on the same Wi-Fi can't reach `localhost`, so start the API with `npx wrangler dev --ip 0.0.0.0` and use your PC's LAN address, for example `http://192.168.1.20:8787`. Setting `EXPO_PUBLIC_API_URL` in `apps/mobile/.env.local` pre-fills the URL.

## Deploy

Production: `https://homechore-api.veenamounica.workers.dev`. The same Worker serves the API under `/api` and the web app everywhere else (D1 database `homechore`, region WEUR). `npm run deploy` builds the web app (`apps/mobile/dist`) first.
Wrangler authenticates with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `apps/api/.env`, which is git-ignored.

```powershell
cd apps/api
npm run db:migrate:remote     # after adding a migration
npm run deploy
npx wrangler secret put RESEND_API_KEY   # once; the morning digest needs it
```

The digest goes out at the household's `digestHour` (default 07:00 local; an hourly cron checks). Until a domain is verified in Resend, it only reaches the Resend account's own email address.

Push notifications on Android go through Firebase Cloud Messaging. One-time setup:
1. In the [Firebase console](https://console.firebase.google.com), create a project and add an Android app with package `com.homechore.app`. Download `google-services.json` into `apps/mobile/` (it's git-ignored).
2. Hand it to EAS as a secret file: `npx eas-cli@latest env:create --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json --visibility secret` (from `apps/mobile`).
3. Firebase → Project settings → Service accounts → Generate new private key. Then upload it with `npx eas-cli@latest credentials -p android` → preview → Google Service Account → FCM V1. Don't commit this key.

Android APK (built on Expo's servers, then installed directly on the phone):

```powershell
cd apps/mobile
npx eas-cli@latest build -p android --profile preview
```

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
| POST | `/api/digest/preview` | today's digest email (`email: null` if nothing is due), not sent |
| POST | `/api/digest/test` | sends today's digest to the caller now; 409 if nothing is due (`?kind=weekly` works for both) |
| PATCH | `/api/me` | `{emailDigest?, displayName?}` for the caller |
| POST / DELETE | `/api/push-tokens` | `{token, platform}` / `{token}`: this phone's Expo push token |
| POST | `/api/push/test` | pushes to the caller's phones now |
| POST | `/api/auth/email/start` | `{email}`, no token. Emails a 6-digit code if the address is in a household (always answers `{ok:true}`) |
| POST | `/api/auth/email/verify` | `{email, code, deviceLabel?}`, no token → `{token}` |
| POST | `/api/auth/redeem` | `{code, deviceLabel?}`, no token. Pairing or invite code → `{token}` |
| POST | `/api/auth/pair` | a 10-minute code that signs another device in as you |
| POST | `/api/invites` | owner only: `{userId}` or `{email, displayName}` → 7-day code + link |
| GET / DELETE | `/api/auth/devices`, `/api/auth/devices/:id` | your signed-in devices; sign one out |
| POST | `/api/auth/sign-out` | forgets this device's token |
| GET | `/api/stats` | `?days=7\|30\|90`: handled, byMember, onTime, active, overdue, suggestions |

Errors look like `{ "error": { "code", "message", "details?" } }`. Status codes: 400 invalid input, 401 bad token, 404 not found, and 409 when someone else changed the chore at the same moment (refresh and retry).
