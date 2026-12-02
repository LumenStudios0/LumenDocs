# Centurion

<span class="compat-badge">Server software · Paper 1.21.11 base · Java 21+ · Ships with CenturionCore and CenturionGuard</span>

Centurion is a Paper-based server jar. On top of the engine it bundles two plugins: **CenturionCore** for performance tooling and **CenturionGuard** for built-in security. Both are switched on by the launcher, and one license key covers both.

## Features

- **Lag Shield**: watches tick time and steps view and simulation distance down under load, then back up when the server recovers. Its four stages are Normal, High load, At floor and Critical.
- **Villager AI throttle**: puts enclosed or far-away villagers to sleep. Trading still works, and trades can be restocked on a timer.
- **Smart item merging**: merges nearby drops into full stacks without losing items.
- **Redstone clock detector**: finds fast clocks and can limit them per tick.
- **Per-chunk mob caps**: stops farms from packing hundreds of mobs into one chunk.
- **Explosion limiter**: caps primed TNT per chunk.
- **Projectile cleanup**: removes stuck and old projectiles.
- **Per-player view distance**: lowers it for high-ping players and while the server is under load.
- **Memory watchdog**: alerts staff when the heap stays full even after garbage collection. `/ct memory` gives JVM flag advice.
- **Load-adaptive hopper throttle**: stretches the gap between hopper transfers whenever Lag Shield is above Normal — large sorting/farm hopper lines are one of the most common tick-time sinks — then snaps straight back to full speed once load drops.
- **Chunk pre-generator**: `/ct pregen` saves its progress, resumes where it stopped and pauses itself while MSPT is high.
- **Maintenance mode**: `/maintenance [time] [reason]` closes the server to everyone except operators and an allowed list, with a live countdown on the join screen. `/maintenance off` ends it early; `/maintenance <player> add|remove` manages who can still join. The same controls are on the web dashboard's Performance tab, and the state survives a restart.
- **Built-in security (CenturionGuard)**: movement, combat, xray and exploit checks, reports, ban waves and alerts. These checks back off automatically whenever Centurion measures lag.

## License key

No key, no features — get one at **discord.gg/lumenstudios** or **lumenstudio.fyi**, then put it in `config/centurion-control.yml`:

```yaml
license-key: 'YOUR-KEY'
```

Then run `/ct reload`. CenturionGuard uses the same key when its own `license-key` is left empty.

Until the key validates, nothing Centurion adds is on — no performance optimizations, no `/maintenance`, no server settings tab — in-game or on the dashboard. Only a handful of monitoring/setup commands still respond so you can check status and apply a key: `/ct`, `/ct status`, `/ct tps`, `/ct history`, `/ct spikes`, `/ct doctor`, `/ct report` and `/ct reload`. Everything else replies with where to get a license: Discord (discord.gg/lumenstudios) or lumenstudio.fyi.

## Web dashboard

Centurion has its own dashboard on lumenstudio.fyi, in Centurion's crimson and imperial gold theme.

1. Run `/ct link` in game or in the console. Operators have `centurion.admin` by default.
2. Click the link it prints and sign in with the Discord account that owns your Centurion license.
3. Check that the code matches, then press **Link this server**. The server connects within a few seconds; no restart is needed.

### Performance tab

- **Server health score** (0–100) built from tick time, memory pressure after garbage collection, and the Lag Shield stage, plus a live MSPT sparkline.
- **Lag Shield stage** and what it is doing right now.
- **Live tiles**: MSPT, TPS (1, 5 and 15 minutes), players, entities, loaded chunks, and heap memory.
- **History charts** for 1 hour, 6 hours, 24 hours, 3 days or 7 days. The MSPT chart shades every minute the Lag Shield was active.
- **Per-world breakdown**: players, entities, chunks, entity density, and view and simulation distance.
- **Pre-generator**: watch progress, or start and stop a pre-generation from the browser.
- **Optimization status**, **redstone clocks** flagged right now, and **recent lag spikes**.
- **"What to look at"** hints based on the live numbers.
- **Quick actions**: clear old ground items, clear stuck projectiles, or ask for a garbage collection. Every action is logged with who ran it.

Performance actions need the **Run pre-gen & performance actions** permission (`perf.manage`) on the dashboard. The server can turn them off with `dashboard.remote-actions.performance: false` in CenturionGuard's `config.yml`.

### Server settings tab

A direct editor for the server, applied live with no restart:

- **World basics**: PvP, whitelist and difficulty.
- **Hopper transfer speed**: server default, Instant (1 tick), 5 ticks, 10 ticks, or a custom tick count — plus the automatic "throttle further under load" floor from the Performance tab.
- **Mob caps**: per-chunk limits for monsters, animals, water mobs and ambient mobs.
- **Mob spawning &amp; world rules**: around 25 vanilla game rules as toggles and number fields — mob spawning, traders, patrols, phantoms, fire spread, mob griefing, the daylight and weather cycles, keep inventory, fall/fire/drowning/freeze damage, raids, random tick speed, spawn radius, entity cramming, sleep percentage and more — applied to every loaded world the moment you change them.

Every control on this tab — PvP, whitelist, difficulty, the game rules, hopper speed and mob caps — needs an active Centurion license, same as the rest of the Performance tab; without one the fields are read-only. Changes use the same `perf.manage` permission and action log as the Performance tab's quick actions.

The live map, alerts, incidents, reports, modules, ban waves, roles and trusted users work the same way as on the [Gladiator dashboard](/products/gladiator#web-dashboard-lumenstudio-fyi).

<a class="buy-now" href="/account/plugin-dashboards/centurion">Open the Centurion dashboard</a>
