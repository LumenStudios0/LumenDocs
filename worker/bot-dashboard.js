// Staff-only proxy between the website's admin dashboard and LumenCentral's
// own control API (see lumencentral/src/api/server.js). Mirrors the shape of
// the existing licensing proxy in chat.js's adminApi(): this Worker holds
// BOT_API_TOKEN server-side and forwards requests with it, so the browser
// never sees the bot's API token. Permission checks (`bot.view` for reads,
// `bot.manage` for everything else) already ran in chat.js before this is
// called, via adminPermission() in access-control.js.

const PANELS = new Set(['rules', 'wiki', 'prices', 'tickets', 'applications'])

function botApiBase(env) {
  if (!env.BOT_API_URL || !env.BOT_API_TOKEN || !env.DISCORD_GUILD_ID) return null
  let base
  try {
    base = new URL(env.BOT_API_URL)
  } catch {
    return null
  }
  if (base.protocol !== 'https:' || base.username || base.password) return null
  return base
}

export async function forward(env, upstreamPath, { method = 'GET', body, actor } = {}) {
  const base = botApiBase(env)
  if (!base) return { error: 'The Discord bot dashboard is not configured (BOT_API_URL/BOT_API_TOKEN/DISCORD_GUILD_ID).', status: 503 }
  const upstream = new URL(upstreamPath, base)
  let response
  try {
    response = await fetch(upstream, {
      method,
      headers: {
        Authorization: `Bearer ${env.BOT_API_TOKEN}`,
        Accept: 'application/json',
        ...(actor ? { 'X-Admin-Actor': actor } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    })
  } catch (error) {
    console.error('Bot dashboard request failed:', error)
    return { error: 'Could not reach the Discord bot. Make sure it is running and reachable at BOT_API_URL.', status: 503 }
  }
  const text = await response.text()
  let payload
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    return { error: 'The bot returned an invalid response.', status: 502 }
  }
  return { payload, status: response.status }
}

async function readJsonBody(request, limit = 20000) {
  const text = await request.text()
  if (text.length > limit) return { error: { error: 'Request is too large' }, status: 413 }
  try {
    return { body: text ? JSON.parse(text) : {} }
  } catch {
    return { error: { error: 'Expected a JSON request' }, status: 400 }
  }
}

// Mirrors a website ticket reply into its linked Discord ticket channel (see worker/bot-tickets.js
// for the reverse direction). Fire-and-forget: a website reply must always save even if the bot is
// unreachable or the channel is already gone, so this never throws into addReply's caller.
export async function relayTicketMessage(env, discordChannelId, { authorId, authorName, staff, body }) {
  if (!env.DISCORD_GUILD_ID) return
  const result = await forward(env, `/guilds/${env.DISCORD_GUILD_ID}/tickets/${discordChannelId}/messages`, {
    method: 'POST', body: { authorId, authorName, staff, body },
  })
  if (result.error || !result.payload?.ok) console.error('Ticket message relay to Discord failed:', result.error || result.payload)
}

// Writes one row per successful dashboard change into the website audit log (action 'bot.change').
async function recordBotChange(env, user, access, method, sub, status) {
  if (!env.COMMUNITY_DB) return
  try {
    await env.COMMUNITY_DB.prepare(
      'INSERT INTO website_access_audit(id,actor_id,actor_role,action,target,details,created_at) VALUES (?,?,?,?,?,?,?)',
    ).bind(crypto.randomUUID(), user.id, access.role, 'bot.change', `${method} ${sub}`, JSON.stringify({ status }), new Date().toISOString()).run()
  } catch (error) {
    console.error('Bot dashboard audit write failed:', error)
  }
}

export async function botAdminApi(request, env, path, user, access, respond, origin) {
  const send = async (payload, status = 200) => {
    // Every successful change from this dashboard is recorded, so the Activity view shows who did what.
    if (request.method !== 'GET' && status < 400) await recordBotChange(env, user, access, request.method, sub, status)
    return respond(payload, status, origin)
  }
  const sub = path.slice('/admin/bot'.length) || '/'
  const guildId = env.DISCORD_GUILD_ID
  const actor = `${user.id}:${access.role}`

  if (sub === '/status' && request.method === 'GET') {
    const result = await forward(env, '/health')
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/config' && request.method === 'GET') {
    const result = await forward(env, `/guilds/${guildId}/config`)
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/config' && request.method === 'PATCH') {
    const parsed = await readJsonBody(request)
    if (parsed.error) return send(parsed.error, parsed.status)
    const result = await forward(env, `/guilds/${guildId}/config`, { method: 'PATCH', body: parsed.body, actor })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/channels' && request.method === 'GET') {
    const result = await forward(env, `/guilds/${guildId}/channels`)
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/roles' && request.method === 'GET') {
    const result = await forward(env, `/guilds/${guildId}/roles`)
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/activity' && request.method === 'GET') {
    if (!env.COMMUNITY_DB) return send({ error: 'Activity storage is unavailable' }, 503)
    const rows = await env.COMMUNITY_DB.prepare(
      "SELECT actor_id, actor_role, target, details, created_at FROM website_access_audit WHERE action = 'bot.change' ORDER BY created_at DESC LIMIT 100",
    ).all()
    return send({ items: rows.results ?? [] })
  }

  if (['/tickets', '/applications', '/giveaways', '/polls', '/stats'].includes(sub) && request.method === 'GET') {
    const result = await forward(env, `/guilds/${guildId}${sub}`)
    return send(result.payload ?? { error: result.error }, result.status)
  }

  const postMatch = sub.match(/^\/post\/([a-z]+)$/)
  if (postMatch && request.method === 'POST') {
    if (!PANELS.has(postMatch[1])) return send({ error: 'Unknown panel' }, 400)
    const parsed = await readJsonBody(request, 2000)
    if (parsed.error) return send(parsed.error, parsed.status)
    if (typeof parsed.body.channelId !== 'string' || !/^\d{5,22}$/.test(parsed.body.channelId)) {
      return send({ error: 'channelId must be a Discord channel ID' }, 400)
    }
    const result = await forward(env, `/guilds/${guildId}/post/${postMatch[1]}`, { method: 'POST', body: { channelId: parsed.body.channelId }, actor })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  const ticketDelete = sub.match(/^\/tickets\/(\d{5,22})\/delete$/)
  if (ticketDelete && request.method === 'POST') {
    // The bot also removes the linked website ticket for dashboard deletes (see server.js).
    const result = await forward(env, `/guilds/${guildId}/tickets/${ticketDelete[1]}/delete`, {
      method: 'POST', body: { deleteWebsite: true }, actor,
    })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  if (sub === '/panels/tickets/refresh' && request.method === 'POST') {
    const result = await forward(env, `/guilds/${guildId}/panels/tickets/refresh`, { method: 'POST', body: {}, actor })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  const ticketClose = sub.match(/^\/tickets\/(\d{5,22})\/close$/)
  if (ticketClose && request.method === 'POST') {
    const result = await forward(env, `/guilds/${guildId}/tickets/${ticketClose[1]}/close`, { method: 'POST', body: {}, actor })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  const applicationDecision = sub.match(/^\/applications\/([0-9a-f-]{36})\/decision$/)
  if (applicationDecision && request.method === 'POST') {
    const parsed = await readJsonBody(request, 200)
    if (parsed.error) return send(parsed.error, parsed.status)
    if (!['accepted', 'declined'].includes(parsed.body.decision)) return send({ error: 'decision must be "accepted" or "declined"' }, 400)
    const result = await forward(env, `/guilds/${guildId}/applications/${applicationDecision[1]}/decision`, {
      method: 'POST', body: { decision: parsed.body.decision }, actor,
    })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  const giveawayAction = sub.match(/^\/giveaways\/(\d{15,25})\/(end|reroll)$/)
  if (giveawayAction && request.method === 'POST') {
    const result = await forward(env, `/guilds/${guildId}/giveaways/${giveawayAction[1]}/${giveawayAction[2]}`, { method: 'POST', body: {}, actor })
    return send(result.payload ?? { error: result.error }, result.status)
  }

  return send({ error: 'Bot dashboard route or method is not allowed' }, 404)
}
