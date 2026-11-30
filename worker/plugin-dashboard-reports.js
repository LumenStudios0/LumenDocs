// Player reports (/report in game) for the Gladiator dashboard.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ID = /^[A-Za-z0-9_-]{8,64}$/
export const REPORT_STATUSES = ['open', 'investigating', 'resolved', 'dismissed']
export const REPORT_CATEGORIES = ['cheating', 'abuse', 'griefing', 'spam', 'exploit', 'other']
const MAX_REPORTS_PER_SERVER = 1500
const num = (value, min, max, fallback = 0) => { const n = Number(value); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback }
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')

/** Statements that store reports sent by the plugin (deduplicated by the plugin-generated id). */
export function reportStatements(env, server, now, raw, rawUpdates) {
  const statements = []
  for (const update of (Array.isArray(rawUpdates) ? rawUpdates : []).slice(0, 20)) {
    if (!update || typeof update.id !== 'string' || !ID.test(update.id) || !REPORT_STATUSES.includes(update.status)) continue
    statements.push(env.COMMUNITY_DB.prepare('UPDATE pd_reports SET status = ?, handler_name = ?, updated_at = ? WHERE id = ? AND server_id = ?')
      .bind(update.status, str(update.by, 40), now, update.id, server.id))
  }
  for (const report of (Array.isArray(raw) ? raw : []).slice(0, 20)) {
    if (!report || typeof report.id !== 'string' || !ID.test(report.id)) continue
    if (typeof report.ru !== 'string' || !UUID.test(report.ru) || typeof report.tu !== 'string' || !UUID.test(report.tu)) continue
    const reason = str(report.reason, 240).trim()
    if (!reason) continue
    const category = REPORT_CATEGORIES.includes(report.cat) ? report.cat : 'other'
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT OR IGNORE INTO pd_reports(id, server_id, reporter_uuid, reporter_name, target_uuid, target_name, reason, category, world, x, y, z, risk, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).bind(report.id, server.id, report.ru.toLowerCase(), str(report.rn, 16), report.tu.toLowerCase(), str(report.tn, 16), reason, category, str(report.w, 40),
      report.x == null ? null : num(report.x, -3e7, 3e7), report.y == null ? null : num(report.y, -2048, 4096), report.z == null ? null : num(report.z, -3e7, 3e7),
      num(report.risk, 0, 1000), Math.min(now, num(report.at, 0, now, now)), now))
  }
  if (statements.length) {
    statements.push(env.COMMUNITY_DB.prepare(
      `DELETE FROM pd_reports WHERE server_id = ? AND id IN (SELECT id FROM pd_reports WHERE server_id = ? AND status IN ('resolved','dismissed') ORDER BY created_at DESC LIMIT -1 OFFSET ?)`,
    ).bind(server.id, server.id, MAX_REPORTS_PER_SERVER))
  }
  return statements
}

/** Statuses the plugin mirrors so the in-game list matches the website. */
export async function reportStatusFeed(env, serverId) {
  const rows = (await env.COMMUNITY_DB.prepare(
    'SELECT id, status, handler_name FROM pd_reports WHERE server_id = ? ORDER BY updated_at DESC LIMIT 40',
  ).bind(serverId).all()).results || []
  return rows.map(row => ({ id: row.id, status: row.status, by: row.handler_name }))
}

export async function reportRoutes({ request, env, auth, row, parts, send }) {
  if (parts[3] !== 'reports') return null
  const db = env.COMMUNITY_DB
  if (!row.perms.has('reports.view')) return send({ error: 'You need the reports.view permission.' }, 403)
  const id = parts[4]
  if (!id) {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const url = new URL(request.url)
    const status = url.searchParams.get('status')
    const filter = REPORT_STATUSES.includes(status) ? status : ''
    const since = Date.now() - 86400000
    const rows = (await db.prepare(
      `SELECT r.*,
         (SELECT COUNT(*) FROM pd_reports o WHERE o.server_id = r.server_id AND o.target_uuid = r.target_uuid) AS total_reports,
         (SELECT COUNT(*) FROM pd_alerts a WHERE a.server_id = r.server_id AND a.player_uuid = r.target_uuid AND a.created_at > ?) AS alerts24h,
         EXISTS(SELECT 1 FROM pd_watchlist w WHERE w.server_id = r.server_id AND w.player_uuid = r.target_uuid) AS watched
       FROM pd_reports r WHERE r.server_id = ? ${filter ? 'AND r.status = ?' : ''} ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'investigating' THEN 1 ELSE 2 END, r.created_at DESC LIMIT 100`,
    ).bind(...[since, row.id, ...(filter ? [filter] : [])]).all()).results || []
    const counts = Object.fromEntries(((await db.prepare('SELECT status, COUNT(*) AS n FROM pd_reports WHERE server_id = ? GROUP BY status').bind(row.id).all()).results || []).map(item => [item.status, item.n]))
    return send({
      counts,
      reports: rows.map(r => ({
        id: r.id, reporter: { uuid: r.reporter_uuid, name: r.reporter_name }, target: { uuid: r.target_uuid, name: r.target_name },
        reason: r.reason, category: r.category, world: r.world, x: r.x, y: r.y, z: r.z, risk: r.risk, status: r.status,
        handler: r.handler_name, note: r.note, at: r.created_at, updatedAt: r.updated_at, totalReports: r.total_reports, alerts24h: r.alerts24h, watched: Boolean(r.watched),
      })),
    })
  }
  if (!ID.test(id)) return send({ error: 'Not found' }, 404)
  if (request.method !== 'PATCH' && request.method !== 'PUT') return send({ error: 'Method not allowed' }, 405)
  if (!row.perms.has('reports.manage')) return send({ error: 'You need the reports.manage permission.' }, 403)
  let value
  try { value = JSON.parse(await request.text()) } catch { return send({ error: 'Request body must be JSON' }, 400) }
  const status = value?.status
  if (!REPORT_STATUSES.includes(status)) return send({ error: 'Unknown status.' }, 400)
  const note = str(value?.note, 300)
  const result = await db.prepare(
    `UPDATE pd_reports SET status = ?, handler_name = ?, note = CASE WHEN ? = '' THEN note ELSE ? END, updated_at = ? WHERE id = ? AND server_id = ?`,
  ).bind(status, str(auth.user.globalName || auth.user.username || auth.user.id, 40), note, note, Date.now(), id, row.id).run()
  if (!result.meta?.changes) return send({ error: 'Report not found.' }, 404)
  return send({ ok: true })
}
