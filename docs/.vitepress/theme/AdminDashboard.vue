<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref } from 'vue'
import { getDiscordSession } from './discord-session'
import { studioRequest } from './studio-api'
import { documentedGrantOptions, effectiveLicenseStatus, fetchRegistryItems, hasConnectedAccount, licenseNeedsAttention, normalizeIpAddress, redactAuditDetails, registryGrantOptions, toSafeCsv } from './licensing-utils.mjs'
import pluginData from './plugin-compatibility-data.json'
import { clearAdminTestData, createAdminTestStore, TEST_OWNER_ID } from './admin-test-store.mjs'
import StaffCommunity from './StaffCommunity.vue'
import StaffPluginRegistry from './StaffPluginRegistry.vue'
import StaffPluginGrantPicker from './StaffPluginGrantPicker.vue'
import StaffMemberPoints from './StaffMemberPoints.vue'
import StaffAccessSettings from './StaffAccessSettings.vue'
import ProductReleaseManager from './ProductReleaseManager.vue'
import { useSiteDialog } from './site-dialog'
import { runLicenseBatch } from './license-batch.mjs'
const { confirm: confirmSiteAction } = useSiteDialog()

interface AdminLicense {
  licenseId: string
  productId: string
  customerDiscordId: string
  status: string
  expiresAt: string | null
  allowedIps: string[]
  maxAllowedIps?: number | null
  serverId: string | null
  lastValidatedAt: string | null
  lastValidatedServerId: string | null
}
interface AdminUser {
  discordId: string
  username: string | null
  globalName: string | null
  deleted: boolean
  banned: boolean
  banReason: string | null
  onHold: boolean
  holdReason: string | null
  verificationStatus: string
  verificationReason: string | null
  verificationRequestedAt: string | null
  licenseCount: number
  licenses: AdminLicense[]
}
type Customer = Pick<AdminUser, 'discordId' | 'username' | 'globalName' | 'banned' | 'onHold' | 'verificationStatus' | 'licenseCount'>
interface AdminProduct { productId: string; name: string; active: boolean; plugins?: string[] }
interface AuditEntry {
  auditId: string
  actor: string
  action: string
  entityType: string
  entityId: string
  createdAt: string
  details: Record<string, unknown>
}
interface Page<T> { items: T[]; total: number; page: number; pageSize: number }
type View = 'customers' | 'licenses' | 'audit' | 'products'
const views: { id: View; label: string; number: string }[] = [
  { id: 'customers', label: 'Customers', number: '01' },
  { id: 'licenses', label: 'Licenses & plugins', number: '02' },
  { id: 'audit', label: 'Audit trail', number: '03' }, { id: 'products', label: 'Plugins & products', number: '04' },
]
const pageSize = 50
const view = ref<View>('customers')
const websiteOperations = ref(false)
const settingsArea = ref<'' | 'roles' | 'settings'>('')
const permissions = ref<string[]>([])
const accessRole = ref('')
const accessError = ref('')
const accessReady = ref(false)
const can = (permission: string) => testMode.value || permissions.value.includes(permission)
const availableViews = computed(() => views.filter(tab => tab.id === 'products'
  ? can('plugins.view') || can('products.manage')
  : can(tab.id === 'audit' ? 'audit.view' : 'customers.view')))
const communityAccess = computed(() => ['tickets.view', 'issues.manage', 'notifications.manage', 'status.manage', 'licenses.grant'].some(can))
const pages = reactive<Record<View, number>>({ customers: 1, licenses: 1, audit: 1, products: 1 })
const totals = reactive<Record<View, number>>({ customers: 0, licenses: 0, audit: 0, products: 0 })
const customers = ref<Customer[]>([])
const inventory = ref<AdminLicense[]>([])
const products = ref<AdminProduct[]>([])
const auditEntries = ref<AuditEntry[]>([])
const user = ref<AdminUser | null>(null)
const selectedLicenseId = ref('')
const profileArea = ref<'licenses' | 'account'>('licenses')
const selectedLicenseIds = ref<string[]>([])
const selectedGrantProducts = ref<string[]>([])
const batchResults = ref<{ id: string; state: string; message: string }[]>([])
const editExpiresAt = ref('')
const inspectedLicenseKey = ref('')
const inspectedKeyError = ref('')
const inspectedKeyLoading = ref(false)
let keyInspectionGeneration = 0
const selectedLicense = computed(() => user.value?.licenses.find(license => license.licenseId === selectedLicenseId.value) ?? null)
const profileAuditPage = ref(1)
const profileAuditTotal = ref(0)
const query = ref('')
const appliedQuery = ref('')
const customerFilter = ref('all')
const customerSort = ref('name')
const licenseSearch = ref('')
const licenseFilter = ref('all')
const productFilter = ref('')
const licenseSort = ref('product')
const auditSearch = ref('')
const loading = ref(false)
const submitting = ref(false)
const loaded = ref(false)
const error = ref('')
const notice = ref('')
const reason = ref('')
const ipAddress = ref('')
const grantProductId = ref('')
const grantExpiresAt = ref('')
const giveLumenPoints = ref(true)
const licenseKey = ref('')
const licenseKeyOwner = ref('')
const keyVisible = ref(false)
const lastUpdated = ref('')
const clock = ref(Date.now())
const testMode = ref(false)
const ownerVerified = ref(false)
const verifyingOwner = ref(false)
const testError = ref('')
let verifiedToken = ''
let identityGeneration = 0
let testStore: ReturnType<typeof createAdminTestStore> | null = null
let generation = 0
let lastToken = ''
let clockTimer: ReturnType<typeof setInterval> | undefined
let presenceTimer: ReturnType<typeof setInterval> | undefined
let presenceController: AbortController | null = null
const presenceError = ref('')
const busy = computed(() => loading.value || submitting.value || verifyingOwner.value)
const maxPage = computed(() => Math.max(1, Math.ceil(totals[view.value] / pageSize)))
const sourceLicenses = computed(() => user.value?.licenses ?? (view.value === 'licenses' ? inventory.value : []))
const grantOptions = computed(() => testMode.value
  ? products.value.filter(product => product.active).map(product => ({ id: product.productId, name: product.name, productId: product.productId, reason: '' }))
  : documentedGrantOptions(pluginData.plugins, products.value))
const bulkGrantOptions = computed(() => testMode.value ? grantOptions.value : registryGrantOptions(products.value))
const ownedGrantProductIds = computed(() => sourceLicenses.value
  .filter(license => effectiveLicenseStatus(license, clock.value) === 'active').map(license => license.productId))
const filteredCustomers = computed(() => customers.value.filter(customer =>
  hasConnectedAccount(customer) && (customerFilter.value === 'all' ||
  (customerFilter.value === 'restricted' && (customer.banned || customer.onHold)) ||
  (customerFilter.value === 'unverified' && customer.verificationStatus !== 'verified')),
).sort((a, b) => customerSort.value === 'licenses' ? b.licenseCount - a.licenseCount
  : (a.globalName || a.username || a.discordId).localeCompare(b.globalName || b.username || b.discordId)))
const licenseProducts = computed(() => [...new Set(sourceLicenses.value.map(license => license.productId))].sort())
const filteredLicenses = computed(() => sourceLicenses.value.filter(license => {
  const text = `${license.licenseId} ${license.productId} ${productName(license.productId)} ${user.value?.username ?? ''} ${license.customerDiscordId} ${license.allowedIps.join(' ')} ${license.serverId ?? ''} ${license.lastValidatedServerId ?? ''}`.toLowerCase()
  return text.includes(licenseSearch.value.trim().toLowerCase()) &&
    (!productFilter.value || license.productId === productFilter.value) &&
    licenseNeedsAttention(license, licenseFilter.value, clock.value)
}).sort((a, b) => licenseSort.value === 'expiry'
  ? expiryTime(a) - expiryTime(b)
  : licenseSort.value === 'validation'
    ? (Date.parse(b.lastValidatedAt ?? '') || 0) - (Date.parse(a.lastValidatedAt ?? '') || 0)
    : productName(a.productId).localeCompare(productName(b.productId))))
const licenseStats = computed(() => ({
  active: sourceLicenses.value.filter(license => effectiveLicenseStatus(license, clock.value) === 'active').length,
  expiring: sourceLicenses.value.filter(license => licenseNeedsAttention(license, 'expiring', clock.value)).length,
  noIps: sourceLicenses.value.filter(license => licenseNeedsAttention(license, 'no-ips', clock.value)).length,
  neverValidated: sourceLicenses.value.filter(license => licenseNeedsAttention(license, 'never-validated', clock.value)).length,
}))
const filteredAudit = computed(() => auditEntries.value.filter(entry =>
  `${entry.action} ${entry.actor} ${entry.entityType} ${entry.entityId}`.toLowerCase().includes(auditSearch.value.trim().toLowerCase())))
const auditCurrentPage = computed(() => user.value ? profileAuditPage.value : pages.audit)
const auditMaxPage = computed(() => Math.max(1, Math.ceil((user.value ? profileAuditTotal.value : totals.audit) / pageSize)))

function expiryTime(license: AdminLicense) { return license.expiresAt ? Date.parse(license.expiresAt) || Infinity : Infinity }
function productName(id: string) { return products.value.find(product => product.productId === id)?.name || id }
function batchItemName(id: string) {
  const license = sourceLicenses.value.find(item => item.licenseId === id)
  return license ? `${productName(license.productId)} / ${id}` : productName(id)
}
function messageOf(value: unknown) { return value instanceof Error ? value.message : 'The admin request could not be completed.' }
function clearMessages() { error.value = ''; notice.value = '' }
function clearInspectionKey() { keyInspectionGeneration++; inspectedLicenseKey.value = ''; inspectedKeyError.value = ''; inspectedKeyLoading.value = false }
function clearKey() { licenseKey.value = ''; licenseKeyOwner.value = ''; keyVisible.value = false; clearInspectionKey() }
function clearLicenseSelection() { selectedLicenseIds.value = []; selectedGrantProducts.value = []; batchResults.value = []; editExpiresAt.value = '' }
function resetLicenseFilters() { licenseSearch.value = ''; licenseFilter.value = 'all'; productFilter.value = '' }
function formatDate(value: string | null, empty = 'Never') {
  if (!value) return empty
  return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : 'Invalid date reported'
}

function workerBase() {
  const configured = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!configured) throw new Error('The admin API must be configured.')
  const url = new URL(configured, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '')
  url.search = ''
  return url.toString()
}

async function verifyAccess() {
  const requestId = ++identityGeneration
  ownerVerified.value = false
  verifiedToken = ''
  verifyingOwner.value = true
  testError.value = ''
  try {
    const token = getDiscordSession()
    if (!token) throw new Error('Sign in with an authorized Discord account to open Staff Dashboard.')
    const response = await fetch(`${workerBase()}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
    const result = await response.json() as { user?: { id: string; role: string; roleName: string; permissions: string[]; username?: string; globalName?: string }; error?: string }
    if (requestId !== identityGeneration || token !== getDiscordSession()) return null
    if (!response.ok || !result.user || !Array.isArray(result.user.permissions)) throw new Error(result.error || 'Could not verify website permissions.')
    if (permissions.value.length && JSON.stringify([...permissions.value].sort()) !== JSON.stringify([...result.user.permissions].sort())) clearWorkspace()
    permissions.value = result.user.permissions
    lastToken = token
    accessRole.value = result.user.roleName
    accessError.value = ''
    accessReady.value = true
    if (result.user.id === TEST_OWNER_ID && result.user.role === 'owner') { verifiedToken = token; ownerVerified.value = true }
    void heartbeat()
    return result.user
  } catch (verificationError) {
    if (requestId === identityGeneration) { presenceController?.abort(); presenceController = null; presenceError.value = ''; clearWorkspace(); accessError.value = messageOf(verificationError); permissions.value = []; accessReady.value = true }
    return null
  } finally { if (requestId === identityGeneration) verifyingOwner.value = false }
}
async function initialize() {
  const identity = await verifyAccess()
  if (!identity || !can('dashboard.view')) return
  selectLinkedArea()
  if (settingsArea.value && !can(settingsArea.value === 'roles' ? 'roles.assign' : 'settings.view')) settingsArea.value = ''
  if (websiteOperations.value && !communityAccess.value) websiteOperations.value = false
  if (!availableViews.value.some(tab => tab.id === view.value)) {
    if (availableViews.value.length) view.value = availableViews.value[0].id
    else if (communityAccess.value) websiteOperations.value = true
    else if (can('roles.assign')) settingsArea.value = 'roles'
    else if (can('settings.view')) settingsArea.value = 'settings'
  }
  if (!websiteOperations.value && !settingsArea.value && availableViews.value.length) await loadView()
}

function selectLinkedArea(resetDefault = false) {
  if (!can('dashboard.view')) return
  const area = window.location.hash.slice(1)
  if (!area && resetDefault) {
    websiteOperations.value = false; settingsArea.value = ''; user.value = null; selectedLicenseId.value = ''; clearKey()
    if (availableViews.value.length) view.value = availableViews.value[0].id
    else if (communityAccess.value) websiteOperations.value = true
  } else if ((area === 'tickets' || area === 'staff-leaderboard') && communityAccess.value) { websiteOperations.value = true; settingsArea.value = ''; clearKey() }
  else if ((area === 'roles' || area === 'settings') && can(area === 'roles' ? 'roles.assign' : 'settings.view')) {
    settingsArea.value = area; websiteOperations.value = false; clearKey()
  } else if ((area === 'products' || area === 'audit' || area === 'licenses') && availableViews.value.some(tab => tab.id === area)) {
    websiteOperations.value = false; settingsArea.value = ''; user.value = null; selectedLicenseId.value = ''; view.value = area; clearKey()
  }
}
function linkedAreaChanged() {
  if (submitting.value || !['', 'tickets', 'staff-leaderboard', 'roles', 'settings', 'products', 'audit', 'licenses'].includes(window.location.hash.slice(1))) return
  selectLinkedArea(true)
  if (!websiteOperations.value && !settingsArea.value && can('dashboard.view') && availableViews.value.length) void loadView()
}

function clearWorkspace() {
  generation++
  user.value = null
  customers.value = []
  inventory.value = []
  products.value = []
  auditEntries.value = []
  selectedLicenseId.value = ''
  clearLicenseSelection()
  clearKey()
  loaded.value = false
  loading.value = false
  lastUpdated.value = ''
}

async function enterTestMode(reset = false) {
  if (busy.value || verifyingOwner.value) return
  const identity = await verifyAccess()
  if (!identity || !ownerVerified.value) return
  try {
    if (reset) clearAdminTestData(localStorage)
    testStore = createAdminTestStore(localStorage, identity)
    clearWorkspace()
    testMode.value = true
    view.value = 'customers'
    for (const tab of views) pages[tab.id] = 1
    query.value = ''
    appliedQuery.value = ''
    await lookupUser(TEST_OWNER_ID)
  } catch (storageError) { testError.value = `Local test data could not be opened or saved. ${messageOf(storageError)}` }
}

function exitTestMode() {
  if (busy.value) return
  testMode.value = false
  testStore = null
  clearWorkspace()
  view.value = 'customers'
  void loadView(1)
}

async function resetTestMode() {
  if (!await confirmSiteAction('Reset all local test changes and restore the owner test account? Real customer data is not affected.', { title: 'Reset local practice data', confirmText: 'Reset practice data' })) return
  await enterTestMode(true)
}

async function adminRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getDiscordSession()
  if (testMode.value) {
    if (!ownerVerified.value || !token || token !== verifiedToken || !testStore) throw new Error('Reverify the owner account before using local test mode.')
    return testStore.request(path, init) as T
  }
  if (!token) throw new Error('Sign in with an authorized Discord account. The admin API must be configured.')
  let response: Response
  try {
    response = await fetch(`${workerBase()}/admin${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    })
  } catch (requestError) {
    console.error('Unable to reach the admin API:', requestError)
    throw new Error('The admin API could not be reached. Check the connection and try again.')
  }
  let result: T & { detail?: string; error?: string }
  try { result = await response.json() }
  catch (parseError) {
    console.error('Invalid admin API response:', parseError)
    throw new Error(`The admin API returned a non-JSON response (${response.status}).`)
  }
  if (!response.ok) {
    if (response.status === 404 && /^\/users(?:\/|\?|$)/.test(path)) {
      throw new Error('The licensing server does not support customer accounts yet. Update the VPS licensing API before using the customer directory.')
    }
    throw new Error(typeof result?.detail === 'string' ? result.detail : result?.error ?? `Admin request failed (${response.status}).`)
  }
  return result
}
function validatePage<T>(result: Page<T>) {
  if (!result || !Array.isArray(result.items) || !Number.isInteger(result.total) || !Number.isInteger(result.page) || result.page < 1) {
    throw new Error('The admin service returned an invalid paginated response.')
  }
  return result
}

async function loadView(page = pages[view.value]) {
  const target = view.value
  const requestId = ++generation
  clearMessages()
  loaded.value = false
  loading.value = true
  lastUpdated.value = ''
  if (target === 'products') products.value = []
  try {
    lastToken = getDiscordSession()
    if (target === 'products') {
      if (!can('plugins.view')) { products.value = []; return }
      const registry = await fetchRegistryItems<AdminProduct>(adminRequest, '/products')
      if (requestId === generation) { products.value = registry; loaded.value = true }
      return
    }
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) })
    if (target === 'customers' && appliedQuery.value) params.set('query', appliedQuery.value)
    const result = validatePage(await adminRequest<Page<Customer | AdminLicense | AuditEntry | AdminProduct>>(
      `/${target === 'customers' ? 'users' : target}?${params}`,
    ))
    const registry = target === 'licenses' && can('plugins.view') ? await fetchRegistryItems<AdminProduct>(adminRequest, '/products') : null
    if (requestId !== generation) return
    if (registry) products.value = registry
    // Each tab maps to one fixed, server-authorized list endpoint.
    if (target === 'customers') customers.value = result.items as Customer[]
    if (target === 'licenses') inventory.value = result.items as AdminLicense[]
    if (target === 'audit') auditEntries.value = result.items as AuditEntry[]
    if (target === 'products') products.value = result.items as AdminProduct[]
    pages[target] = result.page
    totals[target] = result.total
    loaded.value = true
    lastUpdated.value = new Date().toLocaleTimeString()
  } catch (requestError) {
    if (requestId === generation) error.value = messageOf(requestError)
  } finally {
    if (requestId === generation) loading.value = false
  }
}

function switchView(target: View) {
  if (submitting.value) return
  websiteOperations.value = false
  settingsArea.value = ''
  user.value = null
  selectedLicenseId.value = ''
  clearLicenseSelection()
  clearKey()
  view.value = target
  resetLicenseFilters()
  void loadView()
}
function searchCustomers() {
  const text = query.value.trim()
  if (/^\d{5,22}$/.test(text)) { void lookupUser(text); return }
  if (text && text.length < 2) { error.value = 'Enter at least two characters, or a full Discord ID.'; return }
  appliedQuery.value = text
  void loadView(1)
}

async function fetchProfile(discordId: string) {
  if (!/^\d{5,22}$/.test(discordId)) throw new Error('Enter a valid Discord customer ID.')
  const requestId = ++generation
  const sameCustomer = user.value?.discordId === discordId
  if (!sameCustomer) {
    clearLicenseSelection()
    profileArea.value = 'licenses'
    clearKey()
    selectedLicenseId.value = ''
    reason.value = ''
    grantProductId.value = ''
    grantExpiresAt.value = ''
    giveLumenPoints.value = true
    ipAddress.value = ''
    resetLicenseFilters()
  }
  user.value = null
  loaded.value = false
  loading.value = true
  lastUpdated.value = ''
  try {
    const profile = await adminRequest<AdminUser>(`/users/${encodeURIComponent(discordId)}`)
    if (requestId !== generation) return
    if (profile.discordId !== discordId || !Array.isArray(profile.licenses)) throw new Error('The admin API returned an invalid customer profile.')
    if (!hasConnectedAccount(profile)) throw new Error('This Discord user has not created a connected website account yet.')
    const [registry, history] = await Promise.all([
      can('plugins.view') ? fetchRegistryItems<AdminProduct>(adminRequest, '/products') : Promise.resolve([]),
      can('audit.view') ? adminRequest<Page<AuditEntry>>(`/audit?customerDiscordId=${encodeURIComponent(discordId)}&pageSize=${pageSize}&page=1`) : Promise.resolve({ items: [], total: 0, page: 1, pageSize }),
    ])
    if (requestId !== generation) return
    validatePage(history)
    user.value = profile
    selectedLicenseIds.value = selectedLicenseIds.value.filter(id => profile.licenses.some(license => license.licenseId === id && license.status !== 'revoked'))
    products.value = registry
    if (!grantOptions.value.some(option => option.productId && option.productId === grantProductId.value)) grantProductId.value = ''
    auditEntries.value = history.items
    profileAuditPage.value = history.page
    profileAuditTotal.value = history.total
    auditSearch.value = ''
    loaded.value = true
    lastUpdated.value = new Date().toLocaleTimeString()
  } catch (requestError) {
    if (requestId === generation) throw requestError
  } finally {
    if (requestId === generation) loading.value = false
  }
}
async function lookupUser(discordId: string) {
  clearMessages()
  try { await fetchProfile(discordId) }
  catch (requestError) { error.value = messageOf(requestError) }
}
async function inspectLicense(license: AdminLicense) {
  if (!user.value || user.value.discordId !== license.customerDiscordId) await lookupUser(license.customerDiscordId)
  if (!user.value || user.value.discordId !== license.customerDiscordId) return
  selectedLicenseId.value = license.licenseId
  clearInspectionKey()
  editExpiresAt.value = ''
  if (license.expiresAt && Number.isFinite(Date.parse(license.expiresAt))) {
    const date = new Date(license.expiresAt)
    editExpiresAt.value = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  }
  ipAddress.value = ''
  await nextTick()
  document.getElementById('license-inspector')?.focus()
  if (can('licenses.keys')) void loadInspectedKey()
}
async function loadInspectedKey() {
  const license = selectedLicense.value
  if (!license || !can('licenses.keys') || inspectedKeyLoading.value) return
  const requestId = ++keyInspectionGeneration, session = getDiscordSession(), customerId = user.value?.discordId
  inspectedLicenseKey.value = ''; inspectedKeyError.value = ''; inspectedKeyLoading.value = true
  try {
    if (testMode.value) { inspectedLicenseKey.value = `TEST-ONLY-NOT-VALID-${license.licenseId}`; return }
    const result = await adminRequest<{ licenseKey: string; licenseId: string; customerDiscordId: string; kind: string }>(`/licenses/${license.licenseId}/key`)
    if (requestId !== keyInspectionGeneration || session !== getDiscordSession() || selectedLicense.value?.licenseId !== license.licenseId || user.value?.discordId !== customerId) return
    if (result.licenseId !== license.licenseId || result.customerDiscordId !== customerId || typeof result.licenseKey !== 'string' || result.kind !== 'account') throw new Error('The service returned an invalid inspected key.')
    inspectedLicenseKey.value = result.licenseKey
  } catch (value) {
    if (requestId === keyInspectionGeneration && session === getDiscordSession()) inspectedKeyError.value = messageOf(value)
  } finally { if (requestId === keyInspectionGeneration) inspectedKeyLoading.value = false }
}

async function mutate<T>(path: string, init: RequestInit, success: string | ((result: T) => string), accept?: (result: T) => void) {
  if (!user.value || busy.value) return
  const discordId = user.value.discordId
  const session = getDiscordSession()
  const operationId = generation
  clearMessages()
  submitting.value = true
  let committed = false
  let outcome = ''
  try {
    const result = await adminRequest<T>(path, init)
    committed = true
    outcome = typeof success === 'function' ? success(result) : success
    if (session !== getDiscordSession() || operationId !== generation) return
    accept?.(result)
    await fetchProfile(discordId)
    if (session === getDiscordSession() && user.value?.discordId === discordId) notice.value = outcome
  } catch (requestError) {
    if (session === getDiscordSession()) error.value = `${committed ? `Change saved. ${outcome} Do not repeat the action. ` : ''}${messageOf(requestError)}`
  } finally {
    submitting.value = false
  }
}
function perform(path: string, payload: Record<string, unknown> | undefined, success: string) {
  return mutate<{ notificationWarning?: string }>(path, { method: 'POST', ...(payload ? { body: JSON.stringify(payload) } : {}) },
    result => result.notificationWarning || success)
}
async function confirmAction(message: string, path: string, success: string) {
  if (await confirmSiteAction(message, { danger: true })) void perform(path, { reason: reason.value.trim() || undefined }, success)
}
async function grantLicense() {
  if (!user.value || !grantProductId.value) return
  const selectedProduct = grantOptions.value.find(option => option.productId === grantProductId.value && !option.reason)
  if (!selectedProduct) { error.value = 'Select an available, registered plugin before granting a license.'; return }
  const discordId = user.value.discordId
  if (licenseKey.value && !await confirmSiteAction('Another one-time key is still displayed. Have you saved it? Creating another license will replace the displayed key.', { title: 'Save your one-time key', confirmText: 'Key saved, continue' })) return
  const expiry = grantExpiresAt.value ? new Date(grantExpiresAt.value) : null
  if (expiry && (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())) {
    error.value = 'Choose a future expiry date, or leave it blank for a lifetime license.'
    return
  }
  if (!await confirmSiteAction(`Grant ${selectedProduct.name} to ${user.value.globalName || user.value.username} (${user.value.discordId})${expiry ? ` until ${expiry.toLocaleString()}` : ' with lifetime access'}?`, { title: 'Grant customer license', confirmText: 'Grant license' })) return
  await mutate<{ licenseKey: string; notificationWarning?: string }>('/licenses', {
    method: 'POST', body: JSON.stringify({
      productId: grantProductId.value, customerDiscordId: user.value.discordId,
      giveLumenPoints: giveLumenPoints.value,
      ...(expiry ? { expiresAt: expiry.toISOString() } : {}),
    }),
  }, result => result.notificationWarning || 'License created. The customer has been notified.', result => {
    if (typeof result.licenseKey !== 'string' || !result.licenseKey) throw new Error('The service did not return the issued key. Check audit history before retrying.')
    licenseKey.value = result.licenseKey
    licenseKeyOwner.value = discordId
    keyVisible.value = false
    grantExpiresAt.value = ''
  })
}
async function saveExpiration() {
  if (!selectedLicense.value || !can('licenses.status') || busy.value) return
  const licenseId = selectedLicense.value.licenseId, session = getDiscordSession(), operationId = generation
  const expiry = new Date(editExpiresAt.value)
  if (!editExpiresAt.value || !Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now()) {
    error.value = 'Choose a future expiration date.'
    return
  }
  if (!await confirmSiteAction(`Set ${productName(selectedLicense.value.productId)} to expire on ${expiry.toLocaleString()}?${selectedLicense.value.status === 'suspended' ? ' The licensing service will also reactivate this suspended license.' : ''}`, { title: 'Change license expiration', confirmText: 'Save expiration' })) return
  if (session !== getDiscordSession() || operationId !== generation || selectedLicense.value?.licenseId !== licenseId || busy.value) return
  await perform(`/licenses/${licenseId}/renew`, { expiresAt: expiry.toISOString() }, 'License expiration updated.')
}
async function customerLicenseBatch(action: 'grant' | 'revoke') {
  if (!user.value || busy.value || !can(action === 'grant' ? 'licenses.grant' : 'licenses.revoke')) return
  const customerId = user.value.discordId
  const session = getDiscordSession(), operationId = generation
  const ids = [...(action === 'grant' ? selectedGrantProducts.value : selectedLicenseIds.value)]
  if (!ids.length || new Set(ids).size !== ids.length) { error.value = 'Select at least one unique item.'; return }
  if (action === 'revoke' && ids.length > 10) { error.value = 'Select up to 10 licenses to revoke.'; return }
  if (action === 'grant' && ids.some(id => !bulkGrantOptions.value.some(option => option.productId === id && !option.reason))) {
    error.value = 'Only available registered plugins can be granted.'; return
  }
  if (action === 'revoke' && ids.some(id => !user.value?.licenses.some(license => license.licenseId === id && license.status !== 'revoked'))) {
    error.value = 'Select current, non-revoked licenses from this customer.'; return
  }
  const expiry = grantExpiresAt.value ? new Date(grantExpiresAt.value) : null
  if (action === 'grant' && expiry && (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())) {
    error.value = 'Choose a future expiration date, or leave it blank for lifetime access.'; return
  }
  if (!await confirmSiteAction(`${action === 'grant' ? 'Grant' : 'Permanently revoke'} ${ids.length} selected ${action === 'grant' ? 'plugins' : 'licenses'} for ${user.value.globalName || user.value.username || customerId}?${action === 'grant' ? expiry ? ` Expires ${expiry.toLocaleString()}.` : ' Lifetime access.' : ' This cannot be undone. Other licenses and the account will remain.'}`, { title: action === 'grant' ? 'Bulk grant licenses' : 'Take selected licenses', confirmText: action === 'grant' ? 'Grant selected' : 'Revoke selected', danger: action === 'revoke' })) return
  const isCurrent = () => session === getDiscordSession() && operationId === generation && user.value?.discordId === customerId
  if (!isCurrent() || busy.value) return
  clearMessages(); batchResults.value = []; submitting.value = true
  const revokeReason = reason.value.trim()
  try {
    const results = await runLicenseBatch(ids, async (id: string) => {
      if (action === 'revoke') {
        const result = await adminRequest<{ notificationWarning?: string }>(`/licenses/${id}/revoke`, { method: 'POST', body: JSON.stringify({ reason: revokeReason || undefined }) })
        return { state: 'revoked', message: result.notificationWarning || 'License permanently revoked.' }
      }
      if (testMode.value) {
        if (user.value?.licenses.some(license => license.productId === id && effectiveLicenseStatus(license, Date.now()) === 'active')) {
          return { state: 'skipped', message: 'Existing active access preserved.' }
        }
        await adminRequest('/licenses', { method: 'POST', body: JSON.stringify({ customerDiscordId: customerId, productId: id, expiresAt: expiry?.toISOString() ?? null }) })
        return { state: 'granted', message: 'Local test license granted; key is test-only.' }
      }
      const response = await studioRequest<{ results: { customerId: string; state: string; message: string }[] }>('/bulk-grants', {
        method: 'POST', body: JSON.stringify({ requestId: crypto.randomUUID(), customerIds: [customerId], productId: id, expiresAt: expiry?.toISOString() ?? null, giveLumenPoints: giveLumenPoints.value }),
      })
      const result = response.results?.find(item => item.customerId === customerId)
      if (!result) throw new Error('Missing grant result. Check customer access before retrying.')
      return { state: result.state, message: result.message }
    }, isCurrent)
    if (!isCurrent()) return
    batchResults.value = results
    selectedLicenseIds.value = []; selectedGrantProducts.value = []
    await fetchProfile(customerId)
    if (session !== getDiscordSession()) return
    notice.value = results.some(result => ['failed', 'uncertain', 'processing'].includes(result.state))
      ? 'Batch stopped. Review each result and refreshed access before retrying; later items were not attempted.'
      : 'Batch complete. Review the results below.'
  } catch (requestError) {
    if (session === getDiscordSession()) error.value = `Batch actions may have been saved. Do not repeat until you refresh and review the customer. ${messageOf(requestError)}`
  } finally { submitting.value = false }
}
async function deleteSelectedLicense() {
  const license = selectedLicense.value
  if (!license || !user.value || license.status !== 'revoked' || !can('licenses.delete') || busy.value || testMode.value) return
  const customerId = user.value.discordId, session = getDiscordSession(), operationId = generation
  if (!await confirmSiteAction('Permanently delete this revoked license record? This cannot be undone. Shared licenses and legacy key records cannot be deleted here.', {
    title: 'Delete revoked license', confirmText: 'Delete license', requiredText: license.licenseId, danger: true,
  })) return
  if (session !== getDiscordSession() || operationId !== generation || user.value?.discordId !== customerId ||
      selectedLicense.value?.licenseId !== license.licenseId || busy.value) return
  await mutate<{ notificationWarning?: string }>(`/licenses/${license.licenseId}`, { method: 'DELETE' },
    result => result.notificationWarning || 'Revoked license record permanently deleted.')
}
function addIp() {
  if (!selectedLicense.value) return
  const address = normalizeIpAddress(ipAddress.value)
  if (!address) { error.value = 'Enter a valid numeric IPv4 or IPv6 address, without a port.'; return }
  if (selectedLicense.value.allowedIps.some(existing => normalizeIpAddress(existing) === address)) {
    error.value = 'That address is already allowed.'
    return
  }
  void mutate(`/licenses/${selectedLicense.value.licenseId}/ips`, {
    method: 'POST', body: JSON.stringify({ ipAddress: address }),
  }, 'IP address added.', () => { ipAddress.value = '' })
}
async function removeIp(address: string) {
  if (!selectedLicense.value || !await confirmSiteAction(`Remove ${address}? Servers using this address may lose license validation.`, { title: 'Remove server IP', confirmText: 'Remove IP', danger: true })) return
  void mutate(`/licenses/${selectedLicense.value.licenseId}/ips?ipAddress=${encodeURIComponent(address)}`, { method: 'DELETE' }, 'IP address removed.')
}
async function deleteCustomer() {
  if (!user.value || busy.value) return
  const discordId = user.value.discordId
  if (!await confirmSiteAction('Permanently delete this account, revoke active licenses, and erase its IP/server bindings?', { title: 'Delete customer account', confirmText: 'Delete account', requiredText: discordId, danger: true })) return
  clearMessages()
  submitting.value = true
  let committed = false
  const session = getDiscordSession()
  try {
    await adminRequest(`/users/${discordId}`, { method: 'DELETE' })
    committed = true
    if (session !== getDiscordSession()) return
    user.value = null
    selectedLicenseId.value = ''
    clearKey()
    view.value = 'customers'
    await loadView(1)
    if (error.value) error.value = `Account deleted, but the directory could not be refreshed. ${error.value}`
    else notice.value = 'Customer deleted. Active licenses revoked; personal profile and bindings erased.'
  } catch (requestError) {
    if (session === getDiscordSession()) error.value = `${committed ? 'Account deleted. ' : ''}${messageOf(requestError)}`
  } finally { submitting.value = false }
}
async function loadAuditPage(page: number) {
  if (!user.value) { void loadView(page); return }
  const discordId = user.value.discordId
  const requestId = ++generation
  loading.value = true
  clearMessages()
  try {
    const result = validatePage(await adminRequest<Page<AuditEntry>>(`/audit?customerDiscordId=${discordId}&pageSize=${pageSize}&page=${page}`))
    if (requestId !== generation) return
    auditEntries.value = result.items
    profileAuditPage.value = result.page
    profileAuditTotal.value = result.total
  } catch (requestError) {
    if (requestId === generation) error.value = `Audit history could not be refreshed. Showing the previous page. ${messageOf(requestError)}`
  } finally { if (requestId === generation) loading.value = false }
}
async function copyText(value: string, label: string) {
  clearMessages()
  try { await navigator.clipboard.writeText(value); notice.value = `${label} copied.` }
  catch (copyError) {
    console.error('Admin clipboard access denied:', copyError)
    error.value = 'Clipboard access was denied. Reveal/select the value and copy it manually.'
  }
}
function exportLicenses() {
  const rows = [
    ['License ID', 'Product ID', 'Customer Discord ID', 'Effective status', 'Expires at', 'IP count', 'Last validated at'],
    ...filteredLicenses.value.map(license => [
      license.licenseId, license.productId, license.customerDiscordId, effectiveLicenseStatus(license, clock.value),
      license.expiresAt ?? 'Lifetime', String(license.allowedIps.length), license.lastValidatedAt ?? 'Never',
    ]),
  ]
  const blob = new Blob(['\uFEFF', toSafeCsv(rows)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `lumen-${testMode.value ? 'TEST-ONLY-' : ''}licenses-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(url)
  notice.value = `${filteredLicenses.value.length} displayed licenses exported. Keys and IP addresses are excluded.`
}
function handleSession() {
  try {
    if (lastToken === getDiscordSession()) return
    presenceController?.abort(); presenceController = null; presenceError.value = ''
    testMode.value = false
    testStore = null
    ownerVerified.value = false
    verifiedToken = ''
    permissions.value = []
    accessReady.value = false
    settingsArea.value = ''
    websiteOperations.value = false
    generation++
    user.value = null
    customers.value = []
    inventory.value = []
    products.value = []
    auditEntries.value = []
    selectedLicenseId.value = ''
    clearKey()
    void initialize()
  } catch (sessionError) {
    presenceController?.abort(); presenceController = null; presenceError.value = ''
    generation++
    identityGeneration++
    testMode.value = false
    testStore = null
    ownerVerified.value = false
    verifiedToken = ''
    permissions.value = []
    settingsArea.value = ''
    user.value = null
    loaded.value = false
    loading.value = false
    clearKey()
    error.value = messageOf(sessionError)
  }
}
async function heartbeat() {
  const token = getDiscordSession()
  if (document.hidden || !accessReady.value || !permissions.value.includes('staff.presence') || !token || token !== lastToken || presenceController) return
  const active = new AbortController(); presenceController = active
  try {
    await studioRequest('/staff/presence', { method: 'POST', signal: active.signal, body: '{}' })
    if (token === getDiscordSession() && token === lastToken) presenceError.value = ''
  } catch (value) {
    if (!active.signal.aborted && token === getDiscordSession() && token === lastToken) presenceError.value = `Presence update failed: ${messageOf(value)}`
  } finally { if (presenceController === active) presenceController = null }
}
function presenceVisibilityChanged() {
  if (document.hidden) { presenceController?.abort(); presenceController = null }
  else void heartbeat()
}
onMounted(() => {
  if (/^[0-9a-f-]{36}$/i.test(new URLSearchParams(window.location.search).get('ticket') || '')) websiteOperations.value = true
  void initialize()
  clockTimer = setInterval(() => { clock.value = Date.now() }, 60000)
  window.addEventListener('lumen-discord-user', handleSession)
  window.addEventListener('storage', handleSession)
  window.addEventListener('hashchange', linkedAreaChanged)
  document.addEventListener('visibilitychange', presenceVisibilityChanged)
  presenceTimer = setInterval(() => { void heartbeat() }, 30000)
})
onUnmounted(() => {
  identityGeneration++
  generation++
  clearInterval(clockTimer)
  clearInterval(presenceTimer); presenceController?.abort(); presenceController = null
  clearKey()
  window.removeEventListener('lumen-discord-user', handleSession)
  window.removeEventListener('storage', handleSession)
  window.removeEventListener('hashchange', linkedAreaChanged)
  document.removeEventListener('visibilitychange', presenceVisibilityChanged)
})
</script>

<template>
  <main id="admin-dashboard" class="admin-workspace">
    <header class="staff-hero">
      <div><p class="staff-eyebrow">LUMEN STUDIOS / STAFF OPERATIONS</p><h1>Staff Dashboard<span>.</span></h1><p>Website tickets, updates, service health, and customer access.</p></div>
      <span class="staff-access">{{ accessRole || 'Authorized staff only' }}</span>
    </header>
    <p v-if="accessError" class="staff-message staff-error" role="alert">{{ accessError }}</p>
    <p v-if="presenceError" class="staff-message staff-error" role="alert">{{ presenceError }} <button type="button" @click="heartbeat">Retry presence</button></p>
    <button v-if="accessError" type="button" :disabled="verifyingOwner" @click="initialize">Recheck website access</button>
    <p v-if="accessReady && !can('dashboard.view') && !accessError" class="staff-message" role="status">Your role does not have Staff Dashboard access.</p>
    <p v-if="can('dashboard.view') && !availableViews.length && !communityAccess && !can('roles.assign') && !can('settings.view')" class="staff-message" role="status">Dashboard access is enabled, but your role has no tools assigned yet.</p>
    <nav v-if="can('dashboard.view')" class="staff-navigation" aria-label="Staff dashboard areas">
      <a v-if="permissions.includes('staff.docs')" href="/staff/">Command center &amp; guides</a>
      <button v-if="availableViews.length" type="button" :aria-pressed="!websiteOperations && !settingsArea" @click="websiteOperations = false; settingsArea = ''; loadView()">Licenses &amp; accounts</button>
      <button v-if="communityAccess" type="button" :aria-pressed="websiteOperations && !settingsArea" :disabled="submitting" @click="websiteOperations = true; settingsArea = ''">Tickets, updates &amp; status</button>
      <button v-if="can('roles.assign')" type="button" :aria-pressed="settingsArea === 'roles'" @click="settingsArea = 'roles'; clearKey()">Users &amp; roles</button>
      <button v-if="can('settings.view')" type="button" :aria-pressed="settingsArea === 'settings'" @click="settingsArea = 'settings'; clearKey()">Website settings</button>
      <button type="button" :disabled="verifyingOwner" @click="initialize">Refresh my permissions</button>
    </nav>
    <StaffAccessSettings v-if="can('dashboard.view') && settingsArea && can(settingsArea === 'roles' ? 'roles.assign' : 'settings.view')" :key="settingsArea" :request="adminRequest" :mode="settingsArea" @updated="verifyAccess" />
    <StaffCommunity v-else-if="can('dashboard.view') && websiteOperations && communityAccess" :permissions="permissions" />
    <template v-else-if="can('dashboard.view') && availableViews.length">
    <aside v-if="ownerVerified || testMode" class="staff-test-mode" :class="{ 'is-testing': testMode }" aria-label="Owner local test mode">
      <div><strong>{{ testMode ? 'LOCAL TEST MODE — NOT LIVE DATA' : 'Licensing API offline? Try the controls safely.' }}</strong><p>{{ testMode ? 'Editing your owner test account only. Changes stay in this browser; test keys never validate plugins. Nothing here changes real licenses.' : 'The owner account can practice grants, bans, holds, verification, IP edits, and deletion without the licensing backend. Discord sign-in must still work.' }}</p></div>
      <div class="staff-actions">
        <button v-if="!testMode && ownerVerified" type="button" :disabled="busy || verifyingOwner" @click="enterTestMode()">Open my editable test account</button>
        <button v-if="!ownerVerified" type="button" :disabled="busy || verifyingOwner" @click="verifyAccess">{{ verifyingOwner ? 'Verifying owner…' : 'Verify owner access' }}</button>
        <button v-if="testMode" type="button" :disabled="busy || verifyingOwner" @click="exitTestMode">Exit test mode · return to live</button>
        <button v-if="ownerVerified" type="button" :disabled="busy || verifyingOwner" @click="resetTestMode">Reset test data</button>
      </div>
      <p v-if="testError" class="staff-error" role="alert">{{ testError }}</p>
    </aside>
    <nav class="staff-navigation" aria-label="Administration workspaces">
      <button v-for="tab in availableViews" :key="tab.id" type="button" :aria-current="view === tab.id && !user ? 'page' : undefined" :disabled="submitting" @click="switchView(tab.id)"><small>{{ tab.number }}</small>{{ tab.label }}</button>
    </nav>
    <div class="staff-context"><span>{{ user ? `Customers / ${user.globalName || user.username || user.discordId}` : views.find(tab => tab.id === view)?.label }}</span><div><span v-if="lastUpdated">Updated {{ lastUpdated }}</span><button type="button" :disabled="busy" @click="user ? lookupUser(user.discordId) : loadView()">{{ loading ? 'Loading…' : 'Refresh view' }}</button></div></div>
    <p v-if="error" class="staff-message staff-error" role="alert">{{ error }}</p>
    <p v-if="notice" class="staff-message" role="status">{{ notice }}</p>
    <section v-if="licenseKey" class="staff-key" aria-label="New one-time license key">
      <div><strong>{{ testMode ? 'TEST-ONLY key' : 'One-time key' }} for {{ licenseKeyOwner }} — save it before leaving</strong><p>{{ testMode ? 'This simulated key cannot validate plugins.' : 'Issued keys are not included in exports or audit detail previews.' }}</p></div>
      <label>Issued license key<input :type="keyVisible ? 'text' : 'password'" :value="licenseKey" readonly autocomplete="off"></label>
      <div class="staff-actions"><button type="button" @click="keyVisible = !keyVisible">{{ keyVisible ? 'Hide key' : 'Reveal key' }}</button><button type="button" @click="copyText(licenseKey, 'License key')">Copy key</button><button type="button" @click="clearKey">Dismiss key</button></div>
    </section>
    <p v-if="loading && !loaded" class="staff-loading" role="status">Loading authorized workspace data…</p>

    <section v-if="!user && view === 'customers'" class="staff-panel">
      <header><div><p class="staff-eyebrow">CUSTOMER DIRECTORY</p><h2>Find the right account.</h2></div><span v-if="loaded" class="staff-badge">{{ filteredCustomers.length }} connected on this page</span></header>
      <form class="staff-search" @submit.prevent="searchCustomers"><label for="customer-search">Search usernames or open a Discord ID</label><div><input id="customer-search" v-model="query" maxlength="32" autocomplete="off" placeholder="Username, display name, or full Discord ID"><button class="staff-primary" type="submit" :disabled="busy">Find customer</button></div></form>
      <div v-if="loaded" class="staff-toolbar"><label>Filter loaded page<select v-model="customerFilter"><option value="all">All accounts</option><option value="restricted">Banned or on hold</option><option value="unverified">Not verified</option></select></label><label>Sort this page<select v-model="customerSort"><option value="name">Name A–Z</option><option value="licenses">Most licenses</option></select></label><span>{{ filteredCustomers.length }} / {{ customers.length }} on this page</span></div>
      <div v-if="loaded && filteredCustomers.length" class="staff-customers">
        <button v-for="customer in filteredCustomers" :key="customer.discordId" type="button" :disabled="busy" @click="lookupUser(customer.discordId)">
          <span class="staff-avatar" aria-hidden="true">{{ (customer.globalName || customer.username || '#').slice(0, 2).toUpperCase() }}</span>
          <span class="staff-customer-name"><strong>{{ customer.globalName || customer.username || 'Discord name not synced' }}</strong><small>{{ customer.username ? `@${customer.username} / ` : '' }}{{ customer.discordId }}</small></span>
          <span class="staff-customer-status"><b v-if="customer.banned" class="staff-badge">Banned</b><b v-if="customer.onHold" class="staff-badge">On hold</b><small>{{ customer.verificationStatus.replaceAll('_', ' ') }}</small></span>
          <span class="staff-license-count">{{ customer.licenseCount }}<small>licenses →</small></span>
        </button>
      </div>
      <p v-else-if="loaded" class="staff-empty">No connected website accounts match this search and page filter. Check other pages or ask the customer to sign in.</p>
      <p class="staff-note">Only customers who have connected their Discord account to the website are shown. Filters and sorting apply to the loaded page; the page count also includes unconnected licensing records.</p>
    </section>

    <template v-if="user && loaded">
      <button class="staff-back" type="button" :disabled="busy" @click="switchView('customers')">← Back to customers</button>
      <section class="staff-profile">
        <span class="staff-avatar" aria-hidden="true">{{ (user.globalName || user.username || '#').slice(0, 2).toUpperCase() }}</span>
        <div><p class="staff-eyebrow">CUSTOMER PROFILE</p><h2>{{ user.globalName || user.username || 'Discord customer' }}</h2><p>{{ user.username ? `@${user.username} / ` : '' }}{{ user.discordId }}</p><button type="button" :disabled="busy" @click="copyText(user.discordId, 'Discord ID')">Copy Discord ID</button></div>
        <div class="staff-profile-state"><span class="staff-badge">{{ user.deleted ? 'Deleted account' : user.banned ? 'Banned' : user.onHold ? 'On hold' : 'No account restriction' }}</span><span class="staff-badge">{{ user.verificationStatus.replaceAll('_', ' ') }}</span></div>
      </section>
      <nav class="staff-navigation" aria-label="Customer profile areas">
        <button type="button" :aria-pressed="profileArea === 'licenses'" :disabled="busy" @click="profileArea = 'licenses'">Licenses &amp; plugins</button>
        <button type="button" :aria-pressed="profileArea === 'account'" :disabled="busy" @click="profileArea = 'account'; selectedLicenseId = ''; clearInspectionKey()">Account &amp; verification</button>
      </nav>
      <StaffMemberPoints v-if="can('points.manage') && !testMode" :key="user.discordId" :user-id="user.discordId" :disabled="busy || user.deleted" />
      <div class="staff-columns">
        <section v-if="profileArea === 'account'" class="staff-panel">
          <p class="staff-eyebrow">ACCOUNT CONTROLS</p><h2>Access &amp; verification</h2>
          <dl class="staff-facts"><div><dt>Ban reason</dt><dd>{{ user.banReason || 'None recorded' }}</dd></div><div><dt>Hold reason</dt><dd>{{ user.holdReason || 'None recorded' }}</dd></div><div><dt>Verification</dt><dd>{{ user.verificationReason || 'No reason recorded' }}<small>{{ formatDate(user.verificationRequestedAt, 'No request recorded') }}</small></dd></div></dl>
          <label class="staff-field">Reason for next action<input v-model="reason" maxlength="500" placeholder="Reason recorded in audit history" :disabled="busy"></label>
          <div class="staff-actions">
            <button type="button" :disabled="busy || user.deleted || !can('customers.restrict')" :class="{ 'staff-danger': !user.banned }" @click="user.banned ? perform(`/users/${user.discordId}/unban`, undefined, 'Account unbanned.') : confirmAction('Ban this customer? Future license validation will be blocked.', `/users/${user.discordId}/ban`, 'Account banned.')">{{ user.banned ? 'Remove ban' : 'Ban account' }}</button>
            <button type="button" :disabled="busy || user.deleted || !can(user.onHold ? 'customers.restrict' : 'customers.hold')" @click="user.onHold ? perform(`/users/${user.discordId}/release`, undefined, 'Hold released.') : confirmAction('Place this customer on hold? Future license validation will be blocked.', `/users/${user.discordId}/hold`, 'Customer placed on hold.')">{{ user.onHold ? 'Release hold' : 'Place on hold' }}</button>
            <button type="button" :disabled="busy || user.deleted || !can('customers.verify')" @click="perform(`/users/${user.discordId}/verification-request`, { reason: reason.trim() || undefined }, 'Verification request recorded; no automatic notification was sent.')">Request verification</button>
            <button type="button" :disabled="busy || user.deleted || !can('customers.verify') || user.verificationStatus === 'verified'" @click="perform(`/users/${user.discordId}/verify`, undefined, 'Account marked verified.')">Mark verified</button>
          </div>
          <p class="staff-note">Bans and holds block future validation, not existing sessions. Verification requests are recorded only; contact the customer separately.</p>
          <details v-if="can('customers.delete')" class="staff-danger-zone"><summary>Danger zone</summary><p>Deletion revokes active licenses, clears IP/server bindings, and erases profile details. Minimal audit history is retained.</p><button class="staff-danger" type="button" :disabled="busy || user.deleted" @click="deleteCustomer">Permanently delete customer</button></details>
        </section>
        <section v-if="profileArea === 'licenses' && can('licenses.grant') && can('plugins.view')" class="staff-panel">
          <p class="staff-eyebrow">ISSUE AN ENTITLEMENT</p><h2>Grant a license</h2>
          <p class="staff-note">Creates a license in the same service used by the Discord bot, returns a one-time key, and notifies the customer on the website. It does not refresh BuiltByBit purchases or rotate their shared key.</p>
          <form @submit.prevent="grantLicense">
            <label class="staff-field">Plugin<select v-model="grantProductId" :disabled="busy || user.deleted"><option disabled value="">Select a plugin</option><option v-for="option in grantOptions" :key="option.id" :value="option.productId" :disabled="!!option.reason">{{ option.name }}{{ option.reason ? ` — ${option.reason}` : '' }}</option></select></label>
            <label class="staff-field">Expires at · local time<input v-model="grantExpiresAt" type="datetime-local" :disabled="busy || user.deleted"><small>Leave blank for a lifetime license. Expiry must be in the future.</small></label>
            <label class="staff-field"><span class="staff-points-toggle"><input v-model="giveLumenPoints" type="checkbox" :disabled="busy || user.deleted"> Give Lumen Points</span><small>One award per member/plugin at the published USD catalog price. Paid purchases are not credited twice; trials and points-shop free products are excluded. Unpriced products wait for catalog setup. Loyalty milestone bonuses are separate.</small></label>
            <button class="staff-primary" type="submit" :disabled="busy || user.deleted || !grantProductId">Review &amp; create license</button>
          </form>
          <p class="staff-note">Only documented plugins matched to an active licensing product with a linked plugin can be selected. Unavailable entries need setup in the licensing service; coming-soon plugins cannot be granted.</p>
        </section>
        <section v-if="profileArea === 'licenses' && can('licenses.grant') && can('plugins.view')" class="staff-panel staff-bulk-grant">
          <p class="staff-eyebrow">BULK GIVE / THIS CUSTOMER</p><h2>Build their plugin collection.</h2>
          <p class="staff-note">Give any number of plugins to {{ user.globalName || user.username || user.discordId }}. Newly registered products appear here automatically; refresh to load registry changes.</p>
          <StaffPluginGrantPicker v-model="selectedGrantProducts" :options="bulkGrantOptions" :owned-product-ids="ownedGrantProductIds" :disabled="busy || user.deleted" />
          <label class="staff-field"><span class="staff-points-toggle"><input v-model="giveLumenPoints" type="checkbox" :disabled="busy || user.deleted"> Give Lumen Points for these grants</span></label>
          <div class="staff-grant-summary">
            <div><small>ACCESS DURATION</small><strong>{{ grantExpiresAt ? formatDate(grantExpiresAt) : 'Lifetime access' }}</strong><span>{{ grantExpiresAt ? 'Uses the expiry set in Grant a license.' : 'Set an expiry in Grant a license for temporary access.' }}</span></div>
            <button type="button" class="staff-primary" :disabled="busy || user.deleted || !selectedGrantProducts.length" @click="customerLicenseBatch('grant')">{{ submitting ? 'Processing...' : `Review & bulk give${selectedGrantProducts.length ? ` (${selectedGrantProducts.length})` : ''}` }}</button>
          </div>
          <p class="staff-grant-footnote">Each grant sends a website notification. License keys stay private.</p>
        </section>
      </div>
    </template>

    <section v-if="batchResults.length && profileArea === 'licenses'" class="staff-panel" aria-label="Bulk license results">
      <h2>Batch results</h2><div v-for="result in batchResults" :key="result.id"><strong>{{ batchItemName(result.id) }} · {{ result.state.replaceAll('_', ' ') }}</strong><p>{{ result.message }}</p></div>
    </section>
    <section v-if="loaded && (user ? profileArea === 'licenses' : view === 'licenses')" class="staff-panel">
      <header><div><p class="staff-eyebrow">{{ user ? 'CUSTOMER ENTITLEMENTS' : 'LICENSE INVENTORY' }}</p><h2>Licenses &amp; plugins</h2></div><button type="button" :disabled="busy || !filteredLicenses.length" @click="exportLicenses">Export displayed CSV</button></header>
      <p class="staff-note">{{ user ? 'Metrics cover this customer profile.' : 'Metrics, filters, and sorting cover the loaded inventory page. Open a customer to grant or take their licenses.' }} Expiring means active and due within 30 days.</p>
      <div v-if="user && can('licenses.revoke')" class="staff-toolbar">
        <label>Reason for taking licenses<input v-model="reason" maxlength="500" :disabled="busy" placeholder="Optional reason saved in licensing audit"></label>
        <button type="button" class="staff-danger" :disabled="busy || user.deleted || !selectedLicenseIds.length" @click="customerLicenseBatch('revoke')">Take selected licenses · {{ selectedLicenseIds.length }}</button>
        <button type="button" :disabled="busy || !selectedLicenseIds.length" @click="selectedLicenseIds = []">Clear selection</button>
      </div>
      <div class="staff-metrics">
        <button type="button" :disabled="busy" @click="licenseFilter = 'active'"><small>ACTIVE</small><strong>{{ licenseStats.active }}</strong></button>
        <button type="button" :disabled="busy" @click="licenseFilter = 'expiring'"><small>EXPIRING / 30D</small><strong>{{ licenseStats.expiring }}</strong></button>
        <button type="button" :disabled="busy" @click="licenseFilter = 'no-ips'"><small>NO ALLOWED IP</small><strong>{{ licenseStats.noIps }}</strong></button>
        <button type="button" :disabled="busy" @click="licenseFilter = 'never-validated'"><small>NEVER VALIDATED</small><strong>{{ licenseStats.neverValidated }}</strong></button>
      </div>
      <div class="staff-toolbar">
        <label class="staff-grow">Search loaded licenses<input v-model="licenseSearch" type="search" placeholder="License, owner, IP, or server ID"></label>
        <label>Status / attention<select v-model="licenseFilter"><option value="all">All licenses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="revoked">Revoked</option><option value="expired">Expired</option><option value="unknown">Unknown status</option><option value="expiring">Expiring in 30 days</option><option value="no-ips">No allowed IP</option><option value="never-validated">Never validated</option></select></label>
        <label>Product<select v-model="productFilter"><option value="">All products</option><option v-for="id in licenseProducts" :key="id" :value="id">{{ productName(id) }}</option></select></label>
        <label>Sort<select v-model="licenseSort"><option value="product">Product A–Z</option><option value="expiry">Nearest expiry</option><option value="validation">Latest validation</option></select></label>
      </div>
      <div class="staff-results"><span>{{ filteredLicenses.length }} / {{ sourceLicenses.length }} licenses shown</span><button type="button" @click="resetLicenseFilters">Clear filters</button></div>
      <div v-if="filteredLicenses.length" class="staff-table-scroll" tabindex="0" aria-label="License inventory table">
        <table class="staff-table"><thead><tr><th v-if="user && can('licenses.revoke')">Select</th><th>Product / license</th><th>Customer</th><th>Status</th><th>Expiry</th><th>IPs</th><th>Last validation</th><th><span class="staff-sr-only">Actions</span></th></tr></thead><tbody>
          <tr v-for="license in filteredLicenses" :key="license.licenseId" :class="{ 'staff-selected': selectedLicenseId === license.licenseId }"><td v-if="user && can('licenses.revoke')"><input v-model="selectedLicenseIds" type="checkbox" :value="license.licenseId" :aria-label="`Select ${productName(license.productId)} license ${license.licenseId}`" :disabled="busy || user.deleted || license.status === 'revoked' || (!selectedLicenseIds.includes(license.licenseId) && selectedLicenseIds.length >= 10)"></td><td><strong>{{ productName(license.productId) }}</strong><small>{{ license.licenseId }}</small></td><td><strong>{{ user?.globalName || user?.username || license.customerDiscordId }}</strong><small v-if="user?.username">@{{ user.username }}</small></td><td><span class="staff-badge" :data-status="effectiveLicenseStatus(license, clock)">{{ effectiveLicenseStatus(license, clock) }}</span></td><td>{{ formatDate(license.expiresAt, 'Lifetime') }}</td><td>{{ license.allowedIps.length }} / {{ license.maxAllowedIps === null ? 'Unlimited' : license.maxAllowedIps ?? '—' }}</td><td>{{ formatDate(license.lastValidatedAt) }}</td><td><button type="button" :disabled="busy" @click="inspectLicense(license)">{{ user ? 'Manage →' : 'Open customer →' }}</button></td></tr>
        </tbody></table>
      </div>
      <p v-else class="staff-empty">No licenses match these filters.</p>
    </section>

    <section v-if="loaded && profileArea === 'licenses' && selectedLicense" id="license-inspector" class="staff-panel staff-inspector" tabindex="-1">
      <header><div><p class="staff-eyebrow">LICENSE INSPECTOR / {{ productName(selectedLicense.productId) }}</p><h2>Network &amp; validation</h2></div><button type="button" :disabled="busy" @click="selectedLicenseId = ''; clearInspectionKey()">Close inspector</button></header>
      <p class="staff-license-id">{{ selectedLicense.licenseId }} <button type="button" @click="copyText(selectedLicense.licenseId, 'License ID')">Copy ID</button></p>
      <div v-if="can('licenses.keys')" class="staff-panel" aria-label="Inspected account license key">
        <h3>Account license key</h3>
        <p class="staff-note">The current shared key for this customer's account. It can cover multiple plugins; it is not a reconstruction of an old per-license key.</p>
        <p v-if="inspectedKeyLoading" role="status">Loading license key…</p>
        <p v-if="inspectedKeyError" role="alert" class="staff-error">{{ inspectedKeyError }}</p>
        <label v-if="inspectedLicenseKey" class="staff-field">License key<input :value="inspectedLicenseKey" readonly autocomplete="off" spellcheck="false" aria-label="Inspected license key"></label>
        <div class="staff-actions"><button v-if="inspectedLicenseKey" type="button" @click="copyText(inspectedLicenseKey, 'License key')">Copy license key</button><button v-if="!inspectedLicenseKey" type="button" :disabled="inspectedKeyLoading" @click="loadInspectedKey">Load key</button><button v-if="inspectedLicenseKey" type="button" @click="clearInspectionKey">Hide key</button></div>
      </div>
      <dl class="staff-facts staff-network-facts"><div><dt>API status</dt><dd>{{ selectedLicense.status }}</dd></div><div><dt>Expires</dt><dd>{{ formatDate(selectedLicense.expiresAt, 'Lifetime') }}</dd></div><div><dt>Bound server</dt><dd>{{ selectedLicense.serverId || 'Not bound' }}</dd></div><div><dt>Last validated server</dt><dd>{{ selectedLicense.lastValidatedServerId || 'Not reported' }}</dd></div><div><dt>Last validated</dt><dd>{{ formatDate(selectedLicense.lastValidatedAt) }}</dd></div></dl>
      <div v-if="can('licenses.status') || can('licenses.revoke')" class="staff-actions">
        <button v-if="can('licenses.status') && selectedLicense.status === 'active'" type="button" :disabled="busy || user?.deleted" @click="confirmAction('Suspend this license? It will stop validating until reactivated.', `/licenses/${selectedLicense.licenseId}/suspend`, 'License suspended.')">Suspend license</button>
        <button v-if="can('licenses.status') && selectedLicense.status === 'suspended'" type="button" :disabled="busy || user?.deleted" @click="perform(`/licenses/${selectedLicense.licenseId}/activate`, undefined, 'License reactivated.')">Reactivate license</button>
        <button v-if="can('licenses.revoke') && selectedLicense.status !== 'revoked'" class="staff-danger" type="button" :disabled="busy || user?.deleted" @click="confirmAction('Permanently revoke this license? This cannot be undone.', `/licenses/${selectedLicense.licenseId}/revoke`, 'License revoked.')">Revoke permanently</button>
      </div>
      <button v-if="can('licenses.delete') && selectedLicense.status === 'revoked' && !testMode" class="staff-danger" type="button" :disabled="busy || user?.deleted" @click="deleteSelectedLicense">Delete revoked license record</button>
      <p class="staff-note">The account reason field above is recorded for suspension/revocation. Reactivation does not change expiry or override an account ban/hold.</p>
      <form v-if="can('licenses.status') && selectedLicense.status !== 'revoked'" class="staff-inline-form" @submit.prevent="saveExpiration">
        <label class="staff-grow">Set expiration · local time<input v-model="editExpiresAt" type="datetime-local" required :disabled="busy || user?.deleted"><small>Choose a future date. This does not issue a new key. Updating a suspended license also reactivates it.</small></label>
        <button class="staff-primary" type="submit" :disabled="busy || user?.deleted || !editExpiresAt">Review &amp; save expiration</button>
      </form>
      <h3>Allowed IPs <span class="staff-badge">{{ selectedLicense.allowedIps.length }} / {{ selectedLicense.maxAllowedIps === null ? 'Unlimited' : selectedLicense.maxAllowedIps ?? '—' }}</span></h3>
      <div class="staff-ip-list"><div v-for="address in selectedLicense.allowedIps" :key="address"><code>{{ address }}</code><button v-if="can('licenses.ips')" type="button" :disabled="busy || user?.deleted || selectedLicense.status === 'revoked'" @click="removeIp(address)">Remove</button></div></div>
      <p v-if="!selectedLicense.allowedIps.length" class="staff-note">No allowed IPs. This license cannot validate.</p>
      <form v-if="can('licenses.ips') && (selectedLicense.maxAllowedIps == null || selectedLicense.allowedIps.length < selectedLicense.maxAllowedIps) && selectedLicense.status !== 'revoked'" class="staff-inline-form" @submit.prevent="addIp"><label class="staff-grow">New allowed IP<input v-model="ipAddress" maxlength="45" placeholder="Public IPv4 or IPv6" :disabled="busy || user?.deleted"></label><button class="staff-primary" type="submit" :disabled="busy || user?.deleted || !ipAddress.trim()">Add allowed IP</button></form>
    </section>

    <section v-if="loaded && can('audit.view') && (user || view === 'audit')" class="staff-panel">
      <header><div><p class="staff-eyebrow">{{ user ? 'CUSTOMER HISTORY' : 'GLOBAL AUDIT TRAIL' }}</p><h2>Every action, traceable.</h2></div><span class="staff-badge">{{ user ? profileAuditTotal : totals.audit }} events</span></header>
      <label class="staff-field">Filter loaded events<input v-model="auditSearch" type="search" placeholder="Action, actor, entity type, or entity ID"></label>
      <p class="staff-note">{{ filteredAudit.length }} / {{ auditEntries.length }} events on this page. Credential-named fields are redacted from details.</p>
      <div class="staff-audit"><details v-for="entry in filteredAudit" :key="entry.auditId"><summary><span><strong>{{ entry.action.replaceAll('.', ' ') }}</strong><small>{{ entry.actor }} / {{ entry.entityType }}</small></span><time :datetime="entry.createdAt">{{ formatDate(entry.createdAt) }}</time></summary><dl class="staff-facts"><div><dt>Event ID</dt><dd>{{ entry.auditId }}</dd></div><div><dt>Entity ID</dt><dd>{{ entry.entityId }}</dd></div></dl><pre>{{ JSON.stringify(redactAuditDetails(entry.details), null, 2) }}</pre></details></div>
      <p v-if="!filteredAudit.length" class="staff-empty">No audit events match this page filter.</p>
      <div v-if="auditMaxPage > 1" class="staff-pagination"><button type="button" :disabled="busy || auditCurrentPage <= 1" @click="loadAuditPage(auditCurrentPage - 1)">Previous events</button><span>Page {{ auditCurrentPage }} / {{ auditMaxPage }}</span><button type="button" :disabled="busy || auditCurrentPage >= auditMaxPage" @click="loadAuditPage(auditCurrentPage + 1)">Next events</button></div>
    </section>

    <StaffPluginRegistry v-if="loaded && !user && view === 'products' && can('plugins.view')" :request="adminRequest" :test-mode="testMode" :permissions="permissions" @products-loaded="products = $event" />
    <ProductReleaseManager v-if="!user && view === 'products' && !testMode" :permissions="permissions" :products="products" />
    <div v-if="loaded && !user && view !== 'audit' && view !== 'products'" class="staff-pagination"><button type="button" :disabled="busy || pages[view] <= 1" @click="loadView(pages[view] - 1)">Previous page</button><span>Page {{ pages[view] }} / {{ maxPage }} · {{ totals[view] }} total</span><button type="button" :disabled="busy || pages[view] >= maxPage" @click="loadView(pages[view] + 1)">Next page</button></div>
    <footer class="staff-footer">{{ testMode ? 'Local simulation only. Reset to undo all test edits; exit to return to the real API.' : 'Access is checked by the Worker on every live request. Administrator credentials never reach this page.' }}</footer>
    </template>
  </main>
</template>

<style scoped>
.admin-workspace { max-width: 1280px; margin: 0 auto; padding: 32px clamp(16px, 3vw, 40px) 70px; color: var(--vp-c-text-1); }
.staff-hero { position: relative; display: flex; align-items: flex-start; justify-content: space-between; gap: 20px; overflow: hidden; padding: clamp(24px, 4vw, 42px); border: 1px solid var(--lumen-card-border); border-radius: 22px; background: radial-gradient(ellipse at 100% 0, var(--vp-c-brand-soft), transparent 60%), var(--lumen-card-bg); backdrop-filter: blur(18px) saturate(170%); -webkit-backdrop-filter: blur(18px) saturate(170%); box-shadow: 0 14px 36px rgb(0 0 0 / 14%); }
.staff-eyebrow { margin: 0 0 8px; color: var(--vp-c-brand-1); font-size: .62rem; font-weight: 750; letter-spacing: .12em; }
.staff-hero h1 { margin: 15px 0 12px; font-size: clamp(1.9rem, 4vw, 3.2rem); line-height: 1.05; letter-spacing: -.055em; }
.staff-hero h1 span { color: var(--vp-c-brand-1); }
.staff-hero p:last-child { max-width: 500px; margin: 0; color: var(--vp-c-text-2); font-size: .9rem; line-height: 1.7; }
.staff-access { flex-shrink: 0; padding: 7px 10px; border: 1px solid var(--lumen-card-border); border-radius: 7px; color: var(--vp-c-brand-1); font-size: .65rem; }
.staff-test-mode { margin: 18px 0; padding: 18px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.staff-test-mode.is-testing { border: 2px solid var(--vp-c-warning-1); background: var(--vp-c-warning-soft); }
.staff-test-mode strong { font-size: .82rem; }
.staff-test-mode p { margin: 7px 0; color: var(--vp-c-text-2); font-size: .76rem; line-height: 1.7; }
.staff-navigation { display: flex; gap: 5px; margin: 22px 0; padding: 5px; overflow-x: auto; border: 1px solid var(--lumen-card-border); border-radius: 999px; background: var(--lumen-card-bg); backdrop-filter: blur(14px) saturate(160%); -webkit-backdrop-filter: blur(14px) saturate(160%); }
.admin-workspace button { padding: 8px 12px; border: 1px solid var(--vp-c-divider); border-radius: 999px; background: var(--vp-c-bg); color: var(--vp-c-text-1); cursor: pointer; font: inherit; font-size: .76rem; font-weight: 600; transition: background .16s, border-color .16s, transform .16s; }
.admin-workspace button:hover:not(:disabled) { border-color: var(--vp-c-brand-1); background: var(--vp-c-brand-soft); }
.admin-workspace button:disabled { opacity: .5; cursor: not-allowed; }
.admin-workspace :is(button, input, select, summary):focus-visible, .staff-table-scroll:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 3px; }
.staff-navigation :is(button,a) { display: flex; flex: 1; align-items: center; justify-content: center; gap: 12px; white-space: nowrap; border: 0; border-radius: 999px; background: transparent; padding: 12px 16px; font-size: .76rem; font-weight: 600; line-height: 1.4; text-decoration: none; }
.staff-navigation a:hover, .staff-navigation button[aria-pressed=true] { background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); }
.staff-navigation small { font: .65rem var(--vp-font-family-mono); color: var(--vp-c-text-3); }
.staff-navigation button[aria-current=page] { background: var(--vp-c-bg); color: var(--vp-c-brand-1); box-shadow: 0 2px 6px #0000000a; }
.staff-context { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin: 18px 0; color: var(--vp-c-text-2); font-size: .73rem; }
.staff-context > div { display: flex; align-items: center; gap: 12px; }
.staff-panel, .staff-profile { margin: 18px 0; padding: clamp(18px, 2.5vw, 28px); border: 1px solid var(--lumen-card-border); border-radius: 18px; background: var(--lumen-card-bg); backdrop-filter: blur(16px) saturate(170%); -webkit-backdrop-filter: blur(16px) saturate(170%); box-shadow: 0 8px 22px rgb(0 0 0 / 10%); }
.staff-panel > header { display: flex; align-items: center; justify-content: space-between; gap: 15px; flex-wrap: wrap; }
.admin-workspace h2 { margin: 0 0 8px; padding: 0; border: 0; font-size: clamp(1.1rem, 2vw, 1.5rem); line-height: 1.3; letter-spacing: -.035em; }
.admin-workspace h3 { margin: 20px 0 12px; font-size: 1rem; }
.staff-search { margin: 24px 0 18px; }
.staff-search label, .staff-field, .staff-inline-form label, .staff-key label { display: grid; gap: 7px; font-size: .77rem; font-weight: 600; }
.staff-search > div, .staff-inline-form { display: flex; align-items: flex-end; gap: 10px; margin-top: 8px; }
.staff-search input { flex: 1; }
.admin-workspace :is(input, select) { display: block; width: 100%; min-width: 0; padding: 10px 12px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: .8rem; }
.staff-field { margin: 18px 0; }
.staff-field small { color: var(--vp-c-text-2); font-size: .7rem; font-weight: 400; line-height: 1.6; }
.staff-points-toggle { display: flex; align-items: center; gap: 8px; }
.staff-points-toggle input[type=checkbox] { width: 16px; height: 16px; padding: 0; accent-color: var(--vp-c-brand-1); }
.staff-toolbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 12px; margin: 22px 0 18px; }
.staff-toolbar label { display: grid; flex: 1; min-width: 135px; gap: 6px; color: var(--vp-c-text-2); font-size: .7rem; }
.staff-toolbar > span { margin-left: auto; padding-bottom: 10px; color: var(--vp-c-text-3); font-size: .7rem; }
.staff-toolbar .staff-grow { flex: 2; min-width: 190px; }
.staff-grow { flex: 1; min-width: 0; }
.admin-workspace .staff-primary { padding: 10px 15px; border-color: transparent; background: linear-gradient(135deg, #7c3aed, #c026d3); color: white; box-shadow: 0 8px 20px rgb(168 85 247 / 32%); }
.admin-workspace .staff-primary:hover:not(:disabled) { filter: brightness(1.08); color: white; }
.staff-customers { display: grid; gap: 8px; }
.staff-customers > button { display: flex; align-items: center; gap: 16px; width: 100%; padding: 16px; text-align: left; }
.staff-avatar { display: grid; flex-shrink: 0; width: 40px; height: 40px; place-items: center; border: 1px solid var(--lumen-card-border); border-radius: 12px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-size: .8rem; font-weight: 750; }
.staff-customer-name { display: grid; flex: 1; min-width: 0; gap: 3px; }
.staff-customer-name strong { font-size: .83rem; overflow-wrap: anywhere; }
.staff-customer-name small, .staff-customer-status small { color: var(--vp-c-text-2); font-size: .68rem; overflow-wrap: anywhere; }
.staff-customer-status { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 7px; max-width: 200px; }
.staff-license-count { display: grid; min-width: 58px; gap: 3px; text-align: right; font-size: 1.15rem; }
.staff-license-count small { color: var(--vp-c-text-3); font-size: .65rem; }
.staff-badge { display: inline-flex; align-items: center; gap: 4px; padding: 4px 9px; border: 1px solid var(--vp-c-divider); border-radius: 999px; color: var(--vp-c-text-2); font-size: .65rem; font-weight: 600; line-height: 1.6; text-transform: capitalize; }
.staff-badge[data-status]::before { font-size: .72rem; line-height: 1; }
.staff-badge[data-status=active]::before { content: '✅'; }
.staff-badge[data-status=revoked]::before, .staff-badge[data-status=expired]::before { content: '⛔'; }
.staff-badge[data-status=suspended]::before { content: '⏸️'; }
.staff-badge[data-status=active] { border-color: var(--vp-c-brand-2); color: var(--vp-c-brand-1); }
.staff-badge:is([data-status=revoked], [data-status=expired]) { border-color: var(--vp-c-danger-2); color: var(--vp-c-danger-1); }
.staff-badge[data-status=suspended] { border-color: var(--vp-c-warning-2); color: var(--vp-c-warning-1); }
.staff-note, .staff-empty, .staff-footer { color: var(--vp-c-text-2); font-size: .76rem; line-height: 1.7; }
.staff-empty { padding: 30px 16px; border: 1px dashed var(--vp-c-divider); border-radius: 10px; text-align: center; }
.staff-message, .staff-loading { padding: 13px 16px; border: 1px solid var(--vp-c-brand-2); border-radius: 10px; background: var(--vp-c-brand-soft); color: var(--vp-c-text-1); font-size: .85rem; line-height: 1.6; overflow-wrap: anywhere; }
.staff-loading { border-color: var(--vp-c-divider); background: var(--vp-c-bg-soft); }
.staff-error { border-color: var(--vp-c-danger-2); background: var(--vp-c-danger-soft); color: var(--vp-c-danger-1); }
.staff-key { display: grid; gap: 12px; padding: 22px; border: 1px solid var(--vp-c-brand-1); border-radius: 15px; background: var(--vp-c-brand-soft); }
.staff-key strong { font-size: .85rem; }
.staff-key p { margin: 5px 0 0; color: var(--vp-c-text-2); font-size: .75rem; }
.staff-key input { font-family: var(--vp-font-family-mono); }
.staff-profile { display: flex; align-items: flex-start; gap: 18px; }
.staff-profile > div:nth-child(2) { flex: 1; min-width: 0; }
.staff-profile p:not(.staff-eyebrow) { margin: 4px 0 12px; color: var(--vp-c-text-2); font: .75rem var(--vp-font-family-mono); overflow-wrap: anywhere; }
.staff-profile-state { display: flex; flex-direction: column; align-items: flex-end; gap: 7px; }
.staff-back { margin-top: 6px; }
.staff-columns { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); align-items: start; gap: 18px; }
.staff-columns .staff-panel { margin: 0; }
.staff-bulk-grant { min-width: 0; background: radial-gradient(ellipse at 100% 0, var(--vp-c-brand-soft), transparent 55%), var(--vp-c-bg-soft); }
.staff-grant-summary { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 16px; margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--vp-c-divider); }
.staff-grant-summary > div { display: grid; gap: 5px; min-width: 0; }
.staff-grant-summary small { color: var(--vp-c-text-3); font-size: .58rem; font-weight: 650; letter-spacing: .1em; }
.staff-grant-summary strong { font-size: .8rem; }
.staff-grant-summary span, .staff-grant-footnote { color: var(--vp-c-text-2); font-size: .68rem; line-height: 1.6; }
.staff-grant-footnote { margin: 12px 0 0; }
.staff-facts { margin: 18px 0; font-size: .76rem; }
.staff-facts > div { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 12px; padding: 9px 0; border-bottom: 1px solid var(--vp-c-divider); }
.staff-facts dt { color: var(--vp-c-text-2); }
.staff-facts dd { margin: 0; overflow-wrap: anywhere; }
.staff-facts small { display: block; margin-top: 5px; color: var(--vp-c-text-3); font-size: .68rem; }
.staff-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
.admin-workspace .staff-danger { border-color: var(--vp-c-danger-2); background: var(--vp-c-danger-soft); color: var(--vp-c-danger-1); }
.staff-danger-zone { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--vp-c-divider); color: var(--vp-c-danger-1); font-size: .75rem; }
.staff-danger-zone summary { cursor: pointer; }
.staff-danger-zone p { color: var(--vp-c-text-2); line-height: 1.6; }
.staff-metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 22px 0; }
.staff-metrics button { display: grid; justify-items: start; gap: 10px; padding: 18px; text-align: left; border-radius: 16px; background: var(--lumen-card-bg); box-shadow: 0 6px 16px rgb(0 0 0 / 8%); }
.staff-metrics button:hover:not(:disabled) { transform: translateY(-1px); }
.staff-metrics small { color: var(--vp-c-text-2); font-size: .6rem; letter-spacing: .08em; }
.staff-metrics strong { font-size: 1.65rem; font-weight: 650; }
.staff-results { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; color: var(--vp-c-text-2); font-size: .7rem; }
.staff-table-scroll { width: 100%; overflow-x: auto; border: 1px solid var(--lumen-card-border); border-radius: 14px; }
.staff-table { width: 100%; border-collapse: collapse; text-align: left; font-size: .72rem; white-space: nowrap; }
.staff-table th { padding: 12px; background: var(--lumen-card-bg); color: var(--vp-c-text-2); font-size: .64rem; font-weight: 600; }
.staff-table td { padding: 13px 12px; border-top: 1px solid var(--vp-c-divider); background: var(--lumen-card-bg); }
.staff-table td:first-child { white-space: normal; min-width: 190px; }
.staff-table strong { display: block; font-size: .78rem; }
.staff-table small { display: block; margin-top: 5px; color: var(--vp-c-text-3); font: .63rem var(--vp-font-family-mono); overflow-wrap: anywhere; }
.staff-table .staff-selected td { background: var(--vp-c-brand-soft); }
.staff-table button { font-size: .68rem; }
.staff-inspector { border-color: var(--vp-c-brand-2); scroll-margin-top: 85px; }
.staff-license-id { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; overflow-wrap: anywhere; font: .75rem var(--vp-font-family-mono); }
.staff-network-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 0 22px; }
.staff-ip-list { display: grid; gap: 8px; }
.staff-ip-list > div { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); }
.staff-ip-list code { overflow-wrap: anywhere; font: .75rem var(--vp-font-family-mono); }
.staff-audit { display: grid; gap: 8px; }
.staff-audit details { padding: 16px; border: 1px solid var(--vp-c-divider); border-radius: 10px; background: var(--vp-c-bg); }
.staff-audit summary { display: flex; justify-content: space-between; gap: 16px; cursor: pointer; }
.staff-audit summary > span { display: grid; gap: 5px; min-width: 0; }
.staff-audit strong { font-size: .8rem; overflow-wrap: anywhere; }
.staff-audit small, .staff-audit time { color: var(--vp-c-text-2); font-size: .68rem; overflow-wrap: anywhere; }
.staff-audit time { flex-shrink: 0; }
.staff-audit pre { max-height: 300px; margin: 16px 0 0; padding: 14px; overflow: auto; border-radius: 8px; background: var(--vp-c-bg-soft); font: .7rem/1.7 var(--vp-font-family-mono); }
.staff-products { display: grid; gap: 10px; }
.staff-products article { display: flex; align-items: center; gap: 14px; padding: 18px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg); }
.staff-products article > div { flex: 1; min-width: 0; }
.staff-products h3 { margin: 0 0 5px; font-size: .9rem; overflow-wrap: anywhere; }
.staff-products code { color: var(--vp-c-text-2); font-size: .7rem; overflow-wrap: anywhere; }
.staff-pagination { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 15px; margin: 24px 0 0; font-size: .75rem; color: var(--vp-c-text-2); }
.staff-footer { margin-top: 30px; text-align: center; font-size: .65rem; }
.staff-sr-only { position: absolute; left: 0; top: 0; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
@media (max-width: 900px) { .staff-columns { grid-template-columns: 1fr; } .staff-hero { flex-direction: column; } .staff-network-facts { grid-template-columns: 1fr; } }
@media (max-width: 600px) {
  .staff-navigation { gap: 2px; } .staff-navigation button { min-width: 145px; padding: 11px; }
  .staff-customers > button { flex-wrap: wrap; gap: 12px; } .staff-customer-name { flex-basis: calc(100% - 60px); } .staff-customer-status { flex: 1; max-width: none; justify-content: flex-start; margin-left: 52px; }
  .staff-search > div, .staff-inline-form { flex-direction: column; align-items: stretch; } .staff-search input { width: 100%; }
  .staff-profile { flex-wrap: wrap; } .staff-profile-state { flex-basis: 100%; align-items: flex-start; flex-direction: row; flex-wrap: wrap; margin-left: 58px; }
  .staff-metrics { grid-template-columns: 1fr 1fr; } .staff-metrics button { padding: 13px; }
  .staff-audit summary { flex-direction: column; gap: 8px; } .staff-products article { flex-wrap: wrap; } .staff-products article > div { flex-basis: calc(100% - 60px); }
}
@media (prefers-reduced-motion: reduce) { .admin-workspace button { transition: none; } }
</style>
