-- HomeChore schema v1. Dates are 'YYYY-MM-DD' in the household's timezone; timestamps are ISO UTC.

CREATE TABLE households (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  timezone          TEXT NOT NULL DEFAULT 'Europe/Berlin',
  digest_hour       INTEGER NOT NULL DEFAULT 7 CHECK (digest_hour BETWEEN 0 AND 23),
  weekly_digest_dow INTEGER CHECK (weekly_digest_dow BETWEEN 0 AND 6),
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  email        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE household_members (
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  email_digest INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (household_id, user_id)
);

CREATE TABLE api_tokens (
  token_hash   TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label        TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_used_at TEXT
);
CREATE INDEX idx_api_tokens_user ON api_tokens (user_id);

CREATE TABLE chores (
  id                TEXT PRIMARY KEY,
  household_id      TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  title             TEXT NOT NULL,
  category          TEXT,
  notes             TEXT,
  interval_unit     TEXT NOT NULL CHECK (interval_unit IN ('day', 'week', 'month')),
  interval_count    INTEGER NOT NULL CHECK (interval_count BETWEEN 1 AND 365),
  next_due_date     TEXT NOT NULL,
  last_completed_on TEXT,
  is_active         INTEGER NOT NULL DEFAULT 1,
  -- Bumped on every write; guards against two phones completing the same chore at once.
  version           INTEGER NOT NULL DEFAULT 0,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_chores_due ON chores (household_id, is_active, next_due_date);

CREATE TABLE completions (
  id           TEXT PRIMARY KEY,
  chore_id     TEXT NOT NULL REFERENCES chores (id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  completed_on TEXT NOT NULL,
  due_date     TEXT NOT NULL,
  completed_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  note         TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX idx_completions_chore ON completions (chore_id, completed_on DESC);

CREATE TABLE digest_log (
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('daily', 'weekly')),
  local_date   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  resend_id    TEXT,
  error        TEXT,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (household_id, kind, local_date)
);
