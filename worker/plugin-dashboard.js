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

export const DASHBOARD_PLUGINS = [
  { id: 'gladiator', name: 'Gladiator', ready: true, blurb: 'Live anti-cheat monitoring, map, follow cam and incident replays.' },
  { id: 'sentinel', name: 'Sentinel', ready: false, blurb: 'Coming soon.' },
]
const PLUGIN_IDS = new Set(DASHBOARD_PLUGINS.map(plugin => plugin.id))
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const MAX_SYNC_BYTES = 262144
const MAX_SERVERS_PER_OWNER = 10
const ONLINE_MS = 45000
const FAST_MS = 1000
const SLOW_MS = 15000
const VIEW_WINDOW_MS = 30000
const AI_DAILY_LIMIT = 15
const AI_STAFF_LIMIT = 100
const RETENTION_MS = 14 * 24 * 60 * 60 * 1000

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
  return { user, staff, plugins }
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
})

async function loadServer(env, auth, pluginId, serverId) {
  if (!ID.test(serverId)) return null
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_servers WHERE id = ? AND plugin_id = ? AND revoked = 0').bind(serverId, pluginId).first()
  if (!row) return null
  if (row.owner_id !== auth.user.id && !auth.staff) return null
  if (row.owner_id === auth.user.id && !auth.staff && !auth.plugins.has(pluginId)) return null
  return row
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

function cleanTerrain(terrain) {
  const out = {}
  if (!terrain || typeof terrain !== 'object') return out
  for (const [uuid, value] of Object.entries(terrain).slice(0, 4)) {
    if (!UUID.test(uuid) || !value || !Array.isArray(value.m) || !Array.isArray(value.h)) continue
    const radius = num(value.r, 4, 16, 12)
    const size = (radius * 2 + 1) ** 2
    if (value.h.length !== size || value.c?.length !== size) continue
    out[uuid.toLowerCase()] = {
      r: radius, ox: num(value.ox, -3e7, 3e7), oz: num(value.oz, -3e7, 3e7),
      m: value.m.slice(0, 64).map(item => str(item, 40)),
      h: value.h.map(item => num(item, -64, 400)),
      c: value.c.map(item => num(item, 0, 63)),
      at: Date.now(),
    }
  }
  return out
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

export async function pluginSync(request, env, origin, deps) {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
  const authorization = request.headers.get('Authorization') || ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : ''
  if (!/^gld_[A-Za-z0-9_-]{40,64}$/.test(token)) return send({ error: 'A dashboard token is required.' }, 401)
  const server = await env.COMMUNITY_DB.prepare('SELECT * FROM pd_servers WHERE token_hash = ? AND revoked = 0').bind(await sha256Hex(token)).first()
  if (!server) return send({ error: 'This dashboard token is invalid or was revoked.' }, 401)
  if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-sync:${server.id}` })).success) {
    return send({ error: 'Slow down: sync rate exceeded.' }, 429)
  }
  const body = await readJson(request, MAX_SYNC_BYTES)
  if (body.error) return send({ error: body.error }, body.status)
  const data = body.value
  if (!data || typeof data !== 'object') return send({ error: 'Invalid sync payload.' }, 400)

  const now = Date.now()
  const players = cleanPlayers(data.players)
  const terrain = cleanTerrain(data.terrain)
  const info = data.server && typeof data.server === 'object' ? data.server : {}
  const statements = []
  const terrainJson = Object.keys(terrain).length ? JSON.stringify({ ...JSON.parse(server.terrain_json || '{}'), ...terrain }) : null

  statements.push(env.COMMUNITY_DB.prepare(
    `UPDATE pd_servers SET last_seen_at = ?, plugin_version = ?, mc_version = ?, tps = ?, player_count = ?,
       live_json = ?, live_at = ?, terrain_json = COALESCE(?, terrain_json) WHERE id = ?`,
  ).bind(now, str(info.version, 24), str(info.mc, 24), info.tps == null ? null : round(num(info.tps, 0, 40), 2),
    num(info.players, 0, 100000, players.length), JSON.stringify(players), now, terrainJson, server.id))

  const alerts = Array.isArray(data.alerts) ? data.alerts.slice(0, 50) : []
  for (const alert of alerts) {
    if (!alert || typeof alert.id !== 'string' || !ID.test(alert.id) || typeof alert.u !== 'string' || !UUID.test(alert.u)) continue
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO pd_alerts(id, server_id, player_uuid, player_name, check_id, points, detail, created_at) VALUES (?,?,?,?,?,?,?,?)`,
    ).bind(alert.id, server.id, alert.u.toLowerCase(), str(alert.n, 16), str(alert.check, 40), round(num(alert.points, 0, 1000), 2),
      str(alert.detail, 240), Math.min(now, num(alert.at, 0, now, now))))
  }
  const incidents = Array.isArray(data.incidents) ? data.incidents.slice(0, 5) : []
  for (const incident of incidents) {
    if (!incident || typeof incident.id !== 'string' || !ID.test(incident.id) || typeof incident.u !== 'string' || !UUID.test(incident.u)) continue
    const frames = cleanFrames(incident.frames)
    if (frames.length < 4) continue
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO pd_incidents(id, server_id, player_uuid, player_name, check_id, points, detail, world, frames_json, events_json, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(incident.id, server.id, incident.u.toLowerCase(), str(incident.n, 16), str(incident.check, 40),
      round(num(incident.points, 0, 1000), 2), str(incident.detail, 240), str(incident.world, 40),
      JSON.stringify(frames), JSON.stringify(cleanEvents(incident.events)), Math.min(now, num(incident.at, 0, now, now))))
  }
  await env.COMMUNITY_DB.batch(statements)

  const watching = now - server.view_at < VIEW_WINDOW_MS
  return send({
    ok: true,
    intervalMs: watching ? FAST_MS : SLOW_MS,
    watch: server.watch_until > now && server.watch_uuid ? [server.watch_uuid] : [],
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
    return send({
      plugins: DASHBOARD_PLUGINS.map(plugin => ({ ...plugin, owned: auth.staff ? plugin.ready : auth.plugins.has(plugin.id) })),
    })
  }

  const pluginId = parts[0]
  if (!PLUGIN_IDS.has(pluginId) || pluginId !== 'gladiator') return send({ error: 'This dashboard is not available yet.' }, 404)
  if (!auth.staff && !auth.plugins.has(pluginId)) return send({ error: 'You need an active Gladiator license to open this dashboard.' }, 403)

  if (parts[1] !== 'servers') return send({ error: 'Not found' }, 404)

  // /gladiator/servers
  if (parts.length === 2) {
    if (request.method === 'GET') {
      const rows = (await env.COMMUNITY_DB.prepare(
        'SELECT * FROM pd_servers WHERE owner_id = ? AND plugin_id = ? AND revoked = 0 ORDER BY created_at',
      ).bind(auth.user.id, pluginId).all()).results || []
      return send({ servers: rows.map(serverView) })
    }
    if (request.method === 'POST') {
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
      await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET revoked = 1, live_json = ?, terrain_json = ? WHERE id = ?').bind('[]', '{}', row.id).run()
      return send({ ok: true })
    }
    if (request.method === 'GET') return send({ server: serverView(row) })
    return send({ error: 'Method not allowed' }, 405)
  }

  if (action === 'rotate') {
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    const token = newToken()
    await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET token_hash = ?, token_hint = ? WHERE id = ?').bind(await sha256Hex(token), token.slice(-4), row.id).run()
    return send({ token })
  }

  if (action === 'live') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const url = new URL(request.url)
    const watch = (url.searchParams.get('watch') || '').toLowerCase()
    const now = Date.now()
    const watchChanged = UUID.test(watch) && (watch !== row.watch_uuid || row.watch_until - now < 10000)
    if (now - row.view_at > 5000 || watchChanged) {
      await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET view_at = ?, watch_uuid = ?, watch_until = ? WHERE id = ?')
        .bind(now, UUID.test(watch) ? watch : '', UUID.test(watch) ? now + 20000 : 0, row.id).run()
    }
    const players = now - row.live_at < 60000 ? JSON.parse(row.live_json || '[]') : []
    const terrains = JSON.parse(row.terrain_json || '{}')
    const terrain = UUID.test(watch) ? terrains[watch] ?? null : null
    return send({ server: serverView(row), players, terrain, serverTime: now })
  }

  if (action === 'alerts') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const url = new URL(request.url)
    const beforeParam = url.searchParams.get('before')
    const before = beforeParam ? num(beforeParam, 0, Date.now() + 1000, Date.now() + 1000) : Date.now() + 1000
    const player = (url.searchParams.get('player') || '').toLowerCase()
    const rows = (await env.COMMUNITY_DB.prepare(
      `SELECT a.id, a.player_uuid, a.player_name, a.check_id, a.points, a.detail, a.created_at,
              (SELECT i.id FROM pd_incidents i WHERE i.server_id = a.server_id AND i.player_uuid = a.player_uuid
                 AND i.check_id = a.check_id AND ABS(i.created_at - a.created_at) < 3000 LIMIT 1) AS incident_id
       FROM pd_alerts a WHERE a.server_id = ? AND a.created_at < ? ${UUID.test(player) ? 'AND a.player_uuid = ?' : ''}
       ORDER BY a.created_at DESC LIMIT 50`,
    ).bind(...[row.id, before, ...(UUID.test(player) ? [player] : [])]).all()).results || []
    return send({
      alerts: rows.map(alert => ({
        id: alert.id, playerUuid: alert.player_uuid, player: alert.player_name, check: alert.check_id,
        points: alert.points, detail: alert.detail, at: alert.created_at, incidentId: alert.incident_id,
      })),
    })
  }

  if (action === 'incidents') {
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
      return explainIncident(env, auth, incident, send)
    }
    return send({
      incident: {
        id: incident.id, playerUuid: incident.player_uuid, player: incident.player_name, check: incident.check_id,
        points: incident.points, detail: incident.detail, world: incident.world, at: incident.created_at,
        frames: JSON.parse(incident.frames_json), events: JSON.parse(incident.events_json), ai: incident.ai_text,
      },
    })
  }

  return send({ error: 'Not found' }, 404)
}

export async function handlePluginDashboard(request, env, origin, path, deps) {
  if (path.startsWith('/plugin/gladiator/sync')) return pluginSync(request, env, origin, deps)
  return pluginDashboard(request, env, origin, path, deps)
}

export async function cleanupPluginDashboard(env) {
  if (!env.COMMUNITY_DB) return
  const cutoff = Date.now() - RETENTION_MS
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare('DELETE FROM pd_alerts WHERE created_at < ?').bind(cutoff),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_incidents WHERE created_at < ?').bind(cutoff),
    env.COMMUNITY_DB.prepare("DELETE FROM pd_ai_usage WHERE day < date('now', '-3 days')"),
    env.COMMUNITY_DB.prepare("DELETE FROM pd_servers WHERE revoked = 1 AND created_at < ?").bind(cutoff),
  ])
}
