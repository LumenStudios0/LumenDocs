-- Commission payments via Stripe. A commission ticket (community_tickets.type = 'commission')
-- gets a price once staff quote one; the customer pays through a Stripe Checkout Session created
-- on demand (not stored ahead of time, so it never expires before the customer gets to it).
ALTER TABLE community_tickets ADD COLUMN commission_price_cents INTEGER;
ALTER TABLE community_tickets ADD COLUMN commission_currency TEXT NOT NULL DEFAULT 'usd';
-- none: no price set yet. awaiting_payment: priced, not paid. paid: Stripe confirmed payment.
ALTER TABLE community_tickets ADD COLUMN commission_payment_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE community_tickets ADD COLUMN commission_priced_by TEXT;
ALTER TABLE community_tickets ADD COLUMN commission_priced_at TEXT;
ALTER TABLE community_tickets ADD COLUMN commission_paid_at TEXT;
-- The Stripe Checkout Session that successfully completed, kept for support/reconciliation -
-- not used to look the ticket up (the webhook does that through metadata.ticketId instead, since a
-- customer can create several sessions - e.g. if the first one timed out - before one is paid).
ALTER TABLE community_tickets ADD COLUMN commission_stripe_session_id TEXT;

-- One row per Stripe event ID we have processed, so a retried webhook delivery (Stripe retries on
-- anything but a 2xx) can never apply the same payment twice.
CREATE TABLE IF NOT EXISTS commission_stripe_events (
  id TEXT PRIMARY KEY,
  ticket_id TEXT,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);
