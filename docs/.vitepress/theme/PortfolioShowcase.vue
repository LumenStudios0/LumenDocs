<script setup lang="ts">
// Real, shipped work only - a portfolio is for credibility, so unreleased placeholders
// (LumenBounty, LumenTeam, LumenIntellegance, Sentinel) are deliberately left out of the grid
// below and mentioned in one line instead. Descriptions and links mirror PluginCatalog.vue's
// curated copy, kept in sync by hand since the two serve different purposes (browse vs showcase).
const flagship = [
  {
    name: 'Gladiator',
    tag: 'Flagship · Security',
    description: 'Server-side anti-cheat and staff tools built as one system: 140+ behaviour checks that only alert when several agree, 100+ blocked cheat clients and mods, hooks into other anti-cheats, and a dashboard for every incident.',
    href: '/products/gladiator',
    store: 'https://builtbybit.com/resources/gladiator.132519/',
  },
  {
    name: 'Centurion',
    tag: 'Flagship · Server core',
    description: 'A Paper-based server jar of our own, bundling performance tooling and built-in security as one license. Not a plugin you install alongside everything else - the engine underneath it.',
    href: '/products/centurion',
    store: '/account/plugin-dashboards/centurion',
  },
]

const shipped = [
  { name: 'LumenAuction', category: 'Economy', description: 'A player-run marketplace with listings, history, and expired item claims.', href: '/products/lumen-auction', store: 'https://builtbybit.com/resources/lumenauction.132967/' },
  { name: 'LumenEconomy', category: 'Economy', description: 'Player payments, item sales, and an easy way to check what loot is worth.', href: '/products/lumen-economy', store: 'https://builtbybit.com/resources/lumeneconomy.132341/' },
  { name: 'LumenOrder', category: 'Economy', description: 'Player buy orders that other players can fill for a payout.', href: '/products/lumen-order', store: 'https://builtbybit.com/resources/lumenorders.132969/' },
  { name: 'LumenShards', category: 'Economy', description: 'AFK shard rewards and a shop where players can spend their earnings.', href: '/products/lumen-shards', store: 'https://builtbybit.com/resources/lumenshards.116897/' },
  { name: 'LumenDuels', category: 'PvP', description: 'Practice duels with arenas, matchmaking, and a clean player flow.', href: '/products/lumen-duels', store: 'https://builtbybit.com/resources/lumenduels.119760/' },
  { name: 'LumenDuels Premium', category: 'PvP', description: 'Ranked practice PvP with Elo, queues, and rewards.', href: '/products/lumen-duels-premium', store: 'https://builtbybit.com/resources/lumenduels-premium.132188/' },
  { name: 'LumenEssentials', category: 'Server tools', description: 'A focused set of staff tools for moderation and server operations.', href: '/products/lumen-essentials', store: 'https://builtbybit.com/resources/lumenessentials.132966/' },
  { name: 'LumenSpawners', category: 'Server tools', description: 'Virtual spawners that produce drops without crowding your world with mobs.', href: '/products/lumen-spawners', store: 'https://builtbybit.com/resources/lumenspawners.132970/' },
  { name: 'LumenSpoofer', category: 'Server tools', description: 'Player-like NPCs that explore, gather, and work together.', href: '/products/lumen-spoofer', store: 'https://builtbybit.com/resources/lumenspoof.135950/' },
]
</script>

<template>
  <section class="portfolio-flagship" aria-label="Flagship work">
    <article v-for="item in flagship" :key="item.name" class="portfolio-flagship-card">
      <span class="plugin-card-category">{{ item.tag }}</span>
      <strong>{{ item.name }}</strong>
      <p>{{ item.description }}</p>
      <div class="portfolio-flagship-actions">
        <a class="buy-now" :href="item.store" :target="item.store.startsWith('http') ? '_blank' : undefined" rel="noreferrer">{{ item.store.startsWith('http') ? 'View on BuiltByBit ↗' : 'Open dashboard →' }}</a>
        <a :href="item.href">Read more →</a>
      </div>
    </article>
  </section>

  <h2>Shipped plugins</h2>
  <div class="plugin-grid portfolio-grid">
    <article v-for="plugin in shipped" :key="plugin.name" class="plugin-card">
      <a class="plugin-card-main" :href="plugin.href">
        <span class="plugin-card-category">{{ plugin.category }}</span>
        <strong>{{ plugin.name }}</strong>
        <span>{{ plugin.description }}</span>
        <span class="plugin-card-link">Explore guide <span aria-hidden="true">→</span></span>
      </a>
      <a class="plugin-card-store" :href="plugin.store" target="_blank" rel="noreferrer">View on BuiltByBit</a>
    </article>
  </div>

  <p class="portfolio-note">A few more things are in development and aren't public yet - see the full <a href="/plugins/">plugin catalog</a> for anything coming soon.</p>
</template>

<style scoped>
.portfolio-flagship {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin: 24px 0 40px;
}

.portfolio-flagship-card {
  border: 1px solid var(--vp-c-divider);
  border-radius: 14px;
  padding: 24px;
  background: var(--vp-c-bg-soft);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.portfolio-flagship-card strong {
  font-size: 1.25rem;
}

.portfolio-flagship-card p {
  color: var(--vp-c-text-2);
  margin: 0;
  flex: 1;
}

.portfolio-flagship-actions {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-top: 8px;
}

.portfolio-flagship-actions a:not(.buy-now) {
  color: var(--vp-c-text-2);
  font-size: 0.9rem;
}

.portfolio-grid {
  margin-top: 16px;
}

.portfolio-note {
  color: var(--vp-c-text-2);
  font-size: 0.9rem;
}

@media (max-width: 719px) {
  .portfolio-flagship {
    grid-template-columns: 1fr;
  }
}
</style>
