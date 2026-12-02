<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'

const experienceRoot = ref<HTMLElement | null>(null)
const sphereCanvas = ref<HTMLCanvasElement | null>(null)
let motionPreference: MediaQueryList | undefined
let pointerFrame = 0
let stopSphere: (() => void) | undefined

// Dense woven-mesh torus for the hero — purple-to-blue, directionally lit, with a soft organic
// bump map and a specular crown so it reads as a solid, knit-fabric sphere. Pure Canvas 2D, no
// dependency.
function startHeroSphere(canvas: HTMLCanvasElement): () => void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return () => {}
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  let width = 0
  let height = 0
  let frameId = 0
  let time = 0
  const reduced = motionPreference?.matches ?? false

  function resize() {
    const rect = canvas.getBoundingClientRect()
    width = Math.max(1, Math.round(rect.width * dpr))
    height = Math.max(1, Math.round(rect.height * dpr))
    canvas.width = width
    canvas.height = height
  }
  resize()
  window.addEventListener('resize', resize)

  // Lower density on small/mobile viewports to keep this smooth on phones.
  const isCompact = window.innerWidth < 720
  const RINGS = isCompact ? 58 : 84
  const PER_RING = isCompact ? 86 : 130
  const points: Array<{ u: number; v: number; n: number }> = []
  for (let i = 0; i < RINGS; i++) {
    const u = (i / RINGS) * Math.PI * 2
    for (let j = 0; j < PER_RING; j++) {
      const v = (j / PER_RING) * Math.PI * 2
      // Layered noise: a slow wave for an organic silhouette, plus a fine high-frequency
      // layer for the fuzzy, fur-like surface texture of the reference render.
      const n = Math.sin(u * 5 + v * 3) * 0.45 + Math.sin(u * 11 - v * 7) * 0.25
        + Math.sin(v * 29 + u * 13) * 0.2 + Math.sin(u * 37 - v * 19) * 0.12
      points.push({ u, v, n })
    }
  }
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t
  const clamp01 = (t: number) => Math.max(0, Math.min(1, t))

  function draw() {
    if (!ctx) return
    ctx.clearRect(0, 0, width, height)
    const cx = width / 2
    const cy = height / 2
    const scaleBase = Math.min(width, height)
    const mainRadius = scaleBase * 0.26
    const tubeRadius = mainRadius * 0.56
    const spin = time * 0.00022
    const tilt = 0.52 + Math.sin(time * 0.0001) * 0.04
    const cosY = Math.cos(spin)
    const sinY = Math.sin(spin)
    const cosX = Math.cos(tilt)
    const sinX = Math.sin(tilt)
    const perspective = scaleBase * 1.6

    // Light coming from the upper-left-front, like the reference render.
    const lightLen = Math.hypot(-0.55, -0.55, 0.62)
    const lx = -0.55 / lightLen
    const ly = -0.55 / lightLen
    const lz = 0.62 / lightLen

    const projected = points.map(p => {
      const bump = 1 + p.n * 0.09
      const wobble = Math.sin(spin * 1.6 + p.u * 3) * 0.05
      const v = p.v + wobble
      const ring = (mainRadius + tubeRadius * Math.cos(v)) * bump
      const x = ring * Math.cos(p.u)
      const z = ring * Math.sin(p.u)
      const y0 = tubeRadius * Math.sin(v) * bump
      const x1 = x * cosY - z * sinY
      const z1 = x * sinY + z * cosY
      const y1 = y0 * cosX - z1 * sinX
      const z2 = y0 * sinX + z1 * cosX
      const depthScale = perspective / (perspective + z2)

      // Approximate surface normal, rotated through the same transform as the point.
      const nx0 = Math.cos(v) * Math.cos(p.u)
      const ny0 = Math.sin(v)
      const nz0 = Math.cos(v) * Math.sin(p.u)
      const nx1 = nx0 * cosY - nz0 * sinY
      const nz1 = nx0 * sinY + nz0 * cosY
      const ny1 = ny0 * cosX - nz1 * sinX
      const nz2 = ny0 * sinX + nz1 * cosX
      const lit = clamp01(nx1 * lx + ny1 * ly + nz2 * lz)

      return {
        x: cx + x1 * depthScale,
        y: cy + y1 * depthScale,
        depth: z2,
        scale: depthScale,
        mix: (Math.sin(v) + 1) / 2,
        lit,
      }
    })
    projected.sort((a, b) => a.depth - b.depth)
    const ambient = 0.16
    for (const p of projected) {
      const shade = ambient + (1 - ambient) * p.lit
      const specular = Math.pow(p.lit, 4.5) * 0.85
      let r = lerp(124, 94, p.mix) * shade
      let g = lerp(63, 196, p.mix) * shade
      let b = lerp(242, 255, p.mix) * shade
      r = lerp(r, 255, specular)
      g = lerp(g, 255, specular)
      b = lerp(b, 255, specular)
      const size = Math.max(0.55, (0.7 + shade * 1.35) * p.scale) * dpr
      const alpha = clamp01(0.22 + shade * 0.85) * clamp01(p.scale - 0.05)
      ctx.beginPath()
      ctx.fillStyle = `rgba(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)}, ${alpha.toFixed(3)})`
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  function tick() {
    time += 16
    draw()
    frameId = requestAnimationFrame(tick)
  }

  if (reduced) {
    draw()
  } else {
    tick()
  }

  return () => {
    cancelAnimationFrame(frameId)
    window.removeEventListener('resize', resize)
  }
}

function syncMotionPreference() {
  const root = experienceRoot.value
  if (!root) return
  if (motionPreference?.matches) {
    cancelAnimationFrame(pointerFrame)
    root.style.setProperty('--hero-x', '0')
    root.style.setProperty('--hero-y', '0')
  }
}

function handleHeroPointer(event: PointerEvent) {
  if (event.pointerType === 'touch' || motionPreference?.matches || document.hidden) return
  const hero = event.currentTarget
  if (!(hero instanceof HTMLElement)) return
  const bounds = hero.getBoundingClientRect()
  const x = Math.max(-0.5, Math.min(0.5, (event.clientX - bounds.left) / bounds.width - 0.5))
  const y = Math.max(-0.5, Math.min(0.5, (event.clientY - bounds.top) / bounds.height - 0.5))
  cancelAnimationFrame(pointerFrame)
  pointerFrame = requestAnimationFrame(() => {
    experienceRoot.value?.style.setProperty('--hero-x', String(x))
    experienceRoot.value?.style.setProperty('--hero-y', String(y))
  })
}

function resetHeroPointer() {
  cancelAnimationFrame(pointerFrame)
  experienceRoot.value?.style.setProperty('--hero-x', '0')
  experienceRoot.value?.style.setProperty('--hero-y', '0')
}

onMounted(() => {
  const root = experienceRoot.value
  if (!root) return
  motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
  motionPreference.addEventListener('change', syncMotionPreference)
  syncMotionPreference()
  if (sphereCanvas.value) stopSphere = startHeroSphere(sphereCanvas.value)
})

onUnmounted(() => {
  motionPreference?.removeEventListener('change', syncMotionPreference)
  cancelAnimationFrame(pointerFrame)
  stopSphere?.()
})
</script>

<template>
  <div ref="experienceRoot" class="home-experience">
    <section class="launch" aria-labelledby="launch-title" @pointermove="handleHeroPointer" @pointerleave="resetHeroPointer">
      <div class="launch-atmosphere" aria-hidden="true">
        <div class="launch-grid" />
        <div class="launch-beam launch-beam-one" /><div class="launch-beam launch-beam-two" />
        <div class="launch-scan" />
      </div>

      <div class="engine-stage" aria-label="Lumen Studios illustration">
        <div class="engine-art hero-sphere-wrap" aria-hidden="true">
          <canvas ref="sphereCanvas" class="hero-sphere-canvas"></canvas>
        </div>
      </div>

      <div class="launch-copy">
        <span class="launch-label"><span /> LUMEN STUDIOS</span>
        <h1 id="launch-title" class="launch-title"><span class="launch-statement">Lighting the way<br>for better Minecraft servers.</span></h1>
        <p class="launch-description">Your server. In good hands.</p>
      </div>
    </section>

    <section class="home-info home-reveal" aria-label="About Lumen Studios">
      <p class="home-info-text">Lumen Studios builds Minecraft plugins, configures servers, and keeps every tool working together — from your first install to the server you actually set out to run.</p>
      <div class="home-info-actions">
        <a class="home-button home-button-primary" href="/account/">View dashboard <span aria-hidden="true">→</span></a>
        <a class="home-button home-button-secondary" href="/docs/">View docs <span aria-hidden="true">→</span></a>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home-experience {
  --home-purple: #7b3ff2;
  --home-ink: var(--vp-c-text-1);
  --home-muted: var(--vp-c-text-2);
  width: min(1200px, 100%);
  margin: 0 auto 80px;
  color: var(--home-ink);
}

.home-experience a {
  text-decoration: none;
}

.launch {
  position: relative;
  isolation: isolate;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: clamp(32px, 5vw, 76px);
  align-items: center;
  padding: clamp(48px, 7vw, 100px) 0 64px;
}

.launch-copy { position: relative; z-index: 1; }
.launch-atmosphere { position: absolute; inset: -40px -32px; overflow: hidden; z-index: -1; pointer-events: none; }
.launch-grid {
  position: absolute; inset: 0;
  background-image: linear-gradient(rgb(149 108 255 / 10%) 1px, transparent 1px), linear-gradient(90deg, rgb(149 108 255 / 10%) 1px, transparent 1px);
  background-size: 48px 48px;
  mask-image: radial-gradient(ellipse at 35% 44%, black, transparent 68%);
  opacity: 0.55;
}
.launch-beam { position: absolute; width: 80%; height: 170px; background: linear-gradient(90deg, transparent, #9c57ff25, #cab0ff35, transparent); transform: rotate(-35deg); filter: blur(28px); animation: engine-light-pass 14s ease-in-out infinite; }
.launch-beam-one { top: 8%; left: 15%; }
.launch-beam-two { bottom: 10%; right: 0; animation-delay: -7s; opacity: .5; }
.launch-scan { position: absolute; inset: 0; background: linear-gradient(transparent, #b990ff12, transparent); height: 100px; animation: engine-scan 9s cubic-bezier(.45,0,.55,1) infinite; }
.launch-title .launch-statement {
  display: inline-block; background-size: 200% 100%;
  background-image: linear-gradient(105deg, #e5d5ff, #b188ff 35%, #8252ed 60%, #dfcaff);
  -webkit-background-clip: text;
  background-clip: text;
  color: #b188ff;
  -webkit-text-fill-color: transparent;
  animation: engine-type-reveal 1200ms cubic-bezier(.16,1,.3,1) 140ms both;
}
.launch-description { animation: engine-copy-reveal 900ms cubic-bezier(.16,1,.3,1) 300ms both; }
.engine-stage { position: relative; min-width: 0; perspective: 1000px; animation: engine-stage-enter 1300ms cubic-bezier(.16,1,.3,1) 160ms both; }
.engine-art { position: relative; aspect-ratio: 1; transform-style: preserve-3d; transform: rotateX(calc(var(--hero-y,0) * -10deg)) rotateY(calc(var(--hero-x,0) * 12deg)); transition: transform 500ms cubic-bezier(.16,1,.3,1); }
.hero-sphere-wrap { display: flex; align-items: center; justify-content: center; }
.hero-sphere-canvas {
  width: 100%;
  height: 100%;
  display: block;
  filter: drop-shadow(0 0 46px rgba(94, 196, 255, 0.22)) drop-shadow(0 0 90px rgba(123, 63, 242, 0.28));
}

@keyframes engine-type-reveal { from { opacity: 0; clip-path: inset(0 0 100% 0); transform: translateY(45px) rotateX(18deg); } to { opacity: 1; clip-path: inset(0); transform: none; } }
@keyframes engine-copy-reveal { from { opacity: 0; transform: translateY(24px); filter: blur(4px); } to { opacity: 1; transform: none; filter: blur(0); } }
@keyframes engine-stage-enter { from { opacity: 0; transform: rotateY(-18deg) translateY(45px) scale(.86); } to { opacity: 1; transform: none; } }
@keyframes engine-scan { 0%,100% { translate: 0 -100px; opacity: 0; } 15%,85% { opacity: 1; } 90% { translate: 0 700px; opacity: 0; } }
@keyframes engine-light-pass { 0%,100% { translate: -10% 0; opacity: .3; } 50% { translate: 15% -60px; opacity: 1; } }

@media (max-width: 720px) {
  .engine-art { transform: none; overflow: clip; aspect-ratio: auto; width: 100%; height: 280px; }
  .launch-atmosphere { inset: -20px 0; }
  .engine-stage { max-width: 420px; width: 100%; height: 280px; margin: 0 auto; }
}

.launch-label {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  color: var(--vp-c-text-2);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.1em;
}

.launch-label > span:first-child {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #a986ff;
  box-shadow: 0 0 14px #956cff;
}

.launch .launch-title {
  margin: 26px 0 24px;
  color: var(--vp-c-text-1);
  font-size: clamp(44px, 4.7vw, 68px);
  font-weight: 750;
  line-height: 1.03;
  letter-spacing: -0.065em;
}

.launch-description {
  max-width: 430px;
  margin: 0;
  color: var(--home-muted);
  font-size: 17px;
  line-height: 1.8;
}

@media (max-width: 960px) {
  .launch { gap: 32px; }
  .launch .launch-title { font-size: 46px; }
}

@media (max-width: 720px) {
  .launch { grid-template-columns: 1fr; padding-top: 36px; gap: 36px; }
  .launch-copy { text-align: center; }
  .launch .launch-title { font-size: clamp(40px, 10vw, 64px); }
  .launch-description { margin-inline: auto; font-size: 16px; }
}

.launch a:focus-visible { outline: 2px solid var(--vp-c-brand-1); outline-offset: 4px; }

.home-info {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: clamp(24px, 5vw, 60px);
  margin: 40px 0 72px;
  padding: clamp(28px, 5vw, 46px);
  overflow: hidden;
  border: 1px solid var(--vp-c-divider);
  border-radius: 22px;
  background:
    radial-gradient(ellipse at 85% 30%, var(--lumen-accent-blue-soft), transparent 55%),
    linear-gradient(135deg, var(--vp-c-bg-soft), var(--vp-c-bg));
}

.home-info-text {
  margin: 0;
  max-width: 560px;
  color: var(--home-muted);
  font-size: 1rem;
  line-height: 1.8;
}

.home-info-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  justify-self: end;
}

@media (max-width: 720px) {
  .home-info { grid-template-columns: 1fr; text-align: center; }
  .home-info-actions { justify-content: center; justify-self: center; }
}

.home-button {
  display: inline-flex;
  min-height: 44px;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 0 16px;
  border: 1px solid transparent;
  border-radius: 10px;
  font-size: 0.82rem;
  font-weight: 680;
  transition: transform 160ms ease, border-color 160ms ease, background 160ms ease;
}

.home-button span { transition: transform 300ms cubic-bezier(0.16, 1, 0.3, 1); }
.home-button:hover span { transform: translate(3px, -2px); }

.home-button:hover {
  transform: translateY(-2px);
}

.home-button-primary {
  background: var(--home-purple);
  color: white;
  box-shadow: 0 7px 22px rgb(123 63 242 / 24%);
}

.home-button-primary:hover {
  background: #8d5af5;
}

.home-button-secondary {
  border-color: var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  color: var(--home-ink);
}

.home-button-secondary:hover {
  border-color: var(--home-purple);
}
</style>
