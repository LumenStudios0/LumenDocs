<script setup>
import { onMounted, onBeforeUnmount, ref } from 'vue'
import { getDiscordSession } from './discord-session'

// Real Discord guild icons, looked up via Discord's public (no-auth) invite API
// - https://discord.com/api/v10/invites/axorastudios -> id 1508170529838993520, icon a_e8275d91e4eff127754a952f6f99850f
// - https://discord.com/api/v10/invites/lumenstudios  -> id 1525584805209702620, icon a_8033ec1d2be209f86fc70ac5271894aa
// Both are animated (the "a_" prefix), so they're served as .gif.
const AXORA_ICON = 'https://cdn.discordapp.com/icons/1508170529838993520/a_e8275d91e4eff127754a952f6f99850f.gif'
const LUMEN_DISCORD_ICON = 'https://cdn.discordapp.com/icons/1525584805209702620/a_8033ec1d2be209f86fc70ac5271894aa.gif'
const LUMENBUILD_LOGO = 'https://lumenbuild.net/brand/lumenbuild-512.png'
const LUMEN_LOGO = '/assets/lumen-logo.png'

const links = [
  { label: 'Axora Studios Discord', sub: 'Manager · community & server', href: 'https://discord.gg/axorastudios', img: AXORA_ICON },
  { label: 'Lumen Studios Discord', sub: 'Owner · support & updates', href: 'https://discord.gg/lumenstudios', img: LUMEN_DISCORD_ICON },
  { label: 'Lumen Studios', sub: 'Minecraft plugins, server builds & commissions', href: 'https://lumenstudio.fyi', img: LUMEN_LOGO },
  { label: 'LumenBuild', sub: 'AI website & Tebex store builder for server owners', href: 'https://lumenbuild.net', img: LUMENBUILD_LOGO },
]

const roles = ['Manager @ Axora Studios', 'Owner @ Lumen Studios', 'Owner @ LumenBuild']

const studios = [
  {
    name: 'Lumen Studios',
    role: 'Owner',
    logo: LUMEN_LOGO,
    body: 'Minecraft plugins sold on BuiltByBit, custom server builds, and paid commissions - anti-cheat, economy, PvP and server-core systems built in Java.',
    links: [
      { label: 'Website', href: 'https://lumenstudio.fyi' },
      { label: 'Discord', href: 'https://discord.gg/lumenstudios' },
    ],
  },
  {
    name: 'Axora Studios',
    role: 'Manager',
    logo: AXORA_ICON,
    logoRound: true,
    body: 'A partner studio - I manage day-to-day operations and the community on their Discord.',
    links: [
      { label: 'Discord', href: 'https://discord.gg/axorastudios' },
    ],
  },
  {
    name: 'LumenBuild',
    role: 'Owner',
    logo: LUMENBUILD_LOGO,
    body: "Your server's website and store, built in minutes - an AI website builder with a built-in store for ranks, kits and perks, automatic in-game delivery, and payouts through your own Stripe account.",
    links: [
      { label: 'lumenbuild.net', href: 'https://lumenbuild.net' },
    ],
  },
]

const whatIDo = [
  { title: 'Minecraft plugin development', body: 'Java plugins sold on BuiltByBit - anti-cheat, economy, PvP and server-core systems.' },
  { title: 'Server & commission work', body: 'Custom plugin and full server builds for clients, from quote through delivery.' },
  { title: 'Gladiator', body: 'Lumen Studios’ flagship anti-cheat and staff toolkit - the project I’m proudest of.' },
  { title: 'LumenBuild', body: 'Building and running an AI website/store builder for Minecraft server owners.' },
  { title: 'Managing Axora Studios', body: 'Day-to-day operations and community management for a partner studio.' },
  { title: 'Server core engineering', body: 'Centurion, a Paper-based server core bundling performance and security into one license.' },
]

const flagship = [
  {
    name: 'Gladiator',
    tag: 'Flagship · Security',
    description: 'Server-side anti-cheat and staff tools: 140+ behaviour checks that only alert when several agree, 100+ blocked cheat clients and mods, and a full incident dashboard.',
    href: 'https://lumenstudio.fyi/products/gladiator',
  },
  {
    name: 'Centurion',
    tag: 'Flagship · Server core',
    description: 'A Paper-based server jar of our own, bundling performance tooling and built-in security as one license.',
    href: 'https://lumenstudio.fyi/products/centurion',
  },
]

const tagline = ref('')
const canvasRef = ref(null)
const glowRef = ref(null)
const discordUser = ref(null) // { avatarUrl, displayName } once a live session resolves
let rafId = null
let typewriterTimer = null

function authMeUrl() {
  const configured = import.meta.env.VITE_DOCS_ASSISTANT_ENDPOINT
  if (!configured) return null
  const url = new URL(configured, window.location.origin)
  url.pathname = url.pathname.replace(/\/chat\/?$/, '').replace(/\/$/, '') + '/auth/me'
  url.search = ''
  return url.href
}

async function loadDiscordIdentity() {
  const token = getDiscordSession()
  const url = authMeUrl()
  if (!token || !url) return
  try {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) return
    const data = await response.json()
    if (data?.user?.avatarUrl) {
      discordUser.value = {
        avatarUrl: data.user.avatarUrl,
        displayName: data.user.globalName || data.user.username || '',
      }
    }
  } catch {
    // No live session (signed out, expired token, offline) - keep the placeholder avatar.
  }
}

onMounted(() => {
  loadDiscordIdentity()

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

  const lines = [
    'Manager at Axora Studios.',
    'Owner of Lumen Studios.',
    'Owner of LumenBuild.',
  ]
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
      <div class="avatar-ring">
        <img v-if="discordUser" class="avatar-img" :src="discordUser.avatarUrl" :alt="discordUser.displayName" />
        <span v-else>c</span>
      </div>
      <p v-if="discordUser" class="signed-in">Signed in as {{ discordUser.displayName }}</p>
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
          <span class="card-icon"><img :src="link.img" :alt="link.label" /></span>
          <span class="card-text">
            <strong>{{ link.label }}</strong>
            <span>{{ link.sub }}</span>
          </span>
          <span class="card-arrow" aria-hidden="true">&#8594;</span>
        </a>
      </section>

      <h2 class="section-title">Studios</h2>
      <section class="studios">
        <article v-for="studio in studios" :key="studio.name" class="studio-card">
          <div class="studio-head">
            <img class="studio-logo" :class="{ round: studio.logoRound }" :src="studio.logo" :alt="studio.name" />
            <div>
              <strong>{{ studio.name }}</strong>
              <span class="studio-role">{{ studio.role }}</span>
            </div>
          </div>
          <p>{{ studio.body }}</p>
          <div class="studio-links">
            <a v-for="l in studio.links" :key="l.href" :href="l.href" target="_blank" rel="noreferrer noopener">{{ l.label }} &#8594;</a>
          </div>
        </article>
      </section>

      <h2 class="section-title">What I do</h2>
      <section class="what">
        <article v-for="(item, i) in whatIDo" :key="item.title" class="what-card" :style="{ '--i': i }">
          <h3>{{ item.title }}</h3>
          <p>{{ item.body }}</p>
        </article>
      </section>

      <h2 class="section-title">Shipped work</h2>
      <section class="flagship">
        <article v-for="item in flagship" :key="item.name" class="flagship-card">
          <span class="flagship-tag">{{ item.tag }}</span>
          <strong>{{ item.name }}</strong>
          <p>{{ item.description }}</p>
          <a :href="item.href" target="_blank" rel="noreferrer noopener">Read more &#8594;</a>
        </article>
      </section>
      <p class="see-more"><a href="/portfolio">See the full portfolio &#8594;</a></p>

      <footer>
        Lumen Studios &middot; <a href="https://lumenstudio.fyi">lumenstudio.fyi</a>
      </footer>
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
  max-width: 720px;
  margin: 0 auto;
  padding: 56px 24px 72px;
}
.avatar-ring {
  width: 92px; height: 92px;
  margin: 0 auto 14px;
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(140deg, #8b5cf6, #38bdf8);
  position: relative;
  overflow: hidden;
}
.avatar-ring::before {
  content: ''; position: absolute; inset: -6px; border-radius: 50%;
  border: 1px solid rgba(167,139,250,0.4);
  animation: spin 10s linear infinite;
  pointer-events: none;
}
.avatar-ring::after {
  content: ''; position: absolute; inset: -14px; border-radius: 50%;
  border: 1px dashed rgba(56,189,248,0.25);
  animation: spin 22s linear infinite reverse;
  pointer-events: none;
}
.avatar-ring span { font-size: 2rem; font-weight: 700; color: #0a0a12; }
.avatar-img { width: 100%; height: 100%; object-fit: cover; border-radius: 50%; }
@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }

.signed-in {
  text-align: center;
  font-size: 0.75rem;
  color: #38bdf8;
  margin: 0 0 6px;
}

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

.links { display: grid; gap: 12px; margin-bottom: 48px; }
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
  overflow: hidden;
}
.card-icon img { width: 100%; height: 100%; object-fit: cover; }
.card-text { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.card-text strong { font-size: 0.95rem; }
.card-text span { font-size: 0.8rem; color: #9b94b8; }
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

.studios { display: grid; gap: 14px; margin-bottom: 48px; }
.studio-card {
  border-radius: 16px;
  border: 1px solid rgba(255,255,255,0.08);
  background: linear-gradient(160deg, rgba(139,92,246,0.07), rgba(255,255,255,0.01));
  padding: 18px;
}
.studio-head { display: flex; align-items: center; gap: 12px; margin-bottom: 10px; }
.studio-logo { width: 40px; height: 40px; border-radius: 10px; object-fit: cover; background: #fff; }
.studio-logo.round { border-radius: 50%; background: transparent; }
.studio-head strong { display: block; font-size: 1rem; }
.studio-role { font-size: 0.78rem; color: #a78bfa; }
.studio-card p { margin: 0 0 10px; font-size: 0.86rem; color: #9b94b8; line-height: 1.5; }
.studio-links { display: flex; gap: 16px; flex-wrap: wrap; }
.studio-links a { font-size: 0.82rem; color: #38bdf8; text-decoration: none; }
.studio-links a:hover { text-decoration: underline; }

.what { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 12px; margin-bottom: 48px; }
.what-card {
  border-radius: 14px;
  border: 1px solid rgba(255,255,255,0.08);
  background: linear-gradient(160deg, rgba(139,92,246,0.07), rgba(255,255,255,0.01));
  padding: 16px;
}
.what-card h3 { margin: 0 0 6px; font-size: 0.9rem; color: #a78bfa; }
.what-card p { margin: 0; font-size: 0.82rem; color: #9b94b8; line-height: 1.45; }

.flagship { display: grid; grid-template-columns: repeat(2, minmax(0,1fr)); gap: 14px; margin-bottom: 10px; }
.flagship-card {
  border: 1px solid rgba(139,92,246,0.25);
  border-radius: 14px;
  padding: 18px;
  background: rgba(255,255,255,0.03);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.flagship-tag { font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.06em; color: #38bdf8; }
.flagship-card strong { font-size: 1.05rem; }
.flagship-card p { margin: 0; font-size: 0.82rem; color: #9b94b8; line-height: 1.45; flex: 1; }
.flagship-card a { font-size: 0.82rem; color: #a78bfa; text-decoration: none; }
.flagship-card a:hover { text-decoration: underline; }

.see-more { text-align: center; margin: 0 0 44px; }
.see-more a { color: #9b94b8; font-size: 0.85rem; text-decoration: none; }
.see-more a:hover { color: #a78bfa; }

footer {
  text-align: center;
  color: #9b94b8;
  font-size: 0.8rem;
}
footer a { color: #a78bfa; text-decoration: none; }

@media (max-width: 560px) {
  .what, .flagship { grid-template-columns: 1fr; }
}
</style>
