import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSubscriptionCheckoutParams,
  isAegisStatusActive,
  subscriptionRowFromStripeObject,
} from '../shared/subscriptions.mjs'

test('buildSubscriptionCheckoutParams produces a subscription-mode Checkout Session', () => {
  const params = buildSubscriptionCheckoutParams({
    priceId: 'price_1UirqrEwap2ObhdAKSWonDKd',
    successUrl: 'https://store.lumenstudio.fyi/success',
    cancelUrl: 'https://store.lumenstudio.fyi/',
  })
  assert.equal(params.get('mode'), 'subscription')
  assert.equal(params.get('line_items[0][price]'), 'price_1UirqrEwap2ObhdAKSWonDKd')
  assert.equal(params.get('line_items[0][quantity]'), '1')
  assert.equal(params.get('success_url'), 'https://store.lumenstudio.fyi/success')
  assert.equal(params.has('line_items[0][price_data][unit_amount]'), false)
})

test('buildSubscriptionCheckoutParams rejects a missing priceId', () => {
  assert.throws(() => buildSubscriptionCheckoutParams({
    successUrl: 'https://x', cancelUrl: 'https://x',
  }))
})

test('isAegisStatusActive treats only active/trialing as entitled', () => {
  assert.equal(isAegisStatusActive('active'), true)
  assert.equal(isAegisStatusActive('trialing'), true)
  assert.equal(isAegisStatusActive('past_due'), false)
  assert.equal(isAegisStatusActive('canceled'), false)
  assert.equal(isAegisStatusActive('incomplete_expired'), false)
})

test('subscriptionRowFromStripeObject extracts the fields we store', () => {
  const row = subscriptionRowFromStripeObject({
    id: 'sub_123',
    customer: 'cus_456',
    status: 'active',
    items: { data: [{ current_period_end: 1800000000 }] },
  }, { email: 'player@example.com', now: '2026-12-06T00:00:00.000Z' })
  assert.deepEqual(row, {
    stripeCustomerId: 'cus_456',
    stripeSubscriptionId: 'sub_123',
    email: 'player@example.com',
    status: 'active',
    currentPeriodEnd: new Date(1800000000 * 1000).toISOString(),
    updatedAt: '2026-12-06T00:00:00.000Z',
  })
})

test('subscriptionRowFromStripeObject returns null without the required fields', () => {
  assert.equal(subscriptionRowFromStripeObject({}), null)
  assert.equal(subscriptionRowFromStripeObject({ id: 'sub_1' }), null)
})
