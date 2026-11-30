import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { syncRoleLicenses, mapRolesToProducts } from '../worker/role-licenses.js'

const A = '1000000000000000001' // connected, has the role
const B = '1000000000000000002' // not connected to the website
const C = '1000000000000000003' // connected, already owns it

async function fixture(t, { licenses = {}, failGrant = false, roles, members } = {}) {
  const sqlite = new DatabaseSync(':memory:')
  const directory = new URL('../worker/migrations/community/', import.meta.url)
  for (const name of (await readdir(directory)).filter(name => name.endsWith('.sql')).sort()) sqlite.exec(await readFile(new URL(name, directory), 'utf8'))
  sqlite.exec(`INSERT INTO website_members(discord_id, username) VALUES ('${A}','a'),('${C}','c')`)
  t.after(() => sqlite.close())
  const prepare = sql => {
    let params = []
    const statement = {
      bind(...values) { params = values; return statement },
      async first() { return sqlite.prepare(sql).get(...params) || null },
      async all() { return { results: sqlite.prepare(sql).all(...params) } },
      async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
    }
    return statement
  }
  const grants = []
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    if (url.includes('/guilds/G1/roles')) return json(roles || [
      { id: 'r1', name: 'gladiator' }, { id: 'r2', name: 'Duels Setup' }, { id: 'r3', name: 'LumenDuels' }, { id: 'r4', name: 'Developer' }, { id: 'r0', name: '@everyone' },
    ])
    if (url.includes('/guilds/G1/members')) return json(members || [
      { user: { id: A }, roles: ['r1', 'r2', 'r4'] }, { user: { id: B }, roles: ['r1'] }, { user: { id: C }, roles: ['r1'] },
    ])
    if (url.includes('/v1/admin/products')) return json({ items: [
      { productId: 'gladiator', name: 'Gladiator', active: true }, { productId: 'lumenduels', name: 'LumenDuels', active: true },
    ], total: 2, page: 1, pageSize: 100 })
    if (url.includes('/v1/admin/users/')) {
      const id = decodeURIComponent(url.split('/').pop())
      return licenses[id] ? json({ discordId: id, licenses: licenses[id] }) : json({ detail: 'not found' }, 404)
    }
    if (url.endsWith('/v1/admin/licenses') && init.method === 'POST') {
      const body = JSON.parse(init.body)
      grants.push(body)
      if (failGrant) return json({ detail: 'nope' }, 500)
      return json({ licenseId: `lic-${grants.length}`, customerDiscordId: body.customerDiscordId, productId: body.productId })
    }
    throw new Error(`Unexpected request ${url}`)
  }
  const env = { COMMUNITY_DB: { prepare }, DISCORD_BOT_TOKEN: 'x', DISCORD_GUILD_ID: 'G1', LICENSE_API_URL: 'https://lic.example.com', LICENSE_ADMIN_API_TOKEN: 't' }
  return { env, sqlite, grants }
}

test('grants once, notifies, and ignores unconnected members and roles without a product', async t => {
  const { env, sqlite, grants } = await fixture(t, { licenses: { [C]: [{ licenseId: 'old', productId: 'gladiator', status: 'active' }] } })
  const first = await syncRoleLicenses(env)
  assert.deepEqual(grants, [{ customerDiscordId: A, productId: 'gladiator' }])
  assert.equal(first.granted, 1)
  assert.equal(first.existing, 1)
  assert.equal(first.skipped, 1)
  const notes = sqlite.prepare("SELECT recipient_id, kind, link FROM community_notifications WHERE kind='license'").all()
  assert.deepEqual(notes.map(note => note.recipient_id), [A])
  assert.equal(notes[0].link, '/account/licenses')
  await syncRoleLicenses(env)
  await syncRoleLicenses(env)
  assert.equal(grants.length, 1, 'repeat runs never grant again')
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM community_notifications WHERE kind='license'").get().n, 1)
  assert.equal(sqlite.prepare("SELECT give_points FROM lumen_points_license_choices WHERE user_id=?").get(A).give_points, 0)
})

test('a license staff later revoked or deleted is not granted again while the role stays', async t => {
  const licenses = {}
  const { env, grants } = await fixture(t, { licenses })
  await syncRoleLicenses(env)
  assert.equal(grants.length, 2, 'both connected members get it once')
  licenses[A] = [{ licenseId: 'lic-1', productId: 'gladiator', status: 'revoked' }]
  await syncRoleLicenses(env)
  delete licenses[A]
  await syncRoleLicenses(env)
  assert.equal(grants.length, 2)
})

test('a failed grant is retried on the next run without leaving a stuck claim', async t => {
  const { env, sqlite, grants } = await fixture(t, { failGrant: true })
  const result = await syncRoleLicenses(env)
  assert.ok(result.errors >= 1)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM role_license_grants').get().n, 0)
  await syncRoleLicenses(env)
  assert.equal(grants.length, 4, 'two eligible members tried on each of two runs')
})

test('does nothing until Discord and licensing are configured', async t => {
  const { env, grants } = await fixture(t)
  const result = await syncRoleLicenses({ ...env, DISCORD_BOT_TOKEN: '' })
  assert.equal(result.configured, false)
  assert.equal(grants.length, 0)
})

test('maps roles by normalised name and honours explicit overrides', () => {
  const products = [{ productId: 'lumenduels', name: 'LumenDuels' }, { productId: 'gladiator', name: 'Gladiator' }]
  const roles = [{ id: '1', name: 'Lumen Duels' }, { id: '2', name: 'Duels Setup' }, { id: '3', name: 'VIP' }, { id: '4', name: 'gladiator', managed: true }]
  assert.deepEqual([...mapRolesToProducts(roles, products)], [['1', 'lumenduels']])
  assert.deepEqual([...mapRolesToProducts(roles, products, { VIP: 'gladiator' })].sort(), [['1', 'lumenduels'], ['3', 'gladiator']])
})

test('claim button checks one member, grants once and rate limits repeat clicks', async t => {
  const { env, grants } = await fixture(t, { members: [] })
  const original = globalThis.fetch
  globalThis.fetch = async (input, init) => {
    const url = String(input)
    if (url.includes('/guilds/G1/members/')) return new Response(JSON.stringify({ user: { id: A }, roles: ['r1', 'r2'] }), { status: 200 })
    return original(input, init)
  }
  const { claimRoleLicensesForMember } = await import('../worker/role-licenses.js')
  const first = await claimRoleLicensesForMember(env, A)
  assert.equal(first.status, 'granted')
  assert.deepEqual(first.granted, ['Gladiator'])
  const second = await claimRoleLicensesForMember(env, A)
  assert.equal(second.status, 'cooldown')
  assert.equal(grants.length, 1)
  assert.equal((await claimRoleLicensesForMember(env, 'abc')).status, 'unavailable')
})
