import { buildSubscriptionCheckoutParams, subscriptionRowFromStripeObject } from '../shared/subscriptions.mjs'
import { activeOwnership } from './loyalty.js'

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
<meta name="description" content="Lumen Aegis subscription and the Lumen Studios plugin store.">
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
  .section-label { width: min(1040px, 100%); margin: 64px 0 20px; text-align: center; }
  .section-label .tag { display: inline-block; font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; color: #7bffe8; background: rgba(60,220,190,0.12); padding: 4px 10px; border-radius: 999px; margin-bottom: 12px; }
  .section-label h2 { margin: 0 0 8px; font-size: 26px; }
  .section-label p { color: #b7b0da; max-width: 560px; margin: 0 auto; line-height: 1.5; font-size: 14px; }
  .products { width: min(1040px, 100%); display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 18px; }
  .product {
    border-radius: 16px; padding: 24px 22px; display: flex; flex-direction: column;
    background: linear-gradient(160deg, rgba(90,70,170,0.18), rgba(20,16,40,0.55));
    border: 1px solid rgba(150,130,255,0.18);
  }
  .product h3 { margin: 0 0 8px; font-size: 18px; }
  .product p { margin: 0; color: #b7b0da; font-size: 13.5px; line-height: 1.45; flex-grow: 1; }
  .product .pricing { display: flex; align-items: baseline; gap: 8px; margin: 16px 0 14px; }
  .product .pricing .now { font-size: 22px; font-weight: 700; }
  .product .pricing .was { font-size: 14px; color: #726d94; text-decoration: line-through; }
  .product a.buy {
    display: block; text-align: center; padding: 10px 16px; border-radius: 10px; text-decoration: none;
    background: linear-gradient(135deg,#8f7bff,#5e9dff); color: #0b0718; font-weight: 600; font-size: 14px;
    transition: transform .15s ease, box-shadow .15s ease;
  }
  .product a.buy:hover { transform: translateY(-1px); box-shadow: 0 10px 24px -10px rgba(120,100,255,0.6); }
  .product button.buy {
    display: block; width: 100%; text-align: center; padding: 10px 16px; border-radius: 10px; border: none; cursor: pointer;
    background: linear-gradient(135deg,#8f7bff,#5e9dff); color: #0b0718; font-weight: 600; font-size: 14px; font-family: inherit;
    transition: transform .15s ease, box-shadow .15s ease;
  }
  .product button.buy:hover { transform: translateY(-1px); box-shadow: 0 10px 24px -10px rgba(120,100,255,0.6); }
  .note { width: min(1040px, 100%); text-align: center; font-size: 12px; color: #726d94; margin-top: 18px; }
  footer { margin-top: 56px; font-size: 13px; color: #726d94; }
  footer a { color: #a89bf0; }
  .modal-overlay {
    position: fixed; inset: 0; background: rgba(5,3,14,0.72); backdrop-filter: blur(3px);
    display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 50;
  }
  .modal-overlay[hidden] { display: none; }
  .modal {
    width: min(560px, 100%); max-height: calc(100vh - 40px); overflow-y: auto; border-radius: 20px; padding: 32px 30px;
    background: linear-gradient(165deg, #1c1540 0%, #120d26 70%); border: 1px solid rgba(150,130,255,0.3);
    box-shadow: 0 40px 100px -30px rgba(0,0,0,0.7); position: relative;
  }
  .modal .close { position: absolute; top: 18px; right: 18px; background: none; border: none; color: #a89bf0; font-size: 22px; line-height: 1; cursor: pointer; padding: 4px; }
  .modal .close:hover { color: #e9e6ff; }
  .modal h3 { margin: 0 0 6px; font-size: 24px; padding-right: 28px; }
  .modal .tagline { color: #7bffe8; font-size: 14px; margin: 0 0 18px; }
  .modal .description { color: #cfc9f2; font-size: 14.5px; line-height: 1.6; margin: 0 0 20px; }
  .modal ul { list-style: none; padding: 0; margin: 0 0 22px; display: flex; flex-direction: column; gap: 10px; }
  .modal li { display: flex; gap: 10px; align-items: flex-start; color: #cfc9f2; font-size: 14px; line-height: 1.4; }
  .modal li::before { content: "\\2713"; color: #7bffe8; font-weight: 700; flex-shrink: 0; }
  .modal .modal-pricing { display: flex; align-items: baseline; gap: 10px; margin-bottom: 8px; }
  .modal .modal-pricing .now { font-size: 30px; font-weight: 700; }
  .modal .modal-pricing .was { font-size: 16px; color: #726d94; text-decoration: line-through; }
  .modal .modal-savings { font-size: 12.5px; color: #8b84b5; margin: 0 0 22px; }
  .modal a.checkout {
    display: block; text-align: center; padding: 14px 20px; border-radius: 12px; text-decoration: none;
    background: linear-gradient(135deg,#8f7bff,#5e9dff); color: #0b0718; font-weight: 600; font-size: 15px;
  }
  .modal .modal-fine { margin-top: 14px; font-size: 12px; color: #8b84b5; text-align: center; line-height: 1.5; }
</style>
</head>`

// Products sold as one-time Stripe Payment Links. bbbPrice is in cents and is what each product's
// BuiltByBit resource is listed at; price is the discounted store price - roughly half of
// BuiltByBit's ~9.9% platform fee + ~2.5% card gateway fee taken off, since selling direct means we
// don't pay BuiltByBit's cut (Stripe still takes its own ~2.9% + $0.30). priceId is the Stripe Price
// behind the Payment Link in `url`; slug is the key used in the STORE_LICENSE_PRODUCT_IDS mapping
// (see grantStoreLicense below) to turn a purchase into a license grant.
const PRODUCTS = [
  {
    slug: 'gladiator', name: 'Gladiator', priceId: 'price_1Ujl0WEwap2ObhdAhebJocOc',
    tagline: 'Catch cheaters before they catch your server off guard.',
    description: "Gladiator is our flagship anti-cheat: 140+ behavior checks for aimbot, killaura, scaffold, fast-break and more, plus a blocklist of 100+ known cheat clients and mods. It hooks into anti-cheats you might already run (Vulcan, Grim, Matrix, Spartan) so every flag counts toward the same incident, and gives your staff a live dashboard with player profiles, security logs and one-click ban waves.",
    features: ['140+ behavior checks across movement, combat and packets', 'Spots 100+ known cheat clients and mods', 'Works alongside Vulcan, Grim, Matrix, Spartan and more', 'Full web + in-game staff dashboard with ban waves'],
    price: 1499, bbbPrice: 1607, url: 'https://buy.stripe.com/9B69AT4xpbm564kcNl5J601',
  },
  {
    slug: 'lumen-duels-premium', name: 'LumenDuels Premium', priceId: 'price_1Ujl0XEwap2ObhdA9MksZtKF',
    tagline: 'Ranked PvP that keeps your regulars coming back.',
    description: 'The premium edition of LumenDuels adds ranked queues on top of the base plugin: Elo tracking, rank progression, a rewards shop and cosmetics, so your best players have something to actually grind for. Runs alongside PlaceholderAPI, Vault and WorldGuard if you have them installed.',
    features: ['Ranked and unranked queues with Elo tracking', 'Rank progression, leaderboards and a rewards shop', 'Cosmetic unlocks for queue regulars', 'Optional PlaceholderAPI, Vault and WorldGuard support'],
    price: 1749, bbbPrice: 1899, url: 'https://buy.stripe.com/9B68wP7JBcq92S87t15J604',
  },
  {
    slug: 'lumen-duels', name: 'LumenDuels', priceId: 'price_1Ujl0XEwap2ObhdAWnyznehg',
    tagline: 'Give your PvP server a real duels scene.',
    description: 'LumenDuels covers the basics done right: duel requests, configurable arenas and kits, queues, and a clean accept/deny flow players already know how to use. Add ranked play when you are ready, or keep it casual - either way it tracks stats and leaderboards out of the box.',
    features: ['Duel requests with accept/deny/leave flow', 'Configurable arenas, kits and duel types', 'Optional ranked play with Elo and leaderboards', 'SQLite or MySQL storage'],
    price: 1199, bbbPrice: 1299, url: 'https://buy.stripe.com/cNidR9d3Vbm5boE14D5J603',
  },
  {
    slug: 'lumen-shards', name: 'LumenShards', priceId: 'price_1Ujl0YEwap2ObhdAbcqV1EPL',
    tagline: 'One currency for AFK rewards and your shop.',
    description: 'LumenShards gives players a second currency earned by being AFK in designated areas, which they can spend in a configurable GUI shop. Balances, a leaderboard and PlaceholderAPI values are all built in, so it drops into whatever economy setup you are already running.',
    features: ['AFK rewards in configured zones, with permission bonuses', 'Configurable GUI shop with bundles and purchase commands', 'Paginated balance leaderboard', 'PlaceholderAPI support'],
    price: 849, bbbPrice: 899, url: 'https://buy.stripe.com/6oU5kD1ld61L64k5kT5J605',
  },
  {
    slug: 'lumen-economy', name: 'LumenEconomy', priceId: 'price_1Ujl0WEwap2ObhdAwuSckZ2e',
    tagline: '/worth, /sell, /pay - one economy, no guesswork.',
    description: "LumenEconomy ties balances, payments and item selling to the same price list, so players can check what something's worth before they sell it. Multiplier tiers, sell tools, transaction history and leaderboards are all included, and it exposes a Vault economy plus PlaceholderAPI placeholders for everything else on your server that needs them.",
    features: ['Unified balances, /pay and /sell across the server', 'Worth GUI so players check prices before selling', 'Permission, global and progression multiplier tiers', 'Vault economy + PlaceholderAPI integration'],
    price: 549, bbbPrice: 599, url: 'https://buy.stripe.com/eVqcN52pheyh64kfZx5J602',
  },
  {
    slug: 'lumen-auction', name: 'LumenAuction', priceId: 'price_1Ujl8LEwap2ObhdAko4XErj9',
    tagline: 'List it, sell it, get paid - without a middleman.',
    description: 'LumenAuction gives players a proper auction house: list items, browse and search the market, and claim anything that expired unsold straight from private storage. Everything - listings, history, admin actions - is kept in SQLite, so nothing disappears on restart.',
    features: ['Full auction GUI: list, browse, search and sort', 'Private storage for expired/unsold listings', 'Transaction history and admin audit log', 'Configurable fees, taxes and listing limits'],
    price: 749, bbbPrice: 799, url: 'https://buy.stripe.com/5kQ9ATd3V1Lv9gwbJh5J606',
  },
  {
    slug: 'lumen-orders', name: 'LumenOrders', priceId: 'price_1Ujl8LEwap2ObhdAWyG6ShsH',
    tagline: 'Post what you need. Let players bring it to you.',
    description: 'LumenOrders flips the auction house around: players post a buy order and a price, and anyone can fill it for the payout. Order value sits in escrow until it is delivered or cancelled, and deliveries land in a claims inbox so nobody loses items to a full inventory or being offline.',
    features: ['Players post buy orders at their own price', 'Escrowed funds - refunded automatically if cancelled', 'Claims inbox so deliveries never get lost', 'Optional ItemsAdder, Nexo and EcoEnchants support'],
    price: 749, bbbPrice: 799, url: 'https://buy.stripe.com/bJe6oHfc3eyh50g3cL5J607',
  },
  {
    slug: 'lumen-essentials', name: 'LumenEssentials', priceId: 'price_1Ujl8MEwap2ObhdA65mhh2am',
    tagline: 'Everything your staff team needs in one dashboard.',
    description: 'LumenEssentials puts the day-to-day staff workflow in one place: a permission-gated dashboard, moderation commands, persistent notes and punishment history, chat-log search, and inventory snapshots with a confirmed rollback flow. The riskier stuff, like wiping player data, is kept behind its own separate permissions on purpose.',
    features: ['Staff dashboard for punishments, notes and logs', 'Chat-log search, item search and inventory snapshots', 'Confirmed inventory rollback workflow', 'Player-wipe tools gated behind separate permissions'],
    price: 899, bbbPrice: 999, url: 'https://buy.stripe.com/3cIcN5aVNeyhboEeVt5J608',
  },
  {
    slug: 'lumen-spawners', name: 'LumenSpawners', priceId: 'price_1Ujl8NEwap2ObhdAu5T35X09',
    tagline: 'All the drops, none of the mob lag.',
    description: 'LumenSpawners produces drops and items virtually instead of filling your world with real mobs, so you get the farming gameplay without the entity lag. Stack spawners, collect output through a management menu, and layer in rarity tiers - Basic, Shiny, Golden, Rainbow - for players chasing the good stuff.',
    features: ['Virtual drop production - no mob-caused lag', 'Stackable spawners with a management menu', 'Basic/Shiny/Golden/Rainbow rarity tiers', 'Optional Silk Touch conversion and Vault-backed sales'],
    price: 649, bbbPrice: 699, url: 'https://buy.stripe.com/4gM4gzbZRfCl2S800z5J609',
  },
]

// Direct Stripe Payment Link for Lumen Aegis - same $4.99/mo price as the Subscribe button's
// dynamic Checkout Session (built in handleStore's /checkout route below), but a static URL that
// works with JS disabled/blocked and can be shared directly (Discord, bio links, etc). Both paths
// fire the same checkout.session.completed/subscription-mode event, so handleAegisWebhookEvent
// below handles either one identically - no extra wiring needed.
const AEGIS_PAYMENT_LINK_URL = 'https://buy.stripe.com/5kQ3cv3tlai1eAQ14D5J60a'

function productByPriceId(priceId) {
  return PRODUCTS.find(product => product.priceId === priceId)
}

function formatPrice(cents) {
  return `$${(cents / 100).toFixed(2)}`
}

function productsGrid() {
  return PRODUCTS.map(product => `
    <div class="product">
      <h3>${product.name}</h3>
      <p>${product.tagline}</p>
      <div class="pricing"><span class="was">${formatPrice(product.bbbPrice)}</span> / <span class="now">${formatPrice(product.price)}</span></div>
      <button type="button" class="buy" data-slug="${product.slug}">Buy now</button>
    </div>`).join('')
}

function storePage() {
  return `${PAGE_HEAD}
<body>
  <header class="top">
    <div class="brand">Lumen Studios</div>
    <h1>Lumen Aegis</h1>
    <p>Always watching, always covered. Priority support, early access, a free plugin every month, and 30% off everything you buy from us.</p>
  </header>
  <div class="card">
    <span class="tag">Monthly subscription</span>
    <h2>Lumen Aegis</h2>
    <div class="price">$4.99 <span>/ month</span></div>
    <ul>
      <li>Priority support on tickets and commissions</li>
      <li>Early access to new plugins before public release</li>
      <li>One free plugin every month, your pick</li>
      <li>30% off every product and commission</li>
      <li>Cancel anytime from the Stripe billing portal</li>
    </ul>
    <button id="subscribe">Subscribe</button>
    <div class="error" id="error" hidden></div>
    <div class="fine">Billed by Stripe. You'll get a receipt by email.<br>Prefer a direct link? <a href="${AEGIS_PAYMENT_LINK_URL}" style="color:#a89bf0;">Subscribe via Stripe &rarr;</a></div>
  </div>

  <div class="section-label">
    <span class="tag">Plugins</span>
    <h2>Buy direct</h2>
    <p>Same plugins, cheaper than BuiltByBit - we cut our listing fees there and passed half the savings straight to the price.</p>
  </div>
  <div class="products">${productsGrid()}</div>
  <div class="note">One-time purchases via Stripe. At checkout you'll be asked for your Discord user ID - that's how we find you and deliver your license key, usually within a minute or two.</div>

  <footer>&copy; Lumen Studios &middot; <a href="https://lumenstudio.fyi">lumenstudio.fyi</a></footer>

  <div class="modal-overlay" id="modal-overlay" hidden>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button type="button" class="close" id="modal-close" aria-label="Close">&times;</button>
      <h3 id="modal-title"></h3>
      <p class="tagline" id="modal-tagline"></p>
      <p class="description" id="modal-description"></p>
      <ul id="modal-features"></ul>
      <div class="modal-pricing"><span class="now" id="modal-price"></span><span class="was" id="modal-bbb-price"></span></div>
      <p class="modal-savings" id="modal-savings"></p>
      <a class="checkout" id="modal-checkout" target="_blank" rel="noreferrer">Continue to secure checkout &rarr;</a>
      <p class="modal-fine">Billed by Stripe. We'll ask for your Discord user ID at checkout so your license can be delivered automatically.</p>
    </div>
  </div>

  <script type="application/json" id="products-data">${JSON.stringify(PRODUCTS)}</script>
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

    const products = JSON.parse(document.getElementById('products-data').textContent)
    const overlay = document.getElementById('modal-overlay')
    const fmt = cents => '$' + (cents / 100).toFixed(2)

    function openModal(slug) {
      const product = products.find(p => p.slug === slug)
      if (!product) return
      document.getElementById('modal-title').textContent = product.name
      document.getElementById('modal-tagline').textContent = product.tagline
      document.getElementById('modal-description').textContent = product.description
      document.getElementById('modal-features').innerHTML = product.features.map(f => '<li></li>').join('')
      document.querySelectorAll('#modal-features li').forEach((li, i) => { li.textContent = product.features[i] })
      document.getElementById('modal-price').textContent = fmt(product.price)
      document.getElementById('modal-bbb-price').textContent = fmt(product.bbbPrice) + ' on BuiltByBit'
      const pct = Math.round((1 - product.price / product.bbbPrice) * 100)
      document.getElementById('modal-savings').textContent = pct + '% cheaper than buying the same plugin on BuiltByBit.'
      document.getElementById('modal-checkout').href = product.url
      overlay.hidden = false
      document.body.style.overflow = 'hidden'
    }

    function closeModal() {
      overlay.hidden = true
      document.body.style.overflow = ''
    }

    document.querySelectorAll('button.buy').forEach(btn => {
      btn.addEventListener('click', () => openModal(btn.dataset.slug))
    })
    document.getElementById('modal-close').addEventListener('click', closeModal)
    overlay.addEventListener('click', e => { if (e.target === overlay) closeModal() })
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !overlay.hidden) closeModal() })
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

// Called from commission-payments.js's handleStripeWebhook for payment-mode (one-time) Checkout
// Sessions whose line item is one of our plugin Payment Links. Commission checkout sessions carry
// a ticketId in metadata and Aegis sessions are subscription-mode, so neither overlaps with this -
// a session that matches none of PRODUCTS below is simply ignored.
export async function handleStorePurchaseWebhookEvent(env, event) {
  if (event.type !== 'checkout.session.completed') return
  const session = event.data?.object
  if (!session || session.mode !== 'payment') return

  let expanded
  try {
    const params = new URLSearchParams()
    params.append('expand[]', 'line_items')
    expanded = await stripeRequest(env, `checkout/sessions/${session.id}`, params)
  } catch (error) {
    console.error('Could not expand a completed store Checkout Session:', error instanceof Error ? error.message : 'Unknown error')
    return
  }
  const priceId = expanded?.line_items?.data?.[0]?.price?.id
  const product = priceId ? productByPriceId(priceId) : null
  if (!product) return // not one of ours

  const rawDiscordId = (session.custom_fields || []).find(field => field.key === 'discord_id')?.text?.value || ''
  const discordId = /^\d{1,32}$/.test(rawDiscordId) ? rawDiscordId : null

  let licenseStatus = 'invalid_discord_id'
  let licenseDetail = discordId ? null : 'Discord ID at checkout was missing or not a plain numeric ID'

  if (discordId) {
    const productId = licenseProductIds(env)[product.slug]
    if (!productId) {
      licenseStatus = 'unmapped'
      licenseDetail = `No STORE_LICENSE_PRODUCT_IDS entry for "${product.slug}"`
      console.error(`Store purchase for ${product.name} has no mapped licensing productId - add one for "${product.slug}" to STORE_LICENSE_PRODUCT_IDS.`)
    } else {
      try {
        await grantStoreLicense(env, productId, discordId)
        licenseStatus = 'granted'
      } catch (error) {
        licenseStatus = 'grant_failed'
        licenseDetail = error instanceof Error ? error.message : 'Unknown error'
        console.error(`Could not grant a license for ${product.name} (session ${session.id}):`, licenseDetail)
      }
    }
  }

  await env.COMMUNITY_DB.prepare(
    `INSERT INTO store_purchases (stripe_checkout_session_id, stripe_customer_id, price_id, product_name, discord_id, amount_total, license_status, license_detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(stripe_checkout_session_id) DO NOTHING`,
  ).bind(session.id, session.customer || null, priceId, product.name, discordId, session.amount_total ?? null, licenseStatus, licenseDetail, new Date().toISOString()).run()
}

// A paid purchase whose license could not be granted (licensing service down, or no product ID yet) is
// tried again by the scheduled job for a week, so nobody is left without what they paid for.
export async function retryStoreLicenses(env) {
  const { results = [] } = await env.COMMUNITY_DB.prepare(
    `SELECT stripe_checkout_session_id AS id, price_id, discord_id FROM store_purchases
     WHERE license_status IN ('grant_failed', 'unmapped') AND discord_id IS NOT NULL AND created_at > ? ORDER BY created_at LIMIT 10`,
  ).bind(new Date(Date.now() - 7 * 86400_000).toISOString()).all()
  for (const row of results) {
    const productId = licenseProductIds(env)[productByPriceId(row.price_id)?.slug]
    if (!productId) continue
    try {
      // Staff may have granted it by hand meanwhile.
      if (!(await activeOwnership(env, row.discord_id)).includes(productId)) await grantStoreLicense(env, productId, row.discord_id)
      await env.COMMUNITY_DB.prepare("UPDATE store_purchases SET license_status = 'granted', license_detail = NULL WHERE stripe_checkout_session_id = ?").bind(row.id).run()
    } catch (error) {
      console.error(`Could not grant a store license again (session ${row.id}):`, error instanceof Error ? error.message : 'Unknown error')
    }
  }
}

// Maps our internal plugin slug to the licensing backend's productId. Configured as JSON in the
// STORE_LICENSE_PRODUCT_IDS Worker var - e.g. '{"gladiator":"gladiator","lumen-orders":"lumen-order"}'.
function licenseProductIds(env) {
  if (!env.STORE_LICENSE_PRODUCT_IDS) return {}
  try {
    const parsed = JSON.parse(env.STORE_LICENSE_PRODUCT_IDS)
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

// Grants a license the same way the rest of the licensing admin API is called elsewhere in this
// Worker (see community-expansion.js's licensingRequest and builtbybit.js's claim calls) - same
// LICENSE_API_URL/LICENSE_ADMIN_API_TOKEN secrets, same bearer auth, just a system actor instead of
// a signed-in staff member or customer, since a Payment Link checkout has neither.
async function grantStoreLicense(env, productId, discordId) {
  if (!env.LICENSE_API_URL || !env.LICENSE_ADMIN_API_TOKEN) throw new Error('Licensing backend is not configured (LICENSE_API_URL/LICENSE_ADMIN_API_TOKEN)')
  const base = new URL(env.LICENSE_API_URL)
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('LICENSE_API_URL must be a plain HTTPS URL')
  const response = await fetch(new URL('/v1/admin/licenses', base), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.LICENSE_ADMIN_API_TOKEN}`,
      'X-Admin-Actor': 'system:store-webhook',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ productId, customerDiscordId: discordId }),
    signal: AbortSignal.timeout(10000),
  })
  const text = await response.text()
  let payload
  try { payload = JSON.parse(text) } catch { throw new Error('Licensing service returned invalid JSON') }
  if (!response.ok) throw new Error(payload?.error || `Licensing service HTTP ${response.status}`)
  if (!payload || (typeof payload.licenseId !== 'string' && typeof payload.licenseKey !== 'string')) throw new Error('Licensing service did not confirm the grant')
  return payload
}
