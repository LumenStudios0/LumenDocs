-- Lumen Aegis: the recurring subscription sold at store.lumenstudio.fyi. Kept separate from the
-- Lumen Points/licensing tables since a subscriber isn't necessarily signed in with Discord when
-- they check out on the store (Stripe Checkout only asks for an email) - this table is keyed by
-- Stripe's own IDs, and a signed-in account can be linked to it later without reworking this.
CREATE TABLE IF NOT EXISTS lumen_aegis_subscriptions (
  stripe_customer_id TEXT PRIMARY KEY,
  stripe_subscription_id TEXT,
  email TEXT,
  -- Mirrors Stripe's own subscription status strings (active, trialing, past_due, canceled, ...)
  -- rather than a custom boolean, so a dashboard built on this later can show *why* access lapsed.
  status TEXT NOT NULL,
  current_period_end TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lumen_aegis_subscriptions_subscription_id ON lumen_aegis_subscriptions(stripe_subscription_id);
-- No separate idempotency table here: commission_stripe_events already records every event ID that
-- reaches the account's one webhook endpoint (commission and Aegis events alike), and
-- handleStripeWebhook only calls into Aegis handling once that insert has succeeded.
