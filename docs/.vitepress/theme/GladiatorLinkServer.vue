<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { brandFor } from './dashboard-brand'
import { accountRequest } from './licensing-api'
import { getDiscordSession } from './discord-session'
import { PENDING_DASHBOARD_LINK_KEY } from './pending-dashboard-link'

type LinkInfo = { code: string; serverName: string; expiresAt?: number; linked: boolean; pluginId?: string }

const code = ref('')
const info = ref<LinkInfo | null>(null)
const state = ref<'loading' | 'signin' | 'ready' | 'linking' | 'linked' | 'error'>('loading')
const error = ref('')
const pluginHint = ref('')
const brand = computed(() => brandFor(info.value?.pluginId || pluginHint.value))

function readSession() {
  try { return getDiscordSession() } catch { return '' }
}

onMounted(async () => {
  const params = new URLSearchParams(window.location.search)
  code.value = (params.get('code') || '').trim().toUpperCase()
  pluginHint.value = params.get('p') === 'centurion' ? 'centurion' : 'gladiator'
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(code.value)) {
    state.value = 'error'
    error.value = `This link is missing its code. Run ${brand.value.linkCommand} on your server and click the new link.`
    return
  }
  if (!readSession()) {
    // Discord sign-in always returns to the home page; remember the code so the site brings you back here.
    try { localStorage.setItem(PENDING_DASHBOARD_LINK_KEY, JSON.stringify({ code: code.value, plugin: pluginHint.value, at: Date.now() })) } catch {}
    state.value = 'signin'
    return
  }
  try { localStorage.removeItem(PENDING_DASHBOARD_LINK_KEY) } catch {}
  try {
    info.value = await accountRequest<LinkInfo>(`/plugin-dashboard/link-code?code=${encodeURIComponent(code.value)}`)
    state.value = info.value.linked ? 'linked' : 'ready'
  } catch (reason: any) {
    state.value = 'error'
    error.value = reason?.message || 'Could not load this link.'
  }
})

async function confirmLink() {
  state.value = 'linking'
  try {
    info.value = await accountRequest<LinkInfo>('/plugin-dashboard/link-code', {
      method: 'POST',
      body: JSON.stringify({ code: code.value }),
    })
    state.value = 'linked'
  } catch (reason: any) {
    state.value = 'error'
    error.value = reason?.message || 'Could not link this server.'
  }
}
</script>

<template>
  <section class="gls">
    <div class="gls-card">
      <p class="gls-kicker">{{ brand.name }} · link a server</p>

      <template v-if="state === 'loading'">
        <h2>Checking your link…</h2>
      </template>

      <template v-else-if="state === 'signin'">
        <h2>Sign in to link your server</h2>
        <p>Sign in with the Discord account that owns your {{ brand.name }} license. You'll come straight back here to finish.</p>
        <a class="gls-button" href="/login">Sign in with Discord</a>
        <p class="gls-code">Code <strong>{{ code }}</strong></p>
      </template>

      <template v-else-if="state === 'ready' && info">
        <h2>Link <span class="gls-server">{{ info.serverName }}</span> to your dashboard?</h2>
        <p>This server will start sending live data to your {{ brand.name }} dashboard. Only confirm if you just ran
          <code>{{ brand.linkCommand }}</code> on it.</p>
        <button class="gls-button" type="button" @click="confirmLink">Link this server</button>
        <p class="gls-code">Code <strong>{{ info.code }}</strong> · must match the one in your server console</p>
      </template>

      <template v-else-if="state === 'linking'">
        <h2>Linking…</h2>
      </template>

      <template v-else-if="state === 'linked'">
        <h2>Server linked</h2>
        <p><strong>{{ info?.serverName || 'Your server' }}</strong> connects on its own within a few seconds — no restart needed.
          You'll see a confirmation in game.</p>
        <a class="gls-button" :href="brand.page">Open {{ brand.name }} dashboard</a>
      </template>

      <template v-else>
        <h2>Couldn't link this server</h2>
        <p class="gls-error">{{ error }}</p>
        <a class="gls-secondary" href="/account/plugin-dashboards/">Back to plugin dashboards</a>
      </template>
    </div>
  </section>
</template>

<style scoped>
.gls { display: flex; justify-content: center; padding: 24px 0 48px; }
.gls-card { width: 100%; max-width: 520px; padding: 28px; border: 1px solid var(--vp-c-divider); border-radius: 16px; background: var(--vp-c-bg-soft); }
.gls-kicker { margin: 0 0 10px; color: var(--vp-c-brand-1); font-size: 11px; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
.gls-card h2 { margin: 0 0 10px; padding: 0; border: 0; font-size: 22px; line-height: 1.3; }
.gls-server { color: var(--vp-c-brand-1); }
.gls-card p { margin: 0 0 16px; color: var(--vp-c-text-2); font-size: 14px; line-height: 1.6; }
.gls-button { display: inline-block; padding: 10px 18px; border: 0; border-radius: 999px; background: var(--vp-c-brand-1); color: #fff; font: inherit; font-size: 14px; font-weight: 600; text-decoration: none; cursor: pointer; }
.gls-button:hover { background: var(--vp-c-brand-2); color: #fff; }
.gls-secondary { color: var(--vp-c-brand-1); font-size: 14px; }
.gls-code { margin-top: 16px !important; font-size: 12px !important; color: var(--vp-c-text-3) !important; }
.gls-code strong { color: var(--vp-c-text-1); font-family: var(--vp-font-family-mono); letter-spacing: .08em; }
.gls-error { color: var(--vp-c-danger-1) !important; }
</style>
