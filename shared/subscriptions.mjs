// Pure logic for the Lumen Aegis subscription sold at store.lumenstudio.fyi, kept free of
// fetch/D1/env so it can be unit tested without a Worker runtime (scripts/subscriptions.test.mjs).
// worker/store.js wires this to Stripe's API and the database.

// The body of a Stripe Checkout Session create call in *subscription* mode, as the flat
// key[subkey]=value pairs Stripe's API expects in an application/x-www-form-urlencoded POST. Unlike
// a commission's one-off payment (ad-hoc price_data), this reuses an existing Stripe Price - the
// product and its price are managed in the Stripe Dashboard, not here.
export function buildSubscriptionCheckoutParams({ priceId, successUrl, cancelUrl }) {
  if (!priceId || typeof priceId !== 'string') throw new Error('priceId is required')
  if (!successUrl || !cancelUrl) throw new Error('successUrl and cancelUrl are required')
  const params = new URLSearchParams()
  params.set('mode', 'subscription')
  params.set('success_url', successUrl)
  params.set('cancel_url', cancelUrl)
  params.set('line_items[0][quantity]', '1')
  params.set('line_items[0][price]', priceId)
  // Stripe already asks for an email on the Checkout page; this just tells it to prefill the
  // email field onto the Customer object it creates, so the subscription row below has one
  // without us collecting payment details ourselves.
  params.set('customer_creation', 'always')
  return params
}

// Stripe's subscription "status" field: these are the ones where the subscriber should be treated
// as currently entitled. "trialing" is included because a future trial-period price would still
// mean access during the trial; "past_due" is deliberately excluded - a failed renewal charge
// shouldn't silently keep access working.
const ACTIVE_STATUSES = new Set(['active', 'trialing'])

export function isAegisStatusActive(status) {
  return ACTIVE_STATUSES.has(status)
}

// Turns a Stripe subscription object (from checkout.session.completed's expanded subscription, or
// from a customer.subscription.* event) into the row worker/store.js upserts into
// lumen_aegis_subscriptions. Returns null if the object is missing what we need to store it.
export function subscriptionRowFromStripeObject(subscription, { email, now } = {}) {
  if (!subscription?.id || !subscription?.customer || !subscription?.status) return null
  const item = subscription.items?.data?.[0]
  return {
    stripeCustomerId: subscription.customer,
    stripeSubscriptionId: subscription.id,
    email: email ?? null,
    status: subscription.status,
    currentPeriodEnd: item?.current_period_end
      ? new Date(item.current_period_end * 1000).toISOString()
      : null,
    updatedAt: now ?? new Date().toISOString(),
  }
}
