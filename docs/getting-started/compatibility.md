# Compatibility

Supported versions differ from plugin to plugin. Check the table before installing, and compare it with the release notes for your jar—especially if you’re using a newer Minecraft version or a less common server fork.

<CompatibilityChecker />

## Previously documented targets

| Product | Documented target or notes |
| --- | --- |
| LumenAuction | Minecraft 1.21.6–1.21.11; Java 21; Bukkit API, including Paper, Spigot/Bukkit, and Purpur. |
| Gladiator | Minecraft 1.21.6–1.21.11 and 26.1–26.3 (1.4.1+); Spigot, Bukkit, Paper, Purpur and Folia; Java 21+ (Minecraft 26.x needs Java 25). Packet features need PacketEvents; on 26.3 that means PacketEvents 2.14.0 or newer. |
| LumenDuels | Plugin descriptor API version 1.21. Optional integrations include PlaceholderAPI, Vault, and WorldGuard. Confirm the jar's Java/server requirements with its release notes. |
| LumenDuels Premium | Plugin descriptor API version 1.21. Optional integrations include PlaceholderAPI, Vault, and WorldGuard. Confirm the jar's Java/server requirements with its release notes. |
| LumenEconomy | Compiles against Paper API 1.21.4; Java 21 bytecode. Paper and Bukkit-compatible forks are intended; newer server versions and each fork/version combination are not all runtime-tested. |
| LumenEssentials | Compiles against Paper API 1.21.11; Java 21 bytecode. Compatible Bukkit-family servers are intended but require runtime verification. |
| LumenOrder | API version 1.21; Java 21+. Paper, Purpur, Spigot, and Bukkit compatibility is documented; Folia is unsupported. |
| LumenShards | Paper 1.21.6–1.21.11; Java 21. |
| LumenSpoofer | Built against Paper 1.21.6; startup version check allows 1.21.6–1.21.11 and 26.1+. Paper is intended; test the backend on the exact server build. |
| LumenSpawners | Compiles against Paper API 1.21.6; API version 1.21. Paper is the only intended platform at this stage; other forks and live runtime support are not verified. |
| LumenBounty | Coming soon. Released compatibility requirements are not established. |

The table reflects each plugin’s documented build target, not a guarantee that every combination has been tested. The product guide calls out known limitations where they apply.
