-- Aggregate, anonymized check-trigger counts synced from the plugin: one row per check per
-- reporting period per server. No player name, player UUID or IP address column exists here - by
-- design, not omission. Backs the staff-only "Plugin Logs" category (Gladiator Logs today).
CREATE TABLE IF NOT EXISTS pd_check_logs (
  id TEXT PRIMARY KEY,
  plugin_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  check_name TEXT NOT NULL,
  count INTEGER NOT NULL,
  period_start INTEGER NOT NULL,
  period_end INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pd_check_logs_plugin_check ON pd_check_logs(plugin_id, check_name);
CREATE INDEX IF NOT EXISTS idx_pd_check_logs_server_period ON pd_check_logs(server_id, period_start);
