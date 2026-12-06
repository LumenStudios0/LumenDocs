import { buildSubscriptionCheckoutParams, subscriptionRowFromStripeObject } from '../shared/subscriptions.mjs'

function requireStripeKey(env) {
  if (!env.STRIPE_SECRET_KEY) throw new Error('Stripe is not configured (STRIPE_SECRET_KEY missing)')
  return env.STRIPE_SECRET_KEY
}

async function stripeRequest(env, path, params) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${requireStripeKey(env)}`,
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

const PAGE_HEAD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lumen Studios Store</title>
<meta name="description" content="Lumen Aegis - the Lumen Studios subscription.">
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif;
    background: radial-gradient(circle at 50% -10%, #241a4d 0%, #120d26 45%, #07050f 100%);
    color: #e9e6ff; display: flex; flex-direction: column; align-items: center; padding: 64px 20px 80px;
  }
  header.top { text-align: center; margin-bottom: 48px; }
  header.top .brand { font-size: 15px; letter-spacing: 0.14em; text-transform: uppercase; color: #a89bf0; margin-bottom: 10px; }
  header.top h1 { font-size: clamp(32px, 5vw, 48px); margin: 0; background: linear-gradient(135deg,#8f7bff,#5e9dff 60%,#7bffe8); -webkit-background-clip: text; background-clip: text; color: transparent; }
  header.top p { color: #b7b0da; max-width: 520px; margin: 16px auto 0; line-height: 1.5; }
  .card {
    width: min(420px, 100%); border-radius: 20px; padding: 36px 32px;
    background: linear-gradient(160deg, rgba(90,70,170,0.28), rgba(20,16,40,0.6));
    border: 1px solid rgba(150,130,255,0.25); box-shadow: 0 30px 80px -30px rgba(80,50,200,0.55);
  }
  .card .tag { display: inline-block; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #7bffe8; background: rgba(60,220,190,0.12); padding: 4px 10px; border-radius: 999px; margin-bottom: 18px; }
  .card h2 { margin: 0 0 6px; font-size: 28px; }
  .card .price { font-size: 42px; font-weight: 700; margin: 18px 0 4px; }
  .card .price span { font-size: 16px; font-weight: 400; color: #a89bf0; }
  .card ul { list-style: none; padding: 0; margin: 24px 0 28px; display: flex; flex-direction: column; gap: 12px; }
  .card li { display: flex; gap: 10px; align-items: flex-start; color: #cfc9f2; font-size: 15px; line-height: 1.4; }
  .card li::before { content: "\\2713"; color: #7bffe8; font-weight: 700; flex-shrink: 0; }
  .card button {
    width: 100%; padding: 14px 20px; border-radius: 12px; border: none; font-size: 16px; font-weight: 600;
    background: linear-gradient(135deg,#8f7bff,#5e9dff); color: #0b0718; cursor: pointer; transition: transform .15s ease, box-shadow .15s ease;
  }
  .card button:hover { transform: translateY(-1px); box-shadow: 0 10px 30px -10px rgba(120,100,255,0.6); }
  .card button:disabled { opacity: 0.6; cursor: default; transform: none; box-shadow: none; }
  .card .fine { margin-top: 14px; font-size: 12px; color: #8b84b5; text-align: center; }
  .error { margin-top: 14px; font-size: 13px; color: #ff9b9b; text-align: center; }
  footer { margin-top: 56px; font-size: 13px; color: #726d94; }
  footer a { color: #a89bf0; }
</style>
</head>`

function storePage() {
  return `${PAGE_HEAD}
<body>
  <header class="top">
    <div class="brand">Lumen Studios</div>
    <h1>Lumen Aegis</h1>
    <p>Always watching, always covered. Priority support and the full Gladiator dashboard - live map, 3D follow cam, incident replay and the AI assistant - for every server on your license.</p>
  </header>
  <div class="card">
    <span class="tag">Monthly subscription</span>
    <h2>Lumen Aegis</h2>
    <div class="price">$7.99 <span>/ month</span></div>
    <ul>
      <li>Live map and 3D follow cam on the Gladiator dashboard</li>
      <li>Incident replay with full timeline scrubbing</li>
      <li>AI assistant for your server's violation history</li>
      <li>Priority support on tickets and commissions</li>
      <li>Cancel anytime from the Stripe billing portal</li>
    </ul>
    <button id="subscribe">Subscribe</button>
    <div class="error" id="error" hidden></div>
    <div class="fine">Billed by Stripe. You'll get a receipt by email.</div>
  </div>
  <footer>&copy; Lumen Studios &middot; <a href="https://lumenstudio.fyi">lumenstudio.fyi</a></footer>
  <script>
    const button = document.getElementById('subscribe')
    const error = document.getElementById('error')
    button.addEventListener('click', async () => {
      button.disabled = true
      button.textContent = 'Redirecting...'
      error.hidden = true
      try {
        const response = await fetch('/checkout', { method: 'POST' })
        const data = await response.json()
        if (!response.ok || !data.url) throw new Error(data.error || 'Could not start checkout')
        window.location.href = data.url
      } catch (err) {
        error.textContent = err.message || 'Something went wrong. Please try again.'
        error.hidden = false
        button.disabled = false
        button.textContent = 'Subscribe'
      }
    })
  </script>
</body>
</html>`
}

function successPage() {
  return `${PAGE_HEAD}
<body>
  <header class="top">
    <div class="brand">Lumen Studios</div>
    <h1>You're covered.</h1>
    <p>Lumen Aegis is active - check your email for a receipt. It can take a minute to show up on your dashboard account once it's linked.</p>
  </header>
  <div class="card" style="text-align:center;">
    <a href="https://lumenstudio.fyi" style="color:#0b0718; background:linear-gradient(135deg,#8f7bff,#5e9dff); padding:12px 22px; border-radius:12px; text-decoration:none; font-weight:600;">Back to Lumen Studios</a>
  </div>
  <footer>&copy; Lumen Studios &middot; <a href="https://lumenstudio.fyi">lumenstudio.fyi</a></footer>
</body>
</html>`
}

function html(body, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

// Handles every request to store.lumenstudio.fyi. Intentionally separate from the lumenstudio.fyi
// router in chat.js: this subdomain is public (no Discord sign-in, no CORS - the page and its one
// API call are same-origin) and does not share that router's path allowlist.
export async function handleStore(request, env, url) {
  const path = url.pathname.replace(/\/+$/, '') || '/'

  if (path === '/') {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    return html(storePage())
  }

  if (path === '/success') {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    return html(successPage())
  }

  if (path === '/checkout') {
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
    if (!env.LUMEN_AEGIS_PRICE_ID) return json({ error: 'Lumen Aegis is not configured yet.' }, 503)
    const params = buildSubscriptionCheckoutParams({
      priceId: env.LUMEN_AEGIS_PRICE_ID,
      successUrl: 'https://store.lumenstudio.fyi/success',
      cancelUrl: 'https://store.lumenstudio.fyi/',
    })
    try {
      const session = await stripeRequest(env, 'checkout/sessions', params)
      return json({ url: session.url })
    } catch (error) {
      console.error('Could not create Lumen Aegis Checkout Session:', error instanceof Error ? error.message : 'Unknown error')
      return json({ error: 'Could not start checkout right now. Please try again shortly.' }, 502)
    }
  }

  return new Response('Not found', { status: 404 })
}

// Called from commission-payments.js's handleStripeWebhook for the subset of events Lumen Aegis
// cares about - Stripe sends every event for the account to that one endpoint, and its
// commission_stripe_events insert already dedupes retried deliveries before this is ever called,
// so there's nothing Aegis-specific to dedupe here.
export async function handleAegisWebhookEvent(env, event) {
  if (event.type === 'checkout.session.completed') {
    const session = event.data?.object
    if (session?.mode !== 'subscription' || !session.subscription) return
    let subscription
    try {
      subscription = await stripeRequest(env, `subscriptions/${session.subscription}`, new URLSearchParams())
    } catch (error) {
      console.error('Could not fetch the subscription for a completed Lumen Aegis checkout:', error instanceof Error ? error.message : 'Unknown error')
      return
    }
    await upsertSubscription(env, subscription, session.customer_details?.email)
    return
  }

  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
    const subscription = event.data?.object
    if (!subscription) return
    await upsertSubscription(env, subscription)
  }
}

async function upsertSubscription(env, subscription, email) {
  const row = subscriptionRowFromStripeObject(subscription, { email })
  if (!row) return
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO lumen_aegis_subscriptions (stripe_customer_id, stripe_subscription_id, email, status, current_period_end, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(stripe_customer_id) DO UPDATE SET
       stripe_subscription_id = excluded.stripe_subscription_id,
       email = COALESCE(excluded.email, lumen_aegis_subscriptions.email),
       status = excluded.status,
       current_period_end = excluded.current_period_end,
       updated_at = excluded.updated_at`,
  ).bind(row.stripeCustomerId, row.stripeSubscriptionId, row.email, row.status, row.currentPeriodEnd, row.updatedAt, row.updatedAt).run()
}
