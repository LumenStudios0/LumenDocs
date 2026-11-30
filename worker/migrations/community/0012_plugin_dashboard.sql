-- Plugin web dashboards (Gladiator first). Live state is one JSON snapshot per server so a
-- connected server costs ~1 write per sync, and only while someone is actually watching.
CREATE TABLE IF NOT EXISTS pd_servers (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  plugin_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_hint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  plugin_version TEXT NOT NULL DEFAULT '',
  mc_version TEXT NOT NULL DEFAULT '',
  tps REAL,
  player_count INTEGER NOT NULL DEFAULT 0,
  live_json TEXT NOT NULL DEFAULT '[]',
  live_at INTEGER NOT NULL DEFAULT 0,
  terrain_json TEXT NOT NULL DEFAULT '{}',
  view_at INTEGER NOT NULL DEFAULT 0,
  watch_uuid TEXT NOT NULL DEFAULT '',
  watch_until INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pd_servers_owner ON pd_servers(owner_id, plugin_id);

CREATE TABLE IF NOT EXISTS pd_alerts (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  player_uuid TEXT NOT NULL,
  player_name TEXT NOT NULL,
  check_id TEXT NOT NULL,
  points REAL NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_alerts_server_time ON pd_alerts(server_id, created_at DESC);
CREATE INDEX IF NOT EXISTS pd_alerts_player ON pd_alerts(server_id, player_uuid, created_at DESC);

CREATE TABLE IF NOT EXISTS pd_incidents (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  player_uuid TEXT NOT NULL,
  player_name TEXT NOT NULL,
  check_id TEXT NOT NULL,
  points REAL NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  world TEXT NOT NULL DEFAULT '',
  frames_json TEXT NOT NULL,
  events_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  ai_text TEXT,
  ai_at INTEGER
);
CREATE INDEX IF NOT EXISTS pd_incidents_server_time ON pd_incidents(server_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pd_ai_usage (
  owner_id TEXT NOT NULL,
  day TEXT NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner_id, day)
);
