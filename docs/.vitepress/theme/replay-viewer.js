// Gladiator 3D replay viewer.
//
// mountReplay(container, { incident, chunks, labels }) builds its own canvas, HUD, timeline and side panels
// and returns { destroy }. It has no framework dependency, so the dashboard mounts it and a plain HTML page
// can test it. three.js is loaded from a CDN on first use so the docs bundle stays small.
//
// With the viewer's OK, mc-assets.js rebuilds the replay with Minecraft's own blocks, skins, items and HUD,
// downloaded straight from Mojang into their browser (nothing of Mojang's is hosted by us). Without it, the
// replay falls back to simple procedural colours.

import { mcConsent, setMcConsent, loadMinecraft, composeWorld } from './mc-assets'

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js'
let threePromise = null
const loadThree = () => (threePromise ||= import(/* @vite-ignore */ THREE_URL))

const SPEEDS = [0.1, 0.25, 0.5, 1, 2, 4]
const CAMERAS = ['pov', 'follow', 'orbit', 'free']
const CAMERA_LABELS = { pov: 'POV', follow: 'Follow', orbit: 'Orbit', free: 'Free' }
const EYE = 1.62
const SNEAK_EYE = 1.27
const TERRAIN_RADIUS = 40

// ------------------------------------------------------------------ colours (procedural, no textures)
const BLOCK_COLORS = {
  GRASS_BLOCK: '#5d9b3a', DIRT: '#79553a', COARSE_DIRT: '#6e4d34', STONE: '#7d7d7d', SAND: '#dbcf9a', WATER: '#2f5fc9',
  SNOW: '#f4f8fb', SNOW_BLOCK: '#f4f8fb', GRAVEL: '#857f7b', LAVA: '#e0620d', NETHERRACK: '#6d2c2c', END_STONE: '#dcd9a0',
  ICE: '#9cc7f2', PACKED_ICE: '#9cc7f2', PODZOL: '#6b4a2b', MYCELIUM: '#6f6275', TERRACOTTA: '#9a5b3f', RED_SAND: '#b8602b',
  COBBLESTONE: '#777777', BEDROCK: '#333333', DEEPSLATE: '#55555a', OBSIDIAN: '#1b1529', GLASS: '#cfe8f0', CLAY: '#9ea4b0',
  MUD: '#3d3530', MOSS_BLOCK: '#5a7a2e', CALCITE: '#e0e0dc', TUFF: '#6c6c63', SOUL_SAND: '#53402f', BASALT: '#4a4a4f',
}
function blockColor(name = '') {
  return BLOCK_COLORS[name]
    || (name.includes('LEAVES') ? '#3c7a2a' : name.includes('LOG') || name.includes('WOOD') ? '#6f5233'
      : name.includes('PLANKS') ? '#a6834f' : name.includes('WOOL') || name.includes('CONCRETE') ? hueColor(name, 55, 50)
        : name.includes('SAND') ? '#dbcf9a' : name.includes('DEEPSLATE') ? '#55555a' : name.includes('BRICK') ? '#8c4f3d'
          : name.includes('STONE') || name.includes('ORE') ? '#7d7d7d' : name.includes('WATER') ? '#2f5fc9'
            : name.includes('GRASS') || name.includes('FERN') ? '#5d9b3a' : name.includes('TERRACOTTA') ? '#9a5b3f'
              : name.includes('SNOW') ? '#f4f8fb' : name.includes('ICE') ? '#9cc7f2' : '#6b8e5a')
}
function hash(text) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}
const hueColor = (text, s, l) => `hsl(${hash(text) % 360} ${s}% ${l}%)`
const ARMOR_COLORS = {
  leather: '#8b5a2b', chainmail: '#a7a7a7', iron: '#dcdcdc', golden: '#f2d33c', diamond: '#4ee6e0', netherite: '#4a4246', turtle: '#3fa34d',
}
function armorColor(item) {
  if (!item) return null
  const prefix = item.replace('*', '').split('_')[0]
  if (item.startsWith('elytra')) return '#8f8fb3'
  if (item.startsWith('carved_pumpkin')) return '#d9822b'
  return ARMOR_COLORS[prefix] || (item.includes('head') || item.includes('skull') ? '#c9c2b0' : '#9a9a9a')
}
function itemColor(item) {
  const name = item.replace('*', '')
  for (const [prefix, color] of Object.entries({ netherite: '#4a4246', diamond: '#4ee6e0', iron: '#d8d8d8', golden: '#f2d33c',
    stone: '#8a8a8a', wooden: '#9a7340', ender_pearl: '#1f6f66', totem: '#e8c547', shield: '#8a6a3d', bow: '#8a6a3d',
    crossbow: '#6f5233', trident: '#4fb3a6', mace: '#7c7c86', golden_apple: '#f2d33c', end_crystal: '#d6a6e8',
    tnt: '#c0392b', water_bucket: '#3b7bd6', lava_bucket: '#e0620d', fishing_rod: '#8a6a3d' })) {
    if (name.startsWith(prefix) || name.includes(prefix)) return color
  }
  return blockColor(name.toUpperCase())
}
const isTool = item => /sword|axe|pickaxe|shovel|hoe|trident|mace|stick|rod|bow/.test(item)
const prettyName = item => item ? item.replace('*', '').replace(/_/g, ' ') + (item.endsWith('*') ? ' ✦' : '') : 'empty'

// ------------------------------------------------------------------ data helpers
function lerpAngle(a, b, t) {
  let d = ((b - a + 540) % 360) - 180
  return a + d * t
}
/** Frame at time t, interpolated: [t, x, y, z, yaw, pitch, flags, hp]. */
function sample(frames, t) {
  if (!frames.length) return null
  if (t <= frames[0][0]) return frames[0]
  const last = frames[frames.length - 1]
  if (t >= last[0]) return last
  let lo = 0, hi = frames.length - 1
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid][0] <= t) lo = mid; else hi = mid }
  const a = frames[lo], b = frames[hi]
  const k = (t - a[0]) / Math.max(1, b[0] - a[0])
  return [t, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k,
    lerpAngle(a[4], b[4], k), a[5] + (b[5] - a[5]) * k, k < 0.5 ? a[6] : b[6], a[7] ?? b[7] ?? null, a[8] ?? b[8] ?? null]
}
function equipAt(changes, t) {
  if (!changes?.length) return ['', '', '', '', '', '']
  let current = changes[0][1]
  for (const change of changes) { if (change[0] <= t) current = change[1]; else break }
  return current
}
function lookDir(yaw, pitch) {
  const y = (yaw * Math.PI) / 180, p = (pitch * Math.PI) / 180
  return [-Math.sin(y) * Math.cos(p), -Math.sin(p), Math.cos(y) * Math.cos(p)]
}
const fmtTime = ms => `${Math.floor(ms / 60000)}:${((ms % 60000) / 1000).toFixed(1).padStart(4, '0')}`
const esc = text => String(text ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))

function eventText(event, subject) {
  const [, type, a, b] = event
  switch (type) {
    case 'hit': return { icon: '⚔', cls: Number(a) > 3.05 ? 'bad' : '', text: `Hit ${/^[A-Z_]+$/.test(String(b)) ? String(b).toLowerCase().replace(/_/g, ' ') : b || 'target'} · ${Number(a).toFixed(2)} blocks` }
    case 'hurt': return { icon: '♥', cls: 'warn', text: `Took ${a} damage${b ? ' from ' + b : ''}` }
    case 'break': return { icon: '⛏', cls: '', text: `Broke ${String(a).replace(/_/g, ' ')}${b ? ' at ' + b : ''}` }
    case 'place': return { icon: '▣', cls: '', text: `Placed ${String(a).replace(/_/g, ' ')}${b ? ' at ' + b : ''}` }
    case 'cmd': return { icon: '›', cls: 'cmd', text: String(a) }
    case 'tp': return { icon: '⇢', cls: 'info', text: `Teleported (${String(a).replace(/_/g, ' ')})` }
    case 'death': return { icon: '☠', cls: 'bad', text: `${subject} died` }
    case 'flag': return { icon: '⚑', cls: 'bad', text: `Flag ${a}${b !== '' && b != null ? ' · ' + b + ' pts' : ''}` }
    default: return null
  }
}

// ------------------------------------------------------------------ styles (injected once)
const CSS = `
.glr{--glr-bg:#0a0810;--glr-panel:#13101b;--glr-raised:#1a1625;--glr-line:#2a2538;--glr-text:#eeecf4;--glr-muted:#a29db0;--glr-brand:#7200ff;--glr-accent:#a97bff;
  display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:12px;color:var(--glr-text);font:13px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;outline:none}
.glr.glr-full{position:fixed;inset:0;z-index:9999;background:var(--glr-bg);padding:12px}
@media (max-width:900px){.glr{grid-template-columns:1fr}}
.glr.glr-narrow{grid-template-columns:1fr}
.glr-main{display:flex;flex-direction:column;gap:10px;min-width:0}
.glr-stage{position:relative;height:480px;border-radius:16px;overflow:hidden;background:var(--glr-bg);border:1px solid var(--glr-line)}
.glr-full .glr-stage{height:calc(100vh - 120px)}
.glr-stage>canvas{display:block;width:100%;height:100%;cursor:grab}
.glr-stage>canvas:active{cursor:grabbing}
.glr-stage canvas.glr-mchud{position:absolute;inset:0;pointer-events:none;cursor:default}
.glr-hud{position:absolute;left:12px;top:12px;padding:10px 12px;border-radius:12px;background:rgba(10,8,16,.78);border:1px solid var(--glr-line);
  font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--glr-muted);min-width:200px;pointer-events:none}
.glr-hud b{color:var(--glr-text);font:600 13px ui-sans-serif,system-ui,sans-serif}
.glr-hud .glr-check{color:#fca5a5;font:500 12px ui-sans-serif,system-ui,sans-serif}
.glr-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
.glr-chip{padding:0 7px;border-radius:99px;border:1px solid var(--glr-line);color:var(--glr-muted);font:500 11px/18px ui-sans-serif,system-ui,sans-serif}
.glr-chip.on{background:var(--glr-brand);border-color:var(--glr-brand);color:#fff}
.glr-cams{position:absolute;left:50%;top:12px;transform:translateX(-50%);display:flex;gap:2px;padding:3px;border-radius:99px;background:rgba(10,8,16,.78);border:1px solid var(--glr-line)}
.glr-tools{position:absolute;right:12px;bottom:12px;display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:70%}
.glr button{font:500 12px ui-sans-serif,system-ui,sans-serif;color:var(--glr-text);background:rgba(26,22,37,.92);border:1px solid var(--glr-line);border-radius:99px;padding:5px 11px;cursor:pointer;transition:border-color .15s,background .15s}
.glr button:hover{border-color:var(--glr-accent)}
.glr button.on{background:var(--glr-brand);border-color:var(--glr-brand);color:#fff}
.glr-cams button{border:0;background:transparent}
.glr-flash{position:absolute;right:12px;top:12px;padding:6px 14px;border-radius:99px;background:#dc2626;
  color:#fff;font:600 12px ui-sans-serif,system-ui,sans-serif;opacity:0;transition:opacity .2s;pointer-events:none;white-space:nowrap}
.glr-flash.show{opacity:1}
.glr-watch{position:absolute;left:12px;bottom:12px;padding:5px 11px;border-radius:99px;background:rgba(10,8,16,.78);border:1px solid var(--glr-line);font-size:12px;color:var(--glr-muted)}
.glr-msg{position:absolute;inset:0;display:grid;place-items:center;color:var(--glr-muted);text-align:center;padding:20px;background:var(--glr-bg)}
.glr-consent{position:absolute;inset:0;display:grid;place-items:center;padding:20px;background:rgba(10,8,16,.94);z-index:5}
.glr-consent>div{max-width:440px;padding:22px;border-radius:16px;background:var(--glr-panel);border:1px solid var(--glr-line)}
.glr-consent h3{margin:0 0 8px;font-size:16px;color:var(--glr-text)}
.glr-consent p{margin:0 0 14px;color:var(--glr-muted);font-size:13px}
.glr-consent .glr-row{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.glr-consent button{padding:8px 16px;font-size:13px}
.glr-consent label{display:flex;gap:6px;align-items:center;color:var(--glr-muted);font-size:12px}
.glr-help{position:absolute;inset:0;background:rgba(10,8,16,.92);display:none;place-items:center}
.glr-help.show{display:grid}
.glr-help table{border-collapse:collapse;font-size:12px}
.glr-help td{padding:3px 10px}
.glr-help kbd{background:var(--glr-raised);border:1px solid var(--glr-line);border-bottom-width:2px;border-radius:6px;padding:1px 6px;font:11px ui-monospace,monospace}
.glr-bar{display:grid;grid-template-columns:auto auto 1fr auto auto;gap:10px;align-items:center;padding:8px 12px;border-radius:16px;background:var(--glr-panel);border:1px solid var(--glr-line)}
.glr-time{font:12px ui-monospace,monospace;color:var(--glr-muted);white-space:nowrap}
.glr-track{position:relative;height:30px}
.glr-track canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.glr-track input{position:absolute;inset:0;width:100%;margin:0;opacity:0;cursor:pointer}
.glr-bar select{font:inherit;color:inherit;background:var(--glr-raised);border:1px solid var(--glr-line);border-radius:99px;padding:3px 8px}
.glr-side{display:flex;flex-direction:column;gap:10px;min-width:0}
.glr-panel{background:var(--glr-panel);border:1px solid var(--glr-line);border-radius:16px;padding:12px 14px;min-height:0}
.glr-panel h4{margin:0 0 8px;font:600 12px ui-sans-serif,system-ui,sans-serif;color:var(--glr-text)}
.glr-activity{max-height:200px;overflow:auto;display:flex;flex-direction:column;gap:1px}
.glr-ev{display:grid;grid-template-columns:44px 8px 1fr;gap:6px;align-items:center;padding:4px 6px;border-radius:8px;cursor:pointer;font-size:12px}
.glr-ev:hover,.glr-ev.now{background:var(--glr-raised)}
.glr-ev small{color:var(--glr-muted);font-family:ui-monospace,monospace}
.glr-ev b{width:6px;height:6px;border-radius:99px;background:#6b6480;font-size:0}
.glr-ev.bad b{background:#f87171}.glr-ev.warn b{background:#fbbf24}.glr-ev.cmd b{background:var(--glr-accent)}.glr-ev.info b{background:#60a5fa}
.glr-ev.bad span{color:#fca5a5}.glr-ev.cmd span{font-family:ui-monospace,monospace}
.glr-equip{display:grid;grid-template-columns:22px 1fr;gap:4px 8px;font-size:12px;align-items:center}
.glr-sw{width:20px;height:20px;border-radius:6px;border:1px solid var(--glr-line);background-size:cover;image-rendering:pixelated}
.glr-near{display:flex;flex-direction:column;gap:4px}
.glr-near button{display:flex;justify-content:space-between;text-align:left;border-radius:10px}
.glr-muted{color:var(--glr-muted)}
.glr-pov .glr-tools{top:56px;bottom:auto}
.glr-pov .glr-watch{top:12px;bottom:auto}
`

function injectStyles() {
  if (typeof document === 'undefined' || document.querySelector('style[data-glr]')) return
  const style = document.createElement('style')
  style.dataset.glr = ''
  style.textContent = CSS
  document.head.appendChild(style)
}

// ------------------------------------------------------------------ the viewer
export async function mountReplay(container, { incident, chunks = [], graphics = null, remount = null }) {
  injectStyles()
  const root = document.createElement('div')
  root.className = 'glr'
  root.tabIndex = 0
  root.innerHTML = `
    <div class="glr-main">
      <div class="glr-stage">
        <canvas></canvas>
        <canvas class="glr-mchud"></canvas>
        <div class="glr-hud"></div>
        <div class="glr-cams">${CAMERAS.map((cam, i) => `<button data-cam="${cam}" title="${CAMERA_LABELS[cam]} camera (${i + 1})">${CAMERA_LABELS[cam]}</button>`).join('')}</div>
        <div class="glr-tools">
          <button data-tog="hitboxes" title="Hitboxes (H)">Hitboxes</button>
          <button data-tog="aim" title="Aim line (G)">Aim line</button>
          <button data-tog="trail" title="Movement trail (T)">Trail</button>
          <button data-tog="names" title="Name tags (N)">Names</button>
          <button data-tog="bright" title="Full bright (B)">Full bright</button>
          <button data-act="flag" title="Jump to the flag (M)">⚑ Flag</button>
          <button data-act="graphics" title="Switch between Minecraft and simple graphics">Graphics</button>
          <button data-act="record" title="Export video">Export video</button>
          <button data-act="full" title="Fullscreen (F)">⛶</button>
          <button data-act="help" title="Shortcuts (?)">?</button>
        </div>
        <div class="glr-flash"></div>
        <div class="glr-watch"></div>
        <div class="glr-help"><div>
          <h3 style="margin:0 0 8px">Replay shortcuts</h3>
          <table>
            <tr><td><kbd>Space</kbd> <kbd>K</kbd></td><td>Play / pause</td></tr>
            <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>Back / forward 1 second</td></tr>
            <tr><td><kbd>,</kbd> <kbd>.</kbd></td><td>Step one tick</td></tr>
            <tr><td><kbd>[</kbd> <kbd>]</kbd></td><td>Slower / faster</td></tr>
            <tr><td><kbd>1</kbd>–<kbd>4</kbd></td><td>POV, Follow, Orbit, Free camera</td></tr>
            <tr><td><kbd>W A S D</kbd> <kbd>Q E</kbd></td><td>Move the free camera (Shift = faster)</td></tr>
            <tr><td>Drag · Wheel</td><td>Look / orbit · Zoom</td></tr>
            <tr><td><kbd>H</kbd> <kbd>G</kbd> <kbd>T</kbd> <kbd>N</kbd></td><td>Hitboxes, aim line, trail, names</td></tr>
            <tr><td><kbd>B</kbd></td><td>Full bright, for caves and night</td></tr>
            <tr><td><kbd>M</kbd> · <kbd>Home</kbd> <kbd>End</kbd></td><td>Jump to flag · start / end</td></tr>
            <tr><td><kbd>F</kbd> · <kbd>Esc</kbd></td><td>Fullscreen · close this</td></tr>
          </table>
        </div></div>
      </div>
      <div class="glr-bar">
        <button data-act="play" title="Play / pause (Space)">▶</button>
        <span class="glr-time"></span>
        <div class="glr-track"><canvas></canvas><input type="range" min="0" step="10" value="0" aria-label="Replay time"></div>
        <select title="Playback speed ([ and ])">${SPEEDS.map(s => `<option value="${s}" ${s === 1 ? 'selected' : ''}>${s}x</option>`).join('')}</select>
        <span class="glr-time glr-tick"></span>
      </div>
    </div>
    <div class="glr-side">
      <div class="glr-panel"><h4>Activity</h4><div class="glr-activity"></div></div>
      <div class="glr-panel"><h4 class="glr-equip-title">Equipment</h4><div class="glr-equip"></div></div>
      <div class="glr-panel"><h4>Nearby players</h4><div class="glr-near"></div></div>
    </div>`
  container.appendChild(root)
  const $ = selector => root.querySelector(selector)
  const stage = $('.glr-stage')
  const canvas = $('.glr-stage canvas')
  const message = text => { const div = document.createElement('div'); div.className = 'glr-msg'; div.textContent = text; stage.appendChild(div); return div }

  let THREE
  try { THREE = await loadThree() } catch {
    message('The 3D replay could not load (no internet connection to the 3D engine).')
    return { destroy: () => root.remove() }
  }
  let renderer
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }) } catch {
    message('Your browser has 3D graphics turned off, so the replay cannot be shown.')
    return { destroy: () => root.remove() }
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const disposables = []
  const keep = item => { disposables.push(item); return item }

  // ---------------------------------------------------------------- data
  const tracks = incident.tracks || null
  const subjectFrames = incident.frames || []
  const duration = subjectFrames.length ? subjectFrames[subjectFrames.length - 1][0] : 0
  const flagAt = tracks?.flagAt ?? duration
  const actors = [{
    id: incident.playerUuid || 'subject', name: incident.player || 'Player', frames: subjectFrames,
    events: incident.events || [], equip: tracks?.equip || [], subject: true, skinUrl: tracks?.skin || '', slim: !!tracks?.slim,
  }, ...(tracks?.others || []).map(other => ({ id: other.u, name: other.n, frames: other.frames, events: other.events || [], equip: other.equip || [], skinUrl: other.skin || '', slim: !!other.slim }))]

  const xs = subjectFrames.map(f => f[1]), zs = subjectFrames.map(f => f[3]), ys = subjectFrames.map(f => f[2])
  const center = new THREE.Vector3((Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys), (Math.min(...zs) + Math.max(...zs)) / 2)

  // ---------------------------------------------------------------- Minecraft graphics (with the viewer's OK)
  let mc = null
  const choice = graphics || mcConsent() || await askGraphics()
  if (choice === 'yes' || choice === 'minecraft') {
    const loading = message('Loading Minecraft graphics…')
    try {
      mc = await loadMinecraft(THREE, text => { loading.textContent = text + '…' })
      const items = actors.flatMap(actor => actor.equip.flatMap(change => change[1].slice(0, 15).filter(item => item && !/^\d+$/.test(item))))
      loading.textContent = 'Loading items and skins…'
      await mc.prepareItems(items)
      await mc.prepareArmor(items)
      await Promise.all(actors.map(async actor => { actor.skin = await mc.skin(actor.skinUrl, actor.id) }))
      loading.textContent = 'Building the world…'
      var mcData = await composeWorld({ vol: tracks?.vol, chunks, center })
      mc.setBiome(mcData?.biome || 'plains')
      await mc.prepareBlocks(mcData ? mcData.palette : ['minecraft:grass_block'])
    } catch (error) {
      console.warn('Minecraft graphics unavailable:', error)
      mc = null
    }
    loading.remove()
  }
  function askGraphics() {
    return new Promise(resolve => {
      const card = document.createElement('div')
      card.className = 'glr-consent'
      card.innerHTML = `<div><h3>Watch this replay in real Minecraft graphics?</h3>
        <p>Gladiator rebuilds the spot with the game's own blocks, skins, items and HUD. Minecraft's files are downloaded straight
        from Mojang into your browser, about 5 MB the first time, then kept on this device. Only continue if you own Minecraft: Java Edition.</p>
        <div class="glr-row"><button class="on" data-yes>Use Minecraft graphics</button><button data-no>Simple graphics</button></div>
        <label><input type="checkbox" checked> Remember my choice</label></div>`
      stage.appendChild(card)
      const done = value => { if (card.querySelector('input').checked) setMcConsent(value); card.remove(); resolve(value) }
      card.querySelector('[data-yes]').addEventListener('click', () => done('yes'))
      card.querySelector('[data-no]').addEventListener('click', () => done('no'))
    })
  }

  // ---------------------------------------------------------------- scene, sky, light
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 900)
  const color = new THREE.Color()
  let sky = null, clouds = null, mcWorld = null
  if (mc) {
    THREE.ColorManagement.enabled = false
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    // the game's entity lighting: soft ambient plus two lights from above
    scene.add(new THREE.AmbientLight('#ffffff', 0.4 * Math.PI))
    for (const [lx, lz] of [[0.2, -0.7], [-0.2, 0.7]]) {
      const light = new THREE.DirectionalLight('#ffffff', 0.6 * Math.PI)
      light.position.set(lx, 1, lz)
      scene.add(light)
    }
    const skyParts = mc.sky(scene, mcData?.biome || 'plains', center)
    sky = skyParts.group
    if (mcData) {
      mcWorld = mc.buildWorld(mcData)
      scene.add(mcWorld.group)
      const reach = Math.max(24, Math.min(mcData.size[0], mcData.size[2]) / 2 - 2)
      scene.fog = new THREE.Fog(skyParts.horizon ? new THREE.Color(...skyParts.horizon) : '#c0d8ff', reach * 0.62, reach)
    }
  } else buildSimpleWorld()

  function buildSimpleWorld() {
  const horizon = new THREE.Color('#bcdcff')
  scene.background = horizon
  scene.fog = new THREE.Fog(horizon, 50, 170)
  scene.add(new THREE.HemisphereLight('#dfefff', '#4a3f35', 1.6))
  const sun = new THREE.DirectionalLight('#fff4dd', 1.7)
  sun.position.set(60, 120, 35)
  scene.add(sun)

  const skyGeometry = keep(new THREE.SphereGeometry(500, 32, 16))
  const skyMaterial = keep(new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color('#3d7fd9') }, bottom: { value: horizon } },
    vertexShader: 'varying vec3 vPos; void main(){ vPos = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform vec3 top; uniform vec3 bottom; varying vec3 vPos; void main(){ float h = clamp(vPos.y * 1.6 + 0.1, 0.0, 1.0); gl_FragColor = vec4(mix(bottom, top, pow(h, 0.8)), 1.0); }',
  }))
  sky = new THREE.Mesh(skyGeometry, skyMaterial)
  scene.add(sky)
  const sunDisc = new THREE.Mesh(keep(new THREE.PlaneGeometry(40, 40)), keep(new THREE.MeshBasicMaterial({ color: '#fff7c2', fog: false })))
  sunDisc.position.set(240, 330, 140)
  sunDisc.lookAt(0, 0, 0)
  sky.add(sunDisc)

  // clouds: flat blocky slabs drifting slowly, like the game's
  const cloudGeometry = keep(new THREE.BoxGeometry(12, 1.2, 8))
  const cloudMaterial = keep(new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, fog: false }))
  clouds = new THREE.InstancedMesh(cloudGeometry, cloudMaterial, 70)
  const cloudMatrix = new THREE.Matrix4()
  for (let i = 0; i < 70; i++) {
    const h = hash('cloud' + i)
    cloudMatrix.makeScale(1 + (h % 5) * 0.5, 1, 1 + ((h >> 4) % 4) * 0.6)
    cloudMatrix.setPosition((h % 400) - 200, 0, ((h >> 8) % 400) - 200)
    clouds.setMatrixAt(i, cloudMatrix)
  }
  clouds.position.set(center.x, center.y + 48, center.z)
  scene.add(clouds)

  // ---------------------------------------------------------------- terrain from the dashboard's map chunks
  const noise = document.createElement('canvas')
  noise.width = noise.height = 16
  const nctx = noise.getContext('2d')
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    const v = 200 + (hash(`${x},${y}`) % 56)
    nctx.fillStyle = `rgb(${v},${v},${v})`
    nctx.fillRect(x, y, 1, 1)
  }
  const blockTexture = keep(new THREE.CanvasTexture(noise))
  blockTexture.magFilter = THREE.NearestFilter
  blockTexture.minFilter = THREE.NearestFilter
  blockTexture.colorSpace = THREE.SRGBColorSpace
  const cube = keep(new THREE.BoxGeometry(1, 1, 1))
  const heights = new Map(), canopyAt = new Map()
  for (const chunk of chunks) {
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const key = `${chunk.cx * 16 + i},${chunk.cz * 16 + j}`
      heights.set(key, chunk.h[j * 16 + i])
      if (chunk.ch && chunk.ch[j * 16 + i] > chunk.h[j * 16 + i]) canopyAt.set(key, chunk.ch[j * 16 + i])
    }
  }
  const solid = [], water = []
  let lowest = Infinity
  for (const chunk of chunks) {
    for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) {
      const bx = chunk.cx * 16 + i, bz = chunk.cz * 16 + j
      if (Math.abs(bx + 0.5 - center.x) > TERRAIN_RADIUS + 20 || Math.abs(bz + 0.5 - center.z) > TERRAIN_RADIUS + 20) continue
      const index = j * 16 + i
      const top = chunk.h[index]
      const name = chunk.m[chunk.c[index]] || 'GRASS_BLOCK'
      lowest = Math.min(lowest, top)
      const neighbours = [heights.get(`${bx - 1},${bz}`), heights.get(`${bx + 1},${bz}`), heights.get(`${bx},${bz - 1}`), heights.get(`${bx},${bz + 1}`)]
      const floor = Math.max(top - 4, Math.min(top, ...neighbours.filter(v => v != null).map(v => v + 1)))
      if (name.includes('WATER')) {
        water.push([bx, top, bz])
        const depth = Math.max(1, Math.min(6, chunk.d?.[index] || 1))
        solid.push([bx, top - depth, bz, 'SAND', 0.6])
        continue
      }
      for (let y = floor; y <= top; y++) {
        const below = y < top
        const material = below ? (name === 'GRASS_BLOCK' || name === 'PODZOL' || name === 'MYCELIUM' ? 'DIRT' : name) : name
        solid.push([bx, y, bz, material, below ? 0.85 : 1])
      }
      const canopy = chunk.ch?.[index]
      if (canopy != null && canopy > top) {
        const canopyName = chunk.m[chunk.cc?.[index] ?? chunk.c[index]] || 'OAK_LEAVES'
        const leafy = canopyName.includes('LEAVES')
        if (leafy && canopy - top <= 9) {
          for (let y = Math.max(top + 1, canopy - 2); y <= canopy; y++) solid.push([bx, y, bz, canopyName, 1])
          const around = [[bx - 1, bz], [bx + 1, bz], [bx, bz - 1], [bx, bz + 1]].map(([x, z]) => canopyAt.get(`${x},${z}`) ?? -999)
          if (around.every(value => value < canopy)) {
            for (let y = top + 1; y < Math.max(top + 1, canopy - 2); y++) solid.push([bx, y, bz, 'OAK_LOG', 1])
          }
        } else {
          for (let y = Math.max(top + 1, canopy - 3); y <= canopy; y++) solid.push([bx, y, bz, canopyName, 0.95])
        }
      }
    }
  }
  const matrix = new THREE.Matrix4()
  if (solid.length) {
    const mesh = new THREE.InstancedMesh(cube, keep(new THREE.MeshLambertMaterial({ map: blockTexture })), solid.length)
    solid.forEach(([x, y, z, name, shade], n) => {
      matrix.makeTranslation(x + 0.5, y + 0.5, z + 0.5)
      mesh.setMatrixAt(n, matrix)
      const jitter = 0.94 + (hash(`${x},${y},${z}`) % 13) / 100
      mesh.setColorAt(n, color.set(blockColor(name)).multiplyScalar(shade * jitter))
    })
    scene.add(mesh)
  }
  if (water.length) {
    const mesh = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 0.9, 1)),
      keep(new THREE.MeshLambertMaterial({ color: '#3a6fd8', transparent: true, opacity: 0.62, depthWrite: false })), water.length)
    water.forEach(([x, y, z], n) => { matrix.makeTranslation(x + 0.5, y + 0.45, z + 0.5); mesh.setMatrixAt(n, matrix) })
    scene.add(mesh)
  }
  if (!solid.length) {
    // no map data: a clean grid floor under the lowest point of the path
    const grid = new THREE.GridHelper(200, 200, '#3b4a5f', '#243042')
    grid.position.set(Math.floor(center.x), center.y - 0.001, Math.floor(center.z))
    scene.add(grid)
    const floor = new THREE.Mesh(keep(new THREE.PlaneGeometry(200, 200)), keep(new THREE.MeshLambertMaterial({ color: '#2b3a2b' })))
    floor.rotation.x = -Math.PI / 2
    floor.position.set(center.x, center.y - 0.01, center.z)
    scene.add(floor)
  }
  }

  // ---------------------------------------------------------------- players
  const box = (w, h, d, colorHex, material) => {
    const mesh = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), material || keep(new THREE.MeshLambertMaterial({ color: colorHex })))
    return mesh
  }
  const limb = (w, h, d, colorHex, pivotY) => {
    const pivot = new THREE.Group()
    const mesh = box(w, h, d, colorHex)
    mesh.position.y = -h / 2
    pivot.add(mesh)
    pivot.position.y = pivotY
    return { pivot, mesh }
  }
  function nameSprite(text, sub) {
    const c = document.createElement('canvas')
    c.width = 256; c.height = 72
    const g = c.getContext('2d')
    g.font = 'bold 30px system-ui,sans-serif'
    const width = Math.min(250, g.measureText(text).width + 24)
    g.fillStyle = 'rgba(0,0,0,.55)'
    g.beginPath(); g.roundRect((256 - width) / 2, 4, width, 40, 8); g.fill()
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'
    g.fillText(text, 128, 25)
    if (sub) { g.font = 'bold 22px system-ui,sans-serif'; g.fillStyle = sub.color; g.fillText(sub.text, 128, 60) }
    const texture = keep(new THREE.CanvasTexture(c))
    texture.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true })))
    sprite.scale.set(1.6, 0.45, 1)
    sprite.renderOrder = 10
    return sprite
  }
  function buildMcPlayer(actor) {
    const group = new THREE.Group()
    const yawGroup = new THREE.Group()
    group.add(yawGroup)
    const slim = actor.skin?.slim ?? actor.slim
    const model = mc.playerModel({ skin: actor.skin.canvas, slim, name: actor.name, sub: actor.subject && incident.check ? { text: incident.check, color: '#ff5555' } : null })
    yawGroup.add(model.root)
    const hitbox = new THREE.LineSegments(keep(new THREE.EdgesGeometry(keep(new THREE.BoxGeometry(0.6, 1.8, 0.6)))),
      keep(new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 })))
    hitbox.position.y = 0.9
    group.add(hitbox)
    const ring = new THREE.Mesh(keep(new THREE.RingGeometry(0.55, 0.75, 40)),
      keep(new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })))
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.03
    group.add(ring)
    scene.add(group)
    return { group, yawGroup, mc: model, hitbox, tag: model.tag, ring, slim }
  }
  function buildPlayer(actor) {
    if (mc && actor.skin) return buildMcPlayer(actor)
    const group = new THREE.Group()
    const body = new THREE.Group()
    group.add(body)
    const skin = '#d9a37e'
    const shirt = actor.subject ? '#2f7fd1' : hueColor(actor.name, 45, 42)
    const pants = actor.subject ? '#2b3a67' : hueColor(actor.name + 'p', 35, 28)
    const torso = box(0.5, 0.75, 0.25, shirt)
    torso.position.y = 1.125
    body.add(torso)
    const head = new THREE.Group()
    head.position.y = 1.5
    const skull = box(0.5, 0.5, 0.5, skin)
    skull.position.y = 0.25
    head.add(skull)
    const hair = box(0.52, 0.14, 0.52, actor.subject ? '#3b2a1e' : hueColor(actor.name + 'h', 30, 22))
    hair.position.y = 0.46
    head.add(hair)
    for (const side of [-1, 1]) {
      const eye = box(0.08, 0.06, 0.02, '#1d2b53')
      eye.position.set(side * 0.11, 0.25, 0.255)
      head.add(eye)
    }
    body.add(head)
    const leftArm = limb(0.25, 0.75, 0.25, skin, 1.5); leftArm.pivot.position.x = 0.375
    const rightArm = limb(0.25, 0.75, 0.25, skin, 1.5); rightArm.pivot.position.x = -0.375
    const leftLeg = limb(0.25, 0.75, 0.25, pants, 0.75); leftLeg.pivot.position.x = 0.125
    const rightLeg = limb(0.25, 0.75, 0.25, pants, 0.75); rightLeg.pivot.position.x = -0.125
    for (const part of [leftArm, rightArm, leftLeg, rightLeg]) body.add(part.pivot)
    for (const arm of [leftArm, rightArm]) {
      const sleeve = box(0.26, 0.3, 0.26, shirt)
      sleeve.position.y = -0.15
      arm.pivot.add(sleeve)
    }
    // armour overlays, shown when worn
    const armorMat = () => keep(new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#000000' }))
    const helmet = box(0.58, 0.32, 0.58, null, armorMat()); helmet.position.y = 0.36; head.add(helmet)
    const chest = box(0.58, 0.8, 0.33, null, armorMat()); chest.position.y = 1.12; body.add(chest)
    const pads = [leftArm, rightArm].map(arm => { const pad = box(0.31, 0.36, 0.31, null, chest.material); pad.position.y = -0.17; arm.pivot.add(pad); return pad })
    const legs = [leftLeg, rightLeg].map(leg => { const piece = box(0.29, 0.45, 0.29, null, armorMat()); piece.position.y = -0.22; leg.pivot.add(piece); return piece })
    legs[1].material = legs[0].material
    const boots = [leftLeg, rightLeg].map(leg => { const piece = box(0.3, 0.26, 0.3, null, armorMat()); piece.position.y = -0.62; leg.pivot.add(piece); return piece })
    boots[1].material = boots[0].material
    const held = box(0.1, 0.1, 0.1, null, keep(new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#000000' })))
    held.position.set(0, -0.72, 0.12)
    rightArm.pivot.add(held)
    const offhand = box(0.1, 0.1, 0.1, null, keep(new THREE.MeshLambertMaterial({ color: '#ffffff' })))
    offhand.position.set(0, -0.72, 0.12)
    leftArm.pivot.add(offhand)

    const hitbox = new THREE.LineSegments(keep(new THREE.EdgesGeometry(keep(new THREE.BoxGeometry(0.6, 1.8, 0.6)))),
      keep(new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 })))
    hitbox.position.y = 0.9
    group.add(hitbox)
    const tag = nameSprite(actor.name, actor.subject ? { text: incident.check || '', color: '#fca5a5' } : null)
    tag.position.y = 2.25
    group.add(tag)
    const ring = new THREE.Mesh(keep(new THREE.RingGeometry(0.55, 0.75, 40)),
      keep(new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })))
    ring.rotation.x = -Math.PI / 2
    ring.position.y = 0.03
    group.add(ring)
    scene.add(group)
    return { group, body, head, torso, leftArm, rightArm, leftLeg, rightLeg, helmet, chest, pads, legs, boots, held, offhand, hitbox, tag, ring,
      swing: 0, phase: 0, last: null, equipKey: '', skinMats: [skull.material, leftArm.mesh.material, rightArm.mesh.material] }
  }
  for (const actor of actors) actor.model = buildPlayer(actor)

  function applyEquipment(model, items) {
    const key = items.join('|')
    if (key === model.equipKey) return
    model.equipKey = key
    const [helmetItem, chestItem, legsItem, bootsItem, mainItem, offItem] = items
    const wear = (meshes, item) => {
      const hex = armorColor(item)
      for (const mesh of meshes) mesh.visible = !!hex
      if (hex) {
        meshes[0].material.color.set(hex)
        meshes[0].material.emissive.set(item.endsWith('*') ? '#3b1a5a' : '#000000')
      }
    }
    wear([model.helmet], helmetItem)
    wear([model.chest, ...model.pads], chestItem && !chestItem.startsWith('elytra') ? chestItem : '')
    wear(model.legs, legsItem)
    wear(model.boots, bootsItem)
    const hold = (mesh, item) => {
      mesh.visible = !!item
      if (!item) return
      mesh.material.color.set(itemColor(item))
      if (mesh.material.emissive) mesh.material.emissive.set(item.endsWith('*') ? '#3b1a5a' : '#000000')
      if (isTool(item)) mesh.scale.set(0.8, 5, 0.8), mesh.rotation.x = Math.PI / 2.6
      else if (/shield|totem|map|book/.test(item)) mesh.scale.set(3, 3.6, 0.6), mesh.rotation.x = 0
      else mesh.scale.set(2.4, 2.4, 2.4), mesh.rotation.x = 0
    }
    hold(model.held, mainItem)
    hold(model.offhand, offItem)
  }

  // ---------------------------------------------------------------- trail, aim line, hit lines
  const trailPositions = [], trailColors = []
  for (let i = 1; i < subjectFrames.length; i++) {
    const a = subjectFrames[i - 1], b = subjectFrames[i]
    const speed = Math.hypot(b[1] - a[1], b[3] - a[3]) / Math.max(0.02, (b[0] - a[0]) / 1000)
    color.setHSL(Math.max(0, 0.38 - speed * 0.035), 0.9, 0.55)
    trailPositions.push(a[1], a[2] + 0.06, a[3], b[1], b[2] + 0.06, b[3])
    trailColors.push(color.r, color.g, color.b, color.r, color.g, color.b)
  }
  const trailGeometry = keep(new THREE.BufferGeometry())
  trailGeometry.setAttribute('position', new THREE.Float32BufferAttribute(trailPositions, 3))
  trailGeometry.setAttribute('color', new THREE.Float32BufferAttribute(trailColors, 3))
  const trail = new THREE.LineSegments(trailGeometry, keep(new THREE.LineBasicMaterial({ vertexColors: true })))
  scene.add(trail)

  const aimGeometry = keep(new THREE.BufferGeometry())
  aimGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Array(6).fill(0), 3))
  const aimMaterial = keep(new THREE.LineBasicMaterial({ color: '#facc15' }))
  const aimLine = new THREE.Line(aimGeometry, aimMaterial)
  scene.add(aimLine)
  const hitGeometry = keep(new THREE.BufferGeometry())
  hitGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Array(6).fill(0), 3))
  const hitMaterial = keep(new THREE.LineBasicMaterial({ color: '#ef4444', transparent: true }))
  const hitLine = new THREE.Line(hitGeometry, hitMaterial)
  scene.add(hitLine)

  // first-person hand for the POV camera
  const fpHand = new THREE.Group()
  const fpArm = box(0.12, 0.12, 0.5, '#d9a37e')
  fpArm.position.set(0.28, -0.3, -0.45)
  fpArm.rotation.set(0.2, -0.25, 0)
  fpHand.add(fpArm)
  const fpItem = box(0.06, 0.06, 0.06, null, keep(new THREE.MeshLambertMaterial({ color: '#ffffff', emissive: '#000000' })))
  fpItem.position.set(0.28, -0.26, -0.72)
  fpHand.add(fpItem)
  camera.add(fpHand)
  scene.add(camera)
  const mcHand = mc ? mc.firstPerson(camera) : null
  const mcHud = $('.glr-mchud')

  // ---------------------------------------------------------------- state
  const state = {
    t: Math.max(0, flagAt - 8000), playing: true, speed: 1, cam: 'follow', focus: 0,
    hitboxes: true, aim: true, trail: true, names: true, bright: false,
    orbit: { yaw: 35, pitch: 25, dist: 7 }, followDist: 4.2,
    free: { x: center.x, y: center.y + 8, z: center.z - 8, yaw: 0, pitch: 30 }, keys: new Set(),
  }
  const hud = $('.glr-hud'), flash = $('.glr-flash'), watchTag = $('.glr-watch')
  const range = $('.glr-track input'), timeLabel = $('.glr-bar .glr-time'), tickLabel = $('.glr-tick')
  const playButton = $('[data-act="play"]'), speedSelect = $('.glr-bar select')
  range.max = String(duration)

  // activity list (subject's events + the main flag)
  const activity = []
  for (const event of actors[0].events) {
    const view = eventText(event, actors[0].name)
    if (view) activity.push({ t: event[0], ...view })
  }
  if (!actors[0].events.some(event => event[1] === 'flag' && Math.abs(event[0] - flagAt) < 1000)) {
    activity.push({ t: flagAt, icon: '⚑', cls: 'bad', text: `Flag ${incident.check}${incident.points != null ? ' · ' + incident.points + ' pts' : ''}` })
  }
  activity.sort((a, b) => a.t - b.t)
  const swings = actors[0].events.filter(event => event[1] === 'swing').length
  $('.glr-activity').innerHTML = (activity.length ? activity.map((item, n) =>
    `<div class="glr-ev ${item.cls}" data-ev="${n}"><small>${fmtTime(item.t)}</small><b>${item.icon}</b><span>${esc(item.text)}</span></div>`).join('')
    : '<p class="glr-muted">Nothing recorded in this window.</p>') + (swings ? `<p class="glr-muted" style="margin:6px 0 0">${swings} arm swings</p>` : '')
  root.querySelectorAll('[data-ev]').forEach(row => row.addEventListener('click', () => seek(activity[Number(row.dataset.ev)].t - 1000)))

  // ---------------------------------------------------------------- timeline markers
  const trackCanvas = $('.glr-track canvas')
  function drawTrack() {
    const dpr = window.devicePixelRatio || 1
    const w = trackCanvas.clientWidth * dpr, h = trackCanvas.clientHeight * dpr
    if (!w) return
    if (trackCanvas.width !== w || trackCanvas.height !== h) { trackCanvas.width = w; trackCanvas.height = h }
    const g = trackCanvas.getContext('2d')
    g.clearRect(0, 0, w, h)
    const x = t => (t / Math.max(1, duration)) * w
    g.fillStyle = '#1e293b'
    g.beginPath(); g.roundRect(0, h * 0.4, w, h * 0.2, h * 0.1); g.fill()
    g.fillStyle = 'rgba(239,68,68,.18)'
    g.fillRect(x(Math.max(0, flagAt - 2000)), 0, x(Math.min(duration, flagAt + 1500)) - x(Math.max(0, flagAt - 2000)), h)
    for (const event of actors[0].events) {
      const colour = { hit: Number(event[2]) > 3.05 ? '#f87171' : '#e2e8f0', hurt: '#fbbf24', cmd: '#c084fc', break: '#a16207',
        place: '#a16207', tp: '#60a5fa', death: '#000', flag: '#ef4444' }[event[1]]
      if (!colour) continue
      g.fillStyle = colour
      const tall = event[1] === 'flag' || event[1] === 'cmd' || event[1] === 'tp'
      g.fillRect(x(event[0]) - dpr, tall ? h * 0.1 : h * 0.28, 2 * dpr, tall ? h * 0.8 : h * 0.44)
    }
    g.fillStyle = '#ef4444'
    g.beginPath(); g.moveTo(x(flagAt), 0); g.lineTo(x(flagAt) + 5 * dpr, 0); g.lineTo(x(flagAt), 7 * dpr); g.fill()
    g.fillRect(x(flagAt) - dpr, 0, 2 * dpr, h)
    g.fillStyle = '#fff'
    g.fillRect(x(state.t) - 1.5 * dpr, 0, 3 * dpr, h)
  }

  // ---------------------------------------------------------------- controls
  function seek(t) { state.t = Math.max(0, Math.min(duration, t)) }
  function setCam(cam) {
    if (cam === 'free' && state.cam !== 'free') {
      state.free = { x: camera.position.x, y: camera.position.y, z: camera.position.z, yaw: state.lastYaw ?? 0, pitch: state.lastPitch ?? 20 }
    }
    state.cam = cam
    root.classList.toggle('glr-pov', cam === 'pov' && !!mc)
    root.querySelectorAll('[data-cam]').forEach(button => button.classList.toggle('on', button.dataset.cam === cam))
  }
  function toggle(name) {
    state[name] = !state[name]
    root.querySelectorAll(`[data-tog="${name}"]`).forEach(button => button.classList.toggle('on', state[name]))
    if (name === 'bright') mcWorld?.setBright(state.bright)
  }
  function setSpeed(speed) { state.speed = speed; speedSelect.value = String(speed) }
  function togglePlay() {
    if (!state.playing && state.t >= duration) state.t = 0
    state.playing = !state.playing
  }
  root.querySelectorAll('[data-cam]').forEach(button => button.addEventListener('click', () => setCam(button.dataset.cam)))
  root.querySelectorAll('[data-tog]').forEach(button => { button.classList.toggle('on', state[button.dataset.tog]); button.addEventListener('click', () => toggle(button.dataset.tog)) })
  playButton.addEventListener('click', togglePlay)
  speedSelect.addEventListener('change', () => setSpeed(Number(speedSelect.value)))
  range.addEventListener('input', () => { state.playing = false; seek(Number(range.value)) })
  $('[data-act="flag"]').addEventListener('click', () => seek(flagAt - 2000))
  const graphicsButton = $('[data-act="graphics"]')
  graphicsButton.textContent = mc ? 'Simple graphics' : 'Minecraft graphics'
  graphicsButton.addEventListener('click', () => { setMcConsent(mc ? 'no' : 'yes'); remount?.() })
  if (!remount) graphicsButton.remove()
  if (!mcWorld) $('[data-tog="bright"]').remove() // the simple graphics have no darkness
  const help = $('.glr-help')
  $('[data-act="help"]').addEventListener('click', () => help.classList.toggle('show'))
  help.addEventListener('click', () => help.classList.remove('show'))
  const fullButton = $('[data-act="full"]')
  function toggleFull() {
    if (root.requestFullscreen && !document.fullscreenElement) root.requestFullscreen().catch(() => root.classList.toggle('glr-full'))
    else if (document.fullscreenElement) document.exitFullscreen()
    else root.classList.toggle('glr-full')
  }
  fullButton.addEventListener('click', toggleFull)
  const onFullChange = () => root.classList.toggle('glr-full', document.fullscreenElement === root)
  document.addEventListener('fullscreenchange', onFullChange)

  // export the replay from the current time to the end, at the chosen speed
  const recordButton = $('[data-act="record"]')
  let recorder = null
  recordButton.addEventListener('click', () => {
    if (recorder) { recorder.stop(); return }
    if (!exportCanvas.captureStream || typeof MediaRecorder === 'undefined') { recordButton.textContent = 'Not supported'; return }
    const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t))
    if (!type) { recordButton.textContent = 'Not supported'; return }
    const parts = []
    fixSize(1280, 720)
    composite()
    recorder = new MediaRecorder(exportCanvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 8_000_000 })
    recorder.ondataavailable = event => event.data.size && parts.push(event.data)
    recorder.onstop = () => {
      const blob = new Blob(parts, { type })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = `gladiator-replay-${actors[0].name}-${incident.check || 'flag'}.${type.includes('mp4') ? 'mp4' : 'webm'}`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 4000)
      recorder = null
      freeSize()
      recordButton.textContent = 'Export video'
      recordButton.classList.remove('on')
    }
    if (state.t >= duration - 100) state.t = 0
    state.playing = true
    recorder.start(250)
    recordButton.textContent = '■ Stop recording'
    recordButton.classList.add('on')
  })

  // mouse: drag to orbit / look, wheel to zoom
  let drag = null
  canvas.addEventListener('pointerdown', event => { drag = { x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); root.focus({ preventScroll: true }) })
  canvas.addEventListener('pointerup', () => { drag = null })
  canvas.addEventListener('pointermove', event => {
    if (!drag) return
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y
    drag = { x: event.clientX, y: event.clientY }
    if (state.cam === 'free') { state.free.yaw += dx * 0.3; state.free.pitch = Math.max(-89, Math.min(89, state.free.pitch + dy * 0.3)) }
    else {
      if (state.cam !== 'orbit') setCam('orbit')
      state.orbit.yaw += dx * 0.4
      state.orbit.pitch = Math.max(-10, Math.min(85, state.orbit.pitch + dy * 0.3))
    }
  })
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    const factor = Math.exp(event.deltaY * 0.0012)
    if (state.cam === 'orbit') state.orbit.dist = Math.max(1.5, Math.min(60, state.orbit.dist * factor))
    else if (state.cam === 'follow') state.followDist = Math.max(1.5, Math.min(30, state.followDist * factor))
    else if (state.cam === 'pov') camera.fov = Math.max(20, Math.min(100, camera.fov * factor)), camera.updateProjectionMatrix()
  }, { passive: false })

  const onKey = event => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return
    const key = event.key.toLowerCase()
    if (event.type === 'keyup') { state.keys.delete(key); return }
    if (state.cam === 'free' && ['w', 'a', 's', 'd', 'q', 'e', 'shift'].includes(key)) { state.keys.add(key); event.preventDefault(); return }
    const actions = {
      ' ': togglePlay, k: togglePlay, arrowleft: () => seek(state.t - 1000), arrowright: () => seek(state.t + 1000),
      ',': () => { state.playing = false; seek(Math.round(state.t / 50) * 50 - 50) }, '.': () => { state.playing = false; seek(Math.round(state.t / 50) * 50 + 50) },
      '[': () => setSpeed(SPEEDS[Math.max(0, SPEEDS.indexOf(state.speed) - 1)]), ']': () => setSpeed(SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(state.speed) + 1)]),
      1: () => setCam('pov'), 2: () => setCam('follow'), 3: () => setCam('orbit'), 4: () => setCam('free'),
      h: () => toggle('hitboxes'), g: () => toggle('aim'), t: () => toggle('trail'), n: () => toggle('names'), b: () => toggle('bright'),
      m: () => seek(flagAt - 2000), home: () => seek(0), end: () => seek(duration), f: toggleFull,
      '?': () => help.classList.toggle('show'), escape: () => help.classList.remove('show'),
    }
    const action = actions[key]
    if (action) { event.preventDefault(); action() }
  }
  root.addEventListener('keydown', onKey)
  root.addEventListener('keyup', onKey)
  setCam(state.cam)

  // ---------------------------------------------------------------- per-frame update
  const v = new THREE.Vector3()
  const lookAt = new THREE.Vector3()
  let lastPanelKey = ''
  function updateActor(actor, t, dt) {
    const model = actor.model
    const frame = sample(actor.frames, t)
    const present = frame && t >= actor.frames[0][0] - 100 && t <= actor.frames[actor.frames.length - 1][0] + 100
    model.group.visible = !!present
    if (!present) return null
    if (model.mc) return updateMcActor(actor, frame, t, dt)
    const [, x, y, z, yaw, pitch, flags] = frame
    const sneaking = (flags & 4) !== 0, gliding = (flags & 16) !== 0, swimming = (flags & 32) !== 0
    model.group.position.set(x, y, z)
    model.body.rotation.y = (-yaw * Math.PI) / 180
    model.head.rotation.x = (Math.max(-90, Math.min(90, pitch)) * Math.PI) / 180
    model.body.rotation.x = gliding || swimming ? Math.PI / 2.2 : 0
    model.body.position.y = gliding || swimming ? 0.9 : 0
    model.torso.rotation.x = sneaking ? 0.45 : 0
    model.body.position.z = 0
    model.group.scale.y = 1
    model.head.position.y = sneaking ? 1.36 : 1.5
    const previous = sample(actor.frames, t - 150)
    const speed = previous ? Math.hypot(x - previous[1], z - previous[3]) / 0.15 : 0
    model.phase += speed * dt * 0.0042
    const amplitude = Math.min(1, speed / 5.6) * 0.95
    model.leftLeg.pivot.rotation.x = Math.sin(model.phase * 2.4) * amplitude
    model.rightLeg.pivot.rotation.x = -Math.sin(model.phase * 2.4) * amplitude
    model.leftArm.pivot.rotation.x = -Math.sin(model.phase * 2.4) * amplitude * 0.8
    const swing = actor.events.findLast?.(event => (event[1] === 'swing' || event[1] === 'hit') && event[0] <= t && t - event[0] < 300)
    const progress = swing ? (t - swing[0]) / 300 : 1
    model.rightArm.pivot.rotation.x = swing ? -Math.sin(progress * Math.PI) * 1.7 - 0.3 : Math.sin(model.phase * 2.4) * amplitude * 0.8
    const hurt = actor.events.findLast?.(event => event[1] === 'hurt' && event[0] <= t && t - event[0] < 350)
    for (const material of model.skinMats) material.emissive?.set(hurt ? '#7f1d1d' : '#000000')
    applyEquipment(model, equipAt(actor.equip, t))
    model.hitbox.visible = state.hitboxes
    model.hitbox.scale.y = sneaking ? 1.5 / 1.8 : gliding || swimming ? 0.6 / 1.8 : 1
    model.hitbox.position.y = 0.9 * model.hitbox.scale.y
    model.tag.visible = state.names
    const near = actor.subject && Math.abs(t - flagAt) < 1500
    model.hitbox.material.color.set(near ? '#ef4444' : actor.subject ? '#ffffff' : '#93c5fd')
    model.ring.material.opacity = near ? 0.45 + Math.sin(t / 90) * 0.35 : 0
    return { frame, speed, sneaking, gliding, swimming, eye: y + (sneaking ? SNEAK_EYE : gliding || swimming ? 0.4 : EYE) }
  }

  const wrapDeg = a => ((((a + 180) % 360) + 360) % 360) - 180
  const clampN = (v, a, b) => Math.max(a, Math.min(b, v))
  function updateMcActor(actor, frame, t, dt) {
    const model = actor.model, m = model.mc
    const [, x, y, z, yaw, pitch, flags] = frame
    const sneaking = (flags & 4) !== 0, gliding = (flags & 16) !== 0, swimming = (flags & 32) !== 0, blocking = (flags & 64) !== 0
    model.group.position.set(x, y, z)
    const previous = sample(actor.frames, t - 100)
    const dx = previous ? x - previous[1] : 0, dz = previous ? z - previous[3] : 0
    const speed = previous ? Math.hypot(dx, dz) / 0.1 : 0
    // the body turns toward where the player walks and lags behind the head, like in the game
    let target = m.bodyYaw ?? yaw
    if (speed > 0.6) {
      let move = (Math.atan2(-dx, dz) * 180) / Math.PI
      if (Math.abs(wrapDeg(move - yaw)) > 95) move += 180
      target = move
    }
    const limit = speed > 0.6 ? 75 : 50
    const off = wrapDeg(yaw - target)
    if (Math.abs(off) > limit) target = yaw - Math.sign(off) * limit
    m.bodyYaw = m.bodyYaw == null || dt > 400 ? target : m.bodyYaw + wrapDeg(target - m.bodyYaw) * Math.min(1, dt * 0.012)
    const R = Math.PI / 180
    model.yawGroup.rotation.y = -m.bodyYaw * R
    m.head.rotation.set(clampN(pitch, -90, 90) * R, -clampN(wrapDeg(yaw - m.bodyYaw), -85, 85) * R, 0)
    // limbs: the game's walk cycle
    m.limbAmount += (Math.min(1, speed / 5) - m.limbAmount) * Math.min(1, dt * 0.01)
    m.limbSwing += (m.limbAmount * dt) / 50
    const ls = m.limbSwing, la = m.limbAmount, age = t / 50
    m.rightArm.rotation.set(Math.cos(ls * 0.6662 + Math.PI) * la, 0, 0)
    m.leftArm.rotation.set(Math.cos(ls * 0.6662) * la, 0, 0)
    m.rightLeg.rotation.set(Math.cos(ls * 0.6662) * 1.4 * la, 0, 0)
    m.leftLeg.rotation.set(Math.cos(ls * 0.6662 + Math.PI) * 1.4 * la, 0, 0)
    m.body.rotation.set(0, 0, 0)
    const items = equipAt(actor.equip, t)
    if (items[4]) m.rightArm.rotation.x = m.rightArm.rotation.x * 0.5 - Math.PI / 10
    if (items[5]) m.leftArm.rotation.x = m.leftArm.rotation.x * 0.5 - Math.PI / 10
    if (blocking) {
      const left = /shield/.test(items[5] || '') && !/shield/.test(items[4] || '')
      const arm = left ? m.leftArm : m.rightArm
      arm.rotation.x = arm.rotation.x * 0.5 - 0.9424778
      arm.rotation.y = (left ? -1 : 1) * 0.5235988
    }
    const swing = actor.events.findLast?.(event => (event[1] === 'swing' || event[1] === 'hit') && event[0] <= t && t - event[0] < 300)
    if (swing) {
      const f = (t - swing[0]) / 300
      const bodyY = Math.sin(Math.sqrt(f) * Math.PI * 2) * 0.2
      m.body.rotation.y = -bodyY
      m.rightArm.rotation.y -= bodyY
      m.leftArm.rotation.y -= bodyY
      m.leftArm.rotation.x += bodyY
      let g = 1 - f
      g = 1 - g * g * g * g
      m.rightArm.rotation.x -= Math.sin(g * Math.PI) * 1.2 + Math.sin(f * Math.PI) * -(m.head.rotation.x - 0.7) * 0.75
      m.rightArm.rotation.y -= bodyY * 2
      m.rightArm.rotation.z += Math.sin(f * Math.PI) * 0.4
    }
    m.rightArm.rotation.z -= Math.cos(age * 0.09) * 0.05 + 0.05
    m.leftArm.rotation.z += Math.cos(age * 0.09) * 0.05 + 0.05
    m.rightArm.rotation.x += Math.sin(age * 0.067) * 0.05
    m.leftArm.rotation.x -= Math.sin(age * 0.067) * 0.05
    const P = 0.9375 / 16
    m.body.position.y = (sneaking ? 20.8 : 24) * P
    m.head.position.y = (sneaking ? 19.8 : 24) * P
    m.rightArm.position.y = m.leftArm.position.y = (sneaking ? 18.8 : model.slim ? 21.5 : 22) * P
    m.rightLeg.position.set(-1.9 * P, (sneaking ? 11.8 : 12) * P, sneaking ? -4 * P : 0)
    m.leftLeg.position.set(1.9 * P, (sneaking ? 11.8 : 12) * P, sneaking ? -4 * P : 0)
    if (sneaking) { m.body.rotation.x = 0.5; m.rightArm.rotation.x += 0.4; m.leftArm.rotation.x += 0.4 }
    const lying = gliding || swimming
    m.root.rotation.x = lying ? Math.PI / 2 : 0
    m.root.position.set(0, lying ? 0.3 : 0, lying ? -0.9 : 0)
    const hurt = actor.events.findLast?.(event => event[1] === 'hurt' && event[0] <= t && t - event[0] < 500)
    m.setLight(mcWorld ? mcWorld.brightnessAt(x, y + 1, z) : 1, !!hurt)
    m.setArmor(items)
    m.setHeld(items[4], items[5])
    model.hitbox.visible = state.hitboxes
    model.hitbox.scale.y = sneaking ? 1.5 / 1.8 : lying ? 0.6 / 1.8 : 1
    model.hitbox.position.y = 0.9 * model.hitbox.scale.y
    model.tag.visible = state.names
    model.tag.position.y = sneaking ? 1.75 : 2.05
    const near = actor.subject && Math.abs(t - flagAt) < 1500
    model.hitbox.material.color.set(near ? '#ef4444' : actor.subject ? '#ffffff' : '#93c5fd')
    model.ring.material.opacity = near ? 0.45 + Math.sin(t / 90) * 0.35 : 0
    return { frame, speed, sneaking, gliding, swimming, eye: y + (sneaking ? SNEAK_EYE : lying ? 0.4 : EYE) }
  }

  function drawMcHud(g, w, h, view, actor, t, bottom = h) {
    const items = equipAt(actor.equip, t)
    mc.drawHud(g, w, h, { hp: view.frame[7] ?? 20, food: view.frame[8] ?? null, items, renderer, bottom })
  }

  function render(dt) {
    const t = state.t
    if (mcWorld) mcWorld.update(t)
    if (mc) mc.tick(performance.now())
    const views = actors.map(actor => updateActor(actor, t, dt))
    const focus = actors[state.focus] && views[state.focus] ? state.focus : 0
    const view = views[focus]
    const actor = actors[focus]
    trail.visible = state.trail

    // aim line and the reach line on hits
    if (view) {
      const [, x, , z, yaw, pitch] = view.frame
      const dir = lookDir(yaw, pitch)
      let length = 6, target = null
      for (let n = 0; n < views.length; n++) {
        if (n === focus || !views[n]) continue
        const [, ox, oy, oz] = views[n].frame
        for (let s = 0.2; s <= 6; s += 0.1) {
          const px = x + dir[0] * s, py = view.eye + dir[1] * s, pz = z + dir[2] * s
          if (Math.abs(px - ox) < 0.3 && Math.abs(pz - oz) < 0.3 && py > oy && py < oy + 1.8) { if (s < length) { length = s; target = n } break }
        }
      }
      const pos = aimGeometry.attributes.position
      pos.setXYZ(0, x + dir[0] * 0.3, view.eye + dir[1] * 0.3, z + dir[2] * 0.3)
      pos.setXYZ(1, x + dir[0] * length, view.eye + dir[1] * length, z + dir[2] * length)
      pos.needsUpdate = true
      aimMaterial.color.set(target != null ? '#ef4444' : '#facc15')
      aimLine.visible = state.aim && state.cam !== 'pov'
      state.aimTarget = target != null ? { name: actors[target].name, dist: length } : null
      const hit = actor.events.findLast?.(event => event[1] === 'hit' && event[0] <= t && t - event[0] < 700)
      const victim = hit && actors.findIndex(other => other.name === hit[3])
      if (hit && victim > -1 && views[victim]) {
        const [, vx, vy, vz] = views[victim].frame
        const hp = hitGeometry.attributes.position
        hp.setXYZ(0, x, view.eye, z); hp.setXYZ(1, vx, vy + 1.1, vz); hp.needsUpdate = true
        hitMaterial.color.set(Number(hit[2]) > 3.05 ? '#ef4444' : '#e2e8f0')
        hitMaterial.opacity = 1 - (t - hit[0]) / 700
        hitLine.visible = true
      } else hitLine.visible = false
    }

    // camera
    actor.model.group.visible = actor.model.group.visible && state.cam !== 'pov'
    fpHand.visible = !mc && state.cam === 'pov' && !!view
    if (mcHand) mcHand.group.visible = state.cam === 'pov' && !!view
    if (view) {
      const [, x, y, z, yaw, pitch] = view.frame
      state.lastYaw = yaw; state.lastPitch = pitch
      if (state.cam === 'pov') {
        const dir = lookDir(yaw, pitch)
        camera.position.set(x, view.eye, z)
        camera.lookAt(x + dir[0], view.eye + dir[1], z + dir[2])
        const main = equipAt(actor.equip, t)[4]
        const swinging = actor.events.findLast?.(event => (event[1] === 'swing' || event[1] === 'hit') && event[0] <= t && t - event[0] < 300)
        if (mcHand) {
          mcHand.update({ skin: actor.skin?.canvas, slim: actor.model.slim, main, swing: swinging ? (t - swinging[0]) / 300 : null,
            light: mcWorld ? mcWorld.brightnessAt(x, view.eye, z) : 1 })
        } else {
          fpItem.visible = !!main
          if (main) { fpItem.material.color.set(itemColor(main)); fpItem.scale.setScalar(isTool(main) ? 1.4 : 2.2) }
          fpHand.rotation.x = swinging ? -Math.sin(((t - swinging[0]) / 300) * Math.PI) * 0.6 : 0
        }
      } else if (state.cam === 'follow') {
        const behind = lookDir(yaw, Math.max(-10, Math.min(45, pitch * 0.5 + 12)))
        v.set(x - behind[0] * state.followDist, view.eye - behind[1] * state.followDist + 0.4, z - behind[2] * state.followDist)
        camera.position.lerp(v, Math.min(1, dt * 0.012))
        if (camera.position.distanceTo(v) > 12) camera.position.copy(v)
        camera.lookAt(lookAt.set(x, view.eye - 0.2, z))
      } else if (state.cam === 'orbit') {
        const yawR = (state.orbit.yaw * Math.PI) / 180, pitchR = (state.orbit.pitch * Math.PI) / 180
        camera.position.set(x + Math.sin(yawR) * Math.cos(pitchR) * state.orbit.dist, y + 1 + Math.sin(pitchR) * state.orbit.dist,
          z + Math.cos(yawR) * Math.cos(pitchR) * state.orbit.dist)
        camera.lookAt(lookAt.set(x, y + 1, z))
      }
    }
    if (state.cam === 'free') {
      const f = state.free
      const move = (state.keys.has('shift') ? 22 : 8) * dt / 1000
      const dir = lookDir(f.yaw, f.pitch)
      const right = [Math.cos((f.yaw * Math.PI) / 180), 0, Math.sin((f.yaw * Math.PI) / 180)]
      if (state.keys.has('w')) { f.x += dir[0] * move; f.y += dir[1] * move; f.z += dir[2] * move }
      if (state.keys.has('s')) { f.x -= dir[0] * move; f.y -= dir[1] * move; f.z -= dir[2] * move }
      if (state.keys.has('d')) { f.x -= right[0] * move; f.z -= right[2] * move }
      if (state.keys.has('a')) { f.x += right[0] * move; f.z += right[2] * move }
      if (state.keys.has('e')) f.y += move
      if (state.keys.has('q')) f.y -= move
      camera.position.set(f.x, f.y, f.z)
      camera.lookAt(f.x + dir[0], f.y + dir[1], f.z + dir[2])
    }
    sky.position.copy(camera.position)
    if (!mc) clouds.position.x = center.x + ((performance.now() / 1000) * 0.6) % 400

    // HUD and panels
    if (view) {
      const [, x, y, z, yaw, pitch, flags, hp] = view.frame
      const vertical = (() => { const p = sample(actor.frames, t - 150); return p ? (y - p[2]) / 0.15 : 0 })()
      const chip = (on, text) => `<span class="glr-chip ${on ? 'on' : ''}">${text}</span>`
      hud.innerHTML = `<b>${esc(actor.name)}</b>${actor.subject ? ` <span class="glr-check">· ${esc(incident.check || '')}</span>` : ''}<br>
        XYZ ${x.toFixed(2)} / ${y.toFixed(2)} / ${z.toFixed(2)}<br>
        Yaw ${(((yaw % 360) + 540) % 360 - 180).toFixed(1)}°  Pitch ${pitch.toFixed(1)}°<br>
        Speed ${view.speed.toFixed(2)} b/s  ·  Up ${vertical.toFixed(2)} b/s<br>
        ${hp != null ? `Health ${Number(hp).toFixed(1)} ♥<br>` : ''}
        ${state.aimTarget ? `Looking at ${esc(state.aimTarget.name)} · ${state.aimTarget.dist.toFixed(2)} blocks<br>` : ''}
        <div class="glr-chips">${chip(flags & 2, 'Sprint')}${chip(flags & 4, 'Sneak')}${chip(flags & 1, 'Ground')}${chip(!(flags & 1) && !(flags & 8), 'Air')}${chip(flags & 8, 'Fly')}${chip(flags & 16, 'Glide')}${chip(flags & 32, 'Swim')}${chip(flags & 64, 'Block')}</div>`
    }
    const near = Math.abs(t - flagAt) < 1500
    if (view) {
      const [, x, y, z, yaw, pitch, flags, hp] = view.frame
      const previous = sample(actor.frames, t - 150)
      state.overlay = {
        name: actor.name, subject: !!actor.subject, x, y, z, yaw: (((yaw % 360) + 540) % 360) - 180, pitch, flags, hp,
        speed: view.speed, vertical: previous ? (y - previous[2]) / 0.15 : 0, aim: state.aimTarget, near,
        items: equipAt(actor.equip, t), hasEquip: actor.equip.length > 0,
        nearby: actors.map((other, n) => ({ other, n, ov: views[n] })).filter(item => item.n !== focus && item.ov)
          .map(({ other, ov }) => ({ name: other.name, dist: Math.hypot(ov.frame[1] - x, ov.frame[2] - y, ov.frame[3] - z) })),
        recent: activity.filter(item => item.t <= t).slice(-4).reverse(),
      }
    }
    flash.textContent = `⚑ FLAGGED · ${incident.check || ''}${incident.points != null ? ' · ' + incident.points + ' pts' : ''}`
    flash.classList.toggle('show', near)
    watchTag.textContent = state.focus ? `Watching ${actor.name} · click Nearby to switch` : `Watching ${actor.name}`
    timeLabel.textContent = `${fmtTime(t)} / ${fmtTime(duration)}`
    tickLabel.textContent = `tick ${Math.floor(t / 50)}`
    playButton.textContent = state.playing ? '❚❚' : '▶'
    range.value = String(t)

    const items = equipAt(actor.equip, t)
    const panelKey = `${focus}|${items.join('|')}|${Math.floor(t / 250)}`
    if (panelKey !== lastPanelKey) {
      lastPanelKey = panelKey
      $('.glr-equip-title').textContent = `Equipment · ${actor.name}`
      const slots = ['Helmet', 'Chest', 'Legs', 'Boots', 'Main hand', 'Off hand']
      $('.glr-equip').innerHTML = actor.equip.length ? slots.map((slot, n) => {
        const item = items[n]
        const hex = item ? (n < 4 ? armorColor(item) : itemColor(item)) : 'transparent'
        const icon = mc && item ? mc.icon(item, renderer) : null
        const style = icon ? `background:#1a1625 url(${icon.toDataURL()}) center/16px no-repeat` : `background:${hex}`
        return `<span class="glr-sw" style="${style}" title="${slot}"></span><span>${slot}: <b>${esc(prettyName(item))}</b></span>`
      }).join('') : '<p class="glr-muted" style="grid-column:1/-1;margin:0">Recorded by Gladiator 1.7 and newer.</p>'
      const nearby = actors.map((other, n) => ({ other, n, view: views[n] })).filter(item => item.n !== focus && item.view)
      $('.glr-near').innerHTML = (focus ? `<button data-focus="0"><span>↩ Back to ${esc(actors[0].name)}</span></button>` : '') + (nearby.length
        ? nearby.map(({ other, n, view: ov }) => {
          const distance = view ? Math.hypot(ov.frame[1] - view.frame[1], ov.frame[2] - view.frame[2], ov.frame[3] - view.frame[3]) : 0
          return `<button data-focus="${n}" title="Watch from ${esc(other.name)}"><span>${esc(other.name)}</span><small class="glr-muted">${distance.toFixed(1)} m</small></button>`
        }).join('')
        : `<p class="glr-muted" style="margin:0">${tracks ? 'Nobody within 24 blocks.' : 'Recorded by Gladiator 1.7 and newer.'}</p>`)
      root.querySelectorAll('[data-focus]').forEach(button => button.addEventListener('click', () => { state.focus = Number(button.dataset.focus); lastPanelKey = '' }))
      root.querySelectorAll('.glr-ev').forEach((row, n) => row.classList.toggle('now', Math.abs(activity[n].t - t) < 400))
    }
    drawTrack()
    renderer.render(scene, camera)
    // the game's own HUD while watching through the player's eyes
    if (mc && mcHud) {
      const dpr = state.exporting ? 1 : Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(stage.clientWidth * dpr), h = Math.round(stage.clientHeight * dpr)
      if (mcHud.width !== w || mcHud.height !== h) { mcHud.width = w; mcHud.height = h }
      const g = mcHud.getContext('2d')
      g.clearRect(0, 0, w, h)
      const pov = state.cam === 'pov' && view
      hud.style.display = pov ? 'none' : ''
      if (pov && !state.capturing) drawMcHud(g, w, h, view, actor, t)
      state.hudView = pov ? { view, actor } : null
    }
  }

  // ---------------------------------------------------------------- video frames with the HUD burned in
  const exportCanvas = document.createElement('canvas')
  function roundBox(g, x, y, w, h, r, fill) { g.fillStyle = fill; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill() }
  function drawOverlay(g, w, h) {
    const s = h / 720
    const o = state.overlay
    const font = (size, weight = 500, mono = false) => `${weight} ${size * s}px ${mono ? 'ui-monospace,SFMono-Regular,Menlo,monospace' : 'system-ui,-apple-system,Segoe UI,sans-serif'}`
    g.textBaseline = 'top'
    const gameView = mc && state.cam === 'pov'
    if (o && !gameView) {
      // HUD
      const lines = [
        `XYZ  ${o.x.toFixed(2)} / ${o.y.toFixed(2)} / ${o.z.toFixed(2)}`,
        `Yaw  ${o.yaw.toFixed(1)}°   Pitch ${o.pitch.toFixed(1)}°`,
        `Speed ${o.speed.toFixed(2)} b/s   Up ${o.vertical.toFixed(2)} b/s`,
        ...(o.hp != null ? [`Health ${Number(o.hp).toFixed(1)} ♥`] : []),
        ...(o.aim ? [`Looking at ${o.aim.name} · ${o.aim.dist.toFixed(2)} blocks`] : []),
      ]
      const boxH = (44 + lines.length * 19 + 30) * s
      roundBox(g, 16 * s, 16 * s, 330 * s, boxH, 14 * s, 'rgba(10,8,16,0.8)')
      g.fillStyle = '#fff'; g.font = font(16, 700); g.fillText(o.name, 30 * s, 28 * s)
      if (o.subject) { const nw = g.measureText(o.name).width; g.fillStyle = '#fca5a5'; g.font = font(14, 600); g.fillText(`· ${incident.check || ''}`, 30 * s + nw + 8 * s, 30 * s) }
      g.fillStyle = '#cbd5e1'; g.font = font(13, 500, true)
      lines.forEach((line, n) => g.fillText(line, 30 * s, (54 + n * 19) * s))
      let cx = 30 * s
      const cy = (58 + lines.length * 19) * s
      for (const [on, label] of [[o.flags & 2, 'Sprint'], [o.flags & 4, 'Sneak'], [o.flags & 1, 'Ground'], [!(o.flags & 1) && !(o.flags & 8), 'Air'], [o.flags & 8, 'Fly'], [o.flags & 16, 'Glide'], [o.flags & 32, 'Swim']]) {
        g.font = font(11, 600)
        const cw = g.measureText(label).width + 14 * s
        roundBox(g, cx, cy, cw, 18 * s, 9 * s, on ? '#7200ff' : '#1a1625')
        g.fillStyle = on ? '#fff' : '#a29db0'; g.fillText(label, cx + 7 * s, cy + 3 * s)
        cx += cw + 5 * s
      }
      // right column: equipment, nearby, activity
      const px = w - 286 * s
      let py = 16 * s
      const panel = (title, rows, draw) => {
        const ph = (34 + rows * 20) * s
        roundBox(g, px, py, 270 * s, ph, 14 * s, 'rgba(10,8,16,0.8)')
        g.fillStyle = '#eeecf4'; g.font = font(12, 600); g.fillText(title, px + 14 * s, py + 12 * s)
        draw(px + 14 * s, py + 32 * s)
        py += ph + 10 * s
      }
      if (o.hasEquip) {
        panel(`Equipment · ${o.name}`, 6, (x0, y0) => {
          ['Helmet', 'Chest', 'Legs', 'Boots', 'Main', 'Off hand'].forEach((slot, n) => {
            const item = o.items[n]
            const icon = mc && item ? mc.icon(item, renderer) : null
            if (icon) { g.imageSmoothingEnabled = false; g.drawImage(icon, x0 - 1 * s, y0 + n * 20 * s - 1 * s, 16 * s, 16 * s); g.imageSmoothingEnabled = true }
            else roundBox(g, x0, y0 + n * 20 * s, 14 * s, 14 * s, 3 * s, item ? (n < 4 ? armorColor(item) : itemColor(item)) : '#1a1625')
            g.fillStyle = '#e5e7eb'; g.font = font(12, 500); g.fillText(`${slot}: ${prettyName(item)}`, x0 + 22 * s, y0 + n * 20 * s)
          })
        })
      }
      if (o.nearby.length) {
        panel('Nearby players', o.nearby.length, (x0, y0) => o.nearby.forEach((item, n) => {
          g.fillStyle = '#e5e7eb'; g.font = font(12, 600); g.fillText(item.name, x0, y0 + n * 20 * s)
          g.fillStyle = '#94a3b8'; g.font = font(12, 500, true); g.textAlign = 'right'; g.fillText(`${item.dist.toFixed(1)} m`, px + 256 * s, y0 + n * 20 * s); g.textAlign = 'left'
        }))
      }
      if (o.recent.length) {
        panel('Activity', o.recent.length, (x0, y0) => o.recent.forEach((item, n) => {
          g.fillStyle = '#94a3b8'; g.font = font(11, 500, true); g.fillText(fmtTime(item.t), x0, y0 + n * 20 * s + 1 * s)
          g.fillStyle = { bad: '#f87171', warn: '#fbbf24', cmd: '#c084fc', info: '#60a5fa' }[item.cls] || '#e5e7eb'
          g.font = font(12, 500)
          let text = `${item.icon} ${item.text}`
          while (g.measureText(text).width > 200 * s && text.length > 4) text = text.slice(0, -2)
          g.fillText(text, x0 + 46 * s, y0 + n * 20 * s)
        }))
      }
    }
    if (o) {
      // flag banner
      if (o.near) {
        g.font = font(15, 800)
        const label = `⚑ FLAGGED · ${incident.check || ''}${incident.points != null ? ' · ' + incident.points + ' pts' : ''}`
        const bw = g.measureText(label).width + 32 * s
        const fy = gameView ? 16 * s : 64 * s
        roundBox(g, (w - bw) / 2, fy, bw, 32 * s, 16 * s, 'rgba(220,38,38,0.92)')
        g.fillStyle = '#fff'; g.fillText(label, (w - bw) / 2 + 16 * s, fy + 8 * s)
      }
    }
    if (gameView) {
      // first person reads like real gameplay: only a small tag and the time in the corner
      g.font = font(12, 700); g.fillStyle = 'rgba(255,255,255,0.9)'; g.textAlign = 'right'
      g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 4 * s
      g.fillText(`${o ? o.name + ' · ' : ''}${fmtTime(state.t)}`, w - 20 * s, 20 * s)
      g.font = font(11, 600); g.fillStyle = 'rgba(255,255,255,0.65)'; g.fillText('GLADIATOR REPLAY', w - 20 * s, 38 * s)
      g.shadowBlur = 0; g.textAlign = 'left'
      return
    }
    g.font = font(12, 700)
    const camLabel = `${CAMERA_LABELS[state.cam].toUpperCase()} CAMERA${state.focus ? ' · watching ' + actors[state.focus].name : ''}`
    const lw = g.measureText(camLabel).width + 24 * s
    roundBox(g, (w - lw) / 2, 20 * s, lw, 26 * s, 13 * s, 'rgba(10,8,16,0.8)')
    g.fillStyle = '#c4a5ff'; g.fillText(camLabel, (w - lw) / 2 + 12 * s, 27 * s)
    // timeline
    const by = h - 62 * s
    roundBox(g, 16 * s, by, w - 32 * s, 46 * s, 14 * s, 'rgba(10,8,16,0.82)')
    g.fillStyle = '#fff'; g.font = font(14, 700); g.fillText(state.playing || state.capturing ? '▶' : '❚❚', 30 * s, by + 15 * s)
    g.fillStyle = '#a29db0'; g.font = font(13, 500, true); g.fillText(`${fmtTime(state.t)} / ${fmtTime(duration)}`, 54 * s, by + 15 * s)
    const tx = 200 * s, tw = w - 32 * s - 200 * s - 150 * s
    if (trackCanvas.width) g.drawImage(trackCanvas, tx, by + 8 * s, tw, 30 * s)
    g.textAlign = 'right'
    g.fillText(`${state.speed}x · tick ${Math.floor(state.t / 50)}`, w - 30 * s, by + 15 * s)
    g.textAlign = 'left'
    // watermark
    g.font = font(13, 800); g.fillStyle = 'rgba(255,255,255,0.85)'
    g.textAlign = 'right'; g.fillText('GLADIATOR', w - 24 * s, by - 40 * s)
    g.font = font(11, 500); g.fillStyle = 'rgba(255,255,255,0.6)'; g.fillText('lumenstudio.fyi', w - 24 * s, by - 22 * s)
    g.textAlign = 'left'
  }
  function composite() {
    const w = canvas.width, h = canvas.height
    if (exportCanvas.width !== w || exportCanvas.height !== h) { exportCanvas.width = w; exportCanvas.height = h }
    const g = exportCanvas.getContext('2d')
    g.drawImage(canvas, 0, 0, w, h)
    if (mc && state.hudView) drawMcHud(g, w, h, state.hudView.view, state.hudView.actor, state.t, h - 70 * (h / 720))
    drawOverlay(g, w, h)
    return exportCanvas
  }
  function fixSize(width, height) {
    state.exporting = true
    renderer.setPixelRatio(1)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  function freeSize() {
    state.exporting = false
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1))
    resize()
  }

  // ---------------------------------------------------------------- loop and sizing
  function resize() {
    if (state.exporting) return
    root.classList.toggle('glr-narrow', root.clientWidth < 760)
    const width = stage.clientWidth, height = stage.clientHeight
    if (!width || !height) return
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(stage)
  observer.observe(root)
  resize()
  let raf = 0, last = performance.now()
  const frame = now => {
    const dt = Math.min(100, now - last)
    last = now
    if (state.playing) {
      state.t += dt * state.speed
      if (state.t >= duration) {
        state.t = duration
        state.playing = false
        if (recorder) recorder.stop()
      }
    }
    if (!state.capturing) {
      render(dt)
      if (recorder) composite()
    }
    raf = requestAnimationFrame(frame)
  }
  raf = requestAnimationFrame(frame)

  return {
    destroy() {
      cancelAnimationFrame(raf)
      observer.disconnect()
      document.removeEventListener('fullscreenchange', onFullChange)
      if (recorder) recorder.stop()
      for (const item of disposables) item.dispose?.()
      mc?.dispose()
      if (mc) THREE.ColorManagement.enabled = true
      renderer.dispose()
      root.remove()
    },
    seek,
    setCam,
    setSpeed,
    setFocus(n) { state.focus = n; lastPanelKey = '' },
    state,
    flagAt,
    duration,
    /** Frame-by-frame capture: beginCapture(w, h), then frame(t, dt) returns a canvas with the HUD burned in. */
    beginCapture(width = 1280, height = 720) { state.capturing = true; state.playing = false; fixSize(width, height) },
    frame(t, dt = 1000 / 30) { state.t = Math.max(0, Math.min(duration, t)); render(dt); return composite() },
    endCapture() { state.capturing = false; freeSize() },
  }
}
