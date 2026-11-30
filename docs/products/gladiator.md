# Gladiator

<span class="compat-badge">Minecraft 1.21.6–1.21.11 · Java 21+ · Bukkit, Spigot, Paper, Purpur</span>

Gladiator brings server-side security checks and staff tools together. Many checks use normal Bukkit events; packet masking and a few other features need a compatible PacketEvents install.

<a class="buy-now" href="https://builtbybit.com/resources/gladiator.132519/" target="_blank" rel="noreferrer">Buy Gladiator on BuiltByBit ↗</a>

## Features

- Modular movement, combat, interaction, anti-ESP, anti-xray, anti-structure, and rate-limit checks.
- Configurable alerting, violation scoring, check thresholds, and enforcement modes.
- A dashboard for module status, player profiles, security logs, and diagnostics.
- Optional integrations for PacketEvents, Geyser/Floodgate, and Discord webhooks.
- Read-only diagnostics and explicitly labelled test alerts.

**A detection is a signal, not proof.** Some checks are heuristics and can flag normal play. Packet masking also depends on the exact server and protocol version, so test it before relying on it.

## Installation

1. Use Minecraft 1.21.6–1.21.11 on Spigot, Bukkit, Paper, or Purpur, with Java 21+.
2. Install Gladiator in `plugins/` and start the server.
3. Install a PacketEvents release that explicitly supports the exact server software and protocol if using packet masking. It is not bundled.
4. Configure `config.yml`, `anticheat.yml`, and `ores.yml`; run `/gladiator test` to inspect module and integration status.
5. Test your exact server build and tune alert thresholds before enabling punishments.

Paper and Purpur have their own native Anti-Xray settings. Configure those per world and restart the server; they’re separate from Gladiator.

## Commands and permissions

| Command | Purpose | Permission |
| --- | --- | --- |
| `/gladiator` / `/gladiator dashboard` | Open the staff dashboard | Dashboard access is permission-gated |
| `/gladiator reload` | Reload settings | `gladiator.admin` |
| `/gladiator test` | Read-only module/integration diagnostics | `gladiator.test` (granted by `gladiator.admin`) |
| `/gladiator test alerts [module\|all]` | Send labelled test alerts | `gladiator.test` |
| `/gladiator test discord` | Send a test webhook message | `gladiator.test` |
| `/gladiator test punishment &lt;module&gt; &lt;player&gt; [confirm]` | Apply that module's configured action to a test player | `gladiator.test` |
| `/gladiator alerts` | Manage personal alert preferences | `gladiator.alerts` |

The punishment test can apply a real kick, ban, or temporary ban; permanent/destructive actions require the literal `confirm`. Use a safe test account. Discord testing sends a real message.

## Configuration

- `config.yml`: general, notifications, modules, enforcement, ore alerts, and optional Discord integration.
- `anticheat.yml`: behavioral checks, thresholds, violation points, punishment settings, and client-brand behavior.
- `ores.yml`: weighted mining-alert thresholds and ore definitions.

By default, `enforcement.mode: scored` alerts on signals and requires detections from distinct groups before a kick. `per-check` applies each check’s configured response on its own. Start with alerts and tune on a test server—client brands can be spoofed, shared networks can confuse address-based checks, and event heuristics can’t identify every cheat. Keep Discord webhook URLs private and use HTTPS.

## Troubleshooting

- **Masking isn’t available:** check that PacketEvents supports your exact server version, then run `/gladiator test` and review the startup log.
- **A packet counter is still at zero:** it only counts relevant traffic since startup; nothing may have triggered it yet.
- **Bedrock players aren’t recognized:** check Geyser/Floodgate and, if you use a proxy, its forwarding settings and shared key.
- **A player was flagged unexpectedly:** begin with staff alerts and tune the threshold. A flag by itself isn’t proof of cheating.
- **Discord alerts aren’t arriving:** run `/gladiator test discord` and check that the webhook is enabled. Keep its URL private.
- **Paper Anti-Xray changes haven’t appeared:** Gladiator doesn’t control that setting; Paper/Purpur require a restart for their native configuration.


## Web dashboard (lumenstudio.fyi)

The online dashboard shows your server's live map, 3D follow cam, incident replays, player profiles, case notes, watchlist, heatmap, trends, server health, reports and AI summaries. It is opt-in and outbound-only: Gladiator makes HTTPS requests to lumenstudio.fyi and opens no ports.

1. Own a Gladiator license and sign in on lumenstudio.fyi with the same Discord account.
2. Open **Account → Plugin dashboards → Gladiator** once. This links your license key to your dashboard.
3. In `plugins/Gladiator/config.yml` set `dashboard.enabled: true` and restart. With `dashboard.link-by-license: true` (the default) the plugin links itself using your `license-key`; you do not paste a token. You can still paste a token in `dashboard.token`.
4. Remote actions are off until you enable them under `dashboard.remote-actions`: `enabled`, `kick-and-message`, `inventory`, `console-commands`, `punishments` (ban/mute), `spectate` and `modules` (edit modules and settings from the website). Dangerous console commands stay blocked through `blocked-commands`.

### Trusted users and roles

Owners can add trusted users by Discord username (they need a Lumen account) and give them a role or individual permissions. Presets: Viewer, Moderator, Senior moderator and Admin; owners can also create custom roles. Access can expire, and it is removed automatically after 30 days of inactivity or if the owner's license lapses.

### Player reports

Players file reports with `/report <player> <reason>` (permission `gladiator.report`, on by default). Reports are rate limited (`reports.cooldown-seconds`, `reports.max-per-hour`). Staff with `gladiator.reports.receive` get a chat alert, `/gladiator reports` or the Player Reports button in the dashboard opens the in-game list (`gladiator.reports.view`), where `gladiator.reports.manage` lets them investigate, resolve or dismiss, and `gladiator.reports.teleport` lets them teleport to the player. The same reports appear in the web dashboard's Reports tab and stay in sync.


### Module controls on the website

The **Modules** tab (advanced section) lists every Gladiator module. Staff with the `modules.edit` permission can turn modules on or off, change the response (alert, warn, kick, temp-ban, ban), points and staff alerts, and edit each module's numeric settings. Everything is range-checked by the plugin and written to its config files, so a bad value is rejected instead of breaking the server. The tab needs `dashboard.remote-actions.enabled: true` and `dashboard.remote-actions.modules: true` in `config.yml`. Staff with only `modules.view` (the Senior moderator preset) can look but not change anything.

The same tab edits the **xray ore list**: which ores raise mining alerts, their weights, the time window, threshold and cooldown, plus which ores are used as decoys in the Overworld and Nether.

## Behaviour check suite

Gladiator ships over 140 small detectors grouped into families: Aimbot, AutoClicker, Scaffold, Hitbox, FastBreak, Inventory, KillAura, AutoTotem, Elytra and BadPackets. A single detector never punishes anyone. An alert needs several detectors to agree across repeated checks (`confirmations` and `min-weight` in `anticheat.yml`), and checks are skipped for Bedrock players, creative and spectator mode, exempt players, low server TPS and high ping. Any individual detector can be switched off from the **Modules** tab under *Detectors*. These are statistical checks, not a guarantee: tune the responses on your own server and start with alerts only.

## Blocked mods

`blocked-mods` in `anticheat.yml` blocks over 200 client mods that give an unfair advantage (hacked clients, xray, auto-clickers, freecam, and similar), sorted into categories. The default response is **kick**, and you can change it globally or per category. Gladiator can only see the client brand and the plugin channels a client registers, so a client that hides both will not be caught.

## Ban wave

Instead of banning cheaters the moment they are caught, set a response to `banwave` to queue them. The queue is banned together, so cheat developers cannot tell which action got them caught. Manage it in game with `/gladiator banwave list|add|remove|run [seconds] [force]|cancel|clear|schedule <hours|off>|history`, or from the **Ban wave** tab on the website (permissions `banwave.view` and `banwave.manage`; the website needs `dashboard.remote-actions.enabled: true` and `dashboard.remote-actions.punishments: true`). You can also queue a player from the Players tab, run a wave with a countdown, and schedule automatic waves.

## Gladiator dashboard theme

The dashboard has its own look: a Gladiator logo header, lightning background, magenta and violet colours, and a custom server menu.

## Anti-Xray, decoys and line of sight

Anti-Xray works in layers. Ores that are buried in rock (no air next to them) are never sent to the player, so an xray client has nothing to show. Ores that are exposed to a cave are revealed only when the player has a clear line of sight to them, within `modules.antixray.reveal-distance` blocks.

**Decoy ores and chests** are fake blocks sent only to each player's screen, buried in solid rock below `decoys.max-y`. The real world never changes and legitimate players cannot see them. A cheater with xray sees them and tunnels toward them. Gladiator counts three kinds of evidence: staring at a hidden decoy through rock, starting to mine one, and breaking one. It also flags players whose recent mining is mostly valuable ore (`ore-ratio`). Evidence has to reach `evidence-threshold` before a flag is raised, so one lucky break never flags an honest miner. Tune the number of decoys with `decoys.ores-per-player` and `decoys.chests-per-player`, or switch them off with `decoys.enabled: false`.

## Freecam

A server cannot read a client's camera, so Gladiator uses two server-visible tells: interacting with blocks far outside the player's reach, and repeatedly clicking blocks that are nowhere near where the player's own view is pointing (`view-check`). When freecam is flagged, the player's screen is blacked out with blindness and darkness for `blackout.seconds`, which makes the detached camera useless. Both can be tuned or disabled in `anticheat.yml` under `checks.freecam`.

## Fewer false alerts, quieter console

- Sweeping and thorns damage no longer count towards kill aura or reach. Reach allows for ping and target movement, and kill aura and aim need repeated hits instead of a single one.
- Repeated identical flags are collapsed in the console (`notifications.console-throttle-seconds`) and in staff chat (`notifications.alert-throttle-seconds`, shown as x3). Kicks and bans are never delayed by this.
- **Adaptive tuning** (`adaptive:` in `config.yml`) learns from your server. Movement and combat checks pause while TPS is low or a player's ping is very high, a check that suddenly flags many players at once is paused for a while and staff are told, a check that staff keep marking as a false positive needs repeat evidence, and repeat offenders gain weight.
- Anti-ESP uses several body points, an always-visible radius and a short grace period, so players no longer pop in around corners.
