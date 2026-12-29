// Gladiator 1.7 additions to the plugin dashboard:
//  - 30 second, 20 fps replays with equipment, actions and nearby players (stored in pd_incidents.tracks_json)
//  - one-click false flags reported from the server (pd_false_flags), so the global logs show which checks misfire
//  - security reports: plugin virus scans and Camera Guard pack stats (pd_security)
//  - Gladiator AI: automatic reviews of new high-point replays, pushed back to staff in game
//  - /gladiator ai <player> and /gladiator update (server-token routes)

const AI_AUTO_MIN_POINTS = 4
const AI_AUTO_PER_SYNC = 1
const AI_OWNER_DAILY_LIMIT = 40
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const num = (value, min, max, fallback = min) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places
const str = (value, max) => (typeof value === 'string' ? value : value == null ? '' : String(value)).replace(/[\u0000-\u001f]/g, ' ').slice(0, max)

/** Frames: [t, x, y, z, yaw, pitch, flags, hp?]. Old 4 Hz frames (7 fields) still pass. */
export function cleanFramesV2(frames, limit = 640) {
  if (!Array.isArray(frames)) return []
  return frames.slice(0, limit).flatMap(frame => Array.isArray(frame) && frame.length >= 7 ? [[
    num(frame[0], 0, 120000), round(num(frame[1], -3e7, 3e7), 2), round(num(frame[2], -2048, 4096), 2),
    round(num(frame[3], -3e7, 3e7), 2), round(num(frame[4], -360, 360), 1), round(num(frame[5], -90, 90), 1), num(frame[6], 0, 255),
    ...(frame.length >= 8 ? [round(num(frame[7], 0, 2048), 1)] : []),
    ...(frame.length >= 9 ? [num(frame[8], 0, 20) | 0] : []),
  ]] : [])
}

/** Events: [t, type, a, b]. a stays numeric for hits (reach) so the old viewer keeps working. */
export function cleanEventsV2(events, limit = 400) {
  if (!Array.isArray(events)) return []
  return events.slice(0, limit).flatMap(event => Array.isArray(event) && event.length >= 2 ? [[
    num(event[0], 0, 120000), str(event[1], 12),
    typeof event[2] === 'number' ? round(num(event[2], -1e6, 1e6, 0), 2) : str(event[2], 40),
    typeof event[3] === 'number' ? round(num(event[3], -1e6, 1e6, 0), 2) : str(event[3], 40),
  ]] : [])
}

function cleanEquip(changes) {
  if (!Array.isArray(changes)) return []
  return changes.slice(0, 60).flatMap(change => Array.isArray(change) && Array.isArray(change[1]) ? [[
    num(change[0], 0, 120000), change[1].slice(0, 16).map(item => str(item, 48)),
  ]] : [])
}

const SKIN_URL = /^https?:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]{32,80}$/
const BLOCK_STATE = /^[a-z0-9_.-]+:[a-z0-9_./-]+(\[[a-z0-9_=,.-]*\])?$/
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/** Only Mojang's own skin host is kept, so a replay can't make viewers load other sites. */
function cleanSkin(url) {
  return typeof url === 'string' && SKIN_URL.test(url) ? url.replace(/^http:/, 'https:') : ''
}

/** The real blocks around a replay: a block-state palette plus zlib-compressed 16-bit indices. */
export function cleanVolume(vol) {
  if (!vol || vol.v !== 1 || !Array.isArray(vol.size) || !Array.isArray(vol.origin) || !Array.isArray(vol.palette)) return null
  const size = vol.size.map(value => num(value, 1, 96, 1) | 0)
  if (size.length !== 3 || size[0] * size[1] * size[2] > 96 * 64 * 96) return null
  const origin = vol.origin.slice(0, 3).map(value => num(value, -30000000, 30000000, 0) | 0)
  const palette = vol.palette.slice(0, 4096).map(state => typeof state === 'string' && state.length <= 200 && BLOCK_STATE.test(state) ? state : 'minecraft:stone')
  if (typeof vol.data !== 'string' || vol.data.length > 600000 || !BASE64.test(vol.data)) return null
  const changes = Array.isArray(vol.changes) ? vol.changes.slice(0, 600).flatMap(change => Array.isArray(change) && change.length >= 6 &&
    typeof change[4] === 'string' && typeof change[5] === 'string' && BLOCK_STATE.test(change[4]) && BLOCK_STATE.test(change[5]) ? [[
      num(change[0], 0, 120000) | 0, num(change[1], -30000000, 30000000) | 0, num(change[2], -2048, 2048) | 0, num(change[3], -30000000, 30000000) | 0,
      change[4].slice(0, 200), change[5].slice(0, 200),
    ]] : []) : []
  return { v: 1, origin, size, palette, data: vol.data, biome: str(vol.biome, 40) || 'plains', changes }
}

/** The parts of a v2 replay that do not fit the old columns. Null for old incidents. */
export function cleanTracks(incident) {
  if (!incident || incident.v !== 2) return null
  const others = Array.isArray(incident.others) ? incident.others.slice(0, 6).flatMap(other => {
    if (!other || typeof other.u !== 'string' || !UUID.test(other.u)) return []
    const frames = cleanFramesV2(other.frames, 320)
    return frames.length >= 4 ? [{
      u: other.u.toLowerCase(), n: str(other.n, 16), frames, equip: cleanEquip(other.equip), events: cleanEventsV2(other.events, 200),
      skin: cleanSkin(other.skin), slim: other.slim === true,
    }] : []
  }) : []
  const tracks = { v: 2, flagAt: num(incident.flagAt, 0, 120000, 0), equip: cleanEquip(incident.equip), others,
    skin: cleanSkin(incident.skin), slim: incident.slim === true }
  const vol = cleanVolume(incident.vol)
  if (vol) tracks.vol = vol
  return tracks
}

export function falseFlagStatements(env, server, now, falseFlags) {
  if (!Array.isArray(falseFlags)) return []
  return falseFlags.slice(0, 20).flatMap(entry => entry && typeof entry.u === 'string' && UUID.test(entry.u) ? [
    env.COMMUNITY_DB.prepare('INSERT INTO pd_false_flags(server_id, player_uuid, check_id, created_at) VALUES (?,?,?,?)')
      .bind(server.id, entry.u.toLowerCase(), str(entry.check, 40) || 'unknown', Math.min(now, num(entry.at, 0, now, now))),
  ] : [])
}

function cleanSecurity(kind, data) {
  if (!data || typeof data !== 'object') return null
  if (kind === 'pluginScan') {
    const findings = Array.isArray(data.findings) ? data.findings.slice(0, 40).map(item => ({
      jar: str(item?.jar, 120), plugin: str(item?.plugin, 64), threat: str(item?.threat, 80), infected: item?.infected === true,
      parts: Array.isArray(item?.parts) ? item.parts.slice(0, 8).map(part => str(part, 160)) : [],
      action: str(item?.action, 160), backup: str(item?.backup, 200),
    })) : []
    return { scanned: num(data.scanned, 0, 10000, 0), at: num(data.at, 0, 9e15, 0), findings }
  }
  if (kind === 'cameraGuard') {
    const out = {}
    for (const key of ['sent', 'loaded', 'declined', 'spoofed', 'verifiedOnline']) out[key] = num(data[key], 0, 1e9, 0)
    out.enabled = data.enabled === true
    return out
  }
  return null
}

export function securityStatements(env, server, now, security) {
  if (!security || typeof security !== 'object') return []
  return Object.entries(security).slice(0, 4).flatMap(([kind, data]) => {
    const clean = cleanSecurity(kind, data)
    return clean ? [env.COMMUNITY_DB.prepare(
      `INSERT INTO pd_security(server_id, kind, data, updated_at) VALUES (?,?,?,?)
       ON CONFLICT(server_id, kind) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
    ).bind(server.id, kind, JSON.stringify(clean), now)] : []
  })
}

export async function securityView(env, serverId) {
  const rows = (await env.COMMUNITY_DB.prepare('SELECT kind, data, updated_at FROM pd_security WHERE server_id = ?').bind(serverId).all()).results || []
  const out = {}
  for (const row of rows) out[row.kind] = { ...JSON.parse(row.data), updatedAt: row.updated_at }
  const since = Date.now() - 30 * 86400000
  out.falseFlags = (await env.COMMUNITY_DB.prepare(
    'SELECT check_id AS check, COUNT(*) AS count FROM pd_false_flags WHERE server_id = ? AND created_at > ? GROUP BY check_id ORDER BY count DESC LIMIT 20',
  ).bind(serverId, since).all()).results || []
  return out
}

// ---------------------------------------------------------------------------------------------
// Gladiator AI
// ---------------------------------------------------------------------------------------------

/** Facts the AI may use. Commands like /gmc and /fly before a flag usually explain it. */
export function replayFacts(row, features) {
  let commands = []
  let nearby = 0
  try {
    const events = JSON.parse(row.events_json || '[]')
    commands = [...new Set(events.filter(event => event[1] === 'cmd').map(event => String(event[2]).slice(0, 20)))].slice(0, 8)
    const tracks = row.tracks_json ? JSON.parse(row.tracks_json) : null
    nearby = tracks?.others?.length || 0
  } catch { /* old rows */ }
  return `check=${row.check_id}; points=${row.points}; note=${String(row.detail || '').slice(0, 140) || 'none'}; ` +
    `window=${features.seconds}s; speed max/avg=${features.maxSpeed}/${features.avgSpeed} b/s; max upward=${features.maxRise} b/s; ` +
    `longest airborne=${features.airMs}ms; max turn=${features.maxTurn} deg/s; hits=${features.hits} (${features.hitRate}/s); ` +
    `max reach=${features.maxReach}; commands used=${commands.join(' ') || 'none'}; players nearby=${nearby}`
}

export async function askGladiatorAi(env, facts) {
  if (!env.DEEPSEEK_API_KEY) throw new Error('not-configured')
  const upstream = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'deepseek-chat', temperature: 0.2, max_tokens: 140,
      messages: [
        { role: 'system', content: 'You are Gladiator AI, an anti-cheat analyst for a Minecraft server owner. From one flag\'s measurements, answer in at most 45 words: start with "Likely cheating", "Likely lag/false flag" or "Inconclusive", then the key evidence and one staff action. Use only the given data. Vanilla: walk 4.3 b/s, sprint 5.6, sprint-jump about 7, reach 3.0 survival. Creative or fly commands, teleports, elytra and riptide explain movement flags. Be conservative: never call cheating on one weak signal.' },
        { role: 'user', content: facts },
      ],
    }),
    signal: AbortSignal.timeout(20000),
  })
  if (!upstream.ok) throw new Error('upstream')
  const answer = (await upstream.json())?.choices?.[0]?.message?.content
  if (typeof answer !== 'string' || !answer.trim()) throw new Error('empty')
  return answer.trim().slice(0, 600)
}

async function takeOwnerQuota(env, ownerId) {
  const day = new Date().toISOString().slice(0, 10)
  return !!(await env.COMMUNITY_DB.prepare(
    `INSERT INTO pd_ai_usage(owner_id, day, uses) VALUES (?, ?, 1)
     ON CONFLICT(owner_id, day) DO UPDATE SET uses = uses + 1 WHERE uses < ? RETURNING uses`,
  ).bind(ownerId, day, AI_OWNER_DAILY_LIMIT).first())
}

async function reviewRow(env, server, row, incidentFeatures) {
  if (row.ai_text) return row.ai_text
  if (!(await takeOwnerQuota(env, server.owner_id))) throw new Error('quota')
  const features = incidentFeatures(JSON.parse(row.frames_json), JSON.parse(row.events_json))
  const text = await askGladiatorAi(env, replayFacts(row, features))
  await env.COMMUNITY_DB.prepare('UPDATE pd_incidents SET ai_text = ?, ai_at = ? WHERE id = ?').bind(text, Date.now(), row.id).run()
  return text
}

/**
 * Called after each sync. Starts at most one background review of a fresh high-point replay and returns
 * finished reviews the server has not shown yet (each is pushed once).
 */
export async function aiAutoReview(env, server, now, wanted, deps, incidentFeatures) {
  if (!wanted || !env.DEEPSEEK_API_KEY) return []
  const fresh = (await env.COMMUNITY_DB.prepare(
    `SELECT * FROM pd_incidents WHERE server_id = ? AND ai_text IS NULL AND ai_at IS NULL AND points >= ? AND created_at > ?
     ORDER BY points DESC LIMIT ?`,
  ).bind(server.id, AI_AUTO_MIN_POINTS, now - 15 * 60000, AI_AUTO_PER_SYNC).all()).results || []
  for (const row of fresh) {
    // ai_at marks the attempt so a failing provider is not asked again every second.
    await env.COMMUNITY_DB.prepare('UPDATE pd_incidents SET ai_at = ? WHERE id = ? AND ai_at IS NULL').bind(now, row.id).run()
    const job = reviewRow(env, server, row, incidentFeatures).catch(() => null)
    if (deps.waitUntil) deps.waitUntil(job)
    else await job
  }
  const done = (await env.COMMUNITY_DB.prepare(
    `SELECT id, player_name, check_id, ai_text FROM pd_incidents
     WHERE server_id = ? AND ai_text IS NOT NULL AND ai_pushed = 0 AND created_at > ? ORDER BY created_at LIMIT 5`,
  ).bind(server.id, now - 3600000).all()).results || []
  if (done.length) {
    await env.COMMUNITY_DB.batch(done.map(row => env.COMMUNITY_DB.prepare('UPDATE pd_incidents SET ai_pushed = 1 WHERE id = ?').bind(row.id)))
  }
  return done.map(row => ({ id: row.id, n: row.player_name, check: row.check_id, text: row.ai_text }))
}

// ---------------------------------------------------------------------------------------------
// Server-token routes: /plugin/gladiator/ai and /plugin/gladiator/update[/download]
// ---------------------------------------------------------------------------------------------

function compareVersions(a, b) {
  const left = String(a).split(/[.-]/).map(part => Number.parseInt(part, 10) || 0)
  const right = String(b).split(/[.-]/).map(part => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) - (right[i] || 0)
  }
  return 0
}

async function latestGladiatorBuild(env) {
  return env.COMMUNITY_DB.prepare(
    `SELECT * FROM studio_downloads WHERE published = 1 AND (lower(product_key) LIKE '%gladiator%' OR lower(name) LIKE '%gladiator%')
     ORDER BY created_at DESC LIMIT 1`,
  ).first()
}

// Builds can also be stored on the licensing server (releases/gladiator/<version>.jar), which only answers with our token.
async function licensingBuildRequest(env, path, timeout) {
  if (!env.LICENSE_API_URL || !env.LICENSE_ADMIN_API_TOKEN) return null
  const url = new URL(`/v1/admin/releases/gladiator${path}`, env.LICENSE_API_URL)
  if (url.protocol !== 'https:') return null
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${env.LICENSE_ADMIN_API_TOKEN}` }, redirect: 'manual', signal: AbortSignal.timeout(timeout),
  })
  return response.ok ? response : null
}

async function licensingBuild(env) {
  try {
    const build = await (await licensingBuildRequest(env, '', 10000))?.json()
    return build && /^\d+(\.\d+){1,3}$/.test(build.version) && /^[0-9a-f]{64}$/.test(build.sha256) &&
      Number.isInteger(build.size) && build.size > 0 ? build : null
  } catch { return null }
}

export async function gladiatorServerRoute(request, env, origin, rest, deps, server, ownedPluginIds, incidentFeatures) {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (rest === '/ai') {
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    let body
    try { body = await request.json() } catch { body = null }
    const uuid = typeof body?.u === 'string' && UUID.test(body.u) ? body.u.toLowerCase() : null
    if (!uuid) return send({ error: 'Unknown player.' }, 400)
    const row = await env.COMMUNITY_DB.prepare(
      'SELECT * FROM pd_incidents WHERE server_id = ? AND player_uuid = ? ORDER BY created_at DESC LIMIT 1',
    ).bind(server.id, uuid).first()
    if (!row) return send({ error: 'No replay for that player yet. Replays are saved when a check flags.' }, 404)
    try {
      return send({ text: await reviewRow(env, server, row, incidentFeatures), check: row.check_id })
    } catch (error) {
      if (error.message === 'quota') return send({ error: `Daily Gladiator AI limit reached (${AI_OWNER_DAILY_LIMIT}). It resets at midnight UTC.` }, 429)
      if (error.message === 'not-configured') return send({ error: 'Gladiator AI is not set up on lumenstudio.fyi yet.' }, 503)
      return send({ error: 'Gladiator AI is busy right now, try again in a minute.' }, 502)
    }
  }
  if (rest === '/update' || rest === '/update/download') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const owned = await ownedPluginIds(env, server.owner_id).catch(() => null)
    if (!owned) return send({ error: 'Your licence could not be checked right now. Try again later.' }, 503)
    if (!owned.has('gladiator')) return send({ error: 'This server owner no longer has an active Gladiator licence.' }, 403)
    let build = await latestGladiatorBuild(env)
    const hosted = await licensingBuild(env)
    const useHosted = Boolean(hosted && (!build || compareVersions(hosted.version, build.version) > 0))
    if (useHosted) build = hosted
    if (!build) return send({ error: 'No Gladiator build is published yet.' }, 404)
    if (rest === '/update') {
      const current = new URL(request.url).searchParams.get('v') || '0'
      return send({ newer: compareVersions(build.version, current) > 0, version: build.version, sha256: build.sha256, size: build.size })
    }
    if (useHosted) {
      const file = await licensingBuildRequest(env, `/${build.version}/file`, 60000).catch(() => null)
      if (!file?.body) return send({ error: 'The new build could not be loaded right now. Try again later.' }, 503)
      return new Response(file.body, {
        headers: {
          'Content-Type': 'application/java-archive', 'Content-Length': String(build.size), 'Cache-Control': 'private, no-store',
          'X-Checksum-Sha256': build.sha256, 'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    let index = 0
    const stream = new ReadableStream({
      async pull(controller) {
        const result = await env.COMMUNITY_DB.prepare(
          'SELECT chunk_index, data FROM studio_download_chunks WHERE download_id = ? AND chunk_index = ?',
        ).bind(build.id, index).first()
        if (!result || typeof result.data !== 'string') { controller.error(new Error('missing chunk')); return }
        controller.enqueue(Uint8Array.from(atob(result.data), char => char.charCodeAt(0)))
        index++
        if (index >= build.chunk_count) controller.close()
      },
    })
    return new Response(stream, {
      headers: {
        'Content-Type': 'application/java-archive', 'Content-Length': String(build.size), 'Cache-Control': 'private, no-store',
        'X-Checksum-Sha256': build.sha256, 'X-Content-Type-Options': 'nosniff',
      },
    })
  }
  return send({ error: 'Not found' }, 404)
}
