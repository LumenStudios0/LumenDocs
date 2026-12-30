import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { handleStorePurchaseWebhookEvent, retryStoreLicenses } from '../worker/store.js'

const store = readFileSync(new URL('../worker/store.js', import.meta.url), 'utf8')
const ids = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8').match(/^STORE_LICENSE_PRODUCT_IDS = '(.*)'$/m)[1]
const products = [...store.matchAll(/slug: '([^']+)', name: '[^']+', priceId: '([^']+)'/g)].map(([, slug, priceId]) => ({ slug, priceId }))
const env = db => ({ STRIPE_SECRET_KEY: 'x', LICENSE_API_URL: 'https://licenses.example', LICENSE_ADMIN_API_TOKEN: 't', STORE_LICENSE_PRODUCT_IDS: ids, COMMUNITY_DB: db })

test('every plugin in the store gives its license, also when bought by itself', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  assert.equal(products.length, 9)
  for (const { slug, priceId } of products) {
    const granted = [], rows = []
    globalThis.fetch = async (url, init) => {
      if (String(url).startsWith('https://api.stripe.com')) return Response.json({ line_items: { data: [{ price: { id: priceId } }] } })
      granted.push(JSON.parse(init.body))
      return Response.json({ licenseId: 'l1' }, { status: 201 })
    }
    const db = { prepare: () => ({ bind: (...values) => ({ run: async () => rows.push(values) }) }) }
    await handleStorePurchaseWebhookEvent(env(db), { type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'payment', custom_fields: [{ key: 'discord_id', text: { value: '123456789' } }] } } })
    assert.deepEqual(granted, [{ productId: slug === 'lumen-orders' ? 'lumen-order' : slug, customerDiscordId: '123456789' }], slug)
    assert.equal(rows[0][6], 'granted', slug)
  }
})

test('a failed grant is tried again, but never given twice', async t => {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const priceId = products.find(product => product.slug === 'gladiator').priceId
  for (const [owned, down, grants, updates] of [[[], false, 1, 1], [['gladiator'], false, 0, 1], [[], true, 1, 0]]) {
    let granted = 0, updated = 0
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST') { granted++; return down ? Response.json({ error: 'down' }, { status: 503 }) : Response.json({ licenseId: 'l1' }, { status: 201 }) }
      return Response.json({ customerDiscordId: '123456789', status: 'active', verificationRequired: false, products: owned.map(productId => ({ productId, productActive: true, status: 'active', expiresAt: null })) })
    }
    const db = { prepare: sql => ({ bind: () => ({ all: async () => ({ results: [{ id: 'cs_1', price_id: priceId, discord_id: '123456789' }] }), run: async () => { assert.match(sql, /^UPDATE/); updated++ } }) }) }
    await retryStoreLicenses(env(db))
    assert.deepEqual([granted, updated], [grants, updates])
  }
})
