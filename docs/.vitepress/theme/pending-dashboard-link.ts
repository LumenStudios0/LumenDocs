// /gladiator link dashboard and /ct link: if someone opens the link while signed out, the code is remembered here.
// Discord sign-in always lands on the home page, so the theme sends them back to finish linking.
export const PENDING_DASHBOARD_LINK_KEY = 'lumen-pending-dashboard-link'
const MAX_AGE_MS = 10 * 60000

/** Returns the link page to go back to, or '' if there is nothing pending (or it is stale). */
export function pendingDashboardLinkPath(): string {
  try {
    const raw = localStorage.getItem(PENDING_DASHBOARD_LINK_KEY)
    if (!raw) return ''
    const pending = JSON.parse(raw)
    if (typeof pending?.code !== 'string' || !/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(pending.code)
      || typeof pending.at !== 'number' || Date.now() - pending.at > MAX_AGE_MS) {
      localStorage.removeItem(PENDING_DASHBOARD_LINK_KEY)
      return ''
    }
    return `/account/plugin-dashboards/link?code=${pending.code}${pending.plugin === 'centurion' ? '&p=centurion' : ''}`
  } catch {
    return ''
  }
}
