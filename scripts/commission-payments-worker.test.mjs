import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { setCommissionPrice, createCommissionCheckout, handleStripeWebhook } from '../worker/commission-payments.js'

async function setup(t) {
  const sqlite = new DatabaseSync(':memory:')
  const directory = new URL('../worker/migrations/community/', import.meta.url)
  for (const file of (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort()) {
    sqlite.exec(await readFile(new URL(file, directory), 'utf8'))
  }
  t.after(() => sqlite.close())
  const state = Symbol('statement')
  const db = {
    prepare(sql) {
      let params = []
      const statement = {
        bind(...values) { params = values; return statement },
        async first() { return sqlite.prepare(sql).get(...params) || null },
        async all() { return { results: sqlite.prepare(sql).all(...params) } },
        async run() { return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } } },
        [state]: () => [sql, params],
      }
      return statement
    },
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((statement) => {
          const [sql, params] = statement[state]()
          return { meta: { changes: Number(sqlite.prepare(sql).run(...params).changes) } }
        })
        sqlite.exec('COMMIT')
        return results
      } catch (error) { sqlite.exec('ROLLBACK'); throw error }
    },
  }
  const env = { COMMUNITY_DB: db, STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const previousFetch = globalThis.fetch
  t.after(() => { globalThis.fetch = previousFetch })
  return { sqlite, env }
}

function insertCommissionTicket(sqlite, overrides = {}) {
  const row = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner_id: 'customer-1', owner_name: 'Alex',
    type: 'commission', title: 'Custom shop GUI', body: 'Please build...', status: 'open',
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...overrides,
  }
  sqlite.prepare(
    `INSERT INTO community_tickets (id, owner_id, owner_name, type, title, body, status, created_at, updated_at)
     VALUES (@id, @owner_id, @owner_name, @type, @title, @body, @status, @created_at, @updated_at)`,
  ).run(row)
  return row.id
}

test('setCommissionPrice rejects a non-commission ticket', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite, { type: 'bug' })
  const result = await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  assert.equal(result.status, 400)
})

test('setCommissionPrice rejects an out-of-range price and leaves the ticket untouched', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  const result = await setCommissionPrice(env, { ticketId: id, priceCents: 0, staffId: 'staff-1' })
  assert.equal(result.status, 400)
  const row = sqlite.prepare('SELECT commission_payment_status FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_payment_status, 'none')
})

test('setCommissionPrice prices the ticket and posts a reply the customer can see', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  const result = await setCommissionPrice(env, { ticketId: id, priceCents: 15000, staffId: 'staff-1' })
  assert.equal(result.status, 'awaiting_payment')
  const row = sqlite.prepare('SELECT * FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_price_cents, 15000)
  assert.equal(row.commission_payment_status, 'awaiting_payment')
  assert.equal(row.commission_priced_by, 'staff-1')
  const reply = sqlite.prepare('SELECT * FROM community_replies WHERE ticket_id = ?').get(id)
  assert.match(reply.body, /\$150\.00/)
  const audit = sqlite.prepare("SELECT * FROM website_access_audit WHERE action = 'staff.commission_priced'").get()
  assert.equal(audit.actor_id, 'staff-1')
})

test('createCommissionCheckout refuses to start payment before a price is set', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  const result = await createCommissionCheckout(env, { ticketId: id, ownerId: 'customer-1', origin: 'https://lumenstudio.fyi' })
  assert.equal(result.status, 409)
})

test('createCommissionCheckout refuses a customer who does not own the ticket', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  const result = await createCommissionCheckout(env, { ticketId: id, ownerId: 'someone-else', origin: 'https://lumenstudio.fyi' })
  assert.equal(result.status, 404)
})

test('createCommissionCheckout creates a Stripe Checkout Session and stores its id', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions')
    assert.equal(options.headers.Authorization, 'Bearer sk_test_123')
    const params = new URLSearchParams(options.body)
    assert.equal(params.get('metadata[ticketId]'), id)
    assert.equal(params.get('line_items[0][price_data][unit_amount]'), '5000')
    return new Response(JSON.stringify({ id: 'cs_test_1', url: 'https://checkout.stripe.com/pay/cs_test_1' }), { status: 200 })
  }
  const result = await createCommissionCheckout(env, { ticketId: id, ownerId: 'customer-1', origin: 'https://lumenstudio.fyi' })
  assert.equal(result.url, 'https://checkout.stripe.com/pay/cs_test_1')
  const row = sqlite.prepare('SELECT commission_stripe_session_id FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_stripe_session_id, 'cs_test_1')
})

test('createCommissionCheckout surfaces a friendly error when Stripe fails', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'card declined' } }), { status: 402 })
  const result = await createCommissionCheckout(env, { ticketId: id, ownerId: 'customer-1', origin: 'https://lumenstudio.fyi' })
  assert.equal(result.status, 502)
})

async function signedRequest(secret, body) {
  const timestamp = Math.floor(Date.now() / 1000)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`))
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return new Request('https://worker.example/stripe/webhook', {
    method: 'POST', body, headers: { 'Stripe-Signature': `t=${timestamp},v1=${hex}` },
  })
}

test('handleStripeWebhook rejects a request with a bad signature', async (t) => {
  const { env } = await setup(t)
  const request = new Request('https://worker.example/stripe/webhook', {
    method: 'POST', body: '{"id":"evt_1","type":"checkout.session.completed"}', headers: { 'Stripe-Signature': 't=1,v1=bad' },
  })
  const response = await handleStripeWebhook(request, env)
  assert.equal(response.status, 400)
})

test('handleStripeWebhook marks a priced ticket paid on checkout.session.completed', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  const event = JSON.stringify({
    id: 'evt_1', type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', metadata: { ticketId: id }, client_reference_id: id } },
  })
  const response = await handleStripeWebhook(await signedRequest('whsec_test', event), env)
  assert.equal(response.status, 200)
  const row = sqlite.prepare('SELECT commission_payment_status, commission_paid_at FROM community_tickets WHERE id = ?').get(id)
  assert.equal(row.commission_payment_status, 'paid')
  assert.ok(row.commission_paid_at)
})

test('handleStripeWebhook is idempotent against a redelivered event', async (t) => {
  const { sqlite, env } = await setup(t)
  const id = insertCommissionTicket(sqlite)
  await setCommissionPrice(env, { ticketId: id, priceCents: 5000, staffId: 'staff-1' })
  const event = JSON.stringify({
    id: 'evt_dup', type: 'checkout.session.completed',
    data: { object: { payment_status: 'paid', metadata: { ticketId: id } } },
  })
  await handleStripeWebhook(await signedRequest('whsec_test', event), env)
  await handleStripeWebhook(await signedRequest('whsec_test', event), env)
  const replies = sqlite.prepare("SELECT COUNT(*) AS total FROM community_replies WHERE ticket_id = ? AND author_id = 'stripe'").get(id)
  assert.equal(replies.total, 1)
})

test('handleStripeWebhook ignores events for other types without erroring', async (t) => {
  const { env } = await setup(t)
  const event = JSON.stringify({ id: 'evt_other', type: 'payment_intent.created', data: { object: {} } })
  const response = await handleStripeWebhook(await signedRequest('whsec_test', event), env)
  assert.equal(response.status, 200)
})
