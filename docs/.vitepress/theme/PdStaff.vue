<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'
import PdIcon from './PdIcon.vue'
import { useBrand } from './dashboard-brand'
const root = `/plugin-dashboard/${useBrand().id}`

const props = defineProps<{ view: string; base: string; perms: string[]; focus?: string }>()
const servers = ref<any[]>([])
const emit = defineEmits<{ (event: 'select-server', id: string): void; (event: 'open-profile', uuid: string): void }>()
const can = (perm: string) => props.perms.includes(perm)
const api = <T,>(path: string, init: RequestInit = {}) => accountRequest<T>(path, init.body ? { ...init, body: init.body } : init)
const post = (path: string, body: unknown, method = 'POST') => api<any>(path, { method, body: JSON.stringify(body) })
const notice = ref('')
const fail = (reason: any) => { notice.value = reason?.message || 'Something went wrong.' }
const ago = (time: number | null | undefined) => {
  if (!time) return 'never'
  const s = Math.max(0, Math.round((Date.now() - time) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}
const dur = (seconds: number) => (seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.round((seconds % 3600) / 60)}m` : `${Math.round(seconds / 60)}m`)
const when = (time: number) => new Date(time).toLocaleString()

// ---------------------------------------------------------------- profiles
const query = ref('')
const list = ref<any[]>([])
const profile = ref<any>(null)
const noteText = ref('')
const watchReason = ref('')
const punishReason = ref('')
const punishMinutes = ref(60)
const mcName = ref('')
const watchlist = ref<any[]>([])
async function search() {
  try { list.value = (await api<any>(`${props.base}/players?q=${encodeURIComponent(query.value)}`)).players } catch (reason) { fail(reason) }
}
async function loadWatchlist() {
  try { watchlist.value = (await api<any>(`${props.base}/watchlist`)).watchlist } catch { /* no permission */ }
}
async function openProfile(uuid: string) {
  notice.value = ''
  try { profile.value = await api<any>(`${props.base}/players/${uuid}`) } catch (reason) { fail(reason) }
}
async function addNote() {
  if (!profile.value || !noteText.value.trim()) return
  try { await post(`${props.base}/players/${profile.value.player.uuid}/notes`, { text: noteText.value }); noteText.value = ''; await openProfile(profile.value.player.uuid) } catch (reason) { fail(reason) }
}
async function deleteNote(id: string) {
  try { await api(`${props.base}/players/${profile.value.player.uuid}/notes/${id}`, { method: 'DELETE' }); await openProfile(profile.value.player.uuid) } catch (reason) { fail(reason) }
}
async function toggleWatch() {
  const uuid = profile.value.player.uuid
  try {
    if (profile.value.watch) await api(`${props.base}/players/${uuid}/watch`, { method: 'DELETE' })
    else await post(`${props.base}/players/${uuid}/watch`, { reason: watchReason.value }, 'PUT')
    watchReason.value = ''
    await Promise.all([openProfile(uuid), loadWatchlist()])
  } catch (reason) { fail(reason) }
}
async function act(kind: string) {
  notice.value = ''
  try {
    await post(`${props.base}/commands`, { kind, player: profile.value.player.uuid, reason: punishReason.value, minutes: Number(punishMinutes.value) })
    notice.value = 'Queued. The server runs it on its next sync (a few seconds).'
    setTimeout(() => profile.value && openProfile(profile.value.player.uuid), 6000)
  } catch (reason) { fail(reason) }
}
async function loadMc() {
  try { mcName.value = (await api<any>(`${root}/mclink`)).name } catch { /* ignore */ }
}
async function saveMc() {
  try { mcName.value = (await post(`${root}/mclink`, { name: mcName.value }, 'PUT')).name; notice.value = 'Minecraft username saved.' } catch (reason) { fail(reason) }
}

// ---------------------------------------------------------------- analytics
const heat = ref<any[]>([])
const heatDays = ref(7)
const heatWorld = ref('')
const heatCanvas = ref<HTMLCanvasElement | null>(null)
const trends = ref<any>(null)
const trendDays = ref(14)
const health = ref<any>(null)
const healthHours = ref(24)
const heatWorlds = computed(() => [...new Set(heat.value.map(bin => bin.world))])
// view state for the 2D map: zoom level and pan offset (in chunk units), plus hover/drag tracking
const heatZoom = ref(1)
const heatPanX = ref(0)
const heatPanZ = ref(0)
const heatHover = ref<any>(null)
const heatHoverPos = ref({ x: 0, y: 0 })
let heatDrag: { x: number; y: number; panX: number; panZ: number } | null = null
// last paint's world->screen transform, so pointer events can hit-test without redrawing
let heatXform: { minX: number; minZ: number; scale: number; bins: any[] } | null = null
async function loadHeat() {
  try {
    heat.value = (await api<any>(`${props.base}/heatmap?days=${heatDays.value}`)).bins
    if (!heatWorlds.value.includes(heatWorld.value)) heatWorld.value = heatWorlds.value[0] || ''
    heatZoom.value = 1; heatPanX.value = 0; heatPanZ.value = 0; heatHover.value = null
    await nextTick(); drawHeat()
  } catch (reason) { fail(reason) }
}
function drawHeat() {
  const canvas = heatCanvas.value
  if (!canvas) return
  const width = canvas.clientWidth || 600, height = 380, ratio = window.devicePixelRatio || 1
  canvas.width = width * ratio; canvas.height = height * ratio
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
  ctx.clearRect(0, 0, width, height)
  const bins = heat.value.filter(bin => bin.world === heatWorld.value)
  if (!bins.length) { heatXform = null; return }
  const xs = bins.map(bin => bin.cx), zs = bins.map(bin => bin.cz)
  const fitMinX = Math.min(...xs) - 1, fitMaxX = Math.max(...xs) + 2, fitMinZ = Math.min(...zs) - 1, fitMaxZ = Math.max(...zs) + 2
  const fitScale = Math.min(width / (fitMaxX - fitMinX), height / (fitMaxZ - fitMinZ))
  const scale = fitScale * heatZoom.value
  // center the current pan offset in the middle of the canvas, in chunk units
  const centerX = (fitMinX + fitMaxX) / 2 + heatPanX.value, centerZ = (fitMinZ + fitMaxZ) / 2 + heatPanZ.value
  const minX = centerX - width / 2 / scale, minZ = centerZ - height / 2 / scale
  const max = Math.max(...bins.map(bin => bin.pts))
  heatXform = { minX, minZ, scale, bins }
  ctx.strokeStyle = 'rgba(148,163,184,0.15)'
  const gxStart = Math.floor(minX), gxEnd = Math.ceil(minX + width / scale)
  for (let x = gxStart; x <= gxEnd; x++) { ctx.beginPath(); ctx.moveTo((x - minX) * scale, 0); ctx.lineTo((x - minX) * scale, height); ctx.stroke() }
  for (const bin of bins) {
    const sx = (bin.cx - minX) * scale, sz = (bin.cz - minZ) * scale
    if (sx < -scale || sz < -scale || sx > width + scale || sz > height + scale) continue
    const t = Math.sqrt(bin.pts / max)
    ctx.fillStyle = `rgba(${Math.round(250 - 40 * (1 - t))}, ${Math.round(204 - 150 * t)}, ${Math.round(21 + 20 * t)}, ${0.25 + 0.7 * t})`
    const size = Math.max(2, scale - Math.max(1, scale * 0.05))
    if (scale > 8) {
      ctx.beginPath(); ctx.roundRect(sx, sz, size, size, Math.min(4, scale * 0.15)); ctx.fill()
      if (bin === heatHover.value) { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.stroke(); ctx.strokeStyle = 'rgba(148,163,184,0.15)' }
    } else {
      ctx.fillRect(sx, sz, size, size)
    }
  }
}
function heatBinAt(clientX: number, clientY: number) {
  if (!heatXform) return null
  const canvas = heatCanvas.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  const px = clientX - rect.left, py = clientY - rect.top
  const cx = Math.floor(heatXform.minX + px / heatXform.scale), cz = Math.floor(heatXform.minZ + py / heatXform.scale)
  return heatXform.bins.find(bin => bin.cx === cx && bin.cz === cz) || null
}
function onHeatWheel(event: WheelEvent) {
  event.preventDefault()
  const factor = Math.exp(-event.deltaY * 0.0015)
  heatZoom.value = Math.min(40, Math.max(1, heatZoom.value * factor))
  drawHeat()
}
function onHeatPointerDown(event: PointerEvent) {
  (event.target as HTMLElement).setPointerCapture(event.pointerId)
  heatDrag = { x: event.clientX, y: event.clientY, panX: heatPanX.value, panZ: heatPanZ.value }
}
function onHeatPointerMove(event: PointerEvent) {
  if (heatDrag && heatXform) {
    heatPanX.value = heatDrag.panX - (event.clientX - heatDrag.x) / heatXform.scale
    heatPanZ.value = heatDrag.panZ - (event.clientY - heatDrag.y) / heatXform.scale
    drawHeat()
    return
  }
  const bin = heatBinAt(event.clientX, event.clientY)
  if (bin !== heatHover.value) { heatHover.value = bin; drawHeat() }
  if (bin) { const rect = heatCanvas.value!.getBoundingClientRect(); heatHoverPos.value = { x: event.clientX - rect.left, y: event.clientY - rect.top } }
}
function onHeatPointerUp() { heatDrag = null }
function onHeatPointerLeave() { heatDrag = null; if (heatHover.value) { heatHover.value = null; drawHeat() } }
function resetHeatView() { heatZoom.value = 1; heatPanX.value = 0; heatPanZ.value = 0; drawHeat() }
async function loadTrends() {
  try { trends.value = await api<any>(`${props.base}/trends?days=${trendDays.value}`) } catch (reason) { fail(reason) }
}
async function loadHealth() {
  try { health.value = await api<any>(`${props.base}/health?hours=${healthHours.value}`) } catch (reason) { fail(reason) }
}
const line = (values: (number | null)[], max: number, w = 600, h = 140) => {
  const pts = values.map((v, i) => (v == null ? null : `${(i / Math.max(1, values.length - 1)) * w},${h - (Math.min(v, max) / max) * h}`)).filter(Boolean)
  return pts.join(' ')
}
const trendMax = computed(() => Math.max(1, ...(trends.value?.series || []).map((day: any) => day.alerts)))
const healthTps = computed(() => (health.value?.points || []).map((point: any) => point.tps))

// ---------------------------------------------------------------- summaries
const sums = ref<any>({ daily: null, weekly: null, click: null, clickReadyAt: 0, serverTime: 0 })
const sumBusy = ref('')
const now = ref(Date.now())
let ticker: number | undefined
const clickWait = computed(() => Math.max(0, sums.value.clickReadyAt - now.value))
async function loadSums() {
  try { sums.value = await api<any>(`${props.base}/summaries`) } catch (reason) { fail(reason) }
}
async function makeSummary(kind: string) {
  sumBusy.value = kind; notice.value = ''
  try {
    await post(`${props.base}/summary`, { kind })
    await loadSums()
  } catch (reason: any) {
    if (reason?.status === 429 || /cooldown/i.test(reason?.message || '')) { await loadSums(); notice.value = 'The summary button has a 1 hour cooldown.' } else fail(reason)
  } finally { sumBusy.value = '' }
}
const mins = (ms: number) => `${Math.floor(ms / 60000)}m ${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}s`

// ---------------------------------------------------------------- reports
const reports = ref<any[]>([])
const repCounts = ref<Record<string, number>>({})
const repFilter = ref('')
const repNotes = ref<Record<string, string>>({})
const CATS: Record<string, string> = { cheating: 'Cheating', abuse: 'Abuse', griefing: 'Griefing', spam: 'Spam', exploit: 'Exploit', other: 'Other' }
async function loadReports() {
  try {
    const data = await api<any>(`${props.base}/reports${repFilter.value ? `?status=${repFilter.value}` : ''}`)
    reports.value = data.reports; repCounts.value = data.counts
  } catch (reason) { fail(reason) }
}
async function setReport(report: any, status: string) {
  try {
    await post(`${props.base}/reports/${report.id}`, { status, note: repNotes.value[report.id] || '' }, 'PUT')
    repNotes.value[report.id] = ''
    await loadReports()
  } catch (reason) { fail(reason) }
}
function filterReports(status: string) { repFilter.value = repFilter.value === status ? '' : status; loadReports() }

// ---------------------------------------------------------------- roles
const rolesData = ref<any>({ permissions: [], presets: [], custom: [] })
const newRole = ref('')
const LABELS: Record<string, string> = {
  'map.view': 'Live map', 'follow.view': 'Follow cam', 'alerts.view': 'Alerts', 'incidents.view': 'Incident replays', 'ai.use': 'AI analysis',
  'profiles.view': 'Player profiles', 'notes.manage': 'Notes & watchlist', 'analytics.view': 'Heatmap, trends, health', 'inventory.view': 'View inventories',
  'reports.view': 'View reports', 'reports.manage': 'Handle reports', 'inventory.edit': 'Take / give items', 'players.kick': 'Kick', 'players.message': 'Message', 'players.mute': 'Mute', 'players.ban': 'Ban', 'players.spectate': 'Spectate', 'modules.view': 'View modules', 'modules.edit': 'Edit modules', 'command.run': 'Console commands',
}
async function loadRoles() {
  try { rolesData.value = await api<any>(`${root}/roles`) } catch (reason) { fail(reason) }
}
async function createRole() {
  try { await post(`${root}/roles`, { name: newRole.value, perms: ['map.view', 'alerts.view'] }); newRole.value = ''; await loadRoles() } catch (reason) { fail(reason) }
}
async function toggleRolePerm(role: any, perm: string) {
  role.perms = role.perms.includes(perm) ? role.perms.filter((item: string) => item !== perm) : [...role.perms, perm]
  try { await post(`${root}/roles/${role.id.slice(7)}`, { perms: role.perms }, 'PUT') } catch (reason) { fail(reason); await loadRoles() }
}
async function deleteRole(role: any) {
  if (!confirm(`Delete role "${role.name}"? Members keep their current permissions.`)) return
  try { await api(`${root}/roles/${role.id.slice(7)}`, { method: 'DELETE' }); await loadRoles() } catch (reason) { fail(reason) }
}

async function loadOverview() {
  try { servers.value = (await api<any>(`${root}/overview`)).servers } catch (reason) { fail(reason) }
}

let reportTimer: number | undefined
function enter() {
  window.clearInterval(reportTimer)
  notice.value = ''
  if (props.view === 'overview') loadOverview()
  if (props.view === 'profiles') { search(); loadWatchlist(); loadMc(); if (props.focus) openProfile(props.focus) }
  if (props.view === 'analytics') { loadHeat(); loadTrends(); loadHealth() }
  if (props.view === 'summaries') loadSums()
  if (props.view === 'reports') { loadReports(); reportTimer = window.setInterval(loadReports, 15000) }
  if (props.view === 'roles') loadRoles()
}
watch(() => [props.view, props.base, props.focus], () => { profile.value = null; enter() })
watch(heatWorld, () => nextTick(drawHeat))
onMounted(() => { enter(); ticker = window.setInterval(() => { now.value = Date.now() }, 1000) })
onBeforeUnmount(() => { window.clearInterval(ticker); window.clearInterval(reportTimer) })
</script>

<template>
  <div class="ps">
    <p v-if="notice" class="ps-note">{{ notice }}</p>

    <!-- MULTI-SERVER OVERVIEW -->
    <div v-if="view === 'overview'" class="ps-card">
      <h2><PdIcon name="grid" :size="20" /> All servers</h2>
      <p class="ps-muted">Every server you own or have been given access to, at a glance. Click one to open it.</p>
      <div class="ps-grid">
        <button v-for="item in servers" :key="item.id" class="ps-tile" @click="emit('select-server', item.id)">
          <span class="ps-top"><strong>{{ item.name }}</strong><i class="ps-dot" :class="{ on: item.online }" /></span>
          <span class="ps-muted">{{ item.online ? 'Running' : 'Offline' }} · {{ item.owner === false ? 'shared' : 'yours' }}</span>
          <span class="ps-nums"><b>{{ item.players ?? 0 }}</b> players <b>{{ item.tps ?? '–' }}</b> TPS</span>
          <span class="ps-nums"><b>{{ item.alerts24h ?? 0 }}</b> alerts 24h <b>{{ item.incidents24h ?? 0 }}</b> incidents</span>
          <span class="ps-nums"><b>{{ item.reportsOpen ?? 0 }}</b> open reports</span>
        </button>
      </div>
    </div>

    <!-- PROFILES / NOTES / WATCHLIST / BAN-MUTE-SPECTATE -->
    <div v-if="view === 'profiles'" class="ps-split">
      <aside class="ps-card ps-side">
        <form @submit.prevent="search"><input v-model="query" placeholder="Search players" maxlength="16"><button>Search</button></form>
        <button v-for="entry in list" :key="entry.uuid" class="ps-row" :class="{ active: profile?.player.uuid === entry.uuid }" @click="openProfile(entry.uuid)">
          <span>{{ entry.name }}<PdIcon v-if="entry.watched" name="eye" :size="14" /></span><small>risk {{ entry.risk7 }}</small>
        </button>
        <p v-if="!list.length" class="ps-muted">No players recorded yet.</p>
        <h3 v-if="watchlist.length"><PdIcon name="eye" :size="15" /> Watchlist</h3>
        <button v-for="entry in watchlist" :key="entry.uuid" class="ps-row" @click="openProfile(entry.uuid)"><span>{{ entry.name }}</span><small>{{ entry.reason || 'watching' }}</small></button>
        <div v-if="can('players.spectate')" class="ps-mc">
          <label>Your Minecraft name (for Spectate)</label>
          <form @submit.prevent="saveMc"><input v-model="mcName" placeholder="Steve" maxlength="16"><button>Save</button></form>
        </div>
      </aside>
      <div class="ps-card ps-main">
        <p v-if="!profile" class="ps-muted">Choose a player to open their profile.</p>
        <template v-else>
          <h2>{{ profile.player.name }}</h2>
          <p class="ps-muted">First seen {{ when(profile.player.firstSeen) }} · last seen {{ ago(profile.player.lastSeen) }} · playtime {{ dur(profile.player.playtime) }}</p>
          <div class="ps-chips"><span v-for="check in profile.checks" :key="check.c">{{ check.c }} ×{{ check.n }} <em>{{ check.pts }} pts</em></span></div>

          <div v-if="can('players.ban') || can('players.mute') || can('players.spectate') || can('notes.manage')" class="ps-actions">
            <input v-model="punishReason" placeholder="Reason" maxlength="100">
            <input v-model.number="punishMinutes" type="number" min="0" max="525600" title="Minutes (0 = permanent ban)">
            <button v-if="can('players.mute')" @click="act('mute')"><PdIcon name="gavel" :size="15" /> Mute</button>
            <button v-if="can('players.mute')" @click="act('unmute')">Unmute</button>
            <button v-if="can('players.ban')" class="danger" @click="act('ban')">Ban</button>
            <button v-if="can('players.ban')" @click="act('unban')">Unban</button>
            <button v-if="can('players.spectate')" @click="post(`${base}/commands`, { kind: 'spectate', player: profile.player.uuid }).then(() => (notice = 'Teleport spectate queued. Join the server with your linked name.')).catch(fail)"><PdIcon name="eye" :size="15" /> Teleport &amp; spectate</button>
            <button v-if="can('players.spectate')" @click="post(`${base}/commands`, { kind: 'unspectate' }).then(() => (notice = 'Spectate ended.')).catch(fail)">Stop spectating</button>
          </div>

          <h3><PdIcon name="note" :size="16" /> Case notes</h3>
          <form v-if="can('notes.manage')" class="ps-inline" @submit.prevent="addNote"><input v-model="noteText" placeholder="Add a note" maxlength="500"><button>Add</button></form>
          <div v-for="item in profile.notes" :key="item.id" class="ps-item"><span>{{ item.text }}<small> — {{ item.author }}, {{ ago(item.at) }}</small></span><button v-if="can('notes.manage')" class="ps-x" @click="deleteNote(item.id)">✕</button></div>
          <p v-if="!profile.notes.length" class="ps-muted">No notes.</p>

          <div v-if="can('notes.manage')" class="ps-inline">
            <input v-if="!profile.watch" v-model="watchReason" placeholder="Why watch this player?" maxlength="200">
            <span v-else class="ps-muted">Watching: {{ profile.watch.reason || 'no reason given' }}</span>
            <button @click="toggleWatch"><PdIcon name="eye" :size="15" /> {{ profile.watch ? 'Remove from watchlist' : 'Add to watchlist' }}</button>
          </div>

          <h3>Punishments</h3>
          <div v-for="(item, index) in profile.punishments" :key="index" class="ps-item"><span>{{ item.kind }} <small>— {{ item.actor }}, {{ ago(item.at) }} · {{ item.status }}{{ item.result ? ': ' + item.result : '' }}</small></span></div>
          <p v-if="!profile.punishments.length" class="ps-muted">None from the dashboard.</p>

          <h3>Recent alerts</h3>
          <div v-for="item in profile.alerts" :key="item.id" class="ps-item"><span>{{ item.check }} <small>+{{ item.points }} · {{ item.detail }} · {{ ago(item.at) }}</small></span></div>
          <p v-if="!profile.alerts.length" class="ps-muted">Clean record.</p>
        </template>
      </div>
    </div>

    <!-- HEATMAP / TRENDS / HEALTH -->
    <template v-if="view === 'analytics'">
      <div class="ps-card">
        <h2><PdIcon name="heat" :size="20" /> Alert heatmap</h2>
        <div class="ps-inline">
          <select v-model.number="heatDays" @change="loadHeat"><option :value="1">24 hours</option><option :value="7">7 days</option><option :value="30">30 days</option></select>
          <select v-if="heatWorlds.length > 1" v-model="heatWorld" @change="drawHeat"><option v-for="name in heatWorlds" :key="name">{{ name }}</option></select>
          <button v-if="heatZoom > 1" @click="resetHeatView">Reset zoom ({{ heatZoom.toFixed(1) }}×)</button>
        </div>
        <div class="ps-map-wrap">
          <canvas ref="heatCanvas" class="ps-canvas ps-canvas-zoomable" @wheel="onHeatWheel" @pointerdown="onHeatPointerDown" @pointermove="onHeatPointerMove" @pointerup="onHeatPointerUp" @pointercancel="onHeatPointerUp" @pointerleave="onHeatPointerLeave" />
          <div v-if="heatHover" class="ps-map-tip" :style="{ left: heatHoverPos.x + 'px', top: heatHoverPos.y + 'px' }">
            <b>{{ heatWorld }}</b> chunk {{ heatHover.cx }}, {{ heatHover.cz }} <small>(~{{ heatHover.cx * 16 }}, {{ heatHover.cz * 16 }})</small>
            <div>{{ heatHover.pts }} pts · {{ heatHover.n }} alert{{ heatHover.n === 1 ? '' : 's' }}</div>
            <div v-if="heatHover.topCheck">Mostly {{ heatHover.topCheck }}</div>
            <div v-if="heatHover.lastPlayer" class="ps-muted">Last: {{ heatHover.lastPlayer }} · {{ ago(heatHover.lastAt) }}</div>
          </div>
          <div class="ps-map-legend"><span>Cold</span><span class="ps-map-gradient" /><span>Hot</span></div>
        </div>
        <p v-if="!heat.length" class="ps-muted">No alerts with a position in this period.</p>
        <p class="ps-muted">Each square is one 16×16 chunk, brighter = more alert points. Scroll to zoom in on a hotspot, drag to pan, and hover a square for details — useful for spotting x-ray tunnels or PvP arenas.</p>
      </div>
      <div class="ps-card">
        <h2><PdIcon name="trend" :size="20" /> Trends</h2>
        <div class="ps-inline"><select v-model.number="trendDays" @change="loadTrends"><option :value="7">7 days</option><option :value="14">14 days</option><option :value="30">30 days</option></select></div>
        <template v-if="trends">
          <svg viewBox="0 0 600 160" class="ps-chart" role="img" aria-label="Alerts per day">
            <g v-for="(day, index) in trends.series" :key="day.day">
              <rect :x="index * (600 / trends.series.length) + 2" :y="150 - (day.alerts / trendMax) * 140" :width="Math.max(2, 600 / trends.series.length - 4)" :height="(day.alerts / trendMax) * 140" rx="2" class="ps-bar"><title>{{ day.day }}: {{ day.alerts }} alerts, {{ day.incidents }} incidents</title></rect>
            </g>
          </svg>
          <div class="ps-two">
            <div><h3>Top checks</h3><div v-for="item in trends.checks" :key="item.check" class="ps-item"><span>{{ item.check }}</span><small>{{ item.n }}</small></div></div>
            <div><h3>Top players</h3><div v-for="item in trends.players" :key="item.uuid" class="ps-item"><span>{{ item.name }}</span><small>{{ item.pts }} pts</small></div></div>
          </div>
        </template>
      </div>
      <div class="ps-card">
        <h2><PdIcon name="pulse" :size="20" /> Server health</h2>
        <div class="ps-inline"><select v-model.number="healthHours" @change="loadHealth"><option :value="6">6 hours</option><option :value="24">24 hours</option><option :value="168">7 days</option></select></div>
        <template v-if="health && health.points.length">
          <div class="ps-stats"><span>Avg TPS <b>{{ health.summary.avg ?? '–' }}</b></span><span>Lowest <b>{{ health.summary.min ?? '–' }}</b></span><span>Peak players <b>{{ health.summary.peakPlayers }}</b></span></div>
          <svg viewBox="0 0 600 150" class="ps-chart" role="img" aria-label="TPS over time"><line x1="0" y1="7" x2="600" y2="7" class="ps-ref" /><polyline :points="line(healthTps, 20, 600, 140)" fill="none" class="ps-line" stroke-width="2" /></svg>
        </template>
        <p v-else class="ps-muted">Health samples appear every 5 minutes once the plugin reports TPS.</p>
      </div>
    </template>

    <!-- AI SUMMARIES -->
    <div v-if="view === 'summaries'" class="ps-card">
      <h2><PdIcon name="spark" :size="20" /> AI summaries</h2>
      <p class="ps-muted">Short briefings written from your server's own data. Daily and weekly are generated once per period and shared; the click summary has a 1 hour cooldown.</p>
      <div v-for="item in [{ k: 'click', t: 'Click summary', d: 'Last 24 hours, on demand' }, { k: 'daily', t: 'Daily summary', d: 'Today' }, { k: 'weekly', t: 'Weekly summary', d: 'This week' }]" :key="item.k" class="ps-sum">
        <div class="ps-top">
          <strong>{{ item.t }}</strong><small class="ps-muted">{{ item.d }}</small>
          <button :disabled="!!sumBusy || (item.k === 'click' && clickWait > 0)" @click="makeSummary(item.k)">
            {{ sumBusy === item.k ? 'Writing…' : item.k === 'click' && clickWait > 0 ? `Ready in ${mins(clickWait)}` : sums[item.k] && item.k !== 'click' ? 'Refresh' : 'Generate' }}
          </button>
        </div>
        <p v-if="sums[item.k]" class="ps-text">{{ sums[item.k].text }}</p>
        <small v-if="sums[item.k]" class="ps-muted">{{ ago(sums[item.k].at) }}</small>
      </div>
    </div>

    <!-- REPORTS -->
    <div v-if="view === 'reports'" class="ps-card">
      <h2><PdIcon name="note" :size="20" /> Player reports</h2>
      <p class="ps-muted">Reports filed in game with <code>/report</code>. Changes here and in the in-game Reports menu stay in sync.</p>
      <div class="rp-stats">
        <button v-for="item in [['open', 'Open'], ['investigating', 'Investigating'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed']]" :key="item[0]" class="rp-stat" :class="[item[0], { on: repFilter === item[0] }]" @click="filterReports(item[0])">
          <b>{{ repCounts[item[0]] || 0 }}</b><span>{{ item[1] }}</span>
        </button>
      </div>
      <article v-for="report in reports" :key="report.id" class="rp" :class="report.status">
        <header>
          <span class="rp-avatar">{{ report.target.name.slice(0, 1).toUpperCase() }}</span>
          <div class="rp-who">
            <strong>{{ report.target.name }}</strong>
            <small>reported by {{ report.reporter.name }} · {{ ago(report.at) }}</small>
          </div>
          <span class="rp-cat" :class="report.category">{{ CATS[report.category] || report.category }}</span>
          <span class="rp-status" :class="report.status">{{ report.status }}</span>
        </header>
        <p class="rp-reason">{{ report.reason }}</p>
        <div class="rp-meta">
          <span title="Risk score when reported">Risk <b>{{ report.risk }}</b></span>
          <span title="Alerts in the last 24 hours">Alerts 24h <b>{{ report.alerts24h }}</b></span>
          <span title="All reports against this player">Reports <b>{{ report.totalReports }}</b></span>
          <span v-if="report.watched"><PdIcon name="eye" :size="14" /> Watchlist</span>
          <span v-if="report.world">{{ report.world }} {{ Math.round(report.x) }}, {{ Math.round(report.y) }}, {{ Math.round(report.z) }}</span>
        </div>
        <p v-if="report.note" class="ps-muted">Note: {{ report.note }}<span v-if="report.handler"> — {{ report.handler }}</span></p>
        <div class="rp-actions">
          <button v-if="can('profiles.view')" @click="emit('open-profile', report.target.uuid)"><PdIcon name="profile" :size="14" /> Open profile</button>
          <template v-if="can('reports.manage')">
            <input v-model="repNotes[report.id]" placeholder="Add a note (optional)" maxlength="300">
            <button v-if="report.status !== 'investigating'" @click="setReport(report, 'investigating')">Investigate</button>
            <button v-if="report.status !== 'resolved'" class="ok" @click="setReport(report, 'resolved')">Resolve</button>
            <button v-if="report.status !== 'dismissed'" @click="setReport(report, 'dismissed')">Dismiss</button>
            <button v-if="report.status === 'resolved' || report.status === 'dismissed'" @click="setReport(report, 'open')">Reopen</button>
          </template>
        </div>
      </article>
      <p v-if="!reports.length" class="ps-muted">{{ repFilter ? 'No reports with this status.' : 'No reports yet. Players can use /report in game.' }}</p>
    </div>

    <!-- ROLES -->
    <div v-if="view === 'roles'" class="ps-card">
      <h2><PdIcon name="key" :size="20" /> Roles</h2>
      <p class="ps-muted">Roles are permission bundles you can give to trusted users (Trusted users tab). Presets are built in; create your own and tick exactly what they may do.</p>
      <h3>Presets</h3>
      <div v-for="role in rolesData.presets" :key="role.id" class="ps-role"><strong>{{ role.name }}</strong><span class="ps-chips"><span v-for="perm in role.perms" :key="perm">{{ LABELS[perm] || perm }}</span></span></div>
      <h3>Your roles</h3>
      <form class="ps-inline" @submit.prevent="createRole"><input v-model="newRole" placeholder="Role name" minlength="2" maxlength="30" required><button>Create role</button></form>
      <div v-for="role in rolesData.custom" :key="role.id" class="ps-role">
        <div class="ps-top"><strong>{{ role.name }}</strong><button class="ps-x" @click="deleteRole(role)">Delete</button></div>
        <label v-for="perm in rolesData.permissions" :key="perm" class="ps-perm"><input type="checkbox" :checked="role.perms.includes(perm)" @change="toggleRolePerm(role, perm)"> {{ LABELS[perm] || perm }}</label>
      </div>
      <p v-if="!rolesData.custom.length" class="ps-muted">No custom roles yet.</p>
    </div>
  </div>
</template>

<style scoped>
.ps { display: grid; gap: 16px; }
.ps-card { padding: 18px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.ps-card h2 { margin: 0 0 6px; border: 0; padding: 0; font-size: 18px; display: flex; gap: 8px; align-items: center; }
.ps-card h3 { margin: 16px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--vp-c-text-2); display: flex; gap: 6px; align-items: center; }
.ps-muted { color: var(--vp-c-text-2); font-size: 13px; margin: 4px 0; }
.ps-note { margin: 0; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, var(--vp-c-brand-1) 14%, transparent); font-size: 13px; }
.ps-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; margin-top: 12px; }
.ps-tile { display: grid; gap: 6px; padding: 14px; text-align: left; border: 1px solid var(--vp-c-divider); border-radius: 10px; background: var(--vp-c-bg); color: inherit; font: inherit; cursor: pointer; }
.ps-tile:hover { border-color: var(--vp-c-brand-1); }
.ps-top { display: flex; align-items: center; gap: 10px; }
.ps-top button { margin-left: auto; }
.ps-dot { width: 9px; height: 9px; border-radius: 50%; background: #64748b; margin-left: auto; }
.ps-dot.on { background: #34d399; box-shadow: 0 0 8px #34d399; }
.ps-nums { font-size: 12px; color: var(--vp-c-text-2); } .ps-nums b { color: var(--vp-c-text-1); margin: 0 3px 0 6px; } .ps-nums b:first-child { margin-left: 0; }
.ps-split { display: grid; grid-template-columns: 260px 1fr; gap: 16px; align-items: start; }
.ps-side form, .ps-inline, .ps-mc form { display: flex; gap: 8px; margin: 8px 0; flex-wrap: wrap; }
.ps input, .ps select { padding: 8px 10px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; min-width: 0; }
.ps-side input { flex: 1; }
.ps button { padding: 8px 12px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; cursor: pointer; }
.ps button:hover:not(:disabled) { border-color: var(--vp-c-brand-1); }
.ps button:disabled { opacity: .5; cursor: default; }
.ps button.danger, .ps-x { color: #f87171; }
.ps-x { padding: 2px 8px !important; }
.ps-row { display: flex; justify-content: space-between; gap: 8px; width: 100%; margin-bottom: 4px; text-align: left; }
.ps-row.active { border-color: var(--vp-c-brand-1) !important; }
.ps-row small, .ps-item small { color: var(--vp-c-text-2); }
.ps-chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
.ps-chips span { padding: 3px 9px; border-radius: 99px; background: var(--vp-c-bg); border: 1px solid var(--vp-c-divider); font-size: 12px; }
.ps-chips em { font-style: normal; color: var(--vp-c-text-2); }
.ps-actions { display: flex; gap: 8px; flex-wrap: wrap; margin: 14px 0; padding: 12px; border-radius: 10px; background: var(--vp-c-bg); }
.ps-actions input[type=number] { width: 90px; }
.ps-item { display: flex; justify-content: space-between; gap: 10px; padding: 7px 0; border-bottom: 1px solid var(--vp-c-divider); font-size: 13px; }
.ps-canvas { width: 100%; height: 380px; border-radius: 10px; background: var(--vp-c-bg); margin: 10px 0; display: block; }
.ps-map-wrap { position: relative; }
.ps-canvas-zoomable { cursor: grab; touch-action: none; }
.ps-canvas-zoomable:active { cursor: grabbing; }
.ps-map-tip { position: absolute; transform: translate(-50%, -115%); pointer-events: none; background: var(--vp-c-bg-elv); border: 1px solid var(--vp-c-divider); border-radius: 8px; padding: 8px 10px; font-size: 12px; line-height: 1.5; white-space: nowrap; box-shadow: 0 4px 16px rgba(0,0,0,.25); z-index: 2; }
.ps-map-legend { position: absolute; right: 10px; bottom: 18px; display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--vp-c-text-2); background: color-mix(in srgb, var(--vp-c-bg) 75%, transparent); padding: 4px 8px; border-radius: 20px; }
.ps-map-gradient { width: 60px; height: 8px; border-radius: 4px; background: linear-gradient(90deg, rgba(210,54,21,.3), rgba(250,204,21,1)); }
.ps-chart { width: 100%; height: auto; margin: 10px 0; }
.ps-bar { fill: var(--vp-c-brand-1); } .ps-line { stroke: var(--vp-c-brand-1); } .ps-ref { stroke: var(--vp-c-divider); stroke-dasharray: 4 4; }
.ps-two { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
.ps-stats { display: flex; gap: 20px; font-size: 13px; color: var(--vp-c-text-2); margin: 8px 0; } .ps-stats b { color: var(--vp-c-text-1); font-size: 18px; margin-left: 4px; }
.ps-sum { padding: 14px 0; border-bottom: 1px solid var(--vp-c-divider); }
.ps-text { margin: 10px 0 4px; white-space: pre-wrap; line-height: 1.55; }
.ps-role { padding: 12px 0; border-bottom: 1px solid var(--vp-c-divider); }
.ps-perm { display: inline-flex; align-items: center; gap: 6px; margin: 4px 14px 4px 0; font-size: 13px; }
.ps-mc label { font-size: 12px; color: var(--vp-c-text-2); }
.rp-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 14px 0; }
.rp-stat { display: grid; gap: 2px; padding: 12px; text-align: left; } .rp-stat b { font-size: 24px; } .rp-stat span { font-size: 12px; color: var(--vp-c-text-2); }
.rp-stat.open b { color: #f87171; } .rp-stat.investigating b { color: #fbbf24; } .rp-stat.resolved b { color: #34d399; } .rp-stat.dismissed b { color: #94a3b8; }
.rp-stat.on { border-color: var(--vp-c-brand-1) !important; background: color-mix(in srgb, var(--vp-c-brand-1) 10%, var(--vp-c-bg)) !important; }
.rp { padding: 14px; margin-top: 10px; border: 1px solid var(--vp-c-divider); border-left: 3px solid #f87171; border-radius: 10px; background: var(--vp-c-bg); }
.rp.investigating { border-left-color: #fbbf24; } .rp.resolved { border-left-color: #34d399; } .rp.dismissed { border-left-color: #64748b; opacity: .8; }
.rp header { display: flex; align-items: center; gap: 10px; }
.rp-avatar { width: 34px; height: 34px; border-radius: 8px; display: grid; place-items: center; font-weight: 700; background: color-mix(in srgb, var(--vp-c-brand-1) 22%, var(--vp-c-bg-soft)); }
.rp-who { display: grid; margin-right: auto; } .rp-who small { color: var(--vp-c-text-2); font-size: 12px; }
.rp-cat, .rp-status { padding: 2px 10px; border-radius: 99px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-divider); }
.rp-cat.cheating { color: #f87171; } .rp-cat.abuse { color: #fb923c; } .rp-cat.griefing { color: #fbbf24; } .rp-cat.exploit { color: #c084fc; }
.rp-status.open { color: #f87171; } .rp-status.investigating { color: #fbbf24; } .rp-status.resolved { color: #34d399; }
.rp-reason { margin: 10px 0 8px; line-height: 1.5; }
.rp-meta { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--vp-c-text-2); } .rp-meta b { color: var(--vp-c-text-1); }
.rp-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; align-items: center; } .rp-actions input { flex: 1; min-width: 160px; }
.rp-actions .ok { color: #34d399; }
@media (max-width: 860px) { .rp-stats { grid-template-columns: repeat(2, 1fr); } }
@media (max-width: 860px) { .ps-split, .ps-two { grid-template-columns: 1fr; } }
</style>
