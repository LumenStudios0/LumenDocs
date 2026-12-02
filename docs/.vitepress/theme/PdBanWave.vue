<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'
import { useBrand } from './dashboard-brand'
const brand = useBrand()

const props = defineProps<{ base: string; perms: string[] }>()
const canManage = computed(() => props.perms.includes('banwave.manage'))
const snapshot = ref<any>(null)
const updatedAt = ref(0)
const notice = ref('')
const busy = ref(false)
const name = ref('')
const uuid = ref('')
const reason = ref('')
const delay = ref(0)
const hours = ref(24)
let timer = 0
let poller = 0

const remoteOff = computed(() => snapshot.value && snapshot.value.remoteEditing === false)
const queue = computed<any[]>(() => snapshot.value?.queue || [])
const history = computed<any[]>(() => snapshot.value?.history || [])
const enough = computed(() => queue.value.length >= (snapshot.value?.minQueue || 1))
const stamp = (time: number) => (time ? new Date(time).toLocaleString() : '–')
const ago = (time: number) => {
  const s = Math.max(0, Math.round((Date.now() - time) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : s < 86400 ? `${Math.round(s / 3600)}h ago` : `${Math.round(s / 86400)}d ago`
}

async function load() {
  try {
    const data = await accountRequest<any>(`${props.base}/banwave`)
    snapshot.value = data.snapshot
    updatedAt.value = data.updatedAt || 0
  } catch (failure: any) { notice.value = failure?.message || 'Could not load the ban wave.' }
}

async function send(body: Record<string, unknown>) {
  if (!canManage.value || busy.value) return
  busy.value = true
  notice.value = ''
  try {
    await accountRequest<any>(`${props.base}/banwave/action`, { method: 'POST', body: JSON.stringify(body) })
    notice.value = 'Sent. The server applies it within a few seconds.'
    window.clearInterval(poller)
    let ticks = 0
    poller = window.setInterval(async () => {
      ticks += 1
      await load()
      if (ticks >= 6) { window.clearInterval(poller); if (notice.value.startsWith('Sent.')) notice.value = '' }
    }, 3000)
  } catch (failure: any) { notice.value = failure?.message || 'Rejected.' } finally { busy.value = false }
}

function addPlayer() {
  send({ kind: 'banwave_add', player: uuid.value.trim(), name: name.value.trim(), reason: reason.value.trim() || 'Cheating' })
  name.value = ''; uuid.value = ''; reason.value = ''
}
function runWave() {
  const count = queue.value.length
  const wait = Math.max(0, Math.min(3600, Math.round(Number(delay.value) || 0)))
  const text = wait ? `Ban ${count} queued players in ${wait} seconds?` : `Ban ${count} queued players right now? This cannot be undone from here.`
  if (!window.confirm(text)) return
  send({ kind: 'banwave_run', delay: wait, force: !enough.value })
}
function saveSchedule(enabled: boolean) {
  const value = Math.max(1, Math.min(720, Math.round(Number(hours.value) || 24)))
  send({ kind: 'banwave_schedule', enabled, hours: value })
}

onMounted(() => { load(); timer = window.setInterval(load, 10000) })
onBeforeUnmount(() => { window.clearInterval(timer); window.clearInterval(poller) })
watch(() => props.base, load)
watch(snapshot, value => { if (value?.intervalHours) hours.value = value.intervalHours })
</script>

<template>
  <div class="bw">
    <div class="bw-card">
      <h2>Ban wave</h2>
      <p class="bw-muted">Cheaters wait in a queue and are banned together, so they cannot tell which action got them caught. Any check can feed the queue by using the <code>banwave</code> response, and staff can add players by hand.</p>
      <p class="bw-muted" v-if="snapshot">Last synced {{ ago(updatedAt) }}.</p>
      <p class="bw-muted" v-else>Waiting for the plugin to send its ban wave queue. Make sure the server is online and updated to the latest {{ brand.name }}.</p>
      <p class="bw-warn" v-if="remoteOff">Remote actions are off on this server. Set <code>dashboard.remote-actions.enabled: true</code> and <code>dashboard.remote-actions.punishments: true</code> in the plugin's config.yml to run waves from here.</p>
      <p class="bw-warn" v-else-if="snapshot && !canManage">You can view the queue but need the <code>banwave.manage</code> permission to change it.</p>
      <p class="bw-note" v-if="notice">{{ notice }}</p>
    </div>

    <div class="bw-stats" v-if="snapshot">
      <div><span>Queued</span><strong>{{ queue.length }}</strong></div>
      <div><span>Minimum to run</span><strong>{{ snapshot.minQueue }}</strong></div>
      <div><span>Schedule</span><strong>{{ snapshot.scheduleEnabled ? `every ${snapshot.intervalHours}h` : 'off' }}</strong></div>
      <div><span>Next scheduled</span><strong>{{ snapshot.scheduleEnabled ? stamp(snapshot.nextRunAt) : '–' }}</strong></div>
    </div>

    <div class="bw-card" v-if="snapshot">
      <h3>Run the wave</h3>
      <p class="bw-note" v-if="snapshot.countdownEndsAt">A wave is counting down and ends {{ stamp(snapshot.countdownEndsAt) }}.</p>
      <div class="bw-row">
        <label>Countdown (seconds, 0 = now)
          <input type="number" min="0" max="3600" v-model.number="delay" :disabled="!canManage || remoteOff" />
        </label>
        <button class="bw-go" :disabled="!canManage || remoteOff || !queue.length || busy" @click="runWave">Run ban wave ({{ queue.length }})</button>
        <button :disabled="!canManage || remoteOff || !snapshot.countdownEndsAt || busy" @click="send({ kind: 'banwave_cancel' })">Cancel countdown</button>
        <button class="bw-x" :disabled="!canManage || remoteOff || !queue.length || busy" @click="window.confirm('Remove everyone from the queue without banning?') && send({ kind: 'banwave_clear' })">Clear queue</button>
      </div>
      <p class="bw-muted" v-if="queue.length && !enough">Fewer than {{ snapshot.minQueue }} queued. The server will only run it after you confirm the override.</p>
      <h3>Schedule</h3>
      <div class="bw-row">
        <label>Every (hours)
          <input type="number" min="1" max="720" v-model.number="hours" :disabled="!canManage || remoteOff" />
        </label>
        <button :disabled="!canManage || remoteOff || busy" @click="saveSchedule(true)">{{ snapshot.scheduleEnabled ? 'Update schedule' : 'Turn schedule on' }}</button>
        <button v-if="snapshot.scheduleEnabled" :disabled="!canManage || remoteOff || busy" @click="saveSchedule(false)">Turn off</button>
      </div>
    </div>

    <div class="bw-card" v-if="snapshot">
      <h3>Queue</h3>
      <p class="bw-muted" v-if="!queue.length">Nobody is queued.</p>
      <table class="bw-table" v-else>
        <thead><tr><th>Player</th><th>Reason</th><th>Added</th><th>Source</th><th></th></tr></thead>
        <tbody>
          <tr v-for="entry in queue" :key="entry.uuid">
            <td><b>{{ entry.name }}</b></td>
            <td>{{ entry.reason }}</td>
            <td>{{ ago(entry.at) }} · {{ entry.by }}</td>
            <td>{{ entry.source }}</td>
            <td><button class="bw-x" :disabled="!canManage || remoteOff || busy" @click="send({ kind: 'banwave_remove', player: entry.uuid })">Remove</button></td>
          </tr>
        </tbody>
      </table>
      <h3 v-if="canManage">Add a player</h3>
      <div class="bw-row" v-if="canManage">
        <label>Name <input v-model="name" maxlength="32" placeholder="Steve" /></label>
        <label>UUID <input v-model="uuid" maxlength="36" placeholder="00000000-0000-0000-0000-000000000000" /></label>
        <label class="bw-wide">Reason <input v-model="reason" maxlength="240" placeholder="Cheating" /></label>
        <button :disabled="remoteOff || !name || !uuid || busy" @click="addPlayer">Add to queue</button>
      </div>
      <p class="bw-muted" v-if="canManage">You can also queue a player from the Players tab while watching them.</p>
    </div>

    <div class="bw-card" v-if="snapshot && history.length">
      <h3>Past waves</h3>
      <div v-for="wave in history" :key="wave.at" class="bw-hist">
        <b>{{ wave.count }} banned</b> · {{ stamp(wave.at) }} · by {{ wave.by }}
        <div class="bw-chips"><span v-for="player in wave.names" :key="player" class="bw-chip">{{ player }}</span></div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.bw { display: grid; gap: 16px; }
.bw-card { padding: 18px; border: 1px solid var(--vp-c-divider); border-radius: 14px; background: var(--vp-c-bg-soft); }
.bw-card h2 { margin: 0 0 6px; border: 0; padding: 0; font-size: 20px; }
.bw-card h3 { margin: 14px 0 8px; font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--vp-c-text-2); }
.bw-muted { margin: 4px 0; color: var(--vp-c-text-2); font-size: 13px; }
.bw-note, .bw-warn { margin: 8px 0; padding: 10px 12px; border-radius: 10px; font-size: 13px; background: var(--vp-c-brand-soft); }
.bw-warn { background: rgb(245 158 11 / 16%); }
.bw-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; }
.bw-stats div { padding: 12px 14px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.bw-stats span { display: block; color: var(--vp-c-text-3); font-size: 11px; text-transform: uppercase; letter-spacing: .08em; }
.bw-stats strong { font-size: 18px; }
.bw-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin: 6px 0; }
.bw-row label { display: grid; gap: 3px; font-size: 12px; color: var(--vp-c-text-2); }
.bw-row .bw-wide { flex: 1; min-width: 180px; }
.bw input { padding: 7px 10px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; }
.bw input[type='number'] { width: 110px; }
.bw button { padding: 8px 14px; border: 1px solid var(--vp-c-brand-1); border-radius: 8px; background: transparent; color: var(--vp-c-text-1); font: inherit; font-size: 13px; cursor: pointer; }
.bw button:hover:not(:disabled) { background: var(--vp-c-brand-soft); }
.bw button:disabled { opacity: .45; cursor: default; }
.bw .bw-go { border: 0; color: #fff; background: linear-gradient(90deg, #c026d3, #7c3aed); }
.bw .bw-go:hover:not(:disabled) { filter: brightness(1.12); background: linear-gradient(90deg, #c026d3, #7c3aed); }
.bw .bw-x { border-color: #f87171; color: #fca5a5; }
.bw-table { width: 100%; border-collapse: collapse; font-size: 13px; display: table; }
.bw-table th, .bw-table td { padding: 8px; border-bottom: 1px solid var(--vp-c-divider); text-align: left; vertical-align: middle; }
.bw-hist { padding: 8px 0; border-bottom: 1px solid var(--vp-c-divider); font-size: 13px; }
.bw-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.bw-chip { padding: 2px 8px; border-radius: 999px; background: var(--vp-c-brand-soft); font-size: 12px; }
@media (max-width: 640px) { .bw-table { display: block; overflow-x: auto; white-space: nowrap; } .bw-row { flex-direction: column; align-items: stretch; } .bw-row label, .bw input { width: 100%; box-sizing: border-box; } }
</style>
