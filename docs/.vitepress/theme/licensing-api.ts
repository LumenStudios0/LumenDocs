import { getDiscordSession } from './discord-session'
import { visibleServiceError } from './service-errors'

export class LicenseApiError extends Error {
  constructor(message: string, public status = 0) {
    super(message)
  }
}

const pendingReads = new Map<string, Promise<unknown>>()

// ---- test mode: lets a feature (e.g. the Centurion dashboard) answer specific requests locally,
// entirely in the browser, with no network call and no sign-in required. See test-mode-mock.ts.
type MockHandler = (path: string, init: RequestInit) => unknown
let mockHandler: MockHandler | null = null
export function setMockHandler(handler: MockHandler | null) { mockHandler = handler }

export async function accountRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (mockHandler) {
    const mocked = mockHandler(path, init)
    if (mocked !== undefined) return (mocked instanceof Promise ? await mocked : mocked) as T
  }
  const token = getDiscordSession()
  if (!token) throw new LicenseApiError('Sign in with Discord to view your license account.', 401)
  const configured = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!configured) throw new LicenseApiError(await visibleServiceError('The customer licensing endpoint is not configured.', 0, 'licensing'))
  const url = new URL(configured, window.location.origin)
  const [pathOnly, query = ''] = path.split('?')
  url.pathname = url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '') + pathOnly
  url.search = query
  const readKey = `${token}:${url}`
  if (!init.method || init.method === 'GET') {
    const pending = pendingReads.get(readKey)
    if (pending) return pending as Promise<T>
  }
  const request = (async () => {
    let response: Response
    try {
      response = await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      })
    } catch (error) {
      console.error('Unable to reach the licensing API:', error)
      throw new LicenseApiError('Could not reach the licensing service. Check your connection and try again.')
    }
    let result: T & { error?: string; detail?: string; diagnostic?: string }
    try { result = await response.json() }
    catch (error) {
      console.error('Invalid licensing API response:', error)
      throw new LicenseApiError(await visibleServiceError(`The licensing service returned an invalid response (${response.status}).`, 0, 'licensing'), response.status)
    }
    if (!response.ok) {
      const message = await visibleServiceError(typeof result?.detail === 'string' ? result.detail : result?.error ?? `License request failed (${response.status}).`, response.status, 'licensing')
      const diagnostic = path === '/account/builtbybit/discord' && response.status >= 500 &&
        ['BBB_CONFIG', 'BBB_NETWORK', 'BBB_API', 'BBB_FORMAT', 'BBB_BUYER', 'BBB_VALIDITY', 'BBB_BACKEND'].includes(result?.diagnostic ?? '')
        ? ` (Reference: ${result.diagnostic})`
        : ''
      throw new LicenseApiError(message + diagnostic, response.status)
    }
    return result
  })()
  const isRead = !init.method || init.method === 'GET'
  if (isRead) pendingReads.set(readKey, request)
  try {
    return await request
  } finally {
    if (isRead) pendingReads.delete(readKey)
  }
}
