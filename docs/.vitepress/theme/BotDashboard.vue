<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { getDiscordSession } from './discord-session'

interface Channel { id: string; name: string; parentId: string | null }
interface Role { id: string; name: string; color: string; position: number }
interface Ticket { channel_id: string; guild_id: string; opener_id: string; category_key: string; status: string; created_at: string; closed_at: string | null }
interface Application { id: string; applicant_id: string; role_key: string; answers: Record<string, string>; status: string; reviewer_id: string | null; created_at: string; decided_at: string | null }
interface Giveaway { message_id: string; channel_id: string; host_id: string; prize: string; winner_count: number; ends_at: string; ended: number; entries: string[]; winners: string[]; created_at: string }
interface Poll { message_id: string; channel_id: string; author_id: string; question: string; options: string[]; votes: Record<string, number>; closed: number; created_at: string }

type RuleItem = { heading: string; body: string }
type LinkItem = { label: string; url: string }
type TierItem = { name: string; price: string; body: string }
type TicketFormField = { label: string; style: 'short' | 'paragraph'; required: boolean }
type CategoryItem = { key: string; label: string; emoji: string; description: string; openingMessage?: string; parentCategoryId?: string | null; form?: { enabled: boolean; fields: TicketFormField[] } }
type RoleItem = { key: string; label: string; emoji: string; questions: string[] }

interface BotConfig {
  setupComplete: boolean
  welcome: { enabled: boolean; channelId: string | null; title: string; message: string; showAvatar: boolean }
  rules: { channelId: string | null; title: string; rules: RuleItem[] }
  wiki: { channelId: string | null; links: LinkItem[]; plugins: unknown[] }
  prices: { channelId: string | null; tiers: TierItem[]; note: string }
  tickets: { panelChannelId: string | null; staffRoleIds: string[]; categories: CategoryItem[]; transcriptChannelId: string | null; openingMessage: string; parentCategoryId: string | null }
  applications: { panelChannelId: string | null; pendingChannelId: string | null; acceptedChannelId: string | null; declinedChannelId: string | null; reviewerRoleIds: string[]; roles: RoleItem[] }
  giveaways: { defaultChannelId: string | null }
}

type Tab = 'overview' | 'welcome' | 'rules' | 'wiki' | 'prices' | 'tickets' | 'applications' | 'giveaways' | 'polls'
const tabs: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'welcome', label: 'Welcome' },
  { id: 'rules', label: 'Rules' },
  { id: 'wiki', label: 'Wiki' },
  { id: 'prices', label: 'Prices' },
  { id: 'tickets', label: 'Tickets' },
  { id: 'applications', label: 'Applications' },
  { id: 'giveaways', label: 'Giveaways' },
  { id: 'polls', label: 'Polls' },
]

const signedIn = ref(false)
const loading = ref(false)
const forbidden = ref(false)
const error = ref('')
const tab = ref<Tab>('overview')
const status = ref<{ ok: boolean; ready: boolean; guildCount: number } | null>(null)
const config = ref<BotConfig | null>(null)
const channels = ref<Channel[]>([])
const roles = ref<Role[]>([])
const tickets = ref<Ticket[]>([])
const applications = ref<Application[]>([])
const giveaways = ref<Giveaway[]>([])
const polls = ref<Poll[]>([])
const saving = reactive<Record<string, boolean>>({})
const saveMessage = reactive<Record<string, string>>({})
const acting = reactive<Record<string, boolean>>({})

const channelLabel = (id: string | null) => (id ? channels.value.find((c) => c.id === id)?.name ?? `#${id}` : 'Not set')
const openTickets = computed(() => tickets.value.filter((t) => t.status !== 'closed'))
const closedTickets = computed(() => tickets.value.filter((t) => t.status === 'closed').slice(0, 25))
const pendingApplications = computed(() => applications.value.filter((a) => a.status === 'pending'))
const decidedApplications = computed(() => applications.value.filter((a) => a.status !== 'pending').slice(0, 25))
const activeGiveaways = computed(() => giveaways.value.filter((g) => !g.ended))
const endedGiveaways = computed(() => giveaways.value.filter((g) => g.ended).slice(0, 25))

function workerBase() {
  const configured = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!configured) throw new Error('The admin API must be configured.')
  const url = new URL(configured, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '')
  url.search = ''
  return url.toString()
}

async function botRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getDiscordSession()
  if (!token) throw new Error('Sign in with an authorized Discord account.')
  let response: Response
  try {
    response = await fetch(`${workerBase()}/admin/bot${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    })
  } catch {
    throw new Error('The bot dashboard API could not be reached.')
  }
  let result: T & { error?: string }
  try { result = await response.json() }
  catch { throw new Error(`The bot dashboard returned a non-JSON response (${response.status}).`) }
  if (response.status === 401 || response.status === 403) { forbidden.value = true; throw new Error(result.error ?? 'Access denied.') }
  if (!response.ok) throw new Error(result.error ?? `Bot dashboard request failed (${response.status}).`)
  return result
}

async function loadAll() {
  if (!signedIn.value) return
  loading.value = true; error.value = ''; forbidden.value = false
  try {
    const [statusResult, configResult, channelsResult, rolesResult, ticketsResult, applicationsResult, giveawaysResult, pollsResult] = await Promise.all([
      botRequest<{ ok: boolean; ready: boolean; guildCount: number }>('/status'),
      botRequest<BotConfig>('/config'),
      botRequest<Channel[]>('/channels'),
      botRequest<Role[]>('/roles'),
      botRequest<Ticket[]>('/tickets'),
      botRequest<Application[]>('/applications'),
      botRequest<Giveaway[]>('/giveaways'),
      botRequest<Poll[]>('/polls'),
    ])
    status.value = statusResult; config.value = configResult; channels.value = channelsResult; roles.value = rolesResult
    tickets.value = ticketsResult; applications.value = applicationsResult; giveaways.value = giveawaysResult; polls.value = pollsResult
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not load the bot dashboard.'
  } finally {
    loading.value = false
  }
}

async function saveSection(key: keyof BotConfig, label: string) {
  if (!config.value) return
  saving[key] = true; saveMessage[key] = ''
  try {
    const patch = { [key]: config.value[key] }
    config.value = await botRequest<BotConfig>('/config', { method: 'PATCH', body: JSON.stringify(patch) })
    saveMessage[key] = `${label} saved.`
  } catch (requestError) {
    saveMessage[key] = requestError instanceof Error ? requestError.message : 'Save failed.'
  } finally {
    saving[key] = false
  }
}

const postChannel = reactive<Record<string, string>>({})
async function postPanel(panel: 'rules' | 'wiki' | 'prices' | 'tickets' | 'applications') {
  const channelId = postChannel[panel]
  if (!channelId) { saveMessage[panel] = 'Choose a channel first.'; return }
  saving[`post:${panel}`] = true
  try {
    await botRequest(`/post/${panel}`, { method: 'POST', body: JSON.stringify({ channelId }) })
    saveMessage[panel] = 'Posted to Discord.'
    if (config.value) await loadAll()
  } catch (requestError) {
    saveMessage[panel] = requestError instanceof Error ? requestError.message : 'Post failed.'
  } finally {
    saving[`post:${panel}`] = false
  }
}

async function closeTicket(ticket: Ticket) {
  acting[ticket.channel_id] = true
  try {
    await botRequest(`/tickets/${ticket.channel_id}/close`, { method: 'POST', body: '{}' })
    await loadAll()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not close the ticket.'
  } finally {
    acting[ticket.channel_id] = false
  }
}

async function decideApplication(application: Application, decision: 'accepted' | 'declined') {
  acting[application.id] = true
  try {
    await botRequest(`/applications/${application.id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) })
    await loadAll()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not record the decision.'
  } finally {
    acting[application.id] = false
  }
}

async function giveawayAction(giveaway: Giveaway, action: 'end' | 'reroll') {
  acting[giveaway.message_id] = true
  try {
    await botRequest(`/giveaways/${giveaway.message_id}/${action}`, { method: 'POST', body: '{}' })
    await loadAll()
  } catch (requestError) {
    error.value = requestError instanceof Error ? requestError.message : 'Could not update the giveaway.'
  } finally {
    acting[giveaway.message_id] = false
  }
}

function toggleStaffRole(roleId: string) {
  if (!config.value) return
  const list = config.value.tickets.staffRoleIds
  const i = list.indexOf(roleId)
  if (i === -1) list.push(roleId); else list.splice(i, 1)
}
function toggleReviewerRole(roleId: string) {
  if (!config.value) return
  const list = config.value.applications.reviewerRoleIds
  const i = list.indexOf(roleId)
  if (i === -1) list.push(roleId); else list.splice(i, 1)
}
function addRow<T>(list: T[], row: T) { list.push(row) }
// Pre-ticket popup settings. Discord allows at most 5 fields per popup.
function setCategoryForm(cat: CategoryItem, enabled: boolean) {
  if (!cat.form) cat.form = { enabled: false, fields: [] }
  cat.form.enabled = enabled
}
function addFormField(cat: CategoryItem) {
  if (!cat.form) cat.form = { enabled: true, fields: [] }
  if (cat.form.fields.length < 5) cat.form.fields.push({ label: '', style: 'short', required: true })
}
function removeFormField(cat: CategoryItem, index: number) { cat.form?.fields.splice(index, 1) }
function removeRow<T>(list: T[], index: number) { list.splice(index, 1) }
function addQuestion(role: RoleItem) { role.questions.push('') }
function removeQuestion(role: RoleItem, index: number) { role.questions.splice(index, 1) }
function discordTime(iso: string) { return new Date(iso).toLocaleString() }

function sessionChanged() { signedIn.value = !!getDiscordSession(); void loadAll() }
onMounted(() => { signedIn.value = !!getDiscordSession(); void loadAll(); window.addEventListener('lumen-discord-user', sessionChanged); window.addEventListener('storage', sessionChanged) })
onUnmounted(() => { window.removeEventListener('lumen-discord-user', sessionChanged); window.removeEventListener('storage', sessionChanged) })
</script>

<template>
  <section class="website-panel bot-dashboard" aria-labelledby="bot-dashboard-title">
    <header class="bd-hero">
      <div>
        <p class="bd-eyebrow"><span class="bd-signal" aria-hidden="true"></span> LUMEN / LUMENCENTRAL</p>
        <h3 id="bot-dashboard-title">Discord bot dashboard</h3>
        <p class="bd-subtitle">Everything LumenCentral does on the server — config, panels, tickets, applications, giveaways and polls — staff-only.</p>
      </div>
      <div v-if="status" class="bd-status" :class="{ 'is-down': !status.ready }">
        <span class="bd-dot" aria-hidden="true"></span>{{ status.ready ? 'Bot online' : 'Bot offline' }}
        <small>{{ status.guildCount }} server{{ status.guildCount === 1 ? '' : 's' }}</small>
      </div>
    </header>

    <p v-if="!signedIn" class="bd-empty">Sign in with Discord to open the Discord bot dashboard.</p>
    <p v-else-if="forbidden" class="website-message website-error" role="alert">This account doesn't have permission to view the Discord bot dashboard.</p>
    <p v-else-if="error" class="website-message website-error" role="alert">{{ error }}</p>
    <div v-else-if="loading && !config" class="bd-loading" role="status"><span aria-hidden="true"></span>Loading LumenCentral…</div>

    <template v-else-if="config">
      <nav class="bd-tabs" role="tablist" aria-label="Dashboard sections">
        <button v-for="t in tabs" :key="t.id" type="button" role="tab" :aria-selected="tab === t.id" @click="tab = t.id">{{ t.label }}</button>
        <button type="button" class="bd-refresh" :disabled="loading" @click="loadAll"><span aria-hidden="true">&#8635;</span> {{ loading ? 'Refreshing…' : 'Refresh' }}</button>
      </nav>

      <!-- OVERVIEW -->
      <section v-if="tab === 'overview'" class="bd-grid">
        <article class="bd-card"><h4>Welcome</h4><p>{{ config.welcome.enabled ? 'Enabled' : 'Disabled' }} in {{ channelLabel(config.welcome.channelId) }}</p></article>
        <article class="bd-card"><h4>Tickets</h4><p>{{ openTickets.length }} open / {{ tickets.length }} total</p></article>
        <article class="bd-card"><h4>Applications</h4><p>{{ pendingApplications.length }} pending review</p></article>
        <article class="bd-card"><h4>Giveaways</h4><p>{{ activeGiveaways.length }} running</p></article>
        <article class="bd-card"><h4>Polls</h4><p>{{ polls.filter(p => !p.closed).length }} open</p></article>
        <article class="bd-card"><h4>Rules panel</h4><p>{{ channelLabel(config.rules.channelId) }} / {{ config.rules.rules.length }} rules</p></article>
        <article class="bd-card"><h4>Wiki panel</h4><p>{{ channelLabel(config.wiki.channelId) }} / {{ config.wiki.links.length }} links</p></article>
        <article class="bd-card"><h4>Prices panel</h4><p>{{ channelLabel(config.prices.channelId) }} / {{ config.prices.tiers.length }} tiers</p></article>
      </section>

      <!-- WELCOME -->
      <section v-else-if="tab === 'welcome'" class="bd-form">
        <label class="bd-check"><input type="checkbox" v-model="config.welcome.enabled" /> Post a welcome message when someone joins</label>
        <label>Channel<select v-model="config.welcome.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Title<input v-model="config.welcome.title" maxlength="200" /></label>
        <label>Message<textarea v-model="config.welcome.message" rows="4" maxlength="1500"></textarea><small>Use {user}, {server}, {memberCount} as placeholders.</small></label>
        <label class="bd-check"><input type="checkbox" v-model="config.welcome.showAvatar" /> Show the new member's avatar</label>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.welcome" @click="saveSection('welcome', 'Welcome')">{{ saving.welcome ? 'Saving…' : 'Save welcome' }}</button>
          <span class="bd-save-msg">{{ saveMessage.welcome }}</span>
        </div>
      </section>

      <!-- RULES -->
      <section v-else-if="tab === 'rules'" class="bd-form">
        <label>Channel<select v-model="config.rules.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Panel title<input v-model="config.rules.title" maxlength="200" /></label>
        <div class="bd-list">
          <div v-for="(rule, i) in config.rules.rules" :key="i" class="bd-row">
            <input v-model="rule.heading" placeholder="Heading" maxlength="80" />
            <textarea v-model="rule.body" placeholder="Body" rows="2" maxlength="400"></textarea>
            <button type="button" class="bd-remove" @click="removeRow(config.rules.rules, i)" aria-label="Remove rule">&times;</button>
          </div>
          <button type="button" class="bd-add" @click="addRow(config.rules.rules, { heading: '', body: '' })">+ Add rule</button>
        </div>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.rules" @click="saveSection('rules', 'Rules')">{{ saving.rules ? 'Saving…' : 'Save rules' }}</button>
          <select v-model="postChannel.rules"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
          <button type="button" :disabled="saving['post:rules']" @click="postPanel('rules')">{{ saving['post:rules'] ? 'Posting…' : 'Post panel' }}</button>
          <span class="bd-save-msg">{{ saveMessage.rules }}</span>
        </div>
      </section>

      <!-- WIKI -->
      <section v-else-if="tab === 'wiki'" class="bd-form">
        <label>Channel<select v-model="config.wiki.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <div class="bd-list">
          <div v-for="(link, i) in config.wiki.links" :key="i" class="bd-row bd-row-inline">
            <input v-model="link.label" placeholder="Label" maxlength="60" />
            <input v-model="link.url" placeholder="https://…" maxlength="300" />
            <button type="button" class="bd-remove" @click="removeRow(config.wiki.links, i)" aria-label="Remove link">&times;</button>
          </div>
          <button type="button" class="bd-add" @click="addRow(config.wiki.links, { label: '', url: '' })">+ Add link</button>
        </div>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.wiki" @click="saveSection('wiki', 'Wiki')">{{ saving.wiki ? 'Saving…' : 'Save wiki' }}</button>
          <select v-model="postChannel.wiki"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
          <button type="button" :disabled="saving['post:wiki']" @click="postPanel('wiki')">{{ saving['post:wiki'] ? 'Posting…' : 'Post panel' }}</button>
          <span class="bd-save-msg">{{ saveMessage.wiki }}</span>
        </div>
      </section>

      <!-- PRICES -->
      <section v-else-if="tab === 'prices'" class="bd-form">
        <label>Channel<select v-model="config.prices.channelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <div class="bd-list">
          <div v-for="(tier, i) in config.prices.tiers" :key="i" class="bd-row bd-row-inline">
            <input v-model="tier.name" placeholder="Tier name" maxlength="60" />
            <input v-model="tier.price" placeholder="Price" maxlength="30" />
            <textarea v-model="tier.body" placeholder="Description" rows="2" maxlength="300"></textarea>
            <button type="button" class="bd-remove" @click="removeRow(config.prices.tiers, i)" aria-label="Remove tier">&times;</button>
          </div>
          <button type="button" class="bd-add" @click="addRow(config.prices.tiers, { name: '', price: '', body: '' })">+ Add tier</button>
        </div>
        <label>Footer note<textarea v-model="config.prices.note" rows="2" maxlength="300"></textarea></label>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.prices" @click="saveSection('prices', 'Prices')">{{ saving.prices ? 'Saving…' : 'Save prices' }}</button>
          <select v-model="postChannel.prices"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
          <button type="button" :disabled="saving['post:prices']" @click="postPanel('prices')">{{ saving['post:prices'] ? 'Posting…' : 'Post panel' }}</button>
          <span class="bd-save-msg">{{ saveMessage.prices }}</span>
        </div>
      </section>

      <!-- TICKETS -->
      <section v-else-if="tab === 'tickets'" class="bd-form">
        <label>Panel channel<select v-model="config.tickets.panelChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Transcript channel<select v-model="config.tickets.transcriptChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <p class="bd-subtitle">Defaults for every category. A category's own settings below override these.</p>
        <label>Default ticket category (Discord category new ticket channels go under)<select v-model="config.tickets.parentCategoryId"><option :value="null">— same as panel —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Default opening message<textarea v-model="config.tickets.openingMessage" rows="3" maxlength="4000" placeholder="Leave blank for the built-in message. Use {user} to mention the person who opened the ticket."></textarea></label>
        <fieldset class="bd-roles"><legend>Staff roles (pinged + can view every ticket)</legend>
          <label v-for="r in roles" :key="r.id" class="bd-check"><input type="checkbox" :checked="config.tickets.staffRoleIds.includes(r.id)" @change="toggleStaffRole(r.id)" /> {{ r.name }}</label>
        </fieldset>
        <div class="bd-list">
          <div v-for="(cat, i) in config.tickets.categories" :key="i" class="bd-row bd-row-inline">
            <input v-model="cat.emoji" placeholder="Emoji" maxlength="8" class="bd-mini" />
            <input v-model="cat.label" placeholder="Label" maxlength="40" />
            <input v-model="cat.key" placeholder="key" maxlength="20" class="bd-mini" />
            <textarea v-model="cat.description" placeholder="Description" rows="2" maxlength="150"></textarea>
            <label>Ticket category for this type<select v-model="cat.parentCategoryId"><option :value="null">— use default —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
            <label>Opening message for this type<textarea v-model="cat.openingMessage" rows="2" maxlength="4000" placeholder="Leave blank to use the default. Use {user} to mention the opener."></textarea></label>
            <div class="bd-form-block">
              <label class="bd-check"><input type="checkbox" :checked="!!cat.form?.enabled" @change="setCategoryForm(cat, ($event.target as HTMLInputElement).checked)" /> Show a form before this ticket opens</label>
              <template v-if="cat.form?.enabled">
                <div v-for="(f, j) in cat.form.fields" :key="j" class="bd-row bd-row-inline">
                  <input v-model="f.label" placeholder="Question" maxlength="45" />
                  <select v-model="f.style" class="bd-mini"><option value="short">Short</option><option value="paragraph">Paragraph</option></select>
                  <label class="bd-check"><input type="checkbox" v-model="f.required" /> Required</label>
                  <button type="button" class="bd-remove" @click="removeFormField(cat, j)" aria-label="Remove question">&times;</button>
                </div>
                <button type="button" class="bd-add" :disabled="cat.form.fields.length >= 5" @click="addFormField(cat)">+ Add question (max 5)</button>
              </template>
            </div>
            <button type="button" class="bd-remove" @click="removeRow(config.tickets.categories, i)" aria-label="Remove category">&times;</button>
          </div>
          <button type="button" class="bd-add" @click="addRow(config.tickets.categories, { key: '', label: '', emoji: '💬', description: '' })">+ Add category</button>
        </div>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.tickets" @click="saveSection('tickets', 'Tickets')">{{ saving.tickets ? 'Saving…' : 'Save tickets' }}</button>
          <select v-model="postChannel.tickets"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
          <button type="button" :disabled="saving['post:tickets']" @click="postPanel('tickets')">{{ saving['post:tickets'] ? 'Posting…' : 'Post panel' }}</button>
          <span class="bd-save-msg">{{ saveMessage.tickets }}</span>
        </div>
        <h4 class="bd-section-title">Open tickets ({{ openTickets.length }})</h4>
        <ul v-if="openTickets.length" class="bd-table">
          <li v-for="t in openTickets" :key="t.channel_id"><code>#{{ t.channel_id }}</code><span>{{ t.category_key }}</span><span>opener <code>{{ t.opener_id }}</code></span><time>{{ discordTime(t.created_at) }}</time><button type="button" :disabled="acting[t.channel_id]" @click="closeTicket(t)">{{ acting[t.channel_id] ? 'Closing…' : 'Close' }}</button></li>
        </ul>
        <p v-else class="bd-empty">No open tickets.</p>
        <details v-if="closedTickets.length" class="bd-history"><summary>Recently closed ({{ closedTickets.length }})</summary>
          <ul class="bd-table"><li v-for="t in closedTickets" :key="t.channel_id"><code>#{{ t.channel_id }}</code><span>{{ t.category_key }}</span><time>{{ t.closed_at ? discordTime(t.closed_at) : '' }}</time></li></ul>
        </details>
      </section>

      <!-- APPLICATIONS -->
      <section v-else-if="tab === 'applications'" class="bd-form">
        <label>Panel channel<select v-model="config.applications.panelChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Pending review channel<select v-model="config.applications.pendingChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Accepted log channel<select v-model="config.applications.acceptedChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <label>Declined log channel<select v-model="config.applications.declinedChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <fieldset class="bd-roles"><legend>Reviewer roles</legend>
          <label v-for="r in roles" :key="r.id" class="bd-check"><input type="checkbox" :checked="config.applications.reviewerRoleIds.includes(r.id)" @change="toggleReviewerRole(r.id)" /> {{ r.name }}</label>
        </fieldset>
        <div class="bd-list">
          <div v-for="(role, i) in config.applications.roles" :key="i" class="bd-role-editor">
            <div class="bd-row-inline"><input v-model="role.emoji" placeholder="Emoji" maxlength="8" class="bd-mini" /><input v-model="role.label" placeholder="Label" maxlength="40" /><input v-model="role.key" placeholder="key" maxlength="20" class="bd-mini" /><button type="button" class="bd-remove" @click="removeRow(config.applications.roles, i)" aria-label="Remove role">&times;</button></div>
            <div v-for="(q, qi) in role.questions" :key="qi" class="bd-row-inline"><input v-model="role.questions[qi]" placeholder="Question" maxlength="150" /><button type="button" class="bd-remove" @click="removeQuestion(role, qi)" aria-label="Remove question">&times;</button></div>
            <button type="button" class="bd-add bd-add-sm" @click="addQuestion(role)">+ Add question</button>
          </div>
          <button type="button" class="bd-add" @click="addRow(config.applications.roles, { key: '', label: '', emoji: '📨', questions: [''] })">+ Add role</button>
        </div>
        <div class="bd-actions">
          <button type="button" class="bd-primary" :disabled="saving.applications" @click="saveSection('applications', 'Applications')">{{ saving.applications ? 'Saving…' : 'Save applications' }}</button>
          <select v-model="postChannel.applications"><option value="">Post to…</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select>
          <button type="button" :disabled="saving['post:applications']" @click="postPanel('applications')">{{ saving['post:applications'] ? 'Posting…' : 'Post panel' }}</button>
          <span class="bd-save-msg">{{ saveMessage.applications }}</span>
        </div>
        <h4 class="bd-section-title">Pending ({{ pendingApplications.length }})</h4>
        <ul v-if="pendingApplications.length" class="bd-table bd-table-wide">
          <li v-for="a in pendingApplications" :key="a.id">
            <div><strong>{{ a.role_key }}</strong><span>applicant <code>{{ a.applicant_id }}</code></span><time>{{ discordTime(a.created_at) }}</time>
              <details><summary>Answers</summary><dl><template v-for="(answer, question) in a.answers" :key="question"><dt>{{ question }}</dt><dd>{{ answer }}</dd></template></dl></details>
            </div>
            <div class="bd-decision"><button type="button" class="bd-accept" :disabled="acting[a.id]" @click="decideApplication(a, 'accepted')">Accept</button><button type="button" class="bd-decline" :disabled="acting[a.id]" @click="decideApplication(a, 'declined')">Decline</button></div>
          </li>
        </ul>
        <p v-else class="bd-empty">No applications waiting on review.</p>
        <details v-if="decidedApplications.length" class="bd-history"><summary>Recently decided ({{ decidedApplications.length }})</summary>
          <ul class="bd-table"><li v-for="a in decidedApplications" :key="a.id"><span>{{ a.role_key }}</span><code>{{ a.applicant_id }}</code><span :class="a.status === 'accepted' ? 'bd-pill-ok' : 'bd-pill-no'">{{ a.status }}</span></li></ul>
        </details>
      </section>

      <!-- GIVEAWAYS -->
      <section v-else-if="tab === 'giveaways'" class="bd-form">
        <label>Default channel<select v-model="config.giveaways.defaultChannelId"><option :value="null">— choose —</option><option v-for="c in channels" :key="c.id" :value="c.id">#{{ c.name }}</option></select></label>
        <div class="bd-actions"><button type="button" class="bd-primary" :disabled="saving.giveaways" @click="saveSection('giveaways', 'Giveaways')">{{ saving.giveaways ? 'Saving…' : 'Save default channel' }}</button><span class="bd-save-msg">{{ saveMessage.giveaways }}</span></div>
        <p class="bd-hint">Start new giveaways with <code>/giveaway start</code> in Discord — this just saves the default channel and lets you end/reroll from here.</p>
        <h4 class="bd-section-title">Running ({{ activeGiveaways.length }})</h4>
        <ul v-if="activeGiveaways.length" class="bd-table bd-table-wide">
          <li v-for="g in activeGiveaways" :key="g.message_id"><div><strong>{{ g.prize }}</strong><span>{{ g.entries.length }} entries, {{ g.winner_count }} winner{{ g.winner_count === 1 ? '' : 's' }}</span><time>ends {{ discordTime(g.ends_at) }}</time></div>
            <div class="bd-decision"><button type="button" :disabled="acting[g.message_id]" @click="giveawayAction(g, 'end')">{{ acting[g.message_id] ? 'Working…' : 'End now' }}</button></div>
          </li>
        </ul>
        <p v-else class="bd-empty">No giveaways running.</p>
        <details v-if="endedGiveaways.length" class="bd-history"><summary>Recently ended ({{ endedGiveaways.length }})</summary>
          <ul class="bd-table bd-table-wide"><li v-for="g in endedGiveaways" :key="g.message_id"><div><strong>{{ g.prize }}</strong><span>{{ g.winners.length }} winner{{ g.winners.length === 1 ? '' : 's' }}</span></div><div class="bd-decision"><button type="button" :disabled="acting[g.message_id]" @click="giveawayAction(g, 'reroll')">{{ acting[g.message_id] ? 'Working…' : 'Reroll' }}</button></div></li></ul>
        </details>
      </section>

      <!-- POLLS -->
      <section v-else-if="tab === 'polls'" class="bd-form">
        <h4 class="bd-section-title">Polls ({{ polls.length }})</h4>
        <ul v-if="polls.length" class="bd-table bd-table-wide">
          <li v-for="p in polls" :key="p.message_id"><div><strong>{{ p.question }}</strong>
            <ul class="bd-poll-options"><li v-for="(opt, i) in p.options" :key="i">{{ opt }} — {{ p.votes[String(i)] ?? 0 }} vote{{ (p.votes[String(i)] ?? 0) === 1 ? '' : 's' }}</li></ul>
            <time>{{ discordTime(p.created_at) }}</time></div><span :class="p.closed ? 'bd-pill-no' : 'bd-pill-ok'">{{ p.closed ? 'Closed' : 'Open' }}</span>
          </li>
        </ul>
        <p v-else class="bd-empty">No polls yet.</p>
      </section>
    </template>
  </section>
</template>

<style scoped>
.bot-dashboard.website-panel { --bd-accent: #7c6cff; --bd-accent-2: #38e4e0; position: relative; max-width: 1200px; padding: clamp(20px, 4vw, 42px); border: 1px solid #2a2850; border-radius: 24px; background: #0a0a12; color: #eeeaff; }
.bd-hero { display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 16px; margin-bottom: 26px; }
.bd-eyebrow { display: flex; align-items: center; gap: 9px; margin: 0 0 16px; color: var(--bd-accent-2); font: 650 .62rem/1.5 var(--vp-font-family-mono); letter-spacing: .13em; }
.bd-signal { width: 6px; height: 6px; border-radius: 50%; background: var(--bd-accent-2); box-shadow: 0 0 0 4px #38e4e022; }
.bot-dashboard h3 { margin: 0; color: #fbfaff; font-size: clamp(1.7rem, 3.4vw, 2.6rem); line-height: 1.1; letter-spacing: -.045em; }
.bd-subtitle { max-width: 480px; margin: 14px 0 0; color: #b1a9d6; font-size: .8rem; line-height: 1.7; }
.bd-status { display: flex; align-items: center; gap: 8px; padding: 9px 14px; border: 1px solid #3b3570; border-radius: 10px; background: #15123280; color: #d7d2ff; font-size: .72rem; white-space: nowrap; }
.bd-status.is-down { border-color: #6a3246; color: #ffb4bd; }
.bd-dot { width: 7px; height: 7px; border-radius: 50%; background: #39e67a; box-shadow: 0 0 10px #39e67a99; }
.bd-status.is-down .bd-dot { background: #ff5a6e; box-shadow: 0 0 10px #ff5a6e99; }
.bd-status small { color: #9289bd; }
.bot-dashboard button { font: inherit; cursor: pointer; }
.bot-dashboard button:disabled { opacity: .5; cursor: not-allowed; }
.bot-dashboard :is(button, summary, input, select, textarea):focus-visible { outline: 2px solid var(--bd-accent); outline-offset: 2px; }
.bd-tabs { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px; margin-bottom: 24px; border: 1px solid #221f45; border-radius: 13px; background: #0e0c20; }
.bd-tabs button { padding: 8px 14px; border: 1px solid transparent; border-radius: 9px; background: transparent; color: #b4acd9; font-size: .74rem; font-weight: 650; }
.bd-tabs button[aria-selected=true] { border-color: #4b3fa0; background: #241f5a; color: #f1eeff; box-shadow: inset 0 1px 0 #ffffff0d; }
.bd-tabs button:hover { color: white; background: #1a1740; }
.bd-refresh { margin-left: auto; display: flex; align-items: center; gap: 6px; color: #cabfff !important; }
.bd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.bd-card { padding: 18px; border: 1px solid #27234e; border-radius: 14px; background: linear-gradient(160deg, #15123a, #0c0a1e); }
.bd-card h4 { margin: 0 0 8px; color: #cfc8ff; font-size: .72rem; text-transform: uppercase; letter-spacing: .06em; }
.bd-card p { margin: 0; color: #f1eeff; font-size: .95rem; }
.bd-form { display: flex; flex-direction: column; gap: 16px; max-width: 820px; }
.bd-form > label { display: flex; flex-direction: column; gap: 6px; color: #cabfec; font-size: .73rem; font-weight: 600; }
.bd-form input, .bd-form select, .bd-form textarea { padding: 9px 11px; border: 1px solid #312b63; border-radius: 9px; background: #110f27; color: #f3f0ff; font: inherit; font-size: .82rem; }
.bd-form textarea { resize: vertical; font-family: inherit; }
.bd-form small { color: #847bb0; font-weight: 400; }
.bd-check { flex-direction: row !important; align-items: center; gap: 8px !important; }
.bd-check input { width: auto; }
.bd-roles { display: flex; flex-wrap: wrap; gap: 10px 18px; padding: 14px; border: 1px solid #27234e; border-radius: 12px; }
.bd-roles legend { padding: 0 6px; color: #cabfec; font-size: .73rem; font-weight: 650; }
.bd-list { display: flex; flex-direction: column; gap: 10px; }
.bd-row, .bd-row-inline { display: flex; gap: 8px; align-items: flex-start; }
.bd-row-inline input, .bd-row-inline textarea { flex: 1; min-width: 0; }
.bd-mini { max-width: 90px; flex: 0 0 auto !important; }
.bd-role-editor { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid #241f4c; border-radius: 12px; background: #110f27a0; margin-bottom: 4px; }
.bd-remove { flex-shrink: 0; width: 30px; height: 36px; border: 1px solid #4a2b3a; border-radius: 8px; background: #2a1420; color: #ff9fae; font-size: 1.1rem; line-height: 1; }
.bd-add { align-self: flex-start; padding: 8px 14px; border: 1px dashed #463d8c; border-radius: 9px; background: transparent; color: #b6abff; font-size: .74rem; font-weight: 650; }
.bd-add-sm { padding: 5px 10px; font-size: .68rem; }
.bd-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.bd-primary { padding: 10px 18px; border: 1px solid #5b4fd1; border-radius: 10px; background: linear-gradient(120deg, #6a5cf0, #4234b0); color: white; font-size: .78rem; font-weight: 650; box-shadow: 0 6px 18px #4234b033; }
.bd-actions > button:not(.bd-primary) { padding: 9px 14px; border: 1px solid #312b63; border-radius: 9px; background: #15123280; color: #d6d0ff; font-size: .76rem; }
.bd-actions select { padding: 9px 11px; border: 1px solid #312b63; border-radius: 9px; background: #110f27; color: #e9e5ff; font-size: .76rem; }
.bd-save-msg { color: #9fe7c8; font-size: .72rem; }
.bd-hint { margin: 0; color: #948bc2; font-size: .72rem; }
.bd-section-title { margin: 14px 0 2px; color: #e2ddff; font-size: .85rem; letter-spacing: -.01em; }
.bd-table { list-style: none; display: flex; flex-direction: column; gap: 8px; padding: 0; margin: 0; }
.bd-table > li { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 14px; border: 1px solid #24204a; border-radius: 11px; background: #110f27a0; font-size: .78rem; }
.bd-table-wide > li { align-items: flex-start; justify-content: space-between; }
.bd-table code { padding: 2px 6px; border-radius: 5px; background: #1e1a44; color: #c9c1ff; font-size: .7rem; }
.bd-table time { color: #948bc2; font-size: .68rem; margin-left: auto; }
.bd-table > li > button { padding: 7px 12px; border: 1px solid #312b63; border-radius: 8px; background: #1a1740; color: #e9e5ff; font-size: .72rem; }
.bd-decision { display: flex; gap: 8px; flex-shrink: 0; }
.bd-decision button { padding: 7px 12px; border-radius: 8px; font-size: .72rem; border: 1px solid #312b63; background: #1a1740; color: #e9e5ff; }
.bd-accept { border-color: #2a6b4c !important; background: #122d20 !important; color: #8af0bd !important; }
.bd-decline { border-color: #6b2a3a !important; background: #2d1219 !important; color: #ff9fae !important; }
.bd-pill-ok, .bd-pill-no { padding: 3px 9px; border-radius: 999px; font-size: .64rem; font-weight: 650; }
.bd-pill-ok { background: #122d20; color: #8af0bd; }
.bd-pill-no { background: #2d1219; color: #ff9fae; }
.bd-poll-options { list-style: none; margin: 6px 0; padding: 0; display: flex; flex-direction: column; gap: 2px; color: #cabfec; font-size: .72rem; }
.bd-history { margin-top: 4px; color: #b1a9d6; font-size: .74rem; }
.bd-history summary { cursor: pointer; }
.bd-history .bd-table { margin-top: 10px; }
dl { margin: 8px 0 0; font-size: .72rem; }
dt { color: #a79cdb; font-weight: 650; margin-top: 6px; }
dd { margin: 2px 0 0; color: #d9d4ff; }
.bd-empty, .bd-loading { padding: 26px 16px; border: 1px dashed #39336b; border-radius: 12px; color: #c3bce9; font-size: .78rem; text-align: center; line-height: 1.7; }
.bd-loading { display: flex; align-items: center; justify-content: center; gap: 12px; }
.bd-loading > span { width: 16px; height: 16px; border: 2px solid #3a3480; border-top-color: var(--bd-accent); border-radius: 50%; animation: bd-spin 1.1s linear infinite; }
@keyframes bd-spin { to { transform: rotate(360deg); } }
@media (max-width: 700px) {
  .bd-hero { flex-direction: column; }
  .bd-tabs { gap: 4px; } .bd-tabs button { flex: 1 0 auto; padding: 8px 10px; }
  .bd-refresh { margin-left: 0; flex: 1 0 100%; justify-content: center; }
  .bd-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
}
</style>
