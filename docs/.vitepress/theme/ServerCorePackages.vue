<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getDiscordSession } from './discord-session'
import { communityRequest } from './community-api'
import { useCommunityService } from './use-community-service'
import { CommunityUnavailableError } from './community-errors.mjs'

interface Tier {
  id: string
  name: string
  priceLabel: string
  supportMonths: number
  tagline: string
  features: string[]
  mostPopular?: boolean
  premium?: boolean
}

// Prices below are ~15% off their previous ranges (rounded to clean figures), and each tier now
// includes more plugins, configurations and GUIs than before.
const tiers: Tier[] = [
  {
    id: 'basic',
    name: 'Basic',
    priceLabel: '$50–$75',
    supportMonths: 1,
    tagline: 'A clean, working server, fast.',
    features: [
      '15 plugins',
      '4 configurations',
      '2 custom GUIs',
      'Basic permissions setup',
      'Basic economy setup',
      'Basic rank setup',
    ],
  },
  {
    id: 'intermediate',
    name: 'Intermediate',
    priceLabel: '$110–$145',
    supportMonths: 3,
    tagline: 'The most-requested setup.',
    mostPopular: true,
    features: [
      '25 plugins',
      '8 configurations',
      '4 custom GUIs',
      'Custom scoreboard',
      'Custom tablist',
      'Custom join/leave messages',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    priceLabel: '$185–$240',
    supportMonths: 5,
    tagline: 'A real economy server, built out.',
    features: [
      '35 plugins',
      '12 configurations',
      '6 custom GUIs',
      'Advanced economy',
      'Crate system',
      'Rank system',
      'Leaderboard system',
    ],
  },
  {
    id: 'elite',
    name: 'Elite',
    priceLabel: '$290–$355',
    supportMonths: 5,
    tagline: 'Built to hold a real player base.',
    features: [
      '45 plugins',
      '18 configurations',
      '10 custom GUIs',
      'Advanced moderation',
      'Custom menus',
      'Server optimization',
      'Custom resource pack integration',
    ],
  },
  {
    id: 'enterprise',
    name: 'Enterprise',
    priceLabel: '$425+',
    supportMonths: 5,
    tagline: 'A full network, built from the ground up.',
    premium: true,
    features: [
      '50+ plugins',
      '24 configurations',
      '15 custom GUIs',
      'Network integration',
      'Custom systems',
      'Advanced optimization',
      'Dedicated setup',
      'Multi-server proxy setup',
    ],
  },
]

const EXTRA_MONTH_PRICE = 8
const MAX_EXTRA_MONTHS = 36

const selectedTierId = ref<string | null>(null)
const extraMonths = ref(0)
const deadline = ref('')
const extraDetails = ref('')
const estimateShown = ref(false)
const aiExtraPrice = ref(0)
const aiExtraDays = ref(0)
const aiNote = ref('')
const aiReviewing = ref(false)
const aiReviewError = ref('')
const showIntakeModal = ref(false)

const selectedTier = computed(() => tiers.find(t => t.id === selectedTierId.value) || null)

function selectTier(id: string) {
  selectedTierId.value = id
  estimateShown.value = false
  extraMonths.value = 0
  deadline.value = ''
  extraDetails.value = ''
  aiExtraPrice.value = 0
  aiExtraDays.value = 0
  aiNote.value = ''
  aiReviewError.value = ''
  showIntakeModal.value = true
}

function editIntake() {
  showIntakeModal.value = true
}

function closeIntake() {
  showIntakeModal.value = false
}

async function submitIntake() {
  showIntakeModal.value = false
  await runEstimate()
}

function stepMonths(delta: number) {
  extraMonths.value = Math.min(MAX_EXTRA_MONTHS, Math.max(0, extraMonths.value + delta))
}

function setMonths(value: number) {
  if (!Number.isFinite(value)) return
  extraMonths.value = Math.min(MAX_EXTRA_MONTHS, Math.max(0, Math.round(value)))
}

const addonCost = computed(() => extraMonths.value * EXTRA_MONTH_PRICE)

const assistantEndpoint = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT as string | undefined

function getReviewEndpoint() {
  if (!assistantEndpoint) return ''
  const url = new URL(assistantEndpoint, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '') + '/commissions/estimate-review'
  url.search = ''
  return url.toString()
}

async function runEstimate() {
  if (!selectedTier.value) return
  estimateShown.value = true
  aiReviewError.value = ''
  const details = extraDetails.value.trim()
  const deadlineValue = deadline.value.trim()
  if (!details && !deadlineValue) {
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
      body: JSON.stringify({
        details,
        deadline: deadlineValue,
        picks: `Server Core package: ${selectedTier.value.name} (${selectedTier.value.features.join(', ')})`,
      }),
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
  if (!selectedTier.value) return ''
  const tier = selectedTier.value
  const lines: string[] = [
    `Server Core package: ${tier.name}`,
    `Included: ${tier.features.join(', ')}`,
    `Included support: ${tier.supportMonths} month${tier.supportMonths === 1 ? '' : 's'}`,
    `Estimated package price: ${tier.priceLabel}`,
  ]
  if (deadline.value.trim()) lines.push(`Deadline: ${deadline.value.trim()}`)
  if (extraMonths.value > 0) {
    lines.push(`Additional support requested: ${extraMonths.value} month${extraMonths.value === 1 ? '' : 's'} (+$${addonCost.value.toFixed(2)} at $${EXTRA_MONTH_PRICE}/month)`)
  }
  if (aiExtraPrice.value > 0 || aiExtraDays.value > 0) {
    lines.push(`AI review of extra details: +$${aiExtraPrice.value.toFixed(2)}, +${aiExtraDays.value} day(s)${aiNote.value ? ` — ${aiNote.value}` : ''}`)
  } else if (aiNote.value) {
    lines.push(`AI review of extra details: ${aiNote.value}`)
  }
  if (extraDetails.value.trim()) {
    lines.push('')
    lines.push('Extra details from the requester:')
    lines.push(extraDetails.value.trim())
  }
  let body = lines.join('\n')
  if (body.length > 8000) {
    const overflow = body.length - 8000 + 40
    const trimmed = extraDetails.value.trim().slice(0, Math.max(0, extraDetails.value.trim().length - overflow))
    const withoutDetails = lines.slice(0, lines.indexOf('Extra details from the requester:'))
    body = [...withoutDetails, 'Extra details from the requester:', `${trimmed} [truncated to fit]`].join('\n')
  }
  return body
}

async function requestPackage() {
  if (submitting.value || !ready.value || !selectedTier.value) return
  if (!getDiscordSession()) {
    submitError.value = 'Connect your Discord account with Log in before sending a package request.'
    return
  }
  const captured = getDiscordSession()
  const payload = {
    type: 'commission' as const,
    title: `Server Core package: ${selectedTier.value.name}${extraMonths.value > 0 ? ` + ${extraMonths.value} extra month(s)` : ''}`.slice(0, 120),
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
  <section class="corepkg" aria-label="Server core packages">
    <div class="corepkg-grid">
      <article
        v-for="(tier, index) in tiers"
        :key="tier.id"
        class="corepkg-card"
        :class="{ 'is-premium': tier.premium, 'is-selected': selectedTierId === tier.id }"
        :style="{ '--tier-index': index }"
      >
        <span v-if="tier.mostPopular" class="corepkg-ribbon">MOST POPULAR</span>
        <span v-if="tier.premium" class="corepkg-crown" aria-hidden="true">★</span>
        <header class="corepkg-head">
          <h3>{{ tier.name }}</h3>
          <p class="corepkg-tagline">{{ tier.tagline }}</p>
          <div class="corepkg-price">{{ tier.priceLabel }}</div>
          <div class="corepkg-support">{{ tier.supportMonths }} month{{ tier.supportMonths === 1 ? '' : 's' }} of support included</div>
        </header>
        <ul class="corepkg-features">
          <li v-for="feature in tier.features" :key="feature">{{ feature }}</li>
        </ul>
        <button type="button" class="corepkg-choose" @click="selectTier(tier.id)">
          {{ selectedTierId === tier.id ? 'Selected' : `Choose ${tier.name}` }}
        </button>
      </article>
    </div>

    <transition name="estimator-reveal">
      <div v-if="selectedTier" class="corepkg-panel">
        <h4>{{ selectedTier.name }} package</h4>

        <div class="corepkg-months">
          <span>Additional months of support (+${{ EXTRA_MONTH_PRICE }}/month, {{ selectedTier.supportMonths }} included free)</span>
          <div class="estimator-qty">
            <button type="button" class="estimator-qty-btn" aria-label="Decrease extra months" @click="stepMonths(-1)">−</button>
            <input
              class="estimator-qty-input"
              type="number"
              min="0"
              :max="MAX_EXTRA_MONTHS"
              :value="extraMonths"
              @input="setMonths(Number(($event.target as HTMLInputElement).value))"
            >
            <button type="button" class="estimator-qty-btn" aria-label="Increase extra months" @click="stepMonths(1)">+</button>
          </div>
        </div>

        <div v-if="estimateShown" class="corepkg-intake-summary">
          <p v-if="deadline.trim()"><strong>Deadline:</strong> {{ deadline.trim() }}</p>
          <p v-if="extraDetails.trim()"><strong>Anything else:</strong> {{ extraDetails.trim() }}</p>
          <button type="button" class="corepkg-edit-btn" @click="editIntake">Edit deadline / details</button>
        </div>

        <div v-if="aiReviewing" class="estimator-action">
          <span class="estimator-signin-hint">Reviewing your details…</span>
        </div>

        <transition name="estimator-reveal">
          <div v-if="estimateShown" class="estimator-result">
            <div class="estimator-result-row">
              <span>Package price</span>
              <strong>{{ selectedTier.priceLabel }}</strong>
            </div>
            <div v-if="extraMonths > 0" class="estimator-result-row">
              <span>{{ extraMonths }} extra month{{ extraMonths === 1 ? '' : 's' }} of support</span>
              <strong>+${{ addonCost.toFixed(2) }}</strong>
            </div>
            <div v-if="aiExtraPrice > 0 || aiExtraDays > 0" class="estimator-result-row estimator-result-ai">
              <span>AI review of your extra details</span>
              <strong>+${{ aiExtraPrice.toFixed(2) }}, +{{ aiExtraDays }} day(s)</strong>
            </div>
            <p v-if="aiNote" class="estimator-ai-note">{{ aiNote }}</p>
            <p v-if="aiReviewError" class="estimator-ai-note estimator-error">{{ aiReviewError }}</p>
            <p class="estimator-fine-print">
              This is a ballpark; staff confirm the exact price and timeline after reviewing your server's details.
            </p>

            <aside v-if="!ready" class="estimator-message" role="status">
              <p>{{ checking ? 'Checking whether website support is connected…' : connectionMessage }}</p>
              <button type="button" :disabled="checking" @click="checkConnection">Check connection again</button>
              <p><a href="https://discord.gg/lumenstudios">Contact support on Discord →</a></p>
            </aside>

            <div v-if="!submitted" class="estimator-submit">
              <p v-if="!signedIn" class="estimator-signin-hint">Log in with Discord on this page to send the request.</p>
              <p v-if="submitError" class="estimator-error">{{ submitError }}</p>
              <button type="button" class="estimator-request-btn" :disabled="submitting || !ready" @click="requestPackage">
                {{ submitting ? 'Sending…' : 'Request this package' }}
              </button>
            </div>
            <div v-else class="estimator-submitted">
              <p>Sent! Your package request is saved as ticket <code>{{ ticketId }}</code> — staff will follow up in your <a href="/account/tickets">tickets</a>.</p>
            </div>
          </div>
        </transition>
      </div>
    </transition>

    <div v-if="showIntakeModal && selectedTier" class="corepkg-modal-backdrop" @click.self="closeIntake">
      <div class="corepkg-modal" role="dialog" aria-modal="true" :aria-label="`${selectedTier.name} package details`">
        <h4>{{ selectedTier.name }} package</h4>
        <label class="corepkg-modal-field">
          <span>Deadline</span>
          <input v-model="deadline" type="text" maxlength="200" placeholder="e.g. need this by Dec 20, or no rush">
        </label>
        <label class="corepkg-modal-field">
          <span>Anything else?</span>
          <textarea
            v-model="extraDetails"
            maxlength="10000"
            rows="4"
            placeholder="Anything about your server that didn't fit above — plugin names, theme, must-haves."
          />
          <span class="estimator-count">{{ extraDetails.length }} / 10000</span>
        </label>
        <div class="corepkg-modal-actions">
          <button type="button" class="corepkg-modal-cancel" @click="closeIntake">Cancel</button>
          <button type="button" class="estimator-estimate-btn" :disabled="aiReviewing" @click="submitIntake">
            {{ aiReviewing ? 'Reviewing…' : 'Next' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.corepkg {
  display: flex;
  flex-direction: column;
  gap: 28px;
  margin-top: 24px;
}

.corepkg-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
  align-items: stretch;
}

.corepkg-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 14px;
  border-radius: 16px;
  padding: 22px 18px 20px;
  background: var(--lumen-card-bg);
  border: 1.5px solid var(--lumen-card-border);
  transition: all var(--lumen-duration-base) var(--lumen-easing-ease);
  /* Each tier gets a slightly cooler-to-warmer, more saturated accent as it climbs. */
  --tier-glow: color-mix(in srgb, var(--vp-c-brand-1) calc(10% + var(--tier-index) * 8%), transparent);
}

.corepkg-card:hover {
  transform: translateY(-4px);
  border-color: var(--lumen-card-hover);
  box-shadow: 0 16px 40px -20px var(--tier-glow);
}

.corepkg-card.is-selected {
  border-color: var(--vp-c-brand-1);
  box-shadow: 0 0 0 2px var(--vp-c-brand-soft);
}

.corepkg-card.is-premium {
  border: 1.5px solid transparent;
  background:
    linear-gradient(var(--lumen-card-bg), var(--lumen-card-bg)) padding-box,
    linear-gradient(135deg, #a77cff, #7b3ff2 45%, #ffd27d 100%) border-box;
  box-shadow: 0 18px 50px -22px rgba(123, 63, 242, 0.55);
}

.corepkg-card.is-premium::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  padding: 1.5px;
  background: linear-gradient(135deg, #a77cff, #7b3ff2 45%, #ffd27d 100%);
  opacity: 0.55;
  filter: blur(10px);
  z-index: -1;
  animation: corepkg-glow 3.4s ease-in-out infinite;
}

@keyframes corepkg-glow {
  0%, 100% { opacity: 0.4; }
  50% { opacity: 0.8; }
}

.corepkg-ribbon {
  position: absolute;
  top: -10px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--vp-button-brand-bg);
  color: white;
  font-size: 0.66rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 4px 12px;
  border-radius: 999px;
  white-space: nowrap;
  box-shadow: 0 6px 16px -4px var(--vp-c-brand-1);
}

.corepkg-crown {
  position: absolute;
  top: 14px;
  right: 16px;
  color: #ffd27d;
  font-size: 1.1rem;
  text-shadow: 0 0 10px rgba(255, 210, 125, 0.8);
}

.corepkg-head h3 {
  margin: 4px 0 2px;
  border: none;
  padding: 0;
  font-size: 1.15rem;
}

.corepkg-card.is-premium .corepkg-head h3 {
  background: linear-gradient(90deg, #a77cff, #ffd27d);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.corepkg-tagline {
  margin: 0 0 10px;
  font-size: 0.78rem;
  color: var(--lumen-card-muted);
}

.corepkg-price {
  font-size: 1.5rem;
  font-weight: 700;
  color: var(--lumen-card-kicker);
}

.corepkg-support {
  font-size: 0.74rem;
  color: var(--lumen-card-muted);
  margin-top: 2px;
}

.corepkg-features {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex-grow: 1;
}

.corepkg-features li {
  font-size: 0.83rem;
  padding-left: 18px;
  position: relative;
}

.corepkg-features li::before {
  content: '✓';
  position: absolute;
  left: 0;
  color: var(--vp-c-brand-1);
  font-weight: 700;
}

.corepkg-card.is-premium .corepkg-features li::before {
  color: #ffd27d;
}

.corepkg-choose {
  margin-top: 4px;
  background: transparent;
  border: 1.5px solid var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
  border-radius: 999px;
  padding: 9px 16px;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
  transition: all var(--lumen-duration-fast) var(--lumen-easing-ease);
}

.corepkg-choose:hover {
  background: var(--vp-c-brand-1);
  color: white;
}

.corepkg-card.is-selected .corepkg-choose {
  background: var(--vp-c-brand-1);
  color: white;
}

.corepkg-card.is-premium .corepkg-choose {
  border-color: #ffd27d;
  color: #a77cff;
}

.corepkg-card.is-premium .corepkg-choose:hover,
.corepkg-card.is-premium.is-selected .corepkg-choose {
  background: linear-gradient(90deg, #a77cff, #ffd27d);
  color: #1a1026;
}

.corepkg-panel {
  border: 1.5px solid var(--lumen-card-border);
  border-radius: 16px;
  padding: 22px 26px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.corepkg-panel h4 {
  margin: 0;
  border: none;
  padding: 0;
  font-size: 1.05rem;
}

.corepkg-months {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  font-size: 0.85rem;
}

.corepkg-intake-summary {
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 0.85rem;
  padding: 12px 14px;
  border: 1px solid var(--lumen-card-border);
  border-radius: 10px;
  background: var(--vp-c-brand-soft);
}

.corepkg-intake-summary p {
  margin: 0;
}

.corepkg-edit-btn {
  align-self: flex-start;
  margin-top: 4px;
  background: transparent;
  border: 1px dashed var(--lumen-card-border);
  color: var(--lumen-card-muted);
  border-radius: 8px;
  padding: 5px 12px;
  font-size: 0.78rem;
  cursor: pointer;
}

.corepkg-edit-btn:hover {
  border-color: var(--vp-c-brand-1);
  color: var(--vp-c-brand-1);
}

.corepkg-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(10, 10, 16, 0.55);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  z-index: 100;
}

.corepkg-modal {
  width: 100%;
  max-width: 460px;
  max-height: 90vh;
  overflow-y: auto;
  background: var(--vp-c-bg);
  border: 1.5px solid var(--lumen-card-border);
  border-radius: 16px;
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-shadow: 0 24px 60px -20px rgba(0, 0, 0, 0.45);
}

.corepkg-modal h4 {
  margin: 0;
  border: none;
  padding: 0;
  font-size: 1.1rem;
}

.corepkg-modal-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.corepkg-modal-field span {
  font-size: 0.85rem;
  color: var(--lumen-card-muted);
}

.corepkg-modal-field input,
.corepkg-modal-field textarea {
  width: 100%;
  resize: vertical;
  border: 1px solid var(--lumen-card-border);
  border-radius: 10px;
  padding: 10px 14px;
  font: inherit;
  font-size: 0.9rem;
  background: transparent;
  color: inherit;
}

.corepkg-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.corepkg-modal-cancel {
  background: transparent;
  border: 1px solid var(--lumen-card-border);
  color: inherit;
  border-radius: 999px;
  padding: 10px 20px;
  font-size: 0.88rem;
  cursor: pointer;
}

.corepkg-modal-cancel:hover {
  border-color: var(--lumen-card-hover);
}

/* Shared with CommissionEstimator.vue's visual language, kept local since styles are scoped. */
.estimator-qty {
  display: flex;
  align-items: center;
  gap: 4px;
}

.estimator-qty-btn {
  width: 24px;
  height: 24px;
  line-height: 1;
  border-radius: 6px;
  border: 1px solid var(--lumen-card-border);
  background: transparent;
  color: inherit;
  font-size: 0.9rem;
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
  width: 42px;
  text-align: center;
  border: 1px solid var(--lumen-card-border);
  border-radius: 6px;
  padding: 3px 2px;
  font-size: 0.85rem;
  background: transparent;
  color: inherit;
  -moz-appearance: textfield;
}

.estimator-qty-input::-webkit-outer-spin-button,
.estimator-qty-input::-webkit-inner-spin-button {
  -webkit-appearance: none;
  margin: 0;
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

.estimator-result-ai strong {
  color: var(--lumen-card-kicker);
}

.estimator-ai-note {
  font-size: 0.78rem;
  color: var(--lumen-card-muted);
  margin: -2px 0 0;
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
