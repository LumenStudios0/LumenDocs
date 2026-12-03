import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { handlePluginDashboard, incidentFeatures, cleanupPluginDashboard } from '../worker/plugin-dashboard.js'

const OWNER = '1111111111111111'
const STRANGER = '2222222222222222'
const FRIEND = '3333333333333333'

async function fixture(t) {
  const sqlite = new DatabaseSync(':memory:')
  const directory = new URL('../worker/migrations/community/', import.meta.url)
  for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) {
    sqlite.exec(await readFile(new URL(name, directory), 'utf8'))
  }
  t.after(() => sqlite.close())
  const prepare = sql => {
    let params = []
    const statement = {
      bind(...values) { params = values; return statement },
      async first() { return sqlite.prepare(sql).get(...params) || null },
      async all() { return { results: sqlite.prepare(sql).all(...params) } },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
      exec() { return sqlite.prepare(sql).run(...params) },
    }
    return statement
  }
  const db = { prepare, async batch(statements) { for (const statement of statements) statement.exec() } }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (url.includes('/v1/admin/customers/')) {
      const id = decodeURIComponent(url.split('/').pop())
      if (id === OWNER) return json({ customerDiscordId: id, status: 'active', verificationRequired: false, products: [{ productId: 'glad-pro', status: 'active', productActive: true, expiresAt: null }] })
      return new Response(JSON.stringify({ detail: 'Customer account not found' }), { status: 404 })
    }
    if (url.includes('/license-key')) return json({ licenseKey: 'LIC-ABCDEFGHIJKLMNOP-1234' })
    if (url.includes('/v1/admin/products')) {
      return json({ total: 1, items: [{ productId: 'glad-pro', name: 'Gladiator', active: true, plugins: ['gladiator'] }] })
    }
    if (url.startsWith('https://api.deepseek.com')) {
      fetch.calls = (fetch.calls || 0) + 1
      return json({ choices: [{ message: { content: 'Likely cheating. Speed 14 b/s. Kick and review.' } }] })
    }
    throw new Error('Unexpected fetch ' + url + (init?.method || ''))
  }
  t.after(() => { globalThis.fetch = originalFetch })
  const env = {
    COMMUNITY_DB: db, DEEPSEEK_API_KEY: 'test', LICENSE_API_URL: 'https://license.example.test', LICENSE_ADMIN_API_TOKEN: 'x',
    ADMIN_READ_LIMITER: { limit: async () => ({ success: true }) },
  }
  const deps = {
    respond: (data, status) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }),
    verifyLoginToken: async token => (token === 'owner' ? { id: OWNER } : token === 'stranger' ? { id: STRANGER } : token === 'friend' ? { id: FRIEND } : null),
  }
  const call = async (path, { method = 'GET', token = 'owner', body } = {}) => {
    const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api' + path, {
      method, headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    }), env, 'https://lumenstudio.fyi', path.split('?')[0], deps)
    return { status: response.status, data: await response.json() }
  }
  return { env, call, sqlite }
}

const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const frames = Array.from({ length: 40 }, (_, i) => [i * 250, i * 3.5, 64, 0, (i * 9) % 360, 0, 0])

test('menu lists Gladiator as owned and Sentinel as locked', async t => {
  const { call } = await fixture(t)
  const owner = await call('/plugin-dashboard/me')
  assert.equal(owner.status, 200)
  const byId = Object.fromEntries(owner.data.plugins.map(plugin => [plugin.id, plugin]))
  assert.equal(byId.gladiator.owned, true)
  assert.equal(byId.sentinel.owned, false)
  assert.equal(byId.sentinel.ready, false)
  const stranger = await call('/plugin-dashboard/me', { token: 'stranger' })
  assert.equal(stranger.data.plugins.find(plugin => plugin.id === 'gladiator').owned, false)
  assert.equal((await call('/plugin-dashboard/gladiator/servers', { token: 'stranger' })).status, 403)
  assert.equal((await call('/plugin-dashboard/me', { token: 'nobody' })).status, 401)
})

test('server token, sync, live view, alerts, incident replay and cached AI', async t => {
  const { env, call } = await fixture(t)
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Survival' } })
  assert.equal(created.status, 201)
  assert.match(created.data.token, /^gld_/)
  const serverId = created.data.server.id
  assert.equal((await env.COMMUNITY_DB.prepare('SELECT token_hash FROM pd_servers WHERE id = ?').bind(serverId).first()).token_hash.includes('gld_'), false)

  const sync = async (body, token = created.data.token) => {
    const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
    }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })
    return { status: response.status, data: await response.json() }
  }
  assert.equal((await sync({}, 'gld_' + 'a'.repeat(43))).status, 401)

  const alertId = crypto.randomUUID()
  const incidentId = crypto.randomUUID()
  const events = [[500, 'hit', 4.9, 'ZOMBIE'], [1500, 'hit', 3.1, 'ZOMBIE']]
  const first = await sync({
    server: { version: '1.2.0', mc: '1.21.8', tps: 19.9, players: 1 },
    players: [{ u: uuid(1), n: 'Steve', w: 'world', x: 10.123, y: 64, z: -3, yaw: 90, pitch: 5, hp: 20, item: 'DIAMOND_SWORD', ping: 40, gm: 'SURVIVAL', risk: 12, br: 'vanilla', fl: 1 }],
    alerts: [{ id: alertId, u: uuid(1), n: 'Steve', check: 'antireach', points: 4, detail: 'reach 4.9', at: Date.now() }],
    incidents: [{ id: incidentId, u: uuid(1), n: 'Steve', check: 'antireach', points: 4, detail: 'reach 4.9', world: 'world', at: Date.now(), frames, events }],
  })
  assert.equal(first.status, 200)
  assert.equal(first.data.intervalMs, 15000)

  const live = await call(`/plugin-dashboard/gladiator/servers/${serverId}/live?watch=${uuid(1)}`)
  assert.equal(live.data.players[0].n, 'Steve')
  assert.equal(live.data.server.online, true)
  assert.equal(live.data.server.tps, 19.9)
  const second = await sync({ players: [] })
  assert.equal(second.data.intervalMs, 1000, 'faster sync while someone is watching')
  assert.deepEqual(second.data.watch, [uuid(1)])

  const alerts = await call(`/plugin-dashboard/gladiator/servers/${serverId}/alerts`)
  assert.equal(alerts.data.alerts.length, 1)
  assert.equal(alerts.data.alerts[0].incidentId, incidentId)
  const detail = await call(`/plugin-dashboard/gladiator/servers/${serverId}/incidents/${incidentId}`)
  assert.equal(detail.data.incident.frames.length, 40)

  const a = await call(`/plugin-dashboard/gladiator/servers/${serverId}/incidents/${incidentId}/explain`, { method: 'POST' })
  const b = await call(`/plugin-dashboard/gladiator/servers/${serverId}/incidents/${incidentId}/explain`, { method: 'POST' })
  assert.match(a.data.text, /Likely cheating/)
  assert.equal(b.data.cached, true)
  assert.equal(fetch.calls, 1, 'second explain must come from the cache, not DeepSeek')

  assert.equal((await call(`/plugin-dashboard/gladiator/servers/${serverId}/live`, { token: 'stranger' })).status, 403)
  const rotated = await call(`/plugin-dashboard/gladiator/servers/${serverId}/rotate`, { method: 'POST' })
  assert.equal((await sync({ players: [] })).status, 401, 'old token stops working after rotation')
  assert.equal((await sync({ players: [] }, rotated.data.token)).status, 200)
  await call(`/plugin-dashboard/gladiator/servers/${serverId}`, { method: 'DELETE' })
  assert.equal((await sync({ players: [] }, rotated.data.token)).status, 401)
})

test('AI quota is enforced per member per day', async t => {
  const { env, call } = await fixture(t)
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Quota' } })
  const serverId = created.data.server.id
  for (let i = 0; i < 16; i++) {
    await env.COMMUNITY_DB.prepare(
      'INSERT INTO pd_incidents(id, server_id, player_uuid, player_name, check_id, frames_json, created_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(crypto.randomUUID(), serverId, uuid(2), 'Alex', 'antifly', JSON.stringify(frames), Date.now() + i).run()
  }
  const list = await call(`/plugin-dashboard/gladiator/servers/${serverId}/incidents`)
  const results = []
  for (const item of list.data.incidents) results.push((await call(`/plugin-dashboard/gladiator/servers/${serverId}/incidents/${item.id}/explain`, { method: 'POST' })).status)
  assert.equal(results.filter(status => status === 200).length, 15)
  assert.equal(results.filter(status => status === 429).length, 1)
})

test('incident features summarise speed, air time, turning and reach', () => {
  const features = incidentFeatures(frames, [[500, 'hit', 4.9], [900, 'hit', 3.2]])
  assert.ok(features.maxSpeed > 13 && features.maxSpeed < 15)
  assert.equal(features.maxReach, 4.9)
  assert.equal(features.hits, 2)
  assert.ok(features.airMs >= 9000)
  assert.equal(incidentFeatures([], []).maxSpeed, 0)
})

test('sync input is sanitised and bounded', async t => {
  const { env, call } = await fixture(t)
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Hostile' } })
  const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token },
    body: JSON.stringify({ players: [{ u: 'not-a-uuid', n: 'x' }, { u: uuid(3), n: 'A'.repeat(100) + '\n', x: 1e99, y: -1e99, hp: 'NaN' }] }),
  }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })
  assert.equal(response.status, 200)
  const live = await call(`/plugin-dashboard/gladiator/servers/${created.data.server.id}/live`)
  assert.equal(live.data.players.length, 1)
  assert.equal(live.data.players[0].n.length, 16)
  assert.equal(live.data.players[0].x, 3e7)
})

test('trusted users get only the permissions the owner grants; remote actions are queued, gated and audited', async t => {
  const { env, call, sqlite } = await fixture(t)
  sqlite.prepare("INSERT INTO website_members(discord_id, username, display_name, registered_at) VALUES (?,?,?,?)").run(FRIEND, 'friendly', 'Friendly', '2026-01-01')
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Main' } })
  const base = `/plugin-dashboard/gladiator/servers/${created.data.server.id}`

  assert.equal((await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: 'ghost' } })).status, 404)
  assert.equal((await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: '@Friendly' } })).status, 201)
  assert.equal((await call('/plugin-dashboard/gladiator/trusted', { token: 'friend' })).status, 403)

  // default permissions: map + alerts only
  assert.equal((await call('/plugin-dashboard/gladiator/servers', { token: 'friend' })).data.servers.length, 1)
  assert.equal((await call(`${base}/live`, { token: 'friend' })).status, 200)
  assert.equal((await call(`${base}/incidents`, { token: 'friend' })).status, 403)
  assert.equal((await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'console', command: 'say hi' } })).status, 403)
  assert.equal((await call(`${base}/rotate`, { method: 'POST', token: 'friend' })).status, 403)
  assert.equal((await call(`${base}`, { method: 'DELETE', token: 'friend' })).status, 403)

  assert.equal((await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { perms: ['map.view', 'players.kick', 'bogus'] } })).data.perms.length, 2)
  const kick = await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'kick', player: uuid(1), reason: 'afk' } })
  assert.equal(kick.status, 202)
  assert.equal((await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'inv_take', player: uuid(1), slot: 3 } })).status, 403)
  assert.equal((await call(`${base}/commands`, { method: 'POST', body: { kind: 'console', command: '/say hello' } })).status, 202)

  const sync = async body => {
    const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
      method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token }, body: JSON.stringify(body),
    }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })
    return response.json()
  }
  const delivered = await sync({
    players: [], chunks: [{ w: 'world', cx: 1, cz: -2, m: ['AIR', 'GRASS_BLOCK'], h: Array(64).fill(70), c: Array(64).fill(1) }],
    alerts: [{ id: crypto.randomUUID(), u: uuid(1), n: 'Steve', check: 'fly', points: 3, detail: 'x', at: Date.now(), w: 'world', x: 5.5, y: 70, z: 9 }],
  })
  assert.deepEqual(delivered.commands.map(item => item.kind).sort(), ['console', 'kick'])
  assert.equal(delivered.commands.find(item => item.kind === 'console').command, 'say hello')
  assert.equal((await sync({ players: [] })).commands.length, 0)
  await sync({ players: [], results: [{ id: delivered.commands[0].id, ok: true, msg: 'done' }] })
  const log = await call(`${base}/commands`)
  assert.equal(log.data.commands.length, 2)
  assert.ok(log.data.commands.some(item => item.status === 'done' && item.actor))

  const chunks = await call(`${base}/chunks?world=world&minx=0&maxx=3&minz=-3&maxz=0`, { token: 'friend' })
  assert.equal(chunks.data.chunks.length, 1)
  assert.equal(chunks.data.chunks[0].h[0], 70)
  const alerts = await call(`${base}/alerts`)
  assert.equal(alerts.data.alerts[0].x, 5.5)
  assert.equal((await call(`${base}/alerts`, { token: 'friend' })).status, 403)

  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'DELETE' })
  assert.equal((await call(`${base}/live`, { token: 'friend' })).status, 403)
})

test('profiles, notes, watchlist, roles, punishments, analytics, summaries, link-by-key and auto-revoke', async t => {
  const { env, call, sqlite } = await fixture(t)
  sqlite.prepare("INSERT INTO website_members(discord_id, username, display_name, registered_at) VALUES (?,?,?,?)").run(FRIEND, 'friendly', 'Friendly', '2026-01-01')
  // opening the dashboard registers the owner's license key hash
  assert.equal((await call('/plugin-dashboard/me')).status, 200)
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Main' } })
  const base = `/plugin-dashboard/gladiator/servers/${created.data.server.id}`
  const sync = async (body, token = created.data.token) => {
    const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
    }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })
    return response.json()
  }
  const alertAt = (x, z, check, points) => ({ id: crypto.randomUUID(), u: uuid(7), n: 'Alex', check, points, detail: 'd', at: Date.now(), w: 'world', x, y: 70, z })
  await sync({ server: { tps: 18.5, players: 1 }, players: [{ u: uuid(7), n: 'Alex', w: 'world', x: 1, y: 70, z: 1, yaw: 0, pitch: 0, hp: 20, item: 'AIR', ping: 1, gm: 'SURVIVAL', risk: 5, fl: 0 }],
    alerts: [alertAt(5, 5, 'fly', 4), alertAt(8, 9, 'fly', 6), alertAt(300, 300, 'speed', 2)] })

  // player directory + profile + notes + watchlist
  const list = await call(`${base}/players?q=ale`)
  assert.equal(list.data.players[0].name, 'Alex')
  assert.equal(list.data.players[0].risk7, 12)
  assert.equal((await call(`${base}/players/${uuid(7)}/notes`, { method: 'POST', body: { text: 'Seen flying near spawn' } })).status, 201)
  assert.equal((await call(`${base}/players/${uuid(7)}/watch`, { method: 'PUT', body: { reason: 'repeat flyer' } })).status, 200)
  const profile = await call(`${base}/players/${uuid(7)}`)
  assert.equal(profile.data.notes.length, 1)
  assert.equal(profile.data.watch.reason, 'repeat flyer')
  assert.equal(profile.data.checks[0].c, 'fly')
  assert.equal((await call(`${base}/live`)).data.watchlist[uuid(7)], 'repeat flyer')

  // roles and presets
  const roles = await call('/plugin-dashboard/gladiator/roles')
  assert.ok(roles.data.presets.some(role => role.id === 'preset:moderator'))
  const custom = await call('/plugin-dashboard/gladiator/roles', { method: 'POST', body: { name: 'Trial mod', perms: ['map.view', 'profiles.view', 'bogus'] } })
  assert.equal(custom.status, 201)
  await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: 'friendly' } })
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: custom.data.role.id } })
  assert.equal((await call(`${base}/players`, { token: 'friend' })).status, 200)
  assert.equal((await call(`${base}/players/${uuid(7)}/notes`, { method: 'POST', token: 'friend', body: { text: 'x' } })).status, 403)
  await call('/plugin-dashboard/gladiator/roles/' + custom.data.role.id.slice(7), { method: 'PUT', body: { perms: ['map.view'] } })
  assert.equal((await call(`${base}/players`, { token: 'friend' })).status, 403)
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:senior' } })

  // ban / mute / spectate
  assert.equal((await call(`${base}/commands`, { method: 'POST', body: { kind: 'ban', player: uuid(8), reason: 'x' } })).status, 400)
  const ban = await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'ban', player: uuid(7), reason: 'fly hacks', minutes: 1440 } })
  assert.equal(ban.status, 202)
  assert.equal((await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'spectate', player: uuid(7) } })).status, 400)
  assert.equal((await call('/plugin-dashboard/gladiator/mclink', { method: 'PUT', token: 'friend', body: { name: 'FriendMC' } })).data.name, 'FriendMC')
  assert.equal((await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'spectate', player: uuid(7) } })).status, 202)
  assert.equal((await call(`${base}/commands`, { method: 'POST', token: 'friend', body: { kind: 'console', command: 'say hi' } })).status, 403)
  const delivered = await sync({ players: [] })
  const spectate = delivered.commands.find(item => item.kind === 'spectate')
  assert.equal(spectate.staff, 'FriendMC')
  assert.equal(delivered.commands.find(item => item.kind === 'ban').name, 'Alex')
  const profile2 = await call(`${base}/players/${uuid(7)}`)
  assert.equal(profile2.data.punishments[0].kind, 'ban')

  // analytics
  const heat = await call(`${base}/heatmap?days=7`)
  assert.equal(heat.data.bins.length, 2)
  assert.equal(heat.data.bins[0].n, 2)
  const trends = await call(`${base}/trends?days=7`)
  assert.equal(trends.data.series.length, 7)
  assert.equal(trends.data.series.at(-1).alerts, 3)
  assert.equal(trends.data.checks[0].check, 'fly')
  const health = await call(`${base}/health?hours=24`)
  assert.equal(health.data.points.length, 1)
  assert.equal(health.data.summary.min, 18.5)

  // AI summaries: daily cached, click has a 1h cooldown, token-cheap
  const calls = () => fetch.calls || 0
  const before = calls()
  const daily = await call(`${base}/summary`, { method: 'POST', body: { kind: 'daily' } })
  assert.equal(daily.status, 200)
  assert.equal((await call(`${base}/summary`, { method: 'POST', body: { kind: 'daily' } })).data.cached, true)
  const click = await call(`${base}/summary`, { method: 'POST', body: { kind: 'click' } })
  assert.equal(click.status, 200)
  const again = await call(`${base}/summary`, { method: 'POST', body: { kind: 'click' } })
  assert.equal(again.status, 429)
  assert.ok(again.data.retryAt > Date.now() + 3000000)
  assert.equal(calls() - before, 2)
  assert.equal((await call(`${base}/summary`, { method: 'POST', token: 'stranger', body: { kind: 'click' } })).status, 403)

  // overview
  const overview = await call('/plugin-dashboard/gladiator/overview')
  assert.equal(overview.data.servers[0].alerts24h, 3)

  // link by license key adopts the unseen server, rotates the token and keeps the same server
  const link = async body => (await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/link', { method: 'POST', body: JSON.stringify(body) }),
    env, 'https://lumenstudio.fyi', '/plugin/gladiator/link', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })).json()
  const wrong = await link({ licenseKey: 'LIC-WRONGWRONGWRONGWRONG', serverId: 'a'.repeat(32) })
  assert.match(wrong.error, /not linked/)
  const linked = await link({ licenseKey: 'LIC-ABCDEFGHIJKLMNOP-1234', serverId: 'b'.repeat(32), name: 'Hub' })
  assert.match(linked.token, /^gld_/)
  assert.equal((await sync({ players: [] }, linked.token)).ok, true)
  assert.equal((await link({ licenseKey: 'LIC-ABCDEFGHIJKLMNOP-1234', serverId: 'b'.repeat(32) })).serverId, linked.serverId)

  // auto-revoke: expired and inactive grants are removed by the cron cleanup
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { expiresInDays: 1 } })
  assert.equal((await call(`${base}/live`, { token: 'friend' })).status, 200)
  sqlite.prepare('UPDATE pd_trusted SET expires_at = ?').run(Date.now() - 1000)
  assert.equal((await call(`${base}/live`, { token: 'friend' })).status, 403)
  await cleanupPluginDashboard(env)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM pd_trusted').get().n, 0)
})

test('player reports sync from the plugin, list on the web, update status and mirror back', async t => {
  const { env, call, sqlite } = await fixture(t)
  sqlite.prepare("INSERT INTO website_members(discord_id, username, display_name, registered_at) VALUES (?,?,?,?)").run(FRIEND, 'friendly', 'Friendly', '2026-01-01')
  await call('/plugin-dashboard/me')
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Main' } })
  const base = `/plugin-dashboard/gladiator/servers/${created.data.server.id}`
  const sync = async body => (await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token }, body: JSON.stringify(body),
  }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })).json()
  const report = { id: 'rep-00000001', ru: uuid(1), rn: 'Reporter', tu: uuid(7), tn: 'Alex', reason: 'flying over spawn', cat: 'cheating', w: 'world', x: 10, y: 80, z: 5, risk: 12, at: Date.now() }
  await sync({ players: [], reports: [report, report, { id: 'bad', ru: 'nope' }] })
  const list = await call(`${base}/reports`)
  assert.equal(list.data.reports.length, 1)
  assert.equal(list.data.reports[0].target.name, 'Alex')
  assert.equal(list.data.counts.open, 1)
  // friend without reports permissions is rejected; a moderator preset can view and manage
  await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: 'friendly' } })
  assert.equal((await call(`${base}/reports`, { token: 'friend' })).status, 403)
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:moderator' } })
  assert.equal((await call(`${base}/reports`, { token: 'friend' })).status, 200)
  assert.equal((await call(`${base}/reports/rep-00000001`, { method: 'PUT', token: 'friend', body: { status: 'bogus' } })).status, 400)
  assert.equal((await call(`${base}/reports/rep-00000001`, { method: 'PUT', token: 'friend', body: { status: 'resolved', note: 'confirmed fly' } })).status, 200)
  const after = await call(`${base}/reports?status=resolved`)
  assert.equal(after.data.reports[0].note, 'confirmed fly')
  assert.equal((await call(`${base}/reports`, { token: 'stranger' })).status, 403)
  const mirrored = await sync({ players: [] })
  assert.equal(mirrored.reportStatus[0].status, 'resolved')
  // status changed in game flows to the website
  await sync({ players: [], reportUpdates: [{ id: 'rep-00000001', status: 'dismissed', by: 'IngameMod' }] })
  const final = await call(`${base}/reports`)
  assert.equal(final.data.reports[0].status, 'dismissed')
  assert.equal(final.data.reports[0].handler, 'IngameMod')
})

test('module snapshots sync from the plugin and edits are validated, permissioned and queued', async t => {
  const { env, call, sqlite } = await fixture(t)
  sqlite.prepare("INSERT INTO website_members(discord_id, username, display_name, registered_at) VALUES (?,?,?,?)").run(FRIEND, 'friendly', 'Friendly', '2026-01-01')
  await call('/plugin-dashboard/me')
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Main' } })
  const base = `/plugin-dashboard/gladiator/servers/${created.data.server.id}`
  const sync = async body => (await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token }, body: JSON.stringify(body),
  }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })).json()
  assert.equal((await call(`${base}/modules`)).data.snapshot, null)
  await sync({ players: [], modules: { remoteEditing: true, modules: [{ id: 'antixray', enabled: true, settings: [] }], ores: { list: [], known: ['diamond_ore'] } } })
  const snap = await call(`${base}/modules`)
  assert.equal(snap.data.snapshot.modules[0].id, 'antixray')
  assert.equal(snap.data.canEdit, true)
  const act = body => call(`${base}/modules/action`, { method: 'POST', body })
  assert.equal((await act({ kind: 'module_set', module: 'antixray', enabled: false })).status, 202)
  assert.equal((await act({ kind: 'module_set', module: 'rm-rf', enabled: false })).status, 400)
  assert.equal((await act({ kind: 'module_set', module: 'antifly', punishment: 'explode' })).status, 400)
  assert.equal((await act({ kind: 'setting_set', module: 'antixray', key: '../etc', value: 1 })).status, 400)
  assert.equal((await act({ kind: 'setting_set', module: 'antireach', key: 'max-combat-reach', value: 'NaN' })).status, 400)
  assert.equal((await act({ kind: 'setting_set', module: 'antireach', key: 'max-combat-reach', value: 4.5 })).status, 202)
  assert.equal((await act({ kind: 'ore_set', name: 'diamond_ore', enabled: true, weight: 10 })).status, 202)
  assert.equal((await act({ kind: 'ore_set', name: 'stone', enabled: true, weight: 10 })).status, 400)
  assert.equal((await act({ kind: 'ore_set', name: 'diamond_ore', weight: 99999 })).status, 400)
  assert.equal((await act({ kind: 'decoy_ores', names: ['diamond_ore', 'ancient_debris'] })).status, 202)
  assert.equal((await act({ kind: 'decoy_ores', names: ['bedrock'] })).status, 400)
  assert.equal((await act({ kind: 'console', command: 'stop' })).status, 400)
  // a moderator cannot see modules; a senior moderator can view but not edit
  await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: 'friendly' } })
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:moderator' } })
  assert.equal((await call(`${base}/modules`, { token: 'friend' })).status, 403)
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:senior' } })
  const view = await call(`${base}/modules`, { token: 'friend' })
  assert.equal(view.status, 200)
  assert.equal(view.data.canEdit, false)
  assert.equal((await call(`${base}/modules/action`, { method: 'POST', token: 'friend', body: { kind: 'module_set', module: 'antixray', enabled: true } })).status, 403)
  // the plugin receives queued commands on its next sync
  const reply = await sync({ players: [] })
  assert.ok(reply.commands.some(command => command.kind === 'module_set'))
})

test('ban wave snapshots sync, commands are validated and permissioned', async t => {
  const { env, call, sqlite } = await fixture(t)
  sqlite.prepare("INSERT INTO website_members(discord_id, username, display_name, registered_at) VALUES (?,?,?,?)").run(FRIEND, 'friendly', 'Friendly', '2026-01-01')
  await call('/plugin-dashboard/me')
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Main' } })
  const base = `/plugin-dashboard/gladiator/servers/${created.data.server.id}`
  const sync = async body => (await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token }, body: JSON.stringify(body),
  }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })).json()
  assert.equal((await call(`${base}/banwave`)).data.snapshot, null)
  await sync({ players: [], banwave: { queue: [{ uuid: '11111111-1111-1111-1111-111111111111', name: 'Cheater', reason: 'xray', by: 'Gladiator', at: 1, source: 'auto' }], minQueue: 3, scheduleEnabled: false, intervalHours: 24, history: [] } })
  const snap = await call(`${base}/banwave`)
  assert.equal(snap.data.snapshot.queue[0].name, 'Cheater')
  assert.equal(snap.data.canManage, true)
  const act = body => call(`${base}/banwave/action`, { method: 'POST', body })
  const uuid = '22222222-2222-2222-2222-222222222222'
  assert.equal((await act({ kind: 'banwave_add', player: uuid, name: 'Sneaky', reason: 'killaura' })).status, 202)
  assert.equal((await act({ kind: 'banwave_add', player: 'nope', name: 'Sneaky' })).status, 400)
  assert.equal((await act({ kind: 'banwave_add', player: uuid, name: 'bad name!' })).status, 400)
  assert.equal((await act({ kind: 'banwave_remove', player: uuid })).status, 202)
  assert.equal((await act({ kind: 'banwave_run', delay: 30 })).status, 202)
  assert.equal((await act({ kind: 'banwave_run', delay: 99999 })).status, 400)
  assert.equal((await act({ kind: 'banwave_schedule', enabled: true, hours: 12 })).status, 202)
  assert.equal((await act({ kind: 'banwave_schedule', enabled: true, hours: 0 })).status, 400)
  assert.equal((await act({ kind: 'banwave_clear' })).status, 202)
  assert.equal((await act({ kind: 'console', command: 'stop' })).status, 400)
  // detectors can be toggled through the modules route
  assert.equal((await call(`${base}/modules/action`, { method: 'POST', body: { kind: 'detector_set', name: 'AimbotFitts', enabled: false } })).status, 202)
  assert.equal((await call(`${base}/modules/action`, { method: 'POST', body: { kind: 'detector_set', name: '../x', enabled: false } })).status, 400)
  // moderators cannot see it; senior moderators can view but not manage
  await call('/plugin-dashboard/gladiator/trusted', { method: 'POST', body: { username: 'friendly' } })
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:moderator' } })
  assert.equal((await call(`${base}/banwave`, { token: 'friend' })).status, 403)
  await call(`/plugin-dashboard/gladiator/trusted/${FRIEND}`, { method: 'PUT', body: { role: 'preset:senior' } })
  const view = await call(`${base}/banwave`, { token: 'friend' })
  assert.equal(view.status, 200)
  assert.equal(view.data.canManage, false)
  assert.equal((await call(`${base}/banwave/action`, { method: 'POST', token: 'friend', body: { kind: 'banwave_clear' } })).status, 403)
  const reply = await sync({ players: [] })
  const run = reply.commands.find(command => command.kind === 'banwave_run')
  assert.ok(run)
  assert.equal(run.delay, 30)
  assert.equal(typeof run.by, 'string')
})

test('check-log telemetry syncs with no player data and only staff can read the "Plugin Logs" category', async t => {
  const { env, call } = await fixture(t)
  const created = await call('/plugin-dashboard/gladiator/servers', { method: 'POST', body: { name: 'Survival' } })
  const serverId = created.data.server.id
  const sync = async body => {
    const response = await handlePluginDashboard(new Request('https://lumenstudio.fyi/api/plugin/gladiator/sync', {
      method: 'POST', headers: { Authorization: 'Bearer ' + created.data.token }, body: JSON.stringify(body),
    }), env, 'https://lumenstudio.fyi', '/plugin/gladiator/sync', { respond: (d, s) => new Response(JSON.stringify(d), { status: s }) })
    return { status: response.status, data: await response.json() }
  }

  const now = Date.now()
  const synced = await sync({
    players: [],
    checkLogs: {
      periodStart: now - 3600000, periodEnd: now,
      checks: { antifly: 12, antispeed: 3, '../bad name': 99, antiesp: -5 },
    },
  })
  assert.equal(synced.status, 200)
  const stored = (await env.COMMUNITY_DB.prepare('SELECT check_name, count FROM pd_check_logs WHERE server_id = ?').bind(serverId).all()).results
  assert.deepEqual(new Set(stored.map(row => row.check_name)), new Set(['antifly', 'antispeed']), 'an invalid name and a non-positive count are both dropped')
  assert.deepEqual(new Set(stored.map(row => row.count)), new Set([12, 3]))
  for (const row of stored) {
    assert.equal('player' in row, false)
    assert.equal('u' in row, false)
    assert.equal('ip' in row, false)
  }

  // Not staff: the license owner themselves cannot read the cross-customer staff view.
  const asOwner = await call('/plugin-dashboard/staff/plugin-logs/gladiator')
  assert.equal(asOwner.status, 403)

  env.ADMIN_DISCORD_IDS = OWNER
  const summary = await call('/plugin-dashboard/staff/plugin-logs/gladiator/summary')
  assert.equal(summary.status, 200)
  const byCheck = Object.fromEntries(summary.data.checks.map(row => [row.check, row.total]))
  assert.equal(byCheck.antifly, 12)
  assert.equal(byCheck.antispeed, 3)

  const page = await call('/plugin-dashboard/staff/plugin-logs/gladiator')
  assert.equal(page.status, 200)
  assert.equal(page.data.total, 2)
  assert.ok(page.data.items.every(item => !('serverOwner' in item) && !('playerName' in item)))

  assert.equal((await call('/plugin-dashboard/staff/plugin-logs/not-a-real-category')).status, 404)
})
