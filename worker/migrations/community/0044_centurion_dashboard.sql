-- Centurion web dashboard: link codes remember which plugin made them, servers keep the latest
-- CenturionCore performance snapshot, and pd_perf keeps one sample a minute for the Performance charts (7 days).
ALTER TABLE pd_link_codes ADD COLUMN plugin_id TEXT NOT NULL DEFAULT 'gladiator';
ALTER TABLE pd_servers ADD COLUMN perf_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE pd_servers ADD COLUMN perf_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE pd_servers ADD COLUMN perf_sample_at INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS pd_perf (
  server_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  mspt REAL,
  tps REAL,
  players INTEGER,
  entities INTEGER,
  chunks INTEGER,
  mem_used INTEGER,
  mem_max INTEGER,
  stage INTEGER,
  PRIMARY KEY (server_id, ts)
);
CREATE INDEX IF NOT EXISTS pd_perf_ts ON pd_perf(ts);
