<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'
import PdIcon from './PdIcon.vue'
import PdStaff from './PdStaff.vue'
import PdModules from './PdModules.vue'
import PdBanWave from './PdBanWave.vue'
import PdLinkGuide from './PdLinkGuide.vue'
import PdPerformance from './PdPerformance.vue'
import PdServerSettings from './PdServerSettings.vue'
import { brandFor, provideBrand } from './dashboard-brand'
import { TEST_SERVER_ID, installTestModeMock, uninstallTestModeMock, testModeServer } from './test-mode-mock'

const props = defineProps<{ plugin?: string }>()
const brand = brandFor(props.plugin)
provideBrand(brand)
const api = `/plugin-dashboard/${brand.id}`

type Plugin = { id: string; name: string; ready: boolean; owned: boolean; blurb: string }
type Server = { id: string; name: string; online: boolean; lastSeenAt: number | null; players: number; tps: number | null; pluginVersion: string; minecraftVersion: string; tokenHint: string; owner?: boolean; perms?: string[] }
type Player = { u: string; n: string; w: string; x: number; y: number; z: number; yaw: number; pitch: number; hp: number; item: string; ping: number; gm: string; risk: number; fl: number }
type Chunk = {
  cx: number; cz: number; m: string[]; h: number[]; c: number[]; d?: number[]
  ch?: number[]; cc?: number[] // canopy layer: whatever sticks up above ground here (a tree, a roof) - "== h/c" means nothing does
  img?: HTMLCanvasElement; col?: string[]
}
type Alert = { id: string; playerUuid: string; player: string; check: string; points: number; detail: string; at: number; incidentId?: string; world?: string; x?: number | null; y?: number | null; z?: number | null }
type IncidentRow = { id: string; playerUuid: string; player: string; check: string; points: number; detail: string; at: number; hasAi: boolean }
type Incident = IncidentRow & { world: string; frames: number[][]; events: any[][]; ai: string | null; tracks?: any }
type Trusted = { id: string; name: string; perms: string[]; role?: string; expiresAt?: number | null; lastSeen?: number | null }
type Action = { id: string; kind: string; payload: any; status: string; result: string; actor: string; at: number }

const TAB_DEFS = [
  { name: 'Overview', icon: 'grid', perm: 'any', group: 'main' },
  { name: 'Performance', icon: 'heat', perm: 'perf.view', group: 'main' },
  { name: 'Server settings', icon: 'settings', perm: 'perf.view', group: 'main' },
  { name: 'Live map', icon: 'map', perm: 'map.view', group: 'main' },
  { name: 'Follow cam', icon: 'camera', perm: 'follow.view', group: 'main' },
  { name: 'Players', icon: 'users', perm: 'follow.view', group: 'main' },
  { name: 'Profiles', icon: 'profile', perm: 'profiles.view', group: 'main' },
  { name: 'Reports', icon: 'note', perm: 'reports.view', group: 'main' },
  { name: 'Incidents', icon: 'film', perm: 'incidents.view', group: 'main' },
  { name: 'Security', icon: 'shield', perm: 'alerts.view', group: 'main' },
  { name: 'Alerts', icon: 'alert', perm: 'alerts.view', group: 'main' },
  { name: 'Console', icon: 'terminal', perm: 'actions', group: 'main' },
  { name: 'Link a server', icon: 'link', perm: 'link', group: 'main' },
  { name: 'Analytics', icon: 'heat', perm: 'analytics.view', group: 'advanced' },
  { name: 'AI summaries', icon: 'spark', perm: 'ai.use', group: 'advanced' },
  { name: 'Modules', icon: 'shield', perm: 'modules.view', group: 'advanced' },
  { name: 'Ban wave', icon: 'gavel', perm: 'banwave.view', group: 'advanced' },
  { name: 'Roles', icon: 'key', perm: 'servers.manage', group: 'advanced' },
  { name: 'Trusted users', icon: 'shield', perm: 'trusted.manage', group: 'advanced' },
  { name: 'Servers', icon: 'server', perm: 'servers.manage', group: 'advanced' },
] as const
const STAFF_VIEW: Record<string, string> = { Overview: 'overview', Profiles: 'profiles', Reports: 'reports', Analytics: 'analytics', 'AI summaries': 'summaries', Roles: 'roles' }
const profileFocus = ref('')
const advancedOpen = ref(true)
const navHidden = ref(false)
try { navHidden.value = localStorage.getItem('pd-nav-hidden') === '1' } catch { /* storage unavailable */ }
watch(navHidden, value => { try { localStorage.setItem('pd-nav-hidden', value ? '1' : '0') } catch { /* ignore */ } })
const PERM_LABELS: Record<string, string> = {
  'map.view': 'View live map', 'follow.view': 'Follow players (3D)', 'alerts.view': 'View alerts', 'incidents.view': 'View incident replays',
  'ai.use': 'Use AI analysis', 'inventory.view': 'View inventories', 'inventory.edit': 'Take / give items', 'players.kick': 'Kick players',
  'players.message': 'Message players', 'command.run': 'Run console commands', 'profiles.view': 'Player profiles', 'notes.manage': 'Case notes & watchlist',
  'analytics.view': 'Heatmap, trends & health', 'reports.view': 'View reports', 'reports.manage': 'Handle reports', 'players.mute': 'Mute players', 'players.ban': 'Ban players', 'players.spectate': 'Teleport spectate',
  'perf.view': 'Performance (MSPT, memory, lag shield)', 'perf.manage': 'Run pre-gen & performance actions',
  'banwave.view': 'View the ban wave queue', 'banwave.manage': 'Run and edit ban waves', 'modules.view': 'View module settings', 'modules.edit': 'Edit modules, settings & ore lists',
}

const tab = ref<string>(brand.id === 'centurion' ? 'Performance' : 'Overview')
const loading = ref(true)
const error = ref('')
const plugins = ref<Plugin[]>([])
const servers = ref<Server[]>([])
const serverId = ref('')
const players = ref<Player[]>([])
const alerts = ref<Alert[]>([])
const mapAlerts = ref<Alert[]>([])
const incidents = ref<IncidentRow[]>([])
const incident = ref<Incident | null>(null)
const watchId = ref('')
const inventory = ref<any[][] | null>(null)
const aiText = ref('')
const aiBusy = ref(false)
const newToken = ref('')
const busy = ref(false)
const trusted = ref<Trusted[]>([])
const allPerms = ref<string[]>([])
const trustName = ref('')
const trustNotice = ref('')
const actions = ref<Action[]>([])
const consoleLine = ref('')
const giveMaterial = ref('')
const giveAmount = ref(1)
const actionNotice = ref('')
const gladiator = computed(() => plugins.value.find(plugin => plugin.id === brand.id))
const server = computed(() => servers.value.find(item => item.id === serverId.value))
const can = (perm: string) => !!server.value?.perms?.includes(perm)

// ---- test mode: a fully simulated server so the Centurion dashboard can be tried with no real
// server and no license. Every tab works except Follow cam and Teleport & spectate, which need an
// actual connected Minecraft client. See test-mode-mock.ts for the simulated data/actions.
const testMode = ref(false)
function enterTestMode() {
  installTestModeMock(api)
  testMode.value = true
  loading.value = false
  error.value = ''
  servers.value = [testModeServer()]
  serverId.value = TEST_SERVER_ID
  tab.value = brand.id === 'centurion' ? 'Performance' : 'Overview'
  menuOpen.value = false
}
function exitTestMode() {
  uninstallTestModeMock()
  testMode.value = false
  servers.value = []
  serverId.value = ''
  tab.value = brand.id === 'centurion' ? 'Performance' : 'Overview'
  loadAll()
}
const menuOpen = ref(false)
function pickServer(id: string) { serverId.value = id; menuOpen.value = false }
function closeMenu(event: MouseEvent) { if (!(event.target as HTMLElement | null)?.closest?.('.pd-menu')) menuOpen.value = false }
onMounted(() => document.addEventListener('click', closeMenu))
onBeforeUnmount(() => document.removeEventListener('click', closeMenu))
async function queueWatched() {
  if (!watched.value) return
  const reason = prompt(`Queue ${watched.value.n} for the next ban wave? Reason:`, 'Cheating')
  if (reason === null) return
  try {
    await accountRequest(`${base.value}/banwave/action`, { method: 'POST', body: JSON.stringify({ kind: 'banwave_add', player: watched.value.u, name: watched.value.n, reason }) })
    error.value = ''
  } catch (failure: any) { error.value = failure?.message || 'Could not queue the player.' }
}
const tabs = computed(() => (testMode.value ? TAB_DEFS.filter(def => !['Follow cam', 'Link a server'].includes(def.name))
  : TAB_DEFS.filter(def => (def.perm === 'perf.view' && brand.id !== 'centurion') ? false : (def.perm === 'any' ? true
  : def.perm === 'link' ? !servers.value.length || can('servers.manage')
  : def.perm === 'actions'
  ? ['command.run', 'inventory.edit', 'players.kick', 'players.message'].some(can) : can(def.perm))))
  .filter(def => def.name !== 'Security' || brand.id !== 'centurion'))
const watched = computed(() => players.value.find(player => player.u === watchId.value))
const worlds = computed(() => [...new Set(players.value.map(player => player.w))])
const world = ref('')

let pollTimer: number | undefined
let raf = 0
let polling = false
let autoTried = false

const base = computed(() => `${api}/servers/${serverId.value}`)
const riskColor = (risk: number) => (risk >= 40 ? '#f87171' : risk >= 15 ? '#fbbf24' : '#34d399')
const ago = (time: number | null) => {
  if (!time) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
  return seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.round(seconds / 60)}m ago` : `${Math.round(seconds / 3600)}h ago`
}

async function loadAll() {
  loading.value = true
  error.value = ''
  try {
    plugins.value = (await accountRequest<{ plugins: Plugin[] }>('/plugin-dashboard/me')).plugins
    if (gladiator.value?.owned) {
      servers.value = (await accountRequest<{ servers: Server[] }>(`${api}/servers`)).servers
      if (!servers.value.length && !autoTried) {
        autoTried = true
        await createServer(true)
      }
      if (!serverId.value && servers.value.length) serverId.value = servers.value[0].id
    }
  } catch (reason: any) {
    error.value = reason?.message || 'Could not load plugin dashboards.'
  } finally {
    loading.value = false
  }
}

async function poll() {
  if (polling || !serverId.value || document.hidden || !can('map.view')) return
  polling = true
  try {
    const query = watchId.value ? `?watch=${watchId.value}` : ''
    const data = await accountRequest<{ server: Server; players: Player[]; inventory: any[][] | null }>(`${base.value}/live${query}`)
    const index = servers.value.findIndex(item => item.id === serverId.value)
    if (index >= 0) servers.value[index] = data.server
    players.value = data.players
    inventory.value = data.inventory
    if (!world.value || !worlds.value.includes(world.value)) world.value = worlds.value[0] || ''
    error.value = ''
  } catch (reason: any) {
    error.value = reason?.message || 'Live data unavailable.'
  } finally {
    polling = false
  }
}

async function loadAlerts() {
  if (!serverId.value || !can('alerts.view')) return
  alerts.value = (await accountRequest<{ alerts: Alert[] }>(`${base.value}/alerts`)).alerts
  mapAlerts.value = alerts.value.filter(alert => alert.x != null && alert.z != null && Date.now() - alert.at < 30 * 60000)
}
async function loadIncidents() {
  if (!serverId.value || !can('incidents.view')) return
  incidents.value = (await accountRequest<{ incidents: IncidentRow[] }>(`${base.value}/incidents`)).incidents
}
async function loadActions() {
  if (!serverId.value) return
  try { actions.value = (await accountRequest<{ commands: Action[] }>(`${base.value}/commands`)).commands } catch { /* no permission */ }
}
const roles = ref<{ presets: any[]; custom: any[] }>({ presets: [], custom: [] })
async function setRole(user: Trusted, role: string) {
  try {
    const data = await accountRequest<{ perms: string[] }>(`${api}/trusted/${user.id}`, { method: 'PUT', body: JSON.stringify({ role }) })
    user.role = role
    user.perms = data.perms
  } catch (reason: any) { trustNotice.value = reason?.message || 'Could not set the role.' }
}
async function setExpiry(user: Trusted, value: string) {
  if (!value) return
  try {
    const data = await accountRequest<{ expiresAt: number | null }>(`${api}/trusted/${user.id}`, { method: 'PUT', body: JSON.stringify({ expiresInDays: value === 'never' ? null : Number(value) }) })
    user.expiresAt = data.expiresAt
  } catch (reason: any) { trustNotice.value = reason?.message || 'Could not set the expiry.' }
}
async function loadTrusted() {
  try { roles.value = await accountRequest(`${api}/roles`) } catch { /* optional */ }
  const data = await accountRequest<{ permissions: string[]; trusted: Trusted[] }>(`${api}/trusted`)
  allPerms.value = data.permissions
  trusted.value = data.trusted
}
async function openIncident(id: string) {
  tab.value = 'Incidents'
  incident.value = (await accountRequest<{ incident: Incident }>(`${base.value}/incidents/${id}`)).incident
  aiText.value = incident.value.ai || ''
  replayAt.value = 0
  playing.value = false
  await mountViewer()
}

// ---------------------------------------------------------------- 3D replay viewer (replay-viewer.js)
const replayHost = ref<HTMLElement>()
let replayViewer: { destroy(): void } | null = null
let viewerToken = 0
function closeViewer() { replayViewer?.destroy(); replayViewer = null }
async function mountViewer() {
  const token = ++viewerToken
  closeViewer()
  const data = incident.value
  if (!data?.frames?.length) return
  const xs = data.frames.map(frame => frame[1]), zs = data.frames.map(frame => frame[3])
  const minCx = Math.floor(Math.min(...xs) / 16) - 3, maxCx = Math.floor(Math.max(...xs) / 16) + 3
  const minCz = Math.floor(Math.min(...zs) / 16) - 3, maxCz = Math.floor(Math.max(...zs) / 16) + 3
  if (maxCx - minCx < 30 && maxCz - minCz < 30) await fetchChunks(data.world, minCx, maxCx, minCz, maxCz)
  const chunks = [...(chunksFor(data.world)?.values() || [])].filter(chunk => chunk.cx >= minCx && chunk.cx <= maxCx && chunk.cz >= minCz && chunk.cz <= maxCz)
  await nextTick()
  if (token !== viewerToken || !replayHost.value) return
  const { mountReplay } = await import('./replay-viewer.js')
  if (token !== viewerToken || !replayHost.value) return
  replayViewer = await mountReplay(replayHost.value, { incident: data, chunks, remount: () => mountViewer() })
  if (token !== viewerToken) closeViewer()
}
function markFalseFlag() {
  if (!incident.value) return
  runAction({ kind: 'falseflag', player: incident.value.playerUuid, check: incident.value.check },
    `Mark ${incident.value.player}'s ${incident.value.check} flag as false? Gladiator removes the points and the global logs use it to tune the check.`)
}

// ---------------------------------------------------------------- security (virus scans, Camera Guard, false flags)
const security = ref<any>(null)
async function loadSecurity() {
  try { security.value = (await accountRequest<{ security: any }>(`${base.value}/security`)).security } catch { security.value = null }
}
async function explain() {
  if (!incident.value || aiBusy.value) return
  aiBusy.value = true
  try {
    aiText.value = (await accountRequest<{ text: string }>(`${base.value}/incidents/${incident.value.id}/explain`, { method: 'POST' })).text
  } catch (reason: any) {
    aiText.value = reason?.message || 'AI analysis failed.'
  } finally {
    aiBusy.value = false
  }
}

async function createServer(auto = false) {
  if (busy.value) return
  if (testMode.value) { error.value = 'Adding a server is not simulated in test mode — exit test mode to link a real one.'; return }
  busy.value = true
  try {
    const name = servers.value.length ? `Server ${servers.value.length + 1}` : 'My server'
    const result = await accountRequest<{ server: { id: string }; token: string }>(`${api}/servers`, { method: 'POST', body: JSON.stringify({ name }) })
    newToken.value = result.token
    if (auto) tab.value = 'Servers'
    servers.value = (await accountRequest<{ servers: Server[] }>(`${api}/servers`)).servers
    serverId.value = result.server.id
  } catch (reason: any) {
    error.value = reason?.message || 'Could not create the server.'
  } finally {
    busy.value = false
  }
}
async function rotate(id: string) {
  if (testMode.value) { newToken.value = 'TEST-MODE-TOKEN-NOT-REAL'; return }
  if (!confirm('Rotate this token? The old token stops working immediately.')) return
  newToken.value = (await accountRequest<{ token: string }>(`${api}/servers/${id}/rotate`, { method: 'POST' })).token
}
async function remove(id: string) {
  if (testMode.value) { exitTestMode(); return }
  if (!confirm('Disconnect this server and delete its token?')) return
  await accountRequest(`${api}/servers/${id}`, { method: 'DELETE' })
  if (serverId.value === id) serverId.value = ''
  await loadAll()
}

async function addTrusted() {
  trustNotice.value = ''
  try {
    await accountRequest(`${api}/trusted`, { method: 'POST', body: JSON.stringify({ username: trustName.value }) })
    trustName.value = ''
    await loadTrusted()
  } catch (reason: any) {
    trustNotice.value = reason?.message || 'Could not add that user.'
  }
}
async function togglePerm(user: Trusted, perm: string) {
  const next = user.perms.includes(perm) ? user.perms.filter(item => item !== perm) : [...user.perms, perm]
  user.perms = next
  try {
    await accountRequest(`${api}/trusted/${user.id}`, { method: 'PUT', body: JSON.stringify({ perms: next }) })
  } catch (reason: any) {
    trustNotice.value = reason?.message || 'Could not save permissions.'
    await loadTrusted()
  }
}
async function removeTrusted(user: Trusted) {
  if (!confirm(`Remove ${user.name}'s access?`)) return
  await accountRequest(`${api}/trusted/${user.id}`, { method: 'DELETE' })
  await loadTrusted()
}

async function runAction(body: Record<string, unknown>, confirmText?: string) {
  if (confirmText && !confirm(confirmText)) return
  actionNotice.value = ''
  try {
    await accountRequest(`${base.value}/commands`, { method: 'POST', body: JSON.stringify(body) })
    actionNotice.value = 'Queued. The server runs it within a couple of seconds.'
    setTimeout(loadActions, 2500)
    loadActions()
  } catch (reason: any) {
    actionNotice.value = reason?.message || 'Action failed.'
  }
}
function runConsole() {
  const line = consoleLine.value.trim()
  if (!line) return
  runAction({ kind: 'console', command: line }, `Run "/${line.replace(/^\//, '')}" on the server console?`)
  consoleLine.value = ''
}
function takeSlot(slot: number) {
  if (watched.value) runAction({ kind: 'inv_take', player: watched.value.u, slot }, `Remove this item from ${watched.value.n}?`)
}
function giveItem() {
  if (watched.value && giveMaterial.value) runAction({ kind: 'inv_give', player: watched.value.u, material: giveMaterial.value, amount: giveAmount.value })
}
function kickWatched() {
  const reason = prompt(`Kick ${watched.value?.n}? Reason:`, 'Removed by a server administrator.')
  if (reason !== null && watched.value) runAction({ kind: 'kick', player: watched.value.u, reason })
}
function messageWatched() {
  const text = prompt(`Message to ${watched.value?.n}:`)
  if (text && watched.value) runAction({ kind: 'message', player: watched.value.u, text })
}
function watchPlayer(id: string, destination?: string) {
  watchId.value = id
  if (destination) tab.value = destination
  poll()
}

// ---------------------------------------------------------------- terrain chunks (shared by map and 3D cam)
const chunkCache = new Map<string, Map<string, Chunk>>()
const chunkFetchedAt = new Map<string, number>()
const blockColors: Record<string, string> = {
  GRASS_BLOCK: '#5d9b3a', DIRT: '#79553a', STONE: '#7d7d7d', SAND: '#dbcf9a', WATER: '#2f5fc9', SNOW: '#f4f8fb', SNOW_BLOCK: '#f4f8fb',
  GRAVEL: '#857f7b', LAVA: '#e0620d', NETHERRACK: '#6d2c2c', END_STONE: '#dcd9a0', ICE: '#9cc7f2', PACKED_ICE: '#9cc7f2', PODZOL: '#6b4a2b',
  MYCELIUM: '#6f6275', TERRACOTTA: '#9a5b3f', RED_SAND: '#b8602b', COBBLESTONE: '#777777', BEDROCK: '#333333', DEEPSLATE: '#55555a',
}
const blockColor = (name: string) => blockColors[name]
  || (name.includes('LEAVES') ? '#3c7a2a' : name.includes('LOG') || name.includes('PLANKS') ? '#8a6a3d' : name.includes('SAND') ? '#dbcf9a'
    : name.includes('DEEPSLATE') ? '#55555a' : name.includes('STONE') || name.includes('ORE') ? '#7d7d7d' : name.includes('WATER') ? '#2f5fc9'
      : name.includes('GRASS') || name.includes('FERN') ? '#5d9b3a' : name.includes('TERRACOTTA') ? '#9a5b3f' : name.includes('SNOW') ? '#f4f8fb' : '#6b8e5a')
const rgb = (hex: string): [number, number, number] => { const v = parseInt(hex.slice(1), 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255] }
const shadeColor = (hex: string, factor: number) => { const [r, g, b] = rgb(hex); const f = (n: number) => Math.max(0, Math.min(255, Math.round(n * factor))); return `rgb(${f(r)},${f(g)},${f(b)})` }

const CHUNK_GRID = 16
function prepareChunk(chunk: Chunk) {
  const col: string[] = []
  const canvas = document.createElement('canvas')
  canvas.width = CHUNK_GRID; canvas.height = CHUNK_GRID
  const ctx = canvas.getContext('2d')!
  const clamp = (v: number) => Math.max(0, Math.min(CHUNK_GRID - 1, v))
  const at = (i: number, j: number) => chunk.h[clamp(j) * CHUNK_GRID + clamp(i)]
  for (let j = 0; j < CHUNK_GRID; j++) {
    for (let i = 0; i < CHUNK_GRID; i++) {
      const index = j * CHUNK_GRID + i
      const slope = (at(i - 1, j - 1) - at(i + 1, j + 1)) * 0.07 + (at(i, j - 1) - at(i, j + 1)) * 0.03
      const depth = chunk.d?.[index] || 0
      let factor = Math.max(0.55, Math.min(1.35, 1 + slope + (chunk.h[index] - 64) * 0.0015))
      if (depth > 0) factor *= Math.max(0.35, 1 - depth * 0.045)
      let color = shadeColor(blockColor(chunk.m[chunk.c[index]] || 'GRASS_BLOCK'), factor)
      // A canopy cell (tree, roof, anything above the walkable ground) reads as a darker tint of
      // its own color from directly overhead - distinct from open ground without needing a whole
      // separate top-down legend. The full raised shape still shows up in the 3D follow cam below.
      const canopyAbove = (chunk.ch?.[index] ?? chunk.h[index]) - chunk.h[index]
      if (canopyAbove > 0) {
        color = shadeColor(blockColor(chunk.m[chunk.cc?.[index] ?? chunk.c[index]] || 'OAK_LEAVES'),
          factor * Math.max(0.5, 1 - Math.min(canopyAbove, 12) * 0.03))
      }
      col.push(color)
      ctx.fillStyle = color
      ctx.fillRect(i, j, 1, 1)
    }
  }
  chunk.col = col; chunk.img = canvas
}
async function fetchChunks(forWorld: string, minX: number, maxX: number, minZ: number, maxZ: number) {
  if (!forWorld || !serverId.value || !can('map.view')) return
  const key = `${serverId.value}|${forWorld}|${minX >> 2}|${maxX >> 2}|${minZ >> 2}|${maxZ >> 2}`
  if (Date.now() - (chunkFetchedAt.get(key) || 0) < 6000) return
  chunkFetchedAt.set(key, Date.now())
  try {
    const data = await accountRequest<{ chunks: Chunk[] }>(`${base.value}/chunks?world=${encodeURIComponent(forWorld)}&minx=${minX}&maxx=${maxX}&minz=${minZ}&maxz=${maxZ}`)
    const store = chunkCache.get(serverId.value + '|' + forWorld) || new Map<string, Chunk>()
    for (const chunk of data.chunks) { prepareChunk(chunk); store.set(`${chunk.cx},${chunk.cz}`, chunk) }
    chunkCache.set(serverId.value + '|' + forWorld, store)
  } catch { /* keep what we have */ }
}
const chunksFor = (forWorld: string) => chunkCache.get(serverId.value + '|' + forWorld)

// ---------------------------------------------------------------- live map (top-down, terrain, alert marks, focus)
const mapCanvas = ref<HTMLCanvasElement>()
const camCanvas = ref<HTMLCanvasElement>()
const replayCanvas = ref<HTMLCanvasElement>()
const mapZoom = ref(4)
const mapCenter = ref({ x: 0, z: 0 })
const focusId = ref('')
const hover = ref<Player | null>(null)
const hoverAlert = ref<Alert | null>(null)
let dragging: { x: number; z: number; cx: number; cz: number; moved: boolean } | null = null
const focusPlayer = computed(() => players.value.find(player => player.u === focusId.value))

function fit() {
  focusId.value = ''
  const list = players.value.filter(player => player.w === world.value)
  if (!list.length) return
  const xs = list.map(player => player.x)
  const zs = list.map(player => player.z)
  mapCenter.value = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }
  const span = Math.max(60, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
  mapZoom.value = Math.max(0.3, Math.min(8, 380 / span))
}
function drawMap() {
  const canvas = mapCanvas.value
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth * dpr
  const height = canvas.clientHeight * dpr
  if (!width || !height) return
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const focus = focusPlayer.value
  if (focus) {
    mapCenter.value = { x: mapCenter.value.x + (focus.x - mapCenter.value.x) * 0.15, z: mapCenter.value.z + (focus.z - mapCenter.value.z) * 0.15 }
    mapZoom.value += (Math.max(mapZoom.value, 7) - mapZoom.value) * 0.12
    if (focus.w !== world.value) world.value = focus.w
  }
  const scale = mapZoom.value * dpr
  const wx = (x: number) => width / 2 + (x - mapCenter.value.x) * scale
  const wz = (z: number) => height / 2 + (z - mapCenter.value.z) * scale
  context.fillStyle = '#0b0f1a'
  context.fillRect(0, 0, width, height)
  const left = mapCenter.value.x - width / 2 / scale, right = mapCenter.value.x + width / 2 / scale
  const top = mapCenter.value.z - height / 2 / scale, bottom = mapCenter.value.z + height / 2 / scale
  const minCx = Math.floor(left / 16), maxCx = Math.floor(right / 16), minCz = Math.floor(top / 16), maxCz = Math.floor(bottom / 16)
  if (maxCx - minCx < 40 && maxCz - minCz < 40) fetchChunks(world.value, minCx, maxCx, minCz, maxCz)
  const store = chunksFor(world.value)
  context.imageSmoothingEnabled = mapZoom.value < 2.5
  if (store) {
    for (const chunk of store.values()) {
      if (!chunk.img || chunk.cx < minCx || chunk.cx > maxCx || chunk.cz < minCz || chunk.cz > maxCz) continue
      context.drawImage(chunk.img, wx(chunk.cx * 16), wz(chunk.cz * 16), 16 * scale + 0.5, 16 * scale + 0.5)
    }
  }
  const step = [16, 64, 256, 1024].find(size => size * scale >= 70) || 1024
  context.strokeStyle = 'rgba(255,255,255,.07)'
  context.lineWidth = 1
  context.fillStyle = 'rgba(226,232,240,.55)'
  context.font = `${10 * dpr}px ui-monospace, monospace`
  for (let x = Math.floor(left / step) * step; x < right; x += step) { context.beginPath(); context.moveTo(wx(x), 0); context.lineTo(wx(x), height); context.stroke(); context.fillText(String(x), wx(x) + 3, 12 * dpr) }
  for (let z = Math.floor(top / step) * step; z < bottom; z += step) { context.beginPath(); context.moveTo(0, wz(z)); context.lineTo(width, wz(z)); context.stroke(); context.fillText(String(z), 3, wz(z) - 3) }
  for (const alert of mapAlerts.value) {
    if (alert.world && alert.world !== world.value) continue
    const age = Math.min(1, (Date.now() - alert.at) / (30 * 60000))
    const ax = wx(alert.x as number), az = wz(alert.z as number)
    const size = 9 * dpr
    context.globalAlpha = 1 - age * 0.65
    context.fillStyle = alert.points >= 8 ? '#ef4444' : '#f59e0b'
    context.beginPath(); context.moveTo(ax, az - size); context.lineTo(ax + size, az + size * 0.8); context.lineTo(ax - size, az + size * 0.8); context.closePath(); context.fill()
    context.fillStyle = '#111'; context.font = `bold ${10 * dpr}px system-ui`; context.textAlign = 'center'; context.fillText('!', ax, az + size * 0.6); context.textAlign = 'start'
    context.globalAlpha = 1
  }
  for (const player of players.value) {
    if (player.w !== world.value) continue
    const sx = wx(player.x), sy = wz(player.z)
    const color = riskColor(player.risk)
    const radians = ((player.yaw + 90) * Math.PI) / 180
    context.strokeStyle = '#000'; context.lineWidth = 4 * dpr
    context.beginPath(); context.moveTo(sx, sy); context.lineTo(sx + Math.cos(radians) * 18 * dpr, sy + Math.sin(radians) * 18 * dpr); context.stroke()
    context.strokeStyle = color; context.lineWidth = 2 * dpr
    context.beginPath(); context.moveTo(sx, sy); context.lineTo(sx + Math.cos(radians) * 18 * dpr, sy + Math.sin(radians) * 18 * dpr); context.stroke()
    context.fillStyle = color
    context.beginPath(); context.arc(sx, sy, (player.u === focusId.value ? 8 : 6) * dpr, 0, Math.PI * 2); context.fill()
    context.strokeStyle = '#fff'; context.lineWidth = 1.5 * dpr; context.stroke()
    context.font = `600 ${11 * dpr}px system-ui, sans-serif`
    context.lineWidth = 3 * dpr; context.strokeStyle = 'rgba(0,0,0,.8)'; context.strokeText(player.n, sx + 10 * dpr, sy - 8 * dpr)
    context.fillStyle = '#f1f5f9'; context.fillText(player.n, sx + 10 * dpr, sy - 8 * dpr)
  }
}
function pickAt(event: MouseEvent) {
  const rect = mapCanvas.value!.getBoundingClientRect()
  const px = event.clientX - rect.left, py = event.clientY - rect.top
  const sx = (x: number) => rect.width / 2 + (x - mapCenter.value.x) * mapZoom.value
  const sz = (z: number) => rect.height / 2 + (z - mapCenter.value.z) * mapZoom.value
  const player = players.value.find(item => item.w === world.value && Math.hypot(sx(item.x) - px, sz(item.z) - py) < 11) || null
  const alert = player ? null : mapAlerts.value.find(item => (!item.world || item.world === world.value) && Math.hypot(sx(item.x as number) - px, sz(item.z as number) - py) < 12) || null
  return { player, alert }
}
function mapDown(event: MouseEvent) { dragging = { x: event.clientX, z: event.clientY, cx: mapCenter.value.x, cz: mapCenter.value.z, moved: false } }
function mapMove(event: MouseEvent) {
  if (dragging) {
    const dx = event.clientX - dragging.x, dy = event.clientY - dragging.z
    if (Math.abs(dx) + Math.abs(dy) > 4) { dragging.moved = true; focusId.value = '' }
    if (dragging.moved) mapCenter.value = { x: dragging.cx - dx / mapZoom.value, z: dragging.cz - dy / mapZoom.value }
  } else {
    const hit = pickAt(event)
    hover.value = hit.player
    hoverAlert.value = hit.alert
  }
}
function mapUp(event: MouseEvent) {
  const wasDrag = dragging?.moved
  dragging = null
  if (wasDrag) return
  const hit = pickAt(event)
  if (hit.player) { focusId.value = hit.player.u; watchPlayer(hit.player.u) }
  else if (hit.alert?.incidentId && can('incidents.view')) openIncident(hit.alert.incidentId)
  else focusId.value = ''
}
function mapWheel(event: WheelEvent) {
  event.preventDefault()
  mapZoom.value = Math.max(0.2, Math.min(16, mapZoom.value * (event.deltaY < 0 ? 1.15 : 1 / 1.15)))
}

// ---------------------------------------------------------------- 3D camera (true third person or orbit)
const camMode = ref<'third' | 'orbit'>('third')
let camYaw = 0.6
let camPitch = 0.4
let camDistance = 9
let camDrag: { x: number; y: number } | null = null
const smooth = { x: 0, y: 0, z: 0, yaw: 0, set: false }

const NEAR_PLANE = 0.4

function project(vx: number, vy: number, vz: number, width: number, height: number) {
  const cosY = Math.cos(camYaw), sinY = Math.sin(camYaw)
  const x1 = -vx * cosY + vz * sinY
  const z1 = vx * sinY + vz * cosY
  const cosP = Math.cos(camPitch), sinP = Math.sin(camPitch)
  const y2 = vy * cosP - z1 * sinP
  const z2 = vy * sinP + z1 * cosP + camDistance
  if (z2 < NEAR_PLANE) return null
  const focal = height * 0.95
  return [width / 2 + (x1 / z2) * focal, height / 2 - (y2 / z2) * focal, z2] as const
}

// Camera-space coordinates for a world point (same rotation as project(), but stops short of the
// perspective divide) so a whole quad can be clipped against the near plane before any division
// happens - dividing by a z2 that's still allowed to be ~0 is exactly what was blowing single quads
// up to cover the whole screen whenever one corner sat just behind the camera.
function toCamSpace(vx: number, vy: number, vz: number): [number, number, number] {
  const cosY = Math.cos(camYaw), sinY = Math.sin(camYaw)
  const x1 = -vx * cosY + vz * sinY
  const z1 = vx * sinY + vz * cosY
  const cosP = Math.cos(camPitch), sinP = Math.sin(camPitch)
  const y2 = vy * cosP - z1 * sinP
  const z2 = vy * sinP + z1 * cosP + camDistance
  return [x1, y2, z2]
}

// Sutherland-Hodgman clip of one polygon against a single plane, expressed as "distFn(point) >= 0
// means in front of the plane". Walks the edges and, wherever one endpoint is in front and the
// other behind, inserts the intersection point instead of keeping or dropping the whole quad.
function clipAgainstPlane(points: [number, number, number][], distFn: (point: [number, number, number]) => number): [number, number, number][] {
  const out: [number, number, number][] = []
  for (let i = 0; i < points.length; i++) {
    const curr = points[i]
    const prev = points[(i + points.length - 1) % points.length]
    const currD = distFn(curr)
    const prevD = distFn(prev)
    const currIn = currD >= 0
    const prevIn = prevD >= 0
    if (currIn !== prevIn) {
      const t = prevD / (prevD - currD)
      out.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t, prev[2] + (curr[2] - prev[2]) * t])
    }
    if (currIn) out.push(curr)
  }
  return out
}

// Builds one filled cell from a world-space quad (or any polygon): transforms to camera space,
// clips against the near plane AND the four side planes of the view frustum, then does the
// perspective divide on whatever survives. The near-plane clip alone isn't enough: a point can
// sit comfortably in front of the camera (z2 well past NEAR_PLANE) while still being almost
// perpendicular to the view direction, and x/z2 or y/z2 blows up toward infinity as that angle
// approaches 90 degrees - exactly the degenerate case a real FOV would simply cut off. Clipping
// against the screen's actual left/right/top/bottom edges (in camera space, before the divide)
// bounds every surviving polygon to something that can only ever cover the visible frame, instead
// of occasionally exploding into a shape thousands of pixels across. Replaces the old "project all
// 4 corners, discard the whole quad if any one lands behind the camera" approach everywhere a
// filled polygon gets added to the scene.
function pushPolygon(
  cells: { depth: number; points: number[][]; fill: string }[],
  worldPoints: readonly (readonly [number, number, number])[],
  fill: string,
  width: number,
  height: number,
  depthBias = 0,
) {
  const focal = height * 0.95
  const halfW = width / (2 * focal)
  const halfH = height / (2 * focal)
  let poly = worldPoints.map(point => toCamSpace(point[0], point[1], point[2]))
  poly = clipAgainstPlane(poly, point => point[2] - NEAR_PLANE)
  if (poly.length >= 3) poly = clipAgainstPlane(poly, point => point[0] + point[2] * halfW)
  if (poly.length >= 3) poly = clipAgainstPlane(poly, point => point[2] * halfW - point[0])
  if (poly.length >= 3) poly = clipAgainstPlane(poly, point => point[1] + point[2] * halfH)
  if (poly.length >= 3) poly = clipAgainstPlane(poly, point => point[2] * halfH - point[1])
  if (poly.length < 3) return
  const screenPoints = poly.map(point => [width / 2 + (point[0] / point[2]) * focal, height / 2 - (point[1] / point[2]) * focal])
  const depth = poly.reduce((sum, point) => sum + point[2], 0) / poly.length
  cells.push({ depth: depth + depthBias, points: screenPoints, fill })
}
function drawCam() {
  const canvas = camCanvas.value
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth * dpr
  const height = canvas.clientHeight * dpr
  if (!width || !height) return
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const sky = context.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, '#1d4ed8'); sky.addColorStop(0.55, '#7dd3fc'); sky.addColorStop(1, '#bae6fd')
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  const target = watched.value
  if (!target) return
  if (!smooth.set) Object.assign(smooth, { x: target.x, y: target.y, z: target.z, yaw: target.yaw, set: true })
  smooth.x += (target.x - smooth.x) * 0.2
  smooth.y += (target.y - smooth.y) * 0.2
  smooth.z += (target.z - smooth.z) * 0.2
  smooth.yaw += (((target.yaw - smooth.yaw + 540) % 360) - 180) * 0.12
  if (camMode.value === 'third') {
    camYaw = (-smooth.yaw * Math.PI) / 180
    camPitch = 0.32
  }
  const focusY = smooth.y + 1.6
  const store = chunksFor(target.w)
  const cx0 = Math.floor(smooth.x / 16), cz0 = Math.floor(smooth.z / 16)
  // Render radius came down from 4 chunks to 3 to offset full 1-block resolution replacing the old
  // 2-block one (4x the cells per chunk) - same approximate view distance, a more sane cell count.
  fetchChunks(target.w, cx0 - 3, cx0 + 3, cz0 - 3, cz0 + 3)
  if (store) {
    const cells: { depth: number; points: number[][]; fill: string }[] = []
    // Full 3D canopy boxes (trunk sides + leaf top) only get built within this many blocks of the
    // camera - real geometry where it actually reads as a tree close up, a flat tinted patch
    // (already baked into chunk.col by prepareChunk) everywhere farther out. Standard distance-LOD
    // trade-off: without it, a dense forest a chunk or two out would multiply the painter's-algorithm
    // shape count far enough to stall the frame.
    const canopyRadius = 24
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const chunk = store.get(`${cx0 + dx},${cz0 + dz}`)
        if (!chunk?.col) continue
        for (let j = 0; j < CHUNK_GRID; j++) {
          for (let i = 0; i < CHUNK_GRID; i++) {
            const index = j * CHUNK_GRID + i
            const x0 = chunk.cx * 16 + i - smooth.x, z0 = chunk.cz * 16 + j - smooth.z
            const y = chunk.h[index] + 1 - focusY
            pushPolygon(cells, [[x0, y, z0], [x0 + 1, y, z0], [x0 + 1, y, z0 + 1], [x0, y, z0 + 1]], chunk.col[index], width, height)
            const lower = Math.min(chunk.h[j * CHUNK_GRID + Math.min(CHUNK_GRID - 1, i + 1)], chunk.h[Math.min(CHUNK_GRID - 1, j + 1) * CHUNK_GRID + i])
            const drop = Math.min(6, chunk.h[index] - lower)
            if (drop > 1) {
              pushPolygon(cells, [[x0 + 1, y, z0 + 1], [x0, y, z0 + 1], [x0, y - drop, z0 + 1], [x0 + 1, y - drop, z0 + 1]],
                shadeColor(blockColor(chunk.m[chunk.c[index]] || 'STONE'), 0.5), width, height, 0.01)
            }
            const canopyTop = chunk.ch?.[index] ?? chunk.h[index]
            const rise = canopyTop - chunk.h[index]
            if (rise > 0 && x0 * x0 + z0 * z0 < canopyRadius * canopyRadius) {
              const topY = canopyTop + 1 - focusY
              const canopyFill = shadeColor(blockColor(chunk.m[chunk.cc?.[index] ?? chunk.c[index]] || 'OAK_LEAVES'), 1)
              pushPolygon(cells, [[x0, topY, z0], [x0 + 1, topY, z0], [x0 + 1, topY, z0 + 1], [x0, topY, z0 + 1]], canopyFill, width, height, -0.01)
              // Two visible trunk/canopy side faces (south + east) are enough to read as solid from
              // any normal viewing angle without drawing all four every time.
              const sideFill = shadeColor(canopyFill, 0.72)
              pushPolygon(cells, [[x0, y, z0 + 1], [x0 + 1, y, z0 + 1], [x0 + 1, topY, z0 + 1], [x0, topY, z0 + 1]], sideFill, width, height, -0.005)
              pushPolygon(cells, [[x0 + 1, y, z0], [x0 + 1, y, z0 + 1], [x0 + 1, topY, z0 + 1], [x0 + 1, topY, z0]], sideFill, width, height, -0.005)
            }
          }
        }
      }
    }
    cells.sort((a, b) => b.depth - a.depth)
    for (const cell of cells) {
      context.beginPath()
      cell.points.forEach((point, i) => (i ? context.lineTo(point[0], point[1]) : context.moveTo(point[0], point[1])))
      context.closePath()
      context.fillStyle = cell.fill
      context.fill()
      context.strokeStyle = cell.fill
      context.lineWidth = 1
      context.stroke()
    }
  }
  const others = players.value.filter(player => player.w === target.w && Math.hypot(player.x - target.x, player.z - target.z) < 48)
  others.sort((a, b) => Math.hypot(b.x - smooth.x, b.z - smooth.z) - Math.hypot(a.x - smooth.x, a.z - smooth.z))
  for (const player of others) {
    const own = player.u === target.u
    const px = own ? smooth.x : player.x, py = own ? smooth.y : player.y, pz = own ? smooth.z : player.z
    const foot = project(px - smooth.x, py - focusY, pz - smooth.z, width, height)
    const head = project(px - smooth.x, py + 1.8 - focusY, pz - smooth.z, width, height)
    if (!foot || !head) continue
    context.lineCap = 'round'
    context.strokeStyle = 'rgba(0,0,0,.5)'; context.lineWidth = Math.max(5, (foot[1] - head[1]) * 0.34)
    context.beginPath(); context.moveTo(foot[0], foot[1]); context.lineTo(head[0], head[1]); context.stroke()
    context.strokeStyle = own ? '#38bdf8' : '#e2e8f0'; context.lineWidth = Math.max(3, (foot[1] - head[1]) * 0.26)
    context.beginPath(); context.moveTo(foot[0], foot[1]); context.lineTo(head[0], head[1]); context.stroke()
    const radians = (player.yaw * Math.PI) / 180
    const look = project(px - smooth.x - Math.sin(radians) * 1.6, py + 1.6 - focusY, pz - smooth.z + Math.cos(radians) * 1.6, width, height)
    if (look) { context.strokeStyle = '#fbbf24'; context.lineWidth = 2 * dpr; context.beginPath(); context.moveTo(head[0], head[1]); context.lineTo(look[0], look[1]); context.stroke() }
    context.font = `600 ${11 * dpr}px system-ui, sans-serif`; context.textAlign = 'center'
    context.lineWidth = 3 * dpr; context.strokeStyle = 'rgba(0,0,0,.8)'; context.strokeText(player.n, head[0], head[1] - 8 * dpr)
    context.fillStyle = '#fff'; context.fillText(player.n, head[0], head[1] - 8 * dpr); context.textAlign = 'start'
  }
}
function camDown(event: MouseEvent) { camDrag = { x: event.clientX, y: event.clientY } }
function camMove(event: MouseEvent) {
  if (!camDrag) return
  if (camMode.value === 'orbit') {
    camYaw += (event.clientX - camDrag.x) * 0.008
    camPitch = Math.max(0.12, Math.min(1.45, camPitch + (event.clientY - camDrag.y) * 0.006))
  }
  camDrag = { x: event.clientX, y: event.clientY }
}
function camWheel(event: WheelEvent) {
  event.preventDefault()
  camDistance = Math.max(3, Math.min(40, camDistance * (event.deltaY < 0 ? 0.9 : 1.1)))
}
function setCamMode(mode: 'third' | 'orbit') {
  camMode.value = mode
  camDistance = mode === 'third' ? 8 : 18
  if (mode === 'orbit') camPitch = 0.55
}

// ---------------------------------------------------------------- incident replay (top-down + timeline)
const replayAt = ref(0)
const playing = ref(false)
let lastFrameAt = 0
const duration = computed(() => (incident.value?.frames.length ? incident.value.frames[incident.value.frames.length - 1][0] : 0))
function frameAt(time: number) {
  const frames = incident.value?.frames || []
  if (!frames.length) return null
  const i = frames.findIndex(frame => frame[0] >= time)
  if (i <= 0) return frames[0]
  const a = frames[i - 1], b = frames[i]
  const t = (time - a[0]) / Math.max(1, b[0] - a[0])
  return [time, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t, b[4], b[5], b[6]]
}
function drawReplay() {
  const canvas = replayCanvas.value
  const context = canvas?.getContext('2d')
  const data = incident.value
  if (!canvas || !context || !data) return
  const dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth * dpr
  const height = canvas.clientHeight * dpr
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  context.fillStyle = '#0b0f1a'
  context.fillRect(0, 0, width, height)
  const xs = data.frames.map(frame => frame[1]), zs = data.frames.map(frame => frame[3])
  const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs)
  const span = Math.max(8, maxX - minX, maxZ - minZ)
  const scale = (Math.min(width, height) * 0.8) / span
  const px = (x: number) => width / 2 + (x - (minX + maxX) / 2) * scale
  const pz = (z: number) => height / 2 + (z - (minZ + maxZ) / 2) * scale
  context.lineWidth = 2 * dpr
  for (let i = 1; i < data.frames.length; i++) {
    const a = data.frames[i - 1], b = data.frames[i]
    const speed = Math.hypot(b[1] - a[1], b[3] - a[3]) / Math.max(0.05, (b[0] - a[0]) / 1000)
    context.strokeStyle = `hsl(${Math.max(0, 140 - speed * 14)} 85% 55%)`
    context.beginPath(); context.moveTo(px(a[1]), pz(a[3])); context.lineTo(px(b[1]), pz(b[3])); context.stroke()
  }
  for (const event of data.events) {
    const frame = frameAt(event[0])
    if (!frame) continue
    const reach = Number(event[2])
    context.fillStyle = reach > 3.1 ? '#f87171' : '#e2e8f0'
    context.beginPath(); context.arc(px(frame[1]), pz(frame[3]), (reach > 3.1 ? 5 : 3) * dpr, 0, Math.PI * 2); context.fill()
  }
  const now = frameAt(replayAt.value)
  if (now) {
    const radians = ((now[4] + 90) * Math.PI) / 180
    context.strokeStyle = '#fff'
    context.beginPath(); context.moveTo(px(now[1]), pz(now[3])); context.lineTo(px(now[1]) + Math.cos(radians) * 22 * dpr, pz(now[3]) + Math.sin(radians) * 22 * dpr); context.stroke()
    context.fillStyle = '#38bdf8'
    context.beginPath(); context.arc(px(now[1]), pz(now[3]), 7 * dpr, 0, Math.PI * 2); context.fill()
  }
}
const replayInfo = computed(() => {
  const frame = frameAt(replayAt.value)
  if (!frame) return ''
  const hits = (incident.value?.events || []).filter(event => Math.abs(event[0] - replayAt.value) < 400)
  return `x ${frame[1].toFixed(1)}  y ${frame[2].toFixed(1)}  z ${frame[3].toFixed(1)}  ·  ${(replayAt.value / 1000).toFixed(1)}s` + (hits.length ? `  ·  hit reach ${hits[0][2]}` : '')
})

// ---------------------------------------------------------------- inventory grid
const invBySlot = computed(() => { const map = new Map<number, any[]>(); for (const item of inventory.value || []) map.set(item[0], item); return map })
const itemLabel = (name: string) => name.split('_').map(part => part[0]).join('').slice(0, 3)
const itemTint = (name: string) => `hsl(${[...name].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 360} 45% 32%)`
const prettyItem = (name: string) => name.toLowerCase().replace(/_/g, ' ')
const slotTitle = (slot: number) => { const item = invBySlot.value.get(slot); return item ? prettyItem(item[1]) + (item[3] ? ' — ' + item[3] : '') : '' }
const slotStyle = (slot: number) => { const item = invBySlot.value.get(slot); return item ? { background: itemTint(item[1]) } : {} }
function slotClick(slot: number) { if (invBySlot.value.has(slot) && can('inventory.edit')) takeSlot(slot) }
const mainRows = [[9, 10, 11, 12, 13, 14, 15, 16, 17], [18, 19, 20, 21, 22, 23, 24, 25, 26], [27, 28, 29, 30, 31, 32, 33, 34, 35], [0, 1, 2, 3, 4, 5, 6, 7, 8]]

function loop(time: number) {
  if (playing.value && incident.value) {
    replayAt.value += time - lastFrameAt
    if (replayAt.value > duration.value) { replayAt.value = duration.value; playing.value = false }
  }
  lastFrameAt = time
  if (tab.value === 'Live map') drawMap()
  else if (tab.value === 'Follow cam') drawCam()
  else if (tab.value === 'Incidents') drawReplay()
  raf = requestAnimationFrame(loop)
}

watch(serverId, () => {
  players.value = []; watchId.value = ''; focusId.value = ''; incident.value = null; inventory.value = null
  nextTick(() => {
    if (tabs.value.length && !tabs.value.some(def => def.name === tab.value)) tab.value = tabs.value[0].name
  })
  poll(); loadAlerts().catch(() => {}); loadIncidents().catch(() => {}); loadActions()
})
watch(tab, async value => {
  if (value === 'Alerts') loadAlerts().catch(() => {})
  if (value === 'Incidents') loadIncidents().catch(() => {})
  if (value !== 'Incidents') closeViewer()
  if (value === 'Security') loadSecurity()
  if (value === 'Console' || value === 'Players') loadActions()
  if (value === 'Trusted users') loadTrusted().catch(() => {})
  await nextTick()
  if (value === 'Live map') fit()
  if (value === 'Incidents' && incident.value && !replayViewer) mountViewer()
})
onMounted(async () => {
  await loadAll()
  if (serverId.value) { poll(); loadAlerts().catch(() => {}); loadIncidents().catch(() => {}); loadActions() }
  pollTimer = window.setInterval(() => {
    if (['Servers', 'Trusted users', 'Roles', 'Overview', 'Profiles', 'Reports', 'Analytics', 'AI summaries', 'Performance'].includes(tab.value)) return
    poll()
    if (tab.value === 'Live map' && Date.now() % 10000 < 1600) loadAlerts().catch(() => {})
    if (tab.value === 'Console' || tab.value === 'Players') loadActions()
  }, 1500)
  raf = requestAnimationFrame(loop)
  setTimeout(fit, 1800)
})
onBeforeUnmount(() => { window.clearInterval(pollTimer); cancelAnimationFrame(raf); closeViewer(); if (testMode.value) uninstallTestModeMock() })
</script>

<template>
  <section class="pd" :class="brand.themeClass">
    <div class="pd-bg" aria-hidden="true" :style="{ backgroundImage: `url(${brand.background})` }"></div>
    <header class="pd-head">
      <div class="pd-hero">
        <h1 class="pd-sr">{{ brand.name }} dashboard</h1>
        <div class="pd-banner" role="img" :aria-label="brand.name" :style="{ backgroundImage: `url(${brand.banner})` }"></div>
        <p class="pd-eyebrow">Server control center</p>
      </div>
      <div v-if="servers.length || brand.id === 'centurion'" class="pd-switch">
        <div class="pd-menu">
          <button class="pd-menu-btn" type="button" aria-haspopup="listbox" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
            <i class="pd-dot" :class="{ on: server?.online }" />
            <span class="pd-menu-name">{{ server?.name || 'Select server' }}</span>
            <PdIcon name="chevron" :size="14" class="pd-menu-chev" :class="{ flip: menuOpen }" />
          </button>
          <ul v-if="menuOpen" class="pd-menu-list" role="listbox" aria-label="Server">
            <li v-for="item in servers" :key="item.id" role="option" :aria-selected="item.id === serverId" :class="{ sel: item.id === serverId }" @click="pickServer(item.id)">
              <i class="pd-dot" :class="{ on: item.online }" /><span>{{ item.name }}</span><small v-if="item.owner === false">shared</small>
            </li>
            <li v-if="!testMode" role="option" class="pd-menu-test" @click="enterTestMode">
              <i class="pd-dot" /><span>Test mode (simulated)</span><small>no license needed</small>
            </li>
          </ul>
        </div>
        <span v-if="server" class="pd-pill" :class="{ on: server.online }">{{ server.online ? 'Online' : 'Offline' }}</span>
      </div>
    </header>

    <p v-if="loading" class="pd-muted">Loading…</p>
    <div v-else-if="!testMode && error && !gladiator" class="pd-card pd-locked">
      <p class="pd-error">{{ error }}</p>
      <button class="pd-test-btn" @click="enterTestMode">Try test mode instead</button>
    </div>
    <div v-else-if="!testMode && gladiator && !gladiator.owned" class="pd-card pd-locked">
      <h2>{{ brand.name }} license required</h2>
      <p>Link the Discord account that owns a {{ brand.name }} license to open this dashboard.</p>
      <button class="pd-test-btn" @click="enterTestMode">Try test mode (no license needed)</button>
    </div>

    <template v-else>
      <div class="pd-shell" :class="{ collapsed: navHidden }">
        <nav class="pd-tabs" role="tablist" aria-orientation="vertical">
          <div class="pd-logo" role="img" :aria-label="brand.name" :style="{ backgroundImage: `url(${brand.banner})` }"></div>
          <button class="pd-fold" :aria-label="navHidden ? 'Show menu' : 'Hide menu'" :title="navHidden ? 'Show menu' : 'Hide menu'" @click="navHidden = !navHidden"><PdIcon name="chevron" :size="16" class="pd-fold-ico" :class="{ flip: navHidden }" /><span v-if="!navHidden">Hide menu</span></button>
          <a v-if="!navHidden" class="pd-back" href="/account/">← Account menu</a>
          <div v-if="server" class="pd-srv"><strong>{{ server.name }}</strong><span><i class="pd-dot" :class="{ on: server.online }" />{{ server.online ? 'Running' : 'Offline' }}</span></div>
          <button v-for="def in tabs.filter(item => item.group === 'main')" :key="def.name" role="tab" :aria-selected="tab === def.name" :class="{ active: tab === def.name }" @click="tab = def.name"><PdIcon :name="def.icon" /><span class="pd-lbl">{{ def.name }}</span></button>
          <button v-if="tabs.some(item => item.group === 'advanced')" class="pd-adv" :aria-expanded="advancedOpen" @click="advancedOpen = !advancedOpen">ADVANCED<PdIcon name="chevron" :size="14" :class="{ flip: !advancedOpen }" /></button>
          <template v-if="advancedOpen">
            <button v-for="def in tabs.filter(item => item.group === 'advanced')" :key="def.name" role="tab" :aria-selected="tab === def.name" :class="{ active: tab === def.name }" @click="tab = def.name"><PdIcon :name="def.icon" /><span class="pd-lbl">{{ def.name }}</span></button>
          </template>
        </nav>
        <div class="pd-main">
          <p v-if="error" class="pd-error">{{ error }}</p>
          <div v-if="testMode" class="pd-test-banner">
            <strong>Test mode</strong> — this is simulated data, not a real server.
            <button class="pd-test-btn" @click="exitTestMode">Exit test mode</button>
          </div>

          <PdPerformance v-if="server && tab === 'Performance'" :base="base" :perms="server.perms || []" :online="server.online" :test-mode="testMode" />
          <PdServerSettings v-if="server && tab === 'Server settings'" :base="base" :perms="server.perms || []" :test-mode="testMode" />
          <PdModules v-if="server && tab === 'Modules'" :base="base" :perms="server.perms || []" />
          <PdBanWave v-if="server && tab === 'Ban wave'" :base="base" :perms="server.perms || []" />
          <PdStaff v-if="server && STAFF_VIEW[tab]" :view="STAFF_VIEW[tab]" :base="base" :perms="server.perms || []" :focus="profileFocus" @open-profile="uuid => { profileFocus = uuid; tab = 'Profiles' }" @select-server="id => { if (id) { serverId = id; tab = 'Live map' } }" />

          <PdLinkGuide v-if="tab === 'Link a server'" @open-servers="tab = 'Servers'" />
          <PdLinkGuide v-else-if="server && server.owner !== false && !server.lastSeenAt && !['Servers', 'Trusted users', 'Roles'].includes(tab)" compact />

          <div v-if="server && !['Servers', 'Trusted users', 'Roles', 'Overview', 'Profiles', 'Reports', 'Analytics', 'AI summaries', 'Link a server', 'Performance'].includes(tab)" class="pd-stats">
            <div><span>Players</span><strong>{{ server.players ?? 0 }}</strong></div>
            <div><span>TPS</span><strong>{{ server.tps ?? '–' }}</strong></div>
            <div><span>Plugin</span><strong>{{ server.pluginVersion || '–' }}</strong></div>
            <div><span>Minecraft</span><strong>{{ server.minecraftVersion || '–' }}</strong></div>
            <div><span>Last sync</span><strong>{{ ago(server.lastSeenAt) }}</strong></div>
          </div>

          <PdLinkGuide v-if="!servers.length && tab !== 'Link a server'" />

          <!-- LIVE MAP -->
          <div v-show="tab === 'Live map' && servers.length" class="pd-split">
            <div class="pd-canvas-wrap">
              <canvas ref="mapCanvas" class="pd-canvas" @mousedown="mapDown" @mousemove="mapMove" @mouseup="mapUp" @mouseleave="dragging = null" @wheel="mapWheel" />
              <div class="pd-canvas-tools">
                <select v-if="worlds.length > 1" v-model="world"><option v-for="name in worlds" :key="name">{{ name }}</option></select>
                <button @click="fit">Fit all</button>
              </div>
              <div v-if="focusPlayer" class="pd-focus">
                <strong>{{ focusPlayer.n }}</strong>
                <span>{{ focusPlayer.item }} · {{ focusPlayer.hp }} HP · {{ focusPlayer.ping }} ms · risk {{ focusPlayer.risk }}</span>
                <span>{{ Math.round(focusPlayer.x) }}, {{ Math.round(focusPlayer.y) }}, {{ Math.round(focusPlayer.z) }}</span>
                <div>
                  <button v-if="can('follow.view')" @click="tab = 'Follow cam'"><PdIcon name="camera" :size="14" /> Third person</button>
                  <button v-if="can('inventory.view')" @click="tab = 'Players'"><PdIcon name="users" :size="14" /> Inventory</button>
                  <button @click="focusId = ''">Close</button>
                </div>
              </div>
              <div v-else-if="hover" class="pd-tip"><strong>{{ hover.n }}</strong> {{ hover.item }} · {{ hover.hp }} HP · risk {{ hover.risk }} — click to zoom</div>
              <div v-else-if="hoverAlert" class="pd-tip">⚠ <strong>{{ hoverAlert.player }}</strong> {{ hoverAlert.check }} · {{ ago(hoverAlert.at) }}<span v-if="hoverAlert.incidentId"> — click for replay</span></div>
              <div class="pd-legend"><i class="tri" /> recent alert (30 min) · click a player to zoom in</div>
            </div>
            <aside class="pd-list">
              <h3>Players ({{ players.length }})</h3>
              <button v-for="player in [...players].sort((a, b) => b.risk - a.risk)" :key="player.u" class="pd-row" :class="{ active: player.u === focusId }" @click="focusId = player.u; watchPlayer(player.u)">
                <i :style="{ background: riskColor(player.risk) }" />
                <span>{{ player.n }}</span><small>risk {{ player.risk }}</small>
              </button>
              <p v-if="!players.length" class="pd-muted">No player data yet.</p>
            </aside>
          </div>

          <!-- FOLLOW CAM -->
          <div v-show="tab === 'Follow cam' && servers.length" class="pd-split">
            <div class="pd-canvas-wrap">
              <canvas ref="camCanvas" class="pd-canvas" @mousedown="camDown" @mousemove="camMove" @mouseup="camDrag = null" @mouseleave="camDrag = null" @wheel="camWheel" />
              <div class="pd-canvas-tools">
                <button :class="{ solid: camMode === 'third' }" @click="setCamMode('third')">Third person</button>
                <button :class="{ solid: camMode === 'orbit' }" @click="setCamMode('orbit')">Orbit</button>
              </div>
              <p v-if="!watched" class="pd-empty">Pick a player to follow them in 3D.</p>
              <div v-else class="pd-tip"><strong>{{ watched.n }}</strong> {{ watched.item }} · {{ watched.hp }} HP · risk {{ watched.risk }} · scroll to zoom{{ camMode === 'orbit' ? ', drag to orbit' : '' }}</div>
            </div>
            <aside class="pd-list">
              <h3>Follow</h3>
              <button v-for="player in players" :key="player.u" class="pd-row" :class="{ active: player.u === watchId }" @click="watchPlayer(player.u)">
                <i :style="{ background: riskColor(player.risk) }" /><span>{{ player.n }}</span>
              </button>
              <p class="pd-muted">Surface terrain fills in as players explore, at full 1-block resolution with real tree canopies.</p>
            </aside>
          </div>

          <!-- PLAYERS / INVENTORY -->
          <div v-if="tab === 'Players'" class="pd-split">
            <div class="pd-card">
              <template v-if="watched">
                <h2>{{ watched.n }}</h2>
                <p class="pd-muted">{{ watched.item }} · {{ watched.hp }} HP · {{ watched.gm }} · {{ watched.ping }} ms · risk {{ watched.risk }}</p>
                <div class="pd-btns">
                  <button v-if="can('players.message')" @click="messageWatched">✉️ Message</button>
                  <button v-if="can('players.kick')" class="danger" @click="kickWatched">👢 Kick</button>
                  <button v-if="can('banwave.manage')" class="danger" @click="queueWatched">Queue ban wave</button>
                </div>
                <template v-if="can('inventory.view')">
                  <h3>Inventory</h3>
                  <p v-if="!inventory" class="pd-muted">Loading inventory… (needs remote inventory enabled in config.yml)</p>
                  <div v-else class="pd-inv">
                    <div class="pd-inv-row armor">
                      <div v-for="slot in [39, 38, 37, 36, 40]" :key="slot" class="pd-slot" :class="{ full: invBySlot.has(slot) }" :style="slotStyle(slot)" :title="slotTitle(slot)" @click="slotClick(slot)">
                        <template v-if="invBySlot.has(slot)">{{ itemLabel(invBySlot.get(slot)![1]) }}<small>{{ invBySlot.get(slot)![2] }}</small></template>
                      </div>
                    </div>
                    <div v-for="row in mainRows" :key="row[0]" class="pd-inv-row" :class="{ hotbar: row[0] === 0 }">
                      <div v-for="slot in row" :key="slot" class="pd-slot" :class="{ full: invBySlot.has(slot) }" :style="slotStyle(slot)" :title="slotTitle(slot)" @click="slotClick(slot)">
                        <template v-if="invBySlot.has(slot)">{{ itemLabel(invBySlot.get(slot)![1]) }}<small>{{ invBySlot.get(slot)![2] }}</small></template>
                      </div>
                    </div>
                  </div>
                  <p v-if="can('inventory.edit')" class="pd-muted">Click an item to take it from the player.</p>
                </template>
                <form v-if="can('inventory.edit')" class="pd-form" @submit.prevent="giveItem">
                  <input v-model="giveMaterial" placeholder="DIAMOND_SWORD" maxlength="40">
                  <input v-model.number="giveAmount" type="number" min="1" max="64" style="width: 70px">
                  <button>🎁 Give item</button>
                </form>
                <p v-if="actionNotice" class="pd-muted">{{ actionNotice }}</p>
              </template>
              <p v-else class="pd-muted">Choose a player from the list.</p>
            </div>
            <aside class="pd-list">
              <h3>Players</h3>
              <button v-for="player in players" :key="player.u" class="pd-row" :class="{ active: player.u === watchId }" @click="watchPlayer(player.u)">
                <i :style="{ background: riskColor(player.risk) }" /><span>{{ player.n }}</span>
              </button>
            </aside>
          </div>

          <!-- INCIDENTS -->
          <div v-if="tab === 'Incidents'" class="pd-incidents">
            <aside class="pd-list">
              <h3>Incident replays</h3>
              <button v-for="item in incidents" :key="item.id" class="pd-row" :class="{ active: incident?.id === item.id }" @click="openIncident(item.id)">
                <i :style="{ background: riskColor(item.points * 5) }" />
                <span>{{ item.player }} · {{ item.check }}</span><small>{{ ago(item.at) }}</small>
              </button>
              <p v-if="!incidents.length" class="pd-muted">No incidents recorded yet.</p>
            </aside>
            <div class="pd-card pd-replay">
              <template v-if="incident">
                <h2>{{ incident.player }} — {{ incident.check }}</h2>
                <p class="pd-muted">{{ incident.detail }}</p>
                <div ref="replayHost" class="pd-replay3d" />
                <div class="pd-ai">
                  <button v-if="can('ai.use')" :disabled="aiBusy" @click="explain">{{ aiText ? 'Gladiator AI verdict' : aiBusy ? 'Analyzing…' : 'Ask Gladiator AI' }}</button>
                  <button v-if="can('players.kick')" class="pd-ghost" @click="markFalseFlag">Mark as false flag</button>
                  <p v-if="aiText">{{ aiText }}</p>
                  <small v-else-if="can('ai.use')" class="pd-muted">Reads the replay's speed, reach, turns and commands. Cached, counts toward a small daily quota.</small>
                  <small v-if="actionNotice" class="pd-muted">{{ actionNotice }}</small>
                </div>
              </template>
              <p v-else class="pd-muted">Select an incident to watch a 3D replay of the 30 seconds around the flag.</p>
            </div>
          </div>

          <!-- SECURITY -->
          <div v-if="tab === 'Security'" class="pd-sec">
            <div class="pd-card">
              <h3>Plugin virus scan</h3>
              <template v-if="security?.pluginScan">
                <p class="pd-muted">Scanned {{ security.pluginScan.scanned }} plugins {{ ago(security.pluginScan.at) }}.
                  {{ security.pluginScan.findings.length ? '' : 'No hidden loaders or backdoors found.' }}</p>
                <div v-for="item in security.pluginScan.findings" :key="item.jar" class="pd-sec-row" :class="{ bad: item.infected }">
                  <strong>{{ item.jar }}</strong> <span>{{ item.threat }}</span>
                  <small>{{ item.action }}</small>
                  <small v-for="part in item.parts" :key="part" class="pd-mono">{{ part }}</small>
                  <small v-if="item.backup" class="pd-muted">Infected copy kept at {{ item.backup }}</small>
                </div>
              </template>
              <p v-else class="pd-muted">No scan yet. Gladiator 1.7 scans every plugin on startup; run /gladiator cleanviruses in game any time.</p>
            </div>
            <div class="pd-card">
              <h3>Camera Guard</h3>
              <template v-if="security?.cameraGuard">
                <p class="pd-muted">{{ security.cameraGuard.enabled ? 'On' : 'Off' }} · sent {{ security.cameraGuard.sent }} · loaded {{ security.cameraGuard.loaded }}
                  · declined {{ security.cameraGuard.declined }} · <strong :style="{ color: security.cameraGuard.spoofed ? '#f87171' : '' }">spoofers caught {{ security.cameraGuard.spoofed }}</strong></p>
              </template>
              <p v-else class="pd-muted">Turn on camera-guard in config.yml: freecam users get a fully black screen and pack spoofers get caught.</p>
            </div>
            <div class="pd-card">
              <h3>False flags (30 days)</h3>
              <p class="pd-muted">Every false flag your staff mark is sent to the Gladiator global logs so the checks get tuned.</p>
              <div v-for="row in security?.falseFlags || []" :key="row.check" class="pd-sec-row"><strong>{{ row.check }}</strong> <span>{{ row.count }}</span></div>
              <p v-if="!(security?.falseFlags || []).length" class="pd-muted">None marked yet.</p>
            </div>
          </div>

          <!-- ALERTS -->
          <div v-if="tab === 'Alerts'" class="pd-card">
            <div v-for="alert in alerts" :key="alert.id" class="pd-alert">
              <span class="pd-time">{{ ago(alert.at) }}</span>
              <strong>{{ alert.player }}</strong>
              <span class="pd-check">{{ alert.check }}</span>
              <span class="pd-muted">{{ alert.detail }}</span>
              <button v-if="alert.incidentId && can('incidents.view')" class="pd-link" @click="openIncident(alert.incidentId)">Replay</button>
            </div>
            <p v-if="!alerts.length" class="pd-muted">No alerts yet.</p>
          </div>

          <!-- CONSOLE -->
          <div v-if="tab === 'Console'" class="pd-card">
            <h2>Remote actions</h2>
            <p class="pd-muted">Every action is logged with who ran it. The server must allow it under <code>dashboard.remote-actions</code> in {{ brand.configFile }}.</p>
            <form v-if="can('command.run')" class="pd-form pd-console" @submit.prevent="runConsole">
              <span class="pd-prompt">/</span>
              <input v-model="consoleLine" placeholder="say Hello everyone" maxlength="200" autocomplete="off">
              <button>Run</button>
            </form>
            <p v-if="actionNotice" class="pd-muted">{{ actionNotice }}</p>
            <h3>Recent actions</h3>
            <div v-for="action in actions" :key="action.id" class="pd-alert">
              <span class="pd-time">{{ ago(action.at) }}</span>
              <strong>{{ action.actor }}</strong>
              <span class="pd-check">{{ action.kind }}</span>
              <span class="pd-muted">{{ action.payload.command ? '/' + action.payload.command : action.payload.material || action.payload.reason || action.payload.text || ('slot ' + action.payload.slot) }}</span>
              <span class="pd-pill" :class="{ on: action.status === 'done' }">{{ action.status }}</span>
              <small class="pd-muted">{{ action.result }}</small>
            </div>
            <p v-if="!actions.length" class="pd-muted">Nothing run yet.</p>
          </div>

          <!-- TRUSTED USERS -->
          <div v-if="tab === 'Trusted users'" class="pd-card">
            <h2>Trusted users</h2>
            <p class="pd-muted">Give people with a Lumen account access to your dashboards. They only get the permissions you tick, and lose access if your license lapses.</p>
            <form class="pd-form" @submit.prevent="addTrusted">
              <input v-model="trustName" placeholder="Discord username" maxlength="40" required>
              <button>Add trusted user</button>
            </form>
            <p v-if="trustNotice" class="pd-error">{{ trustNotice }}</p>
            <div v-for="user in trusted" :key="user.id" class="pd-trusted">
              <div class="pd-trusted-head">
                <strong>{{ user.name }}</strong>
                <select :value="user.role || ''" aria-label="Role" @change="setRole(user, ($event.target as HTMLSelectElement).value)">
                  <option value="">Custom permissions</option>
                  <optgroup label="Presets"><option v-for="role in roles.presets" :key="role.id" :value="role.id">{{ role.name }}</option></optgroup>
                  <optgroup v-if="roles.custom.length" label="Your roles"><option v-for="role in roles.custom" :key="role.id" :value="role.id">{{ role.name }}</option></optgroup>
                </select>
                <select aria-label="Access expires" @change="setExpiry(user, ($event.target as HTMLSelectElement).value)">
                  <option value="">{{ user.expiresAt ? 'Expires ' + new Date(user.expiresAt).toLocaleDateString() : 'Never expires' }}</option>
                  <option value="never">Never expires</option><option value="1">1 day</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option>
                </select>
                <button class="pd-link danger" @click="removeTrusted(user)">Remove</button>
              </div>
              <small class="pd-muted">Auto-removed after 30 days without opening the dashboard or if your license lapses. Last seen {{ ago(user.lastSeen) }}.</small>
              <label v-for="perm in allPerms" :key="perm" class="pd-perm">
                <input type="checkbox" :checked="user.perms.includes(perm)" @change="togglePerm(user, perm)">
                {{ PERM_LABELS[perm] || perm }}
                <em v-if="['command.run', 'inventory.edit', 'players.kick'].includes(perm)">sensitive</em>
              </label>
            </div>
            <p v-if="!trusted.length" class="pd-muted">Nobody added yet.</p>
          </div>

          <!-- SERVERS -->
          <div v-if="tab === 'Servers'" class="pd-card">
            <h2>Connected servers</h2>
            <p class="pd-muted">Fastest way to add a server: run <code>{{ brand.linkCommand }}</code> on it and click the link. <a href="#" @click.prevent="tab = 'Link a server'">How it works</a></p>
            <div v-for="item in servers.filter(entry => entry.owner)" :key="item.id" class="pd-alert">
              <strong>{{ item.name }}</strong>
              <span class="pd-pill" :class="{ on: item.online }">{{ item.online ? 'Online' : 'Offline' }}</span>
              <span class="pd-muted">token …{{ item.tokenHint }}</span>
              <button class="pd-link" @click="rotate(item.id)">Rotate token</button>
              <button class="pd-link danger" @click="remove(item.id)">Disconnect</button>
            </div>
            <div class="pd-form">
              <button :disabled="busy" @click="createServer()">Add a server with a token instead</button>
            </div>
            <div v-if="newToken" class="pd-token">
              <p>Copy this token now — it is shown once. Add it to {{ brand.configFile.replace("'s config.yml", "'s") }} <code>config.yml</code>:</p>
              <pre>dashboard:
  enabled: true
  token: "{{ newToken }}"</pre>
            </div>
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped>
.pd { max-width: none; width: 100%; margin: 0; padding: 24px 24px 64px 12px; box-sizing: border-box; }
.pd-head { position: relative; z-index: 30; display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.pd-head h1 { margin: 0; font-size: 28px; border: 0; }
.pd-eyebrow { margin: 0 0 2px; color: var(--vp-c-brand-1); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; }
.pd-switch { display: flex; align-items: center; gap: 10px; }
.pd select, .pd input:not([type]), .pd input[type='number'] { padding: 7px 10px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); font: inherit; font-size: 13px; }
.pd-shell { display: grid; grid-template-columns: 210px minmax(0, 1fr); gap: 16px; align-items: start; }
.pd-main { min-width: 0; }
.pd-tabs { display: flex; flex-direction: column; gap: 4px; position: sticky; top: calc(var(--vp-nav-height, 64px) + 12px); padding: 8px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.pd-ico { margin-right: 10px; font-size: 16px; }
.pd-tabs button { display: flex; align-items: center; padding: 10px 12px; text-align: left; border: 0; border-radius: 8px; background: transparent; color: var(--vp-c-text-2); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.pd-tabs button.active { background: var(--vp-c-bg); color: var(--vp-c-text-1); box-shadow: 0 1px 6px rgb(0 0 0 / 25%); }
.pd-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-bottom: 14px; }
.pd-stats div, .pd-card { padding: 12px 14px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.pd-card h2 { margin: 0 0 6px; border: 0; padding: 0; font-size: 18px; }
.pd-card h3 { margin: 16px 0 8px; font-size: 14px; }
.pd-stats span { display: block; color: var(--vp-c-text-3); font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
.pd-stats strong { font-size: 18px; }
.pd-split { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 14px; }
.pd-canvas-wrap { position: relative; overflow: hidden; border: 1px solid var(--vp-c-divider); border-radius: 12px; }
.pd-canvas { display: block; width: 100%; height: 540px; cursor: grab; }
.pd-canvas.short { height: 320px; border-radius: 8px; cursor: default; }
.pd-canvas-tools { position: absolute; top: 10px; right: 10px; display: flex; gap: 6px; }
.pd-canvas-tools button, .pd-controls button, .pd-ai button, .pd-form button, .pd-btns button, .pd-focus button { padding: 6px 12px; border: 1px solid var(--vp-c-brand-1); border-radius: 8px; background: rgb(8 12 24 / 55%); color: var(--vp-c-brand-1); font: inherit; font-size: 12px; cursor: pointer; }
.pd-canvas-tools button.solid { background: var(--vp-c-brand-1); color: #fff; }
.pd-btns { display: flex; gap: 8px; margin: 10px 0; }
.pd-btns .danger { border-color: #f87171; color: #f87171; }
.pd-ai button:disabled, .pd-form button:disabled { opacity: .5; cursor: wait; }
.pd-tip { position: absolute; left: 10px; bottom: 34px; padding: 6px 10px; border-radius: 8px; background: rgb(8 12 24 / 88%); color: #e2e8f0; font-size: 12px; }
.pd-legend { position: absolute; left: 10px; bottom: 8px; color: rgb(226 232 240 / 70%); font-size: 11px; text-shadow: 0 1px 3px #000; }
.pd-legend .tri { display: inline-block; width: 0; height: 0; margin-right: 4px; border-left: 5px solid transparent; border-right: 5px solid transparent; border-bottom: 9px solid #f59e0b; }
.pd-focus { position: absolute; left: 10px; top: 10px; display: grid; gap: 4px; padding: 10px 12px; border-radius: 10px; background: rgb(8 12 24 / 90%); color: #e2e8f0; font-size: 12px; }
.pd-focus div { display: flex; gap: 6px; margin-top: 4px; flex-wrap: wrap; }
.pd-empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #0f172a; font-size: 13px; }
.pd-list { display: flex; flex-direction: column; gap: 4px; max-height: 580px; overflow-y: auto; }
.pd-list h3 { margin: 0 0 6px; font-size: 13px; color: var(--vp-c-text-2); }
.pd-row { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border: 1px solid transparent; border-radius: 8px; background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.pd-row:hover, .pd-row.active { border-color: var(--vp-c-brand-1); }
.pd-row i { width: 8px; height: 8px; border-radius: 50%; flex: none; }
.pd-row span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pd-row small, .pd-muted { color: var(--vp-c-text-3); font-size: 12px; }
.pd-pill { padding: 2px 8px; border-radius: 999px; background: rgb(148 163 184 / 18%); color: var(--vp-c-text-3); font-size: 11px; }
.pd-pill.on { background: rgb(52 211 153 / 18%); color: #34d399; }
.pd-controls { display: flex; align-items: center; gap: 10px; margin: 10px 0 4px; }
.pd-controls input { flex: 1; }
.pd-mono { margin: 0; font-family: ui-monospace, monospace; font-size: 12px; color: var(--vp-c-text-2); }
.pd-ai { margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--vp-c-divider); }
.pd-ai p { margin: 10px 0 0; font-size: 13px; line-height: 1.6; }
.pd-ai { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.pd-ai p, .pd-ai small { flex-basis: 100%; }
.pd-ghost { background: transparent !important; border: 1px solid var(--vp-c-divider) !important; }
.pd-replay3d { margin-top: 10px; }
.pd-incidents { display: grid; gap: 14px; }
.pd-incidents .pd-list { max-height: 210px; overflow-y: auto; }
.pd-incidents .pd-list h3 { margin-top: 0; }
.pd-sec { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); align-items: start; }
.pd-sec > .pd-card:first-child { grid-column: 1 / -1; }
.pd-sec-row strong { font-size: 15px; }
.pd-sec-row small { overflow-wrap: anywhere; }
.pd-sec h3 { margin: 0 0 8px; }
.pd-sec-row { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; padding: 8px 10px; margin-top: 6px; border-radius: 10px; background: var(--vp-c-bg-soft); }
.pd-sec-row small { flex-basis: 100%; }
.pd-sec-row.bad { border-left: 3px solid #f87171; }
.pd-alert { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--vp-c-divider); font-size: 13px; }
.pd-time { width: 62px; color: var(--vp-c-text-3); font-size: 12px; }
.pd-check { padding: 1px 8px; border-radius: 6px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-size: 11px; }
.pd-link { padding: 0; border: 0; background: none; color: var(--vp-c-brand-1); font: inherit; font-size: 12px; cursor: pointer; }
.pd-link.danger { color: #f87171; }
.pd-form { display: flex; gap: 8px; margin-top: 14px; flex-wrap: wrap; }
.pd-form input { flex: 1; min-width: 140px; }
.pd-console { align-items: center; }
.pd-prompt { font-family: ui-monospace, monospace; color: var(--vp-c-brand-1); }
.pd-token pre { margin: 8px 0 0; padding: 12px; border-radius: 8px; background: var(--vp-c-bg); font-size: 12px; overflow-x: auto; }
.pd-error { color: var(--vp-c-danger-1); font-size: 13px; }
.pd-locked { text-align: center; padding: 40px 20px; }
.pd-trusted { margin-top: 14px; padding: 12px; border: 1px solid var(--vp-c-divider); border-radius: 10px; }
.pd-trusted-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; } .pd-trusted-head strong { margin-right: auto; }
.pd-perm { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 13px; }
.pd-perm em { padding: 0 6px; border-radius: 6px; background: rgb(248 113 113 / 18%); color: #f87171; font-size: 10px; font-style: normal; text-transform: uppercase; }
.pd-inv { display: grid; gap: 4px; max-width: 420px; margin: 8px 0; }
.pd-inv-row { display: grid; grid-template-columns: repeat(9, 1fr); gap: 4px; }
.pd-inv-row.armor { grid-template-columns: repeat(5, 1fr); max-width: 230px; margin-bottom: 6px; }
.pd-inv-row.hotbar { margin-top: 6px; }
.pd-slot { position: relative; display: grid; place-items: center; aspect-ratio: 1; border: 1px solid var(--vp-c-divider); border-radius: 6px; background: var(--vp-c-bg); color: #fff; font-size: 10px; font-weight: 700; }
.pd-slot.full { cursor: pointer; border-color: rgb(255 255 255 / 25%); }
.pd-slot small { position: absolute; right: 3px; bottom: 1px; font-size: 9px; }
@media (max-width: 860px) { .pd-shell { grid-template-columns: 1fr; } .pd-tabs { flex-direction: row; position: static; overflow-x: auto; } .pd-split { grid-template-columns: 1fr; } .pd-canvas { height: 400px; } .pd-list { max-height: 240px; } }
.pd-srv { display: grid; gap: 4px; padding: 6px 12px 12px; margin-bottom: 4px; border-bottom: 1px solid var(--vp-c-divider); }
.pd-srv span { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--vp-c-text-2); }
.pd-dot { width: 8px; height: 8px; border-radius: 50%; background: #64748b; }
.pd-dot.on { background: #34d399; box-shadow: 0 0 8px #34d399; }
.pd-tabs button { gap: 10px; }
.pd-tabs button.pd-adv { justify-content: space-between; margin-top: 8px; padding: 8px 12px; font-size: 11px; letter-spacing: .08em; color: var(--vp-c-text-3); }
.pd-adv .flip { transform: rotate(-90deg); }
.pd-shell.collapsed { grid-template-columns: 56px minmax(0, 1fr); }
.pd-fold { gap: 8px; font-size: 12px !important; color: var(--vp-c-text-3) !important; }
.pd-fold-ico { transform: rotate(90deg); } .pd-fold-ico.flip { transform: rotate(-90deg); }
.pd-back { display: block; padding: 4px 12px 10px; font-size: 12px; color: var(--vp-c-text-3); text-decoration: none; }
.pd-back:hover { color: var(--vp-c-brand-1); }
.collapsed .pd-tabs { padding: 8px 4px; align-items: center; }
.collapsed .pd-tabs button { justify-content: center; padding: 10px; }
.collapsed .pd-lbl, .collapsed .pd-srv, .collapsed .pd-adv { display: none; }
@media (max-width: 860px) { .pd-shell.collapsed { grid-template-columns: 1fr; } .collapsed .pd-lbl { display: inline; } }

/* ---- Gladiator theme: own palette, background, logo and menus ---- */
.pd {
  --pd-accent: #d946ef; --pd-accent-2: #8b5cf6; --pd-glow: rgb(217 70 239 / 40%);
  --vp-c-brand-1: #e879f9; --vp-c-brand-2: #d946ef; --vp-c-brand-3: #a21caf; --vp-c-brand-soft: rgb(217 70 239 / 16%);
  --vp-c-bg: rgb(10 4 20 / 90%); --vp-c-bg-soft: rgb(26 10 44 / 68%); --vp-c-bg-elv: #160a24;
  --vp-c-divider: rgb(217 70 239 / 22%); --vp-c-text-1: #f7edff; --vp-c-text-2: #d0b6f0; --vp-c-text-3: #9a80bd;
  position: relative; isolation: isolate; color: var(--vp-c-text-1); color-scheme: dark;
}
.pd-bg { position: fixed; inset: 0; z-index: -1; pointer-events: none; background-color: #07030d; background-repeat: no-repeat; background-position: center top; background-size: cover; }
.pd-bg::after { content: ''; position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 0%, rgb(7 3 13 / 10%), rgb(7 3 13 / 78%) 70%), linear-gradient(180deg, rgb(7 3 13 / 30%), rgb(7 3 13 / 92%)); }
.pd-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.pd-head { align-items: center; padding: 12px 18px; border: 1px solid var(--vp-c-divider); border-radius: 18px; background: linear-gradient(100deg, rgb(16 5 28 / 82%), rgb(44 12 66 / 52%)); box-shadow: 0 0 42px rgb(217 70 239 / 12%), inset 0 1px 0 rgb(255 255 255 / 6%); backdrop-filter: blur(10px); }
.pd-hero { display: grid; gap: 2px; }
.pd-banner { width: min(440px, 62vw); aspect-ratio: 1200 / 300; background-repeat: no-repeat; background-size: 100% auto; background-position: 50% 44.5%; -webkit-mask-image: radial-gradient(ellipse at center, #000 62%, transparent 100%); mask-image: radial-gradient(ellipse at center, #000 62%, transparent 100%); }
.pd-eyebrow { margin: -4px 0 0 6px; color: var(--vp-c-brand-1); text-shadow: 0 0 12px var(--pd-glow); }
.pd-menu { position: relative; }
.pd-menu-btn { display: flex; align-items: center; gap: 10px; min-width: 190px; padding: 9px 14px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: rgb(20 8 34 / 80%); color: var(--vp-c-text-1); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: border-color .15s, box-shadow .15s; }
.pd-menu-btn:hover, .pd-menu-btn[aria-expanded='true'] { border-color: var(--pd-accent); box-shadow: 0 0 18px var(--pd-glow); }
.pd-menu-name { flex: 1; text-align: left; }
.pd-menu-chev { transition: transform .15s; } .pd-menu-chev.flip { transform: rotate(180deg); }
.pd-menu-list { position: absolute; right: 0; top: calc(100% + 6px); z-index: 40; min-width: 100%; margin: 0; padding: 6px; list-style: none; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: rgb(14 5 25 / 98%); box-shadow: 0 18px 40px rgb(0 0 0 / 65%), 0 0 24px rgb(217 70 239 / 15%); backdrop-filter: blur(12px); }
.pd-menu-list li { display: flex; align-items: center; gap: 10px; padding: 9px 12px; border-radius: 8px; font-size: 13px; cursor: pointer; white-space: nowrap; }
.pd-menu-list li span { flex: 1; }
.pd-menu-list li small { color: var(--vp-c-text-3); }
.pd-menu-list li:hover { background: var(--vp-c-brand-soft); }
.pd-menu-list li.sel { background: linear-gradient(90deg, rgb(217 70 239 / 26%), rgb(139 92 246 / 12%)); }
.pd-menu-test { margin-top: 4px; border-top: 1px dashed var(--vp-c-divider); padding-top: 12px !important; color: var(--vp-c-brand-1); }
.pd-menu-test .pd-dot { background: var(--vp-c-brand-1); box-shadow: 0 0 6px var(--vp-c-brand-1); }
.pd-tabs { border-radius: 16px; background: linear-gradient(180deg, rgb(22 8 38 / 86%), rgb(12 4 22 / 86%)); box-shadow: 0 0 36px rgb(217 70 239 / 10%); backdrop-filter: blur(10px); }
.pd-logo { width: 100%; aspect-ratio: 1200 / 300; margin: 2px 0 6px; background-repeat: no-repeat; background-size: 100% auto; background-position: 50% 44.5%; -webkit-mask-image: radial-gradient(ellipse at center, #000 58%, transparent 100%); mask-image: radial-gradient(ellipse at center, #000 58%, transparent 100%); }
.collapsed .pd-logo { display: none; }
.pd-tabs button { position: relative; border-radius: 10px; transition: background .15s, color .15s; }
.pd-tabs button:hover { background: rgb(217 70 239 / 10%); color: var(--vp-c-text-1); }
.pd-tabs button.active { background: linear-gradient(90deg, rgb(217 70 239 / 28%), rgb(139 92 246 / 10%)); color: #fff; box-shadow: inset 0 0 0 1px rgb(217 70 239 / 35%), 0 0 18px rgb(217 70 239 / 16%); }
.pd-tabs button.active::before { content: ''; position: absolute; left: -9px; top: 22%; bottom: 22%; width: 3px; border-radius: 3px; background: linear-gradient(180deg, #f0abfc, #a855f7); box-shadow: 0 0 10px var(--pd-accent); }
.pd-tabs button.pd-adv { color: var(--vp-c-brand-1); }
.pd-stats div, .pd-card { border-radius: 14px; background: var(--vp-c-bg-soft); backdrop-filter: blur(8px); box-shadow: 0 0 28px rgb(217 70 239 / 6%); }
.pd-stats div { position: relative; overflow: hidden; }
.pd-stats div::before { content: ''; position: absolute; left: 0; right: 0; top: 0; height: 2px; background: linear-gradient(90deg, #d946ef, #8b5cf6, transparent); }
.pd-stats strong { color: #fff; text-shadow: 0 0 14px var(--pd-glow); }
.pd-card h2 { color: #fff; }
.pd select, .pd input:not([type]), .pd input[type='number'], .pd input[type='text'] { border-color: var(--vp-c-divider); background: rgb(14 5 25 / 70%); }
.pd select:focus, .pd input:focus { outline: none; border-color: var(--pd-accent); box-shadow: 0 0 0 3px rgb(217 70 239 / 22%); }
.pd-canvas-tools button.solid, .pd-btns button:not(.danger):hover { background: linear-gradient(90deg, #c026d3, #7c3aed); color: #fff; border-color: transparent; }
.pd-row:hover, .pd-row.active { border-color: var(--pd-accent); box-shadow: 0 0 14px rgb(217 70 239 / 18%); }
.pd-dot.on { background: #4ade80; box-shadow: 0 0 8px #4ade80; }
.pd-link { color: var(--vp-c-brand-1); }
.pd-canvas-wrap { border-color: var(--vp-c-divider); box-shadow: 0 0 34px rgb(217 70 239 / 10%); }
@media (max-width: 860px) { .pd-head { flex-direction: column; align-items: flex-start; } .pd-tabs button.active::before { display: none; } .pd-logo { display: none; } }
/* ---- Gladiator theme: the LumenHost look. Flat ink panels, one purple, thin lines, no glow ---- */
.pd.pd-gladiator {
  --lh-ink: #0a0810; --lh-panel: #13101b; --lh-raised: #1a1625; --lh-line: #2a2538; --lh-brand: #7200ff; --lh-brand-hover: #8426ff; --lh-violet: #a97bff;
  --pd-accent: #7200ff; --pd-accent-2: #a97bff; --pd-glow: transparent;
  --vp-c-brand-1: #a97bff; --vp-c-brand-2: #7200ff; --vp-c-brand-3: #5b00cc; --vp-c-brand-soft: rgb(114 0 255 / 14%);
  --vp-c-bg: var(--lh-ink); --vp-c-bg-soft: var(--lh-panel); --vp-c-bg-elv: var(--lh-raised);
  --vp-c-divider: var(--lh-line); --vp-c-text-1: #eeecf4; --vp-c-text-2: #c9c4d6; --vp-c-text-3: #a29db0;
  font-feature-settings: 'cv11', 'ss01';
}
.pd-gladiator .pd-bg { background-image: none !important; background-color: var(--lh-ink); }
.pd-gladiator .pd-bg::after { background: radial-gradient(60rem 30rem at 50% -10rem, rgb(114 0 255 / 12%), transparent 70%); }
.pd-gladiator .pd-head { padding: 16px 20px; border: 1px solid var(--lh-line); border-radius: 16px; background: var(--lh-panel); box-shadow: none; backdrop-filter: none; }
.pd-gladiator .pd-banner { width: min(360px, 60vw); -webkit-mask-image: radial-gradient(ellipse at center, #000 66%, transparent 100%); mask-image: radial-gradient(ellipse at center, #000 66%, transparent 100%); }
.pd-gladiator .pd-eyebrow { margin: 0 0 0 6px; color: var(--vp-c-text-3); text-shadow: none; letter-spacing: .12em; }
.pd-gladiator .pd-menu-btn { border-color: var(--lh-line); border-radius: 999px; background: var(--lh-raised); padding: 9px 16px; }
.pd-gladiator .pd-menu-btn:hover, .pd-gladiator .pd-menu-btn[aria-expanded='true'] { border-color: var(--lh-violet); box-shadow: none; }
.pd-gladiator .pd-menu-list { border-color: var(--lh-line); border-radius: 16px; background: var(--lh-panel); box-shadow: 0 20px 40px rgb(0 0 0 / 50%); backdrop-filter: none; }
.pd-gladiator .pd-menu-list li:hover { background: var(--lh-raised); }
.pd-gladiator .pd-menu-list li.sel { background: rgb(114 0 255 / 16%); }
.pd-gladiator .pd-menu-test { color: var(--lh-violet); }
.pd-gladiator .pd-menu-test .pd-dot { background: var(--lh-violet); box-shadow: none; }
.pd-gladiator .pd-tabs { border-color: var(--lh-line); border-radius: 16px; background: var(--lh-panel); box-shadow: none; backdrop-filter: none; }
.pd-gladiator .pd-tabs button { border-radius: 10px; color: var(--vp-c-text-3); }
.pd-gladiator .pd-tabs button:hover { background: var(--lh-raised); color: var(--vp-c-text-1); }
.pd-gladiator .pd-tabs button.active { background: var(--lh-raised); color: #fff; box-shadow: inset 0 0 0 1px var(--lh-line); }
.pd-gladiator .pd-tabs button.active::before { left: -8px; width: 2px; background: var(--lh-brand); box-shadow: none; }
.pd-gladiator .pd-tabs button.active .pd-ico { color: var(--lh-violet); }
.pd-gladiator .pd-tabs button.pd-adv { color: var(--vp-c-text-3); }
.pd-gladiator .pd-stats { gap: 12px; }
.pd-gladiator .pd-stats div, .pd-gladiator .pd-card { border: 1px solid var(--lh-line); border-radius: 16px; background: var(--lh-panel); box-shadow: none; backdrop-filter: none; }
.pd-gladiator .pd-stats div { padding: 14px 16px; }
.pd-gladiator .pd-stats div::before { display: none; }
.pd-gladiator .pd-stats span { color: var(--vp-c-text-3); letter-spacing: .06em; }
.pd-gladiator .pd-stats strong { color: var(--vp-c-text-1); text-shadow: none; font-size: 20px; font-weight: 600; }
.pd-gladiator .pd-card { padding: 20px 22px; }
.pd-gladiator .pd-card h2 { color: var(--vp-c-text-1); font-weight: 600; letter-spacing: -.01em; }
.pd-gladiator select, .pd-gladiator input:not([type]), .pd-gladiator input[type='number'], .pd-gladiator input[type='text'] { border-color: var(--lh-line); border-radius: 10px; background: var(--lh-ink); }
.pd-gladiator select:focus, .pd-gladiator input:focus { border-color: var(--lh-violet); box-shadow: 0 0 0 3px rgb(114 0 255 / 20%); }
.pd-gladiator .pd-canvas-tools button, .pd-gladiator .pd-controls button, .pd-gladiator .pd-ai button, .pd-gladiator .pd-form button, .pd-gladiator .pd-btns button, .pd-gladiator .pd-focus button {
  padding: 7px 14px; border: 1px solid var(--lh-line); border-radius: 999px; background: var(--lh-raised); color: var(--vp-c-text-1); font-weight: 500; transition: background .15s, border-color .15s; }
.pd-gladiator .pd-canvas-tools button:hover, .pd-gladiator .pd-controls button:hover, .pd-gladiator .pd-ai button:hover, .pd-gladiator .pd-form button:hover, .pd-gladiator .pd-btns button:not(.danger):hover, .pd-gladiator .pd-focus button:hover { border-color: var(--lh-violet); background: var(--lh-raised); color: #fff; }
.pd-gladiator .pd-canvas-tools button.solid, .pd-gladiator .pd-form button[type='submit'], .pd-gladiator .pd-ai button:first-child { border-color: var(--lh-brand); background: var(--lh-brand); color: #fff; }
.pd-gladiator .pd-canvas-tools button.solid:hover, .pd-gladiator .pd-form button[type='submit']:hover, .pd-gladiator .pd-ai button:first-child:hover { background: var(--lh-brand-hover); border-color: var(--lh-brand-hover); }
.pd-gladiator .pd-btns .danger { border-color: rgb(248 113 113 / 40%); color: #fca5a5; }
.pd-gladiator .pd-row { border-color: transparent; border-radius: 12px; background: var(--lh-panel); padding: 10px 12px; font-size: 13px; }
.pd-gladiator .pd-row:hover { border-color: var(--lh-line); background: var(--lh-raised); box-shadow: none; }
.pd-gladiator .pd-row.active { border-color: var(--lh-brand); background: var(--lh-raised); box-shadow: none; }
.pd-gladiator .pd-list h3, .pd-gladiator .pd-incidents > h3 { color: var(--vp-c-text-2); font-weight: 600; }
.pd-gladiator .pd-dot.on { background: #4ade80; box-shadow: none; }
.pd-gladiator .pd-pill { border: 1px solid var(--lh-line); background: transparent; }
.pd-gladiator .pd-pill.on { border-color: rgb(74 222 128 / 30%); background: rgb(74 222 128 / 10%); color: #86efac; }
.pd-gladiator .pd-check { border-radius: 999px; background: rgb(114 0 255 / 16%); color: #c4a5ff; }
.pd-gladiator .pd-canvas-wrap { border-color: var(--lh-line); border-radius: 16px; box-shadow: none; }
.pd-gladiator .pd-sec-row { border: 1px solid var(--lh-line); background: var(--lh-ink); }
.pd-gladiator .pd-alert { border-color: var(--lh-line); }
.pd-gladiator .pd-trusted { border-color: var(--lh-line); border-radius: 16px; }
.pd-gladiator .pd-slot { border-color: var(--lh-line); background: var(--lh-ink); }
.pd-gladiator .pd-test-btn { border-color: var(--lh-line); border-radius: 999px; color: var(--vp-c-text-1); font-weight: 500; }
.pd-gladiator .pd-test-btn:hover { border-color: var(--lh-violet); background: var(--lh-raised); }
.pd-gladiator .pd-test-banner { border: 1px solid rgb(114 0 255 / 35%); border-radius: 16px; background: rgb(114 0 255 / 8%); }
/* ---- Centurion theme: crimson #9B111E, blood red #C8102E, imperial gold #D4A017 ---- */
.pd.pd-centurion {
  --pd-accent: #d4a017; --pd-accent-2: #c8102e; --pd-glow: rgb(212 160 23 / 38%);
  --vp-c-brand-1: #e8b93a; --vp-c-brand-2: #d4a017; --vp-c-brand-3: #9b111e; --vp-c-brand-soft: rgb(212 160 23 / 15%);
  --vp-c-bg: rgb(14 3 5 / 92%); --vp-c-bg-soft: rgb(36 8 12 / 70%); --vp-c-bg-elv: #1c0608;
  --vp-c-divider: rgb(212 160 23 / 22%); --vp-c-text-1: #fbf3e4; --vp-c-text-2: #e3c9a4; --vp-c-text-3: #a88a74;
}
.pd-centurion .pd-bg { background-color: #0b0204; }
.pd-centurion .pd-bg::after { background: radial-gradient(ellipse at 50% -10%, rgb(200 16 46 / 20%), rgb(11 2 4 / 80%) 65%), linear-gradient(180deg, rgb(11 2 4 / 25%), rgb(11 2 4 / 94%)); }
.pd-centurion .pd-head { background: linear-gradient(100deg, rgb(30 4 8 / 86%), rgb(110 12 24 / 45%)); box-shadow: 0 0 42px rgb(200 16 46 / 16%), inset 0 1px 0 rgb(212 160 23 / 18%); }
.pd-centurion .pd-banner, .pd-centurion .pd-logo { aspect-ratio: 1200 / 300; background-position: center; background-size: contain; -webkit-mask-image: none; mask-image: none; }
.pd-centurion .pd-menu-btn { background: rgb(34 6 10 / 85%); }
.pd-centurion .pd-menu-list { background: rgb(22 4 7 / 97%); box-shadow: 0 18px 40px rgb(0 0 0 / 55%), 0 0 24px rgb(200 16 46 / 18%); }
.pd-centurion .pd-menu-list li.sel { background: linear-gradient(90deg, rgb(200 16 46 / 30%), rgb(212 160 23 / 10%)); }
.pd-centurion .pd-menu-test { color: #f3cf6b; }
.pd-centurion .pd-menu-test .pd-dot { background: #d4a017; box-shadow: 0 0 6px #d4a017; }
.pd-centurion .pd-tabs { background: linear-gradient(180deg, rgb(34 6 10 / 88%), rgb(16 3 5 / 88%)); box-shadow: 0 0 36px rgb(200 16 46 / 12%); }
.pd-centurion .pd-tabs button:hover { background: rgb(212 160 23 / 10%); }
.pd-centurion .pd-tabs button.active { background: linear-gradient(90deg, rgb(200 16 46 / 34%), rgb(212 160 23 / 10%)); box-shadow: inset 0 0 0 1px rgb(212 160 23 / 40%), 0 0 18px rgb(200 16 46 / 20%); }
.pd-centurion .pd-tabs button.active::before { background: linear-gradient(180deg, #f3cf6b, #c8102e); }
.pd-centurion .pd-stats div, .pd-centurion .pd-card { box-shadow: 0 0 28px rgb(200 16 46 / 8%); }
.pd-centurion .pd-stats div::before { background: linear-gradient(90deg, #9b111e, #d4a017, transparent); }
.pd-centurion .pd-card h2 { color: #f3cf6b; }
.pd-centurion select, .pd-centurion input:not([type]), .pd-centurion input[type='number'], .pd-centurion input[type='text'] { background: rgb(24 4 7 / 75%); }
.pd-centurion select:focus, .pd-centurion input:focus { box-shadow: 0 0 0 3px rgb(212 160 23 / 22%); }
.pd-centurion .pd-canvas-tools button.solid, .pd-centurion .pd-btns button:not(.danger):hover { background: linear-gradient(90deg, #9b111e, #c8102e); color: #fbf3e4; }
.pd-centurion .pd-row:hover, .pd-centurion .pd-row.active { box-shadow: 0 0 14px rgb(212 160 23 / 18%); }
.pd-centurion .pd-canvas-wrap { box-shadow: 0 0 34px rgb(200 16 46 / 12%); }
.pd-centurion .pd-dot.on { background: #d4a017; box-shadow: 0 0 8px #d4a017; }
.pd-centurion .pd-pill.on { background: rgb(212 160 23 / 18%); color: #f3cf6b; }
.pd-test-btn { margin-top: 12px; padding: 8px 16px; border: 1px solid var(--pd-accent); border-radius: 9px; background: transparent; color: var(--vp-c-brand-1); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.pd-test-btn:hover { background: var(--vp-c-brand-soft); }
.pd-test-banner { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; padding: 10px 14px; border: 1px dashed var(--pd-accent); border-radius: 10px; background: var(--vp-c-brand-soft); color: var(--vp-c-text-1); font-size: 13px; }
.pd-test-banner .pd-test-btn { margin: 0 0 0 auto; padding: 5px 12px; font-size: 12px; }

.pd-centurion .pd-canvas-tools button, .pd-centurion .pd-controls button, .pd-centurion .pd-ai button, .pd-centurion .pd-form button, .pd-centurion .pd-btns button, .pd-centurion .pd-focus button { background: rgb(30 4 8 / 60%); }
</style>
