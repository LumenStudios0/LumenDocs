<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { getDiscordSession } from './discord-session'
import { communityRequest } from './community-api'
import { useCommunityService } from './use-community-service'
import { CommunityUnavailableError } from './community-errors.mjs'

// The old version of this form was a long checklist of priced items. That pricing logic hasn't gone
// away - it's now the rate card baked into the AI estimate on the server (worker/assistant.js,
// estimateCommission), so quotes still stay consistent with what we'd actually charge. The customer
// just no longer has to pick through a list to get there: they describe the plugin, we estimate it.

const pluginName = ref('')
const deadline = ref('')
const targetPrice = ref('')
const description = ref('')

const estimateShown = ref(false)
const aiPrice = ref(0)
const aiDays = ref(0)
const aiNote = ref('')
const aiReviewing = ref(false)
const aiReviewError = ref('')

const timeLabel = computed(() => {
  const d = aiDays.value
  if (d <= 0) return ''
  if (d < 1.5) return 'about a day'
  if (d < 6) return `about ${Math.round(d)} days`
  if (d < 10) return 'about a week'
  const weeks = Math.round(d / 7 * 10) / 10
  return `about ${weeks} weeks`
})

const canEstimate = computed(() => description.value.trim().length > 0)

const assistantEndpoint = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT as string | undefined

function getEstimateEndpoint() {
  if (!assistantEndpoint) return ''
  const url = new URL(assistantEndpoint, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '') + '/commissions/estimate'
  url.search = ''
  return url.toString()
}

async function runEstimate() {
  if (!canEstimate.value || aiReviewing.value) return
  estimateShown.value = true
  aiReviewError.value = ''
  const endpoint = getEstimateEndpoint()
  if (!endpoint) {
    aiReviewError.value = "Couldn't reach the estimator — staff will review your request by hand."
    return
  }
  aiReviewing.value = true
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pluginName: pluginName.value.trim(),
        deadline: deadline.value.trim(),
        targetPrice: targetPrice.value.trim() ? Number(targetPrice.value) : undefined,
        description: description.value.trim(),
      }),
    })
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw new Error('unavailable')
    aiPrice.value = Math.max(0, Number(result.price) || 0)
    aiDays.value = Math.max(0, Number(result.days) || 0)
    aiNote.value = typeof result.note === 'string' ? result.note : ''
  } catch {
    aiPrice.value = 0
    aiDays.value = 0
    aiNote.value = ''
    aiReviewError.value = "Couldn't get an automatic estimate — staff will review your request by hand."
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
  const lines: string[] = [`Plugin: ${pluginName.value.trim() || '(not named)'}`]
  if (deadline.value.trim()) lines.push(`Deadline: ${deadline.value.trim()}`)
  if (targetPrice.value.trim()) lines.push(`Customer's target price: $${targetPrice.value.trim()}`)
  lines.push('', 'Description:', description.value.trim())
  lines.push('')
  if (aiPrice.value > 0 || aiDays.value > 0) {
    lines.push(`AI estimate: ~$${aiPrice.value.toFixed(2)}, ${timeLabel.value || `${aiDays.value} day(s)`}`)
    if (aiNote.value) lines.push(`AI note: ${aiNote.value}`)
  } else if (aiNote.value) {
    lines.push(`AI note: ${aiNote.value}`)
  }
  let body = lines.join('\n')
  if (body.length > 8000) body = body.slice(0, 8000) + '\n[truncated to fit]'
  return body
}

async function requestCommission() {
  if (submitting.value || !ready.value) return
  if (!getDiscordSession()) {
    submitError.value = 'Connect your Discord account with Log in before sending a commission request.'
    return
  }
  const captured = getDiscordSession()
  const priceLabel = aiPrice.value > 0 ? `~$${aiPrice.value.toFixed(2)}` : 'to be quoted'
  const payload = {
    type: 'commission' as const,
    title: `Commission: ${pluginName.value.trim() || 'Untitled plugin'} (${priceLabel})`.slice(0, 120),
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
  <section class="estimator" aria-label="Plugin commission request">
    <div class="estimator-form">
      <label class="estimator-field">
        <span>Plugin name</span>
        <input v-model="pluginName" type="text" maxlength="120" placeholder="e.g. SkyBlock Islands Pro">
      </label>

      <label class="estimator-field">
        <span>Deadline</span>
        <input v-model="deadline" type="text" maxlength="200" placeholder="e.g. need this by Dec 20, or no rush">
      </label>

      <label class="estimator-field">
        <span>Your target price (optional)</span>
        <input v-model="targetPrice" type="number" min="0" step="1" placeholder="e.g. 50">
      </label>

      <label class="estimator-field">
        <span>Description of plugin</span>
        <textarea
          v-model="description"
          maxlength="10000"
          rows="7"
          placeholder="What should it do? Features, commands, GUIs, how players interact with it, anything it needs to integrate with."
        />
        <span class="estimator-count">{{ description.length }} / 10000</span>
      </label>
    </div>

    <div class="estimator-action">
      <button type="button" class="estimator-estimate-btn" :disabled="!canEstimate || aiReviewing" @click="runEstimate">
        {{ aiReviewing ? 'Estimating…' : 'Estimate price and time' }}
      </button>
    </div>

    <transition name="estimator-reveal">
      <div v-if="estimateShown" class="estimator-result">
        <div v-if="aiPrice > 0 || aiDays > 0" class="estimator-result-row estimator-result-total">
          <span>Estimated price</span>
          <strong>~${{ aiPrice.toFixed(2) }}</strong>
        </div>
        <div v-if="timeLabel" class="estimator-result-row">
          <span>Estimated turnaround</span>
          <strong>{{ timeLabel }}</strong>
        </div>
        <p v-if="aiNote" class="estimator-ai-note">{{ aiNote }}</p>
        <p v-if="aiReviewError" class="estimator-ai-note estimator-error">{{ aiReviewError }}</p>
        <p class="estimator-fine-print">
          This is an automatic estimate; staff confirm the final price and timeline after reviewing your request.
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
  gap: 24px;
  margin-top: 24px;
  max-width: 640px;
}

.estimator-form {
  display: flex;
  flex-direction: column;
  gap: 18px;
  background: var(--lumen-card-bg);
  border: 1px solid var(--lumen-card-border);
  border-radius: 14px;
  padding: 22px 24px;
}

.estimator-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.estimator-field span {
  font-size: 0.85rem;
  color: var(--lumen-card-muted);
}

.estimator-field input,
.estimator-field textarea {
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
  cursor: not-allowed;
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

.estimator-result-total {
  font-size: 1.15rem;
}

.estimator-ai-note {
  font-size: 0.8rem;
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
