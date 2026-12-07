-- Index for looking up website tickets by their Discord channel. Split out of 0051 so it can be
-- re-run safely: D1 has no ADD COLUMN IF NOT EXISTS, so 0051's column additions already present in
-- production cannot be replayed.
CREATE INDEX IF NOT EXISTS community_tickets_discord_channel ON community_tickets(discord_channel_id);
