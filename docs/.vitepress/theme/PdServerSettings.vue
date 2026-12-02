<script setup lang="ts">
// Centurion "Server settings" tab: live game rules (every world, no restart), PvP/whitelist/difficulty,
// hopper transfer speed and mob caps. Reuses the same /perf live snapshot and /perf/action queue as the
// Performance tab — these are just more fields on the same CenturionCore payload.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { accountRequest } from './licensing-api'

type RuleDef = { key: string; label: string; hint: string; type: 'BOOLEAN' | 'INTEGER'; min: number; max: number }
type Hopper = { baselineTicks: number; throttleUnderLoad: boolean; throttledTicks: number }
type MobCaps = { enabled: boolean; monsters: number; animals: number; water: number; ambient: number }
type SettingsSnapshot = {
  rules: Record<string, boolean | number>; ruleDefs: RuleDef[]
  whitelist: boolean; pvp: boolean; difficulty: string
  hopper: Hopper; mobCaps: MobCaps
}

const props = withDefaults(defineProps<{ base: string; perms: string[]; testMode?: boolean }>(), { testMode: false })
const canManage = computed(() => props.perms.includes('perf.manage'))

const settings = ref<SettingsSnapshot | null>(null)
const licensed = ref(false)
const performanceActions = ref(true)
const loaded = ref(false)
const error = ref('')
const notice = ref('')
const busy = ref(false)
let timer: number | undefined

const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard']
const HOPPER_PRESETS = [
  { value: 0, label: 'Server default' },
  { value: 1, label: 'Instant (1 tick)' },
  { value: 5, label: '5 ticks' },
  { value: 10, label: '10 ticks' },
]
const hopperCustom = ref(false)

const booleanRules = computed(() => settings.value?.ruleDefs.filter(r => r.type === 'BOOLEAN') || [])
const integerRules = computed(() => settings.value?.ruleDefs.filter(r => r.type === 'INTEGER') || [])
const ruleValue = (key: string) => settings.value?.rules[key]

// ---- test mode: a small, self-contained mock so the tab is fully clickable with nothing live ----
const mockRules: Record<string, boolean | number> = {
  doMobSpawning: true, doTraderSpawning: true, doPatrolSpawning: true, doInsomnia: true, doFireTick: true,
  mobGriefing: true, doDaylightCycle: true, doWeatherCycle: true, doImmediateRespawn: false, keepInventory: false,
  naturalRegeneration: true, fallDamage: true, fireDamage: true, drowningDamage: true, freezeDamage: true,
  disableRaids: false, doVinesSpread: true, announceAdvancements: true, showDeathMessages: true, doLimitedCrafting: false,
  reducedDebugInfo: false, randomTickSpeed: 3, spawnRadius: 10, maxEntityCramming: 24, playersSleepingPercentage: 100, maxCommandChainLength: 65536,
}
const RULE_DEFS: RuleDef[] = [
  { key: 'doMobSpawning', label: 'Mob spawning', hint: "Turns all natural mob spawning on or off.", type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doTraderSpawning', label: 'Wandering traders', hint: 'Lets wandering traders spawn.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doPatrolSpawning', label: 'Pillager patrols', hint: 'Lets pillager patrols spawn.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doInsomnia', label: 'Phantoms (insomnia)', hint: "Spawns phantoms for players who haven't slept.", type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doFireTick', label: 'Fire spread', hint: 'Lets fire spread and burn out blocks.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'mobGriefing', label: 'Mob griefing', hint: "Lets mobs change blocks (creepers, endermen, villagers' farms, etc).", type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doDaylightCycle', label: 'Daylight cycle', hint: 'Lets time advance; off freezes the current time.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doWeatherCycle', label: 'Weather cycle', hint: 'Lets weather change naturally.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doImmediateRespawn', label: 'Instant respawn', hint: 'Skips the death screen and respawns players immediately.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'keepInventory', label: 'Keep inventory', hint: 'Players keep their items and XP on death.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'naturalRegeneration', label: 'Natural health regen', hint: 'Lets health regenerate from hunger.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'fallDamage', label: 'Fall damage', hint: 'Players and mobs take fall damage.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'fireDamage', label: 'Fire damage', hint: 'Players and mobs take fire damage.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'drowningDamage', label: 'Drowning damage', hint: 'Players and mobs take drowning damage.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'freezeDamage', label: 'Freeze damage', hint: 'Players and mobs take powder snow freeze damage.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'disableRaids', label: 'Disable raids', hint: 'Stops Bad Omen from starting village raids.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doVinesSpread', label: 'Vine spread', hint: 'Lets vines spread to nearby blocks.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'announceAdvancements', label: 'Announce advancements', hint: 'Broadcasts advancement messages in chat.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'showDeathMessages', label: 'Death messages', hint: 'Broadcasts death messages in chat.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'doLimitedCrafting', label: 'Limited crafting', hint: 'Requires recipes to be unlocked before crafting.', type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'reducedDebugInfo', label: 'Reduced debug info', hint: "Hides some information from players' F3 screen.", type: 'BOOLEAN', min: 0, max: 0 },
  { key: 'randomTickSpeed', label: 'Random tick speed', hint: 'How often blocks (crops, fire, leaves...) get random ticks. Vanilla default 3.', type: 'INTEGER', min: 0, max: 4096 },
  { key: 'spawnRadius', label: 'Spawn radius', hint: 'Blocks around world spawn where new players can appear. Vanilla default 10.', type: 'INTEGER', min: 0, max: 1024 },
  { key: 'maxEntityCramming', label: 'Max entity cramming', hint: 'Entities packed into one space beyond this take suffocation damage. 0 disables it.', type: 'INTEGER', min: 0, max: 200 },
  { key: 'playersSleepingPercentage', label: 'Sleep percentage', hint: 'Percent of players who must sleep to skip the night. Vanilla default 100.', type: 'INTEGER', min: 0, max: 100 },
  { key: 'maxCommandChainLength', label: 'Max command chain length', hint: 'Longest chain of command blocks that can run in one go.', type: 'INTEGER', min: 1, max: 1000000 },
]
const mockSettings = ref<SettingsSnapshot>({
  rules: { ...mockRules }, ruleDefs: RULE_DEFS,
  whitelist: false, pvp: true, difficulty: 'normal',
  hopper: { baselineTicks: 0, throttleUnderLoad: true, throttledTicks: 24 },
  mobCaps: { enabled: true, monsters: 30, animals: 24, water: 16, ambient: 8 },
})

function startMock() {
  settings.value = mockSettings.value
  licensed.value = true
  performanceActions.value = true
  loaded.value = true
}

async function load() {
  try {
    const data = await accountRequest<{ live: { settings: SettingsSnapshot; licensed: boolean; performanceActions: boolean } | null }>(`${props.base}/perf?live=1`)
    if (data.live) {
      settings.value = data.live.settings
      licensed.value = data.live.licensed
      performanceActions.value = data.live.performanceActions !== false
    }
    error.value = ''
  } catch (reason: any) { error.value = reason?.message || 'Could not load server settings.' }
  finally { loaded.value = true }
}

async function run(action: string, extra: Record<string, unknown> = {}, mockApply?: () => void) {
  if (!canManage.value) return
  busy.value = true
  notice.value = ''
  if (props.testMode) {
    await new Promise(resolve => setTimeout(resolve, 250))
    mockApply?.()
    notice.value = 'Applied (simulated).'
    busy.value = false
    return
  }
  try {
    await accountRequest(`${props.base}/perf/action`, { method: 'POST', body: JSON.stringify({ action, ...extra }) })
    notice.value = 'Sent. Applies on the server within a few seconds.'
    window.setTimeout(load, 2500)
  } catch (reason: any) { notice.value = reason?.message || 'Could not send the change.' }
  finally { busy.value = false }
}

function setRule(def: RuleDef, value: boolean | number) {
  run('gamerule_set', { key: def.key, value: String(value) }, () => { mockSettings.value.rules[def.key] = value })
}
function setWhitelist(on: boolean) { run('whitelist_set', { on }, () => { mockSettings.value.whitelist = on }) }
function setPvp(on: boolean) { run('pvp_set', { on }, () => { mockSettings.value.pvp = on }) }
function setDifficulty(value: string) { run('difficulty_set', { value }, () => { mockSettings.value.difficulty = value }) }
function setHopperPreset(value: number) {
  hopperCustom.value = false
  const h = settings.value!.hopper
  run('hopper_set', { baselineTicks: value, throttleUnderLoad: h.throttleUnderLoad, throttledTicks: h.throttledTicks },
    () => { mockSettings.value.hopper = { ...mockSettings.value.hopper, baselineTicks: value } })
}
function setHopperField(patch: Partial<Hopper>) {
  const h = { ...settings.value!.hopper, ...patch }
  run('hopper_set', { baselineTicks: h.baselineTicks, throttleUnderLoad: h.throttleUnderLoad, throttledTicks: h.throttledTicks },
    () => { mockSettings.value.hopper = h })
}
function setMobCaps(patch: Partial<MobCaps>) {
  const m = { ...settings.value!.mobCaps, ...patch }
  run('mobcaps_set', m, () => { mockSettings.value.mobCaps = m })
}

const chk = (event: Event) => (event.target as HTMLInputElement).checked
const num = (event: Event) => Number((event.target as HTMLInputElement).value)
const hopperIsPreset = computed(() => !!settings.value && HOPPER_PRESETS.some(p => p.value === settings.value!.hopper.baselineTicks) && !hopperCustom.value)

watch(() => props.base, () => { settings.value = null; loaded.value = false; if (props.testMode) startMock(); else load() })
onMounted(() => {
  if (props.testMode) { startMock(); return }
  load()
  timer = window.setInterval(() => { if (!document.hidden) load() }, 15000)
})
onBeforeUnmount(() => window.clearInterval(timer))
</script>

<template>
  <div class="ss">
    <p v-if="error" class="ss-error">{{ error }}</p>
    <p v-if="!loaded" class="ss-muted">Loading server settings…</p>
    <div v-else-if="!settings" class="ss-card ss-empty">
      <h2>No settings data yet</h2>
      <p>Make sure CenturionCore and CenturionGuard are both enabled and connected, then give it a few seconds.</p>
    </div>

    <template v-else>
      <p v-if="!canManage" class="ss-warn">You can view server settings but need the <code>perf.manage</code> permission to change them.</p>
      <p v-else-if="!performanceActions" class="ss-warn">Remote actions are turned off on this server (<code>dashboard.remote-actions.performance</code>).</p>
      <p v-if="notice" class="ss-notice">{{ notice }}</p>

      <div class="ss-card">
        <h2>World basics</h2>
        <p v-if="!licensed" class="ss-warn">Centurion's license is not active, so this is read-only. Get a license at discord.gg/lumenstudios or lumenstudio.fyi.</p>
        <div class="ss-row">
          <label class="ss-inline"><input type="checkbox" :checked="settings.pvp" :disabled="!canManage || !licensed || busy" @change="setPvp(chk($event))" /> PvP</label>
          <label class="ss-inline"><input type="checkbox" :checked="settings.whitelist" :disabled="!canManage || !licensed || busy" @change="setWhitelist(chk($event))" /> Whitelist</label>
          <label>Difficulty
            <select :value="settings.difficulty.toLowerCase()" :disabled="!canManage || !licensed || busy" @change="setDifficulty((($event.target) as HTMLSelectElement).value)">
              <option v-for="d in DIFFICULTIES" :key="d" :value="d">{{ d[0].toUpperCase() + d.slice(1) }}</option>
            </select>
          </label>
        </div>
      </div>

      <div class="ss-card">
        <h2>Hopper transfer speed</h2>
        <p class="ss-muted">How often hoppers move items. Large sorting/farm hopper lines are one of the most common tick-time sinks — a slower speed trades convenience for headroom. This is on top of (never faster than) the automatic load throttle below.</p>
        <p v-if="!licensed" class="ss-warn">Centurion's license is not active, so this is read-only.</p>
        <div class="ss-row">
          <button v-for="preset in HOPPER_PRESETS" :key="preset.value" class="ss-chip" :class="{ on: hopperIsPreset && settings.hopper.baselineTicks === preset.value }"
            :disabled="!canManage || !licensed || busy" @click="setHopperPreset(preset.value)">{{ preset.label }}</button>
          <label class="ss-inline">
            <input type="checkbox" :checked="hopperCustom || !hopperIsPreset" :disabled="!canManage || !licensed || busy" @change="hopperCustom = chk($event)" /> Custom
          </label>
          <label v-if="hopperCustom || !hopperIsPreset">Ticks
            <input type="number" min="0" max="200" :value="settings.hopper.baselineTicks" :disabled="!canManage || !licensed || busy"
              @change="setHopperField({ baselineTicks: num($event) })" />
          </label>
        </div>
        <div class="ss-row">
          <label class="ss-inline">
            <input type="checkbox" :checked="settings.hopper.throttleUnderLoad" :disabled="!canManage || !licensed || busy"
              @change="setHopperField({ throttleUnderLoad: chk($event) })" /> Throttle further automatically when Lag Shield is above Normal
          </label>
          <label v-if="settings.hopper.throttleUnderLoad">to (ticks)
            <input type="number" min="8" max="200" :value="settings.hopper.throttledTicks" :disabled="!canManage || !licensed || busy"
              @change="setHopperField({ throttledTicks: num($event) })" />
          </label>
        </div>
      </div>

      <div class="ss-card">
        <h2>Mob caps (per loaded chunk)</h2>
        <p class="ss-muted">Stops farms from packing hundreds of mobs into one chunk. 0 disables a cap entirely.</p>
        <p v-if="!licensed" class="ss-warn">Centurion's license is not active, so this is read-only.</p>
        <div class="ss-row">
          <label class="ss-inline"><input type="checkbox" :checked="settings.mobCaps.enabled" :disabled="!canManage || !licensed || busy" @change="setMobCaps({ enabled: chk($event) })" /> Enabled</label>
          <label>Monsters <input type="number" min="0" max="10000" :value="settings.mobCaps.monsters" :disabled="!canManage || !licensed || busy" @change="setMobCaps({ monsters: num($event) })" /></label>
          <label>Animals <input type="number" min="0" max="10000" :value="settings.mobCaps.animals" :disabled="!canManage || !licensed || busy" @change="setMobCaps({ animals: num($event) })" /></label>
          <label>Water <input type="number" min="0" max="10000" :value="settings.mobCaps.water" :disabled="!canManage || !licensed || busy" @change="setMobCaps({ water: num($event) })" /></label>
          <label>Ambient <input type="number" min="0" max="10000" :value="settings.mobCaps.ambient" :disabled="!canManage || !licensed || busy" @change="setMobCaps({ ambient: num($event) })" /></label>
        </div>
      </div>

      <div class="ss-card">
        <h2>Mob spawning &amp; world rules</h2>
        <p class="ss-muted">Vanilla game rules, applied to every loaded world immediately — no restart.</p>
        <p v-if="!licensed" class="ss-warn">Centurion's license is not active, so this is read-only. Get a license at discord.gg/lumenstudios or lumenstudio.fyi.</p>
        <div class="ss-grid">
          <label v-for="def in booleanRules" :key="def.key" class="ss-rule" :title="def.hint">
            <span>{{ def.label }}</span>
            <label class="ss-switch">
              <input type="checkbox" :checked="!!ruleValue(def.key)" :disabled="!canManage || !licensed || busy" @change="setRule(def, chk($event))" />
              <span></span>
            </label>
          </label>
        </div>
        <h3>Numeric rules</h3>
        <div class="ss-row">
          <label v-for="def in integerRules" :key="def.key" :title="def.hint">{{ def.label }}
            <input type="number" :min="def.min" :max="def.max" :value="ruleValue(def.key)" :disabled="!canManage || !licensed || busy" @change="setRule(def, num($event))" />
          </label>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.ss { display: grid; gap: 14px; }
.ss-card { padding: 16px 18px; border: 1px solid var(--vp-c-divider); border-radius: 14px; background: var(--vp-c-bg-soft); }
.ss-card h2 { margin: 0 0 6px; padding: 0; border: 0; font-size: 16px; }
.ss-card h3 { margin: 14px 0 6px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--vp-c-text-2); }
.ss-muted { color: var(--vp-c-text-2); font-size: 13px; margin: 4px 0 10px; }
.ss-error { color: #f87171; font-size: 13px; }
.ss-warn { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; font-size: 13px; background: color-mix(in srgb, #f59e0b 16%, transparent); }
.ss-notice { margin: 0 0 10px; padding: 8px 12px; border-radius: 8px; font-size: 13px; background: color-mix(in srgb, var(--vp-c-brand-1) 14%, transparent); }
.ss-empty { text-align: center; padding: 30px 20px; }
.ss-row { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: end; margin: 6px 0; }
.ss-row label { display: grid; gap: 3px; font-size: 12px; color: var(--vp-c-text-2); }
.ss-row label.ss-inline { display: flex; flex-direction: row; align-items: center; gap: 6px; }
.ss-row input[type='number'] { width: 90px; }
.ss input[type='number'], .ss select { padding: 6px 8px; border: 1px solid var(--vp-c-divider); border-radius: 8px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 13px; }
.ss-chip { padding: 6px 12px; border: 1px solid var(--vp-c-divider); border-radius: 999px; background: var(--vp-c-bg); color: var(--vp-c-text-1); font: inherit; font-size: 12px; cursor: pointer; }
.ss-chip.on { border-color: var(--vp-c-brand-1); background: color-mix(in srgb, var(--vp-c-brand-1) 16%, transparent); font-weight: 600; }
.ss-chip:disabled { opacity: .5; cursor: default; }
.ss-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 6px 14px; }
.ss-rule { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 0; font-size: 13px; border-bottom: 1px solid var(--vp-c-divider); }
.ss-switch { position: relative; width: 36px; height: 20px; flex: none; }
.ss-switch input { opacity: 0; width: 0; height: 0; }
.ss-switch span { position: absolute; inset: 0; border-radius: 999px; background: #64748b; cursor: pointer; transition: background .15s; }
.ss-switch span::after { content: ''; position: absolute; width: 14px; height: 14px; left: 3px; top: 3px; border-radius: 50%; background: #fff; transition: transform .15s; }
.ss-switch input:checked + span { background: var(--pd-accent, #34d399); }
.ss-switch input:checked + span::after { transform: translateX(16px); }
.ss-switch input:disabled + span { cursor: default; opacity: .6; }
@media (max-width: 640px) { .ss-row { flex-direction: column; align-items: stretch; } }
</style>
