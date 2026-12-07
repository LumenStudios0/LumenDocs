import { hasPermission, resolveAccess, siteSettings } from './access-control.js'
import { expansionRoute, runCommunityExpansionChecks, validImageUrl } from './community-expansion.js'
import { runProductChecks } from './product-tools.js'
import { runCouponChecks } from './coupon-rewards.js'
import { activityCustomerName, estimatedWait, staffEditorEligibilitySql, ticketWaitEstimates } from './staff-operations.js'
import { messageProfiles } from './profiles.js'
import { ticketClosureStatements } from './staff-progression.js'
import { createCommissionCheckout, setCommissionPrice } from './commission-payments.js'
import { startCommissionDelivery, uploadCommissionDeliveryPart, completeCommissionDelivery, cancelCommissionDelivery, streamCommissionDelivery } from './commission-delivery.js'
import { forward, relayTicketMessage } from './bot-dashboard.js'

const STATUS_VALUES = new Set(['operational', 'degraded', 'outage', 'maintenance'])
const SERVICES = [
  { id: 'website', name: 'Website' },
  { id: 'discord', name: 'Discord sign-in' },
  { id: 'licensing', name: 'Licensing service' },
  { id: 'builtbybit', name: 'BuiltByBit API' },
]
const DEFAULT_PREFERENCES = { updates: true, announcements: true, ticketReplies: true, products: [] }

function json(request, payload, status, respond) {
  const origin = request.headers.get('Origin') ?? new URL(request.url).origin
  return respond(payload, status, origin)
}

function parsePage(url) {
  const page = Math.max(1, Math.min(100000, Number.parseInt(url.searchParams.get('page') ?? '1', 10) || 1))
  const pageSize = Math.max(1, Math.min(50, Number.parseInt(url.searchParams.get('pageSize') ?? '20', 10) || 20))
  return { page, pageSize, offset: (page - 1) * pageSize }
}

function validText(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max
}

function cleanText(value) {
  return value.trim()
}

function ticketView(row, staff = false, estimates = {}) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    productId: row.product_id,
    status: row.status,
    estimatedWait: estimatedWait(row, estimates),
    customerName: row.owner_name,
    assignedTo: row.assignee_id ? { id: row.assignee_id, name: row.assignee_name } : null,
    labels: JSON.parse(row.labels || '[]'),
    serverSoftware: row.server_software,
    minecraftVersion: row.minecraft_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    rating: row.rating_score == null ? null : { score: row.rating_score, comment: row.rating_comment ?? '' },
    escalation: row.escalation_reason ? {
      reason: row.escalation_reason, by: row.escalation_by, createdAt: row.escalation_at,
      ...(row.escalation_target_id ? { targetId: row.escalation_target_id } : {}),
    } : null,
    followUpHours: row.follow_up_hours ?? 24,
    discordLinked: Boolean(row.discord_channel_id),
    ...(row.type === 'commission' ? { commission: {
      priceCents: row.commission_price_cents ?? null,
      status: row.commission_payment_status || 'none',
      paidAt: row.commission_paid_at ?? null,
      deliveryFilename: row.commission_delivery_filename ?? null,
      deliveredAt: row.commission_delivered_at ?? null,
    } } : {}),
    ...(staff ? { customerDiscordId: row.owner_id } : {}),
  }
}

async function deliverTicketAlert(env, id) {
  try {
    return await sendTicketAlert(env, id)
  } catch (error) {
    console.error('Ticket saved but alert processing failed:', error)
    return 'pending'
  }
}

async function sendTicketAlert(env, id) {
  if (!env.DISCORD_BUG_REPORT_WEBHOOK) return 'not_configured'
  const now = new Date().toISOString()
  const expiredLease = new Date(Date.now() - 5 * 60000).toISOString()
  const claimed = await env.COMMUNITY_DB.prepare(
    `UPDATE community_ticket_alerts SET state = 'sending', attempts = attempts + 1, updated_at = ?
     WHERE ticket_id = ? AND (state = 'pending' OR (state = 'sending' AND updated_at < ?)) AND attempts < 5`,
  ).bind(now, id, expiredLease).run()
  if (!claimed.meta?.changes) return 'pending'
  let deliveryError = null
  try {
    const webhook = new URL(env.DISCORD_BUG_REPORT_WEBHOOK)
    if (webhook.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(webhook.hostname) ||
        !/^\/api(?:\/v\d+)?\/webhooks\/\d+\/[^/]+$/.test(webhook.pathname) || webhook.username || webhook.password) {
      throw new Error('Discord ticket webhook configuration is invalid')
    }
    const link = `https://lumenstudio.fyi/admin/?ticket=${encodeURIComponent(id)}`
    const response = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: `A new ticket has been opened! [Click here to open it](${link})`,
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw new Error(`Discord ticket alert returned HTTP ${response.status}`)
  } catch (error) {
    deliveryError = error instanceof Error && /^Discord ticket (alert returned HTTP \d+|webhook configuration is invalid)$/.test(error.message)
      ? error.message : 'Discord ticket alert could not be delivered'
    console.error('Ticket alert delivery failed:', deliveryError)
  }
  await env.COMMUNITY_DB.prepare(
    `UPDATE community_ticket_alerts SET state = CASE WHEN ? IS NULL THEN 'sent' WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
     last_error = ?, updated_at = ? WHERE ticket_id = ?`,
  ).bind(deliveryError, deliveryError, new Date().toISOString(), id).run()
  return deliveryError ? 'pending' : 'sent'
}

function alertStatement(env, id, now) {
  return env.COMMUNITY_DB.prepare(
    'INSERT INTO community_ticket_alerts (ticket_id, updated_at) VALUES (?, ?)',
  ).bind(id, now)
}

function issueView(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    productId: row.product_id,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function notificationView(row, read = false, includeAudience = false) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    kind: row.kind,
    productId: row.product_id,
    createdAt: row.created_at,
    read: Boolean(read),
    link: row.link,
    imageUrl: row.image_url ?? null,
    ...(includeAudience ? { audience: row.audience } : {}),
  }
}

async function bodyJson(request, maxBytes = 12000) {
  const text = await request.text()
  if (text.length > maxBytes) return { error: 'Request is too large', status: 413 }
  try {
    return { value: JSON.parse(text) }
  } catch {
    return { error: 'Expected a JSON request', status: 400 }
  }
}

async function session(request, env, deps, staffRequired = false) {
  const authorization = request.headers.get('Authorization') ?? ''
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : ''
  const user = await deps.verifyLoginToken(token, env)
  if (!user) return { response: json(request, { error: 'Sign in to access the community' }, 401, deps.respond) }
  const access = await resolveAccess(user.id, env)
  const role = hasPermission(access, 'dashboard.view') ? access.role : null
  if (staffRequired && !role) {
    return { response: json(request, { error: 'Staff access is required' }, 403, deps.respond) }
  }
  return { user, role, access }
}

async function limit(request, env, user, deps, staff = false) {
  const read = request.method === 'GET' || request.method === 'HEAD'
  const limiter = staff ? (read ? env.ADMIN_READ_LIMITER : env.ADMIN_WRITE_LIMITER)
    : read ? (env.COMMUNITY_READ_LIMITER ?? env.ADMIN_READ_LIMITER)
      : (env.COMMUNITY_WRITE_LIMITER ?? env.ASSISTANT_LIMITER)
  if (!limiter) {
    return json(request, { error: 'The community service is not configured' }, 503, deps.respond)
  }
  const result = await limiter.limit({ key: staff ? `admin:${user.id}` : `${read ? 'community-read' : 'community'}:${user.id}` })
  return result.success
    ? null
    : json(request, { error: 'Please wait before using the community service again' }, 429, deps.respond)
}

function unavailable(request, deps, staff = false) {
  return json(request, {
    error: staff ? 'The community database is not configured. Provision COMMUNITY_DB and apply the community migrations.'
      : 'Website support is temporarily unavailable. Please try again later.',
    code: 'COMMUNITY_SERVICE_UNAVAILABLE',
  }, 503, deps.respond)
}

async function requireDb(request, env, deps, staff = false) {
  return env.COMMUNITY_DB ? null : unavailable(request, deps, staff)
}

async function paginate(db, countSql, listSql, values, page) {
  const count = await db.prepare(countSql).bind(...values).first()
  const items = await db.prepare(listSql).bind(...values, page.pageSize, page.offset).all()
  return { items: items.results ?? [], total: Number(count?.total ?? 0), page: page.page, pageSize: page.pageSize }
}

async function issueList(request, env, url, deps) {
  const page = parsePage(url)
  const result = await paginate(
    env.COMMUNITY_DB,
    'SELECT COUNT(*) AS total FROM community_issues WHERE published = 1',
    `SELECT * FROM community_issues WHERE published = 1 ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    [],
    page,
  )
  return json(request, { ...result, items: result.items.map(issueView) }, 200, deps.respond)
}

async function createTicket(request, env, user, deps, body, typeOverride) {
  if (!hasPermission(await resolveAccess(user.id, env), 'support.create')) {
    return json(request, { error: 'Your role cannot submit new support requests.' }, 403, deps.respond)
  }
  const { settings } = await siteSettings(env)
  if (!settings.supportOpen && !hasPermission(await resolveAccess(user.id, env), 'tickets.manage')) {
    return json(request, { error: settings.supportClosedMessage, code: 'SUPPORT_PAUSED' }, 503, deps.respond)
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json(request, { error: 'Expected a ticket object' }, 400, deps.respond)
  const type = typeOverride ?? body.type
  const types = new Set(['support', 'bug', 'compatibility', 'feature', 'commission', 'license_support'])
  if (!types.has(type)) return json(request, { error: 'Choose a valid ticket type' }, 400, deps.respond)
  if (!validText(body.title, 3, 160) || !validText(body.body, 5, 8000)) {
    return json(request, { error: 'Title must be 3–160 characters and body 5–8000 characters' }, 400, deps.respond)
  }
  const optional = (key, max) => body[key] == null ? null : validText(body[key], 1, max) ? cleanText(body[key]) : false
  const productId = optional('productId', 100)
  const serverSoftware = optional('serverSoftware', 100)
  const minecraftVersion = optional('minecraftVersion', 50)
  if ([productId, serverSoftware, minecraftVersion].includes(false)) {
    return json(request, { error: 'One or more ticket fields are invalid' }, 400, deps.respond)
  }
  if (type === 'compatibility' && (!serverSoftware || !minecraftVersion)) {
    return json(request, { error: 'Compatibility tickets require server software and Minecraft version' }, 400, deps.respond)
  }

  const now = new Date().toISOString()
  const id = crypto.randomUUID()
  await env.COMMUNITY_DB.batch([env.COMMUNITY_DB.prepare(
    `INSERT INTO community_tickets
      (id, owner_id, owner_name, type, title, body, product_id, server_software, minecraft_version, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
  ).bind(id, user.id, user.globalName || user.username, type, cleanText(body.title), cleanText(body.body), productId, serverSoftware, minecraftVersion, now, now),
  alertStatement(env, id, now)])
  const record = {
    id, type, title: cleanText(body.title), body: cleanText(body.body), product_id: productId,
    server_software: serverSoftware, minecraft_version: minecraftVersion, status: 'open',
    created_at: now, updated_at: now,
    owner_name: user.globalName || user.username,
  }
  const alertDelivery = await deliverTicketAlert(env, id)
  return { ...ticketView(record, false, deps.ticketEstimates), ...(await deps.getAdminRole(user.id, env) ? { alertDelivery } : {}) }
}

async function tickets(request, env, url, user, deps) {
  const page = parsePage(url)
  const result = await paginate(
    env.COMMUNITY_DB,
    'SELECT COUNT(*) AS total FROM community_tickets WHERE owner_id = ?',
    `SELECT * FROM community_tickets WHERE owner_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    [user.id],
    page,
  )
  return json(request, { ...result, items: result.items.map(row => ticketView(row, false, deps.ticketEstimates)) }, 200, deps.respond)
}

async function ticketDetail(request, env, user, deps, id, isStaff) {
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_tickets WHERE id = ?').bind(id).first()
  if (!row) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  if (!isStaff && row.owner_id !== user.id) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  const replies = await env.COMMUNITY_DB.prepare(
    'SELECT id, body, author_id, author_name, staff, created_at FROM community_replies WHERE ticket_id = ? ORDER BY created_at',
  ).bind(id).all()
  const profiles = await messageProfiles(env.COMMUNITY_DB, (replies.results || []).map(reply => reply.author_id), env)
  return json(request, {
    ticket: {
      ...ticketView(row, isStaff, deps.ticketEstimates),
      ...(isStaff ? { alertConfigured: Boolean(env.DISCORD_BUG_REPORT_WEBHOOK), alert: await env.COMMUNITY_DB.prepare(
        'SELECT state, attempts, last_error AS lastError FROM community_ticket_alerts WHERE ticket_id = ?',
      ).bind(id).first(), discordTranscript: row.transcript || null } : {}),
    },
    replies: (replies.results ?? []).map(reply => ({
      id: reply.id, body: reply.body, authorName: reply.author_name,
      staff: Boolean(reply.staff), createdAt: reply.created_at,
      profile: profiles.get(reply.author_id) || null,
    })),
  }, 200, deps.respond)
}

async function addReply(request, env, user, deps, id, isStaff) {
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (!validText(parsed.value?.body, 1, 6000)) return json(request, { error: 'Reply must be 1–6000 characters' }, 400, deps.respond)
  const ticket = await env.COMMUNITY_DB.prepare('SELECT * FROM community_tickets WHERE id = ?').bind(id).first()
  if (!ticket || (!isStaff && ticket.owner_id !== user.id)) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  if (ticket.status === 'closed') return json(request, { error: 'This ticket is closed' }, 409, deps.respond)
  const now = new Date().toISOString()
  const replyId = crypto.randomUUID()
  const statements = [env.COMMUNITY_DB.prepare(
    `INSERT INTO community_replies (id, ticket_id, author_id, author_name, staff, body, created_at, assignee_id)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?
     WHERE EXISTS (SELECT 1 FROM community_tickets WHERE id=? AND status!='closed')
     AND (? = 0 OR NOT EXISTS (SELECT 1 FROM staff_ticket_editors e WHERE ticket_id=? AND member_id!=? AND expires_at>?
       AND ${staffEditorEligibilitySql(env)}))`,
  ).bind(replyId, id, user.id, user.globalName || user.username, isStaff ? 1 : 0, cleanText(parsed.value.body), now,
    isStaff ? ticket.assignee_id : null,
    id, isStaff ? 1 : 0, id, user.id, now),
  env.COMMUNITY_DB.prepare('UPDATE community_tickets SET status = ?, updated_at = ? WHERE id = ? AND EXISTS (SELECT 1 FROM community_replies WHERE id=?)').bind(
    isStaff ? 'waiting' : 'open', now, id, replyId,
  )]
  if (isStaff) {
    statements.push(env.COMMUNITY_DB.prepare(
      `INSERT INTO community_notifications (id, recipient_id, title, body, kind, product_id, audience, link, created_at)
       SELECT ?, ?, ?, ?, 'ticket', ?, 'user', ?, ? WHERE EXISTS (SELECT 1 FROM community_replies WHERE id=?)`,
    ).bind(crypto.randomUUID(), ticket.owner_id, `Reply to ${ticket.title}`, cleanText(parsed.value.body).slice(0, 500), ticket.product_id, `/account/tickets?ticket=${id}`, now, replyId))
    statements.push(env.COMMUNITY_DB.prepare(`INSERT INTO website_access_audit(id,actor_id,actor_role,action,target,details,created_at)
      SELECT ?,?,?,'staff.ticket_replied',?,'{}',? WHERE EXISTS (SELECT 1 FROM community_replies WHERE id=?)`)
      .bind(crypto.randomUUID(), user.id, (await resolveAccess(user.id, env)).role, id, now, replyId))
    statements.push(env.COMMUNITY_DB.prepare(`INSERT INTO staff_presence(member_id,last_online,last_did,last_activity_at)
      SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM community_replies WHERE id=?)
      ON CONFLICT(member_id) DO UPDATE SET last_online=excluded.last_online,last_did=excluded.last_did,last_activity_at=excluded.last_activity_at`)
      .bind(user.id, now, `Replied to ${activityCustomerName(ticket.owner_name)}'s ticket`, now, replyId))
  }
  const results = await env.COMMUNITY_DB.batch(statements)
  if (!results[0].meta?.changes) return json(request, {
    error: isStaff ? 'Another staff member is editing this ticket, or it has closed. Refresh the ticket presence and coordinate before replying.'
      : 'This ticket closed before your reply was saved.',
    ...(isStaff ? { code: 'TICKET_REPLY_CONFLICT' } : {}),
  }, 409, deps.respond)
  if (ticket.discord_channel_id) {
    await relayTicketMessage(env, ticket.discord_channel_id, {
      authorId: user.id, authorName: user.globalName || user.username, staff: isStaff, body: cleanText(parsed.value.body),
    }).catch(error => console.error('Ticket message relay failed:', error))
  }
  return json(request, { ok: true }, 200, deps.respond)
}

async function preferences(request, env, user, deps) {
  if (request.method === 'GET') {
    const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_preferences WHERE user_id = ?').bind(user.id).first()
    let products = []
    try { products = row ? JSON.parse(row.products) : [] } catch { products = [] }
    return json(request, { preferences: row ? {
      updates: Boolean(row.updates), announcements: Boolean(row.announcements),
      ticketReplies: Boolean(row.ticket_replies), products,
    } : DEFAULT_PREFERENCES }, 200, deps.respond)
  }
  const parsed = await bodyJson(request, 3000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const value = parsed.value
  if (!value || typeof value.updates !== 'boolean' || typeof value.announcements !== 'boolean' ||
      typeof value.ticketReplies !== 'boolean' || !Array.isArray(value.products) ||
      value.products.length > 50 || value.products.some(product => typeof product !== 'string' || product.length > 100)) {
    return json(request, { error: 'Invalid notification preferences' }, 400, deps.respond)
  }
  const normalized = {
    updates: value.updates, announcements: value.announcements, ticketReplies: value.ticketReplies,
    products: [...new Set(value.products)],
  }
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO community_preferences (user_id, updates, announcements, ticket_replies, products)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET updates=excluded.updates, announcements=excluded.announcements,
       ticket_replies=excluded.ticket_replies, products=excluded.products`,
  ).bind(user.id, +normalized.updates, +normalized.announcements, +normalized.ticketReplies, JSON.stringify(normalized.products)).run()
  return json(request, { preferences: normalized }, 200, deps.respond)
}

async function notificationAudience(env, user, deps) {
  const saved = await env.COMMUNITY_DB.prepare('SELECT * FROM community_preferences WHERE user_id = ?').bind(user.id).first()
  let prefs = DEFAULT_PREFERENCES
  if (saved) {
    let products = []
    try { products = JSON.parse(saved.products) } catch { products = [] }
    prefs = { updates: Boolean(saved.updates), announcements: Boolean(saved.announcements), ticketReplies: Boolean(saved.ticket_replies), products }
  }
  const productSlots = prefs.products.length ? prefs.products.map(() => '?').join(',') : ''
  const productParams = prefs.products
  const allProductFilter = productSlots
    ? `(product_id IS NULL OR product_id IN (${productSlots}))`
    : '1 = 1'
  const targetedProductFilter = productSlots
    ? `product_id IN (${productSlots})`
    : 'product_id IS NOT NULL'
  const where = `WHERE
      (audience = 'user' AND recipient_id = ? AND (kind IN ('license','issue','escalation','hold_alert') OR ? = 1)) OR
      (audience = 'all' AND ((kind = 'update' AND ? = 1) OR (kind = 'announcement' AND ? = 1)) AND
        ${allProductFilter}) OR
      (audience = 'product' AND ((kind = 'update' AND ? = 1) OR (kind = 'announcement' AND ? = 1)) AND
        ${targetedProductFilter}) OR
      (audience = 'staff' AND ? = 1)`
  const isStaff = Boolean(await deps.getAdminRole(user.id, env))
  const values = [
    user.id, +prefs.ticketReplies,
    +prefs.updates, +prefs.announcements, ...productParams,
    +prefs.updates, +prefs.announcements, ...productParams,
    +isStaff,
  ]
  return { where, values }
}

async function notifications(request, env, url, user, deps, staff) {
  const page = parsePage(url)
  const { where, values } = staff ? { where: "WHERE kind != 'hold_alert'", values: [] }
    : await notificationAudience(env, user, deps)
  const result = await paginate(
    env.COMMUNITY_DB,
    `SELECT COUNT(*) AS total FROM community_notifications ${where}`,
    `SELECT * FROM community_notifications ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`,
    values,
    page,
  )
  const unread = await env.COMMUNITY_DB.prepare(
    `SELECT COUNT(*) AS total FROM community_notifications
     WHERE ${where ? `(${where.slice('WHERE'.length)}) AND` : ''}
       NOT EXISTS (SELECT 1 FROM community_notification_reads
         WHERE user_id = ? AND notification_id = community_notifications.id)`,
  ).bind(...values, user.id).first()
  const selected = result.items
  const readRows = selected.length
    ? await env.COMMUNITY_DB.prepare(
      `SELECT notification_id FROM community_notification_reads WHERE user_id = ? AND notification_id IN (${selected.map(() => '?').join(',')})`,
    ).bind(user.id, ...selected.map(row => row.id)).all()
    : { results: [] }
  const readIds = new Set((readRows.results ?? []).map(row => row.notification_id))
  return json(request, {
    items: selected.map(row => notificationView(row, readIds.has(row.id), staff)),
    total: result.total, page: page.page, pageSize: page.pageSize, unreadTotal: unread.total,
  }, 200, deps.respond)
}

async function createNotification(request, env, user, deps) {
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const body = parsed.value ?? {}
  if (!validText(body.title, 3, 160) || !validText(body.body, 1, 6000) ||
      !['update', 'announcement'].includes(body.kind) || !['all', 'product', 'staff'].includes(body.audience) ||
      (body.audience === 'product' && !validText(body.productId, 1, 100)) ||
      (body.productId != null && !validText(body.productId, 1, 100)) || !validImageUrl(body.imageUrl)) {
    return json(request, { error: 'Invalid notification' }, 400, deps.respond)
  }
  const now = new Date().toISOString()
  let scheduledAt = null
  if (body.scheduledAt != null) {
    const time = typeof body.scheduledAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(body.scheduledAt) ? Date.parse(body.scheduledAt) : NaN
    if (!Number.isFinite(time) || time <= Date.now() || time > Date.now() + 365 * 86400000) {
      return json(request, { error: 'Schedule must be a future ISO date within 365 days' }, 400, deps.respond)
    }
    scheduledAt = new Date(time).toISOString()
  }
  const notification = {
    id: crypto.randomUUID(), title: cleanText(body.title), body: cleanText(body.body),
    kind: body.kind, product_id: body.productId ? cleanText(body.productId) : null,
    audience: body.audience, link: '/account/notifications', created_at: now, image_url: body.imageUrl ?? null,
  }
  if (scheduledAt) {
    await env.COMMUNITY_DB.prepare(
      `INSERT INTO community_scheduled_notifications (id,title,body,kind,product_id,audience,image_url,scheduled_at,created_at,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ).bind(notification.id, notification.title, notification.body, notification.kind, notification.product_id,
      notification.audience, notification.image_url, scheduledAt, now, user.id).run()
    return json(request, { scheduled: true, notification: {
      ...notificationView(notification, false, true), scheduledAt, state: 'pending',
    } }, 201, deps.respond)
  }
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO community_notifications (id, title, body, kind, product_id, audience, link, created_at, image_url)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(notification.id, notification.title, notification.body, notification.kind, notification.product_id, notification.audience, notification.link, now, notification.image_url).run()
  return json(request, { notification: notificationView(notification, false, true) }, 201, deps.respond)
}

async function markRead(request, env, user, deps, id) {
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_notifications WHERE id = ?').bind(id).first()
  if (!row || (row.audience === 'user' && row.recipient_id !== user.id) ||
      (row.audience === 'staff' && !await deps.getAdminRole(user.id, env))) {
    return json(request, { error: 'Notification not found' }, 404, deps.respond)
  }
  await env.COMMUNITY_DB.prepare(
    'INSERT OR IGNORE INTO community_notification_reads (notification_id, user_id, read_at) VALUES (?, ?, ?)',
  ).bind(id, user.id, new Date().toISOString()).run()
  return json(request, { ok: true }, 200, deps.respond)
}

async function markAllRead(request, env, user, deps) {
  const { where, values } = await notificationAudience(env, user, deps)
  const result = await env.COMMUNITY_DB.prepare(
    `INSERT OR IGNORE INTO community_notification_reads (notification_id, user_id, read_at)
     SELECT id, ?, ? FROM community_notifications ${where}`,
  ).bind(user.id, new Date().toISOString(), ...values).run()
  return json(request, { ok: true, marked: result.meta.changes }, 200, deps.respond)
}

async function staffTickets(request, env, url, deps) {
  const page = parsePage(url)
  const status = url.searchParams.get('status') ?? 'all'
  if (!['all', 'open', 'waiting', 'closed'].includes(status)) return json(request, { error: 'Invalid ticket status' }, 400, deps.respond)
  const conditions = status === 'all' ? [] : ['status = ?']
  const values = status === 'all' ? [] : [status]
  const assigned = url.searchParams.get('assigned') || 'all'
  if (assigned === 'unassigned') conditions.push('assignee_id IS NULL')
  else if (assigned !== 'all') { conditions.push('assignee_id = ?'); values.push(assigned) }
  const label = url.searchParams.get('label')?.trim().toLowerCase()
  if (label) {
    conditions.push('EXISTS (SELECT 1 FROM json_each(community_tickets.labels) WHERE value = ?)')
    values.push(label)
  }
  const filter = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''
  const result = await paginate(
    env.COMMUNITY_DB,
    `SELECT COUNT(*) AS total FROM community_tickets${filter}`,
    `SELECT * FROM community_tickets${filter} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    values, page,
  )
  return json(request, { ...result, items: result.items.map(row => ticketView(row, true, deps.ticketEstimates)) }, 200, deps.respond)
}

// Deletes the Discord channel first; only when that succeeds (or the channel is already gone) is the
// website ticket removed, so the two sides can't drift apart. Replies, alerts and routing rows cascade.
async function deleteStaffTicket(request, env, deps, id, user) {
  const row = await env.COMMUNITY_DB.prepare('SELECT id, title, discord_channel_id FROM community_tickets WHERE id = ?').bind(id).first()
  if (!row) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  if (row.discord_channel_id && env.DISCORD_GUILD_ID) {
    const result = await forward(env, `/guilds/${env.DISCORD_GUILD_ID}/tickets/${row.discord_channel_id}/delete`, {
      method: 'POST', body: {}, actor: `${user.id}:staff`,
    })
    if (result.error || (result.status !== 404 && !result.payload?.ok)) {
      return json(request, { error: 'Could not delete the Discord channel, so the ticket was kept. Check the bot is online and try again.' }, 502, deps.respond)
    }
  }
  const now = new Date().toISOString()
  const results = await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(`INSERT INTO website_access_audit(id,actor_id,actor_role,action,target,details,created_at)
      VALUES (?,?,?,'staff.ticket_deleted',?,'{}',?)`).bind(crypto.randomUUID(), user.id, (await resolveAccess(user.id, env)).role, id, now),
    env.COMMUNITY_DB.prepare('DELETE FROM community_tickets WHERE id = ?').bind(id),
  ])
  return results[1].meta?.changes
    ? json(request, { ok: true }, 200, deps.respond)
    : json(request, { error: 'Ticket not found' }, 404, deps.respond)
}

async function updateStaffTicket(request, env, deps, id, user) {
  const parsed = await bodyJson(request, 2000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (!['open', 'waiting', 'closed'].includes(parsed.value?.status)) return json(request, { error: 'Invalid ticket status' }, 400, deps.respond)
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_tickets WHERE id = ?').bind(id).first()
  if (!row) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  const body = parsed.value
  if (body.followUpHours !== undefined && (!Number.isInteger(body.followUpHours) || body.followUpHours < 1 || body.followUpHours > 168)) {
    return json(request, { error: 'Follow-up hours must be 1–168' }, 400, deps.respond)
  }
  const assigneeId = body.assigneeId === undefined ? row.assignee_id : body.assigneeId
  if (assigneeId !== null && (!/^\d{5,22}$/.test(assigneeId) || !(await deps.getStaffMembers(env)).some(member => member.id === assigneeId))) {
    return json(request, { error: 'Assign tickets only to an authorized staff account' }, 400, deps.respond)
  }
  const labels = body.labels === undefined ? JSON.parse(row.labels) : body.labels
  if (!Array.isArray(labels) || labels.length > 8 ||
      labels.some(label => !validText(label, 1, 30) || !/^[a-zA-Z0-9 _-]+$/.test(label))) {
    return json(request, { error: 'Use up to eight labels, each 1–30 letters, numbers, spaces, hyphens or underscores' }, 400, deps.respond)
  }
  const title = body.title === undefined ? row.title : body.title
  if (!validText(title, 3, 160)) return json(request, { error: 'Title must be 3–160 characters' }, 400, deps.respond)
  const assignedName = assigneeId === user.id ? user.globalName || user.username
    : assigneeId === row.assignee_id ? row.assignee_name : assigneeId ? 'Studio staff' : null
  const now = new Date().toISOString()
  const closingNow = row.status !== 'closed' && body.status === 'closed'
  const results = await env.COMMUNITY_DB.batch([env.COMMUNITY_DB.prepare(
    'UPDATE community_tickets SET status = ?, assignee_id = ?, assignee_name = ?, labels = ?, title = ?, updated_at = ?, follow_up_hours = ? WHERE id = ?',
  ).bind(body.status, assigneeId, assignedName, JSON.stringify([...new Set(labels.map(label => label.trim().toLowerCase()))]),
    cleanText(title), now, body.followUpHours ?? row.follow_up_hours, id),
    env.COMMUNITY_DB.prepare(`INSERT INTO website_access_audit(id,actor_id,actor_role,action,target,details,created_at)
      SELECT ?,?,?,'staff.ticket_updated',?,'{}',? WHERE changes()=1`)
      .bind(crypto.randomUUID(), user.id, (await resolveAccess(user.id, env)).role, id, now),
    env.COMMUNITY_DB.prepare(`INSERT INTO staff_presence(member_id,last_online,last_did,last_activity_at)
      SELECT ?,?,?,? WHERE changes()=1
      ON CONFLICT(member_id) DO UPDATE SET last_online=excluded.last_online,last_did=excluded.last_did,last_activity_at=excluded.last_activity_at`)
      .bind(user.id, now, `${body.status === 'closed' ? 'Closed' : 'Updated'} ${activityCustomerName(row.owner_name)}'s ticket`, now),
    ...ticketClosureStatements(env.COMMUNITY_DB, {
      ticketId: id, staffId: user.id, now,
      eligibleAtRequest: closingNow && row.assignee_id === user.id,
    })])
  const result = results[0]
  return result.meta?.changes === 0 ? json(request, { error: 'Ticket not found' }, 404, deps.respond) : json(request, { ok: true }, 200, deps.respond)
}

async function editCustomerTicket(request, env, user, deps, id) {
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_tickets WHERE id = ?').bind(id).first()
  if (!row || row.owner_id !== user.id) return json(request, { error: 'Ticket not found' }, 404, deps.respond)
  if (row.status === 'closed') return json(request, { error: 'Ask staff to reopen this ticket before editing it' }, 409, deps.respond)
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (parsed.value?.assigneeId !== undefined || parsed.value?.labels !== undefined || parsed.value?.status !== undefined) {
    return json(request, { error: 'Only staff can change ticket routing' }, 403, deps.respond)
  }
  if (!validText(parsed.value?.title, 3, 160) || !validText(parsed.value?.body, 5, 8000)) {
    return json(request, { error: 'Title must be 3–160 characters and details 5–8000 characters' }, 400, deps.respond)
  }
  const title = cleanText(parsed.value.title)
  const body = cleanText(parsed.value.body)
  const now = new Date().toISOString()
  const result = await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare("UPDATE community_tickets SET title = ?, body = ?, updated_at = ? WHERE id = ? AND status != 'closed'")
      .bind(title, body, now, id),
    env.COMMUNITY_DB.prepare(
      `UPDATE community_issues SET title = ?, body = ?, updated_at = ?
       WHERE id = ? AND owner_id = ? AND published = 0
       AND EXISTS (SELECT 1 FROM community_tickets WHERE id = ? AND status != 'closed')`,
    ).bind(title, body, now, id, user.id, id),
  ])
  return result[0].meta?.changes
    ? json(request, { ok: true }, 200, deps.respond)
    : json(request, { error: 'This ticket was closed before your edit could be saved' }, 409, deps.respond)
}

async function staffIssues(request, env, url, deps) {
  const page = parsePage(url)
  const result = await paginate(
    env.COMMUNITY_DB,
    'SELECT COUNT(*) AS total FROM community_issues',
    'SELECT * FROM community_issues ORDER BY updated_at DESC LIMIT ? OFFSET ?',
    [], page,
  )
  return json(request, { ...result, items: result.items.map(issueView) }, 200, deps.respond)
}

async function saveIssue(request, env, deps, id = crypto.randomUUID()) {
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const body = parsed.value ?? {}
  if (!validText(body.title, 3, 160) || !validText(body.body, 5, 8000) ||
      !['open', 'investigating', 'resolved'].includes(body.status) || typeof body.published !== 'boolean' ||
      (body.productId != null && !validText(body.productId, 1, 100))) {
    return json(request, { error: 'Invalid issue' }, 400, deps.respond)
  }
  const now = new Date().toISOString()
  const productId = body.productId ? cleanText(body.productId) : null
  if (request.method === 'POST') {
    await env.COMMUNITY_DB.prepare(
      `INSERT INTO community_issues (id, owner_id, title, body, product_id, status, published, created_at, updated_at)
       VALUES (?, '', ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, cleanText(body.title), cleanText(body.body), productId, body.status, +body.published, now, now).run()
  } else {
    const statements = []
    if (body.published) {
      statements.push(env.COMMUNITY_DB.prepare(
        `INSERT INTO community_notifications (id,recipient_id,title,body,kind,product_id,audience,link,created_at)
         SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(2)) || '-' || hex(randomblob(6))),
           s.user_id,?,'A published issue you follow has been updated.','issue',?,'user','/known-issues?channel=known-issues',?
         FROM community_issue_subscriptions s JOIN community_issues i ON i.id = s.issue_id
         WHERE i.id = ? AND i.published = 1 AND
           (i.title != ? OR i.body != ? OR i.status != ? OR COALESCE(i.product_id,'') != COALESCE(?,''))`,
      ).bind(body.status === 'resolved' ? 'An issue you follow was resolved' : 'An issue you follow was updated',
        productId, now, id, cleanText(body.title), cleanText(body.body), body.status, productId))
    }
    statements.push(env.COMMUNITY_DB.prepare(
      'UPDATE community_issues SET title = ?, body = ?, product_id = ?, status = ?, published = ?, updated_at = ? WHERE id = ?',
    ).bind(cleanText(body.title), cleanText(body.body), productId, body.status, +body.published, now, id))
    const results = await env.COMMUNITY_DB.batch(statements)
    const result = results[results.length - 1]
    if (result.meta?.changes === 0) return json(request, { error: 'Issue not found' }, 404, deps.respond)
  }
  const issue = { id, title: cleanText(body.title), body: cleanText(body.body), product_id: productId, status: body.status, created_at: now, updated_at: now }
  return request.method === 'POST'
    ? json(request, { issue: issueView(issue) }, 201, deps.respond)
    : json(request, { ok: true }, 200, deps.respond)
}

async function statusResponse(request, env, deps) {
  const statuses = await env.COMMUNITY_DB.prepare('SELECT * FROM community_service_status').all()
  const rows = new Map((statuses.results ?? []).map(row => [row.service_id, row]))
  const services = SERVICES.map(service => {
    const row = rows.get(service.id)
    const automaticStatus = row?.automatic_status ?? 'unknown'
    return {
      ...service,
      status: row?.override_status ?? automaticStatus,
      automaticStatus,
      overrideStatus: row?.override_status ?? null,
      message: row?.override_status ? row.override_message : '',
      checkedAt: row?.checked_at ?? null,
    }
  })
  return json(request, { services, intervalMinutes: 5 }, 200, deps.respond)
}

async function updateStatus(request, env, deps, id) {
  if (!SERVICES.some(service => service.id === id)) return json(request, { error: 'Unknown service' }, 404, deps.respond)
  const parsed = await bodyJson(request, 2000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const { status, message = '' } = parsed.value ?? {}
  if (status !== 'auto' && !STATUS_VALUES.has(status)) return json(request, { error: 'Invalid service status' }, 400, deps.respond)
  if (!validText(message, 0, 500)) return json(request, { error: 'Status message must be at most 500 characters' }, 400, deps.respond)
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO community_service_status (service_id, automatic_status, override_status, override_message, checked_at)
     VALUES (?, 'unknown', ?, ?, NULL)
     ON CONFLICT(service_id) DO UPDATE SET override_status = excluded.override_status, override_message = excluded.override_message`,
  ).bind(id, status === 'auto' ? null : status, status === 'auto' ? '' : cleanText(message)).run()
  return json(request, { ok: true }, 200, deps.respond)
}

async function checkedStatus(url, options = {}) {
  const response = await fetch(url, { redirect: options.redirect ?? 'follow', signal: AbortSignal.timeout(6000), ...options })
  const expectedAuthFailure = options.builtbybit && response.status === 401
  const missingAuthHeader = options.builtbybit && response.status === 400
  if (options.builtbybit && response.status === 429) return 'degraded'
  if (!expectedAuthFailure && !missingAuthHeader && (response.status < 200 || response.status >= 400)) return 'outage'
  if (options.discord) {
    const location = response.headers.get('location')
    if (response.status !== 302 || !location) return 'degraded'
    try {
      const target = new URL(location)
      return target.origin === 'https://discord.com' && target.pathname === '/oauth2/authorize' ? 'operational' : 'degraded'
    } catch { return 'degraded' }
  }
  const pathname = new URL(url).pathname
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
  const reader = response.body?.getReader()
  if (!reader) return 'degraded'
  if (pathname === '/' && !options.builtbybit) {
    if (!contentType.includes('text/html')) {
      await reader.cancel()
      return 'degraded'
    }
    while (true) {
      const { done, value } = await reader.read()
      if (done) return 'degraded'
      if (value.byteLength) {
        await reader.cancel()
        return 'operational'
      }
    }
  }
  let bytes = 0
  const chunks = []
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 16000) {
      await reader.cancel()
      return 'degraded'
    }
    chunks.push(value)
  }
  if (pathname === '/v1/admin/products' || options.builtbybit) {
    if (!contentType.includes('json')) return 'degraded'
    try {
      const length = chunks.reduce((total, chunk) => total + chunk.length, 0)
      const body = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length }
      const payload = JSON.parse(new TextDecoder().decode(body))
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return 'degraded'
      if (missingAuthHeader) return payload.error?.code === 'HeaderMissingError' ? 'operational' : 'outage'
      if (options.builtbybit && (!expectedAuthFailure || !(payload.error || payload.errors || payload.result === 'error'))) return 'degraded'
    } catch { return 'degraded' }
  }
  return 'operational'
}

export async function runCommunityChecks(env) {
  try { await runCommunityExpansionChecks(env) } catch { console.error('Community expansion checks failed') }
  try { await runProductChecks(env) } catch { console.error('Product checks failed') }
  try { await runCouponChecks(env) } catch { console.error('Coupon checks failed') }
  if (env.COMMUNITY_DB && env.DISCORD_BUG_REPORT_WEBHOOK) {
    await env.COMMUNITY_DB.prepare(
      `UPDATE community_ticket_alerts SET state = 'failed', last_error = 'Previous delivery status is unknown. Check Discord before retrying.'
       WHERE state = 'sending' AND attempts >= 5 AND updated_at < ?`,
    ).bind(new Date(Date.now() - 5 * 60000).toISOString()).run()
    const pending = await env.COMMUNITY_DB.prepare(
      "SELECT ticket_id FROM community_ticket_alerts WHERE state IN ('pending', 'sending') AND attempts < 5 ORDER BY updated_at LIMIT 20",
    ).all()
    for (const alert of pending.results ?? []) await deliverTicketAlert(env, alert.ticket_id)
  }
  if (!env.COMMUNITY_DB) throw new Error('COMMUNITY_DB is not configured')
  const results = {}
  try { results.website = await checkedStatus('https://lumenstudio.fyi/', { headers: { Accept: 'text/html' } }) }
  catch { results.website = 'outage' }
  try {
    results.discord = await checkedStatus('https://lumen-docs-assistant.lumennetwork0.workers.dev/auth/login', {
      redirect: 'manual', discord: true,
    })
  } catch { results.discord = 'outage' }
  try {
    results.builtbybit = await checkedStatus('https://api.builtbybit.com/v2/members/self', {
      builtbybit: true, redirect: 'manual', headers: { Accept: 'application/json' },
    })
  } catch { results.builtbybit = 'outage' }
  if (!env.LICENSE_API_URL || !env.LICENSE_ADMIN_API_TOKEN) {
    results.licensing = 'unknown'
  } else {
    try {
      const base = new URL(env.LICENSE_API_URL)
      if (base.protocol !== 'https:' || base.username || base.password) throw new Error('invalid')
      results.licensing = await checkedStatus(new URL('/v1/admin/products?limit=1', base), {
        headers: { Authorization: `Bearer ${env.LICENSE_ADMIN_API_TOKEN}`, Accept: 'application/json' },
      })
    } catch { results.licensing = 'outage' }
  }
  const checkedAt = new Date().toISOString()
  for (const service of SERVICES) {
    await env.COMMUNITY_DB.prepare(
      `INSERT INTO community_service_status (service_id, automatic_status, checked_at)
       VALUES (?, ?, ?)
       ON CONFLICT(service_id) DO UPDATE SET automatic_status = excluded.automatic_status, checked_at = excluded.checked_at`,
    ).bind(service.id, results[service.id], checkedAt).run()
  }
  return { services: results, checkedAt }
}

const FORUM_CHANNELS = new Set(['announcements', 'general', 'help', 'bugs', 'suggestions', 'showcase'])
const FORUM_STATUSES = new Set(['open', 'answered', 'resolved'])
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

function threadView(row, staff = false, viewerId = null) {
  return {
    id: row.id,
    channel: row.channel,
    title: row.title,
    body: row.body,
    productId: row.product_id,
    status: row.status,
    pinned: Boolean(row.pinned),
    locked: Boolean(row.locked),
    replyCount: Number(row.reply_count ?? 0),
    author: { name: row.author_name, staff: Boolean(row.author_staff) },
    mine: Boolean(viewerId && row.author_id === viewerId),
    createdAt: row.created_at,
    lastActivityAt: row.last_activity_at,
    ...(staff ? { hidden: Boolean(row.hidden) } : {}),
  }
}

function postView(row, staff = false) {
  return {
    id: row.id,
    body: row.body,
    authorName: row.author_name,
    staff: Boolean(row.staff),
    createdAt: row.created_at,
    ...(staff ? { hidden: Boolean(row.hidden) } : {}),
  }
}

async function forumList(request, env, url, deps, staff, viewerId, canAnnounce = false) {
  const page = parsePage(url)
  const filters = staff ? [] : ['hidden = 0']
  const values = []
  const channel = url.searchParams.get('channel')
  if (channel && channel !== 'all') {
    if (!FORUM_CHANNELS.has(channel)) return json(request, { error: 'Unknown channel' }, 400, deps.respond)
    filters.push('channel = ?')
    values.push(channel)
  }
  const status = url.searchParams.get('status')
  if (status && status !== 'all') {
    if (!FORUM_STATUSES.has(status)) return json(request, { error: 'Unknown status' }, 400, deps.respond)
    filters.push('status = ?')
    values.push(status)
  }
  const query = (url.searchParams.get('q') ?? '').trim().slice(0, 100)
  if (query) {
    const pattern = `%${query.replace(/[\\%_]/g, match => `\\${match}`)}%`
    filters.push("(title LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\' OR product_id LIKE ? ESCAPE '\\')")
    values.push(pattern, pattern, pattern)
  }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  const result = await paginate(
    env.COMMUNITY_DB,
    `SELECT COUNT(*) AS total FROM community_threads ${where}`,
    `SELECT * FROM community_threads ${where} ORDER BY pinned DESC, last_activity_at DESC LIMIT ? OFFSET ?`,
    values,
    page,
  )
  const profiles = await messageProfiles(env.COMMUNITY_DB, result.items.map(row => row.author_id), env)
  return json(request, {
    ...result, items: result.items.map(row => ({ ...threadView(row, staff, viewerId), profile: profiles.get(row.author_id) || null })), viewer: { signedIn: Boolean(viewerId), staff, canAnnounce },
  }, 200, deps.respond)
}

async function forumThread(request, env, deps, id, staff, viewerId, canAnnounce = false) {
  const row = await env.COMMUNITY_DB.prepare('SELECT * FROM community_threads WHERE id = ?').bind(id).first()
  if (!row || (row.hidden && !staff)) return json(request, { error: 'Thread not found' }, 404, deps.respond)
  const posts = await env.COMMUNITY_DB.prepare(
    `SELECT * FROM community_thread_posts WHERE thread_id = ? ${staff ? '' : 'AND hidden = 0'} ORDER BY created_at ASC LIMIT 500`,
  ).bind(id).all()
  const profiles = await messageProfiles(env.COMMUNITY_DB, [row.author_id, ...(posts.results || []).map(post => post.author_id)], env)
  return json(request, {
    thread: { ...threadView(row, staff, viewerId), profile: profiles.get(row.author_id) || null },
    posts: (posts.results ?? []).map(post => ({ ...postView(post, staff), profile: profiles.get(post.author_id) || null })),
    viewer: { signedIn: Boolean(viewerId), staff, canAnnounce },
  }, 200, deps.respond)
}

async function createThread(request, env, user, access, deps) {
  const canModerate = hasPermission(access, 'dashboard.view') && hasPermission(access, 'forum.moderate')
  const { settings } = await siteSettings(env)
  if (!settings.forumOpen && !canModerate) return json(request, { error: settings.forumClosedMessage }, 503, deps.respond)
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const input = parsed.value ?? {}
  if (!FORUM_CHANNELS.has(input.channel)) return json(request, { error: 'Choose a valid channel' }, 400, deps.respond)
  if (input.channel === 'announcements' && !(hasPermission(access, 'dashboard.view') && hasPermission(access, 'forum.announce'))) {
    return json(request, { error: 'Only staff can post announcements' }, 403, deps.respond)
  }
  if (!validText(input.title, 3, 160) || !validText(input.body, 2, 8000) ||
      (input.productId != null && input.productId !== '' && !validText(input.productId, 1, 100))) {
    return json(request, { error: 'Title must be 3–160 characters and the message 2–8000 characters' }, 400, deps.respond)
  }
  const now = new Date().toISOString()
  const row = {
    id: crypto.randomUUID(), channel: input.channel, author_id: user.id, author_name: user.globalName || user.username,
    author_staff: hasPermission(access, 'dashboard.view') ? 1 : 0, title: cleanText(input.title), body: cleanText(input.body),
    product_id: input.productId ? cleanText(input.productId) : null, status: 'open', pinned: 0, locked: 0, hidden: 0,
    reply_count: 0, created_at: now, updated_at: now, last_activity_at: now,
  }
  await env.COMMUNITY_DB.prepare(
    `INSERT INTO community_threads
      (id, channel, author_id, author_name, author_staff, title, body, product_id, created_at, updated_at, last_activity_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(row.id, row.channel, row.author_id, row.author_name, row.author_staff, row.title, row.body, row.product_id, now, now, now).run()
  return json(request, { thread: threadView(row, canModerate, user.id) }, 201, deps.respond)
}

async function createPost(request, env, user, access, deps, id) {
  const canModerate = hasPermission(access, 'dashboard.view') && hasPermission(access, 'forum.moderate')
  const { settings } = await siteSettings(env)
  if (!settings.forumOpen && !canModerate) return json(request, { error: settings.forumClosedMessage }, 503, deps.respond)
  const parsed = await bodyJson(request)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (!validText(parsed.value?.body, 1, 4000)) {
    return json(request, { error: 'Replies must be 1–4000 characters' }, 400, deps.respond)
  }
  const thread = await env.COMMUNITY_DB.prepare('SELECT * FROM community_threads WHERE id = ?').bind(id).first()
  if (!thread || (thread.hidden && !canModerate)) return json(request, { error: 'Thread not found' }, 404, deps.respond)
  if (thread.locked && !canModerate) return json(request, { error: 'This thread is locked' }, 409, deps.respond)
  const now = new Date().toISOString()
  const post = {
    id: crypto.randomUUID(), author_name: user.globalName || user.username, staff: hasPermission(access, 'dashboard.view') ? 1 : 0,
    body: cleanText(parsed.value.body), hidden: 0, created_at: now,
  }
  await env.COMMUNITY_DB.batch([
    env.COMMUNITY_DB.prepare(
      `INSERT INTO community_thread_posts (id, thread_id, author_id, author_name, staff, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(post.id, id, user.id, post.author_name, post.staff, post.body, now),
    env.COMMUNITY_DB.prepare(
      `UPDATE community_threads SET reply_count = reply_count + 1, last_activity_at = ?, updated_at = ?,
       status = CASE WHEN ? = 1 AND status = 'open' THEN 'answered' ELSE status END WHERE id = ?`,
    ).bind(now, now, post.staff, id),
  ])
  return json(request, { post: postView(post, canModerate) }, 201, deps.respond)
}

async function updateOwnThread(request, env, user, deps, id) {
  const parsed = await bodyJson(request, 2000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (!['open', 'resolved'].includes(parsed.value?.status)) {
    return json(request, { error: 'You can mark your thread open or resolved' }, 400, deps.respond)
  }
  const result = await env.COMMUNITY_DB.prepare(
    'UPDATE community_threads SET status = ?, updated_at = ? WHERE id = ? AND author_id = ? AND hidden = 0',
  ).bind(parsed.value.status, new Date().toISOString(), id, user.id).run()
  if (!result.meta?.changes) return json(request, { error: 'Thread not found' }, 404, deps.respond)
  return json(request, { ok: true }, 200, deps.respond)
}

async function moderateThread(request, env, deps, id, access) {
  const parsed = await bodyJson(request, 2000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  const input = parsed.value ?? {}
  const sets = []
  const values = []
  for (const key of ['pinned', 'locked', 'hidden']) {
    if (input[key] === undefined) continue
    if (typeof input[key] !== 'boolean') return json(request, { error: `${key} must be true or false` }, 400, deps.respond)
    sets.push(`${key} = ?`)
    values.push(input[key] ? 1 : 0)
  }
  if (input.status !== undefined) {
    if (!FORUM_STATUSES.has(input.status)) return json(request, { error: 'Choose a valid status' }, 400, deps.respond)
    sets.push('status = ?')
    values.push(input.status)
  }
  if (input.channel !== undefined) {
    if (input.channel === 'announcements' && !hasPermission(access, 'forum.announce')) {
      return json(request, { error: 'Permission required: forum.announce' }, 403, deps.respond)
    }
    if (!FORUM_CHANNELS.has(input.channel)) return json(request, { error: 'Choose a valid channel' }, 400, deps.respond)
    sets.push('channel = ?')
    values.push(input.channel)
  }
  if (!sets.length) return json(request, { error: 'Nothing to update' }, 400, deps.respond)
  const result = await env.COMMUNITY_DB.prepare(
    `UPDATE community_threads SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`,
  ).bind(...values, new Date().toISOString(), id).run()
  if (!result.meta?.changes) return json(request, { error: 'Thread not found' }, 404, deps.respond)
  return json(request, { ok: true }, 200, deps.respond)
}

async function moderatePost(request, env, deps, id) {
  const parsed = await bodyJson(request, 2000)
  if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
  if (typeof parsed.value?.hidden !== 'boolean') return json(request, { error: 'hidden must be true or false' }, 400, deps.respond)
  const post = await env.COMMUNITY_DB.prepare('SELECT thread_id, hidden FROM community_thread_posts WHERE id = ?').bind(id).first()
  if (!post) return json(request, { error: 'Post not found' }, 404, deps.respond)
  if (Boolean(post.hidden) !== parsed.value.hidden) {
    await env.COMMUNITY_DB.batch([
      env.COMMUNITY_DB.prepare('UPDATE community_thread_posts SET hidden = ? WHERE id = ?').bind(parsed.value.hidden ? 1 : 0, id),
      env.COMMUNITY_DB.prepare('UPDATE community_threads SET reply_count = MAX(0, reply_count + ?) WHERE id = ?')
        .bind(parsed.value.hidden ? -1 : 1, post.thread_id),
    ])
  }
  return json(request, { ok: true }, 200, deps.respond)
}

export async function handleCommunity(request, env, origin, path, deps) {
  const legacyAlias = path === '/bug-report' || path === '/reports'
  if (!path.startsWith('/community') && !legacyAlias) return null
  if (legacyAlias && request.method !== 'POST') {
    return json(request, { error: 'Method not allowed' }, 405, deps.respond)
  }
  const url = new URL(request.url)
  const suffix = legacyAlias ? path : path.slice('/community'.length) || '/'
  const threadMatch = suffix.match(new RegExp(`^/forum/(${UUID})$`, 'i'))
  const isPublic = !legacyAlias && request.method === 'GET' &&
    (['/status', '/issues', '/forum', '/incidents', '/updates'].includes(suffix) || Boolean(threadMatch))
  if (isPublic) {
    const authorization = request.headers.get('Authorization') || ''
    const viewer = authorization.startsWith('Bearer ') ? await deps.verifyLoginToken(authorization.slice(7), env) : null
    const viewerAccess = viewer ? await resolveAccess(viewer.id, env) : null
    const viewerStaff = Boolean(viewerAccess && hasPermission(viewerAccess, 'dashboard.view') && hasPermission(viewerAccess, 'forum.moderate'))
    const canAnnounce = Boolean(viewerAccess && hasPermission(viewerAccess, 'dashboard.view') && hasPermission(viewerAccess, 'forum.announce'))
    const dbFailure = await requireDb(request, env, deps, viewerStaff)
    if (dbFailure) return dbFailure
    try {
      if (suffix === '/incidents' || suffix === '/updates') return await expansionRoute(
        request, env, suffix, viewer, viewerAccess, deps, { json, bodyJson, paginate, parsePage, validText, ticketView, notificationView },
      )
      if (suffix === '/forum') return await forumList(request, env, url, deps, viewerStaff, viewer?.id, canAnnounce)
      if (threadMatch) return await forumThread(request, env, deps, threadMatch[1], viewerStaff, viewer?.id, canAnnounce)
      return suffix === '/status' ? await statusResponse(request, env, deps) : await issueList(request, env, url, deps)
    } catch {
      return json(request, { error: 'The community database is temporarily unavailable' }, 503, deps.respond)
    }
  }

  const staffPath = suffix.startsWith('/staff/')
  const auth = await session(request, env, deps, staffPath)
  if (auth.response) return auth.response
  const { user, role, access } = auth
  const memberPermission = request.method === 'POST'
    ? suffix === '/issues' ? 'support.create'
      : suffix === '/forum' || /^\/forum\/[^/]+\/replies$/.test(suffix) ? 'forum.post'
        : suffix === '/trials' ? 'trials.request' : null
    : null
  if (memberPermission && !hasPermission(access, memberPermission)) {
    return json(request, { error: `Permission required: ${memberPermission}` }, 403, deps.respond)
  }
  const dbFailure = await requireDb(request, env, deps, Boolean(role))
  if (dbFailure) return dbFailure
  const privateResponse = await limit(request, env, user, deps, Boolean(role))
  if (privateResponse) return privateResponse
  if (staffPath) {
    const permission = suffix === '/staff/members' || suffix === '/staff/tickets' && request.method === 'GET' ? 'tickets.view'
      : suffix === '/staff/progression' ? 'tickets.view'
      : /^\/staff\/tickets\/[^/]+\/alert$/.test(suffix) ? 'tickets.alerts'
        : /^\/staff\/tickets\/[0-9a-f-]{36}\/escalation$/i.test(suffix) ? 'tickets.escalate'
        : suffix.startsWith('/staff/tickets/') ? 'tickets.manage'
          : suffix.startsWith('/staff/issues') ? 'issues.manage'
            : suffix.startsWith('/staff/forum/') ? 'forum.moderate'
              : suffix.startsWith('/staff/notifications') || suffix.startsWith('/staff/scheduled') ? 'notifications.manage'
                : suffix.startsWith('/staff/trials') ? 'licenses.grant'
                : suffix.startsWith('/staff/status/') ? 'status.manage' : null
    if (!permission) return json(request, { error: 'Staff route not found' }, 404, deps.respond)
    if (!hasPermission(access, permission)) return json(request, { error: `Permission required: ${permission}` }, 403, deps.respond)
  }

  try {
    deps = { ...deps, ticketEstimates: await ticketWaitEstimates(env.COMMUNITY_DB) }
    const serializedTicket = (row, staff = false) => ticketView(row, staff, deps.ticketEstimates)
    const expansion = await expansionRoute(request, env, suffix, user, access, deps,
      { json, bodyJson, paginate, parsePage, validText, ticketView: serializedTicket, notificationView })
    if (expansion) return expansion
    if (legacyAlias) {
      const parsed = await bodyJson(request, 8000)
      if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
      const legacy = parsed.value ?? {}
      const type = legacyAlias && path === '/bug-report' ? 'bug' : legacy.type ?? 'bug'
      if (!['bug', 'compatibility', 'feature'].includes(type)) {
        return json(request, { error: 'Choose a valid report type' }, 400, deps.respond)
      }
      const plugin = typeof legacy.plugin === 'string' ? legacy.plugin.trim() : ''
      const serverSoftware = typeof legacy.serverSoftware === 'string' ? legacy.serverSoftware.trim() : ''
      const minecraftVersion = typeof legacy.version === 'string'
        ? legacy.version.trim()
        : typeof legacy.minecraftVersion === 'string' ? legacy.minecraftVersion.trim() : ''
      const description = typeof legacy.description === 'string'
        ? legacy.description.trim()
        : typeof legacy.body === 'string' ? legacy.body.trim() : ''
      const title = type === 'feature'
        ? (typeof legacy.title === 'string' ? legacy.title.trim() : '')
        : (typeof legacy.title === 'string' && legacy.title.trim()
          ? legacy.title.trim()
          : `${type === 'compatibility' ? 'Compatibility report' : 'Bug report'}${plugin ? `: ${plugin}` : ''}`)
      const status = typeof legacy.status === 'string' ? legacy.status.trim() : ''
      const suppliedProductId = typeof legacy.productId === 'string' ? legacy.productId.trim() : ''
      if (type !== 'feature' && !plugin) {
        return json(request, { error: 'A plugin is required' }, 400, deps.respond)
      }
      if (type !== 'feature' && (!serverSoftware || !minecraftVersion)) {
        return json(request, { error: 'Server software and Minecraft version are required' }, 400, deps.respond)
      }
      if (type === 'compatibility' && !['untested', 'broken', 'partial', 'working'].includes(status)) {
        return json(request, { error: 'Choose a valid compatibility status' }, 400, deps.respond)
      }
      if (!description || (type === 'feature' && !title)) {
        return json(request, { error: 'A title and description are required' }, 400, deps.respond)
      }
      const details = [
        `Product: ${plugin || suppliedProductId || 'Not specified'}`,
        serverSoftware ? `Server software: ${serverSoftware}` : '',
        minecraftVersion ? `Minecraft version: ${minecraftVersion}` : '',
        status ? `Compatibility result: ${status}` : '',
        typeof legacy.consoleLog === 'string' && legacy.consoleLog.trim()
          ? `Console log:\n${legacy.consoleLog.trim().slice(0, 2000)}` : '',
        `Details:\n${description}`,
      ].filter(Boolean).join('\n\n')
      const ticket = await createTicket(request, env, user, deps, {
        type,
        title,
        body: details.slice(0, 8000),
        productId: suppliedProductId || plugin || undefined,
        serverSoftware: serverSoftware || undefined,
        minecraftVersion: minecraftVersion || undefined,
      })
      return ticket instanceof Response ? ticket : json(request, { ticket }, 201, deps.respond)
    }

    if (suffix === '/tickets' && request.method === 'GET') return await tickets(request, env, url, user, deps)
    if (suffix === '/tickets' && request.method === 'POST') {
      const parsed = await bodyJson(request)
      if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
      const ticket = await createTicket(request, env, user, deps, parsed.value)
      return ticket instanceof Response ? ticket : json(request, { ticket }, 201, deps.respond)
    }
    if (suffix === '/issues' && request.method === 'POST') {
      const { settings } = await siteSettings(env)
      if (!settings.supportOpen && !hasPermission(access, 'tickets.manage')) {
        return json(request, { error: settings.supportClosedMessage, code: 'SUPPORT_PAUSED' }, 503, deps.respond)
      }
      const parsed = await bodyJson(request)
      if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
      const issue = parsed.value ?? {}
      if (!validText(issue.title, 3, 160) || !validText(issue.body, 5, 8000) ||
          (issue.productId != null && !validText(issue.productId, 1, 100))) {
        return json(request, { error: 'Invalid issue submission' }, 400, deps.respond)
      }
      const now = new Date().toISOString()
      const submissionId = crypto.randomUUID()
      const productId = issue.productId ? cleanText(issue.productId) : null
      await env.COMMUNITY_DB.batch([
        env.COMMUNITY_DB.prepare(
          `INSERT INTO community_tickets
            (id, owner_id, owner_name, type, title, body, product_id, status, created_at, updated_at)
           VALUES (?, ?, ?, 'bug', ?, ?, ?, 'open', ?, ?)`,
        ).bind(
          submissionId, user.id, user.globalName || user.username, cleanText(issue.title),
          cleanText(issue.body), productId, now, now,
        ),
        env.COMMUNITY_DB.prepare(
        `INSERT INTO community_issues (id, owner_id, title, body, product_id, status, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'open', 0, ?, ?)`,
        ).bind(submissionId, user.id, cleanText(issue.title), cleanText(issue.body), productId, now, now),
        alertStatement(env, submissionId, now),
      ])
      const alertDelivery = await deliverTicketAlert(env, submissionId)
      return json(request, { submissionId, ...(role ? { alertDelivery } : {}), message: 'Your report was submitted for staff review.' }, 201, deps.respond)
    }
    let match = suffix.match(/^\/tickets\/([0-9a-f-]{36})(?:\/(replies))?$/i)
    if (match) {
      if (request.method === 'GET' && !match[2]) return ticketDetail(request, env, user, deps, match[1], hasPermission(access, 'tickets.view'))
      if (request.method === 'PUT' && !match[2]) return editCustomerTicket(request, env, user, deps, match[1])
      if (request.method === 'POST' && match[2]) return addReply(request, env, user, deps, match[1], hasPermission(access, 'tickets.view') && hasPermission(access, 'tickets.reply'))
    }
    match = suffix.match(/^\/tickets\/([0-9a-f-]{36})\/commission-pay$/i)
    if (match && request.method === 'POST') {
      const siteOrigin = (env.ALLOWED_ORIGIN || 'https://lumenstudio.fyi').replace(/\/$/, '')
      const result = await createCommissionCheckout(env, { ticketId: match[1], ownerId: user.id, origin: siteOrigin })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, { url: result.url }, 200, deps.respond)
    }
    match = suffix.match(/^\/tickets\/([0-9a-f-]{36})\/commission-delivery$/i)
    if (match && request.method === 'GET') {
      const result = await streamCommissionDelivery(env, { ticketId: match[1], requesterId: user.id, isStaff: hasPermission(access, 'tickets.view') })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return new Response(result.body, { headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Content-Length': String(result.size),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length',
        Vary: 'Origin',
      } })
    }
    if (suffix === '/preferences' && ['GET', 'PUT'].includes(request.method)) return preferences(request, env, user, deps)
    if (suffix === '/notifications' && request.method === 'GET') return notifications(request, env, url, user, deps, false)
    if (suffix === '/notifications/read-all' && request.method === 'POST') return markAllRead(request, env, user, deps)
    match = suffix.match(/^\/notifications\/([a-z0-9:_-]{1,160})\/read$/i)
    if (match && request.method === 'POST') return markRead(request, env, user, deps, match[1])
    if (suffix === '/staff/tickets' && request.method === 'GET') return staffTickets(request, env, url, deps)
    if (suffix === '/staff/members' && request.method === 'GET') return json(request, {
      currentStaffId: user.id,
      members: (await deps.getStaffMembers(env)).map(member => ({
        ...member, name: member.id === user.id ? user.globalName || user.username : member.name,
      })),
    }, 200, deps.respond)
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/alert$/i)
    if (match && request.method === 'POST') {
      const existing = await env.COMMUNITY_DB.prepare(
        'SELECT state FROM community_ticket_alerts WHERE ticket_id = ?',
      ).bind(match[1]).first()
      if (!existing) return json(request, { error: 'Ticket alert not found' }, 404, deps.respond)
      if (existing.state === 'sent' || existing.state === 'sending') {
        return json(request, { error: 'This alert has already been sent or is being delivered' }, 409, deps.respond)
      }
      await env.COMMUNITY_DB.prepare(
        "UPDATE community_ticket_alerts SET state = 'pending', attempts = 0 WHERE ticket_id = ?",
      ).bind(match[1]).run()
      return json(request, { alertDelivery: await deliverTicketAlert(env, match[1]) }, 200, deps.respond)
    }
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})$/i)
    if (match && request.method === 'PUT') return updateStaffTicket(request, env, deps, match[1], user)
    if (match && request.method === 'DELETE') return deleteStaffTicket(request, env, deps, match[1], user)
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/commission-price$/i)
    if (match && request.method === 'POST') {
      const parsed = await bodyJson(request)
      if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
      const priceCents = Number(parsed.value?.priceCents)
      const result = await setCommissionPrice(env, { ticketId: match[1], priceCents, staffId: user.id })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, result, 200, deps.respond)
    }
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/commission-delivery\/start$/i)
    if (match && request.method === 'POST') {
      const parsed = await bodyJson(request)
      if (parsed.error) return json(request, { error: parsed.error }, parsed.status, deps.respond)
      const result = await startCommissionDelivery(env, {
        ticketId: match[1], filename: parsed.value?.filename, totalSize: Number(parsed.value?.totalSize), staffId: user.id,
      })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, result, 200, deps.respond)
    }
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/commission-delivery\/([0-9a-f-]{36})\/parts\/(\d+)$/i)
    if (match && request.method === 'PUT') {
      const bytes = new Uint8Array(await request.arrayBuffer())
      const result = await uploadCommissionDeliveryPart(env, {
        ticketId: match[1], uploadId: match[2], partNumber: Number(match[3]), bytes,
      })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, result, 200, deps.respond)
    }
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/commission-delivery\/([0-9a-f-]{36})\/complete$/i)
    if (match && request.method === 'POST') {
      const result = await completeCommissionDelivery(env, { ticketId: match[1], uploadId: match[2], staffId: user.id })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, result, 200, deps.respond)
    }
    match = suffix.match(/^\/staff\/tickets\/([0-9a-f-]{36})\/commission-delivery\/([0-9a-f-]{36})\/cancel$/i)
    if (match && request.method === 'POST') {
      const result = await cancelCommissionDelivery(env, { ticketId: match[1], uploadId: match[2] })
      if (result.error) return json(request, { error: result.error }, result.status, deps.respond)
      return json(request, result, 200, deps.respond)
    }
    if (suffix === '/staff/issues' && request.method === 'GET') return staffIssues(request, env, url, deps)
    if (suffix === '/staff/issues' && request.method === 'POST') return saveIssue(request, env, deps)
    match = suffix.match(/^\/staff\/issues\/([0-9a-f-]{36})$/i)
    if (match && request.method === 'PUT') return saveIssue(request, env, deps, match[1])
    if (suffix === '/forum' && request.method === 'POST') return createThread(request, env, user, access, deps)
    match = suffix.match(new RegExp(`^/forum/(${UUID})(?:/(posts))?$`, 'i'))
    if (match && request.method === 'POST' && match[2]) return createPost(request, env, user, access, deps, match[1])
    if (match && request.method === 'PUT' && !match[2]) return updateOwnThread(request, env, user, deps, match[1])
    match = suffix.match(new RegExp(`^/staff/forum/(${UUID})$`, 'i'))
    if (match && request.method === 'PUT') return moderateThread(request, env, deps, match[1], access)
    match = suffix.match(new RegExp(`^/staff/forum/posts/(${UUID})$`, 'i'))
    if (match && request.method === 'PUT') return moderatePost(request, env, deps, match[1])
    if (suffix === '/staff/notifications' && request.method === 'GET') return notifications(request, env, url, user, deps, true)
    if (suffix === '/staff/notifications' && request.method === 'POST') return createNotification(request, env, user, deps)
    match = suffix.match(/^\/staff\/status\/([a-z]+)$/)
    if (match && request.method === 'PUT') return updateStatus(request, env, deps, match[1])
    if (suffix === '/staff/status/check' && request.method === 'POST') {
      const result = await runCommunityChecks(env)
      return json(request, { ok: true, checkedAt: result.checkedAt }, 200, deps.respond)
    }
    return json(request, { error: 'Community route or method not found' }, 404, deps.respond)
  } catch (error) {
    console.error('Community request failed:', error)
    return json(request, { error: 'The community service is temporarily unavailable' }, 503, deps.respond)
  }
}
