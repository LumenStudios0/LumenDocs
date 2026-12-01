-- /gladiator link dashboard: short-lived codes a server creates, a signed-in owner confirms on the website,
-- and the server collects its dashboard token from. Rows are deleted once collected or 30 minutes after expiry.
CREATE TABLE IF NOT EXISTS pd_link_codes (
  code TEXT PRIMARY KEY,
  poll_hash TEXT NOT NULL,
  server_fingerprint TEXT NOT NULL,
  server_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  claimed_by TEXT,
  owner_name TEXT,
  server_id TEXT,
  token TEXT
);
CREATE INDEX IF NOT EXISTS pd_link_codes_expires ON pd_link_codes(expires_at);
