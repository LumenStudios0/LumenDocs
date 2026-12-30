-- The three support roles of the Discord server give the matching website role, so everyone in support has the
-- same permissions on the website and in the bot. A mapping staff already chose stays as it is.
INSERT OR IGNORE INTO website_discord_roles(discord_role_id, discord_role_name, website_role_id, updated_by) VALUES
  ('1571571213065650356', 'Jr Support [lvl 1]', 'jr_support', 'system'),
  ('1525587733714829493', 'Support [lvl 2]', 'support_team', 'system'),
  ('1571420588357066823', 'Sr support [lvl 3]', 'sr_support', 'system');
