-- Gladiator dashboard: player profiles, notes/watchlist, roles, health history, AI summaries,
-- link-by-license-key and trusted-user auto-revoke.
ALTER TABLE pd_servers ADD COLUMN link_id TEXT NOT NULL DEFAULT '';
ALTER TABLE pd_servers ADD COLUMN players_synced_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pd_servers ADD COLUMN health_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pd_trusted ADD COLUMN role_id TEXT NOT NULL DEFAULT '';
ALTER TABLE pd_trusted ADD COLUMN expires_at INTEGER;
ALTER TABLE pd_trusted ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS pd_owner_keys (
  owner_id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL UNIQUE,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS pd_players (
  server_id TEXT NOT NULL,
  uuid TEXT NOT NULL,
  name TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  playtime_s INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (server_id, uuid)
);
CREATE INDEX IF NOT EXISTS pd_players_name ON pd_players(server_id, name);

CREATE TABLE IF NOT EXISTS pd_notes (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  player_uuid TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_notes_player ON pd_notes(server_id, player_uuid, created_at);

CREATE TABLE IF NOT EXISTS pd_watchlist (
  server_id TEXT NOT NULL,
  player_uuid TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  added_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, player_uuid)
);

CREATE TABLE IF NOT EXISTS pd_roles (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  perms TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_roles_owner ON pd_roles(owner_id);

CREATE TABLE IF NOT EXISTS pd_health (
  server_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  tps REAL,
  players INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (server_id, ts)
);

CREATE TABLE IF NOT EXISTS pd_summaries (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  period TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_summaries_lookup ON pd_summaries(server_id, kind, created_at);

CREATE TABLE IF NOT EXISTS pd_mclinks (
  member_id TEXT PRIMARY KEY,
  mc_name TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
