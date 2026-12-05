import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isValidCommissionPriceCents,
  buildCheckoutSessionParams,
  parseStripeSignatureHeader,
  verifyStripeWebhookSignature,
} from '../shared/commission-payments.mjs'

test('isValidCommissionPriceCents rejects out-of-range and non-integer values', () => {
  assert.equal(isValidCommissionPriceCents(5000), true)
  assert.equal(isValidCommissionPriceCents(99), false) // below $1
  assert.equal(isValidCommissionPriceCents(100_000_01), false) // above $100,000
  assert.equal(isValidCommissionPriceCents(50.5), false)
  assert.equal(isValidCommissionPriceCents(-100), false)
  assert.equal(isValidCommissionPriceCents('5000'), false)
})

test('buildCheckoutSessionParams produces the fields Stripe Checkout needs', () => {
  const params = buildCheckoutSessionParams({
    ticketId: 'abc-123',
    priceCents: 15000,
    currency: 'usd',
    productName: 'Commission: SkyBlock Islands Pro',
    successUrl: 'https://lumenstudio.fyi/account/tickets?ticket=abc-123&paid=1',
    cancelUrl: 'https://lumenstudio.fyi/account/tickets?ticket=abc-123',
  })
  assert.equal(params.get('mode'), 'payment')
  assert.equal(params.get('client_reference_id'), 'abc-123')
  assert.equal(params.get('metadata[ticketId]'), 'abc-123')
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '15000')
  assert.equal(params.get('line_items[0][price_data][currency]'), 'usd')
  assert.equal(params.get('line_items[0][price_data][product_data][name]'), 'Commission: SkyBlock Islands Pro')
})

test('buildCheckoutSessionParams rejects an invalid price before calling Stripe', () => {
  assert.throws(() => buildCheckoutSessionParams({
    ticketId: 'abc-123', priceCents: 0, successUrl: 'https://x', cancelUrl: 'https://x',
  }))
})

test('parseStripeSignatureHeader reads the timestamp and every v1 value', () => {
  const parsed = parseStripeSignatureHeader('t=1700000000,v1=deadbeef,v1=cafef00d')
  assert.deepEqual(parsed, { timestamp: 1700000000, signatures: ['deadbeef', 'cafef00d'] })
  assert.equal(parseStripeSignatureHeader('garbage'), null)
})

async function sign(secret, timestamp, body) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`))
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

test('verifyStripeWebhookSignature accepts a correctly signed payload', async () => {
  const secret = 'whsec_test'
  const body = '{"id":"evt_1","type":"checkout.session.completed"}'
  const timestamp = Math.floor(Date.now() / 1000)
  const header = `t=${timestamp},v1=${await sign(secret, timestamp, body)}`
  const result = await verifyStripeWebhookSignature(body, header, secret)
  assert.equal(result.valid, true)
})

test('verifyStripeWebhookSignature rejects a tampered body', async () => {
  const secret = 'whsec_test'
  const timestamp = Math.floor(Date.now() / 1000)
  const header = `t=${timestamp},v1=${await sign(secret, timestamp, 'original body')}`
  const result = await verifyStripeWebhookSignature('tampered body', header, secret)
  assert.equal(result.valid, false)
})

test('verifyStripeWebhookSignature rejects a signature signed with the wrong secret', async () => {
  const body = '{"id":"evt_1"}'
  const timestamp = Math.floor(Date.now() / 1000)
  const header = `t=${timestamp},v1=${await sign('whsec_wrong', timestamp, body)}`
  const result = await verifyStripeWebhookSignature(body, header, 'whsec_test')
  assert.equal(result.valid, false)
})

test('verifyStripeWebhookSignature rejects a replayed, old timestamp', async () => {
  const secret = 'whsec_test'
  const body = '{"id":"evt_1"}'
  const oldTimestamp = Math.floor(Date.now() / 1000) - 10_000
  const header = `t=${oldTimestamp},v1=${await sign(secret, oldTimestamp, body)}`
  const result = await verifyStripeWebhookSignature(body, header, secret)
  assert.equal(result.valid, false)
  assert.match(result.reason, /tolerance/)
})

test('verifyStripeWebhookSignature matches against any v1 value during a secret rotation', async () => {
  const secret = 'whsec_new'
  const body = '{"id":"evt_1"}'
  const timestamp = Math.floor(Date.now() / 1000)
  const header = `t=${timestamp},v1=${await sign('whsec_old', timestamp, body)},v1=${await sign(secret, timestamp, body)}`
  const result = await verifyStripeWebhookSignature(body, header, secret)
  assert.equal(result.valid, true)
})
