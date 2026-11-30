-- Last time a member pressed "Claim my licenses", used to rate limit the button.
CREATE TABLE IF NOT EXISTS role_license_claims (
  discord_id TEXT PRIMARY KEY,
  last_at INTEGER NOT NULL
);
