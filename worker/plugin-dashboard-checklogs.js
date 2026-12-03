// Anonymized, aggregate check-trigger counts synced from a plugin, and the staff-only "Plugin Logs"
// reads over them. A row here is ALWAYS of the shape (plugin, server, check, count, period) - there
// is no column, and never will be, for a player name, player UUID or IP address. This is distinct
// from pd_alerts/pd_incidents (which do carry a player per detection, for that server's own owner
// and trusted staff to review); this table exists specifically so Lumen Studios staff can see
// cross-installation patterns without seeing who was flagged anywhere.
const CHECK_NAME = /^[a-z0-9_-]{1,64}$/
const MAX_CHECKS_PER_SYNC = 64
const num = (value, min, max, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}

/** Builds the D1 insert statements for one sync's worth of check-log counts. `logs` is expected as
 *  { pluginVersion, mcVersion, periodStart, periodEnd, checks: { antifly: 12, antispeed: 3, ... } }. */
export function checkLogStatements(env, server, now, logs) {
  if (!logs || typeof logs !== 'object' || !logs.checks || typeof logs.checks !== 'object') return []
  const periodStart = num(logs.periodStart, 0, now, now - 3600000)
  const periodEnd = num(logs.periodEnd, periodStart, now, now)
  const entries = Object.entries(logs.checks).filter(
    ([name, count]) => CHECK_NAME.test(name) && Number.isFinite(Number(count)) && Number(count) > 0,
  ).slice(0, MAX_CHECKS_PER_SYNC)
  return entries.map(([name, count]) => env.COMMUNITY_DB.prepare(
    `INSERT INTO pd_check_logs(id, plugin_id, server_id, check_name, count, period_start, period_end, created_at)
     VALUES (?,?,?,?,?,?,?,?)`,
  ).bind(crypto.randomUUID(), server.plugin_id, server.id, name, Math.round(num(count, 0, 1000000, 0)), periodStart, periodEnd, now))
}

/** GET /plugin-dashboard/staff/plugin-logs/:category[/summary] - Lumen Studios staff only
 *  (auth.staff, the same global "dashboard.view" permission every other staff-only dashboard read
 *  already uses), never gated by owning a license, since this is cross-customer by design.
 *  `parts` is the path after ".../plugin-logs/", so parts[0] is the category and parts[1], if
 *  present, is "summary". */
export async function pluginLogsRoute(request, env, auth, parts, send, knownCategories) {
  if (!auth.staff) return send({ error: 'Staff access is required.' }, 403)
  const category = parts[0]
  if (!category || !CHECK_NAME.test(category) || !knownCategories.has(category)) {
    return send({ error: 'Unknown category.' }, 404)
  }
  const db = env.COMMUNITY_DB
  const url = new URL(request.url)
  const sinceDays = Math.trunc(num(url.searchParams.get('days'), 1, 90, 30))
  const since = Date.now() - sinceDays * 86400000

  if (parts[1] === 'summary') {
    const rows = (await db.prepare(
      `SELECT check_name, SUM(count) AS total, COUNT(DISTINCT server_id) AS servers
       FROM pd_check_logs WHERE plugin_id = ? AND period_start >= ? GROUP BY check_name ORDER BY total DESC`,
    ).bind(category, since).all()).results || []
    return send({ category, days: sinceDays, checks: rows.map(row => ({ check: row.check_name, total: row.total, servers: row.servers })) })
  }
  if (parts[1]) return send({ error: 'Not found' }, 404)

  const page = Math.trunc(num(url.searchParams.get('page'), 1, 100000, 1))
  const pageSize = Math.trunc(num(url.searchParams.get('pageSize'), 1, 200, 50))
  const checkName = url.searchParams.get('checkName')
  const predicates = ['plugin_id = ?', 'period_start >= ?']
  const args = [category, since]
  if (checkName && CHECK_NAME.test(checkName)) { predicates.push('check_name = ?'); args.push(checkName) }
  const where = predicates.join(' AND ')
  const total = (await db.prepare(`SELECT COUNT(*) AS n FROM pd_check_logs WHERE ${where}`).bind(...args).first()).n
  const rows = (await db.prepare(
    `SELECT id, server_id, check_name, count, period_start, period_end FROM pd_check_logs
     WHERE ${where} ORDER BY period_start DESC LIMIT ? OFFSET ?`,
  ).bind(...args, pageSize, (page - 1) * pageSize).all()).results || []
  return send({
    items: rows.map(row => ({
      id: row.id, serverId: row.server_id, checkName: row.check_name, count: row.count,
      periodStart: row.period_start, periodEnd: row.period_end,
    })),
    page, pageSize, total,
  })
}
