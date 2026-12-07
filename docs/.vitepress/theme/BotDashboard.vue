<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { getDiscordSession } from './discord-session'

interface Channel { id: string; name: string; parentId: string | null }
interface Role { id: string; name: string; color: string; position: number }
interface Ticket { channel_id: string; guild_id: string; opener_id: string; category_key: string; status: string; created_at: string; closed_at: string | null }
interface Application { id: string; applicant_id: string; role_key: string; answers: Record<string, string>; status: string; reviewer_id: string | null; created_at: string; decided_at: string | null }
interface Giveaway { message_id: string; channel_id: string; host_id: string; prize: string; winner_count: number; ends_at: string; ended: number; entries: string[]; winners: string[]; created_at: string }
interface Poll { message_id: string; channel_id: string; author_id: string; question: string; options: string[]; votes: Record<string, number>; closed: number; created_at: string }

interface Stats {
  guild: { id: string; name: string; memberCount: number }
  bot: { ping: number; uptimeSeconds: number; commands: number; guilds: number }
  tickets: { status: Record<string, number>; categories: Record<string, number>; daily: { day: string; n: number }[] }
  applications: { status: Record<string, number>; roles: Record<string, number> }
  giveaways: { running: number; total: number }
  polls: { open: number; total: number }
  panels: { key: string; configured: boolean; channelName: string | null; visible: boolean }[]
  generatedAt: string
}
interface ActivityItem { actor_id: string | null; actor_role: string | null; target: string; details: string; created_at: string }
interface AuditItem { auditId: string; actor: string; action: string; entityType: string; entityId: string; details: string; createdAt: string }
interface SuspiciousItem { id: string; kind: string; licenseId: string | null; customerDiscordId: string | null; sourceIp: string | null; serverId: string | null; pluginId: string | null; details: string; createdAt: string; dismissedAt: string | null }
interface LicenseOverview {
  licenses: { total: number; active: number; revoked: number; suspended: number }
  customers: { total: number; banned: number }
  servers: { activeLast24h: number; activeLast7d: number }
  validations: { today: number; last7d: number }
  suspicious: { open: number; last7d: number }
}
interface Paged<T> { items: T[]; page: number; pageSize: number; total: number }

type RuleItem = { heading: string; body: string }
type LinkItem = { label: string; url: string }
type TierItem = { name: string; price: string; body: string }
type TicketFormField = { label: string; style: 'short' | 'paragraph'; required: boolean }
type CategoryItem = { key: string; label: string; emoji: string; description: string; openingMessage?: string; parentCategoryId?: string | null; form?: { enabled: boolean; fields: TicketFormField[] } }
type RoleItem = { key: string; label: string; emoji: string; questions: string[] }

interface BotConfig {
  setupComplete: boolean
  welcome: { enabled: boolean; channelId: string | null; title: string; message: string; showAvatar: boolean }
  rules: { channelId: string | null; title: string; rules: RuleItem[] }
  wiki: { channelId: string | null; links: LinkItem[]; plugins: unknown[] }
  prices: { channelId: string | null; tiers: TierItem[]; note: string }
  tickets: { panelChannelId: string | null; staffRoleIds: string[]; categories: CategoryItem[]; transcriptChannelId: string | null; openingMessage: string; parentCategoryId: string | null }
  applications: { panelChannelId: string | null; pendingChannelId: string | null; acceptedChannelId: string | null; declinedChannelId: string | null; reviewerRoleIds: string[]; roles: RoleItem[] }
  giveaways: { defaultChannelId: string | null }
}

import PdIcon from './PdIcon.vue'

type Tab = 'overview' | 'activity' | 'licenses' | 'panels' | 'welcome' | 'rules' | 'wiki' | 'prices' | 'tickets' | 'applications' | 'giveaways' | 'polls'
interface NavItem { id: Tab; label: string; icon: string }
const nav: { group: string; items: NavItem[] }[] = [
  { group: 'Monitor', items: [
    { id: 'overview', label: 'Overview', icon: 'grid' },
    { id: 'activity', label: 'Activity', icon: 'pulse' },
    { id: 'licenses', label: 'License checks', icon: 'key' },
  ] },
  { group: 'Server', items: [
    { id: 'panels', label: 'Panels', icon: 'server' },
    { id: 'welcome', label: 'Welcome', icon: 'wave' },
    { id: 'rules', label: 'Rules', icon: 'book' },
    { id: 'wiki', label: 'Wiki', icon: 'link' },
    { id: 'prices', label: 'Prices', icon: 'tag' },
  ] },
  { group: 'Support', items: [
    { id: 'tickets', label: 'Tickets', icon: 'ticket' },
    { id: 'applications', label: 'Applications', icon: 'mail' },
  ] },
  { group: 'Community', items: [
    { id: 'giveaways', label: 'Giveaways', icon: 'gift' },
    { id: 'polls', label: 'Polls', icon: 'chart' },
  ] },
]
const allTabs = nav.flatMap((g) => g.items)
const tabLabel = (id: Tab) => allTabs.find((t) => t.id === id)?.label ?? ''

const signedIn = ref(false)
const loading = ref(false)
const forbidden = ref(false)
const error = ref('')
const tab = ref<Tab>('overview')
const lastUpdated = ref<Date | null>(null)
const status = ref<{ ok: boolean; ready: boolean; guildCount: number } | null>(null)
const stats = ref<Stats | null>(null)
const config = ref<BotConfig | null>(null)
const channels = ref<Channel[]>([])
const roles = ref<Role[]>([])
const tickets = ref<Ticket[]>([])
const applications = ref<Application[]>([])
const giveaways = ref<Giveaway[]>([])
const polls = ref<Poll[]>([])
const activity = ref<ActivityItem[]>([])
const saving = reactive<Record<string, boolean>>({})
const saveMessage = reactive<Record<string, string>>({})
const acting = reactive<Record<string, boolean>>({})
const postChannel = reactive<Record<string, string>>({})
const confirmDelete = ref<string | null>(null)

// License checks: data comes from the licensing API through the same worker, so it has its own errors.
const licenseOverview = ref<LicenseOverview | null>(null)
const licenseChecks = ref<Paged<AuditItem> | null>(null)
const licenseSuspicious = ref<Paged<SuspiciousItem> | null>(null)
const licensePage = ref(1)
const licenseLoading = ref(false)
const licenseError = ref('')

const channelLabel = (id: string | null) => (id ? channels.value.find((c) => c.id === id)?.name ?? `#${id}` : 'Not set')
const categoryLabel = (key: string) => config.value?.tickets.categories.find((c) => c.key === key)?.label ?? key
const openTickets = computed(() => tickets.value.filter((t) => t.status !== 'closed'))
const closedTickets = computed(() => tickets.value.filter((t) => t.status === 'closed').slice(0, 25))
const pendingApplications = computed(() => applications.value.filter((a) => a.status === 'pending'))
const decidedApplications = computed(() => applications.value.filter((a) => a.status !== 'pending').slice(0, 25))
const activeGiveaways = computed(() => giveaways.value.filter((g) => !g.ended))
const endedGiveaways = computed(() => giveaways.value.filter((g) => g.ended).slice(0, 25))
const openPollCount = computed(() => polls.value.filter((p) => !p.closed).length)

// Overview numbers animate from their previous value whenever the live data changes.
const headline = computed(() => ({
  members: stats.value?.guild.memberCount ?? 0,
  openTickets: stats.value?.tickets.status.open ?? 0,
  ticketsTwoWeeks: (stats.value?.tickets.daily ?? []).reduce((sum, d) => sum + d.n, 0),
  pendingApplications: stats.value?.applications.status.pending ?? 0,
  runningGiveaways: stats.value?.giveaways.running ?? 0,
  openPolls: stats.value?.polls.open ?? 0,
  ping: stats.value?.bot.ping ?? 0,
}))
const shown = reactive<Record<string, number>>({})
const reduceMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
function tween(key: string, target: number) {
  const from = shown[key] ?? 0
  if (from === target) return
  if (reduceMotion()) { shown[key] = target; return }
  const start = performance.now()
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / 800)
    shown[key] = Math.round(from + (target - from) * (1 - Math.pow(1 - t, 3)))
    if (t < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
watch(headline, (values) => { for (const [key, value] of Object.entries(values)) tween(key, value) }, { immediate: true })

const dailyBars = computed(() => {
  const counts = new Map((stats.value?.tickets.daily ?? []).map((d) => [d.day, d.n]))
  const days: { day: string; label: string; n: number }[] = []
  for (let i = 13; i >= 0; i--) {
    const date = new Date()
    date.setUTCDate(date.getUTCDate() - i)
    const key = date.toISOString().slice(0, 10)
    days.push({ day: key, label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), n: counts.get(key) ?? 0 })
  }
  return days
})
const dailyMax = computed(() => Math.max(1, ...dailyBars.value.map((d) => d.n)))
const categoryRows = computed(() => Object.entries(stats.value?.tickets.categories ?? {}).map(([key, n]) => ({ key, label: categoryLabel(key), n })))
const categoryMax = computed(() => Math.max(1, ...categoryRows.value.map((r) => r.n)))
const applicationRows = computed(() => Object.entries(stats.value?.applications.status ?? {}).map(([key, n]) => ({ key, n })))

function parseUtc(value: string) { return new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`) }
function discordTime(value: string) { return parseUtc(value).toLocaleString() }
function timeAgo(value: string) {
  const seconds = Math.max(0, Math.round((Date.now() - parseUtc(value).getTime()) / 1000))
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  return `${Math.floor(seconds / 86400)}d ago`
}
function formatUptime(total: number) {
  const d = Math.floor(total / 86400), h = Math.floor((total % 86400) / 3600), m = Math.floor((total % 3600) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`
}
function parseDetails(raw: string): Record<string, unknown> | null {
  try { const value = JSON.parse(raw); return value && typeof value === 'object' ? value as Record<string, unknown> : null } catch { return null }
}
function checkResult(raw: string) {
  const details = parseDetails(raw)
  if (!details) return { label: 'Recorded', tone: 'neutral', detail: raw.slice(0, 140) }
  const valid = details.valid ?? details.ok ?? (typeof details.result === 'string' ? details.result === 'valid' : undefined)
  const code = String(details.code ?? details.reason ?? details.result ?? '')
  if (valid === true) return { label: 'Valid', tone: 'ok', detail: code || 'License accepted' }
  if (valid === false) return { label: 'Denied', tone: 'no', detail: code || 'License rejected' }
  return { label: 'Recorded', tone: 'neutral', detail: code || raw.slice(0, 140) }
}
function activityLabel(target: string) {
  const [method, path = ''] = target.split(' ')
  if (path === '/config') return 'Changed bot settings'
  if (path.startsWith('/post/')) return `Posted the ${path.slice(6)} panel`
  if (path === '/panels/tickets/refresh') return 'Refreshed ticket wait times'
  if (/\/tickets\/\d+\/close$/.test(path)) return 'Closed a ticket'
  if (/\/tickets\/\d+\/delete$/.test(path)) return 'Deleted a ticket'
  if (path.includes('/applications/')) return 'Decided an application'
  if (path.includes('/giveaways/')) return 'Ended or rerolled a giveaway'
  return `${method} ${path}`
}
const licensePages = computed(() => Math.max(1, Math.ceil((licenseChecks.value?.total ?? 0) / 25)))

function workerBase() {
  const configured = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!configured) throw new Error('The admin API must be configured.')
  const url = new URL(configured, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '')
  url.search = ''
  return url.toString()
}

// Shared request helper for every admin route (bot routes live under /admin/bot).
async function apiRequest<T>(fullPath: string, init: RequestInit = {}): Promise<T> {
  const token = getDiscordSession()
  if (!token) throw new Error('Sign in with an authorized Discord account.')
  let response: Response
  try {
    response = await fetch(`${workerBase()}${fullPath}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    })
  } catch {
    throw new Error('The admin API could not be reached.')
  }
  let result: T & { error?: string }
  try { result = await response.json() }
  catch { throw new Error(`The admin API returned a non-JSON response (${response.status}).`) }
  if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status}).`)
  return result
}

async function botRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  try {
    return await apiRequest<T>(`/admin/bot${path}`, init)
  } catch (requestError) {
    const message = requestError instanceof Error ? requestError.message : ''
    if (message.includes("doesn't have permission") || message.startsWith('Permission required')) forbidden.value = true
    throw requestError
  }
}

// Live data only: safe to run on a timer because it never touches the config a staff member is editing.
async function loadLive() {
  if (!signedIn.value) return
  loading.value = true; error.value = ''
  try {
    const [statusResult, statsResult, activityResult, ticketsResult, applicationsResult, giveawaysResult, pollsResult] = await Promise.all([
      botRequest<{ ok: boolean; ready: boolean; guildCount: number }>('/status'),
      botRequest<Stats>('/stats'),
      botRequest<{ items: ActivityItem[] }>('/activity'),
      botRequest<Ticket[]>('/tickets'),
      botRequest<Application[]>('/applications'),
      botRequest<Giveaway[]>('/giveaways'),
      botRequest<Poll[]>('/polls'),
    ])
    status.value = statusResult; stats.value = statsResult; activity.value = activityResult.items
    tickets.value = ticketsResult; applications.value = applicationsResult; giveaways.value = giveawaysResult; polls.value = pollsResult
    lastUpdated.value = new Date()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not load the bot dashboard.'
  } finally {
    loading.value = false
  }
}

// Everything, including the settings the editors show. Only run on first load and on explicit refresh.
async function loadAll() {
  if (!signedIn.value) return
  loading.value = true; error.value = ''; forbidden.value = false
  try {
    const [configResult, channelsResult, rolesResult] = await Promise.all([
      botRequest<BotConfig>('/config'),
      botRequest<Channel[]>('/channels'),
      botRequest<Role[]>('/roles'),
    ])
    config.value = configResult; channels.value = channelsResult; roles.value = rolesResult
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not load the bot dashboard.'
    loading.value = false
    return
  }
  await loadLive()
}

async function loadLicenses(page = licensePage.value) {
  if (!signedIn.value) return
  licenseLoading.value = true; licenseError.value = ''
  try {
    const [overview, checks, suspicious] = await Promise.all([
      apiRequest<LicenseOverview>('/admin/overview'),
      apiRequest<Paged<AuditItem>>(`/admin/audit?action=license.validated&page=${page}&pageSize=25`),
      apiRequest<Paged<SuspiciousItem>>('/admin/suspicious?status=open&pageSize=25'),
    ])
    licenseOverview.value = overview; licenseChecks.value = checks; licenseSuspicious.value = suspicious; licensePage.value = page
  } catch (requestError) {
    licenseError.value = requestError instanceof Error ? requestError.message : 'Could not load license checks.'
  } finally {
    licenseLoading.value = false
  }
}

async function saveSection(key: keyof BotConfig, label: string) {
  if (!config.value) return
  saving[key] = true; saveMessage[key] = ''
  try {
    const patch = { [key]: config.value[key] }
    config.value = await botRequest<BotConfig>('/config', { method: 'PATCH', body: JSON.stringify(patch) })
    saveMessage[key] = `${label} saved.`
  } catch (requestError) {
    saveMessage[key] = requestError instanceof Error ? requestError.message : 'Save failed.'
  } finally {
    saving[key] = false
  }
}

async function postPanel(panel: 'rules' | 'wiki' | 'prices' | 'tickets' | 'applications') {
  const channelId = postChannel[panel]
  if (!channelId) { saveMessage[panel] = 'Choose a channel first.'; return }
  saving[`post:${panel}`] = true
  try {
    await botRequest(`/post/${panel}`, { method: 'POST', body: JSON.stringify({ channelId }) })
    saveMessage[panel] = 'Posted to Discord.'
    await loadLive()
  } catch (requestError) {
    saveMessage[panel] = requestError instanceof Error ? requestError.message : 'Post failed.'
  } finally {
    saving[`post:${panel}`] = false
  }
}

async function refreshWaitTimes() {
  saving['refresh:tickets'] = true
  try {
    const result = await botRequest<{ refreshed: boolean }>('/panels/tickets/refresh', { method: 'POST', body: '{}' })
    saveMessage.panels = result.refreshed ? 'Wait times refreshed on the Discord panel.' : 'Could not refresh: the panel message was not found, or the website is unreachable.'
  } catch (requestError) {
    saveMessage.panels = requestError instanceof Error ? requestError.message : 'Refresh failed.'
  } finally {
    saving['refresh:tickets'] = false
  }
}

async function closeTicket(ticket: Ticket) {
  acting[ticket.channel_id] = true
  try {
    await botRequest(`/tickets/${ticket.channel_id}/close`, { method: 'POST', body: '{}' })
    await loadLive()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not close the ticket.'
  } finally {
    acting[ticket.channel_id] = false
  }
}

async function deleteTicket(ticket: Ticket) {
  acting[ticket.channel_id] = true
  try {
    await botRequest(`/tickets/${ticket.channel_id}/delete`, { method: 'POST', body: '{}' })
    confirmDelete.value = null
    await loadLive()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not delete the ticket.'
  } finally {
    acting[ticket.channel_id] = false
  }
}

async function decideApplication(application: Application, decision: 'accepted' | 'declined') {
  acting[application.id] = true
  try {
    await botRequest(`/applications/${application.id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) })
    await loadLive()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not record the decision.'
  } finally {
    acting[application.id] = false
  }
}

async function giveawayAction(giveaway: Giveaway, action: 'end' | 'reroll') {
  acting[giveaway.message_id] = true
  try {
    await botRequest(`/giveaways/${giveaway.message_id}/${action}`, { method: 'POST', body: '{}' })
    await loadLive()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not update the giveaway.'
  } finally {
    acting[giveaway.message_id] = false
  }
}

function toggleStaffRole(roleId: string) {
  if (!config.value) return
  const list = config.value.tickets.staffRoleIds
  const i = list.indexOf(roleId)
  if (i === -1) list.push(roleId); else list.splice(i, 1)
}
function toggleReviewerRole(roleId: string) {
  if (!config.value) return
  const list = config.value.applications.reviewerRoleIds
  const i = list.indexOf(roleId)
  if (i === -1) list.push(roleId); else list.splice(i, 1)
}
function addRow<T>(list: T[], row: T) { list.push(row) }
function removeRow<T>(list: T[], index: number) { list.splice(index, 1) }
// Pre-ticket popup settings. Discord allows at most 5 fields per popup.
function setCategoryForm(cat: CategoryItem, enabled: boolean) {
  if (!cat.form) cat.form = { enabled: false, fields: [] }
  cat.form.enabled = enabled
}
function addFormField(cat: CategoryItem) {
  if (!cat.form) cat.form = { enabled: true, fields: [] }
  if (cat.form.fields.length < 5) cat.form.fields.push({ label: '', style: 'short', required: true })
}
function removeFormField(cat: CategoryItem, index: number) { cat.form?.fields.splice(index, 1) }
function addQuestion(role: RoleItem) { role.questions.push('') }
function removeQuestion(role: RoleItem, index: number) { role.questions.splice(index, 1) }

function selectTab(next: Tab) {
  tab.value = next
  if (next === 'licenses') void loadLicenses(1)
}
watch(tab, (next) => { if (next === 'licenses' && !licenseOverview.value) void loadLicenses(1) })

function sessionChanged() { signedIn.value = !!getDiscordSession(); void loadAll() }
let liveTimer: number | undefined
onMounted(() => {
  signedIn.value = !!getDiscordSession()
  void loadAll()
  liveTimer = window.setInterval(() => {
    if (!signedIn.value) return
    void loadLive()
    if (tab.value === 'licenses') void loadLicenses()
  }, 60000)
  window.addEventListener('lumen-discord-user', sessionChanged)
  window.addEventListener('storage', sessionChanged)
})
onUnmounted(() => {
  window.clearInterval(liveTimer)
  window.removeEventListener('lumen-discord-user', sessionChanged)
  window.removeEventListener('storage', sessionChanged)
})
</script>

<template>
  <div class="bd-app" aria-labelledby="bot-dashboard-title">
    <aside class="bd-side" aria-label="Dashboard sections">
      <div class="bd-brand">
        <span class="bd-logo" aria-hidden="true">L</span>
        <div>
          <strong id="bot-dashboard-title">LumenCentral</strong>
          <small>Discord control room</small>
        </div>
      </div>
      <div v-if="status" class="bd-live" :class="{ 'is-down': !status.ready }">
        <span class="bd-pulse" aria-hidden="true"></span>
        {{ status.ready ? 'Bot online' : 'Bot offline' }}
        <small>{{ status.guildCount }} server{{ status.guildCount === 1 ? '' : 's' }}</small>
      </div>
      <nav v-for="group in nav" :key="group.group" class="bd-nav">
        <p class="bd-nav-group">{{ group.group }}</p>
        <button
          v-for="item in group.items"
          :key="item.id"
          type="button"
          class="bd-nav-item"
          :class="{ 'is-active': tab === item.id }"
          :aria-current="tab === item.id ? 'page' : undefined"
          @click="selectTab(item.id)"
        >
          <span class="bd-nav-icon" aria-hidden="true"><PdIcon :name="item.icon" :size="17" /></span>
          <span>{{ item.label }}</span>
          <span v-if="item.id === 'tickets' && openTickets.length" class="bd-badge">{{ openTickets.length }}</span>
          <span v-if="item.id === 'applications' && pendingApplications.length" class="bd-badge is-warn">{{ pendingApplications.length }}</span>
        </button>
      </nav>
    </aside>

    <main class="bd-main">
      <header class="bd-top">
        <div>
          <p class="bd-eyebrow">{{ stats?.guild.name ?? 'LUMEN / LUMENCENTRAL' }}</p>
          <h1>{{ tabLabel(tab) }}</h1>
        </div>
        <div class="bd-top-meta">
          <span v-if="stats">Ping <strong>{{ stats.bot.ping }}ms</strong></span>
          <span v-if="stats">Up <strong>{{ formatUptime(stats.bot.uptimeSeconds) }}</strong></span>
          <span v-if="lastUpdated">Updated {{ lastUpdated.toLocaleTimeString() }}</span>
          <button type="button" class="bd-refresh" :disabled="loading" @click="loadAll(); tab === 'licenses' && loadLicenses()">
            <span :class="{ 'is-spinning': loading }" aria-hidden="true">↻</span> {{ loading ? 'Refreshing…' : 'Refresh' }}
          </button>
        </div>
      </header>

      <p v-if="!signedIn" class="bd-notice">Sign in with Discord to open the bot dashboard.</p>
      <p v-else-if="forbidden" class="bd-notice is-error" role="alert">This account doesn't have permission to use the bot dashboard.</p>
      <p v-else-if="error" class="bd-notice is-error" role="alert">{{ error }}</p>
      <div v-else-if="loading && !config" class="bd-skeleton-grid" role="status" aria-label="Loading">
        <div v-for="n in 8" :key="n" class="bd-skeleton" :style="{ '--i': n }"></div>
      </div>

      <Transition name="bd-view" mode="out-in">
        <div v-if="config" :key="tab" class="bd-view">

          <!-- OVERVIEW -->
          <template v-if="tab === 'overview'">
            <section class="bd-stats">
              <article class="bd-stat" style="--i: 0"><span>Members</span><strong>{{ shown.members?.toLocaleString() ?? 0 }}</strong></article>
              <article class="bd-stat" style="--i: 1"><span>Open tickets</span><strong>{{ shown.openTickets ?? 0 }}</strong></article>
              <article class="bd-stat" style="--i: 2"><span>Tickets, 14 days</span><strong>{{ shown.ticketsTwoWeeks ?? 0 }}</strong></article>
              <article class="bd-stat is-warn" style="--i: 3"><span>Applications waiting</span><strong>{{ shown.pendingApplications ?? 0 }}</strong></article>
              <article class="bd-stat" style="--i: 4"><span>Giveaways running</span><strong>{{ shown.runningGiveaways ?? 0 }}</strong></article>
              <article class="bd-stat" style="--i: 5"><span>Open polls</span><strong>{{ shown.openPolls ?? 0 }}</strong></article>
              <article class="bd-stat" style="--i: 6"><span>Bot latency</span><strong>{{ shown.ping ?? 0 }}<small>ms</small></strong></article>
              <article class="bd-stat" style="--i: 7"><span>Commands loaded</span><strong>{{ stats?.bot.commands ?? 0 }}</strong></article>
            </section>

            <section class="bd-two">
              <article class="bd-card bd-chart-card" style="--i: 0">
                <header><h3>Tickets opened</h3><small>last 14 days</small></header>
                <div class="bd-bars" role="img" :aria-label="`Tickets opened per day, peak ${dailyMax}`">
                  <div v-for="(bar, i) in dailyBars" :key="bar.day" class="bd-bar" :style="{ '--i': i, '--h': `${Math.max(4, (bar.n / dailyMax) * 100)}%` }" :title="`${bar.label}: ${bar.n}`">
                    <span class="bd-bar-fill"></span>
                    <small>{{ bar.n || '' }}</small>
                  </div>
                </div>
                <div class="bd-bar-axis"><span>{{ dailyBars[0]?.label }}</span><span>{{ dailyBars[dailyBars.length - 1]?.label }}</span></div>
              </article>

              <article class="bd-card" style="--i: 1">
                <header><h3>Ticket categories</h3><small>all time</small></header>
                <p v-if="!categoryRows.length" class="bd-empty">No tickets yet.</p>
                <ul v-else class="bd-hbars">
                  <li v-for="row in categoryRows" :key="row.key">
                    <span>{{ row.label }}</span>
                    <div class="bd-hbar"><i :style="{ '--w': `${(row.n / categoryMax) * 100}%` }"></i></div>
                    <strong>{{ row.n }}</strong>
                  </li>
                </ul>
              </article>
            </section>

            <section class="bd-three">
              <article class="bd-card" style="--i: 2">
                <header><h3>Applications</h3><small>by status</small></header>
                <ul class="bd-chips">
                  <li v-for="row in applicationRows" :key="row.key" :class="`is-${row.key}`"><span>{{ row.key }}</span><strong>{{ row.n }}</strong></li>
                  <li v-if="!applicationRows.length" class="bd-empty">No applications yet.</li>
                </ul>
              </article>

              <article class="bd-card" style="--i: 3">
                <header><h3>Panel health</h3><small>{{ (stats?.panels ?? []).filter(p => p.visible).length }}/{{ stats?.panels.length ?? 0 }} live</small></header>
                <ul class="bd-panel-health">
                  <li v-for="panel in stats?.panels ?? []" :key="panel.key" :class="panel.visible ? 'is-live' : panel.configured ? 'is-missing' : 'is-unset'">
                    <span class="bd-pulse" aria-hidden="true"></span>
                    <span>{{ panel.key }}</span>
                    <small>{{ panel.visible ? `#${panel.channelName}` : panel.configured ? 'channel missing' : 'not set' }}</small>
                  </li>
                </ul>
              </article>

              <article class="bd-card" style="--i: 4">
                <header><h3>Recent activity</h3><button type="button" class="bd-link" @click="selectTab('activity')">View all →</button></header>
                <p v-if="!activity.length" class="bd-empty">Nothing changed from this dashboard yet.</p>
                <ul v-else class="bd-feed">
                  <li v-for="item in activity.slice(0, 6)" :key="item.created_at + item.target">
                    <span class="bd-feed-dot" aria-hidden="true"></span>
                    <div><strong>{{ activityLabel(item.target) }}</strong><small>{{ timeAgo(item.created_at) }} · staff {{ item.actor_id ?? 'unknown' }}</small></div>
                  </li>
                </ul>
              </article>
            </section>
          </template>

          <!-- ACTIVITY -->
          <section v-else-if="tab === 'activity'" class="bd-card bd-wide">
            <header><h3>Activity log</h3><small>every change made from this dashboard</small></header>
            <p v-if="!activity.length" class="bd-empty">No changes recorded yet.</p>
            <table v-else class="bd-table">
              <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
              <tbody>
                <tr v-for="item in activity" :key="item.created_at + item.target">
                  <td>{{ discordTime(item.created_at) }}</td>
                  <td><code>{{ item.actor_id ?? 'unknown' }}</code><small v-if="item.actor_role"> {{ item.actor_role }}</small></td>
                  <td>{{ activityLabel(item.target) }}</td>
                  <td><small>{{ item.target }}</small></td>
                </tr>
              </tbody>
            </table>
          </section>

          <!-- LICENSE CHECKS -->
          <template v-else-if="tab === 'licenses'">
            <p v-if="licenseError" class="bd-notice is-error" role="alert">{{ licenseError }}</p>
            <div v-else-if="licenseLoading && !licenseOverview" class="bd-skeleton-grid" role="status"><div v-for="n in 6" :key="n" class="bd-skeleton" :style="{ '--i': n }"></div></div>
            <template v-else-if="licenseOverview">
              <section class="bd-stats">
                <article class="bd-stat" style="--i: 0"><span>Active licenses</span><strong>{{ licenseOverview.licenses.active }}</strong><small>of {{ licenseOverview.licenses.total }}</small></article>
                <article class="bd-stat is-warn" style="--i: 1"><span>Revoked / suspended</span><strong>{{ licenseOverview.licenses.revoked }} / {{ licenseOverview.licenses.suspended }}</strong></article>
                <article class="bd-stat" style="--i: 2"><span>Checks today</span><strong>{{ licenseOverview.validations.today }}</strong><small>{{ licenseOverview.validations.last7d }} this week</small></article>
                <article class="bd-stat" style="--i: 3"><span>Live servers</span><strong>{{ licenseOverview.servers.activeLast24h }}</strong><small>{{ licenseOverview.servers.activeLast7d }} in 7 days</small></article>
                <article class="bd-stat" :class="{ 'is-warn': licenseOverview.suspicious.open > 0 }" style="--i: 4"><span>Suspicious, open</span><strong>{{ licenseOverview.suspicious.open }}</strong></article>
                <article class="bd-stat" style="--i: 5"><span>Customers</span><strong>{{ licenseOverview.customers.total }}</strong><small>{{ licenseOverview.customers.banned }} banned</small></article>
              </section>

              <section class="bd-two">
                <article class="bd-card bd-wide" style="--i: 0">
                  <header><h3>Every license check</h3><small>page {{ licensePage }} of {{ licensePages }} · {{ licenseChecks?.total ?? 0 }} total</small></header>
                  <p v-if="!licenseChecks?.items.length" class="bd-empty">No license checks recorded.</p>
                  <table v-else class="bd-table">
                    <thead><tr><th>When</th><th>Result</th><th>License</th><th>Detail</th></tr></thead>
                    <tbody>
                      <tr v-for="check in licenseChecks.items" :key="check.auditId">
                        <td>{{ discordTime(check.createdAt) }}</td>
                        <td><span class="bd-pill" :class="`is-${checkResult(check.details).tone}`">{{ checkResult(check.details).label }}</span></td>
                        <td><code>{{ check.entityId.slice(0, 8) }}</code></td>
                        <td><small>{{ checkResult(check.details).detail }}</small></td>
                      </tr>
                    </tbody>
                  </table>
                  <div class="bd-pager">
                    <button type="button" :disabled="licensePage <= 1 || licenseLoading" @click="loadLicenses(licensePage - 1)">← Newer</button>
                    <span>{{ licensePage }} / {{ licensePages }}</span>
                    <button type="button" :disabled="licensePage >= licensePages || licenseLoading" @click="loadLicenses(licensePage + 1)">Older →</button>
                  </div>
                </article>

                <article class="bd-card" style="--i: 1">
                  <header><h3>Suspicious attempts</h3><small>open</small></header>
                  <p v-if="!licenseSuspicious?.items.length" class="bd-empty">Nothing flagged.</p>
                  <ul v-else class="bd-feed">
                    <li v-for="event in licenseSuspicious.items" :key="event.id">
                      <span class="bd-feed-dot is-warn" aria-hidden="true"></span>
                      <div><strong>{{ event.kind }}</strong><small>{{ timeAgo(event.createdAt) }} · IP {{ event.sourceIp ?? 'unknown' }}</small></div>
                    </li>
                  </ul>
                </article>
              </section>
            </template>
          </template>

          <!-- PANELS -->
          <section v-else-if="tab === 'panels'" class="bd-panels">
            <p v-if="saveMessage.panels" class="bd-notice">{{ saveMessage.panels }}</p>
            <article v-for="(panel, i) in stats?.panels ?? []" :key="panel.key" class="bd-card bd-panel" :style="{ '--i': i }">
              <header>
                <h3>{{ panel.key }}</h3>
                <span class="bd-pill" :class="panel.visible ? 'is-ok' : panel.configured ? 'is-no' : 'is-neutral'">{{ panel.visible ? 'Live' : panel.configured ? 'Channel missing' : 'Not set' }}</span>
              </header>
              <p class="bd-muted">{{ panel.visible ? `Posted in #${panel.channelName}` : 'Choose a channel and post the panel.' }}</p>
              <div v-if="['rules','wiki','prices','tickets','applications'].includes(panel.key)" class="bd-actions">
                <select v-model="postChannel[panel.key]"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
                <button type="button" class="bd-primary" :disabled="saving[`post:${panel.key}`]" @click="postPanel(panel.key as 'rules')">{{ saving[`post:${panel.key}`] ? 'Posting…' : 'Post panel' }}</button>
              </div>
              <div v-if="panel.key === 'tickets'" class="bd-actions">
                <button type="button" :disabled="saving['refresh:tickets']" @click="refreshWaitTimes">{{ saving['refresh:tickets'] ? 'Refreshing…' : 'Refresh wait times' }}</button>
              </div>
              <button type="button" class="bd-link" @click="selectTab(panel.key as Tab)">Edit {{ panel.key }} →</button>
              <p v-if="saveMessage[panel.key]" class="bd-save-msg">{{ saveMessage[panel.key] }}</p>
            </article>
          </section>

          <!-- WELCOME -->
          <section v-else-if="tab === 'welcome'" class="bd-card bd-form">
            <label class="bd-check"><input type="checkbox" v-model="config.welcome.enabled" /> Post a welcome message when someone joins</label>
            <label>Channel<select v-model="config.welcome.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
            <label>Title<input v-model="config.welcome.title" maxlength="200" /></label>
            <label>Message<textarea v-model="config.welcome.message" rows="4" maxlength="1500"></textarea><small>Use {user}, {server}, {memberCount} as placeholders.</small></label>
            <label class="bd-check"><input type="checkbox" v-model="config.welcome.showAvatar" /> Show the new member's avatar</label>
            <div class="bd-actions">
              <button type="button" class="bd-primary" :disabled="saving.welcome" @click="saveSection('welcome', 'Welcome')">{{ saving.welcome ? 'Saving…' : 'Save welcome' }}</button>
              <span class="bd-save-msg">{{ saveMessage.welcome }}</span>
            </div>
          </section>

          <!-- RULES -->
          <section v-else-if="tab === 'rules'" class="bd-card bd-form">
            <label>Channel<select v-model="config.rules.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
            <label>Panel title<input v-model="config.rules.title" maxlength="200" /></label>
            <div class="bd-list">
              <div v-for="(rule, i) in config.rules.rules" :key="i" class="bd-row">
                <input v-model="rule.heading" placeholder="Heading" maxlength="80" />
                <textarea v-model="rule.body" placeholder="Body" rows="2" maxlength="400"></textarea>
                <button type="button" class="bd-remove" @click="removeRow(config.rules.rules, i)" aria-label="Remove rule">&times;</button>
              </div>
              <button type="button" class="bd-add" @click="addRow(config.rules.rules, { heading: '', body: '' })">+ Add rule</button>
            </div>
            <div class="bd-actions">
              <button type="button" class="bd-primary" :disabled="saving.rules" @click="saveSection('rules', 'Rules')">{{ saving.rules ? 'Saving…' : 'Save rules' }}</button>
              <span class="bd-save-msg">{{ saveMessage.rules }}</span>
            </div>
          </section>

          <!-- WIKI -->
          <section v-else-if="tab === 'wiki'" class="bd-card bd-form">
            <label>Channel<select v-model="config.wiki.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
            <div class="bd-list">
              <div v-for="(link, i) in config.wiki.links" :key="i" class="bd-row bd-row-inline">
                <input v-model="link.label" placeholder="Label" maxlength="60" />
                <input v-model="link.url" placeholder="https://…" maxlength="300" />
                <button type="button" class="bd-remove" @click="removeRow(config.wiki.links, i)" aria-label="Remove link">&times;</button>
              </div>
              <button type="button" class="bd-add" @click="addRow(config.wiki.links, { label: '', url: '' })">+ Add link</button>
            </div>
            <div class="bd-actions">
              <button type="button" class="bd-primary" :disabled="saving.wiki" @click="saveSection('wiki', 'Wiki')">{{ saving.wiki ? 'Saving…' : 'Save wiki' }}</button>
              <span class="bd-save-msg">{{ saveMessage.wiki }}</span>
            </div>
          </section>

          <!-- PRICES -->
          <section v-else-if="tab === 'prices'" class="bd-card bd-form">
            <label>Channel<select v-model="config.prices.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
            <div class="bd-list">
              <div v-for="(tier, i) in config.prices.tiers" :key="i" class="bd-row bd-row-inline">
                <input v-model="tier.name" placeholder="Tier name" maxlength="60" />
                <input v-model="tier.price" placeholder="Price" maxlength="30" />
                <textarea v-model="tier.body" placeholder="Description" rows="2" maxlength="300"></textarea>
                <button type="button" class="bd-remove" @click="removeRow(config.prices.tiers, i)" aria-label="Remove tier">&times;</button>
              </div>
              <button type="button" class="bd-add" @click="addRow(config.prices.tiers, { name: '', price: '', body: '' })">+ Add tier</button>
            </div>
            <label>Footer note<textarea v-model="config.prices.note" rows="2" maxlength="300"></textarea></label>
            <div class="bd-actions">
              <button type="button" class="bd-primary" :disabled="saving.prices" @click="saveSection('prices', 'Prices')">{{ saving.prices ? 'Saving…' : 'Save prices' }}</button>
              <span class="bd-save-msg">{{ saveMessage.prices }}</span>
            </div>
          </section>

          <!-- TICKETS -->
          <template v-else-if="tab === 'tickets'">
            <section class="bd-stats bd-stats-sm">
              <article class="bd-stat" style="--i: 0"><span>Open</span><strong>{{ openTickets.length }}</strong></article>
              <article class="bd-stat" style="--i: 1"><span>Closed</span><strong>{{ tickets.length - openTickets.length }}</strong></article>
              <article class="bd-stat" style="--i: 2"><span>Total</span><strong>{{ tickets.length }}</strong></article>
              <article class="bd-stat" style="--i: 3"><span>Categories</span><strong>{{ config.tickets.categories.length }}</strong></article>
            </section>

            <section class="bd-card bd-wide">
              <header><h3>Open tickets</h3><small>{{ openTickets.length }} active</small></header>
              <p v-if="!openTickets.length" class="bd-empty">No open tickets.</p>
              <table v-else class="bd-table">
                <thead><tr><th>Opened</th><th>Category</th><th>Opener</th><th>Channel</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="t in openTickets" :key="t.channel_id">
                    <td>{{ timeAgo(t.created_at) }}</td>
                    <td>{{ categoryLabel(t.category_key) }}</td>
                    <td><code>{{ t.opener_id }}</code></td>
                    <td><code>#{{ t.channel_id }}</code></td>
                    <td class="bd-row-actions">
                      <template v-if="confirmDelete !== t.channel_id">
                        <button type="button" :disabled="acting[t.channel_id]" @click="closeTicket(t)">{{ acting[t.channel_id] ? 'Working…' : 'Close' }}</button>
                        <button type="button" class="bd-danger-soft" :disabled="acting[t.channel_id]" @click="confirmDelete = t.channel_id">Delete</button>
                      </template>
                      <template v-else>
                        <span class="bd-muted">Delete this ticket and its channel?</span>
                        <button type="button" class="bd-decline" :disabled="acting[t.channel_id]" @click="deleteTicket(t)">Yes, delete</button>
                        <button type="button" @click="confirmDelete = null">Cancel</button>
                      </template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </section>

            <section class="bd-card bd-form">
              <header><h3>Ticket setup</h3><small>defaults for every category; a category's own settings override them</small></header>
              <label>Panel channel<select v-model="config.tickets.panelChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Transcript channel<select v-model="config.tickets.transcriptChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Default ticket category (Discord category new ticket channels go under)<select v-model="config.tickets.parentCategoryId"><option :value="null">— same as panel —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Default opening message<textarea v-model="config.tickets.openingMessage" rows="3" maxlength="4000" placeholder="Leave blank for the built-in message. Use {user} to mention the person who opened the ticket."></textarea></label>
              <fieldset class="bd-roles"><legend>Staff roles (pinged and can view every ticket)</legend>
                <label v-for="r in roles" :key="r.id" class="bd-check"><input type="checkbox" :checked="config.tickets.staffRoleIds.includes(r.id)" @change="toggleStaffRole(r.id)" /> {{ r.name }}</label>
              </fieldset>
              <div class="bd-list">
                <div v-for="(cat, i) in config.tickets.categories" :key="i" class="bd-role-editor">
                  <div class="bd-row-inline">
                    <input v-model="cat.emoji" placeholder="Emoji" maxlength="8" class="bd-mini" />
                    <input v-model="cat.label" placeholder="Label" maxlength="40" />
                    <input v-model="cat.key" placeholder="key" maxlength="20" class="bd-mini" />
                    <button type="button" class="bd-remove" @click="removeRow(config.tickets.categories, i)" aria-label="Remove category">&times;</button>
                  </div>
                  <textarea v-model="cat.description" placeholder="Description" rows="2" maxlength="150"></textarea>
                  <label>Ticket category for this type<select v-model="cat.parentCategoryId"><option :value="null">— use default —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
                  <label>Opening message for this type<textarea v-model="cat.openingMessage" rows="2" maxlength="4000" placeholder="Leave blank to use the default. Use {user} to mention the opener."></textarea></label>
                  <div class="bd-form-block">
                    <label class="bd-check"><input type="checkbox" :checked="!!cat.form?.enabled" @change="setCategoryForm(cat, ($event.target as HTMLInputElement).checked)" /> Show a form before this ticket opens</label>
                    <template v-if="cat.form?.enabled">
                      <div v-for="(f, j) in cat.form.fields" :key="j" class="bd-row-inline">
                        <input v-model="f.label" placeholder="Question" maxlength="45" />
                        <select v-model="f.style" class="bd-mini"><option value="short">Short</option><option value="paragraph">Paragraph</option></select>
                        <label class="bd-check"><input type="checkbox" v-model="f.required" /> Required</label>
                        <button type="button" class="bd-remove" @click="removeFormField(cat, j)" aria-label="Remove question">&times;</button>
                      </div>
                      <button type="button" class="bd-add bd-add-sm" :disabled="cat.form.fields.length >= 5" @click="addFormField(cat)">+ Add question (max 5)</button>
                    </template>
                  </div>
                </div>
                <button type="button" class="bd-add" @click="addRow(config.tickets.categories, { key: '', label: '', emoji: '💬', description: '' })">+ Add category</button>
              </div>
              <div class="bd-actions">
                <button type="button" class="bd-primary" :disabled="saving.tickets" @click="saveSection('tickets', 'Tickets')">{{ saving.tickets ? 'Saving…' : 'Save ticket setup' }}</button>
                <select v-model="postChannel.tickets"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
                <button type="button" :disabled="saving['post:tickets']" @click="postPanel('tickets')">{{ saving['post:tickets'] ? 'Posting…' : 'Post panel' }}</button>
                <span class="bd-save-msg">{{ saveMessage.tickets }}</span>
              </div>
            </section>

            <details v-if="closedTickets.length" class="bd-card bd-history">
              <summary>Recently closed ({{ closedTickets.length }})</summary>
              <table class="bd-table"><tbody><tr v-for="t in closedTickets" :key="t.channel_id"><td>{{ categoryLabel(t.category_key) }}</td><td><code>#{{ t.channel_id }}</code></td><td>{{ t.closed_at ? discordTime(t.closed_at) : '' }}</td></tr></tbody></table>
            </details>
          </template>

          <!-- APPLICATIONS -->
          <template v-else-if="tab === 'applications'">
            <section class="bd-stats bd-stats-sm">
              <article class="bd-stat is-warn" style="--i: 0"><span>Pending</span><strong>{{ pendingApplications.length }}</strong></article>
              <article class="bd-stat" style="--i: 1"><span>Accepted</span><strong>{{ applications.filter(a => a.status === 'accepted').length }}</strong></article>
              <article class="bd-stat" style="--i: 2"><span>Declined</span><strong>{{ applications.filter(a => a.status === 'declined').length }}</strong></article>
              <article class="bd-stat" style="--i: 3"><span>Roles open</span><strong>{{ config.applications.roles.length }}</strong></article>
            </section>

            <section class="bd-card bd-wide">
              <header><h3>Review queue</h3><small>{{ pendingApplications.length }} waiting</small></header>
              <p v-if="!pendingApplications.length" class="bd-empty">Nothing waiting on review.</p>
              <ul v-else class="bd-queue">
                <li v-for="a in pendingApplications" :key="a.id">
                  <div>
                    <strong>{{ a.role_key }}</strong>
                    <small>applicant <code>{{ a.applicant_id }}</code> · {{ timeAgo(a.created_at) }}</small>
                    <details><summary>Answers</summary><dl><template v-for="(answer, question) in a.answers" :key="question"><dt>{{ question }}</dt><dd>{{ answer }}</dd></template></dl></details>
                  </div>
                  <div class="bd-decision">
                    <button type="button" class="bd-accept" :disabled="acting[a.id]" @click="decideApplication(a, 'accepted')">Accept</button>
                    <button type="button" class="bd-decline" :disabled="acting[a.id]" @click="decideApplication(a, 'declined')">Decline</button>
                  </div>
                </li>
              </ul>
            </section>

            <section class="bd-card bd-form">
              <header><h3>Application setup</h3></header>
              <label>Panel channel<select v-model="config.applications.panelChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Pending review channel<select v-model="config.applications.pendingChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Accepted log channel<select v-model="config.applications.acceptedChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <label>Declined log channel<select v-model="config.applications.declinedChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <fieldset class="bd-roles"><legend>Reviewer roles</legend>
                <label v-for="r in roles" :key="r.id" class="bd-check"><input type="checkbox" :checked="config.applications.reviewerRoleIds.includes(r.id)" @change="toggleReviewerRole(r.id)" /> {{ r.name }}</label>
              </fieldset>
              <div class="bd-list">
                <div v-for="(role, i) in config.applications.roles" :key="i" class="bd-role-editor">
                  <div class="bd-row-inline"><input v-model="role.emoji" placeholder="Emoji" maxlength="8" class="bd-mini" /><input v-model="role.label" placeholder="Label" maxlength="40" /><input v-model="role.key" placeholder="key" maxlength="20" class="bd-mini" /><button type="button" class="bd-remove" @click="removeRow(config.applications.roles, i)" aria-label="Remove role">&times;</button></div>
                  <div v-for="(q, qi) in role.questions" :key="qi" class="bd-row-inline"><input v-model="role.questions[qi]" placeholder="Question" maxlength="150" /><button type="button" class="bd-remove" @click="removeQuestion(role, qi)" aria-label="Remove question">&times;</button></div>
                  <button type="button" class="bd-add bd-add-sm" @click="addQuestion(role)">+ Add question</button>
                </div>
                <button type="button" class="bd-add" @click="addRow(config.applications.roles, { key: '', label: '', emoji: 'mail', questions: [''] })">+ Add role</button>
              </div>
              <div class="bd-actions">
                <button type="button" class="bd-primary" :disabled="saving.applications" @click="saveSection('applications', 'Applications')">{{ saving.applications ? 'Saving…' : 'Save application setup' }}</button>
                <select v-model="postChannel.applications"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
                <button type="button" :disabled="saving['post:applications']" @click="postPanel('applications')">{{ saving['post:applications'] ? 'Posting…' : 'Post panel' }}</button>
                <span class="bd-save-msg">{{ saveMessage.applications }}</span>
              </div>
            </section>

            <details v-if="decidedApplications.length" class="bd-card bd-history">
              <summary>Recently decided ({{ decidedApplications.length }})</summary>
              <table class="bd-table"><tbody><tr v-for="a in decidedApplications" :key="a.id"><td>{{ a.role_key }}</td><td><code>{{ a.applicant_id }}</code></td><td><span class="bd-pill" :class="a.status === 'accepted' ? 'is-ok' : 'is-no'">{{ a.status }}</span></td></tr></tbody></table>
            </details>
          </template>

          <!-- GIVEAWAYS -->
          <template v-else-if="tab === 'giveaways'">
            <section class="bd-stats bd-stats-sm">
              <article class="bd-stat" style="--i: 0"><span>Running</span><strong>{{ activeGiveaways.length }}</strong></article>
              <article class="bd-stat" style="--i: 1"><span>Ended</span><strong>{{ endedGiveaways.length }}</strong></article>
              <article class="bd-stat" style="--i: 2"><span>Entries (running)</span><strong>{{ activeGiveaways.reduce((sum, g) => sum + g.entries.length, 0) }}</strong></article>
            </section>
            <section class="bd-card bd-form">
              <label>Default channel<select v-model="config.giveaways.defaultChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
              <div class="bd-actions"><button type="button" class="bd-primary" :disabled="saving.giveaways" @click="saveSection('giveaways', 'Giveaways')">{{ saving.giveaways ? 'Saving…' : 'Save default channel' }}</button><span class="bd-save-msg">{{ saveMessage.giveaways }}</span></div>
              <p class="bd-hint">Start new giveaways with <code>/giveaway start</code> in Discord. Here you can end or reroll them.</p>
            </section>
            <section class="bd-card bd-wide">
              <header><h3>Running</h3></header>
              <p v-if="!activeGiveaways.length" class="bd-empty">No giveaways running.</p>
              <ul v-else class="bd-queue">
                <li v-for="g in activeGiveaways" :key="g.message_id">
                  <div><strong>{{ g.prize }}</strong><small>{{ g.entries.length }} entries · {{ g.winner_count }} winner{{ g.winner_count === 1 ? '' : 's' }} · ends {{ discordTime(g.ends_at) }}</small></div>
                  <div class="bd-decision"><button type="button" :disabled="acting[g.message_id]" @click="giveawayAction(g, 'end')">{{ acting[g.message_id] ? 'Working…' : 'End now' }}</button></div>
                </li>
              </ul>
            </section>
            <section v-if="endedGiveaways.length" class="bd-card bd-wide">
              <header><h3>Recently ended</h3></header>
              <ul class="bd-queue">
                <li v-for="g in endedGiveaways" :key="g.message_id"><div><strong>{{ g.prize }}</strong><small>{{ g.winners.length }} winner{{ g.winners.length === 1 ? '' : 's' }}</small></div><div class="bd-decision"><button type="button" :disabled="acting[g.message_id]" @click="giveawayAction(g, 'reroll')">{{ acting[g.message_id] ? 'Working…' : 'Reroll' }}</button></div></li>
              </ul>
            </section>
          </template>

          <!-- POLLS -->
          <template v-else-if="tab === 'polls'">
            <section class="bd-stats bd-stats-sm">
              <article class="bd-stat" style="--i: 0"><span>Open</span><strong>{{ openPollCount }}</strong></article>
              <article class="bd-stat" style="--i: 1"><span>Total</span><strong>{{ polls.length }}</strong></article>
              <article class="bd-stat" style="--i: 2"><span>Votes cast</span><strong>{{ polls.reduce((sum, p) => sum + Object.values(p.votes).reduce((a, b) => a + b, 0), 0) }}</strong></article>
            </section>
            <section class="bd-card bd-wide">
              <header><h3>Polls</h3></header>
              <p v-if="!polls.length" class="bd-empty">No polls yet.</p>
              <div v-else class="bd-poll-grid">
                <article v-for="(p, i) in polls" :key="p.message_id" class="bd-poll" :style="{ '--i': i }">
                  <header><strong>{{ p.question }}</strong><span class="bd-pill" :class="p.closed ? 'is-no' : 'is-ok'">{{ p.closed ? 'Closed' : 'Open' }}</span></header>
                  <ul>
                    <li v-for="(opt, oi) in p.options" :key="oi">
                      <span>{{ opt }}</span>
                      <div class="bd-hbar"><i :style="{ '--w': `${Math.round(((p.votes[String(oi)] ?? 0) / Math.max(1, ...p.options.map((_, k) => p.votes[String(k)] ?? 0))) * 100)}%` }"></i></div>
                      <strong>{{ p.votes[String(oi)] ?? 0 }}</strong>
                    </li>
                  </ul>
                  <small>{{ timeAgo(p.created_at) }}</small>
                </article>
              </div>
            </section>
          </template>
        </div>
      </Transition>
    </main>
  </div>
</template>

<style scoped>
.bd-app { --bd-accent: #7c6cff; --bd-accent-2: #38e4e0; --bd-ok: #39e67a; --bd-warn: #ffb86b; --bd-bad: #ff5a6e; --bd-line: #26224e; --bd-card: #0f0d24;
  display: grid; grid-template-columns: 252px minmax(0, 1fr); min-height: calc(100vh - 64px); width: 100%; color: #eeeaff; background: radial-gradient(1200px 500px at 20% -10%, #2a1a5a40, transparent 60%), #07070f; }
.bd-app button { font: inherit; cursor: pointer; }
.bd-app button:disabled { opacity: .5; cursor: not-allowed; }
.bd-app :is(button, summary, input, select, textarea):focus-visible { outline: 2px solid var(--bd-accent); outline-offset: 2px; }

/* Sidebar */
.bd-side { position: sticky; top: 64px; align-self: start; height: calc(100vh - 64px); overflow-y: auto; padding: 22px 16px; border-right: 1px solid var(--bd-line); background: #0a0a18cc; backdrop-filter: blur(10px); display: flex; flex-direction: column; gap: 18px; }
.bd-brand { display: flex; align-items: center; gap: 12px; }
.bd-brand strong { display: block; font-size: .95rem; letter-spacing: -.01em; }
.bd-brand small { color: #8f86c2; font-size: .7rem; }
.bd-logo { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 11px; background: linear-gradient(135deg, #7c6cff, #38e4e0); color: #07070f; font-weight: 800; box-shadow: 0 8px 24px #7c6cff55; }
.bd-live { display: flex; align-items: center; gap: 8px; padding: 9px 12px; border: 1px solid #2d2a5c; border-radius: 10px; background: #12102a; font-size: .74rem; }
.bd-live small { margin-left: auto; color: #8f86c2; }
.bd-live.is-down { border-color: #5a2636; color: #ffb4bd; }
.bd-pulse { position: relative; width: 8px; height: 8px; border-radius: 50%; background: var(--bd-ok); flex: 0 0 auto; }
.bd-pulse::after { content: ""; position: absolute; inset: -4px; border-radius: 50%; border: 2px solid var(--bd-ok); animation: bd-ping 1.8s ease-out infinite; }
.bd-live.is-down .bd-pulse, .bd-panel-health .is-missing .bd-pulse { background: var(--bd-bad); }
.bd-live.is-down .bd-pulse::after { border-color: var(--bd-bad); }
.bd-nav { display: flex; flex-direction: column; gap: 3px; }
.bd-nav-group { margin: 0 0 6px; color: #5f5790; font: 650 .62rem/1 var(--vp-font-family-mono); letter-spacing: .14em; text-transform: uppercase; }
.bd-nav-item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border: 1px solid transparent; border-radius: 10px; background: transparent; color: #b7b0dd; font-size: .8rem; font-weight: 600; text-align: left; transition: background .18s, color .18s, transform .18s; }
.bd-nav-item:hover { background: #17143a; color: #fff; transform: translateX(2px); }
.bd-nav-item.is-active { background: linear-gradient(90deg, #2a2466, #1a1747); border-color: #4a3fa0; color: #fff; box-shadow: inset 3px 0 0 var(--bd-accent); }
.bd-nav-icon { display: inline-flex; width: 22px; justify-content: center; color: #a99cff; }
.bd-badge { margin-left: auto; min-width: 20px; padding: 2px 7px; border-radius: 999px; background: #3b2fa0; color: #fff; font-size: .66rem; text-align: center; }
.bd-badge.is-warn { background: #7a4a12; color: #ffe2b5; }

/* Main */
.bd-main { padding: clamp(18px, 3vw, 36px); min-width: 0; }
.bd-top { display: flex; justify-content: space-between; align-items: flex-end; flex-wrap: wrap; gap: 16px; margin-bottom: 24px; }
.bd-eyebrow { margin: 0 0 6px; color: var(--bd-accent-2); font: 650 .62rem/1.4 var(--vp-font-family-mono); letter-spacing: .13em; text-transform: uppercase; }
.bd-top h1 { margin: 0; font-size: clamp(1.6rem, 3vw, 2.4rem); letter-spacing: -.04em; line-height: 1.1; color: #fbfaff; }
.bd-top-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 14px; color: #8f86c2; font-size: .74rem; }
.bd-top-meta strong { color: #e6e1ff; }
.bd-refresh { display: flex; align-items: center; gap: 7px; padding: 8px 14px; border: 1px solid #3a3380; border-radius: 10px; background: #17143a; color: #d8d2ff; font-weight: 650; font-size: .76rem; transition: background .18s; }
.bd-refresh:hover:not(:disabled) { background: #221e52; }
.bd-refresh .is-spinning { display: inline-block; animation: bd-spin 1s linear infinite; }

.bd-notice { margin: 0 0 16px; padding: 12px 14px; border: 1px solid #3b3570; border-radius: 12px; background: #15123a; color: #d7d2ff; font-size: .8rem; animation: bd-rise .35s ease both; }
.bd-notice.is-error { border-color: #6a3246; background: #2a1119; color: #ffb4bd; }
.bd-save-msg { color: #9fe7c8; font-size: .74rem; }
.bd-muted { color: #8f86c2; font-size: .76rem; margin: 0; }
.bd-hint { margin: 0; color: #948bc2; font-size: .74rem; }
.bd-empty { margin: 0; padding: 18px; border: 1px dashed #39336b; border-radius: 12px; color: #aaa2d6; font-size: .8rem; text-align: center; }
.bd-link { padding: 0; border: 0; background: none; color: #a99cff; font-size: .76rem; font-weight: 650; }

.bd-view { display: flex; flex-direction: column; gap: 18px; }
.bd-view-enter-active, .bd-view-leave-active { transition: opacity .22s ease, transform .22s ease; }
.bd-view-enter-from { opacity: 0; transform: translateY(10px); }
.bd-view-leave-to { opacity: 0; transform: translateY(-6px); }

/* Cards and stats */
.bd-card { position: relative; padding: 20px; border: 1px solid var(--bd-line); border-radius: 16px; background: linear-gradient(165deg, #15123a, #0b0a1c); animation: bd-rise .5s cubic-bezier(.2,.7,.2,1) both; animation-delay: calc(var(--i, 0) * 60ms); transition: transform .2s ease, border-color .2s ease, box-shadow .2s ease; }
.bd-card:hover { transform: translateY(-2px); border-color: #3b3580; box-shadow: 0 14px 30px #00000055; }
.bd-card > header { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.bd-card h3 { margin: 0; font-size: .95rem; letter-spacing: -.01em; color: #f1eeff; }
.bd-card header small { color: #8f86c2; font-size: .7rem; }
.bd-wide { width: 100%; }
.bd-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.bd-stats-sm { grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); }
.bd-stat { position: relative; overflow: hidden; padding: 18px; border: 1px solid var(--bd-line); border-radius: 16px; background: linear-gradient(160deg, #181541, #0c0a1e); animation: bd-rise .5s cubic-bezier(.2,.7,.2,1) both; animation-delay: calc(var(--i, 0) * 55ms); transition: transform .2s ease, border-color .2s; }
.bd-stat::before { content: ""; position: absolute; inset: 0 0 auto; height: 2px; background: linear-gradient(90deg, var(--bd-accent), var(--bd-accent-2)); opacity: .8; }
.bd-stat:hover { transform: translateY(-2px); border-color: #3b3580; }
.bd-stat.is-warn::before { background: linear-gradient(90deg, #ffb86b, #ff7a59); }
.bd-stat span { display: block; color: #a79cdb; font-size: .7rem; font-weight: 650; letter-spacing: .04em; text-transform: uppercase; }
.bd-stat strong { display: block; margin-top: 10px; font-size: clamp(1.5rem, 2.6vw, 2rem); letter-spacing: -.03em; font-variant-numeric: tabular-nums; color: #fbfaff; }
.bd-stat strong small { margin-left: 4px; font-size: .7rem; color: #8f86c2; }
.bd-stat > small { display: block; margin-top: 4px; color: #8f86c2; font-size: .7rem; }
.bd-two { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 16px; }
.bd-three { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
@media (max-width: 1100px) { .bd-two, .bd-three { grid-template-columns: 1fr; } }

/* Charts */
.bd-bars { display: grid; grid-template-columns: repeat(14, 1fr); align-items: end; gap: 6px; height: 180px; padding-top: 10px; }
.bd-bar { position: relative; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
.bd-bar-fill { display: block; width: 100%; height: var(--h); border-radius: 7px 7px 3px 3px; background: linear-gradient(180deg, var(--bd-accent-2), var(--bd-accent)); box-shadow: 0 0 18px #7c6cff40; transform-origin: bottom; animation: bd-grow .8s cubic-bezier(.2,.7,.2,1) both; animation-delay: calc(var(--i) * 45ms + 150ms); }
.bd-bar:hover .bd-bar-fill { filter: brightness(1.25); }
.bd-bar small { position: absolute; bottom: calc(var(--h) + 4px); color: #cfc8ff; font-size: .62rem; font-variant-numeric: tabular-nums; }
.bd-bar-axis { display: flex; justify-content: space-between; margin-top: 10px; color: #7e76ad; font-size: .66rem; }
.bd-hbars { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
.bd-hbars li, .bd-poll li { display: grid; grid-template-columns: minmax(90px, 1fr) minmax(0, 2fr) auto; align-items: center; gap: 12px; font-size: .78rem; }
.bd-hbars strong, .bd-poll strong { font-variant-numeric: tabular-nums; color: #e6e1ff; }
.bd-hbar { height: 8px; border-radius: 999px; background: #1d1a44; overflow: hidden; }
.bd-hbar i { display: block; height: 100%; width: var(--w); border-radius: inherit; background: linear-gradient(90deg, var(--bd-accent), var(--bd-accent-2)); transform-origin: left; animation: bd-grow-x .9s cubic-bezier(.2,.7,.2,1) both; }

/* Chips, pills, feeds */
.bd-chips, .bd-panel-health { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 8px; }
.bd-chips li { display: flex; align-items: center; gap: 10px; padding: 8px 12px; border-radius: 10px; background: #1a1745; font-size: .76rem; text-transform: capitalize; }
.bd-chips strong { color: #fff; }
.bd-chips .is-pending { background: #3a2a12; color: #ffe2b5; }
.bd-chips .is-accepted { background: #12311f; color: #a8f0c8; }
.bd-chips .is-declined { background: #35131b; color: #ffb4bd; }
.bd-panel-health li { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px 12px; border: 1px solid var(--bd-line); border-radius: 10px; background: #110f27; font-size: .76rem; text-transform: capitalize; }
.bd-panel-health li small { margin-left: auto; color: #8f86c2; text-transform: none; }
.bd-panel-health .is-live .bd-pulse { background: var(--bd-ok); }
.bd-panel-health .is-unset .bd-pulse { background: #4c4680; }
.bd-pill { display: inline-block; padding: 3px 9px; border-radius: 999px; background: #1d1a44; color: #c9c1ff; font-size: .66rem; font-weight: 650; white-space: nowrap; }
.bd-pill.is-ok, .bd-pill.is-valid { background: #12311f; color: #a8f0c8; }
.bd-pill.is-no, .bd-pill.is-denied { background: #35131b; color: #ffb4bd; }
.bd-feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.bd-feed li { display: flex; gap: 10px; align-items: flex-start; }
.bd-feed strong { display: block; font-size: .78rem; color: #e9e4ff; }
.bd-feed small { color: #8f86c2; font-size: .68rem; }
.bd-feed-dot { width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: var(--bd-accent-2); box-shadow: 0 0 10px var(--bd-accent-2); flex: 0 0 auto; }
.bd-feed-dot.is-warn { background: var(--bd-warn); box-shadow: 0 0 10px var(--bd-warn); }

/* Tables and queues */
.bd-table { width: 100%; border-collapse: collapse; font-size: .78rem; }
.bd-table th { padding: 10px 12px; text-align: left; color: #8f86c2; font-size: .66rem; font-weight: 650; letter-spacing: .06em; text-transform: uppercase; border-bottom: 1px solid var(--bd-line); }
.bd-table td { padding: 11px 12px; border-bottom: 1px solid #1b1845; color: #dcd7ff; vertical-align: middle; }
.bd-table tbody tr { transition: background .15s; }
.bd-table tbody tr:hover { background: #15133a; }
.bd-table code, .bd-queue code { padding: 2px 6px; border-radius: 5px; background: #1e1a44; color: #c9c1ff; font-size: .7rem; }
.bd-table small { color: #8f86c2; }
.bd-row-actions { display: flex; gap: 8px; justify-content: flex-end; align-items: center; flex-wrap: wrap; }
.bd-queue { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.bd-queue li { display: flex; justify-content: space-between; gap: 14px; align-items: flex-start; padding: 14px; border: 1px solid #24204a; border-radius: 12px; background: #110f27a0; transition: border-color .2s; }
.bd-queue li:hover { border-color: #3d3785; }
.bd-queue strong { display: block; font-size: .84rem; color: #f1eeff; }
.bd-queue small { color: #8f86c2; font-size: .7rem; }
.bd-queue dl { margin: 8px 0 0; font-size: .72rem; }
.bd-queue dt { color: #a79cdb; font-weight: 650; margin-top: 6px; }
.bd-queue dd { margin: 2px 0 0; color: #d9d4ff; }
.bd-decision { display: flex; gap: 8px; flex-shrink: 0; }
.bd-accept, .bd-decline, .bd-danger-soft { border-radius: 8px; padding: 7px 12px; font-size: .72rem; border: 1px solid #312b63; }
.bd-accept { border-color: #2a6b4c !important; background: #122d20 !important; color: #8af0bd !important; }
.bd-decline { border-color: #6b2a3a !important; background: #2d1219 !important; color: #ff9fae !important; }
.bd-danger-soft { background: #2a1420; border-color: #4a2b3a; color: #ff9fae; }
.bd-pager { display: flex; justify-content: center; align-items: center; gap: 14px; margin-top: 14px; color: #8f86c2; font-size: .74rem; }
.bd-pager button { padding: 7px 12px; border: 1px solid #312b63; border-radius: 8px; background: #1a1740; color: #e9e5ff; font-size: .72rem; }
.bd-history summary { cursor: pointer; color: #b1a9d6; font-size: .8rem; font-weight: 650; }
.bd-history[open] summary { margin-bottom: 12px; }

/* Panels */
.bd-panels { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 16px; }
.bd-panel { display: flex; flex-direction: column; gap: 12px; }
.bd-panel > header h3 { text-transform: capitalize; }

/* Poll grid */
.bd-poll-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.bd-poll { padding: 16px; border: 1px solid var(--bd-line); border-radius: 14px; background: #110f27; animation: bd-rise .45s ease both; animation-delay: calc(var(--i, 0) * 50ms); }
.bd-poll header { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; margin-bottom: 10px; font-size: .84rem; color: #f1eeff; }
.bd-poll ul { list-style: none; margin: 0 0 8px; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.bd-poll li { grid-template-columns: minmax(70px, 1fr) minmax(0, 2fr) auto; }
.bd-poll small { color: #8f86c2; font-size: .68rem; }

/* Forms (shared with the editors) */
.bd-form { display: flex; flex-direction: column; gap: 16px; max-width: 860px; }
.bd-form > label { display: flex; flex-direction: column; gap: 6px; color: #cabfec; font-size: .74rem; font-weight: 600; }
.bd-form input, .bd-form select, .bd-form textarea, .bd-actions select, .bd-role-editor input, .bd-role-editor textarea, .bd-role-editor select, .bd-row input, .bd-row textarea, .bd-row-inline input, .bd-row-inline textarea { padding: 9px 11px; border: 1px solid #312b63; border-radius: 9px; background: #110f27; color: #f3f0ff; font: inherit; font-size: .82rem; transition: border-color .15s, box-shadow .15s; }
.bd-form input:focus, .bd-form select:focus, .bd-form textarea:focus { border-color: var(--bd-accent); box-shadow: 0 0 0 3px #7c6cff26; }
.bd-form textarea, .bd-row textarea, .bd-role-editor textarea { resize: vertical; font-family: inherit; }
.bd-form small { color: #847bb0; font-weight: 400; }
.bd-check { flex-direction: row !important; align-items: center; gap: 8px !important; }
.bd-check input { width: auto; }
.bd-roles { display: flex; flex-wrap: wrap; gap: 10px 18px; padding: 14px; border: 1px solid #27234e; border-radius: 12px; }
.bd-roles legend { padding: 0 6px; color: #cabfec; font-size: .73rem; font-weight: 650; }
.bd-list { display: flex; flex-direction: column; gap: 10px; }
.bd-row, .bd-row-inline { display: flex; gap: 8px; align-items: flex-start; }
.bd-row-inline input, .bd-row-inline textarea { flex: 1; min-width: 0; }
.bd-row > input, .bd-row > textarea { flex: 1; min-width: 0; }
.bd-mini { max-width: 90px; flex: 0 0 auto !important; }
.bd-role-editor { display: flex; flex-direction: column; gap: 8px; padding: 14px; border: 1px solid #241f4c; border-radius: 12px; background: #110f27a0; }
.bd-form-block { display: flex; flex-direction: column; gap: 8px; }
.bd-remove { flex-shrink: 0; width: 32px; height: 36px; border: 1px solid #4a2b3a; border-radius: 8px; background: #2a1420; color: #ff9fae; font-size: 1.1rem; line-height: 1; transition: transform .15s; }
.bd-remove:hover { transform: scale(1.08); }
.bd-add { align-self: flex-start; padding: 8px 14px; border: 1px dashed #463d8c; border-radius: 9px; background: transparent; color: #b6abff; font-size: .74rem; font-weight: 650; transition: background .15s; }
.bd-add:hover:not(:disabled) { background: #17143a; }
.bd-add-sm { padding: 5px 10px; font-size: .68rem; }
.bd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.bd-primary { padding: 10px 18px; border: 1px solid #5b4fd1; border-radius: 10px; background: linear-gradient(120deg, #6a5cf0, #4234b0); color: white; font-size: .78rem; font-weight: 650; box-shadow: 0 6px 18px #4234b033; transition: transform .15s, box-shadow .15s; }
.bd-primary:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 10px 24px #4234b055; }
.bd-actions > button:not(.bd-primary) { padding: 9px 14px; border: 1px solid #312b63; border-radius: 9px; background: #15123280; color: #d6d0ff; font-size: .76rem; }

/* Skeleton */
.bd-skeleton-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.bd-skeleton { height: 110px; border-radius: 16px; background: linear-gradient(90deg, #15123a 25%, #211d52 50%, #15123a 75%); background-size: 200% 100%; animation: bd-shimmer 1.4s linear infinite; animation-delay: calc(var(--i) * 80ms); }

@keyframes bd-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@keyframes bd-grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }
@keyframes bd-grow-x { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes bd-spin { to { transform: rotate(360deg); } }
@keyframes bd-shimmer { to { background-position: -200% 0; } }
@keyframes bd-ping { 0% { transform: scale(.6); opacity: .9; } 100% { transform: scale(2.2); opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  .bd-app *, .bd-app *::before, .bd-app *::after { animation: none !important; transition: none !important; }
}

@media (max-width: 900px) {
  .bd-app { grid-template-columns: 1fr; }
  .bd-side { position: static; height: auto; flex-direction: column; border-right: 0; border-bottom: 1px solid var(--bd-line); }
  .bd-nav { flex-direction: row; overflow-x: auto; gap: 6px; padding-bottom: 4px; }
  .bd-nav-group { display: none; }
  .bd-nav-item { white-space: nowrap; }
  .bd-bars { height: 140px; gap: 3px; }
  .bd-hbars li, .bd-poll li { grid-template-columns: 1fr auto; }
  .bd-hbars .bd-hbar { grid-column: 1 / -1; order: 3; }
}
</style>
