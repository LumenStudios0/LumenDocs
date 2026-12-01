<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { accountRequest } from './licensing-api'

type Plugin = { id: string; name: string; ready: boolean; owned: boolean; blurb: string }
const plugins = ref<Plugin[]>([])
const error = ref('')
const loading = ref(true)
onMounted(async () => {
  try {
    plugins.value = (await accountRequest<{ plugins: Plugin[] }>('/plugin-dashboard/me')).plugins
  } catch (reason: any) {
    error.value = reason?.message || 'Could not load plugin dashboards.'
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <section class="pdh">
    <p v-if="loading" class="pdh-muted">Loading…</p>
    <p v-else-if="error" class="pdh-error">{{ error }}</p>
    <div v-else class="pdh-grid">
      <component
        :is="plugin.owned ? 'a' : 'div'"
        v-for="plugin in plugins"
        :key="plugin.id"
        class="pdh-card"
        :class="[`pdh-${plugin.id}`, { locked: !plugin.owned }]"
        :href="plugin.owned ? `/account/plugin-dashboards/${plugin.id}` : undefined"
      >
        <h2>{{ plugin.name }}</h2>
        <p>{{ plugin.blurb }}</p>
        <span class="pdh-badge">{{ plugin.owned ? 'Open dashboard' : plugin.ready ? 'BUY FIRST' : 'BUY FIRST · coming soon' }}</span>
      </component>
    </div>
  </section>
</template>

<style scoped>
.pdh-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin-top: 16px; }
.pdh-card { display: block; padding: 20px; border: 1px solid var(--vp-c-divider); border-radius: 14px; background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); text-decoration: none; transition: border-color .15s, transform .15s; }
a.pdh-card:hover { border-color: var(--vp-c-brand-1); transform: translateY(-2px); }
.pdh-card h2 { margin: 0 0 6px; border: 0; padding: 0; font-size: 20px; }
.pdh-card p { margin: 0 0 14px; color: var(--vp-c-text-2); font-size: 13px; line-height: 1.6; }
.pdh-badge { padding: 4px 10px; border-radius: 999px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-size: 11px; font-weight: 600; letter-spacing: .06em; }
.pdh-card.locked { filter: grayscale(1); opacity: .55; cursor: not-allowed; }
.pdh-card.locked .pdh-badge { background: rgb(148 163 184 / 20%); color: var(--vp-c-text-3); }
.pdh-centurion { border-color: rgb(212 160 23 / 45%); background: linear-gradient(135deg, rgb(155 17 30 / 28%), rgb(20 6 8 / 70%)); }
.pdh-centurion h2 { color: #d4a017; }
.pdh-centurion .pdh-badge { background: rgb(200 16 46 / 22%); color: #f3cf6b; }
a.pdh-centurion:hover { border-color: #d4a017; box-shadow: 0 0 22px rgb(200 16 46 / 30%); }
.pdh-error { color: var(--vp-c-danger-1); }
.pdh-muted { color: var(--vp-c-text-3); }
</style>
