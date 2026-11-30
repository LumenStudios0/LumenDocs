-- One row per (member, product) the Discord role sync has ever claimed. The primary key is what prevents
-- duplicates: a license is granted at most once per member and product, even if it is revoked or deleted later.
CREATE TABLE IF NOT EXISTS role_license_grants (
  discord_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'granted', 'existing')),
  license_id TEXT,
  created_at TEXT NOT NULL,
  granted_at TEXT,
  PRIMARY KEY (discord_id, product_id)
);
