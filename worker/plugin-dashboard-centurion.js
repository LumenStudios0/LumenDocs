// Centurion dashboard extras: the Performance tab (live CenturionCore snapshot, 7 days of per-minute
// history) and performance actions. Everything else (map, alerts, reports, modules...) is shared with Gladiator.
const SAMPLE_MS = 60000
const PERF_RETENTION_MS = 7 * 24 * 3600000
const ACTIONS = new Set(['pregen_start', 'pregen_stop', 'gc_hint', 'clear_projectiles', 'clear_items'])
const WORLD = /^[A-Za-z0-9_.\-]{1,40}$/

const num = (value, min, max, fallback = 0) => {
  const n = Number(value)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback
}
const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : '')
const int = (value, min, max) => Math.trunc(num(value, min, max))
const bool = value => value === true

export function cleanPerf(perf) {
  if (!perf || typeof perf !== 'object') return null
  const tps = Array.isArray(perf.tps) ? perf.tps.slice(0, 3).map(item => Math.round(num(item, 0, 40) * 100) / 100) : []
  const features = {}
  if (perf.features && typeof perf.features === 'object') {
    for (const [key, value] of Object.entries(perf.features).slice(0, 20)) if (/^[A-Za-z]{2,30}$/.test(key)) features[key] = bool(value)
  }
  const pregen = perf.pregen && typeof perf.pregen === 'object' ? {
    world: str(perf.pregen.world, 40), percent: int(perf.pregen.percent, 0, 100), done: int(perf.pregen.done, 0, 1e9),
    total: int(perf.pregen.total, 0, 1e9), generated: int(perf.pregen.generated, 0, 1e9), paused: bool(perf.pregen.paused),
    radius: int(perf.pregen.radius, 0, 1e6), finished: bool(perf.pregen.finished),
  } : null
  return {
    mspt: Math.round(num(perf.mspt, 0, 100000) * 100) / 100,
    tps,
    stage: int(perf.stage, 0, 3),
    shield: str(perf.shield, 120),
    players: int(perf.players, 0, 100000), maxPlayers: int(perf.maxPlayers, 0, 100000),
    entities: int(perf.entities, 0, 10000000), chunks: int(perf.chunks, 0, 10000000),
    worlds: (Array.isArray(perf.worlds) ? perf.worlds.slice(0, 16) : []).flatMap(item => item && typeof item === 'object' ? [{
      n: str(item.n, 40), e: int(item.e, 0, 10000000), c: int(item.c, 0, 10000000), p: int(item.p, 0, 100000),
      vd: int(item.vd, 0, 64), sd: int(item.sd, 0, 64),
    }] : []),
    memUsedMb: int(perf.memUsedMb, 0, 1e7), memMaxMb: int(perf.memMaxMb, 0, 1e7), memAfterGc: int(perf.memAfterGc, -1, 100),
    cpus: int(perf.cpus, 0, 1024), uptimeS: int(perf.uptimeS, 0, 1e10),
    pregen,
    clocks: (Array.isArray(perf.clocks) ? perf.clocks.slice(0, 20) : []).map(item => str(item, 80)).filter(Boolean),
    villagersThrottled: int(perf.villagersThrottled, 0, 1e7), loweredView: int(perf.loweredView, 0, 100000),
    spikes: (Array.isArray(perf.spikes) ? perf.spikes.slice(0, 10) : []).flatMap(item => item && typeof item === 'object' ? [{
      at: int(item.at, 0, 1e14), peak: Math.round(num(item.peak, 0, 1e6) * 10) / 10, seconds: int(item.seconds, 0, 1e7),
    }] : []),
    features,
    licensed: bool(perf.licensed), license: str(perf.license, 80),
    core: str(perf.core, 24), engine: str(perf.engine, 120),
    performanceActions: perf.performanceActions !== false,
  }
}

export function perfStatements(env, server, now, rawPerf) {
  const perf = cleanPerf(rawPerf)
  if (!perf) return []
  const statements = [env.COMMUNITY_DB.prepare('UPDATE pd_servers SET perf_json = ?, perf_at = ? WHERE id = ?').bind(JSON.stringify(perf), now, server.id)]
  if (now - (server.perf_sample_at || 0) >= SAMPLE_MS) {
    statements.push(env.COMMUNITY_DB.prepare(
      'INSERT OR IGNORE INTO pd_perf(server_id, ts, mspt, tps, players, entities, chunks, mem_used, mem_max, stage) VALUES (?,?,?,?,?,?,?,?,?,?)',
    ).bind(server.id, now, perf.mspt, perf.tps[0] ?? null, perf.players, perf.entities, perf.chunks, perf.memUsedMb, perf.memMaxMb, perf.stage))
    statements.push(env.COMMUNITY_DB.prepare('UPDATE pd_servers SET perf_sample_at = ? WHERE id = ?').bind(now, server.id))
  }
  return statements
}

// Points for the charts: at most ~360 per range, bucket-averaged in SQL.
async function history(env, serverId, hours, now) {
  const since = now - hours * 3600000
  const bucket = Math.max(60000, Math.ceil((hours * 3600000) / 360 / 60000) * 60000)
  const rows = (await env.COMMUNITY_DB.prepare(
    `SELECT (ts / ?) * ? AS t, ROUND(AVG(mspt), 2) AS mspt, ROUND(MAX(mspt), 2) AS peak, ROUND(AVG(tps), 2) AS tps,
            MAX(players) AS players, ROUND(AVG(entities)) AS entities, ROUND(AVG(chunks)) AS chunks,
            ROUND(AVG(mem_used)) AS mem, MAX(mem_max) AS memMax, MAX(stage) AS stage
     FROM pd_perf WHERE server_id = ? AND ts > ? GROUP BY t ORDER BY t LIMIT 400`,
  ).bind(bucket, bucket, serverId, since).all()).results || []
  return rows
}

export async function centurionRoutes({ request, env, auth, row, parts, send, readJson }) {
  if (parts[3] !== 'perf') return null
  if (row.plugin_id !== 'centurion') return send({ error: 'Performance data is only available on Centurion servers.' }, 404)
  if (!row.perms.has('perf.view')) return send({ error: 'You do not have permission to view performance.' }, 403)
  const now = Date.now()
  if (!parts[4]) {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const params = new URL(request.url).searchParams
    const hours = [1, 6, 24, 72, 168].includes(Number(params.get('hours'))) ? Number(params.get('hours')) : 6
    const liveOnly = params.get('live') === '1'
    let live = null
    try { live = JSON.parse(row.perf_json || '{}') } catch { live = null }
    const fresh = row.perf_at && now - row.perf_at < 60000
    if (liveOnly) return send({ live: live && live.mspt !== undefined ? live : null, liveAt: row.perf_at || null, fresh: Boolean(fresh), canManage: row.perms.has('perf.manage') })
    const summary = await env.COMMUNITY_DB.prepare(
      `SELECT ROUND(AVG(mspt), 2) AS avgMspt, ROUND(MAX(mspt), 2) AS peakMspt, ROUND(MIN(tps), 2) AS minTps,
              MAX(players) AS peakPlayers, SUM(CASE WHEN stage > 0 THEN 1 ELSE 0 END) AS shieldMinutes, COUNT(*) AS minutes
       FROM pd_perf WHERE server_id = ? AND ts > ?`,
    ).bind(row.id, now - 24 * 3600000).first()
    return send({
      live: live && live.mspt !== undefined ? live : null, liveAt: row.perf_at || null, fresh: Boolean(fresh),
      history: await history(env, row.id, hours, now), hours, summary: summary || null,
      canManage: row.perms.has('perf.manage'),
    })
  }
  if (parts[4] === 'action') {
    if (request.method !== 'POST') return send({ error: 'Method not allowed' }, 405)
    if (!row.perms.has('perf.manage')) return send({ error: 'You need the perf.manage permission.' }, 403)
    const body = await readJson(request, 1000)
    if (body.error) return send({ error: body.error }, body.status)
    const action = body.value?.action
    if (!ACTIONS.has(action)) return send({ error: 'Unknown action.' }, 400)
    const args = {}
    if (action === 'pregen_start') {
      const world = str(body.value?.world, 40)
      const radius = Math.trunc(num(body.value?.radius, 0, 100000, 0))
      if (!WORLD.test(world)) return send({ error: 'Choose a world.' }, 400)
      if (radius < 16) return send({ error: 'Radius must be 16 to 100000 blocks.' }, 400)
      args.world = world
      args.radius = radius
    }
    const recent = await env.COMMUNITY_DB.prepare('SELECT COUNT(*) AS n FROM pd_commands WHERE server_id = ? AND actor_id = ? AND created_at > ?').bind(row.id, auth.user.id, now - 60000).first()
    if (recent.n >= 30) return send({ error: 'Too many actions. Wait a minute.' }, 429)
    const id = crypto.randomUUID()
    await env.COMMUNITY_DB.prepare(
      'INSERT INTO pd_commands(id, server_id, kind, payload, actor_id, actor_name, created_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(id, row.id, 'perf_action', JSON.stringify({ action, args }), auth.user.id, str(auth.user.username || auth.user.name || auth.user.id, 40), now).run()
    return send({ id, queued: true }, 202)
  }
  if (parts[4] === 'actions') {
    if (request.method !== 'GET') return send({ error: 'Method not allowed' }, 405)
    const rows = (await env.COMMUNITY_DB.prepare(
      "SELECT id, payload, status, result, actor_name, created_at FROM pd_commands WHERE server_id = ? AND kind = 'perf_action' ORDER BY created_at DESC LIMIT 15",
    ).bind(row.id).all()).results || []
    return send({ actions: rows.map(item => ({ id: item.id, ...JSON.parse(item.payload), status: item.status, result: item.result, actor: item.actor_name, at: item.created_at })) })
  }
  return send({ error: 'Not found' }, 404)
}

export async function cleanupCenturion(env) {
  await env.COMMUNITY_DB.prepare('DELETE FROM pd_perf WHERE ts < ?').bind(Date.now() - PERF_RETENTION_MS).run()
}
