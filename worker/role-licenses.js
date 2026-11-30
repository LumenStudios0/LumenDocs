// Gives a member their license when they receive a product role on the Discord server, if their Discord account is
// connected to the website. Runs from the Worker's 5 minute schedule.
//
// Rules that keep it safe:
//  - A (member, product) pair is claimed in role_license_grants first, so it can never be granted twice, even if the
//    license is revoked or deleted afterwards (staff decisions are not undone) or two runs overlap.
//  - A member who already holds any license for the product is recorded as "existing" and gets nothing new.
//  - Only roles that map to an active registered product count. Mapping is by role name (ignoring case, spaces and
//    punctuation) against the product id or name, or explicitly with ROLE_LICENSE_MAP.
//  - Removing a role never revokes a license.
import { saveLicensePointsChoice } from './license-points.js'

const DISCORD = 'https://discord.com/api/v10'
const MAX_MEMBER_PAGES = 30
const PENDING_RETRY_MS = 10 * 60 * 1000

const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '')

function configured(env) {
  return Boolean(env.DISCORD_BOT_TOKEN && env.DISCORD_GUILD_ID && env.COMMUNITY_DB && env.LICENSE_API_URL && env.LICENSE_ADMIN_API_TOKEN)
}

async function discord(env, path) {
  const response = await fetch(`${DISCORD}${path}`, {
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }, signal: AbortSignal.timeout(15000),
  })
  if (response.status === 429) throw new Error('Discord rate limited the role sync; it will retry on the next run.')
  if (!response.ok) throw new Error(`Discord returned ${response.status} for the role sync.`)
  return response.json()
}

async function licensing(env, path, init = {}) {
  const base = new URL(env.LICENSE_API_URL)
  if (base.protocol !== 'https:' || base.username || base.password) throw new Error('The licensing service URL must use HTTPS')
  return fetch(new URL(`/v1${path}`, base), {
    ...init,
    headers: { Authorization: `Bearer ${env.LICENSE_ADMIN_API_TOKEN}`, 'X-Admin-Actor': 'system:discord-role-sync',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    signal: AbortSignal.timeout(15000),
  })
}

async function allProducts(env) {
  const items = []
  for (let page = 1; page <= 20; page++) {
    const response = await licensing(env, `/admin/products?page=${page}&pageSize=100`)
    if (!response.ok) throw new Error('Could not load the product registry for the role sync.')
    const result = await response.json()
    if (!Array.isArray(result?.items)) throw new Error('The product registry response was invalid.')
    items.push(...result.items)
    if (items.length >= result.total || !result.items.length) break
  }
  return items.filter(product => product && typeof product.productId === 'string' && product.active !== false)
}

/** Builds { roleId: productId }. Explicit ROLE_LICENSE_MAP entries (role id or role name -> product id) win. */
export function mapRolesToProducts(roles, products, explicit = {}) {
  const byId = new Map(products.map(product => [product.productId, product]))
  const result = new Map()
  for (const role of roles) {
    if (role.managed || role.name === '@everyone') continue
    const override = explicit[role.id] ?? Object.entries(explicit).find(([key]) => normalize(key) === normalize(role.name))?.[1]
    if (override) {
      if (byId.has(override)) result.set(role.id, override)
      continue
    }
    const key = normalize(role.name)
    if (!key) continue
    const matches = products.filter(product => normalize(product.productId) === key || normalize(product.name) === key)
    if (matches.length === 1) result.set(role.id, matches[0].productId)
  }
  return result
}

async function membersWithRoles(env, roleIds) {
  const wanted = new Set(roleIds)
  const found = []
  let after = '0'
  for (let page = 0; page < MAX_MEMBER_PAGES; page++) {
    const members = await discord(env, `/guilds/${env.DISCORD_GUILD_ID}/members?limit=1000&after=${after}`)
    if (!Array.isArray(members) || !members.length) break
    for (const member of members) {
      const id = member?.user?.id
      if (!id || member.user.bot) continue
      const roles = (member.roles || []).filter(role => wanted.has(role))
      if (roles.length) found.push({ id, roles })
    }
    if (members.length < 1000) break
    after = members[members.length - 1].user.id
  }
  return found
}

async function customerLicenses(env, discordId) {
  const response = await licensing(env, `/admin/users/${encodeURIComponent(discordId)}`)
  if (response.status === 404) return []
  if (!response.ok) throw new Error('Could not read the member\'s licenses.')
  const profile = await response.json()
  return Array.isArray(profile?.licenses) ? profile.licenses : []
}

async function notify(db, discordId, productId, productName) {
  const now = new Date().toISOString()
  await db.prepare(
    `INSERT INTO community_notifications (id, recipient_id, title, body, kind, product_id, audience, link, created_at)
     VALUES (?, ?, ?, ?, 'license', ?, 'user', ?, ?)`,
  ).bind(crypto.randomUUID(), discordId, 'Your license is ready',
    `Your ${productName} Discord role gave you a license. Open My licenses to see your key and add your server IPs.`,
    productId, '/account/licenses', now).run()
}

async function claim(db, discordId, productId, roleId) {
  const result = await db.prepare(
    `INSERT OR IGNORE INTO role_license_grants(discord_id, product_id, role_id, status, created_at) VALUES (?, ?, ?, 'pending', ?)`,
  ).bind(discordId, productId, roleId, new Date().toISOString()).run()
  return Number(result?.meta?.changes || 0) === 1
}

async function grantOne(env, member, roleId, productId, productName, summary) {
  const db = env.COMMUNITY_DB
  const existing = await db.prepare('SELECT status, created_at FROM role_license_grants WHERE discord_id = ? AND product_id = ?')
    .bind(member.id, productId).first()
  if (existing && existing.status !== 'pending') return
  const licenses = await customerLicenses(env, member.id)
  const held = licenses.find(license => license.productId === productId)
  if (existing) {
    // A previous run was cut off after claiming. Only retry once it is clearly stale, and only if no license exists.
    if (Date.now() - Date.parse(existing.created_at) < PENDING_RETRY_MS) return
    if (held) {
      await db.prepare(`UPDATE role_license_grants SET status='granted', license_id=?, granted_at=? WHERE discord_id=? AND product_id=?`)
        .bind(held.licenseId ?? null, new Date().toISOString(), member.id, productId).run()
      await notify(db, member.id, productId, productName).catch(() => undefined)
      summary.granted++
      return
    }
  } else {
    if (!(await claim(db, member.id, productId, roleId))) return
    if (held) {
      await db.prepare(`UPDATE role_license_grants SET status='existing', license_id=? WHERE discord_id=? AND product_id=?`)
        .bind(held.licenseId ?? null, member.id, productId).run()
      summary.existing++
      return
    }
  }
  // The points choice is saved first so the grant never counts as a purchase. Role grants earn no Lumen Points.
  await saveLicensePointsChoice(db, member.id, productId, false, 'system:discord-role-sync')
  let response
  try {
    response = await licensing(env, '/admin/licenses', { method: 'POST', body: JSON.stringify({ customerDiscordId: member.id, productId }) })
  } catch {
    summary.errors++ // outcome unknown: the claim stays pending and is verified before any retry
    return
  }
  if (!response.ok) {
    await db.prepare(`DELETE FROM role_license_grants WHERE discord_id=? AND product_id=? AND status='pending'`).bind(member.id, productId).run()
    summary.errors++
    return
  }
  let licenseId = null
  try { licenseId = (await response.json())?.licenseId ?? null } catch { /* the grant itself succeeded */ }
  await db.prepare(`UPDATE role_license_grants SET status='granted', license_id=?, granted_at=? WHERE discord_id=? AND product_id=?`)
    .bind(licenseId, new Date().toISOString(), member.id, productId).run()
  await db.prepare(
    `INSERT INTO website_access_audit(id, actor_id, actor_role, action, target, details, created_at) VALUES (?, 'system', 'system', 'license.role_grant_succeeded', ?, ?, ?)`,
  ).bind(crypto.randomUUID(), member.id, JSON.stringify({ productId, roleId }), new Date().toISOString()).run().catch(() => undefined)
  await notify(db, member.id, productId, productName).catch(error => console.error('Role license granted, but the notification failed:', error instanceof Error ? error.message : 'Unknown error'))
  summary.granted++
}

async function roleProductMap(env) {
  const roles = await discord(env, `/guilds/${env.DISCORD_GUILD_ID}/roles`)
  const products = await allProducts(env)
  let explicit = {}
  try { explicit = env.ROLE_LICENSE_MAP ? JSON.parse(env.ROLE_LICENSE_MAP) : {} } catch { console.error('ROLE_LICENSE_MAP is not valid JSON; using name matching.') }
  return { map: mapRolesToProducts(roles, products, explicit), names: new Map(products.map(product => [product.productId, product.name || product.productId])) }
}

export const CLAIM_COOLDOWN_MS = 30 * 1000

/**
 * Checks one member's Discord roles right now (the "Claim my licenses" button).
 * Returns { status: 'granted' | 'existing' | 'none' | 'not_in_server' | 'cooldown' | 'unavailable', granted: [names], retryAfter }.
 */
export async function claimRoleLicensesForMember(env, discordId) {
  if (!configured(env) || !/^\d{5,22}$/.test(String(discordId))) return { status: 'unavailable', granted: [] }
  const db = env.COMMUNITY_DB
  const now = Date.now()
  const slot = await db.prepare(
    `INSERT INTO role_license_claims(discord_id, last_at) VALUES (?, ?)
     ON CONFLICT(discord_id) DO UPDATE SET last_at = excluded.last_at WHERE role_license_claims.last_at <= ?`,
  ).bind(discordId, now, now - CLAIM_COOLDOWN_MS).run()
  if (Number(slot?.meta?.changes || 0) !== 1) {
    const row = await db.prepare('SELECT last_at FROM role_license_claims WHERE discord_id = ?').bind(discordId).first()
    return { status: 'cooldown', granted: [], retryAfter: Math.max(1, Math.ceil((Number(row?.last_at || now) + CLAIM_COOLDOWN_MS - now) / 1000)) }
  }
  const connected = await db.prepare('SELECT discord_id FROM website_members WHERE discord_id = ?').bind(discordId).first()
  if (!connected) return { status: 'unavailable', granted: [] }
  let member
  const response = await fetch(`${DISCORD}/guilds/${env.DISCORD_GUILD_ID}/members/${discordId}`, {
    headers: { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` }, signal: AbortSignal.timeout(15000),
  })
  if (response.status === 404) return { status: 'not_in_server', granted: [] }
  if (!response.ok) throw new Error(`Discord returned ${response.status} for the license claim.`)
  member = await response.json()
  const { map, names } = await roleProductMap(env)
  const roles = (member.roles || []).filter(role => map.has(role))
  if (!roles.length) return { status: 'none', granted: [] }
  const summary = { granted: 0, existing: 0, errors: 0 }
  const granted = []
  for (const roleId of roles) {
    const productId = map.get(roleId)
    const before = summary.granted
    await grantOne(env, { id: discordId, roles }, roleId, productId, names.get(productId), summary)
    if (summary.granted > before) granted.push(names.get(productId))
  }
  if (summary.errors) return { status: 'unavailable', granted }
  return { status: granted.length ? 'granted' : 'existing', granted }
}

export async function syncRoleLicenses(env) {
  const summary = { granted: 0, existing: 0, skipped: 0, errors: 0 }
  if (!configured(env)) return { ...summary, configured: false }
  const { map, names } = await roleProductMap(env)
  if (!map.size) return { ...summary, configured: true }
  const members = await membersWithRoles(env, [...map.keys()])
  if (!members.length) return { ...summary, configured: true }

  // Only members whose Discord account is connected to the website are eligible.
  const connected = new Set()
  for (let index = 0; index < members.length; index += 80) {
    const slice = members.slice(index, index + 80)
    const rows = (await env.COMMUNITY_DB.prepare(
      `SELECT discord_id FROM website_members WHERE discord_id IN (${slice.map(() => '?').join(',')})`,
    ).bind(...slice.map(member => member.id)).all()).results || []
    rows.forEach(row => connected.add(row.discord_id))
  }
  for (const member of members) {
    if (!connected.has(member.id)) { summary.skipped++; continue }
    for (const roleId of member.roles) {
      const productId = map.get(roleId)
      try { await grantOne(env, member, roleId, productId, names.get(productId), summary) }
      catch (error) { summary.errors++; console.error('Role license sync failed for one member:', error instanceof Error ? error.message : 'Unknown error') }
    }
  }
  return { ...summary, configured: true }
}
