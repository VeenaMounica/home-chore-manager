-- M7: sign-in codes (email codes, device pairing codes, invites). Only hashes are stored.

CREATE TABLE sign_in_codes (
  id         TEXT PRIMARY KEY,
  kind       TEXT NOT NULL CHECK (kind IN ('email', 'pair', 'invite')),
  code_hash  TEXT NOT NULL,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX idx_sign_in_codes_hash ON sign_in_codes (code_hash);
CREATE INDEX idx_sign_in_codes_user ON sign_in_codes (user_id, kind);
