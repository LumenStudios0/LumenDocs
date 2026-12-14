// Gladiator dashboard extras: roles, player profiles, notes/watchlist, health/trends/heatmap, AI summaries,
// multi-server overview, link-by-license-key and trusted-user auto-revoke. Kept separate from plugin-dashboard.js.
export const PERMISSIONS = [
  'map.view', 'follow.view', 'alerts.view', 'incidents.view', 'ai.use', 'profiles.view', 'notes.manage', 'analytics.view', 'reports.view', 'reports.manage',
  'inventory.view', 'inventory.edit', 'players.kick', 'players.message', 'players.mute', 'players.ban', 'players.spectate', 'modules.view', 'modules.edit', 'banwave.view', 'banwave.manage', 'command.run',
  'perf.view', 'perf.manage',
]
export const STAFF_PERMISSIONS = ['map.view', 'follow.view', 'alerts.view', 'incidents.view', 'ai.use', 'profiles.view', 'analytics.view', 'reports.view', 'perf.view']
const DASHBOARD_PLUGIN_NAMES = { gladiator: 'Gladiator', centurion: 'Centurion' }
const LINK_COMMANDS = { gladiator: '/gladiator link dashboard', centurion: '/ct link' }
const ownsAnyDashboard = plugins => Object.keys(DASHBOARD_PLUGIN_NAMES).some(id => plugins.has(id))
export const PRESET_ROLES = [
  { id: 'preset:viewer', name: 'Viewer', perms: ['map.view', 'alerts.view', 'perf.view'] },
  { id: 'preset:moderator', name: 'Moderator', perms: ['map.view', 'follow.view', 'alerts.view', 'incidents.view', 'profiles.view', 'notes.manage', 'analytics.view', 'reports.view', 'reports.manage', 'players.kick', 'players.message', 'players.mute', 'perf.view'] },
  { id: 'preset:senior', name: 'Senior moderator', perms: ['map.view', 'follow.view', 'alerts.view', 'incidents.view', 'ai.use', 'profiles.view', 'notes.manage', 'analytics.view', 'reports.view', 'reports.manage', 'inventory.view', 'players.kick', 'players.message', 'players.mute', 'players.ban', 'players.spectate', 'modules.view', 'banwave.view', 'perf.view', 'perf.manage'] },
  { id: 'preset:admin', name: 'Admin', perms: PERMISSIONS.filter(perm => perm !== 'command.run') },
]
export const EXTRA_COMMAND_PERMS = {
  ban: 'players.ban', unban: 'players.ban', mute: 'players.mute', unmute: 'players.mute', spectate: 'players.spectate', unspectate: 'players.spectate',
}
const MAX_CUSTOM_ROLES = 12
const MAX_SERVERS = 10
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DAY = 86400000

const num = (value, min, max, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback }
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
const newToken = () => 'gld_' + btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
async function readJson(request, maxBytes) {
  const text = await request.text()
  if (text.length > maxBytes) return { error: 'Request body is too large', status: 413 }
  try { return { value: JSON.parse(text) } } catch { return { error: 'Request body must be JSON', status: 400 } }
}

// ---- roles -----------------------------------------------------------------------------------
export async function permsForTrusted(env, ownerId, roleId, storedPerms) {
  if (roleId.startsWith('preset:')) return PRESET_ROLES.find(role => role.id === roleId)?.perms ?? []
  if (roleId.startsWith('custom:')) {
    const role = await env.COMMUNITY_DB.prepare('SELECT perms FROM pd_roles WHERE id = ? AND owner_id = ?').bind(roleId.slice(7), ownerId).first()
    try { return role ? JSON.parse(role.perms) : [] } catch { return [] }
  }
  try { return JSON.parse(storedPerms) } catch { return [] }
}

async function roleExists(env, ownerId, roleId) {
  if (roleId.startsWith('preset:')) return PRESET_ROLES.some(role => role.id === roleId)
  if (roleId.startsWith('custom:')) return Boolean(await env.COMMUNITY_DB.prepare('SELECT 1 AS ok FROM pd_roles WHERE id = ? AND owner_id = ?').bind(roleId.slice(7), ownerId).first())
  return false
}
export { roleExists }

// Owner-level routes that are not tied to one server: /roles, /mclink
export async function ownerRoutes(request, env, auth, parts, send) {
  const isOwner = ownsAnyDashboard(auth.plugins) || auth.staff
  if (parts[1] === 'mclink') {
    if (request.method === 'GET') {
      const row = await env.COMMUNITY_DB.prepare('SELECT mc_name FROM pd_mclinks WHERE member_id = ?').bind(auth.user.id).first()
      return send({ name: row?.mc_name || '' })
    }
    if (request.method !== 'PUT') return send({ error: 'Method not allowed' }, 405)
    const body = await readJson(request, 500)
    if (body.error) return send({ error: body.error }, body.status)
    const name = str(body.value?.name, 16).trim()
    if (!name) { await env.COMMUNITY_DB.prepare('DELETE FROM pd_mclinks WHERE member_id = ?').bind(auth.user.id).run(); return send({ name: '' }) }
    if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) return send({ error: 'Enter your Minecraft username (3-16 letters, numbers or _).' }, 400)
    await env.COMMUNITY_DB.prepare(
      'INSERT INTO pd_mclinks(member_id, mc_name, updated_at) VALUES (?,?,?) ON CONFLICT(member_id) DO UPDATE SET mc_name = excluded.mc_name, updated_at = excluded.updated_at',
    ).bind(auth.user.id, name, Date.now()).run()
    return send({ name })
  }
  if (parts[1] !== 'roles') return null
  if (!isOwner) return send({ error: 'Only license owners can manage roles.' }, 403)
  const id = parts[2]
  if (!id) {
    if (request.method === 'GET') {
      const rows = (await env.COMMUNITY_DB.prepare('SELECT id, name, perms FROM pd_roles WHERE owner_id = ? ORDER BY created_at').bind(auth.user.id).all()).results || []
      return send({ permissions: PERMISSIONS, presets: PRESET_ROLES, custom: rows.map(row => ({ id: 'custom:' + row.id, name: row.name, perms: JSON.parse(row.perms) })) })
    }
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    const body = await readJson(request, 2000)
    if (body.error) return send({ error: body.error }, body.status)
    const name = str(body.value?.name, 30).trim()
    if (name.length < 2) return send({ error: 'Give the role a name (2-30 characters).' }, 400)
    const perms = [...new Set((Array.isArray(body.value?.perms) ? body.value.perms : []).filter(item => PERMISSIONS.includes(item)))]
    const count = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_roles WHERE owner_id = ?').bind(auth.user.id).first()
    if (count.n >= MAX_CUSTOM_ROLES) return send({ error: `You can create up to ${MAX_CUSTOM_ROLES} custom roles.` }, 409)
    const roleId = crypto.randomUUID()
    await env.COMMUNITY_DB.prepare('INSERT INTO pd_roles(id, owner_id, name, perms, created_at) VALUES (?,?,?,?,?)').bind(roleId, auth.user.id, name, JSON.stringify(perms), Date.now()).run()
    return send({ role: { id: 'custom:' + roleId, name, perms } }, 201)
  }
  if (!UUID.test(id)) return send({ error: 'Not found' }, 404)
  if (request.method === 'DELETE') {
    const role = await env.COMMUNITY_DB.prepare('SELECT perms FROM pd_roles WHERE id = ? AND owner_id = ?').bind(id, auth.user.id).first()
    if (!role) return send({ error: 'Role not found.' }, 404)
    // Members keep what the role allowed; they just stop following later edits.
    await env.COMMUNITY_DB.batch([
      env.COMMUNITY_DB.prepare("UPDATE pd_trusted SET perms = ?, role_id = '' WHERE owner_id = ? AND role_id = ?").bind(role.perms, auth.user.id, 'custom:' + id),
      env.COMMUNITY_DB.prepare('DELETE FROM pd_roles WHERE id = ? AND owner_id = ?').bind(id, auth.user.id),
    ])
    return send({ ok: true })
  }
  if (request.method === 'PUT') {
    const body = await readJson(request, 2000)
    if (body.error) return send({ error: body.error }, body.status)
    const name = str(body.value?.name, 30).trim()
    const perms = Array.isArray(body.value?.perms) ? [...new Set(body.value.perms.filter(item => PERMISSIONS.includes(item)))] : null
    const result = await env.COMMUNITY_DB.prepare('UPDATE pd_roles SET name = COALESCE(NULLIF(?, \'\'), name), perms = COALESCE(?, perms) WHERE id = ? AND owner_id = ?')
      .bind(name, perms ? JSON.stringify(perms) : null, id, auth.user.id).run()
    if (!result.meta?.changes) return send({ error: 'Role not found.' }, 404)
    return send({ ok: true })
  }
  return send({ error: 'Method not allowed' }, 405)
}

// ---- sync side: player directory + health history ------------------------------------------------
export function syncStatements(env, server, now, players, info, tps) {
  const statements = []
  const touchPlayers = now - server.players_synced_at >= 60000 && players.length
  const touchHealth = now - server.health_at >= 300000
  if (touchPlayers) {
    const elapsed = server.players_synced_at ? Math.min(120, Math.round((now - server.players_synced_at) / 1000)) : 0
    for (const player of players) {
      statements.push(env.COMMUNITY_DB.prepare(
        `INSERT INTO pd_players(server_id, uuid, name, first_seen, last_seen, playtime_s) VALUES (?,?,?,?,?,0)
         ON CONFLICT(server_id, uuid) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen, playtime_s = playtime_s + ?`,
      ).bind(server.id, player.u, player.n, now, now, elapsed))
    }
  }
  if (touchHealth) {
    statements.push(env.COMMUNITY_DB.prepare('INSERT OR IGNORE INTO pd_health(server_id, ts, tps, players) VALUES (?,?,?,?)')
      .bind(server.id, now, tps ?? null, num(info.players, 0, 100000, players.length)))
  }
  if (touchPlayers || touchHealth) {
    statements.push(env.COMMUNITY_DB.prepare('UPDATE pd_servers SET players_synced_at = ?, health_at = ? WHERE id = ?')
      .bind(touchPlayers ? now : server.players_synced_at, touchHealth ? now : server.health_at, server.id))
  }
  return statements
}

// ---- commands that need lookups (ban, mute, spectate) ------------------------------------------------
export async function buildExtraCommand(env, server, auth, value) {
  const kind = value?.kind
  if (kind === 'unspectate' || kind === 'spectate') {
    const link = await env.COMMUNITY_DB.prepare('SELECT mc_name FROM pd_mclinks WHERE member_id = ?').bind(auth.user.id).first()
    if (!link) return { error: 'Link your Minecraft username first (Players tab).' }
    if (kind === 'unspectate') return { kind, payload: { staff: link.mc_name } }
    const player = typeof value.player === 'string' ? value.player.toLowerCase() : ''
    if (!UUID.test(player)) return { error: 'Choose a player.' }
    return { kind, payload: { player, staff: link.mc_name } }
  }
  const player = typeof value?.player === 'string' ? value.player.toLowerCase() : ''
  if (!UUID.test(player)) return { error: 'Choose a player.' }
  const known = await env.COMMUNITY_DB.prepare('SELECT name FROM pd_players WHERE server_id = ? AND uuid = ?').bind(server.id, player).first()
  if (!known) return { error: 'That player has not been seen on this server yet.' }
  const reason = str(value.reason, 100) || 'No reason given'
  if (kind === 'ban') return { kind, payload: { player, name: known.name, reason, minutes: Math.trunc(num(value.minutes, 0, 525600, 0)) } }
  if (kind === 'unban' || kind === 'unmute') return { kind, payload: { player, name: known.name } }
  return { kind, payload: { player, name: known.name, reason, minutes: Math.trunc(num(value.minutes, 1, 43200, 60)) } }
}

// ---- per-server routes ----------------------------------------------------------------------------
async function askAI(env, system, user, maxTokens) {
  if (!env.DEEPSEEK_API_KEY) return { error: 'AI analysis is not configured for this deployment.', status: 503 }
  let upstream
  try {
    upstream = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-chat', temperature: 0.3, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      signal: AbortSignal.timeout(20000),
    })
  } catch { return { error: 'AI provider is temporarily unavailable.', status: 502 } }
  if (!upstream.ok) return { error: 'AI provider returned an error.', status: 502 }
  let answer
  try { answer = (await upstream.json())?.choices?.[0]?.message?.content } catch { answer = null }
  if (typeof answer !== 'string' || !answer.trim()) return { error: 'AI provider returned an empty answer.', status: 502 }
  return { text: answer.trim().slice(0, 900) }
}

async function summaryFacts(env, serverId, since) {
  const db = env.COMMUNITY_DB
  const totals = await db.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(points),0) AS pts FROM pd_alerts WHERE server_id = ? AND created_at > ?').bind(serverId, since).first()
  const incidents = await db.prepare('SELECT COUNT(*) AS n FROM pd_incidents WHERE server_id = ? AND created_at > ?').bind(serverId, since).first()
  const checks = (await db.prepare('SELECT check_id AS c, COUNT(*) AS n FROM pd_alerts WHERE server_id = ? AND created_at > ? GROUP BY check_id ORDER BY n DESC LIMIT 4').bind(serverId, since).all()).results || []
  const players = (await db.prepare('SELECT player_name AS p, COUNT(*) AS n, ROUND(SUM(points),1) AS pts FROM pd_alerts WHERE server_id = ? AND created_at > ? GROUP BY player_uuid ORDER BY pts DESC LIMIT 4').bind(serverId, since).all()).results || []
  const health = await db.prepare('SELECT ROUND(AVG(tps),1) AS avg, ROUND(MIN(tps),1) AS min, MAX(players) AS peak FROM pd_health WHERE server_id = ? AND ts > ?').bind(serverId, since).first()
  return { totals, incidents: incidents.n, checks, players, health }
}

const isoWeek = date => {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  const day = d.getUTCDay() || 7
  d.setUTCDate(d.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1))
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - yearStart) / DAY + 1) / 7)).padStart(2, '0')}`
}

export async function serverExtraRoutes({ request, env, auth, row, parts, send }) {
  const db = env.COMMUNITY_DB
  const action = parts[3]
  const url = new URL(request.url)
  const need = perm => (row.perms.has(perm) ? null : send({ error: `You need the ${perm} permission.` }, 403))
  const now = Date.now()

  if (action === 'players') {
    const denied = need('profiles.view'); if (denied) return denied
    const uuid = parts[4]
    if (!uuid) {
      if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
      const q = str(url.searchParams.get('q') || '', 16).replace(/[%_\\]/g, '')
      const rows = (await db.prepare(
        `SELECT p.uuid, p.name, p.first_seen, p.last_seen, p.playtime_s,
                EXISTS(SELECT 1 FROM pd_watchlist w WHERE w.server_id = p.server_id AND w.player_uuid = p.uuid) AS watched,
                (SELECT COALESCE(SUM(points),0) FROM pd_alerts a WHERE a.server_id = p.server_id AND a.player_uuid = p.uuid AND a.created_at > ?) AS risk7
         FROM pd_players p WHERE p.server_id = ? ${q ? "AND p.name LIKE ? ESCAPE '\\'" : ''} ORDER BY p.last_seen DESC LIMIT 60`,
      ).bind(...[now - 7 * DAY, row.id, ...(q ? [q + '%'] : [])]).all()).results || []
      return send({ players: rows.map(p => ({ uuid: p.uuid, name: p.name, firstSeen: p.first_seen, lastSeen: p.last_seen, playtime: p.playtime_s, watched: Boolean(p.watched), risk7: Math.round(p.risk7 * 10) / 10 })) })
    }
    if (!UUID.test(uuid)) return send({ error: 'Not found' }, 404)
    const sub = parts[5]
    if (!sub) {
      if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
      const player = await db.prepare('SELECT * FROM pd_players WHERE server_id = ? AND uuid = ?').bind(row.id, uuid).first()
      if (!player) return send({ error: 'Player not found.' }, 404)
      const [alerts, incidents, checks, notes, watch, punishments] = await Promise.all([
        db.prepare('SELECT id, check_id, points, detail, created_at FROM pd_alerts WHERE server_id = ? AND player_uuid = ? ORDER BY created_at DESC LIMIT 30').bind(row.id, uuid).all(),
        db.prepare('SELECT id, check_id, points, detail, created_at FROM pd_incidents WHERE server_id = ? AND player_uuid = ? ORDER BY created_at DESC LIMIT 20').bind(row.id, uuid).all(),
        db.prepare('SELECT check_id AS c, COUNT(*) AS n, ROUND(SUM(points),1) AS pts FROM pd_alerts WHERE server_id = ? AND player_uuid = ? GROUP BY check_id ORDER BY pts DESC LIMIT 8').bind(row.id, uuid).all(),
        db.prepare('SELECT id, author_name, text, created_at FROM pd_notes WHERE server_id = ? AND player_uuid = ? ORDER BY created_at DESC LIMIT 50').bind(row.id, uuid).all(),
        db.prepare('SELECT reason, created_at FROM pd_watchlist WHERE server_id = ? AND player_uuid = ?').bind(row.id, uuid).first(),
        db.prepare(`SELECT kind, payload, status, result, actor_name, created_at FROM pd_commands WHERE server_id = ? AND kind IN ('kick','ban','unban','mute','unmute') AND json_extract(payload, '$.player') = ? ORDER BY created_at DESC LIMIT 20`).bind(row.id, uuid).all(),
      ])
      return send({
        player: { uuid, name: player.name, firstSeen: player.first_seen, lastSeen: player.last_seen, playtime: player.playtime_s },
        alerts: (alerts.results || []).map(a => ({ id: a.id, check: a.check_id, points: a.points, detail: a.detail, at: a.created_at })),
        incidents: (incidents.results || []).map(a => ({ id: a.id, check: a.check_id, points: a.points, detail: a.detail, at: a.created_at })),
        checks: checks.results || [],
        notes: (notes.results || []).map(n => ({ id: n.id, author: n.author_name, text: n.text, at: n.created_at })),
        watch: watch ? { reason: watch.reason, at: watch.created_at } : null,
        punishments: (punishments.results || []).map(p => ({ kind: p.kind, detail: JSON.parse(p.payload), status: p.status, result: p.result, actor: p.actor_name, at: p.created_at })),
      })
    }
    const writeDenied = need('notes.manage'); if (writeDenied) return writeDenied
    if (sub === 'notes') {
      if (request.method === 'POST') {
        const body = await readJson(request, 1500)
        if (body.error) return send({ error: body.error }, body.status)
        const text = str(body.value?.text, 500).trim()
        if (!text) return send({ error: 'Write a note.' }, 400)
        const count = await db.prepare('SELECT COUNT(*) AS n FROM pd_notes WHERE server_id = ? AND player_uuid = ?').bind(row.id, uuid).first()
        if (count.n >= 100) return send({ error: 'This player has too many notes.' }, 409)
        const id = crypto.randomUUID()
        await db.prepare('INSERT INTO pd_notes(id, server_id, player_uuid, author_id, author_name, text, created_at) VALUES (?,?,?,?,?,?,?)')
          .bind(id, row.id, uuid, auth.user.id, str(auth.user.globalName || auth.user.username || auth.user.id, 40), text, now).run()
        return send({ id }, 201)
      }
      if (request.method === 'DELETE' && parts[6] && UUID.test(parts[6])) {
        const note = await db.prepare('SELECT author_id FROM pd_notes WHERE id = ? AND server_id = ?').bind(parts[6], row.id).first()
        if (!note) return send({ error: 'Note not found.' }, 404)
        if (note.author_id !== auth.user.id && !row.perms.has('servers.manage')) return send({ error: 'Only the author or the owner can delete a note.' }, 403)
        await db.prepare('DELETE FROM pd_notes WHERE id = ?').bind(parts[6]).run()
        return send({ ok: true })
      }
      return send({ error: 'Method not allowed' }, 405)
    }
    if (sub === 'watch') {
      if (request.method === 'PUT') {
        const body = await readJson(request, 600)
        if (body.error) return send({ error: body.error }, body.status)
        await db.prepare(
          'INSERT INTO pd_watchlist(server_id, player_uuid, reason, added_by, created_at) VALUES (?,?,?,?,?) ON CONFLICT(server_id, player_uuid) DO UPDATE SET reason = excluded.reason',
        ).bind(row.id, uuid, str(body.value?.reason, 200), auth.user.id, now).run()
        return send({ ok: true })
      }
      if (request.method === 'DELETE') {
        await db.prepare('DELETE FROM pd_watchlist WHERE server_id = ? AND player_uuid = ?').bind(row.id, uuid).run()
        return send({ ok: true })
      }
    }
    return send({ error: 'Not found' }, 404)
  }

  if (action === 'watchlist') {
    const denied = need('profiles.view'); if (denied) return denied
    const rows = (await db.prepare(
      `SELECT w.player_uuid, w.reason, w.created_at, p.name FROM pd_watchlist w LEFT JOIN pd_players p ON p.server_id = w.server_id AND p.uuid = w.player_uuid
       WHERE w.server_id = ? ORDER BY w.created_at DESC LIMIT 100`,
    ).bind(row.id).all()).results || []
    return send({ watchlist: rows.map(item => ({ uuid: item.player_uuid, name: item.name || 'Unknown', reason: item.reason, at: item.created_at })) })
  }

  if (action === 'heatmap') {
    const denied = need('analytics.view'); if (denied) return denied
    const days = Math.trunc(num(url.searchParams.get('days'), 1, 30, 7))
    const rows = (await db.prepare('SELECT world, x, z, points, check_id, player_name, created_at FROM pd_alerts WHERE server_id = ? AND x IS NOT NULL AND created_at > ? ORDER BY created_at DESC LIMIT 6000').bind(row.id, now - days * DAY).all()).results || []
    const bins = new Map()
    for (const item of rows) {
      const cx = Math.floor(item.x / 16), cz = Math.floor(item.z / 16), key = `${item.world}|${cx}|${cz}`
      const bin = bins.get(key) || { world: item.world, cx, cz, n: 0, pts: 0, checks: new Map(), lastAt: 0, lastPlayer: null }
      bin.n += 1; bin.pts += item.points
      bin.checks.set(item.check_id, (bin.checks.get(item.check_id) || 0) + 1)
      if (item.created_at > bin.lastAt) { bin.lastAt = item.created_at; bin.lastPlayer = item.player_name }
      bins.set(key, bin)
    }
    const out = [...bins.values()].sort((a, b) => b.pts - a.pts).slice(0, 1600).map(bin => {
      let topCheck = null, topCount = 0
      for (const [check, count] of bin.checks) { if (count > topCount) { topCheck = check; topCount = count } }
      return { world: bin.world, cx: bin.cx, cz: bin.cz, n: bin.n, pts: Math.round(bin.pts * 10) / 10, topCheck, lastAt: bin.lastAt, lastPlayer: bin.lastPlayer }
    })
    return send({ days, bins: out })
  }

  if (action === 'trends') {
    const denied = need('analytics.view'); if (denied) return denied
    const days = Math.trunc(num(url.searchParams.get('days'), 3, 30, 14))
    const since = now - days * DAY
    const byDay = async table => Object.fromEntries(((await db.prepare(
      `SELECT strftime('%Y-%m-%d', created_at / 1000, 'unixepoch') AS day, COUNT(*) AS n FROM ${table} WHERE server_id = ? AND created_at > ? GROUP BY day`,
    ).bind(row.id, since).all()).results || []).map(item => [item.day, item.n]))
    const [alertDays, incidentDays] = await Promise.all([byDay('pd_alerts'), byDay('pd_incidents')])
    const series = Array.from({ length: days }, (_, index) => {
      const day = new Date(now - (days - 1 - index) * DAY).toISOString().slice(0, 10)
      return { day, alerts: alertDays[day] || 0, incidents: incidentDays[day] || 0 }
    })
    const checks = (await db.prepare('SELECT check_id AS check_name, COUNT(*) AS n FROM pd_alerts WHERE server_id = ? AND created_at > ? GROUP BY check_id ORDER BY n DESC LIMIT 8').bind(row.id, since).all()).results || []
    const players = (await db.prepare('SELECT player_uuid AS uuid, player_name AS name, COUNT(*) AS n, ROUND(SUM(points),1) AS pts FROM pd_alerts WHERE server_id = ? AND created_at > ? GROUP BY player_uuid ORDER BY pts DESC LIMIT 8').bind(row.id, since).all()).results || []
    return send({ days, series, checks: checks.map(item => ({ check: item.check_name, n: item.n })), players })
  }

  if (action === 'health') {
    const denied = need('analytics.view'); if (denied) return denied
    const hours = Math.trunc(num(url.searchParams.get('hours'), 1, 336, 24))
    const points = (await db.prepare('SELECT ts, tps, players FROM pd_health WHERE server_id = ? AND ts > ? ORDER BY ts LIMIT 700').bind(row.id, now - hours * 3600000).all()).results || []
    const tps = points.map(point => point.tps).filter(value => value != null)
    return send({
      hours, points,
      summary: { avg: tps.length ? Math.round((tps.reduce((a, b) => a + b, 0) / tps.length) * 10) / 10 : null, min: tps.length ? Math.min(...tps) : null, peakPlayers: points.reduce((max, point) => Math.max(max, point.players), 0) },
    })
  }

  if (action === 'summaries') {
    const denied = need('ai.use'); if (denied) return denied
    const latest = async kind => db.prepare('SELECT kind, period, text, created_at FROM pd_summaries WHERE server_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 1').bind(row.id, kind).first()
    const [daily, weekly, click] = await Promise.all([latest('daily'), latest('weekly'), latest('click')])
    const view = item => (item ? { text: item.text, period: item.period, at: item.created_at } : null)
    return send({ daily: view(daily), weekly: view(weekly), click: view(click), clickReadyAt: click ? click.created_at + 3600000 : 0, serverTime: now })
  }

  if (action === 'summary') {
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    const denied = need('ai.use'); if (denied) return denied
    const body = await readJson(request, 300)
    if (body.error) return send({ error: body.error }, body.status)
    const kind = body.value?.kind
    if (!['daily', 'weekly', 'click'].includes(kind)) return send({ error: 'Unknown summary type.' }, 400)
    const period = kind === 'daily' ? new Date(now).toISOString().slice(0, 10) : kind === 'weekly' ? isoWeek(new Date(now)) : 'click'
    if (kind === 'click') {
      const last = await db.prepare("SELECT text, created_at FROM pd_summaries WHERE server_id = ? AND kind = 'click' ORDER BY created_at DESC LIMIT 1").bind(row.id).first()
      if (last && now - last.created_at < 3600000) {
        return send({ error: 'The summary button is on cooldown.', text: last.text, at: last.created_at, retryAt: last.created_at + 3600000 }, 429)
      }
    } else {
      const cached = await db.prepare('SELECT text, created_at FROM pd_summaries WHERE server_id = ? AND kind = ? AND period = ?').bind(row.id, kind, period).first()
      if (cached) return send({ text: cached.text, at: cached.created_at, cached: true })
    }
    const since = now - (kind === 'weekly' ? 7 : 1) * DAY
    const facts = await summaryFacts(env, row.id, since)
    let text
    if (!facts.totals.n && !facts.incidents) {
      text = `No anti-cheat flags in the last ${kind === 'weekly' ? '7 days' : '24 hours'}. ${facts.health?.avg != null ? `TPS averaged ${facts.health.avg}.` : ''}`.trim()
    } else {
      const lines = `flags=${facts.totals.n} points=${Math.round(facts.totals.pts)} incidents=${facts.incidents}; top checks: ${facts.checks.map(c => `${c.c}x${c.n}`).join(', ') || 'none'}; top players: ${facts.players.map(p => `${p.p}(${p.n} flags, ${p.pts} pts)`).join(', ') || 'none'}; tps avg=${facts.health?.avg ?? 'n/a'} min=${facts.health?.min ?? 'n/a'}; peak players=${facts.health?.peak ?? 'n/a'}`
      const answer = await askAI(env,
        `You write a ${kind === 'weekly' ? 'weekly' : 'daily'} anti-cheat briefing for a Minecraft server owner. Use only the data. Max 80 words: two or three short bullet highlights, then one "Next:" action. No greeting.`,
        lines, 220)
      if (answer.error) return send({ error: answer.error }, answer.status)
      text = answer.text
    }
    await db.prepare('INSERT INTO pd_summaries(id, server_id, kind, period, text, created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(), row.id, kind, period, text, now).run()
    return send({ text, at: now, cached: false, ...(kind === 'click' ? { retryAt: now + 3600000 } : {}) })
  }
  return null
}

export async function overviewFor(env, views) {
  const since = Date.now() - DAY
  const out = []
  for (const view of views) {
    const alerts = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_alerts WHERE server_id = ? AND created_at > ?').bind(view.id, since).first()
    const incidents = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_incidents WHERE server_id = ? AND created_at > ?').bind(view.id, since).first()
    const reports = await env.COMMUNITY_DB.prepare("SELECT COUNT(*) AS n FROM pd_reports WHERE server_id = ? AND status = 'open'").bind(view.id).first()
    out.push({ ...view, alerts24h: alerts.n, incidents24h: incidents.n, reportsOpen: reports.n })
  }
  return out
}

// ---- link by license key ------------------------------------------------------------------------------
export async function ensureOwnerKey(env, userId) {
  if (!env.LICENSE_API_URL || !env.LICENSE_ADMIN_API_TOKEN) return
  const existing = await env.COMMUNITY_DB.prepare('SELECT updated_at FROM pd_owner_keys WHERE owner_id = ?').bind(userId).first()
  if (existing && Date.now() - existing.updated_at < 6 * 3600000) return
  try {
    const response = await fetch(new URL(`/v1/admin/users/${encodeURIComponent(userId)}/license-key`, env.LICENSE_API_URL), {
      headers: { Authorization: 'Bearer ' + env.LICENSE_ADMIN_API_TOKEN, 'X-Admin-Actor': `customer:${userId}` },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return
    const key = (await response.json())?.licenseKey
    if (typeof key !== 'string' || key.length < 16 || key.length > 128) return
    const hash = await sha256Hex(key)
    await env.COMMUNITY_DB.batch([
      env.COMMUNITY_DB.prepare('DELETE FROM pd_owner_keys WHERE owner_id = ? OR key_hash = ?').bind(userId, hash),
      env.COMMUNITY_DB.prepare('INSERT INTO pd_owner_keys(owner_id, key_hash, updated_at) VALUES (?,?,?)').bind(userId, hash, Date.now()),
    ])
  } catch (error) {
    console.error('Owner key registration failed:', error instanceof Error ? error.name : 'Unknown error')
  }
}

export async function linkRoute(request, env, origin, deps, ownedPluginIds, pluginId = 'gladiator') {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
  if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-link:${request.headers.get('CF-Connecting-IP') || 'x'}` })).success) {
    return send({ error: 'Too many link attempts. Wait a minute.' }, 429)
  }
  const body = await readJson(request, 1000)
  if (body.error) return send({ error: body.error }, body.status)
  const key = body.value?.licenseKey
  const fingerprint = body.value?.serverId
  if (typeof key !== 'string' || key.length < 16 || key.length > 128 || typeof fingerprint !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(fingerprint)) {
    return send({ error: 'A license key and server id are required.' }, 400)
  }
  const owner = await env.COMMUNITY_DB.prepare('SELECT owner_id FROM pd_owner_keys WHERE key_hash = ?').bind(await sha256Hex(key)).first()
  if (!owner) return send({ error: 'This license is not linked to a dashboard yet. Open Plugin dashboards on lumenstudio.fyi once, then restart the server.' }, 404)
  const owned = await ownedPluginIds(env, owner.owner_id).catch(() => new Set())
  if (!owned.has(pluginId)) return send({ error: `This license does not include ${DASHBOARD_PLUGIN_NAMES[pluginId]}.` }, 403)
  const issued = await issueServerToken(env, owner.owner_id, fingerprint, str(body.value?.name, 40).trim(), pluginId)
  if (issued.error) return send({ error: issued.error }, issued.status)
  return send({ token: issued.token, serverId: issued.serverId, name: issued.name }, issued.created ? 201 : 200)
}

// Reuses this install's dashboard entry (matched by fingerprint, or an unused manually created one) or makes a
// new one, and gives it a fresh token. Shared by link-by-license and /gladiator link dashboard.
async function issueServerToken(env, ownerId, fingerprint, requestedName, pluginId = 'gladiator') {
  const token = newToken()
  const hash = await sha256Hex(token)
  const name = requestedName || 'My server'
  let server = await env.COMMUNITY_DB.prepare('SELECT id, name FROM pd_servers WHERE owner_id = ? AND plugin_id = ? AND link_id = ? AND revoked = 0').bind(ownerId, pluginId, fingerprint).first()
  if (!server) server = await env.COMMUNITY_DB.prepare("SELECT id, name FROM pd_servers WHERE owner_id = ? AND plugin_id = ? AND link_id = '' AND last_seen_at = 0 AND revoked = 0 ORDER BY created_at LIMIT 1").bind(ownerId, pluginId).first()
  if (server) {
    await env.COMMUNITY_DB.prepare('UPDATE pd_servers SET token_hash = ?, token_hint = ?, link_id = ? WHERE id = ?').bind(hash, token.slice(-4), fingerprint, server.id).run()
    return { token, serverId: server.id, name: server.name, created: false }
  }
  const count = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_servers WHERE owner_id = ? AND plugin_id = ? AND revoked = 0').bind(ownerId, pluginId).first()
  if (count.n >= MAX_SERVERS) return { error: `This license already has ${MAX_SERVERS} connected servers. Remove one on the dashboard first.`, status: 409 }
  const id = crypto.randomUUID()
  await env.COMMUNITY_DB.prepare('INSERT INTO pd_servers(id, owner_id, plugin_id, name, token_hash, token_hint, created_at, link_id) VALUES (?,?,?,?,?,?,?,?)')
    .bind(id, ownerId, pluginId, name, hash, token.slice(-4), Date.now(), fingerprint).run()
  return { token, serverId: id, name, created: true }
}

// ---- /gladiator link dashboard (code shown in chat, confirmed on the website) -------------------------------
const LINK_CODE_TTL = 10 * 60000
const LINK_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no 0/O/1/I so codes survive being read aloud
const LINK_CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/

function newLinkCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const chars = [...bytes].map(byte => LINK_CODE_ALPHABET[byte % LINK_CODE_ALPHABET.length]).join('')
  return chars.slice(0, 4) + '-' + chars.slice(4)
}
const normalizeLinkCode = value => (typeof value === 'string' ? value.trim().toUpperCase() : '')

// Called by the plugin (no website session): /plugin/gladiator/link-code/start and /poll
export async function linkCodeRoute(request, env, origin, path, deps, pluginId = 'gladiator') {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
  const body = await readJson(request, 1000)
  if (body.error) return send({ error: body.error }, body.status)
  const now = Date.now()

  if (path.endsWith('/start')) {
    if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-linkcode:${request.headers.get('CF-Connecting-IP') || 'x'}` })).success) {
      return send({ error: 'Too many link attempts. Wait a minute.' }, 429)
    }
    const fingerprint = body.value?.serverId
    if (typeof fingerprint !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(fingerprint)) return send({ error: 'A server id is required.' }, 400)
    const name = str(body.value?.name, 40).trim() || 'My server'
    const pollSecret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    let code = ''
    for (let attempt = 0; attempt < 5 && !code; attempt++) {
      const candidate = newLinkCode()
      const inserted = await env.COMMUNITY_DB.prepare(
        'INSERT OR IGNORE INTO pd_link_codes(code, poll_hash, server_fingerprint, server_name, created_at, expires_at, plugin_id) VALUES (?,?,?,?,?,?,?)',
      ).bind(candidate, await sha256Hex(pollSecret), fingerprint, name, now, now + LINK_CODE_TTL, pluginId).run()
      if (inserted.meta?.changes) code = candidate
    }
    if (!code) return send({ error: 'Could not create a link code. Try again.' }, 503)
    const site = (env.ALLOWED_ORIGIN || 'https://lumenstudio.fyi').replace(/\/$/, '')
    // Gladiator's dashboard lives on LumenHost; the others stay here.
    const url = pluginId === 'gladiator' && env.LUMENHOST_URL ? `${env.LUMENHOST_URL}/gladiator/link?code=${code}` : `${site}/account/plugin-dashboards/link?code=${code}${pluginId === 'gladiator' ? '' : `&p=${pluginId}`}`
    return send({ code, pollSecret, url, expiresIn: LINK_CODE_TTL / 1000 }, 201)
  }

  if (path.endsWith('/poll')) {
    const code = normalizeLinkCode(body.value?.code)
    const secret = body.value?.pollSecret
    if (!LINK_CODE.test(code) || typeof secret !== 'string' || secret.length > 100) return send({ status: 'invalid', error: 'Invalid link code.' }, 400)
    const row = await env.COMMUNITY_DB.prepare('SELECT poll_hash, expires_at, token, owner_name, server_id, plugin_id FROM pd_link_codes WHERE code = ?').bind(code).first()
    if (!row || row.plugin_id !== pluginId || row.poll_hash !== await sha256Hex(secret)) return send({ status: 'invalid', error: 'Invalid link code.' }, 404)
    if (row.token) {
      // Hand the token over exactly once.
      await env.COMMUNITY_DB.prepare('DELETE FROM pd_link_codes WHERE code = ?').bind(code).run()
      return send({ status: 'linked', token: row.token, owner: row.owner_name || 'your account', serverId: row.server_id })
    }
    if (row.expires_at < now) return send({ status: 'expired', error: 'This link code expired.' }, 410)
    return send({ status: 'pending' })
  }
  return send({ error: 'Not found' }, 404)
}

// Called from the website by the signed-in owner: GET /plugin-dashboard/link-code?code=… and POST {code}
export async function linkCodeClaimRoute(request, env, origin, deps, ownedPluginIds) {
  const send = (payload, status = 200) => deps.respond(payload, status, origin)
  const authorization = request.headers.get('Authorization') || ''
  const user = await deps.verifyLoginToken(authorization.startsWith('Bearer ') ? authorization.slice(7) : '', env)
  if (!user) return send({ error: 'Sign in with Discord to link your server.' }, 401)
  const now = Date.now()
  let code
  if (request.method === 'GET') {
    code = normalizeLinkCode(new URL(request.url).searchParams.get('code'))
  } else if (request.method === 'POST') {
    const body = await readJson(request, 500)
    if (body.error) return send({ error: body.error }, body.status)
    code = normalizeLinkCode(body.value?.code)
  } else {
    return send({ error: 'Method not allowed' }, 405)
  }
  if (!LINK_CODE.test(code)) return send({ error: 'That link code is not valid.' }, 400)
  const row = await env.COMMUNITY_DB.prepare('SELECT server_name, server_fingerprint, expires_at, claimed_by, plugin_id FROM pd_link_codes WHERE code = ?').bind(code).first()
  if (!row) return send({ error: 'That link was not found. It may have been used already — run the link command on your server again.' }, 404)
  const pluginId = row.plugin_id || 'gladiator'
  const pluginName = DASHBOARD_PLUGIN_NAMES[pluginId] || 'Gladiator'
  const again = `Run ${LINK_COMMANDS[pluginId] || LINK_COMMANDS.gladiator} again`
  if (row.claimed_by) {
    return row.claimed_by === user.id
      ? send({ code, serverName: row.server_name, linked: true, pluginId })
      : send({ error: 'That link was already used by another account.' }, 409)
  }
  if (row.expires_at < now) return send({ error: `That link expired. ${again} for a new one.` }, 410)
  if (request.method === 'GET') return send({ code, serverName: row.server_name, expiresAt: row.expires_at, linked: false, pluginId })

  if (env.ADMIN_READ_LIMITER && !(await env.ADMIN_READ_LIMITER.limit({ key: `pd-linkclaim:${user.id}` })).success) {
    return send({ error: 'Too many attempts. Wait a minute.' }, 429)
  }
  const owned = await ownedPluginIds(env, user.id).catch(() => null)
  if (!owned) return send({ error: 'Your license could not be checked right now. Try again in a minute.' }, 503)
  if (!owned.has(pluginId)) return send({ error: `You need an active ${pluginName} license on this account to link a server.` }, 403)
  const issued = await issueServerToken(env, user.id, row.server_fingerprint, row.server_name, pluginId)
  if (issued.error) return send({ error: issued.error }, issued.status)
  const ownerName = str(user.globalName || user.username, 40) || 'your account'
  const claimed = await env.COMMUNITY_DB.prepare(
    'UPDATE pd_link_codes SET claimed_by = ?, owner_name = ?, server_id = ?, token = ? WHERE code = ? AND claimed_by IS NULL AND expires_at >= ?',
  ).bind(user.id, ownerName, issued.serverId, issued.token, code, now).run()
  if (!claimed.meta?.changes) return send({ error: `That link was just used or expired. ${again}.` }, 409)
  return send({ code, serverName: row.server_name, linked: true, serverId: issued.serverId, pluginId })
}

// ---- cleanup / auto-revoke -----------------------------------------------------------------------------
export async function cleanupExtra(env, ownedPluginIds) {
  const now = Date.now()
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare('DELETE FROM pd_health WHERE ts < ?').bind(now - 14 * DAY),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_summaries WHERE created_at < ?').bind(now - 60 * DAY),
    env.COMMUNITY_DB.prepare('DELETE FROM pd_link_codes WHERE expires_at < ?').bind(now - 30 * 60000),
    // Auto-revoke: expired grants and members who have not opened a dashboard for 30 days.
    env.COMMUNITY_DB.prepare('DELETE FROM pd_trusted WHERE (expires_at IS NOT NULL AND expires_at < ?) OR (last_seen_at > 0 AND last_seen_at < ?) OR (last_seen_at = 0 AND created_at < ?)')
      .bind(now, now - 30 * DAY, now - 30 * DAY),
  ])
  // Hourly: drop all delegated access for owners whose Gladiator license has lapsed.
  if (new Date(now).getUTCMinutes() >= 5) return
  const owners = (await env.COMMUNITY_DB.prepare('SELECT DISTINCT owner_id FROM pd_trusted LIMIT 25').all()).results || []
  for (const owner of owners) {
    const plugins = await ownedPluginIds(env, owner.owner_id).catch(() => null)
    if (plugins && !ownsAnyDashboard(plugins)) await env.COMMUNITY_DB.prepare('DELETE FROM pd_trusted WHERE owner_id = ?').bind(owner.owner_id).run()
  }
}
