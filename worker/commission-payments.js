import { buildCheckoutSessionParams, isValidCommissionPriceCents, verifyStripeWebhookSignature } from '../shared/commission-payments.mjs'
import { handleAegisWebhookEvent, handleStorePurchaseWebhookEvent } from './store.js'

function config(env) {
  if (!env.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured (STRIPE_SECRET_KEY missing)')
  return env.STRIPE_SECRET_KEY
}

async function stripeRequest(env, path, params) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config(env)}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
    signal: AbortSignal.timeout(10000),
  })
  const raw = await response.text()
  let data
  try { data = JSON.parse(raw) } catch { throw new Error('Stripe returned invalid JSON') }
  if (!response.ok) throw new Error(data?.error?.message || `Stripe HTTP ${response.status}`)
  return data
}

// Staff sets (or changes) the price on a commission ticket. Only a ticket of type 'commission' can
// be priced - this isn't a general invoicing tool.
export async function setCommissionPrice(env, { ticketId, priceCents, staffId }) {
  if (!isValidCommissionPriceCents(priceCents)) {
    return { error: 'Enter a price between $1 and $100,000', status: 400 }
  }
  const ticket = await env.COMMUNITY_DB.prepare('SELECT id, type, title FROM community_tickets WHERE id = ?').bind(ticketId).first()
  if (!ticket) return { error: 'Ticket not found', status: 404 }
  if (ticket.type !== 'commission') return { error: 'Only commission tickets can be priced', status: 400 }
  const now = new Date().toISOString()
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      `UPDATE community_tickets
       SET commission_price_cents = ?, commission_payment_status = 'awaiting_payment',
           commission_priced_by = ?, commission_priced_at = ?, commission_stripe_session_id = NULL, updated_at = ?
       WHERE id = ?`,
    ).bind(priceCents, staffId, now, now, ticketId),
    env.COMMUNITY_DB.prepare(
      `INSERT INTO community_replies (id, ticket_id, author_id, author_name, staff, body, created_at)
       VALUES (?, ?, ?, 'Lumen Studios', 1, ?, ?)`,
    ).bind(
      crypto.randomUUID(), ticketId, staffId,
      `This commission has been priced at $${(priceCents / 100).toFixed(2)}. Use the Pay now button on this ticket to complete payment.`,
      now,
    ),
    env.COMMUNITY_DB.prepare(`INSERT INTO website_access_audit(id,actor_id,actor_role,action,target,details,created_at) VALUES (?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(), staffId, 'staff', 'staff.commission_priced', ticketId, JSON.stringify({ priceCents }), now),
  ])
  return { priceCents, status: 'awaiting_payment' }
}

// Customer starts (or restarts) payment on a priced commission. A fresh Checkout Session is created
// each time rather than reusing one, since Stripe Checkout Sessions expire after 24 hours and a
// customer may take days to come back and pay.
export async function createCommissionCheckout(env, { ticketId, ownerId, origin }) {
  const ticket = await env.COMMUNITY_DB.prepare(
    'SELECT id, title, owner_id, commission_price_cents, commission_currency, commission_payment_status FROM community_tickets WHERE id = ?',
  ).bind(ticketId).first()
  if (!ticket || ticket.owner_id !== ownerId) return { error: 'Ticket not found', status: 404 }
  if (ticket.commission_payment_status === 'paid') return { error: 'This commission has already been paid', status: 409 }
  if (ticket.commission_payment_status !== 'awaiting_payment' || !ticket.commission_price_cents) {
    return { error: 'This commission has not been priced yet', status: 409 }
  }
  const returnPath = `/account/tickets?ticket=${ticketId}`
  const params = buildCheckoutSessionParams({
    ticketId,
    priceCents: ticket.commission_price_cents,
    currency: ticket.commission_currency || 'usd',
    productName: ticket.title,
    successUrl: `${origin}${returnPath}&paid=1`,
    cancelUrl: `${origin}${returnPath}`,
  })
  let session
  try {
    session = await stripeRequest(env, 'checkout/sessions', params)
  } catch (error) {
    console.error('Could not create Stripe Checkout Session:', error)
    return { error: 'Could not start payment right now. Please try again shortly.', status: 502 }
  }
  await env.COMMUNITY_DB.prepare('UPDATE community_tickets SET commission_stripe_session_id = ? WHERE id = ?')
    .bind(session.id, ticketId).run()
  return { url: session.url }
}

// Stripe calls this for every event on the account's one webhook endpoint - commission payments and
// Lumen Aegis subscriptions both land here and are dispatched by event type/shape. Only
// checkout.session.completed with a paid payment_status (commissions) or a subscription mode/object
// (Lumen Aegis) is acted on; everything else is acknowledged (200) and ignored, which is what
// Stripe expects so it stops retrying.
export async function handleStripeWebhook(request, env) {
  if (!env.STRIPE_WEBHOOK_SECRET) return new Response('Stripe webhook is not configured', { status: 503 })
  const rawBody = await request.text()
  const verification = await verifyStripeWebhookSignature(rawBody, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET)
  if (!verification.valid) {
    console.error('Rejected Stripe webhook:', verification.reason)
    return new Response('Invalid signature', { status: 400 })
  }

  let event
  try { event = JSON.parse(rawBody) } catch { return new Response('Invalid JSON', { status: 400 }) }
  if (!event?.id || !event?.type) return new Response('Malformed event', { status: 400 })

  // Idempotency: Stripe redelivers an event until it gets a 2xx, so the same checkout.session.completed
  // can arrive more than once. The event ID is the primary key, so a repeat insert fails harmlessly and
  // the payment is never applied twice.
  try {
    await env.COMMUNITY_DB.prepare('INSERT INTO commission_stripe_events (id, ticket_id, type, received_at) VALUES (?, ?, ?, ?)')
      .bind(event.id, event.data?.object?.metadata?.ticketId ?? null, event.type, new Date().toISOString()).run()
  } catch {
    return new Response('ok (already processed)', { status: 200 })
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data?.object ?? {}
    const ticketId = session.metadata?.ticketId || session.client_reference_id
    if (ticketId && session.payment_status === 'paid') {
      const now = new Date().toISOString()
      await env.COMMUNITY_DB.batch([
        env.COMMUNITY_DB.prepare(
          `UPDATE community_tickets SET commission_payment_status = 'paid', commission_paid_at = ?, updated_at = ?
           WHERE id = ? AND commission_payment_status != 'paid'`,
        ).bind(now, now, ticketId),
        env.COMMUNITY_DB.prepare(
          `INSERT INTO community_replies (id, ticket_id, author_id, author_name, staff, body, created_at)
           SELECT ?, ?, 'stripe', 'Lumen Studios', 1, ?, ?
           WHERE EXISTS (SELECT 1 FROM community_tickets WHERE id = ? AND commission_payment_status = 'paid')`,
        ).bind(crypto.randomUUID(), ticketId, 'Payment received - thank you! We will start work on this commission soon.', now, ticketId),
      ])
    }
  }

  // Lumen Aegis events are a different shape (no ticketId/metadata) and fall through all of the
  // commission handling above untouched; this is the one place they're acted on. A failure here
  // must not turn into a non-2xx response - that would make Stripe retry an event the commission
  // side (or an earlier Aegis call) already recorded as received.
  try {
    await handleAegisWebhookEvent(env, event)
  } catch (error) {
    console.error('Lumen Aegis webhook handling failed:', error instanceof Error ? error.message : 'Unknown error')
  }

  // Store plugin purchases (one-time Payment Links) are a third, separate shape - a payment-mode
  // Checkout Session whose line item price matches one of store.js's PRODUCTS. Same non-2xx rule
  // as Aegis above: a failure here is logged, never turned into a retry-triggering response.
  try {
    await handleStorePurchaseWebhookEvent(env, event)
  } catch (error) {
    console.error('Store purchase webhook handling failed:', error instanceof Error ? error.message : 'Unknown error')
  }

  return new Response('ok', { status: 200 })
}
