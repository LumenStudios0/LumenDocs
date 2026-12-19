-- Gladiator 1.7: longer replays with nearby players, AI auto-review, one-click false flags, security reports.
ALTER TABLE pd_incidents ADD COLUMN tracks_json TEXT;
ALTER TABLE pd_incidents ADD COLUMN ai_pushed INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS pd_false_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  server_id TEXT NOT NULL,
  player_uuid TEXT NOT NULL,
  check_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_false_flags_server ON pd_false_flags(server_id, created_at);
CREATE INDEX IF NOT EXISTS pd_false_flags_check ON pd_false_flags(check_id, created_at);

CREATE TABLE IF NOT EXISTS pd_security (
  server_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, kind)
);
