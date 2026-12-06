-- Lets staff map Discord server roles directly to website staff roles (e.g. the
-- Discord "Support" role -> the website's support_team permission set), instead
-- of assigning each member's website role by hand one at a time. Edited from
-- Settings on the website (same settings.roles permission as editing role
-- permissions); applied automatically to a member's access on login/session
-- refresh (see access-control.js's syncMemberRoleFromDiscord).
CREATE TABLE IF NOT EXISTS website_discord_roles (
  discord_role_id TEXT PRIMARY KEY,
  discord_role_name TEXT NOT NULL,
  website_role_id TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Tracks whether a member's role_id was set by the Discord-role sync ('auto') or
-- by a staff member picking it by hand on the Users & roles page ('manual').
-- NULL (the historical default) behaves like 'manual' for anyone who already had
-- a role_id before this existed, so existing manual assignments are never
-- silently overwritten by a sync; it behaves like 'auto' (eligible to be filled
-- in) for anyone with no role_id yet.
ALTER TABLE website_members ADD COLUMN role_source TEXT;
