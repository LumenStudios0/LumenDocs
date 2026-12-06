<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue'

const links = [
  { label: 'Axora Studios Discord', sub: 'Manager', href: 'https://discord.gg/axorastudios', icon: 'discord' },
  { label: 'Lumen Studios Discord', sub: 'Owner', href: 'https://discord.gg/lumenstudios', icon: 'discord' },
  { label: 'Lumen Studios', sub: 'Minecraft plugins, server builds & commissions', href: 'https://lumenstudio.fyi', icon: 'site' },
  { label: 'LumenBuild', sub: 'AI website & store builder for server owners - in development', href: 'https://lumenstudio.fyi', icon: 'build', badge: 'Coming soon' },
]

const roles = ['Manager @ Axora Studios', 'Owner @ Lumen Studios', 'Owner @ LumenBuild']

const whatIDo = [
  { title: 'Minecraft plugin development', body: "Java plugins sold on BuiltByBit - anti-cheat, economy, PvP and server-core systems." },
  { title: 'Server & commission work', body: 'Custom plugin and full server builds for clients, from quote through delivery.' },
  { title: 'Gladiator', body: 'Lumen Studios’ flagship anti-cheat and staff toolkit - the project I’m proudest of.' },
  { title: 'LumenBuild', body: 'An AI chat-driven website and Tebex store builder for Minecraft server owners.' },
]

const tagline = ref('')
const canvasRef = ref(null)
const glowRef = ref(null)
let rafId = null
let typewriterTimer = null

onMounted(() => {
  const canvas = canvasRef.value
  if (canvas) {
    const ctx = canvas.getContext('2d')
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let stars = []
    function resize() {
      canvas.width = canvas.offsetWidth
      canvas.height = canvas.offsetHeight
    }
    function makeStars() {
      const count = Math.min(140, Math.floor((canvas.width * canvas.height) / 9000))
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: Math.random() * 1.4 + 0.3,
        s: Math.random() * 0.25 + 0.05,
        o: Math.random() * 0.6 + 0.2,
        tw: Math.random() * Math.PI * 2,
      }))
    }
    const onResize = () => { resize(); makeStars() }
    window.addEventListener('resize', onResize)
    resize()
    makeStars()
    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      for (const st of stars) {
        st.y += st.s
        st.tw += 0.02
        if (st.y > canvas.height) { st.y = -4; st.x = Math.random() * canvas.width }
        const tw = (Math.sin(st.tw) + 1) / 2
        ctx.beginPath()
        ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2)
        ctx.fillStyle = `rgba(200,190,255,${(st.o * (0.4 + tw * 0.6)).toFixed(3)})`
        ctx.fill()
      }
      if (!reduceMotion) rafId = requestAnimationFrame(frame)
    }
    frame()
    onBeforeUnmount(() => {
      window.removeEventListener('resize', onResize)
      if (rafId) cancelAnimationFrame(rafId)
    })
  }

  const hasPointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches
  if (hasPointer && glowRef.value) {
    const onMove = (e) => {
      glowRef.value.style.left = e.clientX + 'px'
      glowRef.value.style.top = e.clientY + 'px'
    }
    window.addEventListener('pointermove', onMove)
    onBeforeUnmount(() => window.removeEventListener('pointermove', onMove))
  }

  const lines = ['Manager at Axora Studios.', 'Owner of Lumen Studios.', 'Owner of LumenBuild.']
  let li = 0, ci = 0, deleting = false
  function tick() {
    const line = lines[li]
    if (!deleting) {
      ci++
      tagline.value = line.slice(0, ci)
      if (ci === line.length) { deleting = true; typewriterTimer = setTimeout(tick, 1400); return }
    } else {
      ci--
      tagline.value = line.slice(0, ci)
      if (ci === 0) { deleting = false; li = (li + 1) % lines.length }
    }
    typewriterTimer = setTimeout(tick, deleting ? 28 : 55)
  }
  tick()
  onBeforeUnmount(() => { if (typewriterTimer) clearTimeout(typewriterTimer) })
})

function tilt(event) {
  const card = event.currentTarget
  const rect = card.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width - 0.5
  const y = (event.clientY - rect.top) / rect.height - 0.5
  card.style.transform = `perspective(500px) rotateX(${-y * 4}deg) rotateY(${x * 6}deg) translateY(-2px)`
}
function untilt(event) {
  event.currentTarget.style.transform = ''
}
</script>

<template>
  <div class="carxx-bio">
    <canvas ref="canvasRef" class="field"></canvas>
    <div class="glow-a"></div>
    <div class="glow-b"></div>
    <div ref="glowRef" class="cursor-glow"></div>

    <div class="content">
      <div class="avatar-ring"><span>c</span></div>
      <h1 class="handle">.carxxx</h1>
      <p class="tagline">{{ tagline }}<span class="cursor">&nbsp;</span></p>

      <div class="roles">
        <span v-for="(role, i) in roles" :key="role" class="role-chip" :style="{ '--i': i }">{{ role }}</span>
      </div>

      <section class="links">
        <a
          v-for="link in links"
          :key="link.label"
          class="card"
          :href="link.href"
          target="_blank"
          rel="noreferrer noopener"
          @pointermove="tilt"
          @pointerleave="untilt"
        >
          <span class="card-icon">
            <svg v-if="link.icon === 'discord'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20.3 5.3A18.3 18.3 0 0 0 15.9 4l-.3.6a16 16 0 0 1 3.7 1.4 13.6 13.6 0 0 0-10.9 0A16 16 0 0 1 12 4.6L11.7 4c-1.5.2-3 .6-4.4 1.3C4.6 8.9 3.8 12.4 4.2 15.9a18.4 18.4 0 0 0 5.4 2.7l.7-1.1a12 12 0 0 1-1.9-.9l.5-.4a13.1 13.1 0 0 0 11 0l.5.4a12 12 0 0 1-1.9.9l.7 1.1a18.3 18.3 0 0 0 5.4-2.7c.5-4.1-.6-7.6-3.2-10.6ZM9.7 13.8c-.8 0-1.5-.8-1.5-1.7s.6-1.7 1.5-1.7 1.5.8 1.5 1.7-.7 1.7-1.5 1.7Zm4.7 0c-.8 0-1.5-.8-1.5-1.7s.7-1.7 1.5-1.7 1.5.8 1.5 1.7-.6 1.7-1.5 1.7Z"/></svg>
            <svg v-else-if="link.icon === 'build'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h10M4 17h7"/><circle cx="19" cy="17" r="2"/></svg>
            <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5a13 13 0 0 1 0 17M12 3.5a13 13 0 0 0 0 17"/></svg>
          </span>
          <span class="card-text">
            <strong>{{ link.label }}</strong>
            <span>{{ link.sub }}</span>
          </span>
          <span v-if="link.badge" class="badge">{{ link.badge }}</span>
          <span class="card-arrow" aria-hidden="true">&#8594;</span>
        </a>
      </section>

      <h2 class="section-title">What I do</h2>
      <section class="what">
        <article v-for="(item, i) in whatIDo" :key="item.title" class="what-card" :style="{ '--i': i }">
          <h3>{{ item.title }}</h3>
          <p>{{ item.body }}</p>
        </article>
      </section>
    </div>
  </div>
</template>

<style scoped>
.carxx-bio {
  position: relative;
  min-height: 70vh;
  margin: -24px -24px 0;
  padding: 0;
  overflow: hidden;
  background: #07060d;
  color: #ece9f7;
  border-radius: 16px;
}
.field { position: absolute; inset: 0; z-index: 0; width: 100%; height: 100%; }
.glow-a, .glow-b {
  position: absolute;
  border-radius: 50%;
  filter: blur(90px);
  opacity: 0.55;
  z-index: 0;
  pointer-events: none;
}
.glow-a {
  width: 420px; height: 420px;
  background: radial-gradient(circle, #8b5cf6 0%, transparent 70%);
  top: -140px; left: -100px;
  animation: drift-a 16s ease-in-out infinite alternate;
}
.glow-b {
  width: 380px; height: 380px;
  background: radial-gradient(circle, #38bdf8 0%, transparent 70%);
  bottom: -140px; right: -80px;
  animation: drift-b 18s ease-in-out infinite alternate;
}
@keyframes drift-a { from { transform: translate(0,0) scale(1); } to { transform: translate(50px,30px) scale(1.15); } }
@keyframes drift-b { from { transform: translate(0,0) scale(1); } to { transform: translate(-40px,-20px) scale(1.1); } }
.cursor-glow {
  position: fixed;
  width: 320px; height: 320px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(139,92,246,0.18) 0%, transparent 70%);
  pointer-events: none;
  z-index: 0;
  transform: translate(-50%, -50%);
}
.content {
  position: relative;
  z-index: 1;
  max-width: 640px;
  margin: 0 auto;
  padding: 56px 24px 64px;
}
.avatar-ring {
  width: 92px; height: 92px;
  margin: 0 auto 20px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(140deg, #8b5cf6, #38bdf8);
  position: relative;
}
.avatar-ring::before {
  content: ''; position: absolute; inset: -6px; border-radius: 50%;
  border: 1px solid rgba(167,139,250,0.4);
  animation: spin 10s linear infinite;
}
.avatar-ring::after {
  content: ''; position: absolute; inset: -14px; border-radius: 50%;
  border: 1px dashed rgba(56,189,248,0.25);
  animation: spin 22s linear infinite reverse;
}
.avatar-ring span { font-size: 2rem; font-weight: 700; color: #0a0a12; }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

h1.handle {
  text-align: center;
  font-size: clamp(1.8rem, 6vw, 2.5rem);
  margin: 0 0 6px;
  font-weight: 700;
  background: linear-gradient(120deg, #fff 10%, #a78bfa 50%, #38bdf8 90%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  border: none;
}
.tagline {
  text-align: center;
  color: #9b94b8;
  font-size: 1rem;
  margin: 0 0 24px;
  min-height: 1.4em;
}
.tagline .cursor {
  display: inline-block;
  width: 2px;
  background: #a78bfa;
  animation: blink 0.9s step-end infinite;
}
@keyframes blink { 50% { opacity: 0; } }

.roles { display: flex; flex-wrap: wrap; justify-content: center; gap: 10px; margin-bottom: 36px; }
.role-chip {
  border: 1px solid rgba(139,92,246,0.25);
  background: rgba(255,255,255,0.04);
  padding: 6px 13px;
  border-radius: 999px;
  font-size: 0.82rem;
  color: #ece9f7;
}

.links { display: grid; gap: 12px; margin-bottom: 44px; }
.card {
  position: relative;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px 16px;
  border-radius: 14px;
  background: rgba(255,255,255,0.04);
  border: 1px solid rgba(139,92,246,0.25);
  color: #ece9f7;
  text-decoration: none;
  overflow: hidden;
  transition: transform 0.25s ease, border-color 0.25s ease, background 0.25s ease;
}
.card:hover { border-color: #a78bfa; background: rgba(139,92,246,0.08); }
.card-icon {
  flex: none; width: 38px; height: 38px; border-radius: 11px;
  display: flex; align-items: center; justify-content: center;
  background: rgba(255,255,255,0.05);
  color: #a78bfa;
}
.card-icon svg { width: 20px; height: 20px; }
.card-text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.card-text strong { font-size: 0.95rem; }
.card-text span { font-size: 0.8rem; color: #9b94b8; }
.badge {
  font-size: 0.65rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #38bdf8;
  border: 1px solid rgba(56,189,248,0.4);
  padding: 3px 8px;
  border-radius: 999px;
  flex: none;
}
.card-arrow { color: #9b94b8; transition: transform 0.25s ease, color 0.25s ease; flex: none; }
.card:hover .card-arrow { transform: translateX(4px); color: #a78bfa; }

h2.section-title {
  text-align: center;
  font-size: 0.74rem;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: #9b94b8;
  margin: 0 0 18px;
  border: none;
  padding: 0;
}
.what { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; }
.what-card {
  border-radius: 14px;
  border: 1px solid rgba(255,255,255,0.08);
  background: linear-gradient(160deg, rgba(139,92,246,0.07), rgba(255,255,255,0.01));
  padding: 16px;
}
.what-card h3 { margin: 0 0 6px; font-size: 0.9rem; color: #a78bfa; }
.what-card p { margin: 0; font-size: 0.82rem; color: #9b94b8; line-height: 1.45; }

@media (max-width: 560px) {
  .what { grid-template-columns: 1fr; }
}
</style>
