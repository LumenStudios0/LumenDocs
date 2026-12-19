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
// Smooth rolling hills with ponds and trees, 16x16 cells per chunk like the real plugin sends.
function groundAt(world: string, x: number, z: number) {
  if (world === 'world_nether') return 40 + Math.round(3 * Math.sin(x / 5) + 2 * Math.cos(z / 4))
  return 64 + Math.round(2.4 * Math.sin(x / 9) + 1.8 * Math.cos(z / 7) + 0.9 * Math.sin((x + z) / 4.5))
}
const pondAt = (x: number, z: number) => Math.sin(x / 23) * Math.cos(z / 19)
const treeAt = (x: number, z: number) => ((x * 31 + z * 17) % 149 + 149) % 149 === 0
function genChunk(world: string, cx: number, cz: number) {
  const nether = world === 'world_nether'
  const m: string[] = nether ? ['NETHERRACK', 'LAVA', 'GRAVEL'] : ['GRASS_BLOCK', 'OAK_LEAVES', 'WATER', 'SAND', 'STONE']
  const hArr: number[] = [], cArr: number[] = [], dArr: number[] = [], chArr: number[] = [], ccArr: number[] = []
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    const x = cx * 16 + i, z = cz * 16 + j
    let top = groundAt(world, x, z), kind = 0, depth = 0
    const pond = pondAt(x, z)
    if (nether) kind = (x * 7 + z * 13) % 17 === 0 ? 2 : 0
    else if (pond > 0.72) { kind = 2; top = 63; depth = 2 }
    else if (pond > 0.6) kind = 3
    else if (top >= 67 && (x * 7 + z * 3) % 9 === 0) kind = 4
    hArr.push(top); cArr.push(kind); dArr.push(depth)
    const tree = !nether && kind === 0 && treeAt(x, z)
    const leafy = !nether && kind === 0 && [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]
      .some(([a, b]) => treeAt(x + a, z + b))
    chArr.push(tree ? top + 6 : leafy ? top + 5 : top); ccArr.push(leafy ? 1 : kind)
  }
  return nether ? { cx, cz, m, h: hArr, c: cArr, d: dArr } : { cx, cz, m, h: hArr, c: cArr, d: dArr, ch: chArr, cc: ccArr }
}
function genChunks(world: string, minX: number, maxX: number, minZ: number, maxZ: number) {
  const chunks = []
  for (let cz = minZ; cz <= maxZ; cz++) for (let cx = minX; cx <= maxX; cx++) chunks.push(genChunk(world, cx, cz))
  return chunks
}

// The exact blocks around a flag, like the plugin's world capture: a palette of block states and one index per
// block (y, then z, then x). Rolling grass with flowers, trees, a pond, a small house, a path and lights.
function genVolume(world: string, cx: number, cz: number, route: { x0: number, x1: number, z0: number, z1: number }) {
  const W = 81, H = 30, D = 81, x0 = cx - 40, y0 = 50, z0 = cz - 40
  const palette = ['minecraft:air']
  const ids = new Map<string, number>([['minecraft:air', 0]])
  const id = (state: string) => { let n = ids.get(state); if (n == null) { n = palette.length; palette.push(state); ids.set(state, n) } return n }
  const grid = new Uint16Array(W * H * D)
  const set = (x: number, y: number, z: number, state: string) => {
    const lx = x - x0, ly = y - y0, lz = z - z0
    if (lx < 0 || ly < 0 || lz < 0 || lx >= W || ly >= H || lz >= D) return
    grid[(ly * D + lz) * W + lx] = id(state)
  }
  const get = (x: number, y: number, z: number) => palette[grid[((y - y0) * D + (z - z0)) * W + (x - x0)]] || 'minecraft:air'
  const rand = (x: number, z: number, salt = 0) => { let h = (x * 374761393 + z * 668265263 + salt * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
  const nearRoute = (x: number, z: number, pad: number) => x > route.x0 - pad && x < route.x1 + pad && z > route.z0 - pad && z < route.z1 + pad
  const leaves = (kind: string) => `minecraft:${kind}_leaves[distance=1,persistent=false,waterlogged=false]`
  // ground
  for (let z = z0; z < z0 + D; z++) for (let x = x0; x < x0 + W; x++) {
    // never a pond under the route: the replay's player walks on solid ground, like the real capture
    const pond = pondAt(x, z) > 0.72 && !nearRoute(x, z, 3)
    const top = pond ? 63 : groundAt(world, x, z)
    for (let y = y0; y <= top; y++) {
      const ore = rand(x, z, y) < 0.012 ? (y < 56 ? 'minecraft:iron_ore' : 'minecraft:coal_ore') : 'minecraft:stone'
      set(x, y, z, y < top - 3 ? ore : y < top ? 'minecraft:dirt' : 'minecraft:grass_block[snowy=false]')
    }
    if (pond) {
      set(x, 61, z, 'minecraft:sand')
      set(x, 62, z, 'minecraft:water[level=0]'); set(x, 63, z, 'minecraft:water[level=0]')
      if (rand(x, z, 9) < 0.08) set(x, 62, z, 'minecraft:seagrass')
    } else if (pondAt(x, z) > 0.6 && !nearRoute(x, z, 1)) {
      set(x, top, z, 'minecraft:sand')
    } else {
      const r = rand(x, z, 1)
      const above = top + 1
      if (r < 0.1) set(x, above, z, 'minecraft:short_grass')
      else if (r < 0.104 && above < 70) { set(x, above, z, 'minecraft:tall_grass[half=lower]'); set(x, above + 1, z, 'minecraft:tall_grass[half=upper]') }
      else if (r < 0.215) set(x, above, z, 'minecraft:poppy')
      else if (r < 0.23) set(x, above, z, 'minecraft:dandelion')
      else if (r < 0.237) set(x, above, z, 'minecraft:oxeye_daisy')
      else if (r < 0.242) set(x, above, z, 'minecraft:cornflower')
    }
  }
  // a small oak house beside the fight, door toward the path
  const hx = Math.round(route.x0 + 6), hz = Math.round(route.z1 + 5)
  let floor = 0
  for (let x = hx; x <= hx + 6; x++) for (let z = hz; z <= hz + 6; z++) floor = Math.max(floor, groundAt(world, x, z))
  for (let x = hx; x <= hx + 6; x++) for (let z = hz; z <= hz + 6; z++) {
    for (let y = groundAt(world, x, z) - 1; y <= floor; y++) set(x, y, z, 'minecraft:cobblestone')
    for (let y = floor + 1; y <= floor + 10; y++) set(x, y, z, 'minecraft:air')
    const wall = x === hx || x === hx + 6 || z === hz || z === hz + 6
    const corner = (x === hx || x === hx + 6) && (z === hz || z === hz + 6)
    if (!wall) { set(x, floor, z, 'minecraft:oak_planks'); continue }
    for (let y = floor + 1; y <= floor + 3; y++) {
      const window = !corner && y === floor + 2 && (x === hx + 2 || x === hx + 4 || z === hz + 3)
      set(x, y, z, corner ? 'minecraft:oak_log[axis=y]' : window ? 'minecraft:glass' : 'minecraft:oak_planks')
    }
  }
  for (let layer = 0; layer < 4; layer++) {
    const y = floor + 4 + layer
    for (let x = hx - 1 + layer; x <= hx + 7 - layer; x++) {
      set(x, y, hz - 1 + layer, 'minecraft:spruce_stairs[facing=south,half=bottom,shape=straight,waterlogged=false]')
      set(x, y, hz + 7 - layer, 'minecraft:spruce_stairs[facing=north,half=bottom,shape=straight,waterlogged=false]')
      if (layer < 3) for (let z = hz + layer; z <= hz + 6 - layer; z++) set(x, y, z, layer === 0 && (x === hx - 1 || x === hx + 7) ? 'minecraft:air' : 'minecraft:spruce_planks')
    }
    if (layer === 3) for (let x = hx + 2; x <= hx + 4; x++) set(x, y, hz + 3, 'minecraft:spruce_slab[type=bottom,waterlogged=false]')
  }
  for (let x = hx; x <= hx + 6; x++) for (let z = hz; z <= hz + 6; z++) if (x === hx || x === hx + 6) set(x, floor + 4, z, 'minecraft:oak_planks')
  set(hx + 3, floor + 1, hz, 'minecraft:oak_door[facing=north,half=lower,hinge=left,open=false,powered=false]')
  set(hx + 3, floor + 2, hz, 'minecraft:oak_door[facing=north,half=upper,hinge=left,open=false,powered=false]')
  set(hx + 2, floor + 3, hz - 1, 'minecraft:wall_torch[facing=north]')
  set(hx + 4, floor + 3, hz - 1, 'minecraft:wall_torch[facing=north]')
  set(hx + 1, floor + 1, hz + 5, 'minecraft:crafting_table')
  set(hx + 2, floor + 1, hz + 5, 'minecraft:furnace[facing=north,lit=true]')
  set(hx + 5, floor + 1, hz + 5, 'minecraft:chest[facing=north,type=single,waterlogged=false]')
  set(hx + 5, floor + 1, hz + 1, 'minecraft:red_bed[facing=south,occupied=false,part=head]')
  set(hx + 1, floor + 1, hz + 1, 'minecraft:lantern[hanging=false,waterlogged=false]')
  // a dirt path from the door down to the fight, with lanterns on fence posts
  for (let z = Math.round(route.z0) - 2; z < hz; z++) for (const x of [hx + 3, hx + 2]) {
    const top = groundAt(world, x, z)
    if (pondAt(x, z) > 0.6) continue
    set(x, top, z, rand(x, z, 4) < 0.15 ? 'minecraft:coarse_dirt' : 'minecraft:dirt_path')
    set(x, top + 1, z, 'minecraft:air')
  }
  for (const [px, pz] of [[hx + 1, hz - 3], [hx + 4, hz - 3]]) {
    const top = groundAt(world, px, pz)
    set(px, top + 1, pz, 'minecraft:oak_fence[east=false,north=false,south=false,waterlogged=false,west=false]')
    set(px, top + 2, pz, 'minecraft:lantern[hanging=false,waterlogged=false]')
  }
  // fence around a little garden beside the house
  for (let x = hx + 8; x <= hx + 13; x++) for (let z = hz + 1; z <= hz + 5; z++) {
    const top = groundAt(world, x, z)
    const edge = x === hx + 8 || x === hx + 13 || z === hz + 1 || z === hz + 5
    if (edge) {
      const ew = (z === hz + 1 || z === hz + 5)
      set(x, top + 1, z, `minecraft:oak_fence[east=${ew && x < hx + 13},north=${!ew || z === hz + 5 ? (x === hx + 8 || x === hx + 13) && z > hz + 1 : false},south=${(x === hx + 8 || x === hx + 13) && z < hz + 5},waterlogged=false,west=${ew && x > hx + 8}]`)
    } else {
      set(x, top, z, 'minecraft:farmland[moisture=7]')
      set(x, top + 1, z, `minecraft:wheat[age=${(x + z) % 8}]`)
    }
  }
  // trees, kept off the route
  for (let z = z0 + 3; z < z0 + D - 3; z++) for (let x = x0 + 3; x < x0 + W - 3; x++) {
    if (rand(x, z, 2) > 0.012 || nearRoute(x, z, 6) || pondAt(x, z) > 0.5) continue
    if (x > hx - 4 && x < hx + 16 && z > hz - 5 && z < hz + 10) continue
    const top = groundAt(world, x, z)
    if (get(x, top + 1, z) === 'minecraft:oak_log[axis=y]' || !get(x, top, z).startsWith('minecraft:grass_block')) continue
    const birch = rand(x, z, 3) < 0.3
    const kind = birch ? 'birch' : 'oak'
    const height = 4 + Math.floor(rand(x, z, 5) * 3)
    set(x, top, z, 'minecraft:dirt')
    for (let y = top + height - 2; y <= top + height + 1; y++) {
      const r = y >= top + height ? 1 : 2
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
        if (Math.abs(a) === r && Math.abs(b) === r && (y === top + height + 1 || rand(x + a, z + b, y) < 0.5)) continue
        if (get(x + a, y, z + b) === 'minecraft:air' || get(x + a, y, z + b).includes('grass') && !get(x + a, y, z + b).includes('block')) set(x + a, y, z + b, leaves(kind))
      }
    }
    for (let y = top + 1; y <= top + height; y++) set(x, y, z, `minecraft:${kind}_log[axis=y]`)
  }
  // torches along the edge of the route
  for (let x = Math.round(route.x0); x < route.x1; x += 9) for (const z of [Math.round(route.z0) - 3, Math.round(route.z1) + 3]) {
    if (pondAt(x, z) > 0.6) continue
    set(x, groundAt(world, x, z) + 1, z, 'minecraft:torch')
  }
  const bytes = new Uint8Array(grid.buffer)
  return { v: 1, origin: [x0, y0, z0], size: [W, H, D], palette, raw: bytes, biome: 'plains', changes: [] as any[] }
}

// A Gladiator 1.7 replay: 30 seconds at 20 frames a second with health, armour, held items,
// a nearby player, hits with reach, swings, blocks, a command and the flag 22 seconds in.
function buildIncident(id: string) {
  if (state!.incidents.has(id)) return state!.incidents.get(id)
  const row = state!.incidentRows.find(r => r.id === id) || state!.incidentRows[0]
  const alert = state!.alerts.find(a => a.incidentId === row.id)
  const world = alert?.world && alert.world !== 'world_nether' ? alert.world : 'world'
  let ox = Math.round(alert?.x ?? 0), oz = Math.round(alert?.z ?? 0)
  const route = (bx: number, bz: number) => (t: number) => { const sec = t / 1000; return [bx + sec * 0.9 + Math.sin(sec * 0.5) * 3, bz + Math.sin(sec * 0.3) * 6] }
  // keep the fight on dry land: slide the start until the whole route (and the circling player) misses the ponds
  for (let tries = 0; tries < 150; tries++) {
    const test = route(ox, oz)
    let dry = true
    for (let t = 0; t <= 30000 && dry; t += 250) {
      const [x, z] = test(t)
      dry = pondAt(x, z) < 0.45
      for (let a = -4; a <= 4 && dry; a++) for (let b = -4; b <= 4 && dry; b++) dry = !treeAt(Math.round(x) + a, Math.round(z) + b)
    }
    if (dry) break
    ox += 7; oz += 5
  }
  const path = route(ox, oz)
  const frames: number[][] = []
  for (let i = 0; i < 600; i++) {
    const t = i * 50
    const [x, z] = path(t), [nx, nz] = path(t + 50)
    const jumping = i > 120 && i < 420 && i % 37 < 8
    const y = groundAt(world, x, z) + 1 + (jumping ? Math.sin((i % 37) / 8 * Math.PI) * 1.25 : 0)
    const yaw = Math.atan2(-(nx - x), nz - z) * 180 / Math.PI
    const flags = (jumping ? 0 : 1) | (i > 100 && i < 450 ? 2 : 0) | (i > 470 && i < 520 ? 4 : 0)
    frames.push([t, +x.toFixed(2), +y.toFixed(2), +z.toFixed(2), +yaw.toFixed(1), +(8 + 6 * Math.sin(t / 900)).toFixed(1), flags, Math.max(4, 20 - Math.floor(i / 60)), Math.max(7, 19 - Math.floor(i / 90))])
  }
  const otherFrames: number[][] = []
  for (let i = 0; i < 600; i += 2) {
    const t = i * 50
    const [x, z] = path(t), a = t / 1400
    const px = x + Math.cos(a) * 3.2, pz = z + Math.sin(a) * 3.2
    otherFrames.push([t, +px.toFixed(2), groundAt(world, px, pz) + 1, +pz.toFixed(2), +(Math.atan2(-(x - px), z - pz) * 180 / Math.PI).toFixed(1), 5, 3, 20, 20])
  }
  const events: any[] = [[2000, 'cmd', '/spawn', ''], [5200, 'tp', 'command', ''], [7000, 'swing', '', ''], [7000, 'break', 'oak_log', ''], [7400, 'swing', '', ''], [7400, 'place', 'cobblestone', ''], [15500, 'hurt', 4.5, 'Steve_PvP'], [22000, 'flag', row.check, row.points]]
  for (let t = 9000; t < 24000; t += 380) {
    events.push([t, 'swing', '', ''])
    if (t % 3 === 0 || t > 21000) events.push([t + 10, 'hit', +(2.6 + Math.random() * (t > 21000 ? 1.4 : 0.4)).toFixed(2), 'Steve_PvP'])
  }
  events.sort((a, b) => a[0] - b[0])
  // the full survival HUD: armour, both hands, the nine hotbar slots and which one is selected
  const hotbar = ['diamond_sword*', 'iron_axe', 'bow', 'golden_apple', 'cooked_beef', 'oak_planks', 'cobblestone', 'water_bucket', 'ender_pearl']
  const armour = ['iron_helmet', 'diamond_chestplate*', 'iron_leggings', 'netherite_boots']
  const hold = (slot: number, off: string) => [...armour, hotbar[slot], off, ...hotbar, String(slot)]
  let xs = frames.map(f => f[1]), zs = frames.map(f => f[3])
  const vol = world === 'world_nether' ? null : genVolume(world, Math.round((Math.min(...xs) + Math.max(...xs)) / 2), Math.round((Math.min(...zs) + Math.max(...zs)) / 2),
    { x0: Math.min(...xs) - 4, x1: Math.max(...xs) + 4, z0: Math.min(...zs) - 4, z1: Math.max(...zs) + 4 })
  if (vol) {
    // the block broken at 7.0s and the cobblestone placed at 7.4s, in front of the player
    const [bx, bz] = path(7000).map(v => Math.round(v))
    const by = groundAt(world, bx + 2, bz) + 1
    vol.changes.push([7000, bx + 2, by, bz, 'minecraft:oak_log[axis=y]', 'minecraft:air'], [7400, bx + 2, by, bz + 1, 'minecraft:air', 'minecraft:cobblestone'])
    const W = vol.size[0], D = vol.size[2], grid = new Uint16Array(vol.raw.buffer)
    const at = (x: number, y: number, z: number) => ((y - vol.origin[1]) * D + (z - vol.origin[2])) * W + (x - vol.origin[0])
    let cobble = vol.palette.indexOf('minecraft:cobblestone')
    if (cobble < 0) { cobble = vol.palette.length; vol.palette.push('minecraft:cobblestone') }
    grid[at(bx + 2, by, bz)] = 0
    grid[at(bx + 2, by, bz + 1)] = cobble
  }
  xs = zs = []
  const tracks = {
    v: 2, flagAt: 22000, skin: '', slim: false, vol,
    equip: [[0, hold(0, 'shield')], [6800, hold(1, 'shield')], [7250, hold(6, 'shield')], [8800, hold(0, 'totem_of_undying')], [16000, hold(3, 'totem_of_undying')], [16700, hold(0, 'totem_of_undying')]],
    others: [{ u: '9a2f4c11-0b7e-4d2a-8c55-3e1f0a6b7d21', n: 'Steve_PvP', skin: '', slim: false, frames: otherFrames,
      equip: [[0, ['netherite_helmet', 'netherite_chestplate', 'diamond_leggings', 'golden_boots', 'netherite_sword*', '', 'netherite_sword*', 'bow', 'golden_apple', '', '', '', '', '', '', '0']]],
      events: Array.from({ length: 20 }, (_, n) => [10000 + n * 700, 'swing', '', '']) }],
  }
  const incident = { ...row, world, frames, events, tracks, ai: row.hasAi ? 'Simulated analysis: reach climbs to 3.9 blocks on the last hits while the swing rhythm stays machine-steady; consistent with Killaura plus Reach.' : null }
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
    if (p === `${BASE}/security`) return { security: {
      pluginScan: { at: Date.now() - 3600000, scanned: 41, findings: [
        { jar: 'FreeRanks-2.3.jar', plugin: 'FreeRanks', threat: 'Hidden class loader (fractureiser style)', infected: true, action: 'neutralized: 2 injected classes emptied', parts: ['class dev.neko.nekoclient.Client', 'string 85.217.144.130'], backup: 'plugins/Gladiator/quarantine/backups/20261218-1902-FreeRanks-2.3.jar.infected' },
        { jar: 'ShopGUIPlus-crack.jar', plugin: 'ShopGUIPlus', threat: 'Backdoor (Thicc Industries)', infected: true, action: 'neutralized: backdoor class emptied', parts: ['class com.thiccindustries.debugger.Debugger'], backup: 'plugins/Gladiator/quarantine/backups/20261218-1902-ShopGUIPlus-crack.jar.infected' },
        { jar: 'AutoRestart.jar', plugin: 'AutoRestart', threat: 'Runs system commands (check it)', infected: false, action: 'reported only', parts: ['Runtime.exec + curl'] },
      ] },
      cameraGuard: { enabled: true, sent: 128, loaded: 121, declined: 5, spoofed: 2 },
      falseFlags: [{ check: 'antispeed', count: 3 }, { check: 'antipacket', count: 2 }, { check: 'antireach', count: 1 }],
    } }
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
