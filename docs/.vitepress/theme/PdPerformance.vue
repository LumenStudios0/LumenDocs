<script setup lang="ts">
// Centurion Performance tab: live CenturionCore snapshot, history charts, lag shield, worlds, pre-generator and actions.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'

type World = { n: string; e: number; c: number; p: number; vd: number; sd: number }
type Pregen = { world: string; percent: number; done: number; total: number; generated: number; paused: boolean; radius: number; finished: boolean }
type MaintenanceState = { enabled: boolean; endsAt: number; reason: string; allowedCount: number }
type Live = {
  mspt: number; tps: number[]; stage: number; shield: string; players: number; maxPlayers: number; entities: number; chunks: number
  worlds: World[]; memUsedMb: number; memMaxMb: number; memAfterGc: number; cpus: number; uptimeS: number; pregen: Pregen | null
  clocks: string[]; villagersThrottled: number; loweredView: number; spikes: { at: number; peak: number; seconds: number }[]
  features: Record<string, boolean>; licensed: boolean; license: string; core: string; engine: string; performanceActions: boolean
  maintenance: MaintenanceState
}
type Point = { t: number; mspt: number | null; peak: number | null; tps: number | null; players: number | null; entities: number | null; chunks: number | null; mem: number | null; memMax: number | null; stage: number | null }
type Summary = { avgMspt: number | null; peakMspt: number | null; minTps: number | null; peakPlayers: number | null; shieldMinutes: number | null; minutes: number | null }
type ActionRow = { id: string; action: string; args?: any; status: string; result: string; actor: string; at: number }

const props = withDefaults(defineProps<{ base: string; perms: string[]; online: boolean; testMode?: boolean }>(), { testMode: false })
const canManage = computed(() => props.perms.includes('perf.manage'))

const live = ref<Live | null>(null)
const liveAt = ref(0)
const fresh = ref(false)
const historyPoints = ref<Point[]>([])
const summary = ref<Summary | null>(null)
const hours = ref(6)
const error = ref('')
const notice = ref('')
const loaded = ref(false)
const actions = ref<ActionRow[]>([])
const recent = ref<number[]>([])
const pregenWorld = ref('')
const pregenRadius = ref(5000)
const busy = ref(false)
const maintTime = ref('')
const maintReason = ref('')
const maintPlayer = ref('')
const nowTick = ref(Date.now())
let nowTimer: number | undefined
let liveTimer: number | undefined
let historyTimer: number | undefined

const STAGES = [
  { label: 'Normal', tone: 'ok', text: 'Running at full view and simulation distance.' },
  { label: 'High load', tone: 'warn', text: 'Lag Shield is trimming view and simulation distance.' },
  { label: 'At floor', tone: 'hot', text: 'Distances are at their floor; extra savings are active.' },
  { label: 'Critical', tone: 'bad', text: 'Critical load: every Centurion saving is on until MSPT recovers.' },
]
const FEATURES: { key: string; name: string; text: string }[] = [
  { key: 'lagShield', name: 'Lag Shield', text: 'Steps view/simulation distance down under load, back up when it recovers.' },
  { key: 'villagers', name: 'Villager AI throttle', text: 'Sleeps the AI of enclosed or far-away villagers; trading still works.' },
  { key: 'itemMerge', name: 'Smart item merging', text: 'Merges nearby drops into full stacks without losing items.' },
  { key: 'redstoneClocks', name: 'Redstone clock detector', text: 'Finds fast clocks and can limit them per tick.' },
  { key: 'mobCaps', name: 'Per-chunk mob caps', text: 'Stops farms from packing hundreds of mobs into one chunk.' },
  { key: 'viewDistance', name: 'Per-player view distance', text: 'Lowers view distance for high-ping players and under load.' },
  { key: 'projectiles', name: 'Projectile cleanup', text: 'Removes old arrows and stuck projectiles.' },
  { key: 'tntLimit', name: 'Explosion limiter', text: 'Caps primed TNT per chunk so cannons cannot stall the tick.' },
  { key: 'memoryAlerts', name: 'Memory watchdog', text: 'Alerts staff when the heap stays full after garbage collection.' },
  { key: 'hopperThrottle', name: 'Load-adaptive hopper throttle', text: 'Stretches hopper transfer timing under load, back to normal the moment it drops.' },
]

const msptTone = (value: number | null | undefined) => (value == null ? '' : value >= 50 ? 'bad' : value >= 40 ? 'hot' : value >= 30 ? 'warn' : 'ok')
const fmt = (value: number | null | undefined, digits = 1) => (value == null || !Number.isFinite(value) ? '–' : value.toFixed(digits))
const big = (value: number | null | undefined) => (value == null ? '–' : value >= 10000 ? `${(value / 1000).toFixed(1)}k` : String(Math.round(value)))
const uptime = (seconds: number) => seconds >= 86400 ? `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h` : seconds >= 3600 ? `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m` : `${Math.floor(seconds / 60)}m`
const ago = (time: number) => { const s = Math.max(0, Math.round((Date.now() - time) / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago` }
const memPercent = computed(() => (live.value && live.value.memMaxMb ? Math.round((live.value.memUsedMb / live.value.memMaxMb) * 100) : 0))
const stage = computed(() => STAGES[live.value?.stage ?? 0] || STAGES[0])

// 0-100 at-a-glance score: tick time matters most, then heap pressure after GC, then Lag Shield stage.
const health = computed(() => {
  const value = live.value
  if (!value) return null
  const tick = value.mspt <= 25 ? 100 : value.mspt >= 60 ? 0 : 100 - ((value.mspt - 25) / 35) * 100
  const heap = value.memAfterGc < 0 ? 100 : value.memAfterGc <= 60 ? 100 : value.memAfterGc >= 95 ? 0 : 100 - ((value.memAfterGc - 60) / 35) * 100
  const shield = [100, 70, 40, 0][value.stage] ?? 100
  return Math.round(tick * 0.6 + heap * 0.25 + shield * 0.15)
})
const healthTone = computed(() => (health.value == null ? '' : health.value >= 80 ? 'ok' : health.value >= 55 ? 'warn' : health.value >= 30 ? 'hot' : 'bad'))
const healthWord = computed(() => (health.value == null ? '' : health.value >= 80 ? 'Healthy' : health.value >= 55 ? 'Busy' : health.value >= 30 ? 'Struggling' : 'Overloaded'))
const ring = computed(() => { const c = 2 * Math.PI * 42; return { c, off: c * (1 - (health.value ?? 0) / 100) } })

// Busiest worlds and chunk density first, so the world that needs attention is on top.
const worlds = computed(() => [...(live.value?.worlds || [])].sort((a, b) => b.e - a.e))
const maxDensity = computed(() => Math.max(1, ...worlds.value.map(world => world.e / Math.max(1, world.c))))

function tips(value: Live | null): string[] {
  if (!value) return []
  const out: string[] = []
  if (value.mspt >= 45) out.push('Tick time is near the 50 ms limit. Open the busiest world below and check its entity density, or run /ct analyze in game for a profile.')
  if (value.memAfterGc >= 85) out.push(`The heap is ${value.memAfterGc}% full even right after garbage collection. Give the server more memory or run /ct memory for JVM flag advice.`)
  if (value.clocks.length) out.push(`${value.clocks.length} redstone clock chunk(s) are flagged. Teleport there with /ct tpchunk and check them.`)
  const dense = worlds.value.find(world => world.c > 50 && world.e / world.c > 25)
  if (dense) out.push(`${dense.n} averages ${Math.round(dense.e / dense.c)} entities per loaded chunk. Per-chunk mob caps or a cleanup usually help.`)
  if (!value.features.lagShield && value.licensed) out.push('Lag Shield is off. Turn it on in centurion-control.yml so the server protects itself during spikes.')
  if (!value.licensed) out.push(`Centurion's license is not active (${value.license}), so everything — optimizations, maintenance mode and server settings — is paused. Get your license at discord.gg/lumenstudios or lumenstudio.fyi.`)
  return out
}
const advice = computed(() => tips(live.value))

// ---- maintenance mode ----
const maintenanceOn = computed(() => live.value?.maintenance?.enabled ?? false)
const maintenanceLeft = computed(() => {
  const m = live.value?.maintenance
  if (!m || !m.enabled) return ''
  if (m.endsAt <= 0) return 'No ETA given'
  const remaining = m.endsAt - nowTick.value
  if (remaining <= 0) return 'Ending now'
  const s = Math.floor(remaining / 1000)
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m2 = Math.floor((s % 3600) / 60), sec = s % 60
  return [d && `${d}d`, (h || d) && `${h}h`, (m2 || h || d) && `${m2}m`, `${sec}s`].filter(Boolean).join(' ') + ' left'
})

// ---- test mode: simulates a Centurion server entirely in the browser, no API calls ----
let mockTimer: number | undefined
let mockStartedAt = Date.now()
let openSpike: { at: number; peak: number; seconds: number } | null = null
const mockState = { mspt: 24, players: 7, entities: 2400, chunks: 310, memUsedMb: 2800, spikeUntil: 0 }
const mockMaintenance = ref<MaintenanceState>({ enabled: false, endsAt: 0, reason: '', allowedCount: 0 })
const mockPregen = ref<Pregen | null>(null)
const mockSpikes = ref<{ at: number; peak: number; seconds: number }[]>([])
const historyBuffer: Point[] = []
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const walk = (value: number, delta: number, min: number, max: number) => clamp(value + (Math.random() - 0.5) * delta, min, max)

function seedMockHistory() {
  const now = Date.now()
  const stepMs = 15 * 60000
  const steps = Math.floor((7 * 24 * 3600000) / stepMs)
  let mspt = 22
  let players = 6
  for (let i = steps; i >= 0; i--) {
    const t = now - i * stepMs
    mspt = walk(mspt, 3, 15, 60)
    if (Math.random() < 0.015) mspt = 50 + Math.random() * 14
    players = walk(players, 2.4, 0, 40)
    const stageAt = mspt >= 55 ? 3 : mspt >= 48 ? 2 : mspt >= 40 ? 1 : 0
    const tps = mspt <= 50 ? 20 : clamp(1000 / mspt, 4, 20)
    historyBuffer.push({
      t, mspt: Math.round(mspt * 100) / 100, peak: Math.round(Math.min(70, mspt + Math.random() * 5) * 100) / 100,
      tps: Math.round(tps * 100) / 100, players: Math.round(players), entities: Math.round(1600 + players * 85),
      chunks: Math.round(240 + players * 6), mem: Math.round(2500 + Math.sin(i / 20) * 600 + players * 20), memMax: 6144, stage: stageAt,
    })
  }
}

function refreshMockHistoryView() {
  const now = Date.now()
  historyPoints.value = historyBuffer.filter(point => point.t >= now - hours.value * 3600000)
  const dayPoints = historyBuffer.filter(point => point.t >= now - 24 * 3600000)
  if (!dayPoints.length) return
  const mspts = dayPoints.map(point => point.mspt as number).filter(Number.isFinite)
  const tpss = dayPoints.map(point => point.tps as number).filter(Number.isFinite)
  summary.value = {
    avgMspt: Math.round((mspts.reduce((sum, value) => sum + value, 0) / mspts.length) * 100) / 100,
    peakMspt: Math.round(Math.max(...mspts) * 100) / 100,
    minTps: Math.round(Math.min(...tpss) * 100) / 100,
    peakPlayers: Math.max(...dayPoints.map(point => point.players ?? 0)),
    shieldMinutes: dayPoints.filter(point => (point.stage ?? 0) > 0).length,
    minutes: dayPoints.length,
  }
}

function tickMock() {
  const now = Date.now()
  if (now > mockState.spikeUntil && Math.random() < 0.04) mockState.spikeUntil = now + 12000 + Math.random() * 10000
  const spiking = now < mockState.spikeUntil
  mockState.mspt = walk(mockState.mspt, spiking ? 6 : 2.5, 14, spiking ? 70 : 42)
  mockState.players = Math.round(walk(mockState.players, 1.2, 0, 60))
  mockState.entities = Math.round(walk(mockState.entities, 60, 300, 6000))
  mockState.chunks = Math.round(walk(mockState.chunks, 10, 60, 900))
  mockState.memUsedMb = Math.round(walk(mockState.memUsedMb, 40, 400, 5600))

  const stageNow = mockState.mspt >= 55 ? 3 : mockState.mspt >= 48 ? 2 : mockState.mspt >= 40 ? 1 : 0
  const tpsNow = mockState.mspt <= 50 ? 20 : clamp(1000 / mockState.mspt, 2, 20)
  const share = (fraction: number) => Math.max(0, Math.round(mockState.entities * fraction))
  const worldsNow: World[] = [
    { n: 'world', e: share(0.62), c: Math.round(mockState.chunks * 0.6), p: Math.max(0, mockState.players - 1), vd: stageNow >= 2 ? 6 : 10, sd: stageNow >= 2 ? 4 : 8 },
    { n: 'world_nether', e: share(0.28), c: Math.round(mockState.chunks * 0.28), p: mockState.players > 3 ? 1 : 0, vd: stageNow >= 2 ? 6 : 8, sd: stageNow >= 2 ? 4 : 6 },
    { n: 'world_the_end', e: share(0.1), c: Math.round(mockState.chunks * 0.12), p: 0, vd: stageNow >= 2 ? 5 : 6, sd: stageNow >= 2 ? 3 : 5 },
  ]

  if (mockPregen.value && !mockPregen.value.finished) {
    mockPregen.value.paused = stageNow >= 1
    if (!mockPregen.value.paused) {
      const step = Math.max(1, Math.round(mockPregen.value.total * 0.015))
      mockPregen.value.done = Math.min(mockPregen.value.total, mockPregen.value.done + step)
      mockPregen.value.generated = Math.min(mockPregen.value.done, mockPregen.value.generated + Math.round(step * 0.6))
      mockPregen.value.percent = Math.round((mockPregen.value.done / mockPregen.value.total) * 100)
      mockPregen.value.finished = mockPregen.value.done >= mockPregen.value.total
    }
  }

  if (stageNow >= 2) {
    if (!openSpike) { openSpike = { at: now, peak: mockState.mspt, seconds: 0 }; mockSpikes.value = [openSpike, ...mockSpikes.value].slice(0, 10) }
    openSpike.peak = Math.max(openSpike.peak, mockState.mspt)
    openSpike.seconds += 2
  } else {
    openSpike = null
  }

  live.value = {
    mspt: Math.round(mockState.mspt * 100) / 100,
    tps: [Math.round(tpsNow * 100) / 100, Math.round(Math.min(20, tpsNow + 1) * 100) / 100, Math.round(Math.min(20, tpsNow + 2) * 100) / 100],
    stage: stageNow,
    shield: stageNow === 0 ? 'disabled (not needed)' : stageNow === 1 ? 'trimming view distance' : stageNow === 2 ? 'at floor distances' : 'critical: every saving engaged',
    players: mockState.players, maxPlayers: 60, entities: mockState.entities, chunks: mockState.chunks,
    worlds: worldsNow, memUsedMb: mockState.memUsedMb, memMaxMb: 6144, memAfterGc: Math.round((mockState.memUsedMb / 6144) * 100),
    cpus: 8, uptimeS: Math.round((now - mockStartedAt) / 1000) + 3600,
    pregen: mockPregen.value,
    clocks: stageNow >= 2 ? ['world @ -120,340 (18 updates/s)'] : [],
    villagersThrottled: Math.max(0, Math.round(mockState.players * 1.4)),
    loweredView: stageNow >= 1 ? Math.max(1, mockState.players - 1) : 0,
    spikes: mockSpikes.value,
    features: { lagShield: true, villagers: true, itemMerge: true, redstoneClocks: true, mobCaps: true, viewDistance: true, projectiles: true, tntLimit: true, memoryAlerts: true, hopperThrottle: true },
    licensed: true, license: 'valid (test mode)',
    core: '1.3.0', engine: 'Paper 1.21.11 (Centurion)',
    performanceActions: true,
    maintenance: mockMaintenance.value,
  }
  liveAt.value = now
  fresh.value = true
  recent.value = [...recent.value, live.value.mspt].slice(-60)
  if (!pregenWorld.value) pregenWorld.value = worldsNow[0].n
  historyBuffer.push({
    t: now, mspt: live.value.mspt, peak: Math.max(live.value.mspt, mockState.mspt), tps: live.value.tps[0],
    players: live.value.players, entities: live.value.entities, chunks: live.value.chunks,
    mem: live.value.memUsedMb, memMax: live.value.memMaxMb, stage: live.value.stage,
  })
  refreshMockHistoryView()
}

function startMock() {
  seedMockHistory()
  tickMock()
  loaded.value = true
  mockTimer = window.setInterval(() => { if (!document.hidden) tickMock() }, 2000)
}

function runMockAction(action: string, extra: Record<string, unknown>): string {
  if (action === 'pregen_start') {
    if (mockPregen.value && !mockPregen.value.finished) return `A pre-generation is already running in ${mockPregen.value.world}. Stop it first.`
    const radius = Number(extra.radius) || 5000
    const world = String(extra.world || 'world')
    const total = Math.max(50, Math.round(((radius / 16) ** 2) * (Math.PI / 35)))
    mockPregen.value = { world, percent: 0, done: 0, total, generated: 0, paused: false, radius, finished: false }
    return `Pre-generating ${world} to ${radius.toLocaleString()} blocks (${total.toLocaleString()} chunks, simulated).`
  }
  if (action === 'pregen_stop') {
    if (!mockPregen.value) return 'No pre-generation is running.'
    const message = `Stopped at ${mockPregen.value.percent}% (simulated). Starting the same world and radius resumes it.`
    mockPregen.value = null
    return message
  }
  if (action === 'gc_hint') {
    mockState.memUsedMb = Math.round(mockState.memUsedMb * 0.72)
    return `Asked the JVM to collect garbage. Heap after: ${mockState.memUsedMb} MB (simulated).`
  }
  if (action === 'clear_items') return `Removed ${Math.floor(Math.random() * 60)} ground items older than 5 minutes (simulated).`
  if (action === 'clear_projectiles') return `Removed ${Math.floor(Math.random() * 20)} old projectiles (simulated).`
  if (action === 'maintenance_start') {
    const ms = parseMockDuration(String(extra.time || ''))
    mockMaintenance.value = { enabled: true, endsAt: ms < 0 ? 0 : Date.now() + ms, reason: String(extra.reason || ''), allowedCount: mockMaintenance.value.allowedCount }
    return `Maintenance mode is now ON (simulated)${ms < 0 ? ', no ETA.' : `, ends in ${Math.round(ms / 60000)}m.`}`
  }
  if (action === 'maintenance_stop') {
    mockMaintenance.value = { enabled: false, endsAt: 0, reason: '', allowedCount: mockMaintenance.value.allowedCount }
    return 'Maintenance mode is now OFF (simulated).'
  }
  if (action === 'maintenance_allow_add') {
    mockMaintenance.value = { ...mockMaintenance.value, allowedCount: mockMaintenance.value.allowedCount + 1 }
    return `${extra.player} can now join during maintenance (simulated).`
  }
  if (action === 'maintenance_allow_remove') {
    mockMaintenance.value = { ...mockMaintenance.value, allowedCount: Math.max(0, mockMaintenance.value.allowedCount - 1) }
    return `${extra.player} was removed from the allowed list (simulated).`
  }
  return 'Unknown action.'
}

// Mirrors Maintenance.parseDuration on the plugin side, for the test-mode simulation only.
function parseMockDuration(raw: string): number {
  if (!raw) return -1
  if (/^\d+$/.test(raw)) return Number(raw) * 60000
  let total = 0
  for (const [, n, unit] of raw.toLowerCase().matchAll(/(\d+)([dhms])/g)) {
    const value = Number(n)
    total += unit === 'd' ? value * 86400000 : unit === 'h' ? value * 3600000 : unit === 'm' ? value * 60000 : value * 1000
  }
  return total || -1
}

async function loadLive() {
  try {
    const data = await accountRequest<{ live: Live | null; liveAt: number | null; fresh: boolean }>(`${props.base}/perf?live=1`)
    live.value = data.live
    liveAt.value = data.liveAt || 0
    fresh.value = data.fresh
    if (data.live && data.fresh) { recent.value = [...recent.value, data.live.mspt].slice(-60) }
    if (!pregenWorld.value && data.live?.worlds?.length) pregenWorld.value = data.live.worlds[0].n
    error.value = ''
  } catch (reason: any) { error.value = reason?.message || 'Could not load performance data.' }
  finally { loaded.value = true }
}
async function loadHistory() {
  try {
    const data = await accountRequest<{ history: Point[]; summary: Summary | null }>(`${props.base}/perf?hours=${hours.value}`)
    historyPoints.value = data.history
    summary.value = data.summary
  } catch { /* the live view still works */ }
  if (canManage.value) loadActions()
}
async function loadActions() {
  try { actions.value = (await accountRequest<{ actions: ActionRow[] }>(`${props.base}/perf/actions`)).actions } catch { /* optional */ }
}
async function run(action: string, extra: Record<string, unknown> = {}, confirmText = '') {
  if (confirmText && !confirm(confirmText)) return
  busy.value = true
  notice.value = ''
  if (props.testMode) {
    await new Promise(resolve => setTimeout(resolve, 500))
    notice.value = runMockAction(action, extra)
    actions.value = [{ id: crypto.randomUUID(), action, args: extra, status: 'done', result: notice.value, actor: 'You (test mode)', at: Date.now() }, ...actions.value].slice(0, 15)
    busy.value = false
    return
  }
  try {
    await accountRequest(`${props.base}/perf/action`, { method: 'POST', body: JSON.stringify({ action, ...extra }) })
    notice.value = props.online ? 'Sent. The server runs it within a few seconds; the result appears in the action log.' : 'Queued. The server is offline, so it runs when it next connects (within 2 minutes).'
    window.setTimeout(loadActions, 2500)
    window.setTimeout(loadActions, 7000)
  } catch (reason: any) { notice.value = reason?.message || 'Could not send the action.' }
  finally { busy.value = false }
}
const startPregen = () => run('pregen_start', { world: pregenWorld.value, radius: Number(pregenRadius.value) },
  `Pre-generate ${pregenWorld.value} out to ${Number(pregenRadius.value).toLocaleString()} blocks from the world border center? It pauses on its own while the server is busy.`)

const startMaintenance = () => run('maintenance_start', { time: maintTime.value.trim(), reason: maintReason.value.trim() },
  maintenanceOn.value ? 'Maintenance mode is already on. Replace the current timer and reason with this one?' : '')
const stopMaintenance = () => run('maintenance_stop', {}, 'Turn maintenance mode off? Players will be able to join normally again.')
const addMaintAllowed = () => { if (maintPlayer.value.trim()) { run('maintenance_allow_add', { player: maintPlayer.value.trim() }); maintPlayer.value = '' } }
const removeMaintAllowed = () => { if (maintPlayer.value.trim()) { run('maintenance_allow_remove', { player: maintPlayer.value.trim() }); maintPlayer.value = '' } }

// ---- tiny SVG line charts (no chart library) ----
const W = 640
const H = 150
type Series = { key: keyof Point; color: string; label: string; dash?: boolean }
function chart(series: Series[], opts: { min?: number; max?: number; line?: number } = {}) {
  const points = historyPoints.value
  if (points.length < 2) return null
  const values = series.flatMap(s => points.map(p => p[s.key] as number | null)).filter((v): v is number => v != null)
  if (!values.length) return null
  const min = opts.min ?? Math.min(...values)
  const max = Math.max(opts.max ?? 0, ...values, opts.line ?? 0, min + 1)
  const t0 = points[0].t
  const t1 = points[points.length - 1].t
  const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * W
  const y = (v: number) => H - 6 - ((v - min) / (max - min)) * (H - 14)
  const paths = series.map(s => {
    let d = ''
    let gap = true
    for (const p of points) {
      const v = p[s.key] as number | null
      if (v == null) { gap = true; continue }
      d += `${gap ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(v).toFixed(1)}`
      gap = false
    }
    return { ...s, d }
  })
  const area = paths[0] ? `${paths[0].d}L${W},${H}L0,${H}Z` : ''
  return { paths, area, line: opts.line != null ? y(opts.line) : null, min, max }
}
const msptChart = computed(() => chart([{ key: 'peak', color: '#c8102e', label: 'Peak', dash: true }, { key: 'mspt', color: '#d4a017', label: 'Average' }], { min: 0, line: 50, max: 55 }))
const tpsChart = computed(() => chart([{ key: 'tps', color: '#d4a017', label: 'TPS' }], { min: 0, max: 20, line: 20 }))
const playersChart = computed(() => chart([{ key: 'players', color: '#f3cf6b', label: 'Players' }], { min: 0 }))
const entitiesChart = computed(() => chart([{ key: 'entities', color: '#c8102e', label: 'Entities' }, { key: 'chunks', color: '#d4a017', label: 'Chunks' }], { min: 0 }))
const memChart = computed(() => chart([{ key: 'mem', color: '#d4a017', label: 'Used MB' }, { key: 'memMax', color: '#9b111e', label: 'Max MB', dash: true }], { min: 0 }))
const stageBand = computed(() => {
  const points = historyPoints.value
  if (points.length < 2) return []
  const t0 = points[0].t
  const span = Math.max(1, points[points.length - 1].t - t0)
  const width = W / points.length + 1
  return points.filter(p => (p.stage ?? 0) > 0).map(p => ({ x: ((p.t - t0) / span) * W, w: width, stage: p.stage as number }))
})
const spark = computed(() => {
  const values = recent.value
  if (values.length < 2) return ''
  const max = Math.max(55, ...values)
  return values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * 200).toFixed(1)},${(40 - (v / max) * 38).toFixed(1)}`).join('')
})
const timeLabel = (t: number) => {
  const date = new Date(t)
  return hours.value > 24 ? date.toLocaleDateString(undefined, { weekday: 'short', hour: 'numeric' }) : date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}
const axis = computed(() => {
  const points = historyPoints.value
  if (points.length < 2) return []
  return [0, 0.25, 0.5, 0.75, 1].map(f => ({ x: f * W, label: timeLabel(points[0].t + f * (points[points.length - 1].t - points[0].t)) }))
})

watch(hours, () => { if (props.testMode) refreshMockHistoryView(); else loadHistory() })
watch(() => props.base, () => {
  live.value = null; recent.value = []; historyPoints.value = []
  if (props.testMode) { mockStartedAt = Date.now(); startMock() } else { loadLive(); loadHistory() }
})
onMounted(() => {
  nowTimer = window.setInterval(() => { nowTick.value = Date.now() }, 1000)
  if (props.testMode) {
    startMock()
    return
  }
  loadLive()
  loadHistory()
  liveTimer = window.setInterval(() => { if (!document.hidden) loadLive() }, 4000)
  historyTimer = window.setInterval(() => { if (!document.hidden) loadHistory() }, 60000)
})
onBeforeUnmount(() => { window.clearInterval(liveTimer); window.clearInterval(historyTimer); window.clearInterval(mockTimer); window.clearInterval(nowTimer) })
</script>

<template>
  <div class="cp">
    <p v-if="error" class="cp-error">{{ error }}</p>
    <p v-if="!loaded" class="cp-muted">Loading performance…</p>

    <div v-else-if="!live" class="cp-card cp-empty">
      <h2>No performance data yet</h2>
      <p v-if="!online">This server is offline. Performance data appears a few seconds after it connects.</p>
      <p v-else>The server is connected but has not sent Centurion performance data. Make sure CenturionCore 1.3.0+ and CenturionGuard are both enabled (they ship together in the Centurion jar), then give it a few seconds.</p>
    </div>

    <template v-else>
      <div v-if="maintenanceOn" class="cp-card cp-maint-banner">
        <p class="cp-kicker">Maintenance mode</p>
        <strong>Server is closed to the public &mdash; {{ maintenanceLeft }}</strong>
        <p v-if="live.maintenance.reason">{{ live.maintenance.reason }}</p>
        <small>{{ live.maintenance.allowedCount }} player(s) individually allowed in &middot; operators can always join</small>
      </div>

      <div class="cp-top">
        <div class="cp-card cp-health" :class="healthTone">
          <svg viewBox="0 0 100 100" class="cp-ring" aria-hidden="true">
            <circle cx="50" cy="50" r="42" class="cp-ring-bg" />
            <circle cx="50" cy="50" r="42" class="cp-ring-fg" :stroke-dasharray="ring.c" :stroke-dashoffset="ring.off" />
          </svg>
          <div class="cp-health-text">
            <strong>{{ health }}</strong>
            <span>{{ healthWord }}</span>
          </div>
          <div class="cp-health-meta">
            <p class="cp-kicker">Server health</p>
            <p>
              <span class="cp-badge" :class="fresh ? 'ok' : 'warn'">{{ fresh ? 'Live' : `Last update ${ago(liveAt)}` }}</span>
              <span class="cp-badge" :class="live.licensed ? 'ok' : 'bad'">{{ live.licensed ? 'Licensed' : 'License ' + live.license }}</span>
              <span v-if="testMode" class="cp-badge warn">Simulated data</span>
            </p>
            <small>Core {{ live.core }} · up {{ uptime(live.uptimeS) }} · {{ live.cpus }} CPU threads</small>
            <svg v-if="spark" viewBox="0 0 200 42" class="cp-spark" aria-label="MSPT, last few minutes"><path :d="spark" /></svg>
          </div>
        </div>

        <div class="cp-card cp-shield" :class="stage.tone">
          <p class="cp-kicker">Lag Shield</p>
          <div class="cp-steps">
            <i v-for="(item, index) in STAGES" :key="item.label" :class="[{ on: index <= live.stage }, item.tone]" :title="item.label" />
          </div>
          <strong>{{ stage.label }}</strong>
          <p>{{ stage.text }}</p>
          <small>{{ live.shield }}</small>
        </div>
      </div>

      <div class="cp-tiles">
        <div class="cp-tile" :class="msptTone(live.mspt)"><span>MSPT</span><strong>{{ fmt(live.mspt, 1) }}</strong><small>limit 50</small></div>
        <div class="cp-tile" :class="live.tps[0] < 18 ? 'warn' : 'ok'"><span>TPS</span><strong>{{ fmt(live.tps[0], 2) }}</strong><small>{{ fmt(live.tps[1], 1) }} · {{ fmt(live.tps[2], 1) }} (5m · 15m)</small></div>
        <div class="cp-tile"><span>Players</span><strong>{{ live.players }}</strong><small>of {{ live.maxPlayers }}</small></div>
        <div class="cp-tile"><span>Entities</span><strong>{{ big(live.entities) }}</strong><small>{{ live.chunks ? fmt(live.entities / live.chunks, 1) : '0' }} per chunk</small></div>
        <div class="cp-tile"><span>Loaded chunks</span><strong>{{ big(live.chunks) }}</strong><small>{{ live.worlds.length }} worlds</small></div>
        <div class="cp-tile" :class="memPercent >= 90 ? 'hot' : ''">
          <span>Memory</span><strong>{{ (live.memUsedMb / 1024).toFixed(1) }} <em>/ {{ (live.memMaxMb / 1024).toFixed(1) }} GB</em></strong>
          <div class="cp-bar"><i :style="{ width: memPercent + '%' }" /></div>
          <small>{{ live.memAfterGc >= 0 ? live.memAfterGc + '% after GC' : 'GC data unavailable' }}</small>
        </div>
      </div>

      <div v-if="advice.length" class="cp-card cp-advice">
        <p class="cp-kicker">What to look at</p>
        <ul><li v-for="tip in advice" :key="tip">{{ tip }}</li></ul>
      </div>

      <div class="cp-card">
        <div class="cp-head">
          <h2>History</h2>
          <div class="cp-range" role="group" aria-label="Range">
            <button v-for="option in [1, 6, 24, 72, 168]" :key="option" :class="{ on: hours === option }" @click="hours = option">{{ option < 24 ? option + 'h' : option / 24 + 'd' }}</button>
          </div>
        </div>
        <div v-if="summary && summary.minutes" class="cp-summary">
          <span>Last 24h</span>
          <b>{{ fmt(summary.avgMspt) }}</b> avg MSPT
          <b>{{ fmt(summary.peakMspt) }}</b> peak
          <b>{{ fmt(summary.minTps, 1) }}</b> lowest TPS
          <b>{{ summary.peakPlayers ?? 0 }}</b> peak players
          <b>{{ summary.shieldMinutes ?? 0 }}</b> min under Lag Shield
        </div>
        <p v-if="!msptChart" class="cp-muted">Charts fill in as the server reports (one point a minute).</p>
        <div v-else class="cp-charts">
          <figure class="cp-chart wide">
            <figcaption>Tick time (MSPT) <span class="k gold">avg</span><span class="k red dash">peak</span><span class="k shield">Lag Shield active</span></figcaption>
            <svg :viewBox="`0 0 ${W} ${H + 16}`" preserveAspectRatio="none">
              <rect v-for="band in stageBand" :key="band.x" :x="band.x" :width="band.w" y="0" :height="H" class="cp-band" :class="'s' + band.stage" />
              <line v-if="msptChart.line != null" x1="0" :x2="W" :y1="msptChart.line" :y2="msptChart.line" class="cp-limit" />
              <path :d="msptChart.area" class="cp-area" />
              <path v-for="p in msptChart.paths" :key="p.key" :d="p.d" :stroke="p.color" :class="{ dash: p.dash }" class="cp-line" />
              <text v-for="tick in axis" :key="tick.x" :x="Math.min(W - 40, Math.max(0, tick.x - 20))" :y="H + 13" class="cp-axis">{{ tick.label }}</text>
            </svg>
          </figure>
          <figure v-for="item in [
            { title: 'TPS', chart: tpsChart },
            { title: 'Players', chart: playersChart },
            { title: 'Entities & chunks', chart: entitiesChart },
            { title: 'Heap memory (MB)', chart: memChart },
          ]" :key="item.title" class="cp-chart">
            <figcaption>{{ item.title }} <span v-for="p in item.chart?.paths || []" :key="p.key" class="k" :style="{ '--k': p.color }">{{ p.label }}</span></figcaption>
            <svg v-if="item.chart" :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none">
              <line v-if="item.chart.line != null" x1="0" :x2="W" :y1="item.chart.line" :y2="item.chart.line" class="cp-limit soft" />
              <path :d="item.chart.area" class="cp-area" />
              <path v-for="p in item.chart.paths" :key="p.key" :d="p.d" :stroke="p.color" :class="{ dash: p.dash }" class="cp-line" />
            </svg>
            <small class="cp-range-label" v-if="item.chart">{{ big(item.chart.min) }} – {{ big(item.chart.max) }}</small>
          </figure>
        </div>
      </div>

      <div class="cp-grid">
        <div class="cp-card">
          <h2>Worlds</h2>
          <table class="cp-table">
            <thead><tr><th>World</th><th>Players</th><th>Entities</th><th>Chunks</th><th>Density</th><th>View / sim</th></tr></thead>
            <tbody>
              <tr v-for="world in worlds" :key="world.n">
                <td>{{ world.n }}</td><td>{{ world.p }}</td><td>{{ big(world.e) }}</td><td>{{ big(world.c) }}</td>
                <td><div class="cp-bar small" :title="fmt(world.e / Math.max(1, world.c), 1) + ' entities per chunk'"><i :style="{ width: Math.round((world.e / Math.max(1, world.c)) / maxDensity * 100) + '%' }" /></div></td>
                <td>{{ world.vd }} / {{ world.sd }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="cp-card">
          <h2>Chunk pre-generator</h2>
          <template v-if="live.pregen">
            <p class="cp-muted">{{ live.pregen.world }} · {{ live.pregen.radius.toLocaleString() }} block radius{{ live.pregen.paused ? ' · paused while the server is busy' : '' }}</p>
            <div class="cp-bar big"><i :style="{ width: live.pregen.percent + '%' }" /><span>{{ live.pregen.percent }}%</span></div>
            <small class="cp-muted">{{ live.pregen.done.toLocaleString() }} / {{ live.pregen.total.toLocaleString() }} chunks · {{ live.pregen.generated.toLocaleString() }} newly generated</small>
            <div v-if="canManage" class="cp-actions"><button class="danger" :disabled="busy" @click="run('pregen_stop', {}, 'Stop the pre-generation? Progress is saved; starting the same world and radius resumes it.')">Stop</button></div>
          </template>
          <template v-else>
            <p class="cp-muted">Generate chunks ahead of time so players never wait on new terrain. It runs around the world border center, saves progress and pauses itself while MSPT is high.</p>
            <form v-if="canManage" class="cp-form" @submit.prevent="startPregen">
              <select v-model="pregenWorld" aria-label="World"><option v-for="world in live.worlds" :key="world.n" :value="world.n">{{ world.n }}</option></select>
              <input v-model.number="pregenRadius" type="number" min="16" max="100000" step="500" aria-label="Radius in blocks" />
              <span class="cp-muted">blocks</span>
              <button :disabled="busy || !pregenWorld || !live.performanceActions">Start</button>
            </form>
            <p v-else class="cp-muted">You need the “Run pre-gen &amp; performance actions” permission to start one.</p>
          </template>
        </div>

        <div class="cp-card">
          <h2>Optimizations</h2>
          <ul class="cp-features">
            <li v-for="feature in FEATURES" :key="feature.key" :class="{ on: live.features[feature.key] }">
              <i /><div><strong>{{ feature.name }}</strong><small>{{ feature.text }}</small></div>
            </li>
          </ul>
          <p class="cp-muted">{{ live.villagersThrottled }} villagers throttled · {{ live.loweredView }} players on a lowered view distance. Change these in <code>config/centurion-control.yml</code>, then <code>/ct reload</code>.</p>
        </div>

        <div class="cp-card">
          <h2>Redstone clocks</h2>
          <p v-if="!live.features.redstoneClocks" class="cp-muted">Clock detection is off.</p>
          <p v-else-if="!live.clocks.length" class="cp-muted">No fast clocks flagged right now.</p>
          <ul v-else class="cp-list"><li v-for="clock in live.clocks" :key="clock"><code>{{ clock }}</code></li></ul>
          <h2 class="cp-sub">Recent lag spikes</h2>
          <p v-if="!live.spikes.length" class="cp-muted">No sustained spikes recorded.</p>
          <ul v-else class="cp-list">
            <li v-for="spike in live.spikes" :key="spike.at"><span class="cp-badge" :class="msptTone(spike.peak)">{{ fmt(spike.peak) }} ms</span> for {{ spike.seconds }}s · {{ ago(spike.at) }}</li>
          </ul>
        </div>
      </div>

      <div v-if="canManage" class="cp-card">
        <div class="cp-head"><h2>Maintenance mode</h2>
          <span class="cp-badge" :class="maintenanceOn ? 'bad' : 'ok'">{{ maintenanceOn ? 'ON' : 'OFF' }}</span>
        </div>
        <p v-if="!live.licensed" class="cp-muted"><strong>Centurion's license is not active</strong>, so maintenance mode can't be started. Get a license at discord.gg/lumenstudios or lumenstudio.fyi.</p>
        <p v-if="maintenanceOn" class="cp-muted">{{ maintenanceLeft }}{{ live.maintenance.reason ? ' — ' + live.maintenance.reason : '' }}. Starting it again below replaces the current timer and reason.</p>
        <p v-else class="cp-muted">Kicks everyone except operators and the allowed list below, with a live countdown on the join screen. Leave the time blank to stay closed until you turn it off.</p>
        <form class="cp-form" @submit.prevent="startMaintenance">
          <input v-model="maintTime" placeholder="10m, 1h30m, 2d (optional)" maxlength="16" />
          <input v-model="maintReason" placeholder="Reason shown to players (optional)" maxlength="200" style="flex: 1; min-width: 180px" />
          <button :disabled="busy || !live.performanceActions || !live.licensed">{{ maintenanceOn ? 'Update' : 'Start' }}</button>
          <button v-if="maintenanceOn" type="button" class="danger" :disabled="busy || !live.performanceActions || !live.licensed" @click="stopMaintenance">Turn off</button>
        </form>
        <div class="cp-form" style="margin-top: 10px">
          <input v-model="maintPlayer" placeholder="Player name" maxlength="16" />
          <button type="button" :disabled="busy || !live.performanceActions || !live.licensed" @click="addMaintAllowed">Allow during maintenance</button>
          <button type="button" :disabled="busy || !live.performanceActions || !live.licensed" @click="removeMaintAllowed">Remove</button>
        </div>
        <small class="cp-muted">{{ live.maintenance.allowedCount }} player(s) individually allowed in right now.</small>
      </div>

      <div v-if="canManage" class="cp-card">
        <div class="cp-head"><h2>Quick actions</h2><small class="cp-muted" v-if="!live.performanceActions">Turned off on this server (<code>dashboard.remote-actions.performance</code>).</small></div>
        <div class="cp-actions">
          <button :disabled="busy || !live.performanceActions" @click="run('clear_items', {}, 'Remove ground items older than 5 minutes in every world?')">Clear old ground items</button>
          <button :disabled="busy || !live.performanceActions" @click="run('clear_projectiles', {}, 'Remove arrows and other projectiles older than 10 seconds (tridents are kept)?')">Clear stuck projectiles</button>
          <button :disabled="busy || !live.performanceActions" @click="run('gc_hint')">Ask for garbage collection</button>
        </div>
        <p v-if="notice" class="cp-notice">{{ notice }}</p>
        <table v-if="actions.length" class="cp-table log">
          <tbody>
            <tr v-for="item in actions" :key="item.id">
              <td>{{ ago(item.at) }}</td><td>{{ item.actor }}</td><td><code>{{ item.action }}</code></td>
              <td><span class="cp-badge" :class="item.status === 'done' ? 'ok' : item.status === 'failed' ? 'bad' : 'warn'">{{ item.status }}</span></td>
              <td>{{ item.result }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<style scoped>
.cp { --gold: #d4a017; --gold-2: #f3cf6b; --red: #c8102e; --crimson: #9b111e; display: grid; gap: 14px; }
.cp-card { padding: 16px 18px; border: 1px solid var(--vp-c-divider); border-radius: 14px; background: var(--vp-c-bg-soft); backdrop-filter: blur(8px); }
.cp-card h2 { margin: 0 0 10px; padding: 0; border: 0; font-size: 16px; color: var(--gold-2); letter-spacing: .02em; }
.cp-sub { margin-top: 16px !important; }
.cp-kicker { margin: 0 0 6px; color: var(--gold); font-size: 11px; letter-spacing: .14em; text-transform: uppercase; }
.cp-muted { color: var(--vp-c-text-3); font-size: 12px; }
.cp-error { color: #f87171; font-size: 13px; }
.cp-empty { text-align: center; padding: 36px 20px; }
.cp-top { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); gap: 14px; }
.cp-health { display: grid; grid-template-columns: 110px minmax(0, 1fr); align-items: center; gap: 16px; position: relative; }
.cp-ring { width: 110px; height: 110px; transform: rotate(-90deg); grid-row: 1; grid-column: 1; }
.cp-ring-bg { fill: none; stroke: rgb(255 255 255 / 8%); stroke-width: 9; }
.cp-ring-fg { fill: none; stroke: var(--gold); stroke-width: 9; stroke-linecap: round; transition: stroke-dashoffset .6s ease, stroke .3s; filter: drop-shadow(0 0 6px rgb(212 160 23 / 50%)); }
.cp-health.warn .cp-ring-fg { stroke: #f59e0b; } .cp-health.hot .cp-ring-fg { stroke: #ea580c; } .cp-health.bad .cp-ring-fg { stroke: var(--red); filter: drop-shadow(0 0 8px rgb(200 16 46 / 70%)); }
.cp-health-text { grid-row: 1; grid-column: 1; display: grid; place-items: center; text-align: center; }
.cp-health-text strong { font-size: 30px; line-height: 1; color: #fff; }
.cp-health-text span { font-size: 11px; color: var(--vp-c-text-2); }
.cp-health-meta p { margin: 0 0 6px; display: flex; gap: 6px; flex-wrap: wrap; }
.cp-health-meta small { color: var(--vp-c-text-3); font-size: 12px; }
.cp-spark { display: block; width: 100%; max-width: 260px; height: 42px; margin-top: 6px; }
.cp-spark path { fill: none; stroke: var(--gold); stroke-width: 1.6; }
.cp-badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgb(148 163 184 / 16%); color: var(--vp-c-text-2); }
.cp-badge.ok { background: rgb(212 160 23 / 18%); color: var(--gold-2); }
.cp-badge.warn { background: rgb(245 158 11 / 18%); color: #fbbf24; }
.cp-badge.hot { background: rgb(234 88 12 / 20%); color: #fb923c; }
.cp-badge.bad { background: rgb(200 16 46 / 25%); color: #fda4af; }
.cp-shield strong { display: block; font-size: 22px; color: #fff; margin: 6px 0 2px; }
.cp-shield p { margin: 0 0 6px; font-size: 13px; color: var(--vp-c-text-2); }
.cp-shield small { color: var(--vp-c-text-3); font-size: 12px; }
.cp-steps { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; }
.cp-steps i { height: 8px; border-radius: 4px; background: rgb(255 255 255 / 8%); }
.cp-steps i.on.ok { background: var(--gold); } .cp-steps i.on.warn { background: #f59e0b; } .cp-steps i.on.hot { background: #ea580c; } .cp-steps i.on.bad { background: var(--red); box-shadow: 0 0 10px var(--red); }
.cp-shield.bad { border-color: rgb(200 16 46 / 60%); box-shadow: 0 0 30px rgb(200 16 46 / 25%); }
.cp-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.cp-tile { position: relative; overflow: hidden; padding: 12px 14px; border: 1px solid var(--vp-c-divider); border-radius: 14px; background: var(--vp-c-bg-soft); }
.cp-tile::before { content: ''; position: absolute; inset: 0 0 auto; height: 2px; background: linear-gradient(90deg, var(--crimson), var(--gold), transparent); }
.cp-tile span { display: block; color: var(--vp-c-text-3); font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
.cp-tile strong { display: block; margin: 2px 0; font-size: 24px; color: #fff; }
.cp-tile strong em { font-size: 13px; font-style: normal; color: var(--vp-c-text-3); }
.cp-tile small { color: var(--vp-c-text-3); font-size: 11px; }
.cp-tile.ok strong { color: var(--gold-2); } .cp-tile.warn strong { color: #fbbf24; } .cp-tile.hot strong { color: #fb923c; }
.cp-tile.bad { border-color: rgb(200 16 46 / 60%); } .cp-tile.bad strong { color: #fda4af; }
.cp-bar { position: relative; height: 6px; margin: 6px 0 4px; border-radius: 4px; background: rgb(255 255 255 / 8%); overflow: hidden; }
.cp-bar i { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: linear-gradient(90deg, var(--crimson), var(--red), var(--gold)); transition: width .5s; }
.cp-bar.small { width: 90px; margin: 0; }
.cp-bar.big { height: 22px; margin: 10px 0 6px; }
.cp-bar.big span { position: absolute; inset: 0; display: grid; place-items: center; font-size: 12px; font-weight: 700; color: #fff; text-shadow: 0 1px 2px #000; }
.cp-maint-banner { border-color: rgb(200 16 46 / 55%); background: linear-gradient(100deg, rgb(155 17 30 / 30%), rgb(90 8 16 / 12%)); }
.cp-maint-banner strong { display: block; font-size: 17px; color: #fff; margin: 2px 0 4px; }
.cp-maint-banner p { margin: 0 0 4px; font-size: 13px; color: var(--vp-c-text-2); }
.cp-maint-banner small { color: var(--vp-c-text-3); font-size: 12px; }
.cp-advice ul { margin: 0; padding-left: 18px; display: grid; gap: 6px; font-size: 13px; color: var(--vp-c-text-2); }
.cp-advice { border-color: rgb(212 160 23 / 40%); background: linear-gradient(100deg, rgb(155 17 30 / 22%), rgb(212 160 23 / 6%)); }
.cp-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.cp-head h2 { margin: 0; }
.cp-range { display: flex; gap: 4px; }
.cp-range button { padding: 4px 10px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: transparent; color: var(--vp-c-text-2); font: inherit; font-size: 12px; cursor: pointer; }
.cp-range button.on { border-color: var(--gold); background: rgb(212 160 23 / 16%); color: var(--gold-2); }
.cp-summary { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-bottom: 12px; font-size: 12px; color: var(--vp-c-text-3); }
.cp-summary span { color: var(--gold); text-transform: uppercase; letter-spacing: .1em; font-size: 11px; }
.cp-summary b { color: #fff; font-size: 14px; }
.cp-charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.cp-chart { position: relative; margin: 0; padding: 10px 12px 8px; border: 1px solid rgb(255 255 255 / 6%); border-radius: 12px; background: rgb(10 2 4 / 45%); }
.cp-chart.wide { grid-column: 1 / -1; }
.cp-chart figcaption { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 6px; font-size: 12px; color: var(--vp-c-text-2); }
.cp-chart svg { display: block; width: 100%; height: 150px; overflow: visible; }
.cp-chart.wide svg { height: 190px; }
.k { display: inline-flex; align-items: center; gap: 5px; color: var(--vp-c-text-3); font-size: 11px; }
.k::before { content: ''; width: 14px; height: 3px; border-radius: 2px; background: var(--k, var(--gold)); }
.k.gold { --k: #d4a017; } .k.red { --k: #c8102e; } .k.shield::before { height: 10px; background: rgb(200 16 46 / 28%); }
.cp-line { fill: none; stroke-width: 2; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
.cp-line.dash { stroke-dasharray: 5 4; opacity: .75; }
.cp-area { fill: rgb(212 160 23 / 8%); stroke: none; }
.cp-limit { stroke: rgb(200 16 46 / 70%); stroke-dasharray: 3 4; vector-effect: non-scaling-stroke; }
.cp-limit.soft { stroke: rgb(212 160 23 / 35%); }
.cp-band.s1 { fill: rgb(245 158 11 / 10%); } .cp-band.s2 { fill: rgb(234 88 12 / 16%); } .cp-band.s3 { fill: rgb(200 16 46 / 26%); }
.cp-axis { fill: var(--vp-c-text-3); font-size: 11px; }
.cp-range-label { position: absolute; right: 12px; top: 10px; font-size: 10px; color: var(--vp-c-text-3); }
.cp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.cp-table { width: 100%; border-collapse: collapse; font-size: 13px; display: table; margin: 0; }
.cp-table th { text-align: left; color: var(--vp-c-text-3); font-weight: 500; font-size: 11px; text-transform: uppercase; letter-spacing: .06em; padding: 4px 8px; border: 0; background: none; }
.cp-table td { padding: 7px 8px; border: 0; border-top: 1px solid var(--vp-c-divider); }
.cp-table tr { background: none !important; border: 0; }
.cp-table.log { margin-top: 12px; font-size: 12px; }
.cp-features { list-style: none; margin: 0 0 10px; padding: 0; display: grid; gap: 8px; }
.cp-features li { display: flex; gap: 10px; align-items: flex-start; opacity: .55; }
.cp-features li.on { opacity: 1; }
.cp-features i { flex: none; width: 10px; height: 10px; margin-top: 4px; border-radius: 50%; background: #475569; }
.cp-features li.on i { background: var(--gold); box-shadow: 0 0 8px rgb(212 160 23 / 70%); }
.cp-features strong { display: block; font-size: 13px; color: #fff; }
.cp-features small { color: var(--vp-c-text-3); font-size: 12px; }
.cp-list { margin: 0; padding: 0; list-style: none; display: grid; gap: 6px; font-size: 13px; }
.cp-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 10px; }
.cp-form input { width: 110px; }
.cp-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
.cp-actions button, .cp-form button { padding: 7px 14px; border: 1px solid var(--gold); border-radius: 9px; background: linear-gradient(180deg, rgb(155 17 30 / 55%), rgb(90 8 16 / 55%)); color: var(--gold-2); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; transition: box-shadow .15s, transform .15s; }
.cp-actions button:hover:not(:disabled), .cp-form button:hover:not(:disabled) { box-shadow: 0 0 16px rgb(212 160 23 / 35%); transform: translateY(-1px); }
.cp-actions button:disabled, .cp-form button:disabled { opacity: .45; cursor: not-allowed; }
.cp-actions button.danger { border-color: var(--red); color: #fda4af; }
.cp-notice { margin: 10px 0 0; font-size: 13px; color: var(--gold-2); }
@media (max-width: 900px) { .cp-top, .cp-grid, .cp-charts { grid-template-columns: 1fr; } }
</style>
