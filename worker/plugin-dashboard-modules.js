// Module controls for the Gladiator dashboard: the plugin sends a snapshot of its modules, settings and xray ore
// lists; staff with modules.edit can queue validated changes that the plugin applies (only when the server owner
// has enabled dashboard.remote-actions.modules in config.yml).
const MODULE_IDS = [
  'antipacket', 'antixray', 'antidupe', 'anticheat', 'antibanevasion', 'antistructures', 'antiexploit', 'antiesp', 'freecam',
  'antiaim', 'antikillaura', 'antinoclip', 'antifly', 'antiboatfly', 'antifastplace', 'antiscaffold', 'antiautototem', 'antireach', 'antispeed', 'ddos',
  'aimbot', 'autoclicker', 'hitbox', 'fastbreak', 'antiinventory', 'antielytra', 'badpackets',
]
const PUNISHMENTS = ['alert', 'warn', 'kick', 'temp-ban', 'ban', 'banwave']
const ORE_OPTIONS = ['enabled', 'window-seconds', 'threshold-weight', 'cooldown-seconds']
const SETTING_KEY = /^[a-z0-9][a-z0-9.-]{1,59}$/
const ORE_NAME = /^[a-z][a-z0-9_]{2,39}$/
const MAX_SNAPSHOT_BYTES = 150000
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')

export function moduleStatements(env, server, now, snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return []
  let json
  try { json = JSON.stringify(snapshot) } catch { return [] }
  if (!json || json.length > MAX_SNAPSHOT_BYTES) return []
  return [env.COMMUNITY_DB.prepare(
    `INSERT INTO pd_modules(server_id, data, updated_at) VALUES (?,?,?)
     ON CONFLICT(server_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
  ).bind(server.id, json, now)]
}

/** Validates a module command from the browser. Returns { kind, payload } or { error }. */
export function parseModuleCommand(value) {
  const kind = value?.kind
  if (kind === 'module_set') {
    const module = str(value.module, 30)
    if (!MODULE_IDS.includes(module)) return { error: 'Unknown module.' }
    if (typeof value.enabled === 'boolean') return { kind, payload: { module, enabled: value.enabled } }
    if (typeof value.alertStaff === 'boolean') return { kind, payload: { module, alertStaff: value.alertStaff } }
    if (typeof value.punishment === 'string' && PUNISHMENTS.includes(value.punishment)) return { kind, payload: { module, punishment: value.punishment } }
    if (Number.isInteger(value.points) && value.points >= 1 && value.points <= 20) return { kind, payload: { module, points: value.points } }
    return { error: 'Nothing valid to change.' }
  }
  if (kind === 'setting_set') {
    const module = str(value.module, 30)
    const key = str(value.key, 60)
    if (!MODULE_IDS.includes(module) || !SETTING_KEY.test(key)) return { error: 'Unknown setting.' }
    if (typeof value.value === 'boolean') return { kind, payload: { module, key, value: value.value } }
    if (typeof value.value === 'number' && Number.isFinite(value.value) && Math.abs(value.value) <= 1e7) return { kind, payload: { module, key, value: value.value } }
    return { error: 'Enter a number or true/false.' }
  }
  if (kind === 'ore_set') {
    const name = str(value.name, 40).toLowerCase()
    if (!ORE_NAME.test(name) || !(name.endsWith('_ore') || name === 'ancient_debris')) return { error: 'Choose an ore block.' }
    if (value.remove === true) return { kind, payload: { name, remove: true } }
    const weight = Number.isInteger(value.weight) ? value.weight : 1
    if (weight < 0 || weight > 1000) return { error: 'Weight must be 0 to 1000.' }
    return { kind, payload: { name, enabled: value.enabled !== false, weight } }
  }
  if (kind === 'ore_option') {
    const key = str(value.key, 30)
    if (!ORE_OPTIONS.includes(key)) return { error: 'Unknown ore option.' }
    if (key === 'enabled') return typeof value.value === 'boolean' ? { kind, payload: { key, value: value.value } } : { error: 'Expected true or false.' }
    if (!Number.isInteger(value.value) || value.value < 0 || value.value > 100000) return { error: 'Enter a whole number.' }
    return { kind, payload: { key, value: value.value } }
  }
  if (kind === 'detector_set') {
    const name = str(value.name, 60)
    if (!/^[A-Za-z][A-Za-z0-9]{3,59}$/.test(name) || typeof value.enabled !== 'boolean') return { error: 'Unknown detector.' }
    return { kind, payload: { name, enabled: value.enabled } }
  }
  if (kind === 'decoy_ores') {
    const names = Array.isArray(value.names) ? [...new Set(value.names.map(item => str(item, 40).toLowerCase()))] : []
    if (!names.length || names.length > 24 || !names.every(name => ORE_NAME.test(name) && (name.endsWith('_ore') || name === 'ancient_debris'))) return { error: 'Choose 1 to 24 ore blocks.' }
    return { kind, payload: { names, nether: value.nether === true } }
  }
  return { error: 'Unknown action.' }
}

export async function moduleRoutes({ request, env, auth, row, parts, send, readJson }) {
  if (parts[3] !== 'modules') return null
  const db = env.COMMUNITY_DB
  if (!row.perms.has('modules.view') && !row.perms.has('modules.edit')) return send({ error: 'You need the modules.view permission.' }, 403)
  if (!parts[4]) {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const stored = await db.prepare('SELECT data, updated_at FROM pd_modules WHERE server_id = ?').bind(row.id).first()
    if (!stored) return send({ snapshot: null })
    let snapshot = null
    try { snapshot = JSON.parse(stored.data) } catch { /* ignore a corrupt row */ }
    return send({ snapshot, updatedAt: stored.updated_at, canEdit: row.perms.has('modules.edit') })
  }
  if (parts[4] !== 'action' || request.method !== 'POST') return send({ error: 'Not found' }, 404)
  if (!row.perms.has('modules.edit')) return send({ error: 'You need the modules.edit permission.' }, 403)
  const body = await readJson(request, 4000)
  if (body.error) return send({ error: body.error }, body.status)
  const command = parseModuleCommand(body.value)
  if (command.error) return send({ error: command.error }, 400)
  const recent = await db.prepare('SELECT COUNT(*) AS n FROM pd_commands WHERE server_id = ? AND actor_id = ? AND created_at > ?').bind(row.id, auth.user.id, Date.now() - 60000).first()
  if (recent.n >= 40) return send({ error: 'Too many changes. Wait a minute.' }, 429)
  const id = crypto.randomUUID()
  await db.prepare('INSERT INTO pd_commands(id, server_id, kind, payload, actor_id, actor_name, created_at) VALUES (?,?,?,?,?,?,?)')
    .bind(id, row.id, command.kind, JSON.stringify(command.payload), auth.user.id, str(auth.user.username || auth.user.name || auth.user.id, 40), Date.now()).run()
  return send({ id, queued: true }, 202)
}
