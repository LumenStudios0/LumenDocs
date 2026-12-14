import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { verifyLumenHostToken } from '../worker/lumenhost-auth.js'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const env = { LUMENHOST_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') }
const path = '/plugin-dashboard/gladiator/servers'

const token = (changes = {}, body = '', key = privateKey) => {
  const claims = { sub: '123456789012345678', username: 'owner', method: 'POST', path, body: createHash('sha256').update(body).digest('hex'), exp: Math.floor(Date.now() / 1000) + 30, ...changes }
  const head = 'lh1.' + Buffer.from(JSON.stringify(claims)).toString('base64url')
  return head + '.' + sign(null, Buffer.from(head), key).toString('base64url')
}
const check = (value, { body = '', at = path, method = 'POST', settings = env } = {}) =>
  verifyLumenHostToken(value, new Request('https://lumenstudio.fyi/api' + at, { method, body }), at, settings)

test('accepts a request LumenHost signed', async () => {
  assert.equal((await check(token({}, '{"a":1}'), { body: '{"a":1}' })).id, '123456789012345678')
})

test('refuses anything that does not match what was signed', async () => {
  assert.equal(await check(token({}, '{"a":1}'), { body: '{"a":2}' }), null)
  assert.equal(await check(token(), { method: 'DELETE' }), null)
  assert.equal(await check(token(), { at: '/plugin-dashboard/gladiator/trusted' }), null)
  assert.equal(await check(token({ exp: Math.floor(Date.now() / 1000) - 1 })), null)
  assert.equal(await check(token({ exp: Math.floor(Date.now() / 1000) + 3600 })), null)
  assert.equal(await check(token({}, '', generateKeyPairSync('ed25519').privateKey)), null)
  assert.equal(await check(token(), { settings: {} }), null)
})

test('is never accepted outside the dashboard or on staff routes', async () => {
  for (const at of ['/admin/users', '/plugin-dashboard/staff/plugin-logs/x']) assert.equal(await check(token({ path: at }), { at }), null)
})
