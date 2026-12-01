<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { getDiscordSession } from './discord-session'
import { communityRequest } from './community-api'
import { useCommunityService } from './use-community-service'
import { CommunityUnavailableError } from './community-errors.mjs'

interface Item { id: string; label: string; price: number; days: number; note?: string; perUnit?: boolean }
interface Category { id: string; title: string; blurb: string; items: Item[] }

const categories: Category[] = [
  {
    id: 'platform',
    title: 'Platform support',
    blurb: 'What should it run on.',
    items: [
      { id: 'paper', label: 'Paper / Bukkit / Spigot / Purpur', price: 0, days: 0 },
      { id: 'folia', label: 'Folia support', price: 3, days: 0.5 },
    ],
  },
  {
    id: 'core',
    title: 'Core development',
    blurb: 'The building blocks everything else is made from.',
    items: [
      { id: 'command', label: 'Command / sub-command', price: 0.25, days: 0.1, perUnit: true },
      { id: 'listener', label: 'Event listener', price: 0.25, days: 0.1, perUnit: true },
      { id: 'gui', label: 'GUI / menu', price: 1.5, days: 0.4, perUnit: true },
      { id: 'api-method', label: 'API method', price: 0.5, days: 0.2, perUnit: true },
      { id: 'config-section', label: 'Config section', price: 0.5, days: 0.1, perUnit: true },
      { id: 'action-bar', label: 'Message / action bar', price: 0.1, days: 0.05, perUnit: true },
    ],
  },
  {
    id: 'features',
    title: 'Common features',
    blurb: 'Drop-in systems players recognize.',
    items: [
      { id: 'daily-rewards', label: 'Daily rewards system', price: 3, days: 0.4 },
      { id: 'kits', label: 'Kits', price: 5, days: 0.5 },
      { id: 'shop', label: 'Shop / auction house', price: 10, days: 1.5 },
      { id: 'clans', label: 'Clans', price: 10, days: 1.5 },
      { id: 'duels', label: 'Duels', price: 15, days: 2 },
      { id: 'rtp', label: 'RTP (random teleport)', price: 3, days: 0.3 },
    ],
  },
  {
    id: 'storage',
    title: 'Storage',
    blurb: 'Where player data lives.',
    items: [
      { id: 'file-storage', label: 'File-based (YAML / JSON)', price: 0, days: 0.1 },
      { id: 'mysql', label: 'MySQL', price: 2, days: 0.3 },
      { id: 'mongodb', label: 'MongoDB', price: 4, days: 0.3 },
      { id: 'redis', label: 'Redis', price: 3, days: 0.3, note: 'Free if you pick both MySQL and MongoDB' },
    ],
  },
  {
    id: 'gameplay',
    title: 'Gameplay & content',
    blurb: 'The things players interact with directly.',
    items: [
      { id: 'static-npc', label: 'Static NPC', price: 2, days: 0.3, perUnit: true },
      { id: 'basic-ai', label: 'Basic AI', price: 6, days: 0.8 },
      { id: 'combat-ai', label: 'Combat AI', price: 10, days: 1.3 },
      { id: 'boss-ai', label: 'Advanced / boss AI', price: 20, days: 2.5 },
      { id: 'worldgen', label: 'World generation', price: 15, days: 2 },
      { id: 'enchant', label: 'Custom enchantment', price: 5, days: 0.6, perUnit: true },
      { id: 'item', label: 'Custom item', price: 8, days: 0.8, perUnit: true },
      { id: 'recipe', label: 'Custom recipe', price: 5, days: 0.5, perUnit: true },
      { id: 'animation', label: 'Animation', price: 15, days: 1.5 },
    ],
  },
  {
    id: 'systems',
    title: 'Game systems',
    blurb: 'Bigger structures built from the pieces above.',
    items: [
      { id: 'minigame', label: 'Minigame mode', price: 10, days: 1.5, note: 'Can run $10–$20 depending on complexity' },
      { id: 'arena', label: 'Arena', price: 15, days: 1.5 },
      { id: 'instanced-map', label: 'Instanced map', price: 10, days: 1.5, note: '$10 and up depending on map size' },
      { id: 'party', label: 'Party system', price: 10, days: 1 },
      { id: 'wave-spawner', label: 'Wave spawner', price: 6, days: 0.8 },
      { id: 'zone', label: 'Zone / region system', price: 10, days: 1 },
    ],
  },
  {
    id: 'integrations',
    title: 'Display & integrations',
    blurb: 'Hooking into what players and other plugins already use.',
    items: [
      { id: 'scoreboard', label: 'Scoreboard', price: 3, days: 0.4 },
      { id: 'hologram', label: 'Hologram', price: 1, days: 0.2 },
      { id: 'papi', label: 'PlaceholderAPI expansion', price: 0.5, days: 0.1, note: 'Free once your order is $20+' },
      { id: 'vault', label: 'Vault hook', price: 1, days: 0.2 },
      { id: 'discord-webhook', label: 'Discord webhook', price: 3, days: 0.4 },
      { id: 'localization', label: 'Localization / language file', price: 8, days: 0.8 },
    ],
  },
  {
    id: 'advanced',
    title: 'Advanced',
    blurb: 'Deeper engineering work.',
    items: [
      { id: 'nms', label: 'NMS / packet-level feature', price: 20, days: 2 },
      { id: 'cross-server', label: 'Cross-server (proxy) support', price: 15, days: 2 },
      { id: 'data-migration', label: 'Data migration', price: 10, days: 1 },
      { id: 'content-engine', label: 'Config-driven content engine', price: 15, days: 2, note: 'Add new content via config, no code' },
    ],
  },
  {
    id: 'anticheat',
    title: 'Anti-cheat',
    blurb: 'Detection, staff tools, and review.',
    items: [
      { id: 'check-module', label: 'Single check module', price: 3, days: 0.8, note: 'One detection type — speed, reach, killaura, etc.', perUnit: true },
      { id: 'fp-tuning', label: 'False-positive tuning pass', price: 4, days: 0.6 },
      { id: 'staff-alerts', label: 'Staff alert system', price: 1, days: 0.2 },
      { id: 'punishments', label: 'Punishment system integration', price: 0, days: 0.3, note: 'Auto-ban/kick/mute on thresholds' },
      { id: 'ac-hook', label: 'Third-party anti-cheat hook', price: 7, days: 1, note: 'Combined detection with another anti-cheat' },
      { id: 'violation-log', label: 'Violation logging / history', price: 5, days: 0.6 },
      { id: 'replay', label: 'Replay / incident recording', price: 10, days: 1.5 },
      { id: 'ai-review', label: 'AI-assisted flag review', price: 8, days: 1.5, note: 'Human-readable recommendations' },
      { id: 'web-dashboard', label: 'Web dashboard', price: 35, days: 4, note: 'View flags, logs, and replays online' },
    ],
  },
  {
    id: 'premium',
    title: 'Premium add-on',
    blurb: 'One-time extras.',
    items: [
      { id: 'proguard', label: 'Custom ProGuard obfuscation hardening', price: 10, days: 0.5 },
      { id: 'source-code', label: 'Full source code included', price: 150, days: 0.5, note: 'Starts at $150 — final price depends on build size' },
    ],
  },
]

const qty = reactive<Record<string, number>>({})
const somethingElse = reactive<Record<string, string>>({})
const extraDetails = ref('')
const estimateShown = ref(false)
const aiExtraPrice = ref(0)
const aiExtraDays = ref(0)
const aiNote = ref('')
const aiReviewing = ref(false)
const aiReviewError = ref('')

const MAX_QTY = 50

function isChecked(id: string) {
  return (qty[id] ?? 0) > 0
}

function toggle(id: string) {
  qty[id] = isChecked(id) ? 0 : 1
}

function setQty(id: string, value: number) {
  if (!Number.isFinite(value)) return
  qty[id] = Math.min(MAX_QTY, Math.max(1, Math.round(value)))
}

function stepQty(id: string, delta: number) {
  setQty(id, (qty[id] ?? 1) + delta)
}

const subtotal = computed(() => {
  let total = 0
  for (const category of categories) {
    for (const item of category.items) {
      total += item.price * (qty[item.id] ?? 0)
    }
  }
  if (total >= 20 && isChecked('papi')) total -= 0.5
  total += aiExtraPrice.value
  return Math.max(0, total)
})

const discountRate = computed(() => {
  if (subtotal.value >= 100) return 0.3
  if (subtotal.value >= 50) return 0.2
  if (subtotal.value >= 20) return 0.1
  return 0
})

const finalPrice = computed(() => Math.max(0, subtotal.value * (1 - discountRate.value)))

const totalDays = computed(() => {
  let total = 0.5
  for (const category of categories) {
    for (const item of category.items) {
      total += item.days * (qty[item.id] ?? 0)
    }
  }
  for (const category of categories) {
    if (somethingElse[category.id]?.trim()) total += 0.5
  }
  total += aiExtraDays.value
  return total
})

const timeLabel = computed(() => {
  const d = totalDays.value
  if (d < 1.5) return 'about a day'
  if (d < 3) return `about ${Math.round(d)} days`
  if (d < 6) return `about ${Math.round(d)} days`
  if (d < 10) return 'about a week'
  const weeks = Math.round(d / 7 * 10) / 10
  return `about ${weeks} weeks`
})

const assistantEndpoint = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT as string | undefined

function getReviewEndpoint() {
  if (!assistantEndpoint) return ''
  const url = new URL(assistantEndpoint, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '') + '/commissions/estimate-review'
  url.search = ''
  return url.toString()
}

function summarizePicks() {
  const lines: string[] = []
  for (const category of categories) {
    const picked = category.items.filter(item => isChecked(item.id)).map(item => {
      const q = qty[item.id] ?? 1
      return q > 1 ? `${item.label} x${q}` : item.label
    })
    const extra = somethingElse[category.id]?.trim()
    if (picked.length) lines.push(`${category.title}: ${picked.join(', ')}`)
    if (extra) lines.push(`${category.title} (something else): ${extra}`)
  }
  return lines.join('\n').slice(0, 2000)
}

async function runEstimate() {
  estimateShown.value = true
  aiReviewError.value = ''
  const details = extraDetails.value.trim()
  if (!details) {
    aiExtraPrice.value = 0
    aiExtraDays.value = 0
    aiNote.value = ''
    return
  }
  const endpoint = getReviewEndpoint()
  if (!endpoint) return
  aiReviewing.value = true
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ details, picks: summarizePicks() }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw new Error('unavailable')
    aiExtraPrice.value = Math.max(0, Number(result.extra_price) || 0)
    aiExtraDays.value = Math.max(0, Number(result.extra_days) || 0)
    aiNote.value = typeof result.note === 'string' ? result.note : ''
  } catch {
    aiExtraPrice.value = 0
    aiExtraDays.value = 0
    aiNote.value = ''
    aiReviewError.value = "Couldn't get an automatic read on your extra details — staff will review them by hand."
  } finally {
    aiReviewing.value = false
  }
}

const { ready, checking, connectionMessage, checkConnection } = useCommunityService()
const signedIn = ref(false)
const submitting = ref(false)
const submitError = ref('')
const submitted = ref(false)
const ticketId = ref('')

function syncSession() {
  try { signedIn.value = !!getDiscordSession() }
  catch { signedIn.value = false }
}
onMounted(() => { syncSession(); void checkConnection(); window.addEventListener('lumen-discord-user', syncSession) })
onUnmounted(() => window.removeEventListener('lumen-discord-user', syncSession))

function buildSummary() {
  const lines: string[] = []
  for (const category of categories) {
    const picked = category.items.filter(item => isChecked(item.id)).map(item => {
      const q = qty[item.id] ?? 1
      return q > 1 ? `${item.label} x${q} ($${(item.price * q).toFixed(2)})` : `${item.label} ($${item.price.toFixed(2)})`
    })
    const extra = somethingElse[category.id]?.trim()
    if (picked.length || extra) {
      lines.push(`${category.title}:`)
      for (const p of picked) lines.push(`  - ${p}`)
      if (extra) lines.push(`  - Something else: ${extra}`)
    }
  }
  lines.push('')
  lines.push(`Estimated subtotal: $${subtotal.value.toFixed(2)}`)
  if (aiExtraPrice.value > 0 || aiExtraDays.value > 0) {
    lines.push(`AI review of extra details: +$${aiExtraPrice.value.toFixed(2)}, +${aiExtraDays.value} day(s)${aiNote.value ? ` — ${aiNote.value}` : ''}`)
  } else if (aiNote.value) {
    lines.push(`AI review of extra details: ${aiNote.value}`)
  }
  if (discountRate.value > 0) lines.push(`Volume discount applied: ${Math.round(discountRate.value * 100)}% off`)
  lines.push(`Estimated total: $${finalPrice.value.toFixed(2)}`)
  lines.push(`Estimated turnaround: ${timeLabel.value}`)
  if (extraDetails.value.trim()) {
    lines.push('')
    lines.push('Extra details from the requester:')
    lines.push(extraDetails.value.trim())
  }
  let body = lines.join('\n')
  if (body.length > 8000) {
    const overflow = body.length - 8000 + 40
    const trimmedDetails = extraDetails.value.trim().slice(0, Math.max(0, extraDetails.value.trim().length - overflow))
    const withoutDetails = lines.slice(0, lines.indexOf('Extra details from the requester:'))
    body = [...withoutDetails, 'Extra details from the requester:', `${trimmedDetails} [truncated to fit]`].join('\n')
  }
  return body
}

async function requestCommission() {
  if (submitting.value || !ready.value) return
  if (!getDiscordSession()) {
    submitError.value = 'Connect your Discord account with Log in before sending a commission request.'
    return
  }
  const captured = getDiscordSession()
  const payload = {
    type: 'commission' as const,
    title: `Commission estimate: ~$${finalPrice.value.toFixed(2)}, ${timeLabel.value}`.slice(0, 120),
    body: buildSummary(),
  }
  submitting.value = true
  submitError.value = ''
  try {
    const result = await communityRequest<{ ticket: { id: string } }>('/tickets', { method: 'POST', body: JSON.stringify(payload) })
    if (captured !== getDiscordSession()) return
    ticketId.value = result.ticket.id
    submitted.value = true
  } catch (caught) {
    if (captured !== getDiscordSession()) return
    if (caught instanceof CommunityUnavailableError) {
      ready.value = false
      connectionMessage.value = caught.message
      return
    }
    submitError.value = caught instanceof Error ? caught.message : 'Could not send the request. Please try again later.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="estimator" aria-label="Commission price and time estimator">
    <div class="estimator-grid">
      <article v-for="category in categories" :key="category.id" class="estimator-zone">
        <header class="estimator-zone-head">
          <h3>{{ category.title }}</h3>
          <p>{{ category.blurb }}</p>
        </header>
        <ul class="estimator-items">
          <li v-for="item in category.items" :key="item.id" class="estimator-check">
            <label class="estimator-check-toggle">
              <input type="checkbox" :checked="isChecked(item.id)" @change="toggle(item.id)">
              <span class="estimator-check-box" aria-hidden="true" />
              <span class="estimator-check-label">
                <span class="estimator-check-name">{{ item.label }}</span>
                <span v-if="item.note" class="estimator-check-note">{{ item.note }}</span>
              </span>
            </label>
            <div class="estimator-check-right">
              <div v-if="item.perUnit && isChecked(item.id)" class="estimator-qty">
                <button type="button" class="estimator-qty-btn" aria-label="Decrease quantity" @click="stepQty(item.id, -1)">−</button>
                <input
                  class="estimator-qty-input"
                  type="number"
                  min="1"
                  :max="MAX_QTY"
                  :value="qty[item.id]"
                  @input="setQty(item.id, Number(($event.target as HTMLInputElement).value))"
                >
                <button type="button" class="estimator-qty-btn" aria-label="Increase quantity" @click="stepQty(item.id, 1)">+</button>
              </div>
              <span class="estimator-check-price">
                {{ item.price === 0 ? 'Free' : (item.perUnit && (qty[item.id] ?? 1) > 1 ? `$${(item.price * (qty[item.id] ?? 1)).toFixed(2)}` : `$${item.price}`) }}
              </span>
            </div>
          </li>
        </ul>
        <label class="estimator-else">
          <span>Something else for {{ category.title.toLowerCase() }}?</span>
          <input v-model="somethingElse[category.id]" type="text" maxlength="200" placeholder="Describe it and we'll price it by hand">
        </label>
      </article>

    </div>

    <div class="estimator-details">
      <label>
        <span>Any extra details?</span>
        <textarea
          v-model="extraDetails"
          maxlength="10000"
          rows="5"
          placeholder="Anything that didn't fit above — references, examples, deadlines, must-haves."
        />
        <span class="estimator-count">{{ extraDetails.length }} / 10000</span>
      </label>
    </div>

    <div class="estimator-action">
      <button type="button" class="estimator-estimate-btn" :disabled="aiReviewing" @click="runEstimate">
        {{ aiReviewing ? 'Reviewing your details…' : 'Estimate price and time' }}
      </button>
    </div>

    <transition name="estimator-reveal">
      <div v-if="estimateShown" class="estimator-result">
        <div class="estimator-result-row">
          <span>Subtotal</span>
          <strong>${{ subtotal.toFixed(2) }}</strong>
        </div>
        <div v-if="aiExtraPrice > 0 || aiExtraDays > 0" class="estimator-result-row estimator-result-ai">
          <span>AI review of your extra details</span>
          <strong>+${{ aiExtraPrice.toFixed(2) }}, +{{ aiExtraDays }} day(s)</strong>
        </div>
        <p v-if="aiNote" class="estimator-ai-note">{{ aiNote }}</p>
        <p v-if="aiReviewError" class="estimator-ai-note estimator-error">{{ aiReviewError }}</p>
        <div v-if="discountRate > 0" class="estimator-result-row estimator-result-discount">
          <span>Volume discount ({{ Math.round(discountRate * 100) }}% off)</span>
          <strong>-${{ (subtotal * discountRate).toFixed(2) }}</strong>
        </div>
        <div class="estimator-result-row estimator-result-total">
          <span>Estimated total</span>
          <strong>${{ finalPrice.toFixed(2) }}</strong>
        </div>
        <div class="estimator-result-row">
          <span>Estimated turnaround</span>
          <strong>{{ timeLabel }}</strong>
        </div>
        <p class="estimator-fine-print">
          Spend $20+ for 10% off, $50+ for 20% off, or $100+ for 30% off — applied automatically above.
          Anything typed in "Any extra details?" gets a quick automatic read for scope beyond the checklist before this total is shown.
          This is an estimate; staff confirm the final price and timeline after reviewing your request.
        </p>

        <aside v-if="!ready" class="estimator-message" role="status">
          <p>{{ checking ? 'Checking whether website support is connected…' : connectionMessage }}</p>
          <button type="button" :disabled="checking" @click="checkConnection">Check connection again</button>
          <p><a href="https://discord.gg/lumenstudios">Contact support on Discord →</a></p>
        </aside>

        <div v-if="!submitted" class="estimator-submit">
          <p v-if="!signedIn" class="estimator-signin-hint">Log in with Discord on this page to send the request.</p>
          <p v-if="submitError" class="estimator-error">{{ submitError }}</p>
          <button type="button" class="estimator-request-btn" :disabled="submitting || !ready" @click="requestCommission">
            {{ submitting ? 'Sending…' : 'Request commission' }}
          </button>
        </div>
        <div v-else class="estimator-submitted">
          <p>Sent! Your commission request is saved as ticket <code>{{ ticketId }}</code> — staff will follow up in your <a href="/account/tickets">tickets</a>.</p>
        </div>
      </div>
    </transition>
  </section>
</template>

<style scoped>
.estimator {
  display: flex;
  flex-direction: column;
  gap: 28px;
  margin-top: 24px;
}

.estimator-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 18px;
}

.estimator-zone {
  background: var(--lumen-card-bg);
  border: 1px solid var(--lumen-card-border);
  border-radius: 14px;
  padding: 18px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  transition: border-color var(--lumen-duration-base) var(--lumen-easing-ease);
}

.estimator-zone:hover {
  border-color: var(--lumen-card-hover);
}

.estimator-zone-head h3 {
  margin: 0 0 4px;
  font-size: 1.05rem;
  border: none;
  padding: 0;
}

.estimator-zone-head p {
  margin: 0;
  font-size: 0.82rem;
  color: var(--lumen-card-muted);
}

.estimator-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.estimator-check {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 4px;
  border-radius: 8px;
  transition: background var(--lumen-duration-fast) var(--lumen-easing-ease);
}

.estimator-check:hover {
  background: var(--vp-c-brand-soft);
}

.estimator-check-toggle {
  display: grid;
  grid-template-columns: 20px 1fr;
  align-items: start;
  gap: 10px;
  cursor: pointer;
  min-width: 0;
}

.estimator-check-toggle input[type='checkbox'] {
  position: absolute;
  opacity: 0;
  width: 20px;
  height: 20px;
  margin: 2px 0 0;
}

.estimator-check-box {
  width: 18px;
  height: 18px;
  margin-top: 2px;
  border-radius: 5px;
  border: 1.5px solid var(--lumen-card-border);
  display: inline-block;
  position: relative;
  flex-shrink: 0;
  transition: all var(--lumen-duration-fast) var(--lumen-easing-ease);
}

.estimator-check-toggle input:checked + .estimator-check-box {
  background: var(--vp-c-brand-1);
  border-color: var(--vp-c-brand-1);
}

.estimator-check-toggle input:checked + .estimator-check-box::after {
  content: '';
  position: absolute;
  left: 5px;
  top: 1px;
  width: 5px;
  height: 9px;
  border: solid white;
  border-width: 0 2px 2px 0;
  transform: rotate(45deg);
}

.estimator-check-toggle input:focus-visible + .estimator-check-box {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: 2px;
}

.estimator-check-label {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.estimator-check-name {
  font-size: 0.88rem;
}

.estimator-check-note {
  font-size: 0.72rem;
  color: var(--lumen-card-muted);
}

.estimator-check-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding-top: 1px;
}

.estimator-qty {
  display: flex;
  align-items: center;
  gap: 4px;
}

.estimator-qty-btn {
  width: 20px;
  height: 20px;
  line-height: 1;
  border-radius: 6px;
  border: 1px solid var(--lumen-card-border);
  background: transparent;
  color: inherit;
  font-size: 0.85rem;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: all var(--lumen-duration-fast) var(--lumen-easing-ease);
}

.estimator-qty-btn:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.estimator-qty-input {
  width: 36px;
  text-align: center;
  border: 1px solid var(--lumen-card-border);
  border-radius: 6px;
  padding: 2px 2px;
  font-size: 0.8rem;
  background: transparent;
  color: inherit;
  /* Hide native spinners; the +/- buttons cover that */
  -moz-appearance: textfield;
}

.estimator-qty-input::-webkit-outer-spin-button,
.estimator-qty-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.estimator-check-price {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--lumen-card-kicker);
  white-space: nowrap;
}

.estimator-else {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: auto;
  padding-top: 8px;
  border-top: 1px dashed var(--lumen-card-border);
}

.estimator-else span {
  font-size: 0.76rem;
  color: var(--lumen-card-muted);
}

.estimator-else input {
  border: 1px solid var(--lumen-card-border);
  border-radius: 8px;
  padding: 7px 10px;
  font-size: 0.85rem;
  background: transparent;
  color: inherit;
}

.estimator-details label {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.estimator-details span {
  font-size: 0.85rem;
  color: var(--lumen-card-muted);
}

.estimator-details textarea {
  width: 100%;
  resize: vertical;
  border: 1px solid var(--lumen-card-border);
  border-radius: 10px;
  padding: 12px 14px;
  font: inherit;
  background: transparent;
  color: inherit;
}

.estimator-count {
  align-self: flex-end;
  font-size: 0.72rem;
  color: var(--lumen-card-muted);
}

.estimator-action {
  display: flex;
  justify-content: center;
}

.estimator-estimate-btn {
  background: var(--vp-button-brand-bg);
  color: white;
  border: none;
  border-radius: 999px;
  padding: 13px 32px;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--lumen-duration-fast) var(--lumen-easing-ease);
}

.estimator-estimate-btn:hover {
  background: var(--vp-button-brand-hover-bg);
  transform: translateY(-1px);
}

.estimator-estimate-btn:disabled {
  opacity: 0.7;
  cursor: wait;
  transform: none;
}

.estimator-reveal-enter-active {
  transition: all var(--lumen-duration-slow) var(--lumen-easing-smooth);
}

.estimator-reveal-enter-from {
  opacity: 0;
  transform: translateY(16px);
}

.estimator-result {
  border: 1.5px solid var(--vp-c-brand-1);
  border-radius: 16px;
  padding: 22px 26px;
  background: linear-gradient(160deg, var(--vp-c-brand-soft), transparent 80%);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.estimator-result-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  font-size: 0.92rem;
}

.estimator-result-discount strong {
  color: #2e9f5b;
}

.estimator-result-ai strong {
  color: var(--lumen-card-kicker);
}

.estimator-ai-note {
  font-size: 0.78rem;
  color: var(--lumen-card-muted);
  margin: -2px 0 0;
}

.estimator-result-total {
  font-size: 1.15rem;
  padding-top: 8px;
  border-top: 1px dashed var(--lumen-card-border);
}

.estimator-fine-print {
  font-size: 0.76rem;
  color: var(--lumen-card-muted);
  margin: 4px 0 0;
}

.estimator-message,
.estimator-submit,
.estimator-submitted {
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--lumen-card-border);
}

.estimator-signin-hint,
.estimator-error {
  font-size: 0.82rem;
  color: var(--lumen-card-muted);
  margin: 0 0 8px;
}

.estimator-error {
  color: #d1455b;
}

.estimator-request-btn {
  background: var(--vp-button-brand-bg);
  color: white;
  border: none;
  border-radius: 999px;
  padding: 11px 28px;
  font-size: 0.9rem;
  font-weight: 600;
  cursor: pointer;
}

.estimator-request-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.estimator-submitted code {
  font-size: 0.82rem;
}
</style>
