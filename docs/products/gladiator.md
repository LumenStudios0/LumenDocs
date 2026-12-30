# Gladiator

<span class="compat-badge">Minecraft 1.21.6–1.21.11 and 26.1–26.3 · Java 21+ · Bukkit, Spigot, Paper, Purpur, Folia · Latest: 1.4.1</span>

Gladiator brings server-side security checks and staff tools together. Many checks use normal Bukkit events; packet masking and a few other features need a compatible PacketEvents install.

<a class="buy-now" href="https://builtbybit.com/resources/gladiator.132519/" target="_blank" rel="noreferrer">Buy Gladiator on BuiltByBit ↗</a>

## Features

- Modular movement, combat, interaction, anti-ESP, anti-xray, anti-structure, and rate-limit checks.
- A behaviour check suite of 140+ small detectors (Aimbot, AutoClicker, Scaffold, Hitbox, FastBreak, Inventory, KillAura, AutoTotem, Elytra and BadPackets) that only alert when several detectors agree.
- Blocked mods: over 100 cheat clients and unfair-advantage mods are kicked (or warned, banned, or queued) by client brand and plugin channels.
- Hooks into other anti-cheats (Vulcan, Grim, Matrix, Spartan, AAC and more) so their flags count toward the same incident as Gladiator's own checks.
- Runs on Folia as well as Paper/Spigot/Purpur, and supports Minecraft 26.1, 26.2 and 26.3.
- Ban waves: queue cheaters and ban them together, from a command, the in-game dashboard or the website.
- Configurable alerting, violation scoring, check thresholds, and enforcement modes.
- A dashboard for module status, player profiles, security logs, and diagnostics, in game and on the website.
- Optional integrations for PacketEvents, Geyser/Floodgate, and Discord webhooks.
- Read-only diagnostics and explicitly labelled test alerts.

**A detection is a signal, not proof.** Some checks are heuristics and can flag normal play. Packet masking also depends on the exact server and protocol version, so test it before relying on it.

## Installation

1. Use Minecraft 1.21.6–1.21.11 or 26.1–26.3 on Spigot, Bukkit, Paper, Purpur or Folia, with Java 21+ (Minecraft 26.x itself needs Java 25).
2. Install Gladiator in `plugins/` and start the server. When updating, delete the old Gladiator jar first so only one copy is in the folder.
3. For packet masking and the packet limiter, install PacketEvents (it is not bundled). On **Minecraft 26.3 you need PacketEvents 2.14.0 or newer**: 26.3 changed packet IDs and older PacketEvents builds refuse to start on it. Gladiator logs a warning at startup if yours is too old.
4. Configure `config.yml`, `anticheat.yml`, and `ores.yml`; run `/gladiator test` to inspect module and integration status.
5. Test your exact server build and tune alert thresholds before enabling punishments.

Paper and Purpur have their own native Anti-Xray settings. Configure those per world and restart the server; they’re separate from Gladiator.

## Commands and permissions

| Command | Purpose | Permission |
| --- | --- | --- |
| `/gladiator` / `/gladiator dashboard` | Open the staff dashboard | Dashboard access is permission-gated |
| `/gladiator link dashboard` | Link this server to your web dashboard with a clickable link ([how](#link-a-server)) | `gladiator.dashboard.link` (op by default, in `gladiator.admin`) |
| `/gladiator reload` | Reload settings | `gladiator.admin` |
| `/gladiator test` | Read-only module/integration diagnostics | `gladiator.test` (granted by `gladiator.admin`) |
| `/gladiator test alerts [module\|all]` | Send labelled test alerts | `gladiator.test` |
| `/gladiator test discord` | Send a test webhook message | `gladiator.test` |
| `/gladiator test punishment &lt;module&gt; &lt;player&gt; [confirm]` | Apply that module's configured action to a test player | `gladiator.test` |
| `/gladiator alerts` | Manage personal alert preferences | `gladiator.alerts` |
| `/gladiator falseflag <player> [check]` | Mark the newest flag as false: points are removed and the global logs use it to tune the check. Staff alerts have a clickable **[False flag]** button | `gladiator.logs.review` |
| `/gladiator ai <player>` | Ask the Gladiator AI about the player's latest replay (needs the web dashboard linked) | `gladiator.check` |
| `/gladiator cleanviruses` | Scan every plugin for hidden loaders and backdoors and clean infected ones, with a menu of results | `gladiator.scanplugins` |
| `/gladiator exploits` | Show which dupe and exploit patches are active and any Paper setting that re-enables a dupe | `gladiator.status` |
| `/gladiator update` | Download the newest Gladiator for your licence; it installs on the next restart | `gladiator.update` |
| `/gladiator banwave list` | Show the ban wave queue | `gladiator.banwave` |
| `/gladiator banwave add <player> [reason]` / `remove <player>` | Queue or unqueue a player | `gladiator.banwave` |
| `/gladiator banwave run [seconds] [force]` | Ban everyone in the queue now or after a countdown | `gladiator.banwave` |
| `/gladiator banwave cancel` / `clear` | Cancel a countdown, or empty the queue | `gladiator.banwave` |
| `/gladiator banwave schedule <hours\|off>` / `history` | Run waves automatically, or list past waves | `gladiator.banwave` |
| `/gladiator safe-mode` | Keep alerts on while suppressing punishments | `gladiator.safe-mode` |

The punishment test can apply a real kick, ban, or temporary ban; permanent/destructive actions require the literal `confirm`. Use a safe test account. Discord testing sends a real message.

## Configuration

- `config.yml`: general, notifications, modules, enforcement, ore alerts, and optional Discord integration.
- `anticheat.yml`: behavioral checks, thresholds, violation points, punishment settings, and client-brand behavior.
- `ores.yml`: weighted mining-alert thresholds and ore definitions.

By default, `enforcement.mode: scored` alerts on signals and requires detections from distinct groups before a kick. `per-check` applies each check’s configured response on its own. Start with alerts and tune on a test server—client brands can be spoofed, shared networks can confuse address-based checks, and event heuristics can’t identify every cheat. Keep Discord webhook URLs private and use HTTPS.

## Behaviour check suite

The Aimbot, AutoClicker, Scaffold, Hitbox, FastBreak, Inventory, KillAura, AutoTotem, Elytra and BadPackets families are each made of many small detectors. One detector never punishes anyone. A family raises an alert only when several detectors agree across repeated checks (`confirmations` and `min-weight` in `anticheat.yml`).

To keep false flags down, the engine skips players on Bedrock, in creative or spectator mode, players with an exempt permission, and any moment the server TPS is below `engine.skip-tps-below` (17 by default) or the player's ping is above `engine.skip-ping-over` (350 ms).

Switch a whole family off under `checks.<family>.enabled`, or turn off one detector at a time from the **Modules** tab on the website (Detectors card). These checks are statistical and have not been validated against every cheat client, so run them as **alert only** first, watch the alerts, and tune before enabling kicks or bans.

## Blocked mods

`blocked-mods` in `anticheat.yml` blocks over 100 mods that give an unfair advantage, in categories: hacked clients, Meteor addons and exploits, xray and ESP, combat cheats, movement cheats, automation bots, freecam and camera, and auto-build printers. Information mods such as minimap and radar mods sit in their own category (`maps-and-radar`) so you can choose whether to allow them.

- **Response:** `blocked-mods.punishment-type` is `kick` by default. Set it to `alert`, `warn`, `kick`, `temp-ban`, `ban` or `banwave`. A category or a single mod can override it.
- **Exemptions:** give trusted players `gladiator.bypass.blockedmods` (all rules) or `gladiator.bypass.blockedmods.<key>` for one mod.
- **Limit:** Gladiator only sees the client brand and the plugin channels a client registers. A client that hides both cannot be found this way, so treat this as one layer, not a guarantee.

## Ban waves

A ban wave holds cheaters in a queue and bans them all at once, so cheat developers cannot tell which action got them caught. Set any response (`enforcement.threshold-punishment`, a check's punishment, or `blocked-mods.punishment-type`) to `banwave` and the player is queued instead of banned. Staff can also queue players by hand.

- Run a wave with `/gladiator banwave run`, add a countdown in seconds, or schedule automatic waves every N hours with `/gladiator banwave schedule`.
- A wave refuses to run with fewer than `banwave.min-queue-size` players unless staff add `force`.
- `banwave:` in `config.yml` sets the ban reason, ban length in days (0 is permanent), kick message and whether the result is broadcast.
- Open **Ban wave** in the in-game dashboard (staff GUI) or the website to see the queue, run, cancel, clear and schedule waves, and read past waves. Players can also be queued from the Players tab while you watch them.

## Module rework (v-next)

The older single-purpose modules were rebuilt to catch real cheats and stop punishing normal play.

- **Anti-Dupe:** now catches rollback dupes. If a player quits within `quit-window-seconds` of dropping an item, closing a container, dying or using a portal, their item counts are remembered. If they rejoin within `rejoin-window-seconds` holding more of something than when they left, the extras are removed and the incident is recorded. Oversized stacks in a click are reduced to the maximum. The old click-rate alert is advisory only. Items inside shulker boxes and bundles are not counted individually.
- **Anti-Exploit:** removes items a survival player cannot hold (bedrock, command blocks, structure blocks and similar), rejects oversized books and signs, and blocks command floods. Creative players and `gladiator.exempt` are skipped. Enchantment-level checks are off by default.
- **Packet limiter:** with PacketEvents installed it counts real packets per type, drops movement packets with impossible coordinates (a known crash payload) and flags a movement packet rate far above 20 per second over several seconds (timer cheats). Without PacketEvents it falls back to counting server events.
- **Anti-Fly:** uses a server-side gravity model instead of the client's ground flag. It detects fly, step, high jump, water walking and NoFall ground spoofing, and ignores knockback, teleports, elytra, slime, beds, water, ladders, pistons and low TPS. **Anti-Boat-Fly** now watches boat movement directly.
- **Anti-Speed:** accounts for ice, soul speed, dolphin's grace, knockback and recent teleports.
- **Anti-KillAura, Anti-Aim, Anti-AutoTotem:** look at behaviour. KillAura needs evidence such as hitting several targets in under half a second, hitting through walls or hitting a target the player is not facing. Aim snaps only count during combat when the camera moves from a standstill. AutoTotem measures how fast a totem is put back in hand after it pops.
- **Anti-Ban-Evasion:** remembers hashed addresses across restarts and links a new account to a banned one when they share an address (see `memory-days` and `shared-address-threshold`). It checks the server's ban list, so bans from any plugin that uses it count. Shared addresses are not proof of identity, so keep the response on `alert` or `kick` unless you trust it.
- **Anti-ESP:** hides players by default (`include-mobs: false`), caps entities tested per viewer and refreshes viewers in rotating slices to save CPU.
- **DDoS limiter:** skips proxy and LAN addresses, never turns away players who have joined before, and lengthens the restriction for repeat offenders up to an hour.

These checks have not been tested against real cheat clients. Start with `alert` punishments, review the alerts for a few days, then tighten.

## Troubleshooting

- **Masking isn’t available:** check that PacketEvents supports your exact server version, then run `/gladiator test` and review the startup log.
- **“PacketEvents … is too old for Minecraft 26.3”:** update PacketEvents to 2.14.0 or newer. Until you do, packet-based protections don't run (everything else does).
- **A packet counter is still at zero:** it only counts relevant traffic since startup; nothing may have triggered it yet.
- **Bedrock players aren’t recognized:** check Geyser/Floodgate and, if you use a proxy, its forwarding settings and shared key.
- **A behaviour check keeps alerting on someone legitimate:** raise that family's `min-weight` or `confirmations`, switch off the single detector in the Modules tab, or exempt the player. Make sure the server is not lagging, since the engine already pauses under low TPS.
- **Blocked mods did not catch a cheater:** their client probably hides its brand and plugin channels. Combine this with the behaviour checks and anti-xray.
- **The ban wave will not run:** check the queue size against `banwave.min-queue-size`, or use `force`. From the website, remote punishments must be enabled (see below).
- **A player was flagged unexpectedly:** begin with staff alerts and tune the threshold. A flag by itself isn’t proof of cheating.
- **Discord alerts aren’t arriving:** run `/gladiator test discord` and check that the webhook is enabled. Keep its URL private.
- **Paper Anti-Xray changes haven’t appeared:** Gladiator doesn’t control that setting; Paper/Purpur require a restart for their native configuration.


## Web dashboard (lumenstudio.fyi)

The online dashboard shows your server's live map, 3D follow cam, incident replays, player profiles, case notes, watchlist, heatmap, trends, server health, reports and AI summaries. It is opt-in and outbound-only: Gladiator makes HTTPS requests to lumenstudio.fyi and opens no ports.

You need a Gladiator license on the Discord account you sign in with on lumenstudio.fyi. Connect a server with [`/gladiator link dashboard`](#link-a-server) (easiest), or with one of the [other methods](#other-ways-to-connect).

Remote actions are off until you enable them under `dashboard.remote-actions`: `enabled`, `kick-and-message`, `inventory`, `console-commands`, `punishments` (ban/mute), `spectate` and `modules` (edit modules and settings from the website). Dangerous console commands stay blocked through `blocked-commands`.

### Link a server

Requires Gladiator 1.4.1 or newer.

1. On the server, run `/gladiator link dashboard` in game or in the console. You need `gladiator.dashboard.link`, which operators have by default.
2. Click **[Open dashboard link]** in chat. From the console, open the link it prints.
3. Sign in with the Discord account that owns the license, check the code matches the one in your console, and press **Link this server**.
4. Within a few seconds the server says *Linked to … Gladiator dashboard* and appears in your dashboard's server menu. Nothing to restart or paste: Gladiator turns `dashboard.enabled` on and saves its token in `plugins/Gladiator/dashboard-link.token`.

The link works once and expires after 10 minutes; run the command again for a new one. Linking the same server again reuses its existing dashboard entry. Each license can connect up to 10 servers. The same steps are on the **Link a server** tab of the dashboard.

If it fails:

- **“Unknown command”:** update Gladiator to 1.4.1 or newer.
- **“Could not reach the dashboard service”:** the server can't make outbound HTTPS requests to lumenstudio.fyi. Check your host's firewall.
- **“You need an active Gladiator license”:** you signed in with a different Discord account, or the license isn't claimed yet (see [Licensing](/getting-started/licensing)).
- **“already has 10 connected servers”:** disconnect an unused one on the dashboard's Servers tab.
- **On Folia:** linking works, but live sync stays off on Folia for now.

### Other ways to connect

- **License key:** open **Account → Plugin dashboards → Gladiator** once while signed in, then set `dashboard.enabled: true` in `plugins/Gladiator/config.yml` and restart. With `dashboard.link-by-license: true` (the default) the plugin links itself using your `license-key`.
- **Manual token:** on the dashboard's Servers tab, choose **Add a server with a token instead** and paste the token into `dashboard.token`. A token in `config.yml` takes priority over the saved link file.

The tab list includes **Modules** (modules, responses, per-detector switches, ore list) and **Ban wave** (queue, run, schedule, history). Ban wave actions from the website need `dashboard.remote-actions.enabled: true` and `dashboard.remote-actions.punishments: true`; without them the tab is read-only. Staff need the `banwave.view` permission to see it and `banwave.manage` to change it.

The Gladiator dashboard has its own look: Gladiator logo, lightning background, a custom server menu and a magenta and violet colour scheme.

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

`blocked-mods` in `anticheat.yml` blocks over 100 client mods that give an unfair advantage (hacked clients, xray, auto-clickers, freecam, and similar), sorted into categories. The default response is **kick**, and you can change it globally or per category. Gladiator can only see the client brand and the plugin channels a client registers, so a client that hides both will not be caught.

## Ban wave

Instead of banning cheaters the moment they are caught, set a response to `banwave` to queue them. The queue is banned together, so cheat developers cannot tell which action got them caught. Manage it in game with `/gladiator banwave list|add|remove|run [seconds] [force]|cancel|clear|schedule <hours|off>|history`, or from the **Ban wave** tab on the website (permissions `banwave.view` and `banwave.manage`; the website needs `dashboard.remote-actions.enabled: true` and `dashboard.remote-actions.punishments: true`). You can also queue a player from the Players tab, run a wave with a countdown, and schedule automatic waves.

## Gladiator dashboard theme

The dashboard has its own look: a Gladiator logo header, lightning background, magenta and violet colours, and a custom server menu.

## Anti-Xray, decoys and line of sight

Anti-Xray works in layers. Ores that are buried in rock (no air next to them) are never sent to the player, so an xray client has nothing to show. Ores that are exposed to a cave are revealed only when the player has a clear line of sight to them, within `modules.antixray.reveal-distance` blocks.

**Decoy ores and chests** are fake blocks sent only to each player's screen, buried in solid rock below `decoys.max-y`. The real world never changes and legitimate players cannot see them. A cheater with xray sees them and tunnels toward them. Gladiator counts three kinds of evidence: staring at a hidden decoy through rock, starting to mine one, and breaking one. It also flags players whose recent mining is mostly valuable ore (`ore-ratio`). Evidence has to reach `evidence-threshold` before a flag is raised, so one lucky break never flags an honest miner. Tune the number of decoys with `decoys.ores-per-player` and `decoys.chests-per-player`, or switch them off with `decoys.enabled: false`.

## Gladiator 1.7: replays, Camera Guard, virus cleaner and AI

- **3D web replays.** Every flag saves 30 seconds at 20 frames a second: 22 seconds before the flag and 8 after. Each replay has the flagged player, their armour and held items, hits with reach, swings, damage, blocks broken and placed, command names (never arguments) and teleports, plus up to six players within 24 blocks. Open it from **Incidents** or an alert's **Replay** link.
  - Four cameras: POV, Follow, Orbit and Free.
  - Speeds from 0.1x to 4x and tick-by-tick stepping.
  - Hitboxes, aim line, reach lines and a speed-coloured movement trail.
  - Activity, Equipment and Nearby panels. Click a nearby player to watch from their eyes.
  - Export to MP4 or WebM, fullscreen and keyboard shortcuts (press **?** in the viewer to see them).
- **Clickable staff alerts.** Hover an alert for the full detail. The **[TP]**, **[Check]**, **[Replay]** and **[False flag]** buttons work in one click.
- **Gladiator AI.** New high-point replays are reviewed automatically and the verdict is posted to staff in game. Turn it off with `dashboard.ai.auto-review: false`. `/gladiator ai <player>` asks by hand.
- **Camera Guard** (`camera-guard` in `config.yml`, off by default). It sends a tiny resource pack. When freecam is caught, the player's whole screen turns black, wherever their detached camera is. It also catches clients that only pretend to load server packs (pack spoofers).
- **Plugin virus cleaner** (`plugin-scanner` in `config.yml`). Every plugin jar is scanned on startup for known loaders and backdoors such as fractureiser, the Thicc Industries backdoor and Discord token stealers.
  - Injected backdoor classes are emptied so the plugin keeps working.
  - Infections that can't be cut out safely are reported on startup. `/gladiator cleanviruses` quarantines them once you've checked, because security plugins carry the same signatures as text.
  - The original is always kept in `plugins/Gladiator/quarantine/backups` as a `.infected` file. Restart to finish.
- **Exploit patches.** These stop donkey, llama and villager menu dupes that keep a menu open after the animal dies, teleports or is far away. `/gladiator exploits` lists every Paper setting that switches a vanilla dupe back on.
- **Fewer false flags.** The global logs showed that most alerts came from lag bursts and tiny speed overshoots:
  - Packet bursts now only count when the client is really ahead of real time.
  - Speed is judged over half a second instead of a single tick.

## Freecam

A server cannot read a client's camera, so Gladiator uses two server-visible tells: interacting with blocks far outside the player's reach, and repeatedly clicking blocks that are nowhere near where the player's own view is pointing (`view-check`). When freecam is flagged, the player's screen is blacked out with blindness and darkness for `blackout.seconds`, which makes the detached camera useless. Both can be tuned or disabled in `anticheat.yml` under `checks.freecam`.

## Fewer false alerts, quieter console

- Sweeping and thorns damage no longer count towards kill aura or reach. Reach allows for ping and target movement, and kill aura and aim need repeated hits instead of a single one.
- Repeated identical flags are collapsed in the console (`notifications.console-throttle-seconds`) and in staff chat (`notifications.alert-throttle-seconds`, shown as x3). Kicks and bans are never delayed by this.
- **Adaptive tuning** (`adaptive:` in `config.yml`) learns from your server. Movement and combat checks pause while TPS is low or a player's ping is very high, a check that suddenly flags many players at once is paused for a while and staff are told, a check that staff keep marking as a false positive needs repeat evidence, and repeat offenders gain weight.
- Anti-ESP uses several body points, an always-visible radius and a short grace period, so players no longer pop in around corners.
- Anti-reach now needs two exceedances within 4 seconds before it alerts, instead of any single marginal hit, and allows more leeway for ping and a moving target.
- Staff alerts are shorter and plainer ("ArchiveVex tripped antireach: reach 3.57 exceeded allowed 3.42 (low confidence)") instead of one long sentence stuffed with every known fact. The full technical detail (context, baselines, timeline) is still in `/gladiator logs` and `/gladiator investigate`, it's just not repeated in every chat line.

## Other anti-cheats, Folia, and 26.x (v-next)

- **Other anti-cheat hooks:** `modules.externalac` in `config.yml` listens for flag events from Vulcan, Matrix, Spartan, AAC, Grim and a few others, without needing their jars at build time. Enough flags from any combination of hooked anti-cheats within the configured window (`flags-required`, `window-seconds`) counts as one Gladiator incident. Add any other anti-cheat with a Bukkit flag event under `extra-hooks`. Not every anti-cheat exposes one publicly — check your server console for a one-line summary of what was found and hooked on startup.
- **Folia:** `folia-supported: true`. All scheduling, per-player tasks, and punishments run through a Folia-safe scheduler. The web dashboard's live sync is disabled on Folia, since it reads every player across regions; everything else runs as normal. This has not been tested on a live Folia server yet — please report anything odd.
- **Minecraft 26.x:** 26.1, 26.2 and 26.3 are supported as of 1.4.1. On 26.3 you need PacketEvents 2.14.0 or newer for packet features. Gladiator is still built against the 1.21.6 API, so test your exact build before relying on it in production.
- **Obfuscation:** the distributed jar is obfuscated with ProGuard — flattened package structure, confusable renamed symbols, no readable class or method names. This raises the cost of decompiling the jar; it is not a claim that the jar cannot be reverse-engineered.
