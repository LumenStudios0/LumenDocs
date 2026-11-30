import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { handlePluginDashboard, incidentFeatures } from '../worker/plugin-dashboard.js'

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
