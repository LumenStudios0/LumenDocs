// LumenHost (lumenhost.net) shows plugin dashboards to its own signed-in customers. It vouches for each
// request with an Ed25519 signature over the member's Discord ID, the method, the path and the body.
// Only the public half of the key lives here, and it is only accepted on /plugin-dashboard routes.
const decode = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))

export async function verifyLumenHostToken(token, request, path, env) {
  if (!env.LUMENHOST_PUBLIC_KEY || !path.startsWith('/plugin-dashboard') || path.startsWith('/plugin-dashboard/staff/') || token.length > 2000) return null
  const [prefix, payload, signature, extra] = token.split('.')
  if (prefix !== 'lh1' || !payload || !signature || extra !== undefined) return null
  try {
    const key = await crypto.subtle.importKey('spki', decode(env.LUMENHOST_PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify'])
    if (!await crypto.subtle.verify({ name: 'Ed25519' }, key, decode(signature), new TextEncoder().encode(`${prefix}.${payload}`))) return null
    const claims = JSON.parse(new TextDecoder().decode(decode(payload)))
    const now = Math.floor(Date.now() / 1000)
    const body = await crypto.subtle.digest('SHA-256', await request.clone().arrayBuffer())
    const hash = [...new Uint8Array(body)].map(byte => byte.toString(16).padStart(2, '0')).join('')
    if (!/^\d{5,22}$/.test(claims.sub) || !Number.isInteger(claims.exp) || claims.exp <= now || claims.exp > now + 120
      || claims.method !== request.method || claims.path !== path + new URL(request.url).search || claims.body !== hash) return null
    return { id: claims.sub, username: String(claims.username || '').slice(0, 80) }
  } catch { return null }
}
