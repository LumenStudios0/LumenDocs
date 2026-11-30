-- Player reports from the in-game /report command, shown on the web dashboard and in the in-game GUI.
CREATE TABLE IF NOT EXISTS pd_reports (
  id TEXT PRIMARY KEY,
  server_id TEXT NOT NULL,
  reporter_uuid TEXT NOT NULL,
  reporter_name TEXT NOT NULL,
  target_uuid TEXT NOT NULL,
  target_name TEXT NOT NULL,
  reason TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'other',
  world TEXT NOT NULL DEFAULT '',
  x REAL, y REAL, z REAL,
  risk REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  handler_name TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS pd_reports_server ON pd_reports(server_id, status, created_at);
CREATE INDEX IF NOT EXISTS pd_reports_target ON pd_reports(server_id, target_uuid, created_at);
