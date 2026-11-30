-- Gladiator dashboard: trusted users with per-user permissions, remote action queue (audited),
-- surface chunk map, alert positions and the watched player's inventory snapshot.
ALTER TABLE pd_servers ADD COLUMN inv_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE pd_alerts ADD COLUMN world TEXT NOT NULL DEFAULT '';
ALTER TABLE pd_alerts ADD COLUMN x REAL;
ALTER TABLE pd_alerts ADD COLUMN y REAL;
ALTER TABLE pd_alerts ADD COLUMN z REAL;

CREATE TABLE IF NOT EXISTS pd_trusted (
  owner_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  member_name TEXT NOT NULL,
  perms TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, member_id)
);
CREATE INDEX IF NOT EXISTS pd_trusted_member ON pd_trusted(member_id);

CREATE TABLE IF NOT EXISTS pd_commands (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  result TEXT NOT NULL DEFAULT '',
  actor_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  done_at INTEGER
);
CREATE INDEX IF NOT EXISTS pd_commands_server ON pd_commands(server_id, status, created_at);

CREATE TABLE IF NOT EXISTS pd_chunks (
  server_id TEXT NOT NULL,
  world TEXT NOT NULL,
  cx INTEGER NOT NULL,
  cz INTEGER NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (server_id, world, cx, cz)
);
