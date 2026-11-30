-- Latest ban wave queue/schedule/history snapshot sent by the Gladiator plugin, used by the dashboard's Ban wave tab.
CREATE TABLE IF NOT EXISTS pd_banwave (
  server_id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
