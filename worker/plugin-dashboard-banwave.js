// Ban wave for the Gladiator dashboard: the plugin reports its queue, schedule and history; staff with
// banwave.manage can queue players, remove them, run a wave (optionally with a countdown) or set a schedule.
// The plugin applies commands only when dashboard.remote-actions.punishments is enabled in its config.yml.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MC_NAME = /^[A-Za-z0-9_.]{1,32}$/
const MAX_SNAPSHOT_BYTES = 120000
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')

export function banwaveStatements(env, server, now, snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return []
  let json
  try { json = JSON.stringify(snapshot) } catch { return [] }
  if (!json || json.length > MAX_SNAPSHOT_BYTES) return []
  return [env.COMMUNITY_DB.prepare(
    `INSERT INTO pd_banwave(server_id, data, updated_at) VALUES (?,?,?)
     ON CONFLICT(server_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).bind(server.id, json, now)]
}

/** Validates a ban wave command from the browser. Returns { kind, payload } or { error }. */
export function parseBanwaveCommand(value) {
  const kind = value?.kind
  if (kind === 'banwave_add') {
    const player = str(value.player, 36)
    const name = str(value.name, 32)
    if (!UUID.test(player) || !MC_NAME.test(name)) return { error: 'Choose a player with a valid UUID and name.' }
    return { kind, payload: { player: player.toLowerCase(), name, reason: str(value.reason, 240) || 'Queued from the dashboard' } }
  }
  if (kind === 'banwave_remove') {
    const player = str(value.player, 36)
    if (!UUID.test(player)) return { error: 'Invalid player.' }
    return { kind, payload: { player: player.toLowerCase() } }
  }
  if (kind === 'banwave_clear' || kind === 'banwave_cancel') return { kind, payload: {} }
  if (kind === 'banwave_run') {
    const delay = value.delay === undefined ? 0 : value.delay
    if (!Number.isInteger(delay) || delay < 0 || delay > 3600) return { error: 'Countdown must be 0 to 3600 seconds.' }
    return { kind, payload: { delay, force: value.force === true } }
  }
  if (kind === 'banwave_schedule') {
    if (typeof value.enabled !== 'boolean') return { error: 'Expected enabled true or false.' }
    const hours = value.hours === undefined ? 24 : value.hours
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) return { error: 'Interval must be 1 to 720 hours.' }
    return { kind, payload: { enabled: value.enabled, hours } }
  }
  return { error: 'Unknown action.' }
}

export async function banwaveRoutes({ request, env, auth, row, parts, send, readJson }) {
  if (parts[3] !== 'banwave') return null
  const db = env.COMMUNITY_DB
  if (!row.perms.has('banwave.view') && !row.perms.has('banwave.manage')) return send({ error: 'You need the banwave.view permission.' }, 403)
  if (!parts[4]) {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const stored = await db.prepare('SELECT data, updated_at FROM pd_banwave WHERE server_id = ?').bind(row.id).first()
    if (!stored) return send({ snapshot: null, canManage: row.perms.has('banwave.manage') })
    let snapshot = null
    try { snapshot = JSON.parse(stored.data) } catch { /* ignore a corrupt row */ }
    return send({ snapshot, updatedAt: stored.updated_at, canManage: row.perms.has('banwave.manage') })
  }
  if (parts[4] !== 'action' || request.method !== 'POST') return send({ error: 'Not found' }, 404)
  if (!row.perms.has('banwave.manage')) return send({ error: 'You need the banwave.manage permission.' }, 403)
  const body = await readJson(request, 4000)
  if (body.error) return send({ error: body.error }, body.status)
  const command = parseBanwaveCommand(body.value)
  if (command.error) return send({ error: command.error }, 400)
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM pd_commands WHERE server_id = ? AND actor_id = ? AND created_at > ?').bind(row.id, auth.user.id, Date.now() - 60000).first()
  if (recent.n >= 40) return send({ error: 'Too many changes. Wait a minute.' }, 429)
  const actor = str(auth.user.username || auth.user.name || auth.user.id, 40)
  const id = crypto.randomUUID()
  await db.prepare('INSERT INTO pd_commands(id, server_id, kind, payload, actor_id, actor_name, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id, row.id, command.kind, JSON.stringify({ ...command.payload, by: actor }), auth.user.id, actor, Date.now()).run()
  return send({ id, queued: true }, 202)
}
