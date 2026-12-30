// Lets LumenCentral (the Discord bot) do on the website what the person using a command could do there
// themselves. The bot says who is asking; this Worker looks up that person's role and answers through the
// very same routes the website uses. So permissions, limits, audit history and notifications live in one place.
//
// Only the routes below can be reached. Roles, website settings, the registry and account deletion can not:
// a stolen bot token must not be enough to make someone staff.

import { rememberMember, syncMemberRoleFromDiscord } from './access-control.js'

const id = '\\d{5,22}', uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const ROUTES = [
  ['GET', '/auth/me'],
  ['GET', '/admin/(licenses|products|users)'], ['POST', '/admin/licenses'],
  ['GET|DELETE', `/admin/licenses/${uuid}`], ['GET', `/admin/licenses/${uuid}/key`],
  ['POST', `/admin/licenses/${uuid}/(revoke|suspend|activate|renew)`], ['POST|DELETE', `/admin/licenses/${uuid}/ips`],
  ['GET', `/admin/users/${id}`], ['POST', `/admin/users/${id}/(ban|unban|hold|release|verify|verification-request)`],
  ['GET', '/account/(servers|license-key)'], ['GET|PUT', '/account/license-ips'], ['POST', '/account/role-licenses'],
  ['GET', '/studio/(points|points/shop|loyalty|coupons|downloads|releases|staff/operations)'],
  ['POST', '/studio/points/(sync|referral|shop/redeem)'],
  ['POST', '/studio/staff/(coupons|tasks|warnings|presence)'], ['PUT', `/studio/staff/tasks/${uuid}`],
  ['GET|POST', `/studio/staff/points/${id}`],
  ['GET', '/community/(status|issues|updates|tickets|notifications|staff/tickets)'],
  ['GET', `/community/tickets/${uuid}`], ['POST', `/community/tickets/${uuid}/replies`],
].map(([methods, path]) => [methods.split('|'), new RegExp(`^${path}$`)])

const answer = (payload, status) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })

async function sameToken(given, wanted) {
  const [a, b] = await Promise.all([given, wanted].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))))
  return a.reduce((different, byte, index) => different | (byte ^ b[index]), 0) === 0
}

export async function botGateway(request, env, { createLoginToken, handle }) {
  const header = request.headers.get('Authorization') || ''
  if (!env.BOT_INBOUND_TOKEN || !header.startsWith('Bearer ') || !await sameToken(header.slice(7), env.BOT_INBOUND_TOKEN)) {
    return answer({ error: 'Unauthorized' }, 401)
  }
  if (request.method !== 'POST') return answer({ error: 'Method not allowed' }, 405)
  if (!env.COMMUNITY_DB || !env.AUTH_SIGNING_SECRET) return answer({ error: 'Website accounts are not configured' }, 503)

  const raw = await request.text()
  if (raw.length > 12000) return answer({ error: 'Request is too large' }, 413)
  let call
  try { call = JSON.parse(raw) } catch { return answer({ error: 'Expected JSON' }, 400) }
  const { user, method, path, query = {}, body, roleIds } = call ?? {}
  if (!user || !/^\d{5,22}$/.test(user.id ?? '') || typeof user.username !== 'string' || !user.username || user.username.length > 64 ||
      (user.displayName !== undefined && (typeof user.displayName !== 'string' || user.displayName.length > 64)) ||
      !Array.isArray(roleIds) || roleIds.length > 250 || roleIds.some(role => typeof role !== 'string') ||
      typeof path !== 'string' || !query || typeof query !== 'object') return answer({ error: 'Invalid bot request' }, 400)
  if (!ROUTES.some(([methods, pattern]) => methods.includes(method) && pattern.test(path))) {
    return answer({ error: 'The bot cannot use this part of the website' }, 404)
  }

  const member = { id: user.id, username: user.username, globalName: user.displayName || user.username, avatarUrl: '' }
  await rememberMember(member, env)
  await syncMemberRoleFromDiscord(user.id, env, roleIds)

  const origin = (env.ALLOWED_ORIGIN || 'https://lumenstudio.fyi').replace(/\/$/, '')
  const target = new URL(`${origin}/api${path}`)
  for (const [key, value] of Object.entries(query)) if (value != null && value !== '') target.searchParams.set(key, String(value))
  const sends = body !== undefined && method !== 'GET'
  return handle(new Request(target, {
    method,
    headers: { Authorization: `Bearer ${await createLoginToken(member, env)}`, Origin: origin, ...(sends ? { 'Content-Type': 'application/json' } : {}) },
    ...(sends ? { body: JSON.stringify(body) } : {}),
  }))
}
