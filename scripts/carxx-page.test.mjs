import test from 'node:test'
import assert from 'node:assert/strict'
import worker from '../worker/chat.js'

function env() {
  return {
    ALLOWED_ORIGIN: 'https://lumenstudio.fyi',
    ASSISTANT_LIMITER: { limit: async () => ({ success: true }) },
    ADMIN_READ_LIMITER: { limit: async () => ({ success: true }) },
    ADMIN_WRITE_LIMITER: { limit: async () => ({ success: true }) },
  }
}

test('the carxx subdomain serves the bio page for any path, with no CORS/origin check', async () => {
  const response = await worker.fetch(new Request('https://carxx.lumenstudio.fyi/anything'), env())
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Content-Type'), 'text/html; charset=utf-8')
  const body = await response.text()
  assert.match(body, /\.carxxx/)
  assert.match(body, /discord\.gg\/axorastudios/)
  assert.match(body, /discord\.gg\/lumenstudios/)
  assert.match(body, /Manager @ Axora Studios/)
  assert.match(body, /Owner @ Lumen Studios/)
  assert.match(body, /Owner @ LumenBuild/)
})

test('the carxx subdomain rejects non-GET/HEAD methods', async () => {
  const response = await worker.fetch(new Request('https://carxx.lumenstudio.fyi/', { method: 'POST' }), env())
  assert.equal(response.status, 405)
})

test('other hosts are unaffected by the carxx routing', async () => {
  const response = await worker.fetch(new Request('https://worker.example/auth/login'), env())
  assert.notEqual(response.status, 200)
  const body = await response.text()
  assert.doesNotMatch(body, /\.carxxx/)
})
