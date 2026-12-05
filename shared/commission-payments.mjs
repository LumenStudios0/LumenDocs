// Pure logic for commission payments, kept free of fetch/D1/env so it can be unit tested without a
// Worker runtime (scripts/commission-payments.test.mjs). worker/commission-payments.js wires this to
// Stripe's API and the database.

// $1 to $100,000. A commission is custom dev work, so this is a generous band, not a real limit -
// it exists to reject typos (an extra zero, a negative number) before they reach Stripe.
const MIN_PRICE_CENTS = 100
const MAX_PRICE_CENTS = 100_000_00

export function isValidCommissionPriceCents(value) {
  return Number.isInteger(value) && value >= MIN_PRICE_CENTS && value <= MAX_PRICE_CENTS
}

// The body of a Stripe Checkout Session create call, as the flat key[subkey]=value pairs Stripe's
// API expects in an application/x-www-form-urlencoded POST (Stripe does not accept JSON).
export function buildCheckoutSessionParams({ ticketId, priceCents, currency, productName, successUrl, cancelUrl }) {
  if (!ticketId || typeof ticketId !== 'string') throw new Error('ticketId is required')
  if (!isValidCommissionPriceCents(priceCents)) throw new Error('priceCents is out of range')
  const params = new URLSearchParams()
  params.set('mode', 'payment')
  params.set('client_reference_id', ticketId)
  params.set('metadata[ticketId]', ticketId)
  params.set('success_url', successUrl)
  params.set('cancel_url', cancelUrl)
  params.set('line_items[0][quantity]', '1')
  params.set('line_items[0][price_data][currency]', currency || 'usd')
  params.set('line_items[0][price_data][unit_amount]', String(priceCents))
  params.set('line_items[0][price_data][product_data][name]', (productName || 'Plugin commission').slice(0, 250))
  return params
}

// Stripe's Stripe-Signature header: "t=<unix ts>,v1=<hex hmac>[,v1=<hex hmac>...]" - Stripe can send
// more than one v1 value during a signing-secret rotation, so every v1 must be checked, not just the
// first.
export function parseStripeSignatureHeader(header) {
  const timestamp = header.match(/(?:^|,)\s*t=(\d+)/)?.[1]
  const signatures = [...header.matchAll(/(?:^|,)\s*v1=([0-9a-f]+)/g)].map((match) => match[1])
  if (!timestamp || !signatures.length) return null
  return { timestamp: Number(timestamp), signatures }
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

function timingSafeEqualHex(a, b) {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

// Verifies a Stripe webhook the way Stripe's own libraries do: HMAC-SHA256 of "<timestamp>.<rawBody>"
// with the endpoint's signing secret, checked against every v1 value, with a tolerance window against
// replay of an old, captured request. Uses Web Crypto (crypto.subtle) so it runs unmodified in both
// the Worker and this test file (Node's global crypto.subtle).
export async function verifyStripeWebhookSignature(rawBody, signatureHeader, secret, { toleranceSeconds = 300, now = Date.now() } = {}) {
  const parsed = parseStripeSignatureHeader(signatureHeader || '')
  if (!parsed) return { valid: false, reason: 'missing or malformed Stripe-Signature header' }
  if (Math.abs(now / 1000 - parsed.timestamp) > toleranceSeconds) return { valid: false, reason: 'timestamp outside tolerance' }

  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${parsed.timestamp}.${rawBody}`))
  const expected = toHex(signed)
  const matched = parsed.signatures.some((candidate) => timingSafeEqualHex(candidate, expected))
  return matched ? { valid: true } : { valid: false, reason: 'signature mismatch' }
}
