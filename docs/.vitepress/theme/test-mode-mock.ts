// ---------------------------------------------------------------------------
// Test mode for the Centurion dashboard: a fully client-side fake server.
// Everything here runs with no network call and no license/sign-in needed.
// It's wired in through setMockHandler() in licensing-api.ts, so every tab
// of PluginDashboard.vue (and the PdStaff/PdModules/PdBanWave sub-views it
// uses) keeps working exactly as it does against a real server — only the
// HTTP layer is swapped out underneath them.
//
// Deliberately NOT simulated: "Follow cam" (true third-person 3D follow)
// and "Teleport & spectate" both require an actual connected Minecraft
// client, so those stay hidden/disabled in test mode.
// ---------------------------------------------------------------------------
import { setMockHandler } from './licensing-api'

export const TEST_SERVER_ID = 'test-mode'

const NAMES = ['NightHawk22', 'PixelPanda', 'Grimstone', 'CraftyFox', 'Wither_King', 'EchoBlade', 'MossyOak', 'RubyRogue']
const CHECKS = ['Killaura', 'Reach', 'Speed', 'Scaffold', 'Fastbreak', 'NoFall', 'AutoClicker', 'Xray']
const ALL_PERMS = [
  'map.view', 'alerts.view', 'incidents.view', 'ai.use', 'inventory.view', 'inventory.edit', 'players.kick', 'players.message',
  'players.mute', 'players.ban', 'command.run', 'profiles.view', 'notes.manage', 'analytics.view', 'reports.view', 'reports.manage',
  'perf.view', 'perf.manage', 'banwave.view', 'banwave.manage', 'modules.view', 'modules.edit', 'servers.manage', 'trusted.manage',
]
const BLOCK_NAMES = ['GRASS_BLOCK', 'DIRT', 'STONE', 'SAND', 'WATER', 'GRAVEL', 'COBBLESTONE', 'OAK_LOG', 'OAK_LEAVES']

const rand = (min: number, max: number) => min + Math.random() * (max - min)
const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)]
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
function uid(seed: string) {
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  const hex = (h >>> 0).toString(16).padStart(8, '0')
  return `${hex}-0000-4000-8000-${hex}0000`
}

type State = ReturnType<typeof freshState>
let state: State | null = null

function freshState() {
  const players = NAMES.map((name, i) => ({
    u: uid(name), n: name, w: i === NAMES.length - 1 ? 'world_nether' : 'world',
    x: Math.round(rand(-300, 300)), y: 64 + Math.round(rand(-4, 20)), z: Math.round(rand(-300, 300)),
    yaw: Math.round(rand(0, 360)), pitch: 0, hp: Math.round(rand(10, 20)),
    item: pick(['DIAMOND_SWORD', 'NETHERITE_AXE', 'BOW', 'AIR', 'CROSSBOW', 'SHIELD']),
    ping: Math.round(rand(20, 140)), gm: 'SURVIVAL', risk: i < 2 ? Math.round(rand(35, 72)) : Math.round(rand(0, 18)), fl: 0,
  }))

  const alertCount = 7
  const alerts = Array.from({ length: alertCount }, (_, i) => {
    const player = pick(players)
    const check = pick(CHECKS)
    return {
      id: `alert-${i}`, playerUuid: player.u, player: player.n, check,
      points: Math.round(rand(2, 12)), detail: `${check} flagged (simulated, confidence ${Math.round(rand(55, 97))}%)`,
      at: Date.now() - i * 240000 - Math.round(rand(0, 90000)),
      incidentId: i < 3 ? `inc-${i}` : undefined, world: player.w, x: player.x, y: player.y, z: player.z,
    }
  })

  const incidentRows = [0, 1, 2].map(i => {
    const alert = alerts.find(a => a.incidentId === `inc-${i}`)!
    return { id: `inc-${i}`, playerUuid: alert.playerUuid, player: alert.player, check: alert.check, points: alert.points, detail: alert.detail, at: alert.at, hasAi: i === 0 }
  })

  const trusted = [
    { id: 't-1', name: 'YourModName', perms: ['map.view', 'alerts.view', 'incidents.view', 'profiles.view'], role: 'preset-moderator', expiresAt: null, lastSeen: Date.now() - 1800000 },
  ]

  return {
    players, alerts, mapAlerts: alerts.filter(a => Date.now() - a.at < 30 * 60000),
    incidentRows,
    incidents: new Map<string, any>(),
    actions: [] as any[],
    actionSeq: 0,
    chunkStore: new Map<string, Map<string, any>>(),
    search: [
      { uuid: players[0].u, name: players[0].n, watched: true, risk7: 61 },
      { uuid: players[1].u, name: players[1].n, watched: false, risk7: 44 },
      { uuid: players[2].u, name: players[2].n, watched: false, risk7: 9 },
    ],
    watchlist: [{ uuid: players[0].u, name: players[0].n, reason: 'Repeated killaura flags' }],
    profiles: new Map<string, any>(),
    mcName: '',
    trusted,
    roles: {
      presets: [{ id: 'preset-moderator', name: 'Moderator', perms: ['map.view', 'alerts.view', 'incidents.view', 'profiles.view', 'players.kick'] }, { id: 'preset-admin', name: 'Admin', perms: ALL_PERMS }],
      custom: [{ id: 'custom-helper', name: 'Helper', perms: ['map.view', 'alerts.view'] }],
      permissions: ALL_PERMS,
    },
    reports: [
      { id: 'rep-1', target: { uuid: players[0].u, name: players[0].n }, reporter: { uuid: players[2].u, name: players[2].n }, category: 'cheating', status: 'open', reason: 'Saw them killaura in the PvP arena, way too fast.', risk: 61, alerts24h: 4, totalReports: 2, watched: true, world: 'world', x: players[0].x, y: players[0].y, z: players[0].z, at: Date.now() - 1800000, note: '', handler: '' },
      { id: 'rep-2', target: { uuid: players[3].u, name: players[3].n }, reporter: { uuid: players[4].u, name: players[4].n }, category: 'griefing', status: 'investigating', reason: 'Blew up my base spawners with TNT.', risk: 12, alerts24h: 0, totalReports: 1, watched: false, world: 'world', x: players[3].x, y: players[3].y, z: players[3].z, at: Date.now() - 7200000, note: 'Checking logs', handler: 'YourModName' },
    ],
    modulesSnapshot: {
      remoteEditing: true,
      modules: [
        { id: 'antixray', enabled: true, supported: true, punishment: 'alert', points: 5, alertStaff: true, settings: [{ key: 'sensitivity', label: 'Sensitivity', type: 'int', value: 5, min: 1, max: 10 }], adaptive: { reviewed: 14, falsePositives: 1 } },
        { id: 'antikillaura', enabled: true, supported: true, punishment: 'banwave', points: 10, alertStaff: true, settings: [] },
        { id: 'antireach', enabled: true, supported: true, punishment: 'warn', points: 4, alertStaff: true, settings: [] },
        { id: 'antispeed', enabled: true, supported: true, punishment: 'kick', points: 6, alertStaff: false, settings: [] },
        { id: 'antifly', enabled: false, supported: true, punishment: 'alert', points: 5, alertStaff: true, settings: [] },
        { id: 'antiscaffold', enabled: true, supported: true, punishment: 'alert', points: 3, alertStaff: true, settings: [] },
        { id: 'antipacket', enabled: true, supported: true, punishment: 'kick', points: 8, alertStaff: true, settings: [] },
      ],
      detectors: { antikillaura: [{ name: 'rotation-snap', enabled: true }, { name: 'hit-timing', enabled: true }, { name: 'multi-aura', enabled: false }] },
      ores: {
        enabled: true, windowSeconds: 30, thresholdWeight: 40, cooldownSeconds: 600,
        known: ['diamond_ore', 'deepslate_diamond_ore', 'ancient_debris', 'emerald_ore', 'gold_ore', 'nether_gold_ore'],
        list: [{ name: 'diamond_ore', enabled: true, weight: 10 }, { name: 'deepslate_diamond_ore', enabled: true, weight: 10 }, { name: 'ancient_debris', enabled: true, weight: 20 }],
        decoyOres: ['diamond_ore', 'emerald_ore'], decoyNetherOres: ['ancient_debris'],
      },
    },
    banwaveSnapshot: {
      remoteEditing: true, minQueue: 3, scheduleEnabled: true, intervalHours: 24, nextRunAt: Date.now() + 5 * 3600000, countdownEndsAt: 0,
      queue: [
        { uuid: players[0].u, name: players[0].n, reason: 'Killaura', at: Date.now() - 600000, by: 'AutoDetect', source: 'auto' },
        { uuid: players[1].u, name: players[1].n, reason: 'Reach', at: Date.now() - 1800000, by: 'AutoDetect', source: 'auto' },
      ],
      history: [{ at: Date.now() - 86400000, count: 4, by: 'AutoDetect', names: ['Grimstone', 'CraftyFox', 'Wither_King', 'EchoBlade'] }],
    },
    summaries: { daily: null, weekly: null, click: null, clickReadyAt: 0, serverTime: Date.now() },
    startedAt: Date.now(),
  }
}

function genInventory() {
  return [
    [0, 'DIAMOND_SWORD', 1], [1, 'BOW', 1], [9, 'COOKED_BEEF', 12],
    [36, 'DIAMOND_BOOTS', 1], [37, 'DIAMOND_LEGGINGS', 1], [38, 'DIAMOND_CHESTPLATE', 1], [39, 'DIAMOND_HELMET', 1], [40, 'SHIELD', 1],
  ]
}

function stepPlayers() {
  if (!state) return
  for (const p of state.players) {
    p.x += rand(-2.2, 2.2); p.z += rand(-2.2, 2.2)
    p.yaw = (p.yaw + rand(-22, 22) + 360) % 360
    p.hp = clamp(p.hp + rand(-0.3, 0.3), 1, 20)
    p.ping = Math.round(clamp(p.ping + rand(-5, 5), 15, 220))
  }
}

export function testModeServer() {
  return currentServer()
}

function currentServer() {
  return {
    id: TEST_SERVER_ID, name: 'Test Server (simulated)', online: true, lastSeenAt: Date.now(),
    players: state!.players.length, tps: 19.8, pluginVersion: 'test', minecraftVersion: 'test', tokenHint: '----', owner: true,
    perms: ALL_PERMS.filter(p => p !== 'players.spectate'),
  }
}

// ---- terrain (shared shape with the real /chunks endpoint) ----
function chunkKey(world: string, cx: number, cz: number) { return `${world}|${cx}|${cz}` }
function genChunk(world: string, cx: number, cz: number) {
  const seed = chunkKey(world, cx, cz)
  let h = 2166136261
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619) }
  const noise = (i: number) => { const v = Math.sin((h + i) * 12.9898) * 43758.5453; return v - Math.floor(v) }
  const m: string[] = world === 'world_nether' ? ['NETHERRACK', 'LAVA', 'GRAVEL'] : BLOCK_NAMES
  const hArr: number[] = [], cArr: number[] = [], dArr: number[] = []
  for (let i = 0; i < 64; i++) {
    const n = noise(i)
    hArr.push(Math.round(62 + n * 10))
    const isWater = world !== 'world_nether' && n < 0.12
    cArr.push(isWater ? m.indexOf('WATER') : Math.floor(n * (m.length - (world === 'world_nether' ? 0 : 1))))
    dArr.push(isWater ? 1 : 0)
  }
  if (!cArr.every(i => i >= 0)) for (let i = 0; i < cArr.length; i++) if (cArr[i] < 0) cArr[i] = 0
  return { cx, cz, m, h: hArr, c: cArr, d: dArr }
}
function genChunks(world: string, minX: number, maxX: number, minZ: number, maxZ: number) {
  const chunks = []
  for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) chunks.push(genChunk(world, cx, cz))
  return chunks
}

function buildIncident(id: string) {
  if (state!.incidents.has(id)) return state!.incidents.get(id)
  const row = state!.incidentRows.find(r => r.id === id) || state!.incidentRows[0]
  const frames: number[][] = []
  let x = 0, y = 68, z = 0, yaw = 0
  for (let t = 0; t <= 6000; t += 200) {
    x += rand(-0.7, 0.7); z += rand(-0.7, 0.7); yaw = (yaw + rand(-28, 28) + 360) % 360
    frames.push([t, Math.round(x * 100) / 100, y, Math.round(z * 100) / 100, Math.round(yaw * 10) / 10, 0])
  }
  const events = [[2200, 'hit', 4.1], [3400, 'hit', 2.3], [4800, 'hit', 3.6]]
  const incident = { ...row, world: 'world', frames, events, ai: row.hasAi ? 'Simulated analysis: consistent snap-aim and hit timing beyond human reaction variance; the pattern matches known Killaura signatures.' : null }
  state!.incidents.set(id, incident)
  return incident
}

function buildProfile(uuid: string) {
  if (state!.profiles.has(uuid)) return state!.profiles.get(uuid)
  const player = state!.players.find(p => p.u === uuid)
  const name = player?.n || state!.search.find(s => s.uuid === uuid)?.name || 'Unknown'
  const profile = {
    player: { uuid, name, firstSeen: Date.now() - 60 * 86400000, lastSeen: Date.now() - Math.round(rand(0, 600000)), playtime: Math.round(rand(30, 400)) * 3600 },
    checks: CHECKS.slice(0, 3).map(c => ({ c, n: Math.round(rand(1, 9)), pts: Math.round(rand(2, 10)) })),
    notes: [] as any[],
    watch: state!.watchlist.find(w => w.uuid === uuid) ? { reason: state!.watchlist.find(w => w.uuid === uuid)!.reason } : null,
    punishments: [{ kind: 'warn', actor: 'AutoDetect', at: Date.now() - 86400000, status: 'done', result: 'applied' }],
    alerts: state!.alerts.filter(a => a.playerUuid === uuid).map(a => ({ id: a.id, check: a.check, points: a.points, detail: a.detail, at: a.at })),
  }
  state!.profiles.set(uuid, profile)
  return profile
}

function logAction(body: Record<string, any>) {
  state!.actionSeq += 1
  const entry = {
    id: `act-${state!.actionSeq}`, kind: body.kind || 'command', payload: body, status: 'done',
    result: body.kind === 'console' ? `Ran "/${String(body.command || '').replace(/^\//, '')}" (simulated).` : 'Done (simulated).',
    actor: 'You (test mode)', at: Date.now(),
  }
  state!.actions = [entry, ...state!.actions].slice(0, 20)
}

const FAKE_SUMMARY = (kind: string) => ({
  text: kind === 'daily'
    ? 'Quiet day overall. One Killaura flag stood out (NightHawk22, 61 risk) and has an incident replay ready. No reports came in.'
    : kind === 'weekly'
      ? 'Alerts trended slightly up this week, mostly Reach and Speed flags. The ban wave queue caught 4 repeat offenders on Tuesday.'
      : 'In the last 24 hours: 7 alerts across 2 players, 1 open report, and server health stayed steady (avg 19.6 TPS).',
  at: Date.now(),
})

export function installTestModeMock(api: string) {
  state = freshState()
  const BASE = `${api}/servers/${TEST_SERVER_ID}`
  const reBase = (suffix: string) => new RegExp(`^${esc(BASE)}${suffix}$`)
  const reApi = (suffix: string) => new RegExp(`^${esc(api)}${suffix}$`)

  setMockHandler((path: string, init: RequestInit) => {
    const method = (init.method || 'GET').toUpperCase()
    const [p, qs] = path.split('?')
    const q = new URLSearchParams(qs || '')
    const body = () => { try { return init.body ? JSON.parse(init.body as string) : {} } catch { return {} } }
    const s = state!

    if (p === `${BASE}/live`) { stepPlayers(); return { server: currentServer(), players: s.players, inventory: q.get('watch') ? genInventory() : null } }
    if (p === `${BASE}/alerts`) return { alerts: s.alerts }
    if (p === `${BASE}/incidents`) return { incidents: s.incidentRows }
    let m = p.match(reBase('/incidents/([^/]+)/explain'))
    if (m) return { text: 'Simulated AI: consistent snap-aim and inhuman hit timing; matches known Killaura signatures.' }
    m = p.match(reBase('/incidents/([^/]+)'))
    if (m) return { incident: buildIncident(m[1]) }
    if (p === `${BASE}/commands` && method === 'GET') return { commands: s.actions }
    if (p === `${BASE}/commands` && method === 'POST') { logAction(body()); return { ok: true } }
    if (p === `${BASE}/chunks`) {
      const world = q.get('world') || 'world'
      return { chunks: genChunks(world, Number(q.get('minx')), Number(q.get('maxx')), Number(q.get('minz')), Number(q.get('maxz'))) }
    }
    if (p === `${BASE}/players`) {
      const query = (q.get('q') || '').toLowerCase()
      return { players: s.search.filter(item => !query || item.name.toLowerCase().includes(query)) }
    }
    if (p === `${BASE}/watchlist`) return { watchlist: s.watchlist }
    m = p.match(reBase('/players/([^/]+)/notes/([^/]+)'))
    if (m && method === 'DELETE') { const prof = buildProfile(m[1]); prof.notes = prof.notes.filter((n: any) => n.id !== m![2]); return { ok: true } }
    m = p.match(reBase('/players/([^/]+)/notes'))
    if (m && method === 'POST') { const prof = buildProfile(m[1]); prof.notes = [{ id: `note-${Date.now()}`, text: body().text, author: 'You (test mode)', at: Date.now() }, ...prof.notes]; return { ok: true } }
    m = p.match(reBase('/players/([^/]+)/watch'))
    if (m) {
      const prof = buildProfile(m[1])
      if (method === 'DELETE') { prof.watch = null; s.watchlist = s.watchlist.filter(w => w.uuid !== m![1]) }
      else { prof.watch = { reason: body().reason || '' }; if (!s.watchlist.some(w => w.uuid === m![1])) s.watchlist = [...s.watchlist, { uuid: m![1], name: prof.player.name, reason: body().reason || '' }] }
      return { ok: true }
    }
    m = p.match(reBase('/players/([^/]+)'))
    if (m && method === 'GET') return buildProfile(m[1])
    if (p === `${BASE}/heatmap`) {
      const bins = []
      for (let cx = -6; cx <= 6; cx++) for (let cz = -6; cz <= 6; cz++) if (Math.random() < 0.35) bins.push({ world: 'world', cx, cz, pts: Math.round(rand(1, 40)) })
      return { bins }
    }
    if (p === `${BASE}/trends`) {
      const days = Number(q.get('days')) || 7
      return {
        series: Array.from({ length: days }, (_, i) => ({ day: new Date(Date.now() - (days - 1 - i) * 86400000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), alerts: Math.round(rand(2, 20)), incidents: Math.round(rand(0, 5)) })),
        checks: CHECKS.slice(0, 5).map(check => ({ check, n: Math.round(rand(2, 30)) })),
        players: s.players.slice(0, 5).map(pl => ({ uuid: pl.u, name: pl.n, pts: Math.round(rand(2, 60)) })),
      }
    }
    if (p === `${BASE}/health`) {
      const hours = Number(q.get('hours')) || 24
      const points = Array.from({ length: Math.min(120, hours * 2) }, () => ({ tps: Math.round(clamp(rand(17.5, 20), 0, 20) * 100) / 100 }))
      const tpsValues = points.map(pt => pt.tps)
      return { points, summary: { avg: Math.round((tpsValues.reduce((a, b) => a + b, 0) / tpsValues.length) * 100) / 100, min: Math.min(...tpsValues), peakPlayers: s.players.length } }
    }
    if (p === `${BASE}/summaries`) return s.summaries
    if (p === `${BASE}/summary`) {
      const kind = body().kind
      s.summaries = { ...s.summaries, [kind]: FAKE_SUMMARY(kind), ...(kind === 'click' ? { clickReadyAt: Date.now() + 3600000 } : {}) }
      return { ok: true }
    }
    if (p === `${BASE}/reports`) {
      const status = q.get('status')
      const counts: Record<string, number> = { open: 0, investigating: 0, resolved: 0, dismissed: 0 }
      for (const r of s.reports) counts[r.status] = (counts[r.status] || 0) + 1
      return { reports: status ? s.reports.filter(r => r.status === status) : s.reports, counts }
    }
    m = p.match(reBase('/reports/([^/]+)'))
    if (m && method === 'PUT') {
      const report = s.reports.find(r => r.id === m![1])
      if (report) { report.status = body().status; report.note = body().note || ''; if (body().note) report.handler = 'You (test mode)' }
      return { ok: true }
    }
    if (p === `${BASE}/modules` && method === 'GET') return { snapshot: s.modulesSnapshot, updatedAt: Date.now() }
    if (p === `${BASE}/modules/action`) { applyModuleAction(s.modulesSnapshot, body()); return { ok: true } }
    if (p === `${BASE}/banwave` && method === 'GET') return { snapshot: s.banwaveSnapshot, updatedAt: Date.now() }
    if (p === `${BASE}/banwave/action`) { applyBanwaveAction(s.banwaveSnapshot, body()); return { ok: true } }

    // root-level (not tied to a specific server id)
    if (p === `${api}/roles`) return s.roles
    if (p === `${api}/overview`) return { servers: [{ id: TEST_SERVER_ID, name: 'Test Server (simulated)', online: true, owner: true, players: s.players.length, tps: 19.8, alerts24h: s.alerts.length, incidents24h: s.incidentRows.length, reportsOpen: s.reports.filter(r => r.status === 'open').length }] }
    if (p === `${api}/mclink` && method === 'GET') return { name: s.mcName }
    if (p === `${api}/mclink` && method === 'PUT') { s.mcName = body().name || ''; return { name: s.mcName } }
    if (p === `${api}/trusted` && method === 'GET') return { permissions: ALL_PERMS, trusted: s.trusted }
    if (p === `${api}/trusted` && method === 'POST') { s.trusted = [...s.trusted, { id: `t-${Date.now()}`, name: body().username, perms: ['map.view'], role: '', expiresAt: null, lastSeen: Date.now() }]; return { ok: true } }
    m = p.match(reApi('/trusted/([^/]+)'))
    if (m && method === 'PUT') {
      const user = s.trusted.find(u => u.id === m![1])
      if (user) {
        if (body().role !== undefined) { user.role = body().role; const preset = [...s.roles.presets, ...s.roles.custom].find(r => r.id === body().role); if (preset) user.perms = preset.perms }
        if (body().perms) user.perms = body().perms
        if (body().expiresInDays !== undefined) user.expiresAt = body().expiresInDays == null ? null : Date.now() + body().expiresInDays * 86400000
      }
      return { perms: user?.perms || [], expiresAt: user?.expiresAt ?? null }
    }
    if (m && method === 'DELETE') { s.trusted = s.trusted.filter(u => u.id !== m![1]); return { ok: true } }

    return undefined
  })
}

function applyModuleAction(snapshot: any, action: Record<string, any>) {
  const findModule = (id: string) => snapshot.modules.find((mod: any) => mod.id === id)
  if (action.kind === 'module_set') {
    const mod = findModule(action.module)
    if (!mod) return
    if (action.enabled !== undefined) mod.enabled = action.enabled
    if (action.punishment !== undefined) mod.punishment = action.punishment
    if (action.points !== undefined) mod.points = action.points
    if (action.alertStaff !== undefined) mod.alertStaff = action.alertStaff
  } else if (action.kind === 'setting_set') {
    const mod = findModule(action.module)
    const setting = mod?.settings.find((item: any) => item.key === action.key)
    if (setting) setting.value = action.value
  } else if (action.kind === 'detector_set') {
    for (const list of Object.values(snapshot.detectors) as any[]) { const item = list.find((d: any) => d.name === action.name); if (item) item.enabled = action.enabled }
  } else if (action.kind === 'ore_set') {
    const ores = snapshot.ores
    if (action.remove) { ores.list = ores.list.filter((o: any) => o.name !== action.name); return }
    const existing = ores.list.find((o: any) => o.name === action.name)
    if (existing) Object.assign(existing, action)
    else ores.list.push({ name: action.name, enabled: action.enabled ?? true, weight: action.weight ?? 5 })
  } else if (action.kind === 'ore_option') {
    const ores = snapshot.ores
    if (action.key === 'enabled') ores.enabled = action.value
    if (action.key === 'window-seconds') ores.windowSeconds = action.value
    if (action.key === 'threshold-weight') ores.thresholdWeight = action.value
    if (action.key === 'cooldown-seconds') ores.cooldownSeconds = action.value
  } else if (action.kind === 'decoy_ores') {
    if (action.nether) snapshot.ores.decoyNetherOres = action.names
    else snapshot.ores.decoyOres = action.names
  }
}

function applyBanwaveAction(snapshot: any, action: Record<string, any>) {
  if (action.kind === 'banwave_add') snapshot.queue = [...snapshot.queue, { uuid: action.player || `fake-${Date.now()}`, name: action.name || action.player, reason: action.reason || 'Cheating', at: Date.now(), by: 'You (test mode)', source: 'manual' }]
  else if (action.kind === 'banwave_remove') snapshot.queue = snapshot.queue.filter((item: any) => item.uuid !== action.player)
  else if (action.kind === 'banwave_run') { snapshot.history = [{ at: Date.now(), count: snapshot.queue.length, by: 'You (test mode)', names: snapshot.queue.map((item: any) => item.name) }, ...snapshot.history]; snapshot.queue = []; snapshot.countdownEndsAt = 0 }
  else if (action.kind === 'banwave_cancel') snapshot.countdownEndsAt = 0
  else if (action.kind === 'banwave_clear') snapshot.queue = []
  else if (action.kind === 'banwave_schedule') { snapshot.scheduleEnabled = action.enabled; snapshot.intervalHours = action.hours; snapshot.nextRunAt = Date.now() + action.hours * 3600000 }
}

export function uninstallTestModeMock() {
  setMockHandler(null)
  state = null
}
