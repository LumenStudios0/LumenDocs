<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'
import { useBrand } from './dashboard-brand'
const brand = useBrand()

const props = defineProps<{ base: string; perms: string[] }>()
const canEdit = computed(() => props.perms.includes('modules.edit'))
const snapshot = ref<any>(null)
const updatedAt = ref(0)
const notice = ref('')
const pending = ref(0)
const search = ref('')
const open = ref<Record<string, boolean>>({})
const addOre = ref('')
const addDecoy = ref('')
const addNether = ref('')
let timer = 0
let poller = 0

const MODULE_LABELS: Record<string, string> = {
  antipacket: 'Packet limiter', antixray: 'Anti-Xray', antidupe: 'Anti-Dupe', anticheat: 'Client detection', antibanevasion: 'Ban evasion',
  antistructures: 'Structure hiding', antiexploit: 'Exploit guard', antiesp: 'Anti-ESP', freecam: 'Freecam', antiaim: 'Aim assist', antikillaura: 'Kill aura',
  antinoclip: 'NoClip', antifly: 'Fly', antiboatfly: 'Boat fly', antifastplace: 'Fast place', antiscaffold: 'Scaffold', antiautototem: 'Auto totem',
  aimbot: 'Aimbot', autoclicker: 'Auto clicker', hitbox: 'Hitbox', fastbreak: 'Fast break', antiinventory: 'Inventory', antielytra: 'Elytra combat', badpackets: 'Bad packets',
  antireach: 'Reach', antispeed: 'Speed', ddos: 'Connection flood',
}
const MODULE_HELP: Record<string, string> = {
  antixray: 'Hides ores that have no line of sight, plants fake ores and chests, and flags players who mine toward them.',
  antiesp: 'Hides players and mobs that are behind walls so wallhacks have nothing to show.',
  freecam: 'Flags clicks that do not match where the player is looking, then blacks out their screen.',
  antikillaura: 'Flags sustained, inhumanly fast attack patterns.',
  antireach: 'Flags hits from beyond the allowed distance (with ping allowance).',
}
const PUNISHMENTS = ['alert', 'warn', 'kick', 'temp-ban', 'ban', 'banwave']
const ago = (time: number) => {
  const s = Math.max(0, Math.round((Date.now() - time) / 1000))
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`
}

async function load() {
  try {
    const data = await accountRequest<any>(`${props.base}/modules`)
    snapshot.value = data.snapshot
    updatedAt.value = data.updatedAt || 0
  } catch (reason: any) { notice.value = reason?.message || 'Could not load modules.' }
}

async function send(body: Record<string, unknown>) {
  if (!canEdit.value) return
  notice.value = ''
  try {
    await accountRequest<any>(`${props.base}/modules/action`, { method: 'POST', body: JSON.stringify(body) })
    notice.value = 'Change queued. It applies on the server within a few seconds.'
    pending.value = Date.now()
    window.clearInterval(poller)
    let ticks = 0
    poller = window.setInterval(async () => {
      ticks += 1
      await load()
      if (ticks >= 8) { window.clearInterval(poller); if (notice.value.startsWith('Change queued')) notice.value = '' }
    }, 3000)
  } catch (reason: any) { notice.value = reason?.message || 'Change rejected.' }
}

const modules = computed(() => (snapshot.value?.modules || []).filter((entry: any) => {
  const text = `${entry.id} ${MODULE_LABELS[entry.id] || ''}`.toLowerCase()
  return !search.value || text.includes(search.value.toLowerCase())
}))
const remoteOff = computed(() => snapshot.value && snapshot.value.remoteEditing === false)
const ores = computed(() => snapshot.value?.ores)
const detectorFamilies = computed(() => Object.entries(snapshot.value?.detectors || {}).map(([id, list]) => {
  const items = list as any[]
  return { id, list: items, on: items.filter(item => item.enabled).length }
}))
const unusedOres = computed(() => (ores.value?.known || []).filter((name: string) => !(ores.value?.list || []).some((ore: any) => ore.name === name)))
const chk = (event: Event) => (event.target as HTMLInputElement).checked
const val = (event: Event) => Number((event.target as HTMLInputElement).value)
const sel = (event: Event) => (event.target as HTMLSelectElement).value
const nice = (name: string) => name.replace(/_/g, ' ')

function setSetting(module: string, key: string, value: number | boolean) { send({ kind: 'setting_set', module, key, value }) }
function numberInput(module: string, setting: any, event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isFinite(value)) setSetting(module, setting.key, value)
}
function saveOre(ore: any, patch: Record<string, unknown>) {
  send({ kind: 'ore_set', name: ore.name, enabled: ore.enabled, weight: ore.weight, ...patch })
}
function oreOption(key: string, event: Event) {
  const value = Number((event.target as HTMLInputElement).value)
  if (Number.isInteger(value)) send({ kind: 'ore_option', key, value })
}
function addToAlerts() {
  if (!addOre.value) return
  send({ kind: 'ore_set', name: addOre.value, enabled: true, weight: 3 })
  addOre.value = ''
}
function decoyList(nether: boolean): string[] { return (nether ? ores.value?.decoyNetherOres : ores.value?.decoyOres) || [] }
function changeDecoys(nether: boolean, names: string[]) { send({ kind: 'decoy_ores', names, nether }) }
function addDecoyOre(nether: boolean) {
  const value = nether ? addNether.value : addDecoy.value
  if (!value) return
  changeDecoys(nether, [...new Set([...decoyList(nether), value])])
  if (nether) addNether.value = ''; else addDecoy.value = ''
}

onMounted(() => { load(); timer = window.setInterval(load, 20000) })
onBeforeUnmount(() => { window.clearInterval(timer); window.clearInterval(poller) })
watch(() => props.base, load)
</script>

<template>
  <div class="pm">
    <div class="pm-card">
      <h2>Modules &amp; detection settings</h2>
      <p class="pm-muted" v-if="snapshot">Last synced {{ ago(updatedAt) }}. Changes are applied by the plugin and written to its config files.</p>
      <p class="pm-muted" v-else>Waiting for the plugin to send its module list. Make sure the server is online and updated to the latest {{ brand.name }}.</p>
      <p class="pm-warn" v-if="remoteOff">Remote editing is off on this server. Set <code>dashboard.remote-actions.enabled: true</code> and <code>dashboard.remote-actions.modules: true</code> in the plugin's config.yml, then run <code>{{ brand.reloadCommand }}</code>.</p>
      <p class="pm-warn" v-else-if="snapshot && !canEdit">You can view settings but need the <code>modules.edit</code> permission to change them.</p>
      <p class="pm-note" v-if="notice">{{ notice }}</p>
      <input v-if="snapshot" v-model="search" class="pm-search" placeholder="Search modules" />
    </div>

    <div class="pm-grid" v-if="snapshot">
      <div v-for="entry in modules" :key="entry.id" class="pm-card pm-mod" :class="{ off: !entry.enabled }">
        <div class="pm-head">
          <div>
            <b>{{ MODULE_LABELS[entry.id] || entry.id }}</b>
            <span class="pm-id">{{ entry.id }}</span>
          </div>
          <label class="pm-switch" :title="entry.enabled ? 'Disable module' : 'Enable module'">
            <input type="checkbox" :checked="entry.enabled" :disabled="!canEdit || remoteOff || !entry.supported" @change="send({ kind: 'module_set', module: entry.id, enabled: chk($event) })" />
            <span></span>
          </label>
        </div>
        <p class="pm-muted" v-if="MODULE_HELP[entry.id]">{{ MODULE_HELP[entry.id] }}</p>
        <p class="pm-muted" v-if="!entry.supported">Not active on this server (needs PacketEvents).</p>
        <div class="pm-chips" v-if="entry.adaptive">
          <span v-if="entry.adaptive.surge" class="pm-chip bad">paused: flagging everyone</span>
          <span v-if="entry.adaptive.noisy" class="pm-chip warn">learning: many false positives</span>
          <span v-if="entry.adaptive.reviewed" class="pm-chip">{{ entry.adaptive.falsePositives }}/{{ entry.adaptive.reviewed }} reviews false</span>
          <span v-if="entry.adaptive.suppressed" class="pm-chip">{{ entry.adaptive.suppressed }} noisy flags ignored</span>
        </div>
        <div class="pm-row">
          <label>Response
            <select :value="entry.punishment" :disabled="!canEdit || remoteOff" @change="send({ kind: 'module_set', module: entry.id, punishment: sel($event) })">
              <option v-for="option in PUNISHMENTS" :key="option" :value="option">{{ option }}</option>
            </select>
          </label>
          <label>Points
            <input type="number" min="1" max="20" :value="entry.points" :disabled="!canEdit || remoteOff" @change="send({ kind: 'module_set', module: entry.id, points: val($event) })" />
          </label>
          <label class="pm-inline">
            <input type="checkbox" :checked="entry.alertStaff" :disabled="!canEdit || remoteOff" @change="send({ kind: 'module_set', module: entry.id, alertStaff: chk($event) })" /> Alert staff
          </label>
        </div>
        <button v-if="entry.settings.length" class="pm-more" @click="open[entry.id] = !open[entry.id]">{{ open[entry.id] ? 'Hide' : 'Edit' }} {{ entry.settings.length }} settings</button>
        <div v-if="open[entry.id]" class="pm-settings">
          <label v-for="setting in entry.settings" :key="setting.key" class="pm-setting">
            <span>{{ setting.label }}</span>
            <input v-if="setting.type === 'bool'" type="checkbox" :checked="setting.value" :disabled="!canEdit || remoteOff" @change="setSetting(entry.id, setting.key, chk($event))" />
            <input v-else type="number" :min="setting.min" :max="setting.max" :step="setting.type === 'int' ? 1 : 0.1" :value="setting.value" :disabled="!canEdit || remoteOff" @change="numberInput(entry.id, setting, $event)" />
          </label>
        </div>
      </div>
    </div>

    <div class="pm-card" v-if="detectorFamilies.length">
      <h2>Detectors</h2>
      <p class="pm-muted">Each behaviour check is made of many small detectors. An alert needs several of them to agree, and you can switch off any single detector that does not suit your server.</p>
      <div v-for="family in detectorFamilies" :key="family.id" class="pm-det">
        <button class="pm-more" @click="open['det-' + family.id] = !open['det-' + family.id]">{{ MODULE_LABELS[family.id] || family.id }} · {{ family.on }}/{{ family.list.length }} on</button>
        <div v-if="open['det-' + family.id]" class="pm-detlist">
          <label v-for="item in family.list" :key="item.name" class="pm-detitem">
            <input type="checkbox" :checked="item.enabled" :disabled="!canEdit || remoteOff" @change="send({ kind: 'detector_set', name: item.name, enabled: chk($event) })" /> {{ item.name }}
          </label>
        </div>
      </div>
    </div>

    <div class="pm-card" v-if="ores">
      <h2>Xray ore list</h2>
      <p class="pm-muted">Mining several of these quickly raises an alert. Each ore has a weight: rarer ores should weigh more. The alert fires when the weights mined inside the time window reach the threshold.</p>
      <div class="pm-row">
        <label class="pm-inline"><input type="checkbox" :checked="ores.enabled" :disabled="!canEdit || remoteOff" @change="send({ kind: 'ore_option', key: 'enabled', value: chk($event) })" /> Ore mining alerts</label>
        <label>Window (s) <input type="number" min="1" max="3600" :value="ores.windowSeconds" :disabled="!canEdit || remoteOff" @change="oreOption('window-seconds', $event)" /></label>
        <label>Threshold <input type="number" min="1" max="100000" :value="ores.thresholdWeight" :disabled="!canEdit || remoteOff" @change="oreOption('threshold-weight', $event)" /></label>
        <label>Cooldown (s) <input type="number" min="0" max="86400" :value="ores.cooldownSeconds" :disabled="!canEdit || remoteOff" @change="oreOption('cooldown-seconds', $event)" /></label>
      </div>
      <table class="pm-table">
        <thead><tr><th>Ore</th><th>Checked</th><th>Weight</th><th></th></tr></thead>
        <tbody>
          <tr v-for="ore in ores.list" :key="ore.name">
            <td>{{ nice(ore.name) }}</td>
            <td><input type="checkbox" :checked="ore.enabled" :disabled="!canEdit || remoteOff" @change="saveOre(ore, { enabled: chk($event) })" /></td>
            <td><input type="number" min="0" max="1000" :value="ore.weight" :disabled="!canEdit || remoteOff" @change="saveOre(ore, { weight: val($event) })" /></td>
            <td><button class="pm-x" :disabled="!canEdit || remoteOff" @click="send({ kind: 'ore_set', name: ore.name, remove: true })">Remove</button></td>
          </tr>
        </tbody>
      </table>
      <div class="pm-row" v-if="canEdit && !remoteOff">
        <select v-model="addOre"><option value="">Add an ore to check…</option><option v-for="name in unusedOres" :key="name" :value="name">{{ nice(name) }}</option></select>
        <button :disabled="!addOre" @click="addToAlerts">Add</button>
      </div>
    </div>

    <div class="pm-card" v-if="ores">
      <h2>Decoy ores</h2>
      <p class="pm-muted">Fake ores shown only to each player, buried in solid rock. A normal player never sees them; an xray client does and goes digging.</p>
      <h3>Overworld</h3>
      <div class="pm-chips">
        <span v-for="name in decoyList(false)" :key="name" class="pm-chip">{{ nice(name) }}
          <button v-if="canEdit && !remoteOff && decoyList(false).length > 1" @click="changeDecoys(false, decoyList(false).filter(item => item !== name))">×</button></span>
      </div>
      <div class="pm-row" v-if="canEdit && !remoteOff">
        <select v-model="addDecoy"><option value="">Add decoy…</option><option v-for="name in ores.known.filter(item => !item.startsWith('deepslate_') && !item.startsWith('nether_') && item !== 'ancient_debris' && !decoyList(false).includes(item))" :key="name" :value="name">{{ nice(name) }}</option></select>
        <button :disabled="!addDecoy" @click="addDecoyOre(false)">Add</button>
      </div>
      <h3>Nether</h3>
      <div class="pm-chips">
        <span v-for="name in decoyList(true)" :key="name" class="pm-chip">{{ nice(name) }}
          <button v-if="canEdit && !remoteOff && decoyList(true).length > 1" @click="changeDecoys(true, decoyList(true).filter(item => item !== name))">×</button></span>
      </div>
      <div class="pm-row" v-if="canEdit && !remoteOff">
        <select v-model="addNether"><option value="">Add decoy…</option><option v-for="name in ores.known.filter(item => (item.startsWith('nether_') || item === 'ancient_debris') && !decoyList(true).includes(item))" :key="name" :value="name">{{ nice(name) }}</option></select>
        <button :disabled="!addNether" @click="addDecoyOre(true)">Add</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pm { display: grid; gap: 16px; }
.pm-card { padding: 18px; border: 1px solid var(--vp-c-divider); border-radius: 12px; background: var(--vp-c-bg-soft); }
.pm-card h2 { margin: 0 0 6px; border: 0; padding: 0; font-size: 18px; }
.pm-card h3 { margin: 14px 0 6px; font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--vp-c-text-2); }
.pm-muted { color: var(--vp-c-text-2); font-size: 13px; margin: 4px 0; }
.pm-note, .pm-warn { margin: 8px 0; padding: 10px 12px; border-radius: 8px; font-size: 13px; background: color-mix(in srgb, var(--vp-c-brand-1) 14%, transparent); }
.pm-warn { background: color-mix(in srgb, #f59e0b 16%, transparent); }
.pm-search { margin-top: 8px; width: 100%; max-width: 320px; }
.pm-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 14px; }
.pm-mod { display: grid; gap: 8px; align-content: start; }
.pm-mod.off { opacity: .7; }
.pm-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.pm-id { margin-left: 8px; font-size: 11px; color: var(--vp-c-text-3); font-family: var(--vp-font-family-mono); }
.pm-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin: 6px 0; }
.pm-row label { display: grid; gap: 3px; font-size: 12px; color: var(--vp-c-text-2); }
.pm-row label.pm-inline { display: flex; align-items: center; gap: 6px; }
.pm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.pm-chip { display: inline-flex; gap: 4px; align-items: center; padding: 3px 9px; border-radius: 999px; font-size: 12px; background: var(--vp-c-bg); border: 1px solid var(--vp-c-divider); }
.pm-chip.warn { border-color: #f59e0b; color: #f59e0b; }
.pm-chip.bad { border-color: #f87171; color: #f87171; }
.pm-chip button { border: 0; background: none; padding: 0 2px; color: var(--vp-c-text-2); cursor: pointer; }
.pm input[type='number'], .pm select, .pm-search { padding: 7px 9px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; width: 100%; box-sizing: border-box; }
.pm-row input[type='number'] { width: 90px; }
.pm button { padding: 7px 12px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; cursor: pointer; }
.pm button:disabled { opacity: .5; cursor: default; }
.pm-more { justify-self: start; }
.pm-x { color: #f87171 !important; }
.pm-settings { display: grid; gap: 8px; padding-top: 6px; border-top: 1px solid var(--vp-c-divider); }
.pm-setting { display: grid; grid-template-columns: 1fr 100px; gap: 10px; align-items: center; font-size: 13px; }
.pm-setting input[type='checkbox'] { justify-self: end; }
.pm-table { width: 100%; border-collapse: collapse; font-size: 13px; margin: 8px 0; display: table; }
.pm-table th, .pm-table td { padding: 6px 8px; border-bottom: 1px solid var(--vp-c-divider); text-align: left; }
.pm-table input[type='number'] { width: 90px; }
.pm-switch { position: relative; width: 38px; height: 22px; flex: none; }
.pm-switch input { opacity: 0; width: 0; height: 0; }
.pm-switch span { position: absolute; inset: 0; border-radius: 999px; background: #64748b; cursor: pointer; transition: background .15s; }
.pm-switch span::after { content: ''; position: absolute; width: 16px; height: 16px; left: 3px; top: 3px; border-radius: 50%; background: #fff; transition: transform .15s; }
.pm-switch input:checked + span { background: var(--pd-accent, #34d399); }
.pm-det { margin: 6px 0; }
.pm-detlist { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 4px 12px; margin: 8px 0 12px; }
.pm-detitem { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--vp-c-text-2); }
.pm-switch input:checked + span::after { transform: translateX(16px); }
.pm-switch input:disabled + span { cursor: default; opacity: .6; }
@media (max-width: 640px) { .pm-table { display: block; overflow-x: auto; white-space: nowrap; } .pm-row { flex-direction: column; align-items: stretch; } }
</style>
