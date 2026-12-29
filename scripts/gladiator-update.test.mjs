import test from 'node:test'
import assert from 'node:assert/strict'
import { gladiatorServerRoute } from '../worker/plugin-dashboard-gladiator.js'

const sha = 'a'.repeat(64)
const deps = { respond: (payload, status = 200) => Response.json(payload, { status }) }
const stored = version => version && { id: 'd', version, sha256: 'b'.repeat(64), size: 3, chunk_count: 1 }
const env = version => ({
  LICENSE_API_URL: 'https://licensing.test', LICENSE_ADMIN_API_TOKEN: 'secret',
  COMMUNITY_DB: { prepare: sql => ({ first: async () => stored(version), bind: () => ({ first: async () => ({ data: btoa('old') }) }) }) },
})
const call = (rest, env, owned = ['gladiator'], v = '1.7.1') => gladiatorServerRoute(
  new Request(`https://x.test/api${rest}?v=${v}`), env, '', rest, deps, { id: 's', owner_id: 'o' }, async () => new Set(owned), null)

function hosted(t, version, fileStatus = 200) {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    seen.push([String(url), options.headers.Authorization])
    if (!version) return new Response('no', { status: 404 })
    if (String(url).endsWith('/file')) return new Response('new', { status: fileStatus })
    return Response.json({ version, size: 3, sha256: sha })
  })
  return seen
}

test('a newer build on the licensing server is offered and downloaded with the token', async t => {
  const seen = hosted(t, '2.0.0')
  assert.deepEqual(await (await call('/update', env('1.7.1'))).json(), { newer: true, version: '2.0.0', sha256: sha, size: 3 })
  assert.equal((await (await call('/update', env('1.7.1'), ['gladiator'], '2.0.0')).json()).newer, false)
  const file = await call('/update/download', env('1.7.1'))
  assert.equal(await file.text(), 'new')
  assert.equal(file.headers.get('X-Checksum-Sha256'), sha)
  assert.deepEqual(seen.at(-1), ['https://licensing.test/v1/admin/releases/gladiator/2.0.0/file', 'Bearer secret'])
})

test('without a stored upload the licensing server is enough', async t => {
  hosted(t, '2.0.0')
  assert.equal((await (await call('/update', env(null))).json()).version, '2.0.0')
})

test('an equal or newer upload on the site wins, and the site works without the licensing build', async t => {
  hosted(t, '2.0.0')
  assert.equal((await (await call('/update', env('2.0.1'))).json()).version, '2.0.1')
  assert.equal(await (await call('/update/download', env('2.0.0'))).text(), 'old')
  t.mock.restoreAll()
  hosted(t, null)
  assert.equal((await (await call('/update', env('1.7.1'))).json()).version, '1.7.1')
})

test('no licence, no build; a failing file gives a clear error', async t => {
  const seen = hosted(t, '2.0.0', 500)
  assert.equal((await call('/update/download', env('1.7.1'), [])).status, 403)
  assert.equal(seen.length, 0)
  assert.equal((await call('/update/download', env('1.7.1'))).status, 503)
})
