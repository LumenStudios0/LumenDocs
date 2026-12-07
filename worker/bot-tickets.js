// Inbound sync routes called by LumenCentral (the Discord bot) - the reverse direction of
// worker/bot-dashboard.js, which is this Worker calling out to the bot. These create and update the
// website's own community_tickets so a Discord ticket channel and its website mirror stay one
// conversation: opening a /ticket creates a linked website ticket, every message in the channel
// lands in its reply thread, and closing the channel attaches the final transcript. The reverse push
// (a website reply posted into the Discord channel) lives in worker/community.js's addReply, which
// calls back into LumenCentral's control API using the existing BOT_API_URL/BOT_API_TOKEN secrets.
//
// Authenticated with its own secret (BOT_INBOUND_TOKEN) rather than the staff-session cookies the
// rest of this Worker uses - LumenCentral is a trusted server, not a signed-in browser.

import { ticketWaitEstimates } from './staff-operations.js'

const CATEGORY_TYPES = { general: 'support', license: 'license_support', commission: 'commission' }

function respond(payload, status) {
  return new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } })
}

function authorized(request, env) {
  if (!env.BOT_INBOUND_TOKEN) return false
  const header = request.headers.get('Authorization') || ''
  return header.startsWith('Bearer ') && header.slice(7) === env.BOT_INBOUND_TOKEN
}

export async function botTicketSync(request, env, path) {
  if (!authorized(request, env)) return respond({ error: 'Unauthorized' }, 401)
  if (!env.COMMUNITY_DB) return respond({ error: 'Website database is not configured' }, 503)

  // Read-only: the bot polls these to keep the Discord ticket panel's wait times current.
  if (path === '/bot/tickets/estimates') {
    if (request.method !== 'GET') return respond({ error: 'Method not allowed' }, 405)
    return respond({ estimates: await ticketWaitEstimates(env.COMMUNITY_DB) }, 200)
  }
  if (request.method !== 'POST') return respond({ error: 'Method not allowed' }, 405)

  let body
  try { body = await request.json() } catch { return respond({ error: 'Invalid JSON' }, 400) }

  if (path === '/bot/tickets/open') {
    const { discordChannelId, discordId, discordUsername, categoryKey, categoryLabel } = body || {}
    if (!/^\d{5,22}$/.test(String(discordChannelId || '')) || !/^\d{5,22}$/.test(String(discordId || ''))) {
      return respond({ error: 'discordChannelId and discordId must be Discord snowflakes' }, 400)
    }
    const now = new Date().toISOString()
    const id = crypto.randomUUID()
    const type = CATEGORY_TYPES[categoryKey] || 'support'
    await env.COMMUNITY_DB.prepare(
      `INSERT INTO community_tickets
        (id, owner_id, owner_name, type, title, body, status, discord_channel_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
    ).bind(id, discordId, discordUsername || discordId, type, `${categoryLabel || 'Discord'} ticket`,
      `Opened from the Lumen Discord server (#${categoryKey || 'general'}).`, discordChannelId, now, now).run()
    return respond({ ticketId: id }, 200)
  }

  const messageMatch = path.match(/^\/bot\/tickets\/([0-9a-f-]{36})\/messages$/)
  if (messageMatch) {
    const [, ticketId] = messageMatch
    const { authorId, authorName, staff, body: text } = body || {}
    if (typeof text !== 'string' || !text.trim()) return respond({ error: 'Message body is required' }, 400)
    const ticket = await env.COMMUNITY_DB.prepare('SELECT id, status FROM community_tickets WHERE id = ?').bind(ticketId).first()
    if (!ticket) return respond({ error: 'Ticket not found' }, 404)
    const now = new Date().toISOString()
    await env.COMMUNITY_DB.batch([
      env.COMMUNITY_DB.prepare(
        `INSERT INTO community_replies (id, ticket_id, author_id, author_name, staff, body, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), ticketId, authorId || 'discord', authorName || 'Discord', staff ? 1 : 0, text.trim().slice(0, 8000), now),
      env.COMMUNITY_DB.prepare(
        `UPDATE community_tickets SET updated_at = ?, status = CASE WHEN ? = 1 AND status = 'open' THEN 'answered' ELSE status END WHERE id = ?`,
      ).bind(now, staff ? 1 : 0, ticketId),
    ])
    return respond({ ok: true }, 200)
  }

  // Called when a ticket is deleted from the Discord channel; the website copy and its replies go too.
  const deleteMatch = path.match(/^\/bot\/tickets\/([0-9a-f-]{36})\/delete$/)
  if (deleteMatch) {
    const result = await env.COMMUNITY_DB.prepare('DELETE FROM community_tickets WHERE id = ?').bind(deleteMatch[1]).run()
    if (!result.meta?.changes) return respond({ error: 'Ticket not found' }, 404)
    return respond({ ok: true }, 200)
  }

  const closeMatch = path.match(/^\/bot\/tickets\/([0-9a-f-]{36})\/close$/)
  if (closeMatch) {
    const [, ticketId] = closeMatch
    const { transcript } = body || {}
    const now = new Date().toISOString()
    const result = await env.COMMUNITY_DB.prepare(
      `UPDATE community_tickets SET status = 'closed', transcript = ?, updated_at = ? WHERE id = ?`,
    ).bind(typeof transcript === 'string' ? transcript.slice(0, 500000) : null, now, ticketId).run()
    if (!result.meta?.changes) return respond({ error: 'Ticket not found' }, 404)
    return respond({ ok: true }, 200)
  }

  return respond({ error: 'Not found' }, 404)
}
