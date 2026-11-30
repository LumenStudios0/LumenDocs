-- Latest module/config snapshot sent by the Gladiator plugin, used by the dashboard's Modules tab.
CREATE TABLE IF NOT EXISTS pd_modules (
  server_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
