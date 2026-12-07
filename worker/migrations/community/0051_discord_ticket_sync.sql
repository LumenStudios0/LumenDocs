-- Links a website ticket to the Discord channel LumenCentral opened for it (when the ticket
-- originated in Discord via /ticket, or was later claimed there), and holds the final transcript
-- once that channel closes. NULL on either column means the ticket has no Discord side at all,
-- or (for transcript) hasn't closed yet.
ALTER TABLE community_tickets ADD COLUMN discord_channel_id TEXT;
ALTER TABLE community_tickets ADD COLUMN transcript TEXT;
CREATE INDEX IF NOT EXISTS community_tickets_discord_channel ON community_tickets(discord_channel_id);
