CREATE TABLE IF NOT EXISTS store_purchases (
  stripe_checkout_session_id TEXT PRIMARY KEY,
  stripe_customer_id TEXT,
  price_id TEXT NOT NULL,
  product_name TEXT,
  discord_id TEXT,
  amount_total INTEGER,
  license_status TEXT NOT NULL, -- 'granted' | 'grant_failed' | 'unmapped' | 'invalid_discord_id'
  license_detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS store_purchases_discord_id ON store_purchases(discord_id);
-- No separate idempotency table: commission_stripe_events already dedupes every event ID
-- reaching the account's one webhook endpoint, same as lumen_aegis_subscriptions.
