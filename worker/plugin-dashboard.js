// Web dashboards for Lumen plugins (Gladiator first).
//
//  Plugin  --POST /plugin/gladiator/sync (Bearer gld_...)-->  Worker  -->  D1
//  Browser --GET  /plugin-dashboard/...  (Discord session)-->  Worker  <--  D1
//
// Ownership is decided by the licensing registry (same rules as plugin downloads): a member sees a
// plugin's dashboard only while they hold an active product that includes that plugin, or are staff.
// Plugins authenticate with a per-server token created on the website, never with the license key.
import { hasPermission, resolveAccess } from './access-control.js'
import { activeOwnership, activeRegistry, delegatedProducts } from './loyalty.js'
import { reportStatements, reportStatusFeed, reportRoutes } from './plugin-dashboard-reports.js'
import { moduleStatements, moduleRoutes } from './plugin-dashboard-modules.js'
import { banwaveStatements, banwaveRoutes } from './plugin-dashboard-banwave.js'
import { checkLogStatements, pluginLogsRoute } from './plugin-dashboard-checklogs.js'
import {
  PERMISSIONS, STAFF_PERMISSIONS as EXTRA_STAFF_PERMISSIONS, EXTRA_COMMAND_PERMS, ownerRoutes, serverExtraRoutes, overviewFor,
  syncStatements, buildExtraCommand, permsForTrusted, roleExists, ensureOwnerKey, linkRoute, linkCodeRoute, linkCodeClaimRoute, cleanupExtra,
} from './plugin-dashboard-extra.js'
import { centurionRoutes, cleanupCenturion, perfStatements } from './plugin-dashboard-centurion.js'
import {
  aiAutoReview, cleanEventsV2, cleanFramesV2, cleanTracks, falseFlagStatements, gladiatorServerRoute, securityStatements, securityView,
} from './plugin-dashboard-gladiator.js'

export const DASHBOARD_PLUGINS = [
  { id: 'gladiator', name: 'Gladiator', ready: true, blurb: 'Live anti-cheat monitoring, map, follow cam and incident replays.' },
  { id: 'centurion', name: 'Centurion', ready: true, blurb: 'Live MSPT, lag shield, memory and chunk pre-generation, plus built-in security.' },
  { id: 'sentinel', name: 'Sentinel', ready: false, blurb: 'Coming soon.' },
]
export const PLUGIN_IDS = new Set(DASHBOARD_PLUGINS.map(plugin => plugin.id))
const READY_IDS = new Set(DASHBOARD_PLUGINS.filter(plugin => plugin.ready).map(plugin => plugin.id))
const PLUGIN_NAMES = Object.fromEntries(DASHBOARD_PLUGINS.map(plugin => [plugin.id, plugin.name]))
// Owning any dashboard plugin makes you a dashboard owner (roles, trusted users and staff links are per account).
export const ownsDashboard = plugins => [...READY_IDS].some(id => plugins.has(id))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_SYNC_BYTES = 1500000
const MAX_SERVERS_PER_OWNER = 10
const ONLINE_MS = 45000
const FAST_MS = 1000
const SLOW_MS = 15000
const VIEW_WINDOW_MS = 30000
const AI_DAILY_LIMIT = 15
const AI_STAFF_LIMIT = 100
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000

export const DASHBOARD_PERMISSIONS = PERMISSIONS
const STAFF_PERMISSIONS = EXTRA_STAFF_PERMISSIONS
const ALL_OWNER = [...DASHBOARD_PERMISSIONS, 'servers.manage', 'trusted.manage']
const MAX_TRUSTED = 25
const MAX_CHUNKS_PER_SERVER = 4000
const COMMAND_KINDS = {
  kick: 'players.kick', message: 'players.message', console: 'command.run', inv_take: 'inventory.edit', inv_give: 'inventory.edit',
  falseflag: 'players.kick',
}

const ownershipCache = new Map()

const num = (value, min, max, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')
const round = (value, digits) => { const f = 10 ** digits; return Math.round(value * f) / f }

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return 'gld_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get('Content-Length') || 0)
  if (declared > maxBytes) return { error: 'Request body is too large', status: 413 }
  const text = await request.text()
  if (text.length > maxBytes) return { error: 'Request body is too large', status: 413 }
  try { return { value: JSON.parse(text) } } catch { return { error: 'Request body must be JSON', status: 400 } }
}

// Plugin ids the member currently owns through active, non-expired licenses (plus delegated access).
export async function ownedPluginIds(env, userId) {
  const cached = ownershipCache.get(userId)
  if (cached && cached.until > Date.now()) return cached.plugins
  const [owned, delegated, registry] = await Promise.all([
    activeOwnership(env, userId), delegatedProducts(env, userId), activeRegistry(env),
  ])
  const ownedProducts = new Set([...owned, ...delegated])
  const plugins = new Set()
  for (const product of registry) {
    if (!ownedProducts.has(product.productId)) continue
    for (const plugin of product.plugins) plugins.add(plugin.toLowerCase())
  }
  ownershipCache.set(userId, { plugins, until: Date.now() + 60000 })
  if (ownershipCache.size > 500) ownershipCache.delete(ownershipCache.keys().next().value)
  return plugins
}

async function authenticate(request, env, deps) {
  const authorization = request.headers.get('Authorization') || ''
  const user = await deps.verifyLoginToken(authorization.startsWith('Bearer ') ? authorization.slice(7) : '', env)
  if (!user) return { error: 'Sign in with Discord to open plugin dashboards.', status: 401 }
  const access = await resolveAccess(user.id, env)
  const staff = hasPermission(access, 'dashboard.view')
  let plugins
  try { plugins = await ownedPluginIds(env, user.id) } catch (error) {
    console.error('Plugin dashboard ownership lookup failed:', error instanceof Error ? error.name : 'Unknown error')
    if (!staff) return { error: 'Your license access could not be verified. Please try again later.', status: 503 }
    plugins = new Set()
  }
  const trusted = new Map()
  try {
    const now = Date.now()
    const rows = (await env.COMMUNITY_DB.prepare('SELECT owner_id, perms, role_id FROM pd_trusted WHERE member_id = ? AND (expires_at IS NULL OR expires_at > ?)').bind(user.id, now).all()).results || []
    for (const row of rows) {
      const list = await permsForTrusted(env, row.owner_id, row.role_id || '', row.perms)
      trusted.set(row.owner_id, new Set(list.filter(item => DASHBOARD_PERMISSIONS.includes(item))))
    }
    if (rows.length) await env.COMMUNITY_DB.prepare('UPDATE pd_trusted SET last_seen_at = ? WHERE member_id = ? AND last_seen_at < ?').bind(now, user.id, now - 3600000).run()
  } catch (error) {
    console.error('Trusted lookup failed:', error instanceof Error ? error.name : 'Unknown error')
  }
  return { user, staff, plugins, trusted }
}

const serverView = row => ({
  id: row.id,
  name: row.name,
  pluginId: row.plugin_id,
  online: Date.now() - row.last_seen_at < ONLINE_MS,
  lastSeenAt: row.last_seen_at || null,
  players: row.player_count,
  tps: row.tps,
  pluginVersion: row.plugin_version,
  minecraftVersion: row.mc_version,
  tokenHint: row.token_hint,
  createdAt: row.created_at,
  owner: row.perms ? row.perms.has('servers.manage') : undefined,
  perms: row.perms ? [...row.perms] : undefined,
})

async function loadServer(env, auth, pluginId, serverId) {
  if (!ID.test(serverId)) return null
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_servers WHERE id = ? AND plugin_id = ? AND revoked = 0').bind(serverId, pluginId).first()
  if (!row) return null
  let perms = null
  if (row.owner_id === auth.user.id) {
    if (auth.plugins.has(pluginId) || auth.staff) perms = new Set(ALL_OWNER)
  } else if (auth.trusted.has(row.owner_id)) {
    // Delegated access only lasts while the owner still holds an active license.
    const ownerPlugins = await ownedPluginIds(env, row.owner_id).catch(() => new Set())
    if (ownerPlugins.has(pluginId)) perms = new Set(auth.trusted.get(row.owner_id))
  }
  if (!perms && auth.staff) perms = new Set(STAFF_PERMISSIONS)
  if (!perms) return null
  return { ...row, perms }
}

// ---------------------------------------------------------------------------------------------
// Plugin -> Worker
// ---------------------------------------------------------------------------------------------
function cleanPlayers(list) {
  if (!Array.isArray(list)) return []
  return list.slice(0, 200).flatMap(p => {
    if (!p || typeof p.u !== 'string' || !UUID.test(p.u)) return []
    return [{
      u: p.u.toLowerCase(), n: str(p.n, 16), w: str(p.w, 40),
      x: round(num(p.x, -3e7, 3e7), 1), y: round(num(p.y, -2048, 4096), 1), z: round(num(p.z, -3e7, 3e7), 1),
      yaw: round(num(p.yaw, -360, 360), 0), pitch: round(num(p.pitch, -90, 90), 0),
      hp: round(num(p.hp, 0, 2048), 1), item: str(p.item, 40), ping: num(p.ping, 0, 60000),
      gm: str(p.gm, 12), risk: round(num(p.risk, 0, 10000), 1), br: str(p.br, 24),
      fl: num(p.fl, 0, 255),
    }]
  })
}

function cleanFrames(frames) {
  if (!Array.isArray(frames)) return []
  return frames.slice(0, 160).flatMap(frame => Array.isArray(frame) && frame.length >= 7 ? [[
    num(frame[0], 0, 120000), round(num(frame[1], -3e7, 3e7), 2), round(num(frame[2], -2048, 4096), 2),
    round(num(frame[3], -3e7, 3e7), 2), round(num(frame[4], -360, 360), 0), round(num(frame[5], -90, 90), 0), num(frame[6], 0, 255),
  ]] : [])
}

function cleanEvents(events) {
  if (!Array.isArray(events)) return []
  return events.slice(0, 120).flatMap(event => Array.isArray(event) && event.length >= 2 ? [[
    num(event[0], 0, 120000), str(event[1], 12), round(num(event[2], 0, 100, 0), 2), str(event[3], 24),
  ]] : [])
}

// 16x16 cells per chunk (full 1-block resolution). Chunks sampled by an older plugin build at the
// previous 8x8/2-block resolution simply fail this length check and are dropped rather than
// crashing the renderer on a shape it doesn't expect - they get resampled at the new resolution
// naturally as the plugin explores, same as any other chunk falling out of the refresh window.
const CHUNK_CELLS = 256
function cleanChunk(chunk) {
  if (!chunk || typeof chunk !== 'object') return null
  if (!Array.isArray(chunk.m) || !Array.isArray(chunk.h) || chunk.h.length !== CHUNK_CELLS || !Array.isArray(chunk.c) || chunk.c.length !== CHUNK_CELLS) return null
  const hasCanopy = Array.isArray(chunk.ch) && chunk.ch.length === CHUNK_CELLS && Array.isArray(chunk.cc) && chunk.cc.length === CHUNK_CELLS
  return {
    w: str(chunk.w, 40), cx: Math.trunc(num(chunk.cx, -2000000, 2000000)), cz: Math.trunc(num(chunk.cz, -2000000, 2000000)),
    data: {
      m: chunk.m.slice(0, 48).map(item => str(item, 40)),
      h: chunk.h.map(item => Math.trunc(num(item, -64, 400))),
      c: chunk.c.map(item => Math.trunc(num(item, 0, 47))),
      d: Array.isArray(chunk.d) && chunk.d.length === CHUNK_CELLS ? chunk.d.map(item => Math.trunc(num(item, 0, 60))) : undefined,
      ch: hasCanopy ? chunk.ch.map(item => Math.trunc(num(item, -64, 400))) : undefined,
      cc: hasCanopy ? chunk.cc.map(item => Math.trunc(num(item, 0, 47))) : undefined,
    },
  }
}

function cleanInventories(value) {
  if (!value || typeof value !== 'object') return null
  const out = {}
  for (const [uuid, inventory] of Object.entries(value).slice(0, 2)) {
    if (!UUID.test(uuid) || !Array.isArray(inventory)) continue
    out[uuid.toLowerCase()] = inventory.slice(0, 46).flatMap(item => Array.isArray(item) && item.length >= 3 ? [[
      Math.trunc(num(item[0], -1, 45)), str(item[1], 40), Math.trunc(num(item[2], 1, 99)), str(item[3], 40),
    ]] : [])
  }
  return out
}

async function serverFromToken(request, env, pluginId) {
  const authorization = request.headers.get('Authorization') || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!/^gld_[A-Za-z0-9_-]{40,64}$/.test(token)) return null
  const server = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_servers WHERE token_hash = ? AND revoked = 0').bind(await sha256Hex(token)).first()
  return server && server.plugin_id === pluginId ? server : null
}

export async function pluginSync(request, env, origin, deps, pluginId = 'gladiator') {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
  const authorization = request.headers.get('Authorization') || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!/^gld_[A-Za-z0-9_-]{40,64}$/.test(token)) return send({ error: 'A dashboard token is required.' }, 401)
  const server = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_servers WHERE token_hash = ? AND revoked = 0').bind(await sha256Hex(token)).first()
  if (!server) return send({ error: 'This dashboard token is invalid or was revoked.' }, 401)
  if (server.plugin_id !== pluginId) return send({ error: `This token belongs to a ${PLUGIN_NAMES[server.plugin_id] || 'different'} dashboard.` }, 401)
  if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-sync:${server.id}` })).success) {
    return send({ error: 'Slow down: sync rate exceeded.' }, 429)
  }
  const body = await readJson(request, MAX_SYNC_BYTES)
  if (body.error) return send({ error: body.error }, body.status)
  const data = body.value
  if (!data || typeof data !== 'object') return send({ error: 'Invalid sync payload.' }, 400)

  const now = Date.now()
  const players = cleanPlayers(data.players)
  const info = data.server && typeof data.server === 'object' ? data.server : {}
  const statements = []

  statements.push(env.COMMUNITY_DB.prepare(
    `UPDATE pd_servers SET last_seen_at = ?, plugin_version = ?, mc_version = ?, tps = ?, player_count = ?,
       live_json = ?, live_at = ? WHERE id = ?`,
  ).bind(now, str(info.version, 24), str(info.mc, 24), info.tps == null ? null : round(num(info.tps, 0, 40), 2),
    num(info.players, 0, 100000, players.length), JSON.stringify(players), now, server.id))

  const alerts = Array.isArray(data.alerts) ? data.alerts.slice(0, 50) : []
  for (const alert of alerts) {
    if (!alert || typeof alert.id !== 'string' || !ID.test(alert.id) || typeof alert.u !== 'string' || !UUID.test(alert.u)) continue
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO pd_alerts(id, server_id, player_uuid, player_name, check_id, points, detail, created_at, world, x, y, z) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(alert.id, server.id, alert.u.toLowerCase(), str(alert.n, 16), str(alert.check, 40), round(num(alert.points, 0, 1000), 2),
      str(alert.detail, 240), Math.min(now, num(alert.at, 0, now, now)), str(alert.w, 40),
      alert.x == null ? null : round(num(alert.x, -3e7, 3e7), 1), alert.y == null ? null : round(num(alert.y, -2048, 4096), 1),
      alert.z == null ? null : round(num(alert.z, -3e7, 3e7), 1)))
  }
  const incidents = Array.isArray(data.incidents) ? data.incidents.slice(0, 5) : []
  for (const incident of incidents) {
    if (!incident || typeof incident.id !== 'string' || !ID.test(incident.id) || typeof incident.u !== 'string' || !UUID.test(incident.u)) continue
    const v2 = incident.v === 2
    const frames = v2 ? cleanFramesV2(incident.frames) : cleanFrames(incident.frames)
    if (frames.length < 4) continue
    const tracks = cleanTracks(incident)
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO pd_incidents(id, server_id, player_uuid, player_name, check_id, points, detail, world, frames_json, events_json, created_at, tracks_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(incident.id, server.id, incident.u.toLowerCase(), str(incident.n, 16), str(incident.check, 40),
      round(num(incident.points, 0, 1000), 2), str(incident.detail, 240), str(incident.world, 40),
      JSON.stringify(frames), JSON.stringify(v2 ? cleanEventsV2(incident.events) : cleanEvents(incident.events)),
      Math.min(now, num(incident.at, 0, now, now)), tracks ? JSON.stringify(tracks) : null))
  }
  const chunks = Array.isArray(data.chunks) ? data.chunks.slice(0, 40) : []
  for (const chunk of chunks) {
    const clean = cleanChunk(chunk)
    if (!clean) continue
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT INTO pd_chunks(server_id, world, cx, cz, data, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(server_id, world, cx, cz) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).bind(server.id, clean.w, clean.cx, clean.cz, JSON.stringify(clean.data), now))
  }
  if (chunks.length) {
    statements.push(env.COMMUNITY_DB.prepare(
      `DELETE FROM pd_chunks WHERE server_id = ? AND rowid IN (SELECT rowid FROM pd_chunks WHERE server_id = ? ORDER BY updated_at DESC LIMIT -1 OFFSET ?)`,
    ).bind(server.id, server.id, MAX_CHUNKS_PER_SERVER))
  }
  const inventories = cleanInventories(data.inventories)
  if (inventories) statements.push(env.COMMUNITY_DB.prepare('UPDATE pd_servers SET inv_json = ? WHERE id = ?').bind(JSON.stringify(inventories), server.id))
  const results = Array.isArray(data.results) ? data.results.slice(0, 20) : []
  for (const result of results) {
    if (!result || typeof result.id !== 'string' || !ID.test(result.id)) continue
    statements.push(env.COMMUNITY_DB.prepare(
      `UPDATE pd_commands SET status = ?, result = ?, done_at = ? WHERE id = ? AND server_id = ?`,
    ).bind(result.ok ? 'done' : 'failed', str(result.msg, 200), now, result.id, server.id))
  }
  statements.push(...reportStatements(env, server, now, data.reports, data.reportUpdates))
  statements.push(...moduleStatements(env, server, now, data.modules))
  statements.push(...banwaveStatements(env, server, now, data.banwave))
  statements.push(...checkLogStatements(env, server, now, data.checkLogs))
  if (pluginId === 'gladiator') {
    statements.push(...falseFlagStatements(env, server, now, data.falseFlags))
    statements.push(...securityStatements(env, server, now, data.security))
  }
  statements.push(...syncStatements(env, server, now, players, info, info.tps == null ? null : round(num(info.tps, 0, 40), 2)))
  if (pluginId === 'centurion') statements.push(...perfStatements(env, server, now, data.perf))
  await env.COMMUNITY_DB.batch(statements)
  const pending = (await env.COMMUNITY_DB.prepare(
    `SELECT id, kind, payload FROM pd_commands WHERE server_id = ? AND status = 'pending' AND created_at > ? ORDER BY created_at LIMIT 10`,
  ).bind(server.id, now - 120000).all()).results || []
  if (pending.length) {
    await env.COMMUNITY_DB.batch(pending.map(item => env.COMMUNITY_DB.prepare("UPDATE pd_commands SET status = 'sent' WHERE id = ?").bind(item.id)))
  }

  const watching = now - server.view_at < VIEW_WINDOW_MS
  const ai = pluginId === 'gladiator'
    ? await aiAutoReview(env, server, now, data.aiAuto === true, deps, incidentFeatures).catch(() => [])
    : []
  return send({
    ai,
    ok: true,
    intervalMs: watching ? FAST_MS : SLOW_MS,
    watch: server.watch_until > now && server.watch_uuid ? [server.watch_uuid] : [],
    commands: pending.map(item => ({ id: item.id, kind: item.kind, ...JSON.parse(item.payload) })),
    reportStatus: await reportStatusFeed(env, server.id),
    serverTime: now,
  })
}

// ---------------------------------------------------------------------------------------------
// Incident analysis (kept deliberately cheap: one tiny prompt, cached forever, daily quota)
// ---------------------------------------------------------------------------------------------
export function incidentFeatures(frames, events) {
  const out = { seconds: 0, maxSpeed: 0, avgSpeed: 0, maxRise: 0, airMs: 0, maxTurn: 0, hits: 0, maxReach: 0, hitRate: 0 }
  if (!Array.isArray(frames) || frames.length < 2) return out
  let distance = 0, moving = 0, air = 0, bestAir = 0
  for (let i = 1; i < frames.length; i++) {
    const [t0, x0, y0, z0, yaw0, , f0] = frames[i - 1]
    const [t1, x1, y1, z1, yaw1, , f1] = frames[i]
    const dt = Math.max(0.05, (t1 - t0) / 1000)
    const speed = Math.hypot(x1 - x0, z1 - z0) / dt
    if (speed < 40) { out.maxSpeed = Math.max(out.maxSpeed, speed); distance += speed * dt; moving += dt }
    out.maxRise = Math.max(out.maxRise, (y1 - y0) / dt)
    const turn = Math.abs(((yaw1 - yaw0 + 540) % 360) - 180) / dt
    out.maxTurn = Math.max(out.maxTurn, turn)
    const grounded = (f1 & 1) || (f1 & 8) || (f1 & 16) || (f0 & 8)
    if (!grounded) { air += dt * 1000; bestAir = Math.max(bestAir, air) } else air = 0
  }
  out.seconds = (frames.at(-1)[0] - frames[0][0]) / 1000
  out.avgSpeed = moving ? distance / moving : 0
  out.airMs = bestAir
  const hits = (events || []).filter(event => event[1] === 'hit')
  out.hits = hits.length
  out.maxReach = hits.reduce((max, event) => Math.max(max, event[2]), 0)
  out.hitRate = out.seconds ? hits.length / out.seconds : 0
  for (const key of Object.keys(out)) out[key] = round(out[key], 1)
  return out
}

async function explainIncident(env, auth, row, send) {
  if (row.ai_text) return send({ text: row.ai_text, cached: true })
  if (!env.DEEPSEEK_API_KEY) return send({ error: 'AI analysis is not configured for this deployment.' }, 503)
  const day = new Date().toISOString().slice(0, 10)
  const limit = auth.staff ? AI_STAFF_LIMIT : AI_DAILY_LIMIT
  const usage = await env.COMMUNITY_DB.prepare(
    `INSERT INTO pd_ai_usage(owner_id, day, uses) VALUES (?, ?, 1)
     ON CONFLICT(owner_id, day) DO UPDATE SET uses = uses + 1 WHERE uses < ? RETURNING uses`,
  ).bind(auth.user.id, day, limit).first()
  if (!usage) return send({ error: `Daily AI analysis limit reached (${limit}). It resets at midnight UTC.` }, 429)

  const features = incidentFeatures(JSON.parse(row.frames_json), JSON.parse(row.events_json))
  const facts = `check=${row.check_id}; points=${row.points}; note=${row.detail.slice(0, 120) || 'none'}; ` +
    `window=${features.seconds}s; speed max/avg=${features.maxSpeed}/${features.avgSpeed} b/s; max upward=${features.maxRise} b/s; ` +
    `longest airborne=${features.airMs}ms; max turn=${features.maxTurn} deg/s; hits=${features.hits} (${features.hitRate}/s); max reach=${features.maxReach}`
  let upstream
  try {
    upstream = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat', temperature: 0.2, max_tokens: 130,
        messages: [
          { role: 'system', content: 'You are an anti-cheat analyst for a Minecraft server owner. From one flag\'s measurements, answer in at most 50 words: first "Likely cheating", "Likely lag/false positive" or "Inconclusive", then the key evidence and one staff action. Use only the given data. Vanilla: walk 4.3 b/s, sprint 5.6, reach 3.0 survival.' },
          { role: 'user', content: facts },
        ],
      }),
      signal: AbortSignal.timeout(20000),
    })
  } catch { return send({ error: 'AI provider is temporarily unavailable.' }, 502) }
  if (!upstream.ok) return send({ error: 'AI provider returned an error.' }, 502)
  let answer
  try { answer = (await upstream.json())?.choices?.[0]?.message?.content } catch { answer = null }
  if (typeof answer !== 'string' || !answer.trim()) return send({ error: 'AI provider returned an empty answer.' }, 502)
  const text = answer.trim().slice(0, 600)
  await env.COMMUNITY_DB.prepare('UPDATE pd_incidents SET ai_text = ?, ai_at = ? WHERE id = ?').bind(text, Date.now(), row.id).run()
  return send({ text, cached: false, features })
}

// ---------------------------------------------------------------------------------------------
// Browser -> Worker
// ---------------------------------------------------------------------------------------------
// GET /plugin-dashboard/staff/plugin-logs/:category[/summary] - see plugin-dashboard-checklogs.js.
// Staff-only and cross-customer by design, so it is authenticated the same way as the rest of the
// dashboard but deliberately does NOT go through pluginDashboard()'s per-server ownership checks.
async function staffPluginLogsRoute(request, env, origin, path, deps) {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (!env.COMMUNITY_DB) return send({ error: 'Dashboard storage is not configured.' }, 503)
  const auth = await authenticate(request, env, deps)
  if (auth.error) return send({ error: auth.error }, auth.status)
  const parts = path.replace(/^\/plugin-dashboard\/staff\/plugin-logs\/?/, '').split('/').filter(Boolean)
  return pluginLogsRoute(request, env, auth, parts, send, PLUGIN_IDS)
}

export async function pluginDashboard(request, env, origin, path, deps) {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (!env.COMMUNITY_DB) return send({ error: 'Dashboard storage is not configured.' }, 503)
  const auth = await authenticate(request, env, deps)
  if (auth.error) return send({ error: auth.error }, auth.status)
  if (!(await env.ADMIN_READ_LIMITER?.limit({ key: `pd-view:${auth.user.id}` }) ?? { success: true }).success) {
    return send({ error: 'Too many dashboard requests. Wait a moment.' }, 429)
  }

  const parts = path.replace(/^\/plugin-dashboard\/?/, '').split('/').filter(Boolean)

  if (parts.length === 0 || (parts.length === 1 && parts[0] === 'me')) {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    if (ownsDashboard(auth.plugins)) await ensureOwnerKey(env, auth.user.id)
    return send({
      plugins: DASHBOARD_PLUGINS.map(plugin => ({ ...plugin, owned: plugin.ready && (auth.staff || auth.plugins.has(plugin.id) || auth.trusted.size > 0) })),
    })
  }

  const pluginId = parts[0]
  if (!READY_IDS.has(pluginId)) return send({ error: 'This dashboard is not available yet.' }, 404)
  if (!auth.staff && !auth.plugins.has(pluginId) && auth.trusted.size === 0) return send({ error: `You need an active ${PLUGIN_NAMES[pluginId]} license to open this dashboard.` }, 403)

  const owner = await ownerRoutes(request, env, auth, parts, send)
  if (owner) return owner
  if (parts[1] === 'overview') {
    const owners = [auth.user.id, ...auth.trusted.keys()]
    const found = (await env.COMMUNITY_DB.prepare(
      `SELECT id FROM pd_servers WHERE owner_id IN (${owners.map(() => '?').join(',')}) AND plugin_id = ? AND revoked = 0 ORDER BY created_at`,
    ).bind(...owners, pluginId).all()).results || []
    const views = []
    for (const item of found) { const server = await loadServer(env, auth, pluginId, item.id); if (server) views.push(serverView(server)) }
    return send({ servers: await overviewFor(env, views) })
  }
  if (parts[1] === 'trusted') return handleTrusted(request, env, auth, parts, send)
  if (parts[1] !== 'servers') return send({ error: 'Not found' }, 404)

  // /gladiator/servers
  if (parts.length === 2) {
    if (request.method === 'GET') {
      if (ownsDashboard(auth.plugins)) await ensureOwnerKey(env, auth.user.id)
      const owners = [auth.user.id, ...auth.trusted.keys()]
      const rows = (await env.COMMUNITY_DB.prepare(
        `SELECT id FROM pd_servers WHERE owner_id IN (${owners.map(() => '?').join(',')}) AND plugin_id = ? AND revoked = 0 ORDER BY created_at`,
      ).bind(...owners, pluginId).all()).results || []
      const views = []
      for (const item of rows) {
        const row = await loadServer(env, auth, pluginId, item.id)
        if (row) views.push(serverView(row))
      }
      return send({ servers: views })
    }
    if (request.method === 'POST') {
      if (!auth.plugins.has(pluginId) && !auth.staff) return send({ error: 'Only license owners can connect servers.' }, 403)
      const body = await readJson(request, 2000)
      if (body.error) return send({ error: body.error }, body.status)
      const name = str(body.value?.name, 40).trim()
      if (name.length < 2) return send({ error: 'Give the server a name (2-40 characters).' }, 400)
      const count = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_servers WHERE owner_id = ? AND plugin_id = ? AND revoked = 0').bind(auth.user.id, pluginId).first()
      if (count.n >= MAX_SERVERS_PER_OWNER) return send({ error: `You can connect up to ${MAX_SERVERS_PER_OWNER} servers.` }, 409)
      const token = newToken()
      const id = crypto.randomUUID()
      await env.COMMUNITY_DB.prepare(
        'INSERT INTO pd_servers(id, owner_id, plugin_id, name, token_hash, token_hint, created_at) VALUES (?,?,?,?,?,?,?)',
      ).bind(id, auth.user.id, pluginId, name, await sha256Hex(token), token.slice(-4), Date.now()).run()
      return send({ server: { id, name }, token }, 201)
    }
    return send({ error: 'Method not allowed' }, 405)
  }

  const row = await loadServer(env, auth, pluginId, parts[2])
  if (!row) return send({ error: 'Server not found.' }, 404)
  const action = parts[3]

  if (!action) {
    if (request.method === 'DELETE') {
      if (!row.perms.has('servers.manage')) return send({ error: 'Only the owner can disconnect a server.' }, 403)
      await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET revoked = 1, live_json = ? WHERE id = ?').bind('[]', row.id).run()
      return send({ ok: true })
    }
    if (request.method === 'GET') return send({ server: serverView(row) })
    return send({ error: 'Method not allowed' }, 405)
  }

  if (action === 'rotate') {
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('servers.manage')) return send({ error: 'Only the owner can rotate the token.' }, 403)
    const token = newToken()
    await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET token_hash = ?, token_hint = ? WHERE id = ?').bind(await sha256Hex(token), token.slice(-4), row.id).run()
    return send({ token })
  }

  if (action === 'live') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('map.view')) return send({ error: 'You do not have permission to view the map.' }, 403)
    const url = new URL(request.url)
    const watch = row.perms.has('follow.view') ? (url.searchParams.get('watch') || '').toLowerCase() : ''
    const now = Date.now()
    const watchChanged = UUID.test(watch) && (watch !== row.watch_uuid || row.watch_until - now < 10000)
    if (now - row.view_at > 5000 || watchChanged) {
      await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET view_at = ?, watch_uuid = ?, watch_until = ? WHERE id = ?')
        .bind(now, UUID.test(watch) ? watch : '', UUID.test(watch) ? now + 20000 : 0, row.id).run()
    }
    const players = now - row.live_at < 60000 ? JSON.parse(row.live_json || '[]') : []
    const inventory = UUID.test(watch) && row.perms.has('inventory.view') ? JSON.parse(row.inv_json || '{}')[watch] ?? null : null
    const watchlist = Object.fromEntries(((await env.COMMUNITY_DB.prepare('SELECT player_uuid, reason FROM pd_watchlist WHERE server_id = ?').bind(row.id).all()).results || []).map(item => [item.player_uuid, item.reason]))
    // The 3D follow cam and the top-down map both render from explored terrain chunks (see
    // /chunks), not from this endpoint - it only needs to drive the live player positions/watch
    // heartbeat and inventory above.
    return send({ server: serverView(row), players, inventory, watchlist, serverTime: now })
  }

  if (action === 'alerts') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('alerts.view')) return send({ error: 'You do not have permission to view alerts.' }, 403)
    const url = new URL(request.url)
    const beforeParam = url.searchParams.get('before')
    const before = beforeParam ? num(beforeParam, 0, Date.now() + 1000, Date.now() + 1000) : Date.now() + 1000
    const player = (url.searchParams.get('player') || '').toLowerCase()
    const rows = (await env.COMMUNITY_DB.prepare(
      `SELECT a.id, a.player_uuid, a.player_name, a.check_id, a.points, a.detail, a.created_at, a.world, a.x, a.y, a.z,
              (SELECT i.id FROM pd_incidents i WHERE i.server_id = a.server_id AND i.player_uuid = a.player_uuid
                 AND i.check_id = a.check_id AND ABS(i.created_at - a.created_at) < 3000 LIMIT 1) AS incident_id
       FROM pd_alerts a WHERE a.server_id = ? AND a.created_at < ? ${UUID.test(player) ? 'AND a.player_uuid = ?' : ''}
       ORDER BY a.created_at DESC LIMIT 50`,
    ).bind(...[row.id, before, ...(UUID.test(player) ? [player] : [])]).all()).results || []
    return send({
      alerts: rows.map(alert => ({
        id: alert.id, playerUuid: alert.player_uuid, player: alert.player_name, check: alert.check_id,
        points: alert.points, detail: alert.detail, at: alert.created_at, incidentId: alert.incident_id,
        world: alert.world, x: alert.x, y: alert.y, z: alert.z,
      })),
    })
  }

  if (action === 'incidents') {
    if (!row.perms.has('incidents.view')) return send({ error: 'You do not have permission to view incidents.' }, 403)
    const incidentId = parts[4]
    if (request.method !== 'GET' && !(request.method === 'POST' && parts[5] === 'explain')) return send({ error: 'Method not allowed' }, 405)
    if (!incidentId) {
      const rows = (await env.COMMUNITY_DB.prepare(
        `SELECT id, player_uuid, player_name, check_id, points, detail, created_at, ai_text IS NOT NULL AS has_ai
         FROM pd_incidents WHERE server_id = ? ORDER BY created_at DESC LIMIT 50`,
      ).bind(row.id).all()).results || []
      return send({
        incidents: rows.map(item => ({
          id: item.id, playerUuid: item.player_uuid, player: item.player_name, check: item.check_id,
          points: item.points, detail: item.detail, at: item.created_at, hasAi: Boolean(item.has_ai),
        })),
      })
    }
    if (!ID.test(incidentId)) return send({ error: 'Incident not found.' }, 404)
    const incident = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_incidents WHERE id = ? AND server_id = ?').bind(incidentId, row.id).first()
    if (!incident) return send({ error: 'Incident not found.' }, 404)
    if (parts[5] === 'explain') {
      if (!row.perms.has('ai.use')) return send({ error: 'You do not have permission to use AI analysis.' }, 403)
      return explainIncident(env, auth, incident, send)
    }
    return send({
      incident: {
        id: incident.id, playerUuid: incident.player_uuid, player: incident.player_name, check: incident.check_id,
        points: incident.points, detail: incident.detail, world: incident.world, at: incident.created_at,
        frames: JSON.parse(incident.frames_json), events: JSON.parse(incident.events_json), ai: incident.ai_text,
        tracks: incident.tracks_json ? JSON.parse(incident.tracks_json) : null,
      },
    })
  }

  if (action === 'chunks') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('map.view')) return send({ error: 'You do not have permission to view the map.' }, 403)
    const url = new URL(request.url)
    const w = str(url.searchParams.get('world') || '', 40)
    const minX = Math.trunc(num(url.searchParams.get('minx'), -2000000, 2000000))
    const maxX = Math.min(minX + 40, Math.trunc(num(url.searchParams.get('maxx'), -2000000, 2000000)))
    const minZ = Math.trunc(num(url.searchParams.get('minz'), -2000000, 2000000))
    const maxZ = Math.min(minZ + 40, Math.trunc(num(url.searchParams.get('maxz'), -2000000, 2000000)))
    const rows = (await env.COMMUNITY_DB.prepare(
      'SELECT cx, cz, data FROM pd_chunks WHERE server_id = ? AND world = ? AND cx BETWEEN ? AND ? AND cz BETWEEN ? AND ? LIMIT 900',
    ).bind(row.id, w, minX, maxX, minZ, maxZ).all()).results || []
    return send({ chunks: rows.map(item => ({ cx: item.cx, cz: item.cz, ...JSON.parse(item.data) })) })
  }

  if (action === 'commands') {
    if (request.method === 'GET') {
      if (!['command.run', 'inventory.edit', 'players.kick', 'players.message', 'players.ban', 'players.mute', 'players.spectate'].some(perm => row.perms.has(perm))) return send({ error: 'You do not have permission to view the action log.' }, 403)
      const rows = (await env.COMMUNITY_DB.prepare(
        'SELECT id, kind, payload, status, result, actor_name, created_at FROM pd_commands WHERE server_id = ? ORDER BY created_at DESC LIMIT 40',
      ).bind(row.id).all()).results || []
      return send({ commands: rows.map(item => ({ id: item.id, kind: item.kind, payload: JSON.parse(item.payload), status: item.status, result: item.result, actor: item.actor_name, at: item.created_at })) })
    }
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    const body = await readJson(request, 2000)
    if (body.error) return send({ error: body.error }, body.status)
    const command = Object.hasOwn(EXTRA_COMMAND_PERMS, body.value?.kind) ? await buildExtraCommand(env, row, auth, body.value) : parseCommand(body.value)
    if (command.error) return send({ error: command.error }, 400)
    const requiredPerm = COMMAND_KINDS[command.kind] || EXTRA_COMMAND_PERMS[command.kind]
    if (!row.perms.has(requiredPerm)) return send({ error: `You need the ${requiredPerm} permission.` }, 403)
    const recent = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_commands WHERE server_id = ? AND actor_id = ? AND created_at > ?').bind(row.id, auth.user.id, Date.now() - 60000).first()
    if (recent.n >= 30) return send({ error: 'Too many actions. Wait a minute.' }, 429)
    const id = crypto.randomUUID()
    await env.COMMUNITY_DB.prepare(
      'INSERT INTO pd_commands(id, server_id, kind, payload, actor_id, actor_name, created_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(id, row.id, command.kind, JSON.stringify(command.payload), auth.user.id, str(auth.user.username || auth.user.name || auth.user.id, 40), Date.now()).run()
    return send({ id, queued: true }, 202)
  }

  const reportsRoute = await reportRoutes({ request, env, auth, row, parts, send })
  if (reportsRoute) return reportsRoute
  const modulesRoute = await moduleRoutes({ request, env, auth, row, parts, send, readJson })
  if (modulesRoute) return modulesRoute
  const banwaveRoute = await banwaveRoutes({ request, env, auth, row, parts, send, readJson })
  if (banwaveRoute) return banwaveRoute
  const centurion = await centurionRoutes({ request, env, auth, row, parts, send, readJson })
  if (centurion) return centurion
  if (action === 'security') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('alerts.view')) return send({ error: 'You do not have permission to view security reports.' }, 403)
    return send({ security: await securityView(env, row.id) })
  }

  const extra = await serverExtraRoutes({ request, env, auth, row, parts, send })
  if (extra) return extra

  return send({ error: 'Not found' }, 404)
}

function parseCommand(value) {
  const kind = value?.kind
  if (!Object.hasOwn(COMMAND_KINDS, kind)) return { error: 'Unknown action.' }
  const player = typeof value.player === 'string' ? value.player.toLowerCase() : ''
  if (kind !== 'console' && !UUID.test(player)) return { error: 'Choose a player.' }
  if (kind === 'kick') return { kind, payload: { player, reason: str(value.reason, 100) || 'Removed by a server administrator.' } }
  if (kind === 'message') {
    const text = str(value.text, 200).trim()
    return text ? { kind, payload: { player, text } } : { error: 'Write a message.' }
  }
  if (kind === 'console') {
    const text = str(value.command, 200).trim().replace(/^\/+/, '')
    return text ? { kind, payload: { command: text } } : { error: 'Enter a command.' }
  }
  if (kind === 'falseflag') return { kind, payload: { player, check: str(value.check, 40) } }
  if (kind === 'inv_take') return { kind, payload: { player, slot: Math.trunc(num(value.slot, 0, 45, -1)) } }
  const material = str(value.material, 40).toUpperCase().replace(/^MINECRAFT:/, '')
  if (!/^[A-Z0-9_]{2,40}$/.test(material)) return { error: 'Enter a valid item name, e.g. DIAMOND_SWORD.' }
  return { kind, payload: { player, material, amount: Math.trunc(num(value.amount, 1, 64, 1)) } }
}

async function handleTrusted(request, env, auth, parts, send) {
  if (!ownsDashboard(auth.plugins) && !auth.staff) return send({ error: 'Only license owners can manage trusted users.' }, 403)
  const memberId = parts[2]
  if (!memberId) {
    if (request.method === 'GET') {
      const rows = (await env.COMMUNITY_DB.prepare('SELECT member_id, member_name, perms, role_id, expires_at, last_seen_at, created_at FROM pd_trusted WHERE owner_id = ? ORDER BY created_at').bind(auth.user.id).all()).results || []
      const trusted = []
      for (const item of rows) {
        trusted.push({
          id: item.member_id, name: item.member_name, role: item.role_id, expiresAt: item.expires_at, lastSeen: item.last_seen_at || null, at: item.created_at,
          perms: await permsForTrusted(env, auth.user.id, item.role_id, item.perms),
        })
      }
      return send({ permissions: DASHBOARD_PERMISSIONS, trusted })
    }
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    const body = await readJson(request, 1000)
    if (body.error) return send({ error: body.error }, body.status)
    const username = str(body.value?.username, 40).trim().replace(/^@/, '').toLowerCase()
    if (username.length < 2) return send({ error: 'Enter their Discord username.' }, 400)
    const member = await env.COMMUNITY_DB.prepare(
      'SELECT discord_id, username, display_name FROM website_members WHERE lower(username) = ? AND registered_at IS NOT NULL LIMIT 1',
    ).bind(username).first()
    if (!member) return send({ error: 'No Lumen account was found for that Discord username. They need to sign in to lumenstudio.fyi once first.' }, 404)
    if (member.discord_id === auth.user.id) return send({ error: 'You already own this dashboard.' }, 400)
    const count = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_trusted WHERE owner_id = ?').bind(auth.user.id).first()
    if (count.n >= MAX_TRUSTED) return send({ error: `You can trust up to ${MAX_TRUSTED} users.` }, 409)
    const defaults = ['map.view', 'alerts.view']
    await env.COMMUNITY_DB.prepare(
      'INSERT OR IGNORE INTO pd_trusted(owner_id, member_id, member_name, perms, created_at) VALUES (?,?,?,?,?)',
    ).bind(auth.user.id, member.discord_id, str(member.display_name || member.username, 40), JSON.stringify(defaults), Date.now()).run()
    return send({ trusted: { id: member.discord_id, name: member.display_name || member.username, perms: defaults } }, 201)
  }
  if (!/^[0-9]{5,25}$/.test(memberId)) return send({ error: 'Not found' }, 404)
  if (request.method === 'DELETE') {
    await env.COMMUNITY_DB.prepare('DELETE FROM pd_trusted WHERE owner_id = ? AND member_id = ?').bind(auth.user.id, memberId).run()
    return send({ ok: true })
  }
  if (request.method === 'PUT') {
    const body = await readJson(request, 1000)
    if (body.error) return send({ error: body.error }, body.status)
    const existing = await env.COMMUNITY_DB.prepare('SELECT perms, role_id FROM pd_trusted WHERE owner_id = ? AND member_id = ?').bind(auth.user.id, memberId).first()
    if (!existing) return send({ error: 'That user is not trusted.' }, 404)
    let role = existing.role_id
    let perms = null
    if (typeof body.value?.role === 'string') {
      role = body.value.role
      if (role && !(await roleExists(env, auth.user.id, role))) return send({ error: 'Unknown role.' }, 400)
    }
    if (Array.isArray(body.value?.perms)) {
      perms = [...new Set(body.value.perms.filter(item => DASHBOARD_PERMISSIONS.includes(item)))]
      if (typeof body.value?.role !== 'string') role = ''
    }
    if (!perms && !role && typeof body.value?.expiresInDays === 'undefined') return send({ error: 'Nothing to update.' }, 400)
    const days = body.value?.expiresInDays
    const expiresAt = days === null ? null : typeof days === 'number' ? Date.now() + Math.min(365, Math.max(1, Math.trunc(days))) * 86400000 : undefined
    await env.COMMUNITY_DB.prepare(
      `UPDATE pd_trusted SET role_id = ?, perms = COALESCE(?, perms)${expiresAt === undefined ? '' : ', expires_at = ?'} WHERE owner_id = ? AND member_id = ?`,
    ).bind(...[role, perms ? JSON.stringify(perms) : null, ...(expiresAt === undefined ? [] : [expiresAt]), auth.user.id, memberId]).run()
    return send({ ok: true, perms: await permsForTrusted(env, auth.user.id, role, perms ? JSON.stringify(perms) : existing.perms), role, expiresAt: expiresAt ?? null })
  }
  return send({ error: 'Method not allowed' }, 405)
}

export async function handlePluginDashboard(request, env, origin, path, deps) {
  const plugin = /^\/plugin\/(gladiator|centurion)\//.exec(path)?.[1]
  if (plugin) {
    const rest = path.slice(`/plugin/${plugin}`.length)
    if (rest.startsWith('/sync')) return pluginSync(request, env, origin, deps, plugin)
    if (rest.startsWith('/link-code/')) return linkCodeRoute(request, env, origin, path, deps, plugin)
    if (rest.startsWith('/link')) return linkRoute(request, env, origin, deps, ownedPluginIds, plugin)
    if (plugin === 'gladiator' && (rest === '/ai' || rest === '/update' || rest === '/update/download')) {
      const server = await serverFromToken(request, env, plugin)
      if (!server) return deps.respond({ error: 'This dashboard token is invalid or was revoked.' }, 401, origin)
      if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-tool:${server.id}` })).success) {
        return deps.respond({ error: 'Slow down and try again in a minute.' }, 429, origin)
      }
      return gladiatorServerRoute(request, env, origin, rest, deps, server, ownedPluginIds, incidentFeatures)
    }
  }
  if (path === '/plugin-dashboard/link-code') return linkCodeClaimRoute(request, env, origin, deps, ownedPluginIds)
  if (path.startsWith('/plugin-dashboard/staff/plugin-logs/')) return staffPluginLogsRoute(request, env, origin, path, deps)
  return pluginDashboard(request, env, origin, path, deps)
}

export async function cleanupPluginDashboard(env) {
  if (!env.COMMUNITY_DB) return
  await cleanupCenturion(env).catch(error => console.error('Centurion cleanup failed:', error instanceof Error ? error.name : 'Unknown error'))
  await cleanupExtra(env, ownedPluginIds).catch(error => console.error('Dashboard extra cleanup failed:', error instanceof Error ? error.name : 'Unknown error'))
  const cutoff = Date.now() - RETENTION_MS
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare('DELETE FROM pd_alerts WHERE created_at < ?').bind(cutoff),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_incidents WHERE created_at < ?').bind(cutoff),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_false_flags WHERE created_at < ?').bind(Date.now() - 90 * 86400000),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_security WHERE server_id NOT IN (SELECT id FROM pd_servers)'),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_commands WHERE created_at < ?').bind(cutoff),
    env.COMMUNITY_DB.prepare("DELETE FROM pd_ai_usage WHERE day < date('now', '-3 days')"),
    env.COMMUNITY_DB.prepare("DELETE FROM pd_servers WHERE revoked = 1 AND created_at < ?").bind(cutoff),
  ])
}
