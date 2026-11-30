<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { getDiscordSession } from './discord-session'
import { glassFilter, supportsRefraction } from './liquid-glass'

type Step = 'idle' | 'connecting' | 'securing' | 'redirecting' | 'error'

const step = ref<Step>('idle')
const notice = ref('')
const stage = ref<HTMLElement | null>(null)
const card = ref<HTMLElement | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const ripples = ref<{ id: number; x: number; y: number }[]>([])
const sparks = ref<{ id: number; left: number; size: number; delay: number; dur: number; drift: number }[]>([])
const signedIn = ref(false)
const defs = ref<SVGSVGElement | null>(null)
const refract = ref(false)
let observer: ResizeObserver | null = null
let rebuildFrame = 0
let rippleId = 0
let frame = 0
let timers: number[] = []

const FEATURES = [
  { icon: 'key', title: 'Licenses and downloads', text: 'Every plugin you own, ready to grab' },
  { icon: 'bolt', title: 'Live plugin dashboards', text: 'Run your servers from the website' },
  { icon: 'chat', title: 'Support and updates', text: 'Tickets, replies and release news' },
  { icon: 'star', title: 'Lumen Points and rewards', text: 'Earn points and spend them in the shop' },
]
const CHIPS = [
  { label: 'Gladiator', hint: 'Anti-cheat', x: '6%', y: '18%', d: '0s' },
  { label: 'Licenses', hint: 'Always in sync', x: '82%', y: '14%', d: '-2s' },
  { label: 'Dashboards', hint: 'Live data', x: '8%', y: '70%', d: '-4s' },
  { label: 'Points', hint: 'Earn rewards', x: '84%', y: '66%', d: '-1s' },
]

const label = computed(() => ({
  idle: 'Continue with Discord',
  connecting: 'Opening Discord…',
  securing: 'Securing your session…',
  redirecting: 'Almost there…',
  error: 'Try again',
}[step.value]))
const busy = computed(() => step.value === 'connecting' || step.value === 'securing' || step.value === 'redirecting')
const progress = computed(() => ({ idle: 0, connecting: 34, securing: 68, redirecting: 100, error: 0 }[step.value]))

function loginEndpoint() {
  const assistant = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!assistant) return ''
  const dedicated = import.meta.env.VITE_DOCS_ASSISTANT_LOGIN_ENDPOINT
  const url = new URL(dedicated || assistant, window.location.origin)
  url.pathname = dedicated
    ? url.pathname.replace(/\/$/, '') + '/auth/login'
    : url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '') + '/auth/login'
  url.search = ''
  return url.toString()
}

function pointer(event: PointerEvent) {
  if (!stage.value) return
  cancelAnimationFrame(frame)
  frame = requestAnimationFrame(() => {
    const box = stage.value!.getBoundingClientRect()
    const px = (event.clientX - box.left) / box.width
    const py = (event.clientY - box.top) / box.height
    stage.value!.style.setProperty('--px', String(px - 0.5))
    stage.value!.style.setProperty('--py', String(py - 0.5))
    if (card.value) {
      const c = card.value.getBoundingClientRect()
      const cx = (event.clientX - c.left) / c.width
      const cy = (event.clientY - c.top) / c.height
      card.value.style.setProperty('--mx', `${Math.round(cx * 100)}%`)
      card.value.style.setProperty('--my', `${Math.round(cy * 100)}%`)
      card.value.style.setProperty('--rx', `${((0.5 - cy) * 5).toFixed(2)}deg`)
      card.value.style.setProperty('--ry', `${((cx - 0.5) * 6).toFixed(2)}deg`)
    }
  })
}
function pointerLeave() {
  card.value?.style.setProperty('--rx', '0deg')
  card.value?.style.setProperty('--ry', '0deg')
}

function go(event: MouseEvent) {
  if (busy.value) return
  const endpoint = loginEndpoint()
  if (!endpoint) {
    step.value = 'error'
    notice.value = 'Discord sign-in is not configured yet. Please try again later.'
    return
  }
  const box = button.value?.getBoundingClientRect()
  if (box) {
    const id = ++rippleId
    ripples.value.push({ id, x: event.clientX - box.left, y: event.clientY - box.top })
    timers.push(window.setTimeout(() => { ripples.value = ripples.value.filter(item => item.id !== id) }, 700))
  }
  notice.value = ''
  step.value = 'connecting'
  timers.push(window.setTimeout(() => { if (step.value === 'connecting') step.value = 'securing' }, 650))
  timers.push(window.setTimeout(() => { if (step.value === 'securing') step.value = 'redirecting' }, 1300))
  timers.push(window.setTimeout(() => { window.location.assign(endpoint) }, 1700))
}

const BACKDROP = 'blur(1.2px) saturate(1.7) brightness(1.1) contrast(1.03)'
function rebuildGlass() {
  if (!refract.value || !defs.value || !stage.value) return
  const parts: string[] = []
  stage.value.querySelectorAll<HTMLElement>('[data-glass]').forEach((el, index) => {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight)
    if (w < 20 || h < 20) return
    const [radius, bezel, strength] = (el.dataset.glass || '24,28,18').split(',').map(Number)
    const id = `lg-gf-${index}`
    parts.push(glassFilter(id, w, h, { radius, bezel, strength }))
    el.style.backdropFilter = `url(#${id}) ${BACKDROP}`
    ;(el.style as any).webkitBackdropFilter = `url(#${id}) ${BACKDROP}`
  })
  defs.value.innerHTML = parts.join('')
}
function scheduleRebuild() {
  cancelAnimationFrame(rebuildFrame)
  rebuildFrame = requestAnimationFrame(rebuildGlass)
}

function leave() {
  if (window.history.length > 1) window.history.back()
  else window.location.assign('/')
}
function keydown(event: KeyboardEvent) { if (event.key === 'Escape' && !busy.value) leave() }
// Coming back from Discord with the browser's back button must not leave the button stuck.
function pageshow(event: PageTransitionEvent) { if (event.persisted) { step.value = 'idle'; notice.value = '' } }

onMounted(() => {
  try { signedIn.value = Boolean(getDiscordSession()) } catch { signedIn.value = false }
  sparks.value = Array.from({ length: 28 }, (_, index) => ({
    id: index,
    left: Math.random() * 100,
    size: 2 + Math.random() * 4,
    delay: -Math.random() * 16,
    dur: 10 + Math.random() * 14,
    drift: (Math.random() - 0.5) * 120,
  }))
  window.addEventListener('keydown', keydown)
  window.addEventListener('pageshow', pageshow)
  document.documentElement.classList.add('lumen-login-open')
  button.value?.focus({ preventScroll: true })
  refract.value = supportsRefraction()
  if (refract.value && stage.value) {
    scheduleRebuild()
    observer = new ResizeObserver(scheduleRebuild)
    stage.value.querySelectorAll('[data-glass]').forEach(el => observer!.observe(el))
  }
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', keydown)
  window.removeEventListener('pageshow', pageshow)
  document.documentElement.classList.remove('lumen-login-open')
  cancelAnimationFrame(frame)
  cancelAnimationFrame(rebuildFrame)
  observer?.disconnect()
  timers.forEach(id => window.clearTimeout(id))
})
</script>

<template>
  <div ref="stage" class="lg-stage" :class="{ refract }" @pointermove="pointer" @pointerleave="pointerLeave">
    <svg ref="defs" class="lg-defs" width="0" height="0" aria-hidden="true" />

    <div class="lg-orbs" aria-hidden="true"><i class="o1" /><i class="o2" /><i class="o3" /><span class="lg-word">LUMEN</span></div>
    <div class="lg-aurora" aria-hidden="true">
      <i class="lg-blob b1" /><i class="lg-blob b2" /><i class="lg-blob b3" /><i class="lg-blob b4" />
    </div>
    <div class="lg-grid" aria-hidden="true" />
    <div class="lg-sparks" aria-hidden="true">
      <i v-for="spark in sparks" :key="spark.id" :style="{ left: spark.left + '%', width: spark.size + 'px', height: spark.size + 'px', animationDelay: spark.delay + 's', animationDuration: spark.dur + 's', '--drift': spark.drift + 'px' }" />
    </div>
    <div class="lg-chips" aria-hidden="true">
      <div v-for="chip in CHIPS" :key="chip.label" class="lg-chip" data-glass="18,14,11" :style="{ left: chip.x, top: chip.y, animationDelay: chip.d }">
        <b>{{ chip.label }}</b><span>{{ chip.hint }}</span>
      </div>
    </div>

    <button class="lg-back" data-glass="20,16,10" type="button" @click="leave"><span aria-hidden="true">←</span> Back to site</button>

    <main class="lg-center">
      <div ref="card" class="lg-card" role="dialog" aria-labelledby="lg-title" aria-describedby="lg-sub">
        <div class="lg-glass" data-glass="34,42,26" aria-hidden="true" />
        <div class="lg-sheen" aria-hidden="true" />
        <div class="lg-body">
          <div class="lg-logo">
            <span class="lg-ring" aria-hidden="true" />
            <img src="/assets/lumen-logo.png" alt="Lumen Studios" width="64" height="64" />
          </div>
          <span class="lg-eyebrow">LUMEN STUDIOS</span>
          <h1 id="lg-title" class="lg-title">Step into your <span>workspace</span></h1>
          <p id="lg-sub" class="lg-sub">New or returning, it is the same single step. Your account is created the first time you sign in.</p>

          <ul class="lg-features">
            <li v-for="(feature, index) in FEATURES" :key="feature.title" :style="{ animationDelay: 0.35 + index * 0.09 + 's' }">
              <span class="lg-fi">
                <svg v-if="feature.icon === 'key'" viewBox="0 0 24 24"><path d="M8 15a4 4 0 1 1 3.7-5.5H21v3h-2.5v2.5H16v-2.5h-4.3A4 4 0 0 1 8 15z" /></svg>
                <svg v-else-if="feature.icon === 'bolt'" viewBox="0 0 24 24"><path d="M13 2.5 4.5 14H11l-1 7.5L19.5 10H13z" /></svg>
                <svg v-else-if="feature.icon === 'chat'" viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z" /></svg>
                <svg v-else viewBox="0 0 24 24"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></svg>
              </span>
              <span class="lg-ft"><b>{{ feature.title }}</b><small>{{ feature.text }}</small></span>
            </li>
          </ul>

          <p v-if="signedIn" class="lg-signed">You already look signed in on this browser. <a href="/account/">Open your account</a> or continue to refresh your session.</p>

          <button ref="button" class="lg-btn" :class="{ busy, err: step === 'error' }" type="button" :aria-busy="busy" :disabled="busy" @click="go">
            <span class="lg-btn-glow" aria-hidden="true" />
            <span v-for="ripple in ripples" :key="ripple.id" class="lg-ripple" :style="{ left: ripple.x + 'px', top: ripple.y + 'px' }" />
            <span class="lg-btn-inner">
              <svg v-if="!busy" class="lg-discord" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.211.375-.444.864-.607 1.25a18.27 18.27 0 0 0-5.487 0c-.163-.386-.395-.875-.607-1.25a.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.095 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" /></svg>
              <span v-else class="lg-spin" aria-hidden="true" />
              <span>{{ label }}</span>
            </span>
            <span class="lg-bar" :style="{ width: progress + '%' }" aria-hidden="true" />
          </button>

          <p v-if="notice" class="lg-error" role="alert">{{ notice }}</p>
          <p class="lg-live" aria-live="polite">{{ busy ? label : '' }}</p>

          <p class="lg-trust">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 4.5 6v5.5c0 4.6 3.1 8 7.5 9.5 4.4-1.5 7.5-4.9 7.5-9.5V6z" /><path d="m9 12 2.2 2.2L15.5 10" /></svg>
            We only read your Discord name, avatar and ID. We never post or join servers for you, and there is no password to remember.
          </p>
          <p class="lg-help">Trouble signing in? <a href="/support/">Get help</a> · <a href="/">Back to the site</a></p>
        </div>
      </div>
    </main>
  </div>
</template>

<style>
html.lumen-login-open, html.lumen-login-open body { overflow: hidden; }
</style>

<style scoped>
.lg-stage {
  --px: 0; --py: 0;
  position: fixed; inset: 0; z-index: 9000; overflow: hidden; color: #f6efff;
  background: radial-gradient(120% 90% at 50% 0%, #2a0f55 0%, #12062a 46%, #07030f 100%);
  font-family: var(--vp-font-family-base, system-ui, sans-serif);
  animation: lg-fade .5s ease both;
}
.lg-defs { position: absolute; }
.lg-aurora { position: absolute; inset: -10%; filter: blur(60px) saturate(140%); transform: translate3d(calc(var(--px) * -40px), calc(var(--py) * -30px), 0); transition: transform .4s ease-out; }
.lg-blob { position: absolute; border-radius: 50%; opacity: .75; mix-blend-mode: screen; animation: lg-float 18s ease-in-out infinite; }
.b1 { width: 46vw; height: 46vw; left: -6%; top: -10%; background: #7c3aed; }
.b2 { width: 40vw; height: 40vw; right: -8%; top: 6%; background: #d946ef; animation-delay: -5s; animation-duration: 22s; }
.b3 { width: 44vw; height: 44vw; left: 24%; bottom: -26%; background: #4f46e5; animation-delay: -9s; }
.b4 { width: 24vw; height: 24vw; right: 18%; bottom: 4%; background: #22d3ee; opacity: .4; animation-delay: -13s; animation-duration: 26s; }
.lg-grid {
  position: absolute; left: -50%; right: -50%; bottom: -10%; height: 70%;
  background-image: linear-gradient(rgb(196 140 255 / 22%) 1px, transparent 1px), linear-gradient(90deg, rgb(196 140 255 / 22%) 1px, transparent 1px);
  background-size: 64px 64px; transform: perspective(520px) rotateX(64deg); transform-origin: 50% 100%;
  -webkit-mask-image: linear-gradient(to top, #000 0%, transparent 85%); mask-image: linear-gradient(to top, #000 0%, transparent 85%);
  animation: lg-grid 6s linear infinite;
}
.lg-sparks i { position: absolute; bottom: -20px; border-radius: 50%; background: radial-gradient(circle, #fff, rgb(232 121 249 / 0%) 70%); opacity: 0; animation: lg-rise linear infinite; }
.lg-chips { position: absolute; inset: 0; transform: translate3d(calc(var(--px) * 26px), calc(var(--py) * 20px), 0); transition: transform .4s ease-out; }
.lg-chip {
  position: absolute; display: grid; gap: 1px; padding: 10px 16px; border-radius: 16px;
  background: linear-gradient(135deg, rgb(255 255 255 / 16%), rgb(255 255 255 / 4%));
  border: 1px solid rgb(255 255 255 / 22%); box-shadow: 0 10px 30px rgb(0 0 0 / 30%), inset 0 1px 0 rgb(255 255 255 / 35%);
  backdrop-filter: blur(14px) saturate(170%); -webkit-backdrop-filter: blur(14px) saturate(170%);
  animation: lg-bob 7s ease-in-out infinite;
}
.lg-chip b { font-size: 14px; } .lg-chip span { font-size: 11px; color: #d9bdfa; }
.lg-back {
  position: absolute; left: 22px; top: 20px; z-index: 3; padding: 9px 16px; border-radius: 999px; cursor: pointer; font: inherit; font-size: 13px; color: #f6efff;
  background: rgb(255 255 255 / 9%); border: 1px solid rgb(255 255 255 / 20%); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); transition: background .2s, transform .2s;
}
.lg-back:hover { background: rgb(255 255 255 / 16%); transform: translateX(-2px); }
.lg-center { position: relative; z-index: 2; display: grid; place-items: center; height: 100%; padding: 24px; overflow-y: auto; perspective: 1200px; }

/* ---- liquid glass card ---- */
.lg-card {
  --mx: 50%; --my: 0%; --rx: 0deg; --ry: 0deg;
  position: relative; width: min(480px, 100%); margin: auto; border-radius: 32px;
  animation: lg-pop .8s cubic-bezier(.2, .9, .25, 1.15) both;
  box-shadow: 0 40px 90px rgb(8 0 24 / 60%), 0 0 90px rgb(168 85 247 / 22%);
}
.lg-glass {
  position: absolute; inset: 0; border-radius: inherit;
  background: linear-gradient(145deg, rgb(255 255 255 / 14%) 0%, rgb(255 255 255 / 4%) 50%, rgb(168 85 247 / 10%) 100%);
  backdrop-filter: blur(14px) saturate(170%) brightness(1.08); -webkit-backdrop-filter: blur(14px) saturate(170%) brightness(1.08);
  border: 1px solid rgb(255 255 255 / 22%);
  box-shadow: inset 0 1.5px 0 rgb(255 255 255 / 55%), inset 0 -1px 0 rgb(255 255 255 / 10%), inset 0 0 40px rgb(255 255 255 / 6%);
}
.lg-sheen {
  position: absolute; inset: 0; border-radius: inherit; pointer-events: none; mix-blend-mode: soft-light;
  background: radial-gradient(360px circle at var(--mx) var(--my), rgb(255 255 255 / 55%), transparent 60%);
}
.lg-sheen::after { content: ''; position: absolute; inset: 0; border-radius: inherit; padding: 1px; background: conic-gradient(from var(--spin, 0deg), transparent, rgb(232 121 249 / 80%), transparent 30%, rgb(124 58 237 / 80%), transparent 65%); -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); -webkit-mask-composite: xor; mask-composite: exclude; animation: lg-spin 7s linear infinite; }
@property --spin { syntax: '<angle>'; inherits: false; initial-value: 0deg; }
.lg-body { position: relative; display: grid; justify-items: center; gap: 12px; padding: 34px 34px 28px; text-align: center; }
.lg-logo { position: relative; display: grid; place-items: center; width: 84px; height: 84px; margin-bottom: 2px; animation: lg-in .7s .1s both; }
.lg-logo img { position: relative; width: 60px; height: 60px; border-radius: 16px; object-fit: contain; filter: drop-shadow(0 6px 18px rgb(168 85 247 / 70%)); }
.lg-ring { position: absolute; inset: 0; border-radius: 50%; border: 1.5px solid rgb(232 121 249 / 55%); animation: lg-pulse 2.8s ease-out infinite; }
.lg-eyebrow { font-size: 11px; font-weight: 700; letter-spacing: .26em; color: #e9b8ff; animation: lg-in .7s .18s both; }
.lg-title { margin: 0; border: 0; padding: 0; font-size: clamp(28px, 5vw, 36px); line-height: 1.1; letter-spacing: -.02em; color: #fff; animation: lg-in .7s .24s both; }
.lg-title span { background: linear-gradient(90deg, #f0abfc, #a78bfa, #67e8f9, #f0abfc); background-size: 250% 100%; -webkit-background-clip: text; background-clip: text; color: transparent; animation: lg-shimmer 6s linear infinite; }
.lg-sub { margin: 0; max-width: 380px; font-size: 14px; line-height: 1.55; color: #d9c7f2; animation: lg-in .7s .3s both; }
.lg-features { display: grid; gap: 8px; width: 100%; margin: 8px 0 4px; padding: 0; list-style: none; }
.lg-features li { display: flex; align-items: center; gap: 12px; padding: 10px 12px; border-radius: 14px; text-align: left; background: rgb(255 255 255 / 7%); border: 1px solid rgb(255 255 255 / 12%); opacity: 0; animation: lg-in .6s both; transition: background .2s, transform .2s, border-color .2s; }
.lg-features li:hover { background: rgb(255 255 255 / 13%); border-color: rgb(232 121 249 / 45%); transform: translateX(4px); }
.lg-fi { display: grid; place-items: center; flex: none; width: 34px; height: 34px; border-radius: 10px; background: linear-gradient(135deg, rgb(217 70 239 / 55%), rgb(124 58 237 / 55%)); box-shadow: 0 0 16px rgb(217 70 239 / 40%); }
.lg-fi svg, .lg-trust svg { width: 18px; height: 18px; fill: none; stroke: #fff; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.lg-ft { display: grid; } .lg-ft b { font-size: 13.5px; color: #fff; } .lg-ft small { font-size: 12px; color: #cdb6ea; }
.lg-signed { margin: 0; font-size: 12.5px; color: #fde68a; } .lg-signed a, .lg-help a { color: #f0abfc; }

/* ---- button ---- */
.lg-btn {
  position: relative; width: 100%; margin-top: 8px; padding: 0; border: 0; border-radius: 16px; overflow: hidden; cursor: pointer; color: #fff; font: inherit; font-size: 16px; font-weight: 700;
  background: linear-gradient(135deg, #7c3aed, #c026d3 60%, #7c3aed); background-size: 200% 100%;
  box-shadow: 0 10px 30px rgb(168 85 247 / 45%), inset 0 1px 0 rgb(255 255 255 / 45%), inset 0 -2px 0 rgb(0 0 0 / 15%);
  transition: transform .18s, box-shadow .25s, background-position .6s; animation: lg-in .7s .55s both;
}
.lg-btn:hover:not(:disabled) { transform: translateY(-2px) scale(1.012); background-position: 100% 0; box-shadow: 0 16px 40px rgb(217 70 239 / 55%), inset 0 1px 0 rgb(255 255 255 / 55%); }
.lg-btn:active:not(:disabled) { transform: translateY(1px) scale(.985); }
.lg-btn:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
.lg-btn:disabled { cursor: progress; }
.lg-btn-inner { position: relative; z-index: 2; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 16px 20px; }
.lg-discord { width: 22px; height: 22px; fill: currentColor; }
.lg-btn-glow { position: absolute; inset: 0; z-index: 1; background: linear-gradient(110deg, transparent 30%, rgb(255 255 255 / 45%) 50%, transparent 70%); transform: translateX(-120%); animation: lg-sweep 3.6s ease-in-out 1.2s infinite; }
.lg-btn.busy .lg-btn-glow { animation-duration: 1.2s; animation-delay: 0s; }
.lg-btn.err { background: linear-gradient(135deg, #be123c, #e11d48); }
.lg-bar { position: absolute; left: 0; bottom: 0; z-index: 3; height: 4px; background: #fff; box-shadow: 0 0 12px #fff; transition: width .6s cubic-bezier(.3, .8, .3, 1); }
.lg-spin { width: 20px; height: 20px; border-radius: 50%; border: 3px solid rgb(255 255 255 / 35%); border-top-color: #fff; animation: lg-rot .7s linear infinite; }
.lg-ripple { position: absolute; z-index: 1; width: 10px; height: 10px; margin: -5px 0 0 -5px; border-radius: 50%; background: rgb(255 255 255 / 55%); animation: lg-ripple .7s ease-out forwards; }
.lg-error { margin: 0; padding: 9px 12px; border-radius: 10px; font-size: 13px; color: #fecdd3; background: rgb(225 29 72 / 22%); border: 1px solid rgb(251 113 133 / 40%); }
.lg-live { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.lg-trust { display: flex; gap: 8px; align-items: flex-start; margin: 4px 0 0; font-size: 11.5px; line-height: 1.5; color: #bda3dd; text-align: left; animation: lg-in .7s .65s both; }
.lg-trust svg { flex: none; width: 16px; height: 16px; margin-top: 1px; stroke: #86efac; }
.lg-help { margin: 0; font-size: 12px; color: #bda3dd; animation: lg-in .7s .7s both; }

/* sharp shapes behind the glass, so the refraction has something to bend */
.lg-orbs { position: absolute; inset: 0; overflow: hidden; }
.lg-orbs i { position: absolute; border-radius: 50%; animation: lg-orbit 20s ease-in-out infinite; }
.o1 { width: 240px; height: 240px; left: 30%; top: 12%; background: linear-gradient(135deg, #f0abfc, #7c3aed); box-shadow: 0 0 80px rgb(217 70 239 / 60%); }
.o2 { width: 150px; height: 150px; right: 26%; bottom: 14%; background: linear-gradient(135deg, #67e8f9, #6366f1); box-shadow: 0 0 70px rgb(99 102 241 / 60%); animation-delay: -7s; animation-direction: reverse; }
.o3 { width: 90px; height: 90px; left: 20%; bottom: 20%; background: linear-gradient(135deg, #fde68a, #f472b6); animation-delay: -12s; animation-duration: 26s; }
.lg-word { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); font-size: clamp(120px, 26vw, 360px); font-weight: 900; letter-spacing: .06em; color: transparent; -webkit-text-stroke: 2px rgb(232 121 249 / 40%); white-space: nowrap; user-select: none; }
@keyframes lg-orbit { 0%, 100% { transform: translate(0, 0) scale(1); } 25% { transform: translate(18vw, 8vh) scale(1.1); } 50% { transform: translate(24vw, -10vh) scale(.9); } 75% { transform: translate(6vw, -16vh) scale(1.05); } }
.refract .lg-glass { background: linear-gradient(145deg, rgb(255 255 255 / 7%), rgb(255 255 255 / 2%) 55%, rgb(168 85 247 / 7%)); border-color: rgb(255 255 255 / 14%); }
.refract .lg-chip { background: rgb(255 255 255 / 4%); border-color: rgb(255 255 255 / 12%); box-shadow: 0 10px 30px rgb(0 0 0 / 25%); }
.refract .lg-back { background: rgb(255 255 255 / 4%); border-color: rgb(255 255 255 / 14%); }
@keyframes lg-fade { from { opacity: 0; } }
@keyframes lg-pop { from { opacity: 0; transform: translateY(40px) scale(.94); } }
@keyframes lg-in { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
@keyframes lg-float { 50% { transform: translate3d(6vw, 5vh, 0) scale(1.15); } }
@keyframes lg-bob { 50% { transform: translateY(-14px); } }
@keyframes lg-grid { to { background-position: 0 64px; } }
@keyframes lg-rise { 0% { opacity: 0; transform: translate3d(0, 0, 0); } 15% { opacity: .9; } 100% { opacity: 0; transform: translate3d(var(--drift), -105vh, 0); } }
@keyframes lg-spin { to { --spin: 360deg; } }
@keyframes lg-shimmer { to { background-position: 250% 0; } }
@keyframes lg-sweep { 0%, 55% { transform: translateX(-120%); } 100% { transform: translateX(120%); } }
@keyframes lg-rot { to { transform: rotate(360deg); } }
@keyframes lg-ripple { to { transform: scale(46); opacity: 0; } }
@keyframes lg-pulse { 0% { transform: scale(.85); opacity: .9; } 100% { transform: scale(1.45); opacity: 0; } }

@media (max-width: 720px) { .lg-chips { display: none; } .lg-body { padding: 26px 20px 22px; } .lg-back { left: 12px; top: 12px; } .lg-center { align-items: end; padding: 64px 12px 12px; } .lg-card { border-radius: 28px; } }
@media (prefers-reduced-motion: reduce) {
  .lg-stage *, .lg-stage *::before, .lg-stage *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important; }
  .lg-features li { opacity: 1; }
}
@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) { .lg-glass { background: rgb(40 18 70 / 88%); } }
</style>
