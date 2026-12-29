// Real Minecraft graphics for Gladiator replays.
//
// Nothing from Mojang is hosted or sent by Lumen Studios. When a viewer says they own Minecraft: Java Edition,
// their browser downloads pieces of the official client jar straight from Mojang's servers (which allow it) and
// reads the real block models, textures, skins, font and HUD sprites out of it. Everything is kept in the
// browser's Cache Storage, so later replays open without downloading again.

const MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
const JAR_INFO_KEY = 'gladiator-mc-jar'
const CACHE_NAME = 'gladiator-mc-1'
const CACHE_HOST = 'https://gladiator-mc.cache/'
export const CONSENT_KEY = 'gladiator-mc-textures'
const WANTED = /^(blockstates|models|items|font|textures\/(block|item|entity\/(player|equipment)|colormap|environment|font|gui\/sprites\/hud|misc))\//

export function mcConsent() { try { return localStorage.getItem(CONSENT_KEY) } catch { return null } }
export function setMcConsent(value) { try { localStorage.setItem(CONSENT_KEY, value) } catch { /* private mode */ } }

const text = bytes => new TextDecoder().decode(bytes)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const hash3 = (x, y, z) => { let h = (x * 3129871) ^ (z * 116129781) ^ y; h = h * h * 42317861 + h * 11; return (h >>> 16) & 0xffff }
const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c }

// ------------------------------------------------------------------------------------------------ storage
let cachePromise
const openCache = () => (cachePromise ||= (globalThis.caches ? caches.open(CACHE_NAME).catch(() => null) : Promise.resolve(null)))
async function cacheGet(key) {
  const cache = await openCache()
  if (!cache) return null
  const hit = await cache.match(CACHE_HOST + key).catch(() => null)
  return hit ? new Uint8Array(await hit.arrayBuffer()) : null
}
async function cachePut(key, bytes) {
  const cache = await openCache()
  if (cache) cache.put(CACHE_HOST + key, new Response(bytes)).catch(() => {})
}
async function inflate(bytes, format = 'deflate-raw') {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}
export const inflateZlib = bytes => inflate(bytes, 'deflate')

async function clientJar() {
  let saved = null
  try { saved = JSON.parse(localStorage.getItem(JAR_INFO_KEY) || 'null') } catch { /* ignore */ }
  if (saved && Date.now() - saved.at < 7 * 864e5) return saved
  try {
    const manifest = await (await fetch(MANIFEST)).json()
    const id = manifest.latest.release
    const version = await (await fetch(manifest.versions.find(v => v.id === id).url)).json()
    const info = { id, url: version.downloads.client.url, size: version.downloads.client.size, at: Date.now() }
    try { localStorage.setItem(JAR_INFO_KEY, JSON.stringify(info)) } catch { /* ignore */ }
    return info
  } catch (error) {
    if (saved) return saved
    throw error
  }
}

/** Reads single files out of Mojang's client jar with HTTP range requests. */
class Jar {
  constructor(info) { this.info = info; this.entries = new Map(); this.whole = null; this.limit = info.size - 1 }
  async range(a, b) {
    if (this.whole) return (await this.whole).subarray(a, b + 1)
    let res
    try { res = await fetch(this.info.url, { headers: { Range: `bytes=${a}-${b}` } }) } catch {
      // browsers that preflight Range requests: Mojang refuses those, so fetch the whole jar once instead
      this.whole ||= fetch(this.info.url).then(r => r.arrayBuffer()).then(buffer => new Uint8Array(buffer))
      return (await this.whole).subarray(a, b + 1)
    }
    if (!res.ok) throw new Error(`Mojang download failed (${res.status})`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (res.status === 200) { this.whole = Promise.resolve(bytes); return bytes.subarray(a, b + 1) }
    return bytes
  }
  async open(progress) {
    const key = `${this.info.id}/index.json`
    const hit = await cacheGet(key)
    if (hit) {
      const saved = JSON.parse(text(hit))
      this.entries = new Map(saved.list)
      this.limit = saved.cd - 1
      return
    }
    progress('Reading the Minecraft file list from Mojang')
    const size = this.info.size
    const tail = await this.range(Math.max(0, size - 65558), size - 1)
    const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
    let end = -1
    for (let i = tail.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) { end = i; break }
    if (end < 0) throw new Error('Unexpected Minecraft download')
    const cdSize = view.getUint32(end + 12, true), cdOffset = view.getUint32(end + 16, true)
    const cd = await this.range(cdOffset, cdOffset + cdSize - 1)
    const cv = new DataView(cd.buffer, cd.byteOffset, cd.byteLength)
    const list = []
    for (let p = 0; p + 46 <= cd.length && cv.getUint32(p, true) === 0x02014b50;) {
      const nameLen = cv.getUint16(p + 28, true)
      const name = text(cd.subarray(p + 46, p + 46 + nameLen))
      if (name.startsWith('assets/minecraft/') && !name.endsWith('/')) {
        const path = name.slice(17)
        if (WANTED.test(path)) list.push([path, [cv.getUint32(p + 42, true), cv.getUint32(p + 20, true), cv.getUint16(p + 10, true), nameLen]])
      }
      p += 46 + nameLen + cv.getUint16(p + 30, true) + cv.getUint16(p + 32, true)
    }
    this.entries = new Map(list)
    this.limit = cdOffset - 1
    cachePut(key, new TextEncoder().encode(JSON.stringify({ cd: cdOffset, list })))
  }
  has(path) { return this.entries.has(path) }
  /** Map of path -> bytes for every path that exists. Nearby files are fetched together. */
  async read(paths) {
    const out = new Map(), missing = []
    await Promise.all([...new Set(paths)].map(async path => {
      if (!this.entries.has(path)) return
      const hit = await cacheGet(`${this.info.id}/${path}`)
      if (hit) out.set(path, hit)
      else missing.push(path)
    }))
    missing.sort((a, b) => this.entries.get(a)[0] - this.entries.get(b)[0])
    const groups = []
    for (const path of missing) {
      const [offset, size, , nameLen] = this.entries.get(path)
      const end = Math.min(this.limit, offset + 30 + nameLen + size + 300)
      const last = groups[groups.length - 1]
      if (last && offset - last.end < 64000 && end - last.start < 4e6) { last.end = Math.max(last.end, end); last.paths.push(path) }
      else groups.push({ start: offset, end, paths: [path] })
    }
    let next = 0
    const work = async () => {
      while (next < groups.length) {
        const group = groups[next++]
        const bytes = await this.range(group.start, group.end)
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
        await Promise.all(group.paths.map(async path => {
          const [offset, size, method] = this.entries.get(path)
          const at = offset - group.start
          if (at + 30 > bytes.length || view.getUint32(at, true) !== 0x04034b50) return
          const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true)
          try {
            const data = method === 8 ? await inflate(bytes.subarray(start, start + size)) : bytes.slice(start, start + size)
            out.set(path, data)
            cachePut(`${this.info.id}/${path}`, data)
          } catch { /* a damaged entry is skipped */ }
        }))
      }
    }
    await Promise.all(Array.from({ length: Math.min(6, groups.length) }, work))
    return out
  }
}

const bitmap = bytes => createImageBitmap(new Blob([bytes], { type: 'image/png' }))
function imageData(img, w = img.width, h = img.height) {
  const g = newCanvas(w, h).getContext('2d', { willReadFrequently: true })
  g.drawImage(img, 0, 0)
  return g.getImageData(0, 0, w, h)
}

// ------------------------------------------------------------------------------------------------ biomes
// [temperature, downfall, grass, foliage, water] (null = from the colour maps / default water)
const BIOMES = {
  plains: [0.8, 0.4], sunflower_plains: [0.8, 0.4], forest: [0.7, 0.8], flower_forest: [0.7, 0.8], birch_forest: [0.6, 0.6],
  old_growth_birch_forest: [0.6, 0.6], dark_forest: [0.7, 0.8], taiga: [0.25, 0.8], old_growth_pine_taiga: [0.3, 0.8],
  old_growth_spruce_taiga: [0.25, 0.8], snowy_taiga: [-0.5, 0.4], snowy_plains: [0, 0.5], ice_spikes: [0, 0.5], desert: [2, 0],
  savanna: [2, 0], savanna_plateau: [2, 0], windswept_savanna: [2, 0], badlands: [2, 0, '#90814d', '#9e814d'],
  wooded_badlands: [2, 0, '#90814d', '#9e814d'], eroded_badlands: [2, 0, '#90814d', '#9e814d'], jungle: [0.95, 0.9],
  sparse_jungle: [0.95, 0.8], bamboo_jungle: [0.95, 0.9], swamp: [0.8, 0.9, '#6a7039', '#6a7039', '#617b64'],
  mangrove_swamp: [0.8, 0.9, '#6a7039', '#8db127', '#3a7a6a'], meadow: [0.5, 0.8, null, null, '#0e4ecf'],
  cherry_grove: [0.5, 0.8, '#b6db61', '#b6db61', '#5db7ef'], grove: [-0.2, 0.8], snowy_slopes: [-0.3, 0.9], jagged_peaks: [-0.7, 0.9],
  frozen_peaks: [-0.7, 0.9], stony_peaks: [1, 0.3], windswept_hills: [0.2, 0.3], windswept_forest: [0.2, 0.3],
  windswept_gravelly_hills: [0.2, 0.3], beach: [0.8, 0.4], snowy_beach: [0.05, 0.3], stony_shore: [0.2, 0.3], river: [0.5, 0.5],
  frozen_river: [0, 0.5, null, null, '#3938c9'], ocean: [0.5, 0.5], deep_ocean: [0.5, 0.5], warm_ocean: [0.5, 0.5, null, null, '#43d5ee'],
  lukewarm_ocean: [0.5, 0.5, null, null, '#45adf2'], deep_lukewarm_ocean: [0.5, 0.5, null, null, '#45adf2'],
  cold_ocean: [0.5, 0.5, null, null, '#3d57d6'], deep_cold_ocean: [0.5, 0.5, null, null, '#3d57d6'],
  frozen_ocean: [0, 0.5, null, null, '#3938c9'], deep_frozen_ocean: [0.5, 0.5, null, null, '#3938c9'], mushroom_fields: [0.9, 1],
  dripstone_caves: [0.8, 0.4], lush_caves: [0.5, 0.5], deep_dark: [0.8, 0.4], pale_garden: [0.7, 0.8, '#778272', '#878d76', '#76889d'],
  nether_wastes: [2, 0], crimson_forest: [2, 0], warped_forest: [2, 0], soul_sand_valley: [2, 0], basalt_deltas: [2, 0],
  the_end: [0.5, 0.5], end_highlands: [0.5, 0.5], end_midlands: [0.5, 0.5], small_end_islands: [0.5, 0.5], the_void: [0.5, 0.5],
}
const hexRGB = hex => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255]
function hsb(h, s, v) {
  const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s)
  return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][((i % 6) + 6) % 6]
}
/** The game's own sky colour formula for a biome temperature. */
export function skyColor(biome) {
  const temperature = (BIOMES[biome] || BIOMES.plains)[0]
  const t = clamp(temperature / 3, -1, 1)
  return hsb(0.62222224 - t * 0.05, 0.5 + t * 0.1, 1)
}

// ------------------------------------------------------------------------------------------------ geometry tables
const DIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]]
const DIR_NAMES = ['down', 'up', 'north', 'south', 'west', 'east']
const FACE_SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6]
const AXIS = [1, 1, 2, 2, 0, 0]
const TANGENTS = [[0, 2], [0, 2], [0, 1], [0, 1], [1, 2], [1, 2]]
const AO = [1, 0.78, 0.6, 0.46]
const CENTER = [8, 8, 8]
const AIR = new Set(['air', 'cave_air', 'void_air', 'structure_void', 'light', 'barrier'])
const LEAVES = /_leaves$/
const ALWAYS_WATER = new Set(['water', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant', 'bubble_column'])
const EMIT = {
  torch: 14, wall_torch: 14, soul_torch: 10, soul_wall_torch: 10, lantern: 15, soul_lantern: 10, glowstone: 15, sea_lantern: 15,
  jack_o_lantern: 15, lava: 15, fire: 15, soul_fire: 10, shroomlight: 15, beacon: 15, end_rod: 14, conduit: 15, ochre_froglight: 15,
  verdant_froglight: 15, pearlescent_froglight: 15, glow_lichen: 7, magma_block: 3, crying_obsidian: 10, redstone_torch: 7,
  redstone_wall_torch: 7, redstone_lamp: 15, campfire: 15, soul_campfire: 10, furnace: 13, blast_furnace: 13, smoker: 13,
  amethyst_cluster: 5, large_amethyst_bud: 4, medium_amethyst_bud: 2, end_portal: 15, end_gateway: 15, nether_portal: 11,
  copper_bulb: 15, exposed_copper_bulb: 12, weathered_copper_bulb: 8, oxidized_copper_bulb: 4, cave_vines: 14, cave_vines_plant: 14,
  respawn_anchor: 15, enchanting_table: 7, ender_chest: 7, brewing_stand: 1, sculk_catalyst: 6, creaking_heart: 0,
}
function emission(name, props) {
  if (props.lit === 'false' || props.berries === 'false') return 0
  if (name.endsWith('candle') || name.endsWith('_candle')) return props.lit === 'true' ? 3 * Number(props.candles || 1) : 0
  if (name === 'sea_pickle') return props.waterlogged === 'true' ? 3 + 3 * Number(props.pickles || 1) : 0
  if (name === 'light') return Number(props.level || 15)
  if (name === 'respawn_anchor') return Math.floor(Number(props.charges || 0) * 15 / 4)
  if ((name === 'redstone_lamp' || name.endsWith('furnace') || name === 'smoker' || name.endsWith('copper_bulb')) && props.lit !== 'true') return 0
  return EMIT[name] || 0
}
function brightness(level) {
  const f = level / 15, b = f / (4 - 3 * f)
  return 0.045 + 0.955 * (0.5 * b + 0.5 * (1 - (1 - b) ** 4))
}

export function parseState(state) {
  const match = /^(?:([a-z0-9_.-]+):)?([a-z0-9_./-]+)(?:\[(.*)\])?$/.exec(state || '')
  const props = {}
  if (match?.[3]) for (const pair of match[3].split(',')) { const [k, v] = pair.split('='); props[k] = v }
  return { ns: match?.[1] || 'minecraft', name: match ? match[2] : 'stone', props }
}
const modelKey = ref => { const name = ref.replace(/^minecraft:/, ''); return name.includes('/') ? name : `block/${name}` }
const texKey = ref => ref.replace(/^minecraft:/, '')

function faceCorners(dir, f, t) {
  const [x0, y0, z0] = f, [x1, y1, z1] = t
  switch (dir) {
    case 0: return [[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]]
    case 1: return [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]]
    case 2: return [[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]]
    case 3: return [[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]]
    case 4: return [[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]]
    default: return [[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]]
  }
}
function defaultUV(dir, f, t) {
  const [x0, y0, z0] = f, [x1, y1, z1] = t
  switch (dir) {
    case 0: return [x0, 16 - z1, x1, 16 - z0]
    case 1: return [x0, z0, x1, z1]
    case 2: return [16 - x1, 16 - y1, 16 - x0, 16 - y0]
    case 3: return [x0, 16 - y1, x1, 16 - y0]
    case 4: return [z0, 16 - y1, z1, 16 - y0]
    default: return [16 - z1, 16 - y1, 16 - z0, 16 - y0]
  }
}
function rotate(p, axis, deg, origin = CENTER, rescale = false) {
  if (!deg) return p
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
  let x = p[0] - origin[0], y = p[1] - origin[1], z = p[2] - origin[2]
  if (axis === 'x') [y, z] = [y * c - z * s, y * s + z * c]
  else if (axis === 'y') [x, z] = [x * c + z * s, -x * s + z * c]
  else [x, y] = [x * c - y * s, x * s + y * c]
  if (rescale) {
    const k = 1 / Math.cos(Math.abs(a) > Math.PI / 4 ? Math.PI / 2 - Math.abs(a) : Math.abs(a))
    if (axis !== 'x') x *= k
    if (axis !== 'y') y *= k
    if (axis !== 'z') z *= k
  }
  return [x + origin[0], y + origin[1], z + origin[2]]
}
function rotateDir(dir, rx, ry) {
  let v = rotate(DIRS[dir], 'x', -rx, [0, 0, 0])
  v = rotate(v, 'y', -ry, [0, 0, 0])
  const r = v.map(Math.round)
  return DIRS.findIndex(d => d[0] === r[0] && d[1] === r[1] && d[2] === r[2])
}
function diffuse(n) { return Math.min(1, n[0] * n[0] * 0.6 + n[1] * n[1] * ((3 + n[1]) / 4) + n[2] * n[2] * 0.8) }

/** Growable vertex buffer: position, uv, colour. */
class Buffers {
  constructor() { this.size = 4096; this.n = 0; this.pos = new Float32Array(this.size * 3); this.uv = new Float32Array(this.size * 2); this.col = new Float32Array(this.size * 3); this.lit = new Float32Array(this.size); this.flip = [] }
  grow() {
    this.size *= 2
    const pos = new Float32Array(this.size * 3), uv = new Float32Array(this.size * 2), col = new Float32Array(this.size * 3), lit = new Float32Array(this.size)
    pos.set(this.pos); uv.set(this.uv); col.set(this.col); lit.set(this.lit)
    this.pos = pos; this.uv = uv; this.col = col; this.lit = lit
  }
  /** lit: how much of the colour is light (0..1), so full bright can take it out again. */
  vertex(x, y, z, u, v, r, g, b, lit = 1) {
    if (this.n >= this.size) this.grow()
    const i = this.n++
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v
    this.col[i * 3] = r; this.col[i * 3 + 1] = g; this.col[i * 3 + 2] = b
    this.lit[i] = lit
  }
  geometry(THREE) {
    if (!this.n) return null
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.n * 3), 3))
    geometry.setAttribute('uv', new THREE.BufferAttribute(this.uv.slice(0, this.n * 2), 2))
    geometry.setAttribute('color', new THREE.BufferAttribute(this.col.slice(0, this.n * 3), 3))
    geometry.userData.lit = this.lit.slice(0, this.n)
    const quads = this.n / 4
    const index = quads * 4 > 65535 ? new Uint32Array(quads * 6) : new Uint16Array(quads * 6)
    for (let q = 0; q < quads; q++) {
      const v = q * 4, o = q * 6
      if (this.flip[q]) { index[o] = v + 1; index[o + 1] = v + 2; index[o + 2] = v + 3; index[o + 3] = v + 1; index[o + 4] = v + 3; index[o + 5] = v }
      else { index[o] = v; index[o + 1] = v + 1; index[o + 2] = v + 2; index[o + 3] = v; index[o + 4] = v + 2; index[o + 5] = v + 3 }
    }
    geometry.setIndex(new THREE.BufferAttribute(index, 1))
    geometry.computeBoundingSphere()
    return geometry
  }
}

// ------------------------------------------------------------------------------------------------ the loader
export async function loadMinecraft(THREE, progress = () => {}) {
  if (!globalThis.DecompressionStream) throw new Error('This browser is too old for Minecraft graphics')
  progress('Connecting to Mojang')
  const jar = new Jar(await clientJar())
  await jar.open(progress)
  const mc = new Minecraft(THREE, jar)
  await mc.init(progress)
  return mc
}

const HUD = ['crosshair', 'hotbar', 'hotbar_selection', 'hotbar_offhand_left', 'heart/container', 'heart/full', 'heart/half',
  'armor_empty', 'armor_half', 'armor_full', 'food_empty', 'food_half', 'food_full']
const SKINS = ['alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'steve', 'sunny', 'zuri']
const ARMOR_POINTS = { leather: [1, 3, 2, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2], golden: [2, 5, 3, 1], diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3], copper: [2, 4, 3, 1], turtle: [2, 0, 0, 0] }

class Minecraft {
  constructor(THREE, jar) {
    this.THREE = THREE
    this.jar = jar
    this.version = jar.info.id
    this.blockstates = new Map()
    this.models = new Map()
    this.resolved = new Map()
    this.images = new Map() // texture path -> { img, layer, frames }
    this.tiles = new Map()
    this.entries = new Map()
    this.items = new Map()
    this.icons = new Map()
    this.ticking = []
    this.disposables = []
  }
  keep(item) { this.disposables.push(item); return item }
  dispose() { for (const item of this.disposables) item.dispose?.() }

  async init(progress) {
    progress('Loading Minecraft textures')
    const paths = ['textures/colormap/grass.png', 'textures/colormap/foliage.png', 'textures/colormap/dry_foliage.png', 'textures/font/ascii.png',
      'textures/environment/clouds.png', 'textures/environment/sun.png', 'textures/environment/celestial/sun.png', 'textures/misc/enchanted_glint_item.png',
      'textures/block/water_still.png', 'textures/block/lava_still.png', 'textures/block/destroy_stage_5.png',
      ...HUD.map(name => `textures/gui/sprites/hud/${name}.png`),
      ...SKINS.flatMap(name => [`textures/entity/player/wide/${name}.png`, `textures/entity/player/slim/${name}.png`])]
    const files = await this.jar.read(paths)
    const load = async path => files.has(path) ? bitmap(files.get(path)) : null
    const [grass, foliage, dry] = await Promise.all(['grass', 'foliage', 'dry_foliage'].map(n => load(`textures/colormap/${n}.png`)))
    this.colormaps = { grass: grass && imageData(grass), foliage: foliage && imageData(foliage), dry: dry && imageData(dry) }
    this.font = await this.loadFont(await load('textures/font/ascii.png'))
    this.cloudsImage = await load('textures/environment/clouds.png')
    this.sunImage = (await load('textures/environment/celestial/sun.png')) || (await load('textures/environment/sun.png'))
    this.glintImage = await load('textures/misc/enchanted_glint_item.png')
    this.waterImage = await load('textures/block/water_still.png')
    this.lavaImage = await load('textures/block/lava_still.png')
    this.hud = {}
    await Promise.all(HUD.map(async name => { this.hud[name.replace('heart/', 'heart_')] = await load(`textures/gui/sprites/hud/${name}.png`) }))
    this.defaultSkins = {}
    await Promise.all(SKINS.flatMap(name => ['wide', 'slim'].map(async model => { this.defaultSkins[`${model}/${name}`] = await load(`textures/entity/player/${model}/${name}.png`) })))
  }

  // ---------------------------------------------------------------------------------------------- font
  async loadFont(img) {
    if (!img) return null
    const data = imageData(img)
    const cell = img.width / 16
    const widths = new Array(256).fill(0)
    for (let code = 0; code < 256; code++) {
      const cx = (code % 16) * cell, cy = Math.floor(code / 16) * cell
      let width = 0
      for (let x = cell - 1; x >= 0 && !width; x--) for (let y = 0; y < cell; y++) if (data.data[((cy + y) * img.width + cx + x) * 4 + 3] > 0) { width = x + 1; break }
      widths[code] = code === 32 ? 3 * (cell / 8) : width
    }
    return { img, cell, widths }
  }
  textWidth(str) {
    if (!this.font) return str.length * 6
    let w = 0
    for (const ch of str) { const code = ch.charCodeAt(0); w += (code < 256 ? this.font.widths[code] / (this.font.cell / 8) : 5) + 1 }
    return w - 1
  }
  /** Draws text in the game's own pixel font. size = screen pixels per font pixel. */
  drawText(g, str, x, y, size, color = '#ffffff', shadow = true) {
    const font = this.font
    if (!font) { g.font = `${8 * size}px monospace`; g.fillStyle = color; g.textBaseline = 'top'; g.fillText(str, x, y); return }
    const unit = font.cell / 8
    const width = Math.max(1, Math.ceil((this.textWidth(str) + 2) * size)), height = Math.ceil(9 * size)
    const scratch = this._scratch ||= newCanvas(1, 1)
    scratch.width = width
    scratch.height = height
    const s = scratch.getContext('2d')
    const paint = (fill, dx, dy) => {
      s.globalCompositeOperation = 'source-over'
      s.clearRect(0, 0, width, height)
      s.imageSmoothingEnabled = false
      let cx = 0
      for (const ch of str) {
        const code = ch.charCodeAt(0) < 256 ? ch.charCodeAt(0) : 63
        const w = font.widths[code]
        if (w) s.drawImage(font.img, (code % 16) * font.cell, Math.floor(code / 16) * font.cell, w, font.cell, cx, 0, (w / unit) * size, 8 * size)
        cx += (w / unit + 1) * size
      }
      s.globalCompositeOperation = 'source-in'
      s.fillStyle = fill
      s.fillRect(0, 0, width, height)
      g.drawImage(scratch, x + dx, y + dy)
    }
    g.imageSmoothingEnabled = false
    if (shadow) paint(shadowOf(color), size, size)
    paint(color, 0, 0)
  }

  /** Minecraft-style name tag: the game's font on a see-through dark box. */
  nameTag(lines) {
    const THREE = this.THREE
    const scale = 4
    const widths = lines.map(line => this.textWidth(line.text))
    const w = Math.max(...widths) + 2, h = lines.length * 10 - 1
    const c = newCanvas((w + 2) * scale, (h + 2) * scale)
    const g = c.getContext('2d')
    lines.forEach((line, n) => {
      const lw = widths[n]
      const x0 = ((w - lw) / 2) * scale + scale, y0 = n * 10 * scale + scale
      g.fillStyle = 'rgba(0,0,0,0.25)'
      g.fillRect(x0 - scale, y0 - scale, (lw + 2) * scale, 9 * scale)
      this.drawText(g, line.text, x0, y0, scale, line.color || '#ffffff', false)
    })
    const texture = this.keep(new THREE.CanvasTexture(c))
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.LinearFilter
    const sprite = new THREE.Sprite(this.keep(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true })))
    sprite.scale.set((w + 2) * 0.025, (h + 2) * 0.025, 1)
    sprite.center.set(0.5, 0)
    sprite.renderOrder = 20
    return sprite
  }

  // ---------------------------------------------------------------------------------------------- models
  async loadModels(names) {
    let pending = [...new Set(names)].filter(name => !this.models.has(name))
    while (pending.length) {
      const files = await this.jar.read(pending.map(name => `models/${name}.json`))
      const next = new Set()
      for (const name of pending) {
        const bytes = files.get(`models/${name}.json`)
        let json = null
        try { json = bytes ? JSON.parse(text(bytes)) : null } catch { json = null }
        this.models.set(name, json)
        if (json?.parent && !json.parent.includes('builtin/')) {
          const parent = modelKey(json.parent)
          if (!this.models.has(parent)) next.add(parent)
        }
      }
      pending = [...next]
    }
  }
  resolve(name) {
    if (this.resolved.has(name)) return this.resolved.get(name)
    const chain = []
    let at = name, generated = false, handheld = false
    for (let guard = 0; at && guard < 16; guard++) {
      if (at.includes('builtin/generated')) { generated = true; break }
      if (at.includes('builtin/')) break
      if (at === 'item/handheld') handheld = true
      const json = this.models.get(at)
      if (!json) break
      chain.push(json)
      at = json.parent ? modelKey(json.parent) : null
    }
    const textures = {}
    for (let i = chain.length - 1; i >= 0; i--) Object.assign(textures, chain[i].textures || {})
    const elements = chain.find(json => json.elements)?.elements || null
    const ao = chain.find(json => json.ambientocclusion != null)?.ambientocclusion ?? true
    const model = { textures, elements, ao, generated, handheld, display: Object.assign({}, ...chain.map(j => j.display || {}).reverse()) }
    this.resolved.set(name, model)
    return model
  }
  texture(textures, ref) {
    // newer versions can write a texture as { sprite, force_translucent }
    const name = value => (value && typeof value === 'object' ? value.sprite : value)
    ref = name(ref)
    for (let guard = 0; typeof ref === 'string' && ref.startsWith('#') && guard < 10; guard++) ref = name(textures[ref.slice(1)])
    return typeof ref === 'string' ? texKey(ref) : null
  }

  async loadImages(paths) {
    const wanted = [...new Set(paths)].filter(path => path && !this.images.has(path))
    const files = await this.jar.read(wanted.map(path => `textures/${path}.png`))
    await Promise.all(wanted.map(async path => {
      const bytes = files.get(`textures/${path}.png`)
      if (!bytes) { this.images.set(path, null); return }
      try {
        const img = await bitmap(bytes)
        const size = img.width
        const data = imageData(img, size, Math.min(img.height, size))
        let layer = 0
        for (let i = 3; i < data.data.length; i += 4) {
          const a = data.data[i]
          if (a === 0) layer = Math.max(layer, 1)
          else if (a < 255) { layer = 2; break }
        }
        this.images.set(path, { img, size, layer, frames: Math.max(1, Math.floor(img.height / size)), data })
      } catch { this.images.set(path, null) }
    }))
  }

  /** Loads blockstates, models and textures for every block state and builds one texture atlas. */
  async prepareBlocks(states) {
    const parsed = [...new Set(states)].map(parseState).filter(s => s.ns === 'minecraft' && !AIR.has(s.name))
    const names = [...new Set(parsed.map(s => s.name))].filter(name => !this.blockstates.has(name))
    const files = await this.jar.read(names.map(name => `blockstates/${name}.json`))
    const modelNames = new Set()
    for (const name of names) {
      let json = null
      try { json = files.has(`blockstates/${name}.json`) ? JSON.parse(text(files.get(`blockstates/${name}.json`))) : null } catch { json = null }
      this.blockstates.set(name, json)
      const add = value => [].concat(value || []).forEach(v => v?.model && modelNames.add(modelKey(v.model)))
      if (json?.variants) Object.values(json.variants).forEach(add)
      if (json?.multipart) json.multipart.forEach(part => add(part.apply))
    }
    await this.loadModels(modelNames)
    const textures = new Set()
    for (const name of modelNames) {
      const model = this.resolve(name)
      for (const el of model.elements || []) for (const face of Object.values(el.faces || {})) textures.add(this.texture(model.textures, face.texture))
      if (!model.elements && model.textures.particle) textures.add(this.texture(model.textures, model.textures.particle))
    }
    await this.loadImages([...textures])
    this.buildAtlas()
  }

  buildAtlas() {
    const THREE = this.THREE
    const list = [...this.images.entries()].filter(([, image]) => image)
    if (this.atlas && list.length === this.atlasCount) return
    const cell = 32, pad = 8
    const per = Math.ceil(Math.sqrt(list.length || 1))
    let size = 64
    while (size < per * cell) size *= 2
    const canvas = newCanvas(size, size)
    const g = canvas.getContext('2d')
    g.imageSmoothingEnabled = false
    list.forEach(([path, image], i) => {
      const cx = (i % per) * cell, cy = Math.floor(i / per) * cell
      const s = image.size, img = image.img, x = cx + pad, y = cy + pad
      g.drawImage(img, 0, 0, s, s, x, y, 16, 16)
      g.drawImage(img, 0, 0, 1, s, cx, y, pad, 16)
      g.drawImage(img, s - 1, 0, 1, s, x + 16, y, pad, 16)
      g.drawImage(img, 0, 0, s, 1, x, cy, 16, pad)
      g.drawImage(img, 0, s - 1, s, 1, x, y + 16, 16, pad)
      g.drawImage(img, 0, 0, 1, 1, cx, cy, pad, pad)
      g.drawImage(img, s - 1, 0, 1, 1, x + 16, cy, pad, pad)
      g.drawImage(img, 0, s - 1, 1, 1, cx, y + 16, pad, pad)
      g.drawImage(img, s - 1, s - 1, 1, 1, x + 16, y + 16, pad, pad)
      this.tiles.set(path, { x, y, layer: image.layer })
    })
    this.atlasSize = size
    this.atlasCount = list.length
    if (this.atlas) this.atlas.dispose()
    const texture = new THREE.CanvasTexture(canvas)
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestMipmapLinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = 4
    texture.colorSpace = THREE.NoColorSpace
    this.atlas = texture
    this.materials?.forEach(material => { if (material.map !== this.waterTexture && material.map !== this.lavaTexture) material.map = texture; material.needsUpdate = true })
    this.entries.clear()
  }

  /** Every baked quad for one model with a blockstate rotation applied. */
  bake(name, rx = 0, ry = 0) {
    const model = this.resolve(name)
    const out = { quads: [], cube: false, opaque: false }
    const elements = model.elements || (model.textures.particle && /chest|shulker_box/.test(name)
      ? [{ from: [1, 0, 1], to: [15, 14, 15], faces: Object.fromEntries(DIR_NAMES.map(d => [d, { texture: '#particle' }])) }] : [])
    const W = this.atlasSize
    for (const el of elements) {
      const f = el.from, t = el.to
      const full = !el.rotation && f.every(v => v === 0) && t.every(v => v === 16)
      let faces = 0, solid = 0
      for (const [key, face] of Object.entries(el.faces || {})) {
        const dir = DIR_NAMES.indexOf(key === 'bottom' ? 'down' : key)
        if (dir < 0) continue
        const tex = this.texture(model.textures, face.texture)
        const tile = this.tiles.get(tex)
        if (!tile) continue
        let pts = faceCorners(dir, f, t)
        const [u0, v0, u1, v1] = face.uv || defaultUV(dir, f, t)
        const U = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]]
        const r = (((face.rotation || 0) / 90) % 4 + 4) % 4
        const uv = []
        for (let i = 0; i < 4; i++) { const [u, v] = U[(i + r) % 4]; uv.push((tile.x + u) / W, 1 - (tile.y + v) / W) }
        if (el.rotation) pts = pts.map(p => rotate(p, el.rotation.axis, el.rotation.angle, el.rotation.origin, el.rotation.rescale))
        if (rx) pts = pts.map(p => rotate(p, 'x', -rx))
        if (ry) pts = pts.map(p => rotate(p, 'y', -ry))
        const e1 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]]
        const e2 = [pts[2][0] - pts[0][0], pts[2][1] - pts[0][1], pts[2][2] - pts[0][2]]
        const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
        const len = Math.hypot(...n) || 1
        const normal = n.map(v => v / len)
        const fdir = rotateDir(dir, rx, ry)
        const axis = AXIS[fdir], plane = DIRS[fdir][axis] > 0 ? 16 : 0
        const edge = !el.rotation && pts.every(p => Math.abs(p[axis] - plane) < 1e-3)
        const cullName = face.cullface === 'bottom' ? 'down' : face.cullface
        out.quads.push({
          p: pts.flat().map(v => v / 16), uv, dir: fdir, edge, layer: tile.layer,
          cull: cullName ? rotateDir(DIR_NAMES.indexOf(cullName), rx, ry) : -1,
          tint: face.tintindex ?? -1, shade: el.shade === false ? 1 : diffuse(normal),
        })
        faces++
        if (tile.layer === 0) solid++
      }
      if (full && faces === 6) { out.cube = true; if (solid === 6) out.opaque = true }
    }
    out.ao = model.ao !== false
    return out
  }

  /** Render data for one block state string, cached. */
  entry(state) {
    if (this.entries.has(state)) return this.entries.get(state)
    const { ns, name, props } = parseState(state)
    const entry = { state, name, props, air: false, fill: false, options: null, cube: false, opaque: false, ao: true, fluid: null, level: 0, emit: 0, opacity: 0, tint: [1, 1, 1] }
    if (state === 'gl:fill') Object.assign(entry, { fill: true, cube: true, opaque: true, opacity: 15 })
    else if (ns !== 'minecraft' || AIR.has(name)) entry.air = true
    else {
      if (name === 'water' || name === 'lava') { entry.fluid = name; entry.level = Number(props.level || 0) }
      else if (props.waterlogged === 'true' || ALWAYS_WATER.has(name)) entry.fluid = 'water'
      const bs = this.blockstates.get(name)
      const options = []
      if (bs?.variants) {
        const keys = Object.keys(bs.variants)
        const key = keys.find(k => k === '' || k.split(',').every(kv => { const [a, b] = kv.split('='); return props[a] === b })) ?? keys[0]
        for (const v of [].concat(bs.variants[key] || [])) options.push({ weight: v.weight ?? 1, parts: [v] })
      } else if (bs?.multipart) {
        const match = when => when.OR ? when.OR.some(match) : when.AND ? when.AND.every(match)
          : Object.entries(when).every(([k, v]) => String(v).split('|').includes(props[k] ?? ''))
        const parts = bs.multipart.filter(part => !part.when || match(part.when)).map(part => [].concat(part.apply)[0])
        options.push({ weight: 1, parts })
      }
      entry.options = options.map(option => {
        const baked = option.parts.map(part => this.bake(modelKey(part.model), part.x || 0, part.y || 0))
        return { weight: option.weight, quads: baked.flatMap(b => b.quads), cube: baked.some(b => b.cube), opaque: baked.some(b => b.opaque), ao: baked.every(b => b.ao) }
      })
      entry.totalWeight = entry.options.reduce((sum, o) => sum + o.weight, 0)
      entry.cube = entry.options.length > 0 && entry.options.every(o => o.cube)
      entry.opaque = entry.options.length > 0 && entry.options.every(o => o.opaque)
      entry.ao = entry.options.every(o => o.ao)
      entry.leaves = LEAVES.test(name)
      entry.emit = emission(name, props)
      entry.opacity = entry.opaque ? 15 : entry.leaves || entry.fluid || name === 'ice' || name === 'cobweb' ? 1 : 0
      entry.tint = this.tintFor(name, props)
      if (!entry.options.length && !entry.fluid) entry.air = true
    }
    this.entries.set(state, entry)
    return entry
  }

  setBiome(biome) {
    this.biome = BIOMES[biome] ? biome : 'plains'
    this.entries.clear()
  }
  colormap(map, fallback) {
    const [temp, down, grassHex, foliageHex] = BIOMES[this.biome] || BIOMES.plains
    if (map === 'grass' && grassHex) return hexRGB(grassHex)
    if (map === 'foliage' && foliageHex) return hexRGB(foliageHex)
    const img = this.colormaps?.[map]
    if (!img) return hexRGB(fallback)
    const t = clamp(temp, 0, 1), d = clamp(down, 0, 1) * t
    const x = Math.floor((1 - t) * 255), y = Math.floor((1 - d) * 255)
    const i = (y * img.width + x) * 4
    return [img.data[i] / 255, img.data[i + 1] / 255, img.data[i + 2] / 255]
  }
  waterColor() { return hexRGB((BIOMES[this.biome] || [])[4] || '#3f76e4') }
  tintFor(name, props) {
    if (name === 'water' || name === 'bubble_column') return this.waterColor()
    if (name === 'spruce_leaves') return hexRGB('#619961')
    if (name === 'birch_leaves') return hexRGB('#80a755')
    if (name === 'lily_pad') return hexRGB('#208030')
    if (/^(oak|jungle|acacia|dark_oak|mangrove)_leaves$|^vine$/.test(name)) return this.colormap('foliage', '#48b518')
    if (name === 'leaf_litter') return this.colormap('dry', '#a7814a')
    if (name === 'redstone_wire') {
      const f = Number(props.power || 0) / 15
      return [f * 0.6 + (f > 0 ? 0.4 : 0.3), clamp(f * f * 0.7 - 0.5, 0, 1), clamp(f * f * 0.6 - 0.7, 0, 1)]
    }
    if (/^attached_(melon|pumpkin)_stem$/.test(name)) return hexRGB('#e0c71c')
    if (/^(melon|pumpkin)_stem$/.test(name)) { const a = Number(props.age || 0); return [a * 32 / 255, (255 - a * 8) / 255, a * 4 / 255] }
    return this.colormap('grass', '#91bd59')
  }

  // ---------------------------------------------------------------------------------------------- world meshing
  /**
   * Builds the meshes for a block grid. grid holds palette indices at (y * depth + z) * width + x.
   * changes: [{ x, y, z, states: [{ from, to, state }] }] for blocks that were broken or placed during the replay.
   */
  buildWorld({ size, origin, grid, palette, changes = [] }) {
    const THREE = this.THREE
    const [W, H, D] = size
    const entries = palette.map(state => this.entry(state))
    const N = W * H * D
    const at = (x, y, z) => (y * D + z) * W + x
    const changed = new Set(changes.map(c => at(c.x, c.y, c.z)))
    const opacity = new Uint8Array(N), cube = new Uint8Array(N)
    for (let i = 0; i < N; i++) {
      const e = entries[grid[i]]
      opacity[i] = changed.has(i) ? 0 : e.opacity
      cube[i] = e.cube && !changed.has(i) ? 1 : 0
    }
    // sky light straight down, then spread; block light from glowing blocks
    const sky = new Uint8Array(N), blk = new Uint8Array(N)
    const queue = new Int32Array(Math.min(N * 2, 6e6))
    const spread = (light, head, tail) => {
      while (head !== tail) {
        const i = queue[head]; head = (head + 1) % queue.length
        const level = light[i]
        if (level <= 1) continue
        const x = i % W, z = Math.floor(i / W) % D, y = Math.floor(i / (W * D))
        for (let d = 0; d < 6; d++) {
          const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2]
          if (nx < 0 || ny < 0 || nz < 0 || nx >= W || ny >= H || nz >= D) continue
          const n = at(nx, ny, nz)
          if (opacity[n] >= 15) continue
          const next = level - Math.max(1, opacity[n])
          if (next > light[n]) { light[n] = next; queue[tail] = n; tail = (tail + 1) % queue.length }
        }
      }
    }
    let tail = 0
    for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
      let level = 15
      for (let y = H - 1; y >= 0; y--) {
        const i = at(x, y, z)
        if (opacity[i] >= 15) break
        level -= opacity[i]
        if (level <= 0) break
        sky[i] = level
        queue[tail++] = i
      }
    }
    spread(sky, 0, tail)
    tail = 0
    for (let i = 0; i < N; i++) { const e = entries[grid[i]].emit; if (e) { blk[i] = e; queue[tail++] = i } }
    spread(blk, 0, tail)

    const lightAt = (x, y, z) => {
      if (y >= H) return 15
      if (x < 0 || z < 0 || y < 0 || x >= W || z >= D) return 15
      const i = at(x, y, z)
      return Math.max(sky[i], blk[i])
    }
    const occludes = (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < W && y < H && z < D && cube[at(x, y, z)] === 1
    const entryAt = (x, y, z) => {
      if (y >= H) return null
      if (x < 0 || z < 0 || y < 0 || x >= W || z >= D) return 'edge'
      const i = at(x, y, z)
      return changed.has(i) ? null : entries[grid[i]]
    }
    const culled = (self, x, y, z, dir) => {
      const n = entryAt(x + DIRS[dir][0], y + DIRS[dir][1], z + DIRS[dir][2])
      if (n === 'edge') return true
      if (!n) return false
      if (n.opaque) return true
      return n.cube && self.cube && n.name === self.name && !self.leaves
    }

    const layers = [new Buffers(), new Buffers(), new Buffers()]
    const fluids = { water: new Buffers(), lava: new Buffers() }
    const emitBlock = (e, x, y, z, layersOut, fluidsOut) => {
      if (e.options?.length) {
        let option = e.options[0]
        if (e.options.length > 1) {
          let pick = (hash3(x + origin[0], y + origin[1], z + origin[2]) / 65536) * e.totalWeight
          for (const o of e.options) { pick -= o.weight; if (pick < 0) { option = o; break } }
        }
        for (const q of option.quads) {
          if (q.cull >= 0 && culled(e, x, y, z, q.cull)) continue
          const buffer = layersOut[q.layer]
          const tint = q.tint >= 0 ? e.tint : null
          const d = DIRS[q.dir]
          let ao0 = 0, ao2 = 0, ao1 = 0, ao3 = 0
          for (let v = 0; v < 4; v++) {
            const px = q.p[v * 3], py = q.p[v * 3 + 1], pz = q.p[v * 3 + 2]
            let light, ao = 1
            if (q.edge) {
              const bx = x + d[0], by = y + d[1], bz = z + d[2]
              const [ta, tb] = TANGENTS[q.dir]
              const local = [px, py, pz]
              const sa = local[ta] > 0.5 ? 1 : -1, sb = local[tb] > 0.5 ? 1 : -1
              const oa = [0, 0, 0], ob = [0, 0, 0]
              oa[ta] = sa; ob[tb] = sb
              const s1 = occludes(bx + oa[0], by + oa[1], bz + oa[2]), s2 = occludes(bx + ob[0], by + ob[1], bz + ob[2])
              const c = occludes(bx + oa[0] + ob[0], by + oa[1] + ob[1], bz + oa[2] + ob[2])
              const level = s1 && s2 ? 3 : (s1 ? 1 : 0) + (s2 ? 1 : 0) + (c ? 1 : 0)
              if (e.ao) ao = AO[level]
              let sum = lightAt(bx, by, bz), count = 1
              if (!s1) { sum += lightAt(bx + oa[0], by + oa[1], bz + oa[2]); count++ }
              if (!s2) { sum += lightAt(bx + ob[0], by + ob[1], bz + ob[2]); count++ }
              if (!c && !(s1 && s2)) { sum += lightAt(bx + oa[0] + ob[0], by + oa[1] + ob[1], bz + oa[2] + ob[2]); count++ }
              light = sum / count
              if (v === 0) ao0 = ao * light; else if (v === 1) ao1 = ao * light; else if (v === 2) ao2 = ao * light; else ao3 = ao * light
            } else light = lightAt(x, y, z)
            const lit = brightness(light), k = q.shade * ao * lit
            buffer.vertex(x + px, y + py, z + pz, q.uv[v * 2], q.uv[v * 2 + 1], (tint ? tint[0] : 1) * k, (tint ? tint[1] : 1) * k, (tint ? tint[2] : 1) * k, lit)
          }
          buffer.flip.push(q.edge && ao0 + ao2 < ao1 + ao3)
        }
      }
      if (e.fluid) emitFluid(e, x, y, z, fluidsOut[e.fluid])
    }
    const emitFluid = (e, x, y, z, buffer) => {
      const above = entryAt(x, y + 1, z)
      const height = above && above !== 'edge' && above.fluid === e.fluid ? 1 : e.level === 0 || e.level >= 8 ? 0.889 : Math.max(0.12, (8 - e.level) / 9)
      const color = e.fluid === 'water' ? this.waterColor() : [1, 1, 1]
      for (let dir = 0; dir < 6; dir++) {
        const n = entryAt(x + DIRS[dir][0], y + DIRS[dir][1], z + DIRS[dir][2])
        if (n === 'edge' || (n && (n.fluid === e.fluid || (n.opaque && dir !== 1) || (dir === 1 && n.opaque)))) continue
        const pts = faceCorners(dir, [0, 0, 0], [1, height, 1])
        const light = e.fluid === 'lava' ? 15 : lightAt(x + DIRS[dir][0], y + DIRS[dir][1], z + DIRS[dir][2])
        const lit = brightness(light), k = FACE_SHADE[dir] * lit
        const uvs = dir < 2 ? [[0, 0], [0, 1], [1, 1], [1, 0]] : [[0, 1 - height], [0, 1], [1, 1], [1, 1 - height]]
        for (let v = 0; v < 4; v++) buffer.vertex(x + pts[v][0], y + pts[v][1], z + pts[v][2], uvs[v][0], 1 - uvs[v][1], color[0] * k, color[1] * k, color[2] * k, lit)
        buffer.flip.push(false)
      }
    }
    for (let y = 0; y < H; y++) for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) {
      const i = at(x, y, z)
      const e = entries[grid[i]]
      if (e.air || e.fill || changed.has(i)) continue
      emitBlock(e, x, y, z, layers, fluids)
    }

    const group = new THREE.Group()
    group.position.set(origin[0], origin[1], origin[2])
    const materials = this.worldMaterials()
    const add = (buffers, material, order) => {
      const geometry = buffers.geometry(THREE)
      if (!geometry) return null
      this.keep(geometry)
      const mesh = new THREE.Mesh(geometry, material)
      mesh.renderOrder = order
      mesh.matrixAutoUpdate = false
      group.add(mesh)
      mesh.updateMatrix()
      return mesh
    }
    add(layers[0], materials.opaque, 0)
    add(layers[1], materials.cutout, 1)
    add(fluids.lava, materials.lava, 2)
    add(layers[2], materials.translucent, 3)
    add(fluids.water, materials.water, 4)

    // blocks that changed during the replay: one small mesh per state, shown only while that state was live
    const dynamic = []
    for (const change of changes) {
      for (const span of change.states) {
        const e = this.entry(span.state)
        if (e.air) continue
        const out = [new Buffers(), new Buffers(), new Buffers()], outFluids = { water: new Buffers(), lava: new Buffers() }
        emitBlock(e, change.x, change.y, change.z, out, outFluids)
        const meshes = [add(out[0], materials.opaque, 0), add(out[1], materials.cutout, 1), add(out[2], materials.translucent, 3),
          add(outFluids.water, materials.water, 4), add(outFluids.lava, materials.lava, 2)].filter(Boolean)
        dynamic.push({ from: span.from, to: span.to, meshes })
      }
    }
    let bright = false
    return {
      group,
      /** Full bright: everything as if it stood in daylight. Shading and block tints stay. */
      setBright(on) {
        if (on === bright) return
        bright = on
        for (const mesh of group.children) {
          const color = mesh.geometry.getAttribute('color'), lit = mesh.geometry.userData.lit
          for (let i = 0; i < lit.length; i++) {
            const f = on ? 1 / lit[i] : lit[i]
            color.array[i * 3] *= f; color.array[i * 3 + 1] *= f; color.array[i * 3 + 2] *= f
          }
          color.needsUpdate = true
        }
      },
      update(t) { for (const d of dynamic) { const on = t >= d.from && t < d.to; for (const m of d.meshes) m.visible = on } },
      /** 0..1 brightness at a world position, for lighting players. */
      brightnessAt(wx, wy, wz) { return bright ? 1 : brightness(lightAt(Math.floor(wx - origin[0]), Math.floor(wy - origin[1] + 0.5), Math.floor(wz - origin[2]))) },
      /** Ground height under a world x/z, or null. */
      groundAt(wx, wy, wz) {
        const x = Math.floor(wx - origin[0]), z = Math.floor(wz - origin[2])
        for (let y = Math.min(H - 1, Math.floor(wy - origin[1])); y >= 0; y--) {
          if (x < 0 || z < 0 || x >= W || z >= D) return null
          if (cube[at(x, y, z)]) return y + 1 + origin[1]
        }
        return null
      },
    }
  }

  worldMaterials() {
    if (this.materials) return this.materialSet
    const THREE = this.THREE
    const basic = extra => this.keep(new THREE.MeshBasicMaterial({ map: this.atlas, vertexColors: true, ...extra }))
    const strip = (img, frames) => {
      const c = newCanvas(img.width, img.height)
      c.getContext('2d').drawImage(img, 0, 0)
      const texture = this.keep(new THREE.CanvasTexture(c))
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.generateMipmaps = false
      texture.colorSpace = THREE.NoColorSpace
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(1, 1 / frames)
      this.ticking.push(now => { texture.offset.y = 1 - (Math.floor(now / 100) % frames + 1) / frames })
      return texture
    }
    const waterFrames = this.waterImage ? Math.floor(this.waterImage.height / this.waterImage.width) : 1
    const lavaFrames = this.lavaImage ? Math.floor(this.lavaImage.height / this.lavaImage.width) : 1
    this.waterTexture = this.waterImage ? strip(this.waterImage, waterFrames) : null
    this.lavaTexture = this.lavaImage ? strip(this.lavaImage, lavaFrames) : null
    this.materialSet = {
      opaque: basic({}),
      cutout: basic({ alphaTest: 0.5, side: THREE.DoubleSide }),
      translucent: basic({ transparent: true, depthWrite: false }),
      water: this.keep(new THREE.MeshBasicMaterial({ map: this.waterTexture, vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: this.waterTexture ? 1 : 0.7 })),
      lava: this.keep(new THREE.MeshBasicMaterial({ map: this.lavaTexture, vertexColors: true })),
    }
    this.materials = [this.materialSet.opaque, this.materialSet.cutout, this.materialSet.translucent]
    return this.materialSet
  }

  tick(now) { for (const fn of this.ticking) fn(now) }

  // ---------------------------------------------------------------------------------------------- sky
  sky(scene, biome, center) {
    const THREE = this.THREE
    const top = skyColor(biome)
    const fog = [0.753, 0.847, 1]
    const horizon = [fog[0] * 0.6 + top[0] * 0.4, fog[1] * 0.6 + top[1] * 0.4, fog[2] * 0.6 + top[2] * 0.4]
    const group = new THREE.Group()
    const sphere = new THREE.Mesh(this.keep(new THREE.SphereGeometry(400, 32, 16)), this.keep(new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(...top) }, bottom: { value: new THREE.Color(...horizon) } },
      vertexShader: 'varying vec3 vPos; void main(){ vPos = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vPos; void main(){ float h = clamp(vPos.y * 2.2, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, h), 1.0); }',
    })))
    sphere.renderOrder = -10
    group.add(sphere)
    if (this.sunImage) {
      const texture = this.keep(new THREE.CanvasTexture((() => { const c = newCanvas(this.sunImage.width, this.sunImage.height); c.getContext('2d').drawImage(this.sunImage, 0, 0); return c })()))
      texture.magFilter = THREE.NearestFilter
      const sun = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(60, 60)), this.keep(new THREE.MeshBasicMaterial({ map: texture, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })))
      sun.position.set(120, 300, 60)
      sun.lookAt(0, 0, 0)
      sun.renderOrder = -9
      group.add(sun)
    }
    scene.add(group)
    scene.background = new THREE.Color(...horizon)
    let clouds = null
    if (this.cloudsImage) {
      const c = newCanvas(this.cloudsImage.width, this.cloudsImage.height)
      c.getContext('2d').drawImage(this.cloudsImage, 0, 0)
      const texture = this.keep(new THREE.CanvasTexture(c))
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(2, 2)
      clouds = new THREE.Mesh(this.keep(new THREE.PlaneGeometry(6144, 6144)), this.keep(new THREE.MeshBasicMaterial({ map: texture, transparent: true, opacity: 0.8, depthWrite: false, fog: false, side: THREE.DoubleSide })))
      clouds.rotation.x = -Math.PI / 2
      clouds.position.set(center.x, 192.33, center.z)
      clouds.renderOrder = -8
      scene.add(clouds)
      this.ticking.push(now => { texture.offset.x = (now / 1000) * 0.6 / 6144 * 2 })
    }
    return { group, horizon, clouds }
  }

  // ---------------------------------------------------------------------------------------------- items
  async prepareItems(names) {
    const wanted = [...new Set(names.filter(Boolean).map(name => name.replace('*', '')))].filter(name => !this.items.has(name))
    if (!wanted.length) return
    const files = await this.jar.read(wanted.map(name => `items/${name}.json`))
    const modelOf = {}
    for (const name of wanted) {
      let json = null
      try { json = files.has(`items/${name}.json`) ? JSON.parse(text(files.get(`items/${name}.json`))) : null } catch { json = null }
      let found = null
      const walk = node => {
        if (found || !node || typeof node !== 'object') return
        if (typeof node.model === 'string' && (!node.type || node.type.endsWith('model'))) { found = node.model; return }
        for (const value of Object.values(node)) walk(value)
      }
      walk(json?.model)
      modelOf[name] = found ? modelKey(found) : `item/${name}`
    }
    await this.loadModels(Object.values(modelOf))
    const blockStates = []
    const textures = []
    for (const name of wanted) {
      const model = this.resolve(modelOf[name])
      if (model.generated || !model.elements) {
        const layers = Object.keys(model.textures).filter(k => /^layer\d$/.test(k)).sort().map(k => this.texture(model.textures, model.textures[k]))
        this.items.set(name, { kind: 'sprite', layers: layers.length ? layers : [`item/${name}`], handheld: model.handheld })
        textures.push(...(layers.length ? layers : [`item/${name}`]))
      } else {
        this.items.set(name, { kind: 'block', model: modelOf[name], display: model.display })
        blockStates.push(name)
      }
    }
    await this.loadImages(textures)
    if (blockStates.length) {
      const models = blockStates.map(name => this.items.get(name).model)
      const tex = new Set()
      for (const m of models) { const r = this.resolve(m); for (const el of r.elements || []) for (const f of Object.values(el.faces || {})) tex.add(this.texture(r.textures, f.texture)) }
      await this.loadImages([...tex])
    }
  }

  /** A 3D held item: extruded sprite like the game, or a small block. */
  itemMesh(name) {
    const THREE = this.THREE
    const enchanted = name?.endsWith('*')
    const info = this.items.get(name?.replace('*', ''))
    if (!info) return null
    const group = new THREE.Group()
    if (info.kind === 'sprite') {
      const image = this.images.get(info.layers[0])
      if (!image) return null
      const geometry = this.keep(this.spriteGeometry(image.data))
      const texture = this.keep(new THREE.CanvasTexture((() => { const c = newCanvas(image.size, image.size); c.getContext('2d').putImageData(image.data, 0, 0); return c })()))
      texture.magFilter = THREE.NearestFilter
      texture.minFilter = THREE.NearestFilter
      texture.colorSpace = THREE.NoColorSpace
      const leather = /^leather_/.test(name)
      const mesh = new THREE.Mesh(geometry, this.keep(new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5, color: leather ? '#a06540' : '#ffffff' })))
      group.add(mesh)
      if (enchanted && this.glintImage) group.add(new THREE.Mesh(geometry, this.glintMaterial(info.layers[0], image)))
      group.userData.handheld = info.handheld
    } else {
      const baked = this.bake(info.model)
      const buffers = [new Buffers(), new Buffers(), new Buffers()]
      for (const q of baked.quads) {
        const tint = q.tint >= 0 ? this.colormap('grass', '#91bd59') : [1, 1, 1]
        for (let v = 0; v < 4; v++) buffers[q.layer].vertex(q.p[v * 3] - 0.5, q.p[v * 3 + 1] - 0.5, q.p[v * 3 + 2] - 0.5, q.uv[v * 2], q.uv[v * 2 + 1], tint[0] * q.shade, tint[1] * q.shade, tint[2] * q.shade)
        buffers[q.layer].flip.push(false)
      }
      const materials = this.worldMaterials()
      buffers.forEach((b, layer) => { const g = b.geometry(THREE); if (g) group.add(new THREE.Mesh(this.keep(g), [materials.opaque, materials.cutout, materials.translucent][layer])) })
      group.userData.block = true
    }
    return group
  }
  /** The enchantment shimmer, cut to the item's shape. */
  glintMaterial(key, image) {
    const THREE = this.THREE
    this._glints ||= new Map()
    if (this._glints.has(key)) return this._glints.get(key)
    if (!this._glintTexture) {
      const c = newCanvas(this.glintImage.width, this.glintImage.height)
      c.getContext('2d').drawImage(this.glintImage, 0, 0)
      const texture = this.keep(new THREE.CanvasTexture(c))
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping
      texture.repeat.set(0.5, 0.5)
      texture.rotation = 0.17
      this.ticking.push(now => { texture.offset.x = (now % 3000) / 3000; texture.offset.y = (now % 30000) / 30000 })
      this._glintTexture = texture
    }
    const mask = newCanvas(image.size, image.size)
    const g = mask.getContext('2d')
    const pixels = g.createImageData(image.size, image.size)
    for (let i = 0; i < pixels.data.length; i += 4) {
      const on = image.data.data[i + 3] > 127 ? 255 : 0
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = on
      pixels.data[i + 3] = 255
    }
    g.putImageData(pixels, 0, 0)
    const alphaMap = this.keep(new THREE.CanvasTexture(mask))
    alphaMap.magFilter = THREE.NearestFilter
    alphaMap.minFilter = THREE.NearestFilter
    const material = this.keep(new THREE.MeshBasicMaterial({ map: this._glintTexture, alphaMap, alphaTest: 0.5, color: '#8040cc', transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, depthFunc: THREE.LessEqualDepth }))
    this._glints.set(key, material)
    return material
  }
  spriteGeometry(data) {
    const THREE = this.THREE
    const w = data.width, h = data.height, px = data.data
    const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && px[(y * w + x) * 4 + 3] > 127
    const pos = [], uv = [], nor = [], index = []
    const t = 0.5 / 16
    const quad = (a, b, c, d, n, uvs) => {
      const base = pos.length / 3
      pos.push(...a, ...b, ...c, ...d)
      uv.push(...uvs)
      for (let i = 0; i < 4; i++) nor.push(...n)
      index.push(base, base + 1, base + 2, base, base + 2, base + 3)
    }
    quad([-0.5, 0.5, t], [-0.5, -0.5, t], [0.5, -0.5, t], [0.5, 0.5, t], [0, 0, 1], [0, 1, 0, 0, 1, 0, 1, 1])
    quad([0.5, 0.5, -t], [0.5, -0.5, -t], [-0.5, -0.5, -t], [-0.5, 0.5, -t], [0, 0, -1], [1, 1, 1, 0, 0, 0, 0, 1])
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (!solid(x, y)) continue
      const x0 = x / w - 0.5, x1 = (x + 1) / w - 0.5, y0 = 0.5 - (y + 1) / h, y1 = 0.5 - y / h
      const u = (x + 0.5) / w, v = 1 - (y + 0.5) / h
      const uvs = [u, v, u, v, u, v, u, v]
      if (!solid(x - 1, y)) quad([x0, y1, -t], [x0, y0, -t], [x0, y0, t], [x0, y1, t], [-1, 0, 0], uvs)
      if (!solid(x + 1, y)) quad([x1, y1, t], [x1, y0, t], [x1, y0, -t], [x1, y1, -t], [1, 0, 0], uvs)
      if (!solid(x, y - 1)) quad([x0, y1, -t], [x0, y1, t], [x1, y1, t], [x1, y1, -t], [0, 1, 0], uvs)
      if (!solid(x, y + 1)) quad([x0, y0, t], [x0, y0, -t], [x1, y0, -t], [x1, y0, t], [0, -1, 0], uvs)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
    geometry.setIndex(index)
    return geometry
  }
  /** 16x16 inventory icon (a canvas) for the HUD hotbar. */
  icon(name, renderer) {
    const key = name?.replace('*', '')
    if (!key) return null
    if (this.icons.has(key)) return this.icons.get(key)
    const info = this.items.get(key)
    let canvas = null
    if (info?.kind === 'sprite') {
      const image = this.images.get(info.layers[0])
      if (image) {
        canvas = newCanvas(image.size, image.size)
        const g = canvas.getContext('2d')
        g.putImageData(image.data, 0, 0)
        if (/^leather_/.test(key)) { g.globalCompositeOperation = 'multiply'; g.fillStyle = '#a06540'; g.fillRect(0, 0, image.size, image.size); g.globalCompositeOperation = 'destination-in'; g.putImageData(image.data, 0, 0) }
      }
    } else if (info?.kind === 'block' && renderer) {
      const THREE = this.THREE
      const mesh = this.itemMesh(key)
      if (mesh) {
        const scene = new THREE.Scene()
        scene.add(new THREE.AmbientLight('#ffffff', 3))
        mesh.rotation.set(Math.PI / 6, Math.PI / 4 + Math.PI, 0, 'XYZ')
        scene.add(mesh)
        const camera = new THREE.OrthographicCamera(-0.85, 0.85, 0.85, -0.85, 0.1, 10)
        camera.position.set(0, 0, 3)
        const target = new THREE.WebGLRenderTarget(64, 64)
        const old = renderer.getRenderTarget()
        const oldColor = new THREE.Color(), oldAlpha = renderer.getClearAlpha()
        renderer.getClearColor(oldColor)
        renderer.setRenderTarget(target)
        renderer.setClearColor(0x000000, 0)
        renderer.clear()
        renderer.render(scene, camera)
        const pixels = new Uint8Array(64 * 64 * 4)
        renderer.readRenderTargetPixels(target, 0, 0, 64, 64, pixels)
        renderer.setRenderTarget(old)
        renderer.setClearColor(oldColor, oldAlpha)
        target.dispose()
        canvas = newCanvas(64, 64)
        const img = canvas.getContext('2d').createImageData(64, 64)
        for (let y = 0; y < 64; y++) img.data.set(pixels.subarray((63 - y) * 256, (64 - y) * 256), y * 256)
        canvas.getContext('2d').putImageData(img, 0, 0)
      }
    }
    this.icons.set(key, canvas)
    return canvas
  }

  // ---------------------------------------------------------------------------------------------- players
  async skin(url, uuid) {
    let img = null
    if (url) {
      try {
        const cached = await cacheGet(`skins/${url.split('/').pop()}`)
        const bytes = cached || new Uint8Array(await (await fetch(url, { mode: 'cors' })).arrayBuffer())
        if (!cached) cachePut(`skins/${url.split('/').pop()}`, bytes)
        img = await bitmap(bytes)
      } catch { img = null }
    }
    let slim = null
    if (!img) {
      const index = defaultSkinIndex(uuid)
      const model = index < 9 ? 'slim' : 'wide'
      img = this.defaultSkins[`${model}/${SKINS[index % 9]}`] || this.defaultSkins['wide/steve']
      slim = model === 'slim'
    }
    if (!img) return null
    const c = newCanvas(64, 64)
    const g = c.getContext('2d')
    g.imageSmoothingEnabled = false
    if (img.height === 32) {
      g.drawImage(img, 0, 0)
      // old 64x32 skins: the left arm and leg are mirrored copies of the right ones
      const mirror = (sx, sy, dx, dy) => { g.save(); g.translate(dx + 16, dy); g.scale(-1, 1); g.drawImage(img, sx, sy, 16, 16, 0, 0, 16, 16); g.restore() }
      mirror(0, 16, 16, 48)
      mirror(40, 16, 32, 48)
    } else g.drawImage(img, 0, 0, 64, 64)
    return { canvas: c, slim }
  }

  /** A Minecraft player model with the real skin, armour layers and held items. */
  playerModel({ skin, slim, name, sub }) {
    const THREE = this.THREE
    const PX = 0.9375 / 16
    const skinTexture = this.keep(new THREE.CanvasTexture(skin))
    skinTexture.magFilter = THREE.NearestFilter
    skinTexture.minFilter = THREE.NearestFilter
    skinTexture.colorSpace = THREE.NoColorSpace
    const base = this.keep(new THREE.MeshLambertMaterial({ map: skinTexture, alphaTest: 0.5 }))
    const overlay = this.keep(new THREE.MeshLambertMaterial({ map: skinTexture, alphaTest: 0.5, side: THREE.DoubleSide }))
    const box = (x0, y0, z0, x1, y1, z1, u, v, inflate, material, tw = 64, th = 64, mirror = false) => {
      const geometry = this.keep(boxGeometry(THREE, x0 - inflate, y0 - inflate, z0 - inflate, x1 + inflate, y1 + inflate, z1 + inflate, PX, u, v, x1 - x0, y1 - y0, z1 - z0, tw, th, mirror))
      return new THREE.Mesh(geometry, material)
    }
    const part = (px, py, pz) => { const g = new THREE.Group(); g.position.set(px * PX, py * PX, pz * PX); return g }
    const root = new THREE.Group()
    const body = part(0, 24, 0)
    root.add(body)
    body.add(box(-4, -12, -2, 4, 0, 2, 16, 16, 0, base), box(-4, -12, -2, 4, 0, 2, 16, 32, 0.25, overlay))
    const head = part(0, 24, 0)
    head.add(box(-4, 0, -4, 4, 8, 4, 0, 0, 0, base), box(-4, 0, -4, 4, 8, 4, 32, 0, 0.5, overlay))
    const aw = slim ? 3 : 4
    const rightArm = part(-5, 22, 0), leftArm = part(5, 22, 0)
    rightArm.add(box(-3 + (slim ? 1 : 0), -10, -2, 1, 2, 2, 40, 16, 0, base), box(-3 + (slim ? 1 : 0), -10, -2, 1, 2, 2, 40, 32, 0.25, overlay))
    leftArm.add(box(-1, -10, -2, -1 + aw, 2, 2, 32, 48, 0, base), box(-1, -10, -2, -1 + aw, 2, 2, 48, 48, 0.25, overlay))
    const rightLeg = part(-1.9, 12, 0), leftLeg = part(1.9, 12, 0)
    rightLeg.add(box(-2, -12, -2, 2, 0, 2, 0, 16, 0, base), box(-2, -12, -2, 2, 0, 2, 0, 32, 0.25, overlay))
    leftLeg.add(box(-2, -12, -2, 2, 0, 2, 16, 48, 0, base), box(-2, -12, -2, 2, 0, 2, 0, 48, 0.25, overlay))
    root.add(head, rightArm, leftArm, rightLeg, leftLeg)

    // armour: one material per slot so each piece can show its own texture
    const armor = { helmet: null, chest: null, legs: null, boots: null }
    const armorMaterial = () => this.keep(new THREE.MeshLambertMaterial({ alphaTest: 0.5, side: THREE.DoubleSide, visible: false }))
    const slots = { helmet: armorMaterial(), chest: armorMaterial(), legs: armorMaterial(), boots: armorMaterial() }
    head.add(box(-4, 0, -4, 4, 8, 4, 0, 0, 1, slots.helmet, 64, 32))
    body.add(box(-4, -12, -2, 4, 0, 2, 16, 16, 1, slots.chest, 64, 32))
    rightArm.add(box(-3, -10, -2, 1, 2, 2, 40, 16, 1, slots.chest, 64, 32))
    leftArm.add(box(-1, -10, -2, 3, 2, 2, 40, 16, 1, slots.chest, 64, 32, true))
    body.add(box(-4, -12, -2, 4, 0, 2, 16, 16, 0.5, slots.legs, 64, 32))
    rightLeg.add(box(-2, -12, -2, 2, 0, 2, 0, 16, 0.5, slots.legs, 64, 32))
    leftLeg.add(box(-2, -12, -2, 2, 0, 2, 0, 16, 0.5, slots.legs, 64, 32, true))
    rightLeg.add(box(-2, -12, -2, 2, 0, 2, 0, 16, 1, slots.boots, 64, 32))
    leftLeg.add(box(-2, -12, -2, 2, 0, 2, 0, 16, 1, slots.boots, 64, 32, true))

    const rightHand = new THREE.Group(), leftHand = new THREE.Group()
    rightHand.position.set(-1 * PX, -10 * PX, 0)
    leftHand.position.set(1 * PX, -10 * PX, 0)
    rightArm.add(rightHand)
    leftArm.add(leftHand)

    const tag = this.nameTag([...(sub ? [{ text: sub.text, color: sub.color }] : []), { text: name }])
    tag.position.y = 2.05
    root.add(tag)
    const materials = [base, overlay, ...Object.values(slots)]
    const model = {
      root, body, head, rightArm, leftArm, rightLeg, leftLeg, tag, slim, skinTexture, rightHand, leftHand, heldKey: '', armorKey: '',
      bodyYaw: null, limbSwing: 0, limbAmount: 0,
      setLight(level, hurt) { for (const m of materials) m.color.setRGB(level, hurt ? level * 0.55 : level, hurt ? level * 0.55 : level) },
      setArmor: items => {
        const key = items.slice(0, 4).join('|')
        if (key === model.armorKey) return
        model.armorKey = key
        ;['helmet', 'chest', 'legs', 'boots'].forEach((slot, n) => {
          const material = slots[slot], item = items[n]?.replace('*', '')
          const kind = armorKind(item)
          const image = kind && this.images.get(`entity/equipment/${slot === 'legs' ? 'humanoid_leggings' : 'humanoid'}/${kind}`)
          material.visible = !!image
          if (!image) return
          const textureKey = `${slot === 'legs' ? 'l' : 'h'}/${kind}`
          material.map = this.armorTexture(textureKey, image)
          material.color.set(kind === 'leather' ? '#a06540' : '#ffffff')
          material.needsUpdate = true
        })
        armor.helmet = items[0]
      },
      setHeld: (main, off) => {
        const key = `${main}|${off}`
        if (key === model.heldKey) return
        model.heldKey = key
        for (const [hand, item, right] of [[rightHand, main, true], [leftHand, off, false]]) {
          hand.clear()
          const mesh = item && this.itemMesh(item)
          if (!mesh) continue
          const pivot = new THREE.Group()
          pivot.add(mesh)
          if (mesh.userData.block) {
            mesh.scale.setScalar(0.375)
            mesh.rotation.set(0, Math.PI / 4, 0)
            pivot.position.set(0, -0.08, 0.1)
          } else {
            // the game's third person pose: tools point forward and a little up, flat items sit upright
            const handheld = mesh.userData.handheld
            const size = (handheld ? 0.85 : 0.55) * 0.9375
            mesh.scale.setScalar(size)
            mesh.rotation.set(0, -Math.PI / 2, 0)
            if (handheld) mesh.position.set(0, 0.4 * size, 0.4 * size)
            else mesh.position.set(0, 0.3 * size, 0.12)
            pivot.rotation.x = handheld ? 0.44 : 0.15
            pivot.position.set(0, -0.03, 0.04)
            if (!right) pivot.scale.x = -1
          }
          hand.add(pivot)
        }
      },
    }
    return model
  }
  armorTexture(key, image) {
    this._armor ||= new Map()
    if (this._armor.has(key)) return this._armor.get(key)
    const THREE = this.THREE
    const c = newCanvas(image.img.width, image.img.height)
    c.getContext('2d').drawImage(image.img, 0, 0)
    const texture = this.keep(new THREE.CanvasTexture(c))
    texture.magFilter = THREE.NearestFilter
    texture.minFilter = THREE.NearestFilter
    texture.colorSpace = THREE.NoColorSpace
    this._armor.set(key, texture)
    return texture
  }
  async prepareArmor(items) {
    const kinds = [...new Set(items.map(item => armorKind(item?.replace('*', ''))).filter(Boolean))]
    await this.loadImages(kinds.flatMap(kind => [`entity/equipment/humanoid/${kind}`, `entity/equipment/humanoid_leggings/${kind}`]))
  }
  armorPoints(items) {
    let points = 0
    items.slice(0, 4).forEach((item, n) => {
      const name = item?.replace('*', '')
      const material = name && Object.keys(ARMOR_POINTS).find(k => name.startsWith(k + '_'))
      if (material) points += ARMOR_POINTS[material][n] || 0
    })
    return points
  }

  // ---------------------------------------------------------------------------------------------- HUD
  /** Draws the survival HUD exactly like the game: crosshair, hotbar, hearts, armour and hunger. */
  drawHud(g, w, h, { hp = 20, food = null, items = [], renderer, showCrosshair = true }) {
    const hud = this.hud
    if (!hud?.hotbar) return
    const s = Math.max(1, Math.min(4, Math.floor(Math.min(w / 320, h / 240))))
    g.imageSmoothingEnabled = false
    const cx = Math.floor(w / 2)
    if (showCrosshair && hud.crosshair) g.drawImage(hud.crosshair, cx - 7 * s, Math.floor(h / 2) - 7 * s, 15 * s, 15 * s)
    const left = cx - 91 * s, bottom = h
    g.drawImage(hud.hotbar, left, bottom - 22 * s, 182 * s, 22 * s)
    const selected = clamp(Number(items[15] ?? 0) || 0, 0, 8)
    if (hud.hotbar_selection) g.drawImage(hud.hotbar_selection, left - s + selected * 20 * s, bottom - 23 * s, 24 * s, 23 * s)
    for (let slot = 0; slot < 9; slot++) {
      const item = items.length > 6 ? items[6 + slot] : slot === selected ? items[4] : ''
      const icon = item && this.icon(item, renderer)
      if (icon) g.drawImage(icon, left + 3 * s + slot * 20 * s, bottom - 19 * s, 16 * s, 16 * s)
    }
    if (items[5] && hud.hotbar_offhand_left) {
      g.drawImage(hud.hotbar_offhand_left, left - 29 * s, bottom - 23 * s, 29 * s, 24 * s)
      const icon = this.icon(items[5], renderer)
      if (icon) g.drawImage(icon, left - 26 * s, bottom - 19 * s, 16 * s, 16 * s)
    }
    const row = bottom - 39 * s
    const health = Math.ceil(clamp(hp, 0, 20))
    for (let i = 0; i < 10; i++) {
      const x = left + i * 8 * s
      if (hud.heart_container) g.drawImage(hud.heart_container, x, row, 9 * s, 9 * s)
      const value = health - i * 2
      const sprite = value >= 2 ? hud.heart_full : value === 1 ? hud.heart_half : null
      if (sprite) g.drawImage(sprite, x, row, 9 * s, 9 * s)
    }
    const armor = this.armorPoints(items)
    if (armor > 0) for (let i = 0; i < 10; i++) {
      const value = armor - i * 2
      const sprite = value >= 2 ? hud.armor_full : value === 1 ? hud.armor_half : hud.armor_empty
      if (sprite) g.drawImage(sprite, left + i * 8 * s, row - 10 * s, 9 * s, 9 * s)
    }
    if (food != null) for (let i = 0; i < 10; i++) {
      const x = cx + 91 * s - 9 * s - i * 8 * s
      if (hud.food_empty) g.drawImage(hud.food_empty, x, row, 9 * s, 9 * s)
      const value = food - i * 2
      const sprite = value >= 2 ? hud.food_full : value === 1 ? hud.food_half : null
      if (sprite) g.drawImage(sprite, x, row, 9 * s, 9 * s)
    }
    return s
  }

  /** First-person arm and held item, attached to the camera. */
  firstPerson(camera) {
    const THREE = this.THREE
    const group = new THREE.Group()
    camera.add(group)
    const arm = new THREE.Group()
    group.add(arm)
    const item = new THREE.Group()
    group.add(item)
    let armMesh = null, itemKey = null
    return {
      group,
      update: ({ skin, slim, main, swing, light }) => {
        if (skin && armMesh?.userData.skin !== skin) {
          arm.clear()
          const texture = this.keep(new THREE.CanvasTexture(skin))
          texture.magFilter = THREE.NearestFilter
          texture.minFilter = THREE.NearestFilter
          texture.colorSpace = THREE.NoColorSpace
          const material = this.keep(new THREE.MeshLambertMaterial({ map: texture, alphaTest: 0.5 }))
          const PX = 1 / 16
          const w = slim ? 3 : 4
          armMesh = new THREE.Mesh(this.keep(boxGeometry(THREE, -w / 2, -12, -2, w / 2, 0, 2, PX, 40, 16, w, 12, 4, 64, 64, false)), material)
          armMesh.userData.skin = skin
          armMesh.userData.material = material
          arm.add(armMesh)
        }
        if (main !== itemKey) {
          itemKey = main
          item.clear()
          const mesh = main && this.itemMesh(main)
          if (mesh) {
            if (mesh.userData.block) { mesh.scale.setScalar(0.4); mesh.rotation.set(0.2, Math.PI / 4, 0) }
            else { mesh.scale.setScalar(0.42); mesh.rotation.set(0, -Math.PI / 2 + 0.1, 0.45) }
            item.add(mesh)
          }
        }
        const f = swing ?? 0
        const lift = Math.sin(Math.sqrt(f) * Math.PI), dip = Math.sin(f * Math.PI)
        arm.visible = !main
        item.visible = !!main
        // the game's first person poses, measured from the camera (right side, slightly below centre)
        arm.position.set(0.52 - lift * 0.18, -0.52 + lift * 0.18 - dip * 0.08, -0.58 - dip * 0.2)
        arm.rotation.set(1.45 - dip * 0.6, 0.25 + lift * 0.4, 0.35)
        item.position.set(0.4 - lift * 0.24, -0.33 + lift * 0.12 - dip * 0.08, -0.62 - dip * 0.16)
        item.rotation.set(-dip * 1.1, lift * 0.5, 0.38 - dip * 0.5)
        if (armMesh) armMesh.userData.material.color.setScalar(light ?? 1)
      },
    }
  }
}

function shadowOf(color) {
  const c = color.replace('#', '')
  const n = parseInt(c.length === 3 ? c.split('').map(x => x + x).join('') : c, 16)
  const r = ((n >> 16) & 255) >> 2, g = ((n >> 8) & 255) >> 2, b = (n & 255) >> 2
  return `rgb(${r},${g},${b})`
}
function armorKind(item) {
  if (!item) return null
  if (item === 'turtle_helmet') return 'turtle_scute'
  const m = /^(leather|chainmail|iron|golden|diamond|netherite|copper)_(helmet|chestplate|leggings|boots)$/.exec(item)
  if (!m) return null
  return m[1] === 'golden' ? 'gold' : m[1]
}
/** The game picks a default skin from the UUID's Java hashCode. */
function defaultSkinIndex(uuid) {
  try {
    const hex = String(uuid || '').replace(/-/g, '')
    if (hex.length !== 32) return 15
    const most = BigInt.asIntN(64, BigInt('0x' + hex.slice(0, 16))), least = BigInt.asIntN(64, BigInt('0x' + hex.slice(16)))
    const x = most ^ least
    const hashCode = Number(BigInt.asIntN(32, x >> 32n) ^ BigInt.asIntN(32, x))
    return ((hashCode % 18) + 18) % 18
  } catch { return 15 }
}

/** A box with the game's skin UV layout. Units are skin pixels, scaled by px. Front faces +z. */
function boxGeometry(THREE, x0, y0, z0, x1, y1, z1, px, u, v, w, h, d, tw, th, mirror) {
  const pos = [], uv = [], nor = [], index = []
  const face = (corners, rect, n) => {
    let [ax, ay, bx, by] = rect
    if (mirror) [ax, bx] = [bx, ax]
    const base = pos.length / 3
    for (const c of corners) pos.push(c[0] * px, c[1] * px, c[2] * px)
    uv.push(ax / tw, 1 - ay / th, ax / tw, 1 - by / th, bx / tw, 1 - by / th, bx / tw, 1 - ay / th)
    for (let i = 0; i < 4; i++) nor.push(...n)
    index.push(base, base + 1, base + 2, base, base + 2, base + 3)
  }
  const front = [u + d, v + d, u + d + w, v + d + h]
  const back = [u + 2 * d + w, v + d, u + 2 * d + 2 * w, v + d + h]
  let right = [u, v + d, u + d, v + d + h]
  let left = [u + d + w, v + d, u + 2 * d + w, v + d + h]
  if (mirror) [right, left] = [left, right]
  face([[x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1]], front, [0, 0, 1])
  face([[x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0]], back, [0, 0, -1])
  face([[x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1]], right, [-1, 0, 0])
  face([[x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0]], left, [1, 0, 0])
  face([[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [u + d, v, u + d + w, v + d], [0, 1, 0])
  face([[x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1]], [u + d + w, v, u + d + 2 * w, v + d], [0, -1, 0])
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geometry.setIndex(index)
  return geometry
}

// ------------------------------------------------------------------------------------------------ world data
const PLANTS = /(^|_)(short_grass|tall_grass|fern|poppy|dandelion|tulip|orchid|allium|azure_bluet|oxeye_daisy|cornflower|lily_of_the_valley|rose_bush|lilac|peony|sunflower|bush|sapling|torch|snow|carpet|button|sign|rail|flower|petals|leaf_litter)$/

function heightmapState(material) {
  const name = String(material || 'GRASS_BLOCK').toLowerCase()
  if (name === 'grass_block') return 'minecraft:grass_block[snowy=false]'
  if (/_(log|wood|stem|hyphae)$/.test(name) || name === 'basalt' || name === 'quartz_pillar') return `minecraft:${name}[axis=y]`
  return `minecraft:${name}`
}
function underState(top) {
  if (/grass_block|podzol|mycelium|dirt_path|farmland/.test(top)) return 'minecraft:dirt'
  return top
}

/**
 * Builds one block grid from the replay's captured world (exact) and the dashboard's map (approximate,
 * for the surroundings). Returns { size, origin, grid, palette, changes } for Minecraft.buildWorld.
 */
export async function composeWorld({ vol, chunks = [], center, radius = 56 }) {
  const palette = ['minecraft:air', 'gl:fill']
  const ids = new Map(palette.map((s, i) => [s, i]))
  const id = state => { let n = ids.get(state); if (n == null) { n = palette.length; palette.push(state); ids.set(state, n) } return n }
  let volGrid = null
  if (vol?.data || vol?.raw) {
    const bytes = vol.raw || await inflateZlib(Uint8Array.from(atob(vol.data), c => c.charCodeAt(0)))
    volGrid = new Uint16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2))
  }
  const heights = new Map()
  for (const chunk of chunks) for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
    heights.set(`${chunk.cx * 16 + i},${chunk.cz * 16 + j}`, { chunk, index: j * 16 + i })
  }
  let x0 = Math.floor(center.x - radius), x1 = Math.floor(center.x + radius), z0 = Math.floor(center.z - radius), z1 = Math.floor(center.z + radius)
  if (!heights.size && vol) { x0 = vol.origin[0]; z0 = vol.origin[2]; x1 = x0 + vol.size[0] - 1; z1 = z0 + vol.size[2] - 1 }
  if (vol) { x0 = Math.min(x0, vol.origin[0]); z0 = Math.min(z0, vol.origin[2]); x1 = Math.max(x1, vol.origin[0] + vol.size[0] - 1); z1 = Math.max(z1, vol.origin[2] + vol.size[2] - 1) }
  let y0 = Infinity, y1 = -Infinity
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const cell = heights.get(`${x},${z}`)
    if (!cell) continue
    const top = cell.chunk.h[cell.index]
    const canopy = cell.chunk.ch?.[cell.index] ?? top
    y0 = Math.min(y0, top - 3); y1 = Math.max(y1, top + 1, canopy + 1)
  }
  if (vol) { y0 = Math.min(y0, vol.origin[1]); y1 = Math.max(y1, vol.origin[1] + vol.size[1] - 1) }
  if (!Number.isFinite(y0)) return null
  y1 = Math.min(y1, y0 + 200)
  const W = x1 - x0 + 1, H = y1 - y0 + 1, D = z1 - z0 + 1
  const grid = new Uint16Array(W * H * D)
  const at = (x, y, z) => ((y - y0) * D + (z - z0)) * W + (x - x0)
  const set = (x, y, z, n) => { if (y >= y0 && y <= y1) grid[at(x, y, z)] = n }
  const fill = 1
  const heightOf = (x, z) => { const c = heights.get(`${x},${z}`); return c ? c.chunk.h[c.index] : null }
  const canopyOf = (x, z) => { const c = heights.get(`${x},${z}`); return c?.chunk.ch?.[c.index] ?? -999 }
  for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
    const cell = heights.get(`${x},${z}`)
    if (!cell) continue
    const { chunk, index } = cell
    const top = chunk.h[index]
    const material = chunk.m[chunk.c[index]] || 'GRASS_BLOCK'
    const neighbours = [heightOf(x - 1, z), heightOf(x + 1, z), heightOf(x, z - 1), heightOf(x, z + 1)].filter(v => v != null)
    const floor = Math.min(top, ...neighbours.map(v => v + 1))
    if (/WATER/.test(material)) {
      const depth = Math.max(1, Math.min(8, chunk.d?.[index] || 1))
      for (let y = top - depth + 1; y <= top; y++) set(x, y, z, id('minecraft:water[level=0]'))
      set(x, top - depth, z, id('minecraft:sand'))
      for (let y = y0; y < top - depth; y++) set(x, y, z, fill)
      continue
    }
    let state = heightmapState(material)
    let surface = top
    if (PLANTS.test(material.toLowerCase())) { set(x, top, z, id(state)); state = 'minecraft:grass_block[snowy=false]'; surface = top - 1 }
    set(x, surface, z, id(state))
    const under = id(underState(state))
    for (let y = Math.min(floor, surface) - 1; y < surface; y++) set(x, y, z, under)
    for (let y = y0; y < Math.min(floor, surface) - 1; y++) set(x, y, z, fill)
    const canopy = chunk.ch?.[index]
    if (canopy != null && canopy > top) {
      const leafName = chunk.m[chunk.cc?.[index] ?? chunk.c[index]] || 'OAK_LEAVES'
      const leaves = /LEAVES/.test(leafName)
      const leafState = leaves ? `minecraft:${leafName.toLowerCase()}[distance=1,persistent=false,waterlogged=false]` : heightmapState(leafName)
      if (leaves && canopy - top <= 9) {
        for (let y = Math.max(top + 1, canopy - 2); y <= canopy; y++) set(x, y, z, id(leafState))
        const around = [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]].map(([ax, az]) => canopyOf(ax, az))
        if (around.every(v => v < canopy)) {
          const log = `minecraft:${leafName.toLowerCase().replace('_leaves', '_log')}[axis=y]`
          for (let y = top + 1; y < Math.max(top + 1, canopy - 2); y++) set(x, y, z, id(log))
        }
      } else for (let y = Math.max(top + 1, canopy - 3); y <= canopy; y++) set(x, y, z, id(leafState))
    }
  }
  let changes = []
  if (vol && volGrid) {
    const map = vol.palette.map(state => id(state))
    const [vx, vy, vz] = vol.origin, [vw, vh, vd] = vol.size
    for (let y = 0; y < vh; y++) {
      const wy = vy + y
      if (wy < y0 || wy > y1) continue
      for (let z = 0; z < vd; z++) for (let x = 0; x < vw; x++) {
        grid[at(vx + x, wy, vz + z)] = map[volGrid[(y * vd + z) * vw + x]] ?? 0
      }
    }
    // the captured world is the end of the replay: walk changes backwards to know what each block was before
    const byCell = new Map()
    for (const [t, cx, cy, cz, before, after] of vol.changes || []) {
      if (cx < x0 || cx > x1 || cz < z0 || cz > z1 || cy < y0 || cy > y1) continue
      const key = `${cx},${cy},${cz}`
      if (!byCell.has(key)) byCell.set(key, { x: cx - x0, y: cy - y0, z: cz - z0, list: [] })
      byCell.get(key).list.push({ t, before, after })
    }
    changes = [...byCell.values()].slice(0, 300).map(cell => {
      cell.list.sort((a, b) => a.t - b.t)
      const states = [{ from: -Infinity, to: cell.list[0].t, state: cell.list[0].before }]
      cell.list.forEach((c, n) => states.push({ from: c.t, to: n + 1 < cell.list.length ? cell.list[n + 1].t : Infinity, state: c.after }))
      for (const s of states) id(s.state)
      return { x: cell.x, y: cell.y, z: cell.z, states }
    })
  }
  return { size: [W, H, D], origin: [x0, y0, z0], grid, palette, changes, biome: vol?.biome || 'plains' }
}
