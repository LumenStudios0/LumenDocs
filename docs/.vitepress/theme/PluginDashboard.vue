<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'

type Plugin = { id: string; name: string; ready: boolean; owned: boolean; blurb: string }
type Server = { id: string; name: string; online: boolean; lastSeenAt: number | null; players: number; tps: number | null; pluginVersion: string; minecraftVersion: string; tokenHint: string }
type Player = { u: string; n: string; w: string; x: number; y: number; z: number; yaw: number; pitch: number; hp: number; item: string; ping: number; gm: string; risk: number; fl: number }
type Terrain = { r: number; ox: number; oz: number; m: string[]; h: number[]; c: number[] }
type Alert = { id: string; playerUuid: string; player: string; check: string; points: number; detail: string; at: number; incidentId?: string }
type IncidentRow = { id: string; playerUuid: string; player: string; check: string; points: number; detail: string; at: number; hasAi: boolean }
type Incident = IncidentRow & { world: string; frames: number[][]; events: any[][]; ai: string | null }

const tabs = ['Live map', 'Follow cam', 'Incidents', 'Alerts', 'Servers'] as const
const tabIcons: Record<string, string> = { 'Live map': '🗺️', 'Follow cam': '🎥', Incidents: '🎞️', Alerts: '🚨', Servers: '🖥️' }
const tab = ref<(typeof tabs)[number]>('Live map')
const loading = ref(true)
const error = ref('')
const plugins = ref<Plugin[]>([])
const servers = ref<Server[]>([])
const serverId = ref('')
const players = ref<Player[]>([])
const terrain = ref<Terrain | null>(null)
const alerts = ref<Alert[]>([])
const incidents = ref<IncidentRow[]>([])
const incident = ref<Incident | null>(null)
const watchId = ref('')
const aiText = ref('')
const aiBusy = ref(false)
const newToken = ref('')
const busy = ref(false)
const gladiator = computed(() => plugins.value.find(plugin => plugin.id === 'gladiator'))
const server = computed(() => servers.value.find(item => item.id === serverId.value))
const watched = computed(() => players.value.find(player => player.u === watchId.value))
const worlds = computed(() => [...new Set(players.value.map(player => player.w))])
const world = ref('')

let autoTried = false
let pollTimer: number | undefined
let raf = 0
let polling = false

const base = computed(() => `/plugin-dashboard/gladiator/servers/${serverId.value}`)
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
      servers.value = (await accountRequest<{ servers: Server[] }>('/plugin-dashboard/gladiator/servers')).servers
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
  if (polling || !serverId.value || document.hidden) return
  polling = true
  try {
    const query = watchId.value ? `?watch=${watchId.value}` : ''
    const data = await accountRequest<{ server: Server; players: Player[]; terrain: Terrain | null }>(`${base.value}/live${query}`)
    const index = servers.value.findIndex(item => item.id === serverId.value)
    if (index >= 0) servers.value[index] = data.server
    players.value = data.players
    if (data.terrain) terrain.value = data.terrain
    if (!world.value || !worlds.value.includes(world.value)) world.value = worlds.value[0] || ''
    error.value = ''
  } catch (reason: any) {
    error.value = reason?.message || 'Live data unavailable.'
  } finally {
    polling = false
  }
}

async function loadAlerts() {
  if (!serverId.value) return
  alerts.value = (await accountRequest<{ alerts: Alert[] }>(`${base.value}/alerts`)).alerts
}
async function loadIncidents() {
  if (!serverId.value) return
  incidents.value = (await accountRequest<{ incidents: IncidentRow[] }>(`${base.value}/incidents`)).incidents
}
async function openIncident(id: string) {
  tab.value = 'Incidents'
  incident.value = (await accountRequest<{ incident: Incident }>(`${base.value}/incidents/${id}`)).incident
  aiText.value = incident.value.ai || ''
  replayAt.value = 0
  playing.value = true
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
  busy.value = true
  try {
    const name = servers.value.length ? `Server ${servers.value.length + 1}` : 'My server'
    const result = await accountRequest<{ server: { id: string }; token: string }>('/plugin-dashboard/gladiator/servers', { method: 'POST', body: JSON.stringify({ name }) })
    newToken.value = result.token
    if (auto) tab.value = 'Servers'
    servers.value = (await accountRequest<{ servers: Server[] }>('/plugin-dashboard/gladiator/servers')).servers
    serverId.value = result.server.id
  } catch (reason: any) {
    error.value = reason?.message || 'Could not create the server.'
  } finally {
    busy.value = false
  }
}
async function rotate(id: string) {
  if (!confirm('Rotate this token? The old token stops working immediately.')) return
  newToken.value = (await accountRequest<{ token: string }>(`/plugin-dashboard/gladiator/servers/${id}/rotate`, { method: 'POST' })).token
}
async function remove(id: string) {
  if (!confirm('Disconnect this server and delete its token?')) return
  await accountRequest(`/plugin-dashboard/gladiator/servers/${id}`, { method: 'DELETE' })
  if (serverId.value === id) serverId.value = ''
  await loadAll()
}
function watchPlayer(id: string) {
  watchId.value = id
  terrain.value = null
  tab.value = 'Follow cam'
  poll()
}

// ---------------------------------------------------------------- live map (top-down canvas)
const mapCanvas = ref<HTMLCanvasElement>()
const camCanvas = ref<HTMLCanvasElement>()
const replayCanvas = ref<HTMLCanvasElement>()
const mapZoom = ref(4)
const mapCenter = ref({ x: 0, z: 0 })
const hover = ref<Player | null>(null)
let dragging: { x: number; z: number; cx: number; cz: number } | null = null

function fit() {
  const list = players.value.filter(player => player.w === world.value)
  if (!list.length) return
  const xs = list.map(player => player.x)
  const zs = list.map(player => player.z)
  mapCenter.value = { x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2 }
  const span = Math.max(40, Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
  mapZoom.value = Math.max(0.3, Math.min(8, 380 / span))
}
const toScreen = (canvas: HTMLCanvasElement, x: number, z: number) => [
  canvas.width / 2 + (x - mapCenter.value.x) * mapZoom.value,
  canvas.height / 2 + (z - mapCenter.value.z) * mapZoom.value,
]
function drawMap() {
  const canvas = mapCanvas.value
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth * dpr
  const height = canvas.clientHeight * dpr
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  context.clearRect(0, 0, width, height)
  context.fillStyle = '#0b0f1a'
  context.fillRect(0, 0, width, height)
  const step = [16, 64, 256, 1024].find(size => size * mapZoom.value * dpr >= 40) || 1024
  context.strokeStyle = 'rgba(148,163,184,.12)'
  context.lineWidth = 1
  context.fillStyle = 'rgba(148,163,184,.5)'
  context.font = `${10 * dpr}px ui-monospace, monospace`
  const left = mapCenter.value.x - width / 2 / (mapZoom.value * dpr)
  const top = mapCenter.value.z - height / 2 / (mapZoom.value * dpr)
  for (let x = Math.floor(left / step) * step; x < left + width / (mapZoom.value * dpr); x += step) {
    const sx = (width / 2) + (x - mapCenter.value.x) * mapZoom.value * dpr
    context.beginPath(); context.moveTo(sx, 0); context.lineTo(sx, height); context.stroke()
    context.fillText(String(x), sx + 3, 12 * dpr)
  }
  for (let z = Math.floor(top / step) * step; z < top + height / (mapZoom.value * dpr); z += step) {
    const sy = (height / 2) + (z - mapCenter.value.z) * mapZoom.value * dpr
    context.beginPath(); context.moveTo(0, sy); context.lineTo(width, sy); context.stroke()
    context.fillText(String(z), 3, sy - 3)
  }
  for (const player of players.value) {
    if (player.w !== world.value) continue
    const sx = width / 2 + (player.x - mapCenter.value.x) * mapZoom.value * dpr
    const sy = height / 2 + (player.z - mapCenter.value.z) * mapZoom.value * dpr
    const color = riskColor(player.risk)
    const radians = ((player.yaw + 90) * Math.PI) / 180
    context.strokeStyle = color
    context.lineWidth = 2 * dpr
    context.beginPath(); context.moveTo(sx, sy); context.lineTo(sx + Math.cos(radians) * 16 * dpr, sy + Math.sin(radians) * 16 * dpr); context.stroke()
    context.fillStyle = color
    context.beginPath(); context.arc(sx, sy, (player.u === watchId.value ? 7 : 5) * dpr, 0, Math.PI * 2); context.fill()
    if (player.u === watchId.value) { context.strokeStyle = '#fff'; context.lineWidth = 1.5 * dpr; context.stroke() }
    context.fillStyle = '#e2e8f0'
    context.font = `${11 * dpr}px system-ui, sans-serif`
    context.fillText(player.n, sx + 9 * dpr, sy - 7 * dpr)
  }
}
function pickPlayer(event: MouseEvent) {
  const canvas = mapCanvas.value
  if (!canvas) return null
  const rect = canvas.getBoundingClientRect()
  const px = event.clientX - rect.left
  const pz = event.clientY - rect.top
  return players.value.find(player => {
    if (player.w !== world.value) return false
    const sx = rect.width / 2 + (player.x - mapCenter.value.x) * mapZoom.value
    const sy = rect.height / 2 + (player.z - mapCenter.value.z) * mapZoom.value
    return Math.hypot(sx - px, sy - pz) < 10
  }) || null
}
function mapDown(event: MouseEvent) {
  dragging = { x: event.clientX, z: event.clientY, cx: mapCenter.value.x, cz: mapCenter.value.z }
}
function mapMove(event: MouseEvent) {
  if (dragging) {
    mapCenter.value = { x: dragging.cx - (event.clientX - dragging.x) / mapZoom.value, z: dragging.cz - (event.clientY - dragging.z) / mapZoom.value }
  } else {
    hover.value = pickPlayer(event)
  }
}
function mapWheel(event: WheelEvent) {
  event.preventDefault()
  mapZoom.value = Math.max(0.2, Math.min(12, mapZoom.value * (event.deltaY < 0 ? 1.15 : 1 / 1.15)))
}

// ---------------------------------------------------------------- follow cam (software 3D, no dependencies)
const blockColors: Record<string, string> = {
  GRASS_BLOCK: '#5d9b3a', DIRT: '#79553a', STONE: '#7d7d7d', SAND: '#dbcf9a', WATER: '#3b6fd8', SNOW: '#f4f8fb',
  SNOW_BLOCK: '#f4f8fb', GRAVEL: '#857f7b', OAK_LEAVES: '#3c7a2a', LAVA: '#e0620d', NETHERRACK: '#6d2c2c', END_STONE: '#dcd9a0',
}
const blockColor = (name: string) => blockColors[name] ||
  (name.includes('LEAVES') ? '#3c7a2a' : name.includes('LOG') || name.includes('PLANKS') ? '#8a6a3d' : name.includes('SAND') ? '#dbcf9a'
    : name.includes('STONE') || name.includes('DEEPSLATE') || name.includes('ORE') ? '#7d7d7d' : name.includes('WATER') ? '#3b6fd8' : '#6b8e5a')
const shade = (hex: string, factor: number) => {
  const value = parseInt(hex.slice(1), 16)
  const channel = (shift: number) => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)))
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`
}
let camYaw = 0.6
let camPitch = 0.55
let camDistance = 18
let camDrag: { x: number; y: number } | null = null
const smooth = { x: 0, y: 0, z: 0, yaw: 0, set: false }

function project(vx: number, vy: number, vz: number, width: number, height: number) {
  // rotate about the focus (already subtracted), then perspective
  const cosY = Math.cos(camYaw), sinY = Math.sin(camYaw)
  const x1 = vx * cosY - vz * sinY
  const z1 = vx * sinY + vz * cosY
  const cosP = Math.cos(camPitch), sinP = Math.sin(camPitch)
  const y2 = vy * cosP - z1 * sinP
  const z2 = vy * sinP + z1 * cosP + camDistance
  if (z2 < 0.5) return null
  const focal = height * 0.95
  return [width / 2 + (x1 / z2) * focal, height / 2 - (y2 / z2) * focal, z2] as const
}
function drawCam() {
  const canvas = camCanvas.value
  const context = canvas?.getContext('2d')
  if (!canvas || !context) return
  const dpr = window.devicePixelRatio || 1
  const width = canvas.clientWidth * dpr
  const height = canvas.clientHeight * dpr
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const sky = context.createLinearGradient(0, 0, 0, height)
  sky.addColorStop(0, '#0f172a'); sky.addColorStop(1, '#1e293b')
  context.fillStyle = sky
  context.fillRect(0, 0, width, height)
  const target = watched.value
  if (!target) return
  if (!smooth.set) { Object.assign(smooth, { x: target.x, y: target.y, z: target.z, yaw: target.yaw, set: true }) }
  smooth.x += (target.x - smooth.x) * 0.18
  smooth.y += (target.y - smooth.y) * 0.18
  smooth.z += (target.z - smooth.z) * 0.18
  const data = terrain.value
  if (data) {
    const side = data.r * 2 + 1
    const cells: { depth: number; points: (readonly number[])[]; fill: string }[] = []
    for (let row = 0; row < side; row++) {
      for (let col = 0; col < side; col++) {
        const index = row * side + col
        const top = data.h[index]
        if (top < -60) continue
        const wx = data.ox + col - data.r - smooth.x
        const wz = data.oz + row - data.r - smooth.z
        const color = blockColor(data.m[data.c[index]] || 'GRASS_BLOCK')
        const y = top + 1 - smooth.y
        const corners = [[wx, y, wz], [wx + 1, y, wz], [wx + 1, y, wz + 1], [wx, y, wz + 1]]
          .map(point => project(point[0], point[1], point[2], width, height))
        if (corners.some(point => !point)) continue
        const depth = corners.reduce((sum, point) => sum + point![2], 0) / 4
        cells.push({ depth, points: corners as number[][], fill: shade(color, 0.75 + ((col + row) % 2) * 0.1) })
        // cliff face toward neighbouring lower column (south and east) for depth cue
        const lower = (neighbor: number) => (neighbor >= 0 && neighbor < data.h.length ? data.h[neighbor] : top)
        const drop = Math.min(4, top - Math.min(lower(index + 1), lower(index + side)))
        if (drop > 1) {
          const bottom = [[wx + 1, y, wz + 1], [wx, y, wz + 1], [wx, y - drop, wz + 1], [wx + 1, y - drop, wz + 1]]
            .map(point => project(point[0], point[1], point[2], width, height))
          if (!bottom.some(point => !point)) cells.push({ depth: depth + 0.01, points: bottom as number[][], fill: shade(color, 0.5) })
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
    }
  }
  // players around the target
  const others = players.value.filter(player => player.w === target.w && Math.hypot(player.x - target.x, player.z - target.z) < 40)
  for (const player of others) {
    const base = project(player.x - smooth.x, player.y - smooth.y, player.z - smooth.z, width, height)
    const head = project(player.x - smooth.x, player.y + 1.8 - smooth.y, player.z - smooth.z, width, height)
    if (!base || !head) continue
    const isTarget = player.u === target.u
    context.strokeStyle = isTarget ? '#38bdf8' : '#94a3b8'
    context.lineWidth = Math.max(3, (base[1] - head[1]) * 0.28)
    context.lineCap = 'round'
    context.beginPath(); context.moveTo(base[0], base[1]); context.lineTo(head[0], head[1]); context.stroke()
    const radians = (player.yaw * Math.PI) / 180
    const look = project(player.x - smooth.x - Math.sin(radians) * 1.4, player.y + 1.6 - smooth.y, player.z - smooth.z + Math.cos(radians) * 1.4, width, height)
    if (look) { context.strokeStyle = '#fbbf24'; context.lineWidth = 2 * dpr; context.beginPath(); context.moveTo(head[0], head[1]); context.lineTo(look[0], look[1]); context.stroke() }
    context.fillStyle = '#e2e8f0'
    context.font = `${11 * dpr}px system-ui, sans-serif`
    context.textAlign = 'center'
    context.fillText(player.n, head[0], head[1] - 8 * dpr)
    context.textAlign = 'start'
  }
}
function camDown(event: MouseEvent) { camDrag = { x: event.clientX, y: event.clientY } }
function camMove(event: MouseEvent) {
  if (!camDrag) return
  camYaw += (event.clientX - camDrag.x) * 0.008
  camPitch = Math.max(0.15, Math.min(1.45, camPitch + (event.clientY - camDrag.y) * 0.006))
  camDrag = { x: event.clientX, y: event.clientY }
}
function camWheel(event: WheelEvent) {
  event.preventDefault()
  camDistance = Math.max(6, Math.min(40, camDistance * (event.deltaY < 0 ? 0.9 : 1.1)))
}

// ---------------------------------------------------------------- incident replay (top-down + timeline)
const replayAt = ref(0)
const playing = ref(false)
let lastFrameAt = 0
const duration = computed(() => (incident.value?.frames.length ? incident.value.frames[incident.value.frames.length - 1][0] : 0))
function frameAt(time: number) {
  const frames = incident.value?.frames || []
  if (!frames.length) return null
  let i = frames.findIndex(frame => frame[0] >= time)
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

watch(serverId, () => { players.value = []; terrain.value = null; watchId.value = ''; incident.value = null; poll(); loadAlerts().catch(() => {}); loadIncidents().catch(() => {}) })
watch(tab, async value => {
  if (value === 'Alerts') loadAlerts().catch(() => {})
  if (value === 'Incidents') loadIncidents().catch(() => {})
  await nextTick()
  if (value === 'Live map') fit()
})
onMounted(async () => {
  await loadAll()
  if (serverId.value) { poll(); loadAlerts().catch(() => {}); loadIncidents().catch(() => {}) }
  pollTimer = window.setInterval(() => { if (tab.value !== 'Servers') poll() }, 1500)
  raf = requestAnimationFrame(loop)
  setTimeout(fit, 1800)
})
onBeforeUnmount(() => { window.clearInterval(pollTimer); cancelAnimationFrame(raf) })
</script>

<template>
  <section class="pd">
    <header class="pd-head">
      <div>
        <p class="pd-eyebrow">Plugin dashboards</p>
        <h1>Gladiator</h1>
      </div>
      <div v-if="servers.length" class="pd-switch">
        <select v-model="serverId" aria-label="Server">
          <option v-for="item in servers" :key="item.id" :value="item.id">{{ item.name }}</option>
        </select>
        <span v-if="server" class="pd-pill" :class="{ on: server.online }">{{ server.online ? 'Online' : 'Offline' }}</span>
      </div>
    </header>

    <p v-if="loading" class="pd-muted">Loading…</p>
    <p v-else-if="error && !gladiator" class="pd-error">{{ error }}</p>
    <div v-else-if="gladiator && !gladiator.owned" class="pd-card pd-locked">
      <h2>Gladiator license required</h2>
      <p>Link the Discord account that owns a Gladiator license to open this dashboard.</p>
    </div>

    <template v-else>
      <div class="pd-shell">
      <nav class="pd-tabs" role="tablist" aria-orientation="vertical">
        <button v-for="name in tabs" :key="name" role="tab" :aria-selected="tab === name" :class="{ active: tab === name }" @click="tab = name"><span class="pd-ico" aria-hidden="true">{{ tabIcons[name] }}</span>{{ name }}</button>
      </nav>
      <div class="pd-main">
      <p v-if="error" class="pd-error">{{ error }}</p>

      <div v-if="server && tab !== 'Servers'" class="pd-stats">
        <div><span>Players</span><strong>{{ server.players ?? 0 }}</strong></div>
        <div><span>TPS</span><strong>{{ server.tps ?? '–' }}</strong></div>
        <div><span>Plugin</span><strong>{{ server.pluginVersion || '–' }}</strong></div>
        <div><span>Minecraft</span><strong>{{ server.minecraftVersion || '–' }}</strong></div>
        <div><span>Last sync</span><strong>{{ ago(server.lastSeenAt) }}</strong></div>
      </div>

      <div v-if="!servers.length && tab !== 'Servers'" class="pd-card">
        <h2>Connect your first server</h2>
        <p>Setting up your server automatically…</p>
      </div>

      <div v-show="tab === 'Live map' && servers.length" class="pd-split">
        <div class="pd-canvas-wrap">
          <canvas ref="mapCanvas" class="pd-canvas" @mousedown="mapDown" @mousemove="mapMove" @mouseup="dragging = null" @mouseleave="dragging = null" @wheel="mapWheel" />
          <div class="pd-canvas-tools">
            <select v-if="worlds.length > 1" v-model="world"><option v-for="name in worlds" :key="name">{{ name }}</option></select>
            <button @click="fit">Fit</button>
          </div>
          <div v-if="hover" class="pd-tip"><strong>{{ hover.n }}</strong> {{ hover.item }} · {{ hover.hp }} HP · {{ hover.ping }} ms · risk {{ hover.risk }}</div>
        </div>
        <aside class="pd-list">
          <h3>Players ({{ players.length }})</h3>
          <button v-for="player in [...players].sort((a, b) => b.risk - a.risk)" :key="player.u" class="pd-row" @click="watchPlayer(player.u)">
            <i :style="{ background: riskColor(player.risk) }" />
            <span>{{ player.n }}</span><small>risk {{ player.risk }}</small>
          </button>
          <p v-if="!players.length" class="pd-muted">No player data yet.</p>
        </aside>
      </div>

      <div v-show="tab === 'Follow cam' && servers.length" class="pd-split">
        <div class="pd-canvas-wrap">
          <canvas ref="camCanvas" class="pd-canvas" @mousedown="camDown" @mousemove="camMove" @mouseup="camDrag = null" @mouseleave="camDrag = null" @wheel="camWheel" />
          <p v-if="!watched" class="pd-empty">Pick a player from the map list to follow them in 3D.</p>
          <div v-else class="pd-tip"><strong>{{ watched.n }}</strong> {{ watched.item }} · {{ watched.hp }} HP · risk {{ watched.risk }} · drag to orbit, scroll to zoom</div>
        </div>
        <aside class="pd-list">
          <h3>Follow</h3>
          <button v-for="player in players" :key="player.u" class="pd-row" :class="{ active: player.u === watchId }" @click="watchPlayer(player.u)">
            <i :style="{ background: riskColor(player.risk) }" /><span>{{ player.n }}</span>
          </button>
          <p class="pd-muted">Terrain refreshes every few seconds for the player you follow.</p>
        </aside>
      </div>

      <div v-if="tab === 'Incidents'" class="pd-split">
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
            <canvas ref="replayCanvas" class="pd-canvas short" />
            <div class="pd-controls">
              <button @click="playing = !playing">{{ playing ? 'Pause' : 'Play' }}</button>
              <input v-model.number="replayAt" type="range" min="0" :max="duration" step="50" @input="playing = false">
            </div>
            <p class="pd-mono">{{ replayInfo }}</p>
            <div class="pd-ai">
              <button :disabled="aiBusy" @click="explain">{{ aiText ? 'AI summary' : aiBusy ? 'Analyzing…' : 'Explain with AI' }}</button>
              <p v-if="aiText">{{ aiText }}</p>
              <small v-else class="pd-muted">Short, cached analysis. Counts toward a small daily quota.</small>
            </div>
          </template>
          <p v-else class="pd-muted">Select an incident to replay the last seconds before the flag.</p>
        </div>
      </div>

      <div v-if="tab === 'Alerts'" class="pd-card">
        <div v-for="alert in alerts" :key="alert.id" class="pd-alert">
          <span class="pd-time">{{ ago(alert.at) }}</span>
          <strong>{{ alert.player }}</strong>
          <span class="pd-check">{{ alert.check }}</span>
          <span class="pd-muted">{{ alert.detail }}</span>
          <button v-if="alert.incidentId" class="pd-link" @click="openIncident(alert.incidentId)">Replay</button>
        </div>
        <p v-if="!alerts.length" class="pd-muted">No alerts yet.</p>
      </div>

      <div v-if="tab === 'Servers'" class="pd-card">
        <h2>Connected servers</h2>
        <div v-for="item in servers" :key="item.id" class="pd-alert">
          <strong>{{ item.name }}</strong>
          <span class="pd-pill" :class="{ on: item.online }">{{ item.online ? 'Online' : 'Offline' }}</span>
          <span class="pd-muted">token …{{ item.tokenHint }}</span>
          <button class="pd-link" @click="rotate(item.id)">Rotate token</button>
          <button class="pd-link danger" @click="remove(item.id)">Disconnect</button>
        </div>
        <div class="pd-form">
          <button :disabled="busy" @click="createServer()">➕ Add another server</button>
        </div>
        <div v-if="newToken" class="pd-token">
          <p>Copy this token now — it is shown once. Add it to Gladiator's <code>config.yml</code>:</p>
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
.pd { max-width: 1180px; margin: 0 auto; padding: 24px 20px 64px; }
.pd-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; margin-bottom: 18px; }
.pd-head h1 { margin: 0; font-size: 28px; border: 0; }
.pd-eyebrow { margin: 0 0 2px; color: var(--vp-c-brand-1); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; }
.pd-switch { display: flex; align-items: center; gap: 10px; }
.pd select, .pd input[type='text'], .pd input:not([type]) { padding: 7px 10px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg-soft); color: var(--vp-c-text-1); font: inherit; font-size: 13px; }
.pd-shell { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 16px; align-items: start; }
.pd-main { min-width: 0; }
.pd-tabs { display: flex; flex-direction: column; gap: 4px; position: sticky; top: calc(var(--vp-nav-height, 64px) + 12px); padding: 8px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.pd-ico { margin-right: 10px; font-size: 16px; }
.pd-tabs button { display: flex; align-items: center; padding: 10px 12px; text-align: left; border: 0; border-radius: 8px; background: transparent; color: var(--vp-c-text-2); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.pd-tabs button.active { background: var(--vp-c-bg); color: var(--vp-c-text-1); box-shadow: 0 1px 6px rgb(0 0 0 / 25%); }
.pd-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; margin-bottom: 14px; }
.pd-stats div, .pd-card { padding: 12px 14px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.pd-stats span { display: block; color: var(--vp-c-text-3); font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
.pd-stats strong { font-size: 18px; }
.pd-split { display: grid; grid-template-columns: minmax(0, 1fr) 260px; gap: 14px; }
.pd-canvas-wrap { position: relative; overflow: hidden; border: 1px solid var(--vp-c-divider); border-radius: 12px; }
.pd-canvas { display: block; width: 100%; height: 520px; cursor: grab; }
.pd-canvas.short { height: 320px; border-radius: 8px; cursor: default; }
.pd-canvas-tools { position: absolute; top: 10px; right: 10px; display: flex; gap: 6px; }
.pd-canvas-tools button, .pd-controls button, .pd-ai button, .pd-form button { padding: 6px 12px; border: 1px solid var(--vp-c-brand-1); border-radius: 8px; background: transparent; color: var(--vp-c-brand-1); font: inherit; font-size: 12px; cursor: pointer; }
.pd-ai button:disabled, .pd-form button:disabled { opacity: .5; cursor: wait; }
.pd-tip { position: absolute; left: 10px; bottom: 10px; padding: 6px 10px; border-radius: 8px; background: rgb(8 12 24 / 85%); color: #e2e8f0; font-size: 12px; }
.pd-empty { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; color: #94a3b8; font-size: 13px; }
.pd-list { display: flex; flex-direction: column; gap: 4px; max-height: 560px; overflow-y: auto; }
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
.pd-alert { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--vp-c-divider); font-size: 13px; }
.pd-time { width: 62px; color: var(--vp-c-text-3); font-size: 12px; }
.pd-check { padding: 1px 8px; border-radius: 6px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-size: 11px; }
.pd-link { padding: 0; border: 0; background: none; color: var(--vp-c-brand-1); font: inherit; font-size: 12px; cursor: pointer; }
.pd-link.danger { color: #f87171; }
.pd-form { display: flex; gap: 8px; margin-top: 14px; }
.pd-token pre { margin: 8px 0 0; padding: 12px; border-radius: 8px; background: var(--vp-c-bg); font-size: 12px; overflow-x: auto; }
.pd-error { color: var(--vp-c-danger-1); font-size: 13px; }
.pd-locked { text-align: center; padding: 40px 20px; }
@media (max-width: 860px) { .pd-shell { grid-template-columns: 1fr; } .pd-tabs { flex-direction: row; position: static; overflow-x: auto; } .pd-split { grid-template-columns: 1fr; } .pd-canvas { height: 380px; } .pd-list { max-height: 240px; } }
</style>
