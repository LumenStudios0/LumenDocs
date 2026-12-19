# Changelogs

## Website updates

### December 18, 2026

#### Gladiator 1.7.0

- **3D web replays.** You get 30 seconds around every flag at 20 frames a second, with armour, held items, hits, blocks, commands and nearby players.
  - POV, Follow, Orbit and Free cameras.
  - Hitboxes, aim line, speeds from 0.1x to 4x and video export.
- **Clickable staff alerts** with TP, Check, Replay and one-click False flag buttons. False flags go to the global logs to tune the checks.
- **Gladiator AI** reviews new high-point replays automatically and tells staff in game. `/gladiator ai <player>` asks by hand.
- **Camera Guard:** freecam users get a fully black screen, and pack spoofers get caught.
- **`/gladiator cleanviruses`:** finds and cleans infected plugins, keeping a backup of each original.
- **Exploit patches** for animal and villager menu dupes, plus `/gladiator exploits`.
- **`/gladiator update`** downloads the newest build for your licence.
- **Fewer false flags** from lag bursts and tiny speed overshoots.
- The dashboard has a new **Security** tab with virus scan results, Camera Guard stats and false flags by check. See [Gladiator 1.7](/products/gladiator#gladiator-1-7-replays-camera-guard-virus-cleaner-and-ai).

### December 1, 2026

#### Centurion dashboard

- **New [Centurion dashboard](/account/plugin-dashboards/centurion)** in crimson, blood red and imperial gold. Connect a server with `/ct link`.
- **Performance tab:**
  - A live health score and the current Lag Shield stage.
  - MSPT, TPS, memory, entity and chunk tiles.
  - History charts for up to 7 days.
  - A per-world breakdown.
  - A chunk pre-generator you can start and stop from the browser.
  - Redstone clock and lag spike lists.
  - Quick actions.
- Centurion servers also get everything from the Gladiator dashboard: live map, alerts, incidents, reports, modules and ban waves. See the [Centurion guide](/products/centurion).

#### Gladiator 1.4.1

- **Minecraft 26.2 and 26.3 support.** The supported range is now 1.21.6–1.21.11 and 26.1–26.3. Minecraft 26.x servers need Java 25.
- **PacketEvents check for 26.3:** 26.3 changed packet IDs, so PacketEvents older than 2.14.0 won't run on it. Gladiator now warns at startup instead of packet protections silently not running.
- **`/gladiator link dashboard`:** run it on your server, click the link in chat and confirm on the website. The server connects to your dashboard in seconds, with no restart and no token to paste. See [Link a server](/products/gladiator#link-a-server).

#### Website

- The Gladiator dashboard has a new **Link a server** tab with the steps, and servers that haven't connected yet show the same guide.
- The site menu now uses simple solid icons, and status badges use a coloured dot.
- The [compatibility checker](/getting-started/compatibility) has Gladiator's new version range and recognises the "PacketEvents too old" warning.

### November 30, 2026

A site-wide redesign, a new sign-in page and big Gladiator additions.

#### New look

- The whole site now uses a **liquid glass** style: frosted cards, soft glow and gradient accents on the homepage, plugin pages and your account.
- The top bar is a **floating glass pill** that shrinks as you scroll. Search is easier to see.
- Headlines are larger and tighter, and text contrast on dark mode is higher.
- Buttons react to your cursor, content fades in as you scroll, and everything respects reduced-motion settings.

#### Sign in

- New dedicated [sign-in page](/login) with an animated background, real glass refraction in Chromium browsers and a button that shows each step. The Login/Signup tabs are gone: one button works for new and returning members. See [Signing in](/getting-started/signing-in).

#### Gladiator

- **Behaviour check suite:** 140+ detectors across Aimbot, AutoClicker, Scaffold, Hitbox, FastBreak, Inventory, KillAura, AutoTotem, Elytra and BadPackets. Alerts need several detectors to agree and the engine pauses during lag.
- **Blocked mods:** over 200 cheat clients and unfair-advantage mods, kicked by default, with categories and per-mod bypass permissions.
- **Ban waves:** queue cheaters and ban them together from `/gladiator banwave`, the in-game dashboard or the website. Includes a countdown, schedule and history.
- **Gladiator dashboard overhaul:** its own logo, lightning background, colours and server menu, a new Ban wave tab and per-detector switches in Modules.
- **Module rework:** Anti-Dupe now catches rollback dupes and removes the extra items, Anti-Exploit removes illegal items and oversized books and signs, Anti-Fly uses a server-side gravity model, combat checks look for real evidence, and Anti-Ban-Evasion links new accounts to banned ones across restarts. See [Module rework](/products/gladiator#module-rework-v-next).
- **Other anti-cheat hooks, Folia and 26.x:** Gladiator now listens for flags from Vulcan, Matrix, Spartan, AAC, Grim and others and folds them into the same incident, runs on Folia, and accepts 26.1+ servers. Obfuscation on the distributed jar was also hardened. See [Other anti-cheats, Folia, and 26.x](/products/gladiator#other-anti-cheats-folia-and-26-x-v-next).
- **Fewer false reach flags, plainer alerts:** Anti-reach needs two exceedances within 4 seconds before it alerts, and staff alert text was rewritten from one long auto-generated sentence into short, plain messages.
- Read the full [Gladiator guide](/products/gladiator).

### November 17, 2026

Customer-facing changes from November 14-17, covering the latest 88-hour roundup.

#### Lumen Points and referrals

- Every new and existing account receives a **free, one-time 100 LP welcome gift**, with a private notification and a wallet transaction.
- Added [Lumen Points](/account/points): earn **10 LP per $1 USD actually paid** for eligible plugins, including previous verified purchases.
- Eligible staff-gifted plugins now earn points once per member/plugin at their published catalog price. Trials and free points-shop plugins do not earn these credits; products without a confirmed price remain pending.
- Every member receives a unique referral code with a copy button and a successful-referral count. A buyer can enter another member's code within 24 hours of an eligible purchase; the referrer earns an extra **50% of the eligible purchase points**, while the buyer keeps all of theirs.
- Added animated daily, weekly and monthly earnings views, your available balance and transaction history.
- Point credits, adjustments and refunds now send private website notifications. Notices for previous credits do not award the points again.

#### Points shop

- Open the new animated [Points shop](/account/points/shop) directly from Lumen Points.
- Redeem **100 LP for 5% off**, **160 LP for 10% off**, **350 LP for 20% off**, **1,500 LP for a free plugin**, **750 LP for an extra account IP slot**, or **4,500 LP for a small custom-plugin request**.
- Added three collectible profile badges and two animated profile effects.
- Coupons and cosmetics are delivered automatically. Free plugins, IP-slot rewards and custom-plugin requests are fulfilled by staff; order history shows their progress.

#### Loyalty and coupons

- Updated [Lumen Loyalty](/account/loyalty): **Spark at 3 eligible plugins, Radiance at 6, Nova at 9, and Lumen Elite with every currently eligible plugin**.
- Added one-time milestone rewards of **50 / 100 / 150 / 250 LP** for Spark / Radiance / Nova / Elite.
- Account IP allowances are **3 by default**, increasing to **4 / 5 / 7 / 10** by tier. Check your account for your current allowance.
- Eligible tiers unlock shared plugin downloads and animated profile cosmetics. Sharing downloads does not transfer ownership or license access.
- Coupons now have their own account section, separate from Loyalty. Eligible loyalty tiers and verified BuiltByBit reviews can earn coupons; support can also gift coupons.
- New coupons work on all Lumen creator resources on BuiltByBit, including future releases. Older coupons show their verified eligible products; they may still be limited to those products.
- A private notification tells you when your coupon is used. Usage alerts do not identify the buyer.

#### Profiles and appearance

- Added searchable public [member profiles](/members/) and a **My profile** shortcut in your account menu.
- Customize your bio, status, colors, banner, links and favorite plugin, with a live preview before saving.
- Added selectable animated loyalty badges, earned achievements, tier-unlocked backgrounds, avatar frames and decorations.
- Publish up to three Minecraft server cards with copyable addresses, versions, gamemodes, links and screenshots.
- Refreshed the website with purple 3D scenes, smoother navigation and coordinated animations that respect reduced-motion settings.

#### Account, licenses and downloads

- Simplified My account so licenses, products and support are easier to find.
- View staff-issued licenses without signing in to BuiltByBit. Confirmed website license grants send a private notification.
- Added private plugin downloads for owned products when builds are available. Downloads require current eligible access.
- Request a plugin trial and select a requested duration; requests remain subject to approval.
- Added purchase checks through the Discord account linked on BuiltByBit. Linking Discord alone does not grant a license.
- Fixed connected servers to display installations reported for your account, and added clearer license and setup guidance.
- Replaced browser confirmation boxes with purple in-site dialogs.

#### Support, community and notifications

- Added private website support tickets, replies, expiry reminders and **1-5 star ratings** after a ticket closes.
- Introduced a Discord-style [Community Support](/known-issues) forum for general chat, help, bug reports, suggestions and showcases. Authors can mark their threads resolved.
- Added incident history, subscriptions to published known issues and BuiltByBit availability in service status.
- Added a notification bell across the website, topic preferences and a working **Mark all as read** action.
- Customer-facing studio news is available in [Studio updates](/updates), alongside the official plugin release links below.

## Plugin release notes

Release notes can change with each plugin update. Use the official BuiltByBit resource pages below to check the latest release, update notes, and version-specific installation guidance. This documentation does not reproduce release history that may be out of date.

[Browse recent product updates](/changelogs/updates) · Updates are checked regularly, and the official product pages remain the best source for the latest release notes.

<div class="changelog-grid">
  <a href="https://builtbybit.com/resources/lumenauction.132967/" target="_blank" rel="noreferrer"><strong>LumenAuction</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/gladiator.132519/" target="_blank" rel="noreferrer"><strong>Gladiator</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenspoof.135950/" target="_blank" rel="noreferrer"><strong>LumenSpoofer</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenduels.119760/" target="_blank" rel="noreferrer"><strong>LumenDuels</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenduels-premium.132188/" target="_blank" rel="noreferrer"><strong>LumenDuels Premium</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenbounty.132973/" target="_blank" rel="noreferrer"><strong>LumenBounty</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumeneconomy.132341/" target="_blank" rel="noreferrer"><strong>LumenEconomy</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenessentials.132966/" target="_blank" rel="noreferrer"><strong>LumenEssentials</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenorders.132969/" target="_blank" rel="noreferrer"><strong>LumenOrder</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenshards.116897/" target="_blank" rel="noreferrer"><strong>LumenShards</strong><span>Open official resource and release notes ↗</span></a>
  <a href="https://builtbybit.com/resources/lumenspawners.132970/" target="_blank" rel="noreferrer"><strong>LumenSpawners</strong><span>Open official resource and release notes ↗</span></a>
</div>

For version compatibility and setup notes already covered here, see the [compatibility guide](/getting-started/compatibility) and each plugin’s documentation. Always compare those details with the notes for the exact jar you installed.
