-- AI assistant: answer cache (token savings) and anonymous feedback.
CREATE TABLE IF NOT EXISTS assistant_cache (
  cache_key TEXT PRIMARY KEY,
  answer TEXT NOT NULL,
  sources TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS assistant_cache_age ON assistant_cache(created_at);
CREATE TABLE IF NOT EXISTS assistant_feedback (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  vote INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
