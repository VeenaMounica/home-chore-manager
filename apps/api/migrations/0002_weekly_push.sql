-- M6: weekly recap on by default (Sunday), push tokens, and a 'push' kind in digest_log.

UPDATE households SET weekly_digest_dow = 0 WHERE weekly_digest_dow IS NULL;

CREATE TABLE push_tokens (
  token        TEXT PRIMARY KEY,               -- ExponentPushToken[...]
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  platform     TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_sent_at TEXT
);
CREATE INDEX idx_push_tokens_user ON push_tokens (user_id);

-- SQLite can't alter a CHECK constraint, so rebuild digest_log with the new kind.
CREATE TABLE digest_log_new (
  household_id TEXT NOT NULL REFERENCES households (id) ON DELETE CASCADE,
  kind         TEXT NOT NULL CHECK (kind IN ('daily', 'weekly', 'push')),
  local_date   TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'skipped', 'failed')),
  resend_id    TEXT,
  error        TEXT,
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (household_id, kind, local_date)
);
INSERT INTO digest_log_new SELECT household_id, kind, local_date, status, resend_id, error, updated_at FROM digest_log;
DROP TABLE digest_log;
ALTER TABLE digest_log_new RENAME TO digest_log;
