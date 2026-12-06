// Standalone bio/portfolio page served on the carxx.lumenstudio.fyi subdomain.
// Self-contained (no build step, no external requests) so it can be returned
// directly from the Worker for any request to that host. Keep this file
// free of secrets/env access - it's just markup, styling and a little script.

const LINKS = [
  {
    label: 'Axora Studios Discord',
    sub: 'Manager',
    href: 'https://discord.gg/axorastudios',
    icon: 'discord',
  },
  {
    label: 'Lumen Studios Discord',
    sub: 'Owner',
    href: 'https://discord.gg/lumenstudios',
    icon: 'discord',
  },
  {
    label: 'Lumen Studios',
    sub: 'Minecraft plugins, server builds & commissions',
    href: 'https://lumenstudio.fyi',
    icon: 'site',
  },
  {
    label: 'LumenBuild',
    sub: 'AI website & store builder for server owners — in development',
    href: 'https://lumenstudio.fyi',
    icon: 'build',
    badge: 'Coming soon',
  },
]

const ROLES = [
  'Manager @ Axora Studios',
  'Owner @ Lumen Studios',
  'Owner @ LumenBuild',
]

const WHAT_I_DO = [
  { title: 'Minecraft plugin development', body: 'Java plugins sold on BuiltByBit — anti-cheat, economy, PvP and server-core systems.' },
  { title: 'Server & commission work', body: 'Custom plugin and full server builds for clients, from quote through delivery.' },
  { title: 'Gladiator', body: 'Lumen Studios’ flagship anti-cheat and staff toolkit — the project I’m proudest of.' },
  { title: 'LumenBuild', body: 'An AI chat-driven website and Tebex store builder for Minecraft server owners.' },
]

function esc(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]))
}

const ICONS = {
  discord: '<path d="M20.3 5.3A18.3 18.3 0 0 0 15.9 4l-.3.6a16 16 0 0 1 3.7 1.4 13.6 13.6 0 0 0-10.9 0A16 16 0 0 1 12 4.6L11.7 4c-1.5.2-3 .6-4.4 1.3C4.6 8.9 3.8 12.4 4.2 15.9a18.4 18.4 0 0 0 5.4 2.7l.7-1.1a12 12 0 0 1-1.9-.9l.5-.4a13.1 13.1 0 0 0 11 0l.5.4a12 12 0 0 1-1.9.9l.7 1.1a18.3 18.3 0 0 0 5.4-2.7c.5-4.1-.6-7.6-3.2-10.6ZM9.7 13.8c-.8 0-1.5-.8-1.5-1.7s.6-1.7 1.5-1.7 1.5.8 1.5 1.7-.7 1.7-1.5 1.7Zm4.7 0c-.8 0-1.5-.8-1.5-1.7s.7-1.7 1.5-1.7 1.5.8 1.5 1.7-.6 1.7-1.5 1.7Z"/>',
  site: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5a13 13 0 0 1 0 17M12 3.5a13 13 0 0 0 0 17"/>',
  build: '<path d="M4 7h16M4 12h10M4 17h7"/><circle cx="19" cy="17" r="2"/>',
}

function linkCard(link) {
  const icon = ICONS[link.icon] ?? ICONS.site
  const badge = link.badge ? `<span class="badge">${esc(link.badge)}</span>` : ''
  return `
    <a class="card" href="${esc(link.href)}" target="_blank" rel="noreferrer noopener">
      <span class="card-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></span>
      <span class="card-text">
        <strong>${esc(link.label)}</strong>
        <span>${esc(link.sub)}</span>
      </span>
      ${badge}
      <span class="card-arrow" aria-hidden="true">&#8594;</span>
    </a>`
}

function roleChip(role, index) {
  return `<span class="role-chip" style="--i:${index}">${esc(role)}</span>`
}

function whatCard(item, index) {
  return `
    <article class="what-card" style="--i:${index}">
      <h3>${esc(item.title)}</h3>
      <p>${esc(item.body)}</p>
    </article>`
}

export function renderCarxxPage() {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>.carxxx — Lumen Studios / Axora Studios</title>
<meta name="description" content="Manager at Axora Studios. Owner of Lumen Studios and LumenBuild.">
<meta name="theme-color" content="#0a0a12">
<style>
  :root {
    --bg: #07060d;
    --purple: #8b5cf6;
    --purple-bright: #a78bfa;
    --blue: #38bdf8;
    --text: #ece9f7;
    --muted: #9b94b8;
    --card: rgba(255,255,255,0.04);
    --card-border: rgba(139,92,246,0.25);
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
    overflow-x: hidden;
    position: relative;
  }
  canvas#field {
    position: fixed;
    inset: 0;
    z-index: 0;
    display: block;
  }
  .glow-a, .glow-b {
    position: fixed;
    border-radius: 50%;
    filter: blur(90px);
    opacity: 0.55;
    z-index: 0;
    pointer-events: none;
  }
  .glow-a {
    width: 520px; height: 520px;
    background: radial-gradient(circle, var(--purple) 0%, transparent 70%);
    top: -160px; left: -120px;
    animation: drift-a 16s ease-in-out infinite alternate;
  }
  .glow-b {
    width: 460px; height: 460px;
    background: radial-gradient(circle, var(--blue) 0%, transparent 70%);
    bottom: -160px; right: -100px;
    animation: drift-b 18s ease-in-out infinite alternate;
  }
  @keyframes drift-a { from { transform: translate(0,0) scale(1); } to { transform: translate(60px,40px) scale(1.15); } }
  @keyframes drift-b { from { transform: translate(0,0) scale(1); } to { transform: translate(-50px,-30px) scale(1.1); } }

  .cursor-glow {
    position: fixed;
    width: 320px; height: 320px;
    border-radius: 50%;
    background: radial-gradient(circle, rgba(139,92,246,0.18) 0%, transparent 70%);
    pointer-events: none;
    z-index: 0;
    transform: translate(-50%, -50%);
    transition: opacity 0.3s ease;
  }

  main {
    position: relative;
    z-index: 1;
    max-width: 760px;
    margin: 0 auto;
    padding: 72px 24px 100px;
  }

  .avatar-ring {
    width: 108px;
    height: 108px;
    margin: 0 auto 24px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: linear-gradient(140deg, var(--purple), var(--blue));
    position: relative;
    opacity: 0;
    transform: scale(0.6);
    animation: pop-in 0.7s cubic-bezier(.2,.8,.2,1) 0.1s forwards;
  }
  .avatar-ring::before {
    content: '';
    position: absolute;
    inset: -6px;
    border-radius: 50%;
    border: 1px solid rgba(167,139,250,0.4);
    animation: spin 10s linear infinite;
  }
  .avatar-ring::after {
    content: '';
    position: absolute;
    inset: -14px;
    border-radius: 50%;
    border: 1px dashed rgba(56,189,248,0.25);
    animation: spin 22s linear infinite reverse;
  }
  .avatar-ring span {
    font-size: 2.3rem;
    font-weight: 700;
    color: #0a0a12;
  }
  @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes pop-in { to { opacity: 1; transform: scale(1); } }

  h1.handle {
    text-align: center;
    font-size: clamp(2rem, 6vw, 2.8rem);
    margin: 0 0 6px;
    font-weight: 700;
    letter-spacing: -0.01em;
    background: linear-gradient(120deg, #fff 10%, var(--purple-bright) 50%, var(--blue) 90%);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
    opacity: 0;
    transform: translateY(14px);
    animation: rise 0.7s ease 0.25s forwards;
  }
  .tagline {
    text-align: center;
    color: var(--muted);
    font-size: 1.05rem;
    margin: 0 0 28px;
    min-height: 1.4em;
    opacity: 0;
    animation: rise 0.7s ease 0.4s forwards;
  }
  .tagline .cursor {
    display: inline-block;
    width: 2px;
    background: var(--purple-bright);
    margin-left: 2px;
    animation: blink 0.9s step-end infinite;
  }
  @keyframes blink { 50% { opacity: 0; } }
  @keyframes rise { to { opacity: 1; transform: translateY(0); } }

  .roles {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-bottom: 44px;
  }
  .role-chip {
    border: 1px solid var(--card-border);
    background: var(--card);
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 0.85rem;
    color: var(--text);
    opacity: 0;
    transform: translateY(10px);
    animation: rise 0.5s ease forwards;
    animation-delay: calc(0.55s + var(--i) * 0.08s);
  }

  .links {
    display: grid;
    gap: 14px;
    margin-bottom: 56px;
  }
  .card {
    position: relative;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 16px 18px;
    border-radius: 16px;
    background: var(--card);
    border: 1px solid var(--card-border);
    color: var(--text);
    text-decoration: none;
    overflow: hidden;
    opacity: 0;
    transform: translateY(16px);
    animation: rise 0.6s ease forwards;
    transition: transform 0.25s ease, border-color 0.25s ease, background 0.25s ease;
  }
  .card:nth-child(1) { animation-delay: 0.7s; }
  .card:nth-child(2) { animation-delay: 0.8s; }
  .card:nth-child(3) { animation-delay: 0.9s; }
  .card:nth-child(4) { animation-delay: 1.0s; }
  .card::before {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(120deg, rgba(139,92,246,0.18), rgba(56,189,248,0.1));
    opacity: 0;
    transition: opacity 0.25s ease;
  }
  .card:hover {
    transform: translateY(-3px) scale(1.01);
    border-color: var(--purple-bright);
    background: rgba(139,92,246,0.08);
  }
  .card:hover::before { opacity: 1; }
  .card-icon {
    flex: none;
    width: 42px; height: 42px;
    border-radius: 12px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(255,255,255,0.05);
    color: var(--purple-bright);
    position: relative;
    z-index: 1;
  }
  .card-icon svg { width: 22px; height: 22px; }
  .card-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    position: relative;
    z-index: 1;
    flex: 1;
    min-width: 0;
  }
  .card-text strong { font-size: 1rem; }
  .card-text span { font-size: 0.82rem; color: var(--muted); }
  .badge {
    position: relative;
    z-index: 1;
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--blue);
    border: 1px solid rgba(56,189,248,0.4);
    padding: 3px 8px;
    border-radius: 999px;
    flex: none;
  }
  .card-arrow {
    position: relative;
    z-index: 1;
    color: var(--muted);
    transition: transform 0.25s ease, color 0.25s ease;
    flex: none;
  }
  .card:hover .card-arrow { transform: translateX(4px); color: var(--purple-bright); }

  h2.section-title {
    text-align: center;
    font-size: 0.78rem;
    text-transform: uppercase;
    letter-spacing: 0.14em;
    color: var(--muted);
    margin: 0 0 20px;
  }
  .what {
    display: grid;
    grid-template-columns: repeat(2, minmax(0,1fr));
    gap: 14px;
  }
  .what-card {
    border-radius: 16px;
    border: 1px solid rgba(255,255,255,0.08);
    background: linear-gradient(160deg, rgba(139,92,246,0.07), rgba(255,255,255,0.01));
    padding: 18px;
    opacity: 0;
    transform: translateY(16px);
  }
  .what-card h3 { margin: 0 0 6px; font-size: 0.95rem; color: var(--purple-bright); }
  .what-card p { margin: 0; font-size: 0.85rem; color: var(--muted); line-height: 1.45; }

  footer {
    text-align: center;
    margin-top: 64px;
    color: var(--muted);
    font-size: 0.78rem;
  }
  footer a { color: var(--purple-bright); text-decoration: none; }

  @media (max-width: 560px) {
    .what { grid-template-columns: 1fr; }
  }

  .reveal { animation: rise 0.6s ease forwards; }
</style>
</head>
<body>
  <canvas id="field"></canvas>
  <div class="glow-a"></div>
  <div class="glow-b"></div>
  <div class="cursor-glow" id="cursorGlow"></div>

  <main>
    <div class="avatar-ring"><span>c</span></div>
    <h1 class="handle">.carxxx</h1>
    <p class="tagline" id="tagline"></p>

    <div class="roles">
      ${ROLES.map(roleChip).join('')}
    </div>

    <section class="links">
      ${LINKS.map(linkCard).join('')}
    </section>

    <h2 class="section-title">What I do</h2>
    <section class="what" id="whatGrid">
      ${WHAT_I_DO.map(whatCard).join('')}
    </section>

    <footer>
      Lumen Studios &middot; <a href="https://lumenstudio.fyi">lumenstudio.fyi</a>
    </footer>
  </main>

  <script>
    // Starfield
    (function () {
      var canvas = document.getElementById('field');
      var ctx = canvas.getContext('2d');
      var stars = [];
      var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      function resize() {
        canvas.width = window.innerWidth;
        canvas.height = window.innerHeight;
      }
      function makeStars() {
        var count = Math.min(140, Math.floor((window.innerWidth * window.innerHeight) / 9000));
        stars = [];
        for (var i = 0; i < count; i++) {
          stars.push({
            x: Math.random() * canvas.width,
            y: Math.random() * canvas.height,
            r: Math.random() * 1.4 + 0.3,
            s: Math.random() * 0.25 + 0.05,
            o: Math.random() * 0.6 + 0.2,
            tw: Math.random() * Math.PI * 2,
          });
        }
      }
      window.addEventListener('resize', function () { resize(); makeStars(); });
      resize();
      makeStars();
      function frame() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (var i = 0; i < stars.length; i++) {
          var st = stars[i];
          st.y += st.s;
          st.tw += 0.02;
          if (st.y > canvas.height) { st.y = -4; st.x = Math.random() * canvas.width; }
          var tw = (Math.sin(st.tw) + 1) / 2;
          ctx.beginPath();
          ctx.arc(st.x, st.y, st.r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(200,190,255,' + (st.o * (0.4 + tw * 0.6)).toFixed(3) + ')';
          ctx.fill();
        }
        if (!reduceMotion) requestAnimationFrame(frame);
      }
      frame();
    })();

    // Cursor glow
    (function () {
      var glow = document.getElementById('cursorGlow');
      if (!glow) return;
      var hasPointer = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
      if (!hasPointer) { glow.style.display = 'none'; return; }
      window.addEventListener('pointermove', function (e) {
        glow.style.left = e.clientX + 'px';
        glow.style.top = e.clientY + 'px';
      });
    })();

    // Typewriter tagline
    (function () {
      var el = document.getElementById('tagline');
      if (!el) return;
      var lines = [
        'Manager at Axora Studios.',
        'Owner of Lumen Studios.',
        'Owner of LumenBuild.',
      ];
      var li = 0, ci = 0, deleting = false;
      function tick() {
        var line = lines[li];
        if (!deleting) {
          ci++;
          el.textContent = line.slice(0, ci);
          if (ci === line.length) { deleting = true; setTimeout(tick, 1400); return; }
        } else {
          ci--;
          el.textContent = line.slice(0, ci);
          if (ci === 0) { deleting = false; li = (li + 1) % lines.length; }
        }
        setTimeout(tick, deleting ? 28 : 55);
      }
      tick();
    })();

    // Scroll reveal for the "what I do" cards
    (function () {
      var cards = document.querySelectorAll('#whatGrid .what-card');
      if (!('IntersectionObserver' in window)) {
        cards.forEach(function (c) { c.classList.add('reveal'); });
        return;
      }
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry, idx) {
          if (entry.isIntersecting) {
            entry.target.style.animationDelay = (idx * 0.08) + 's';
            entry.target.classList.add('reveal');
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.2 });
      cards.forEach(function (c) { io.observe(c); });
    })();

    // Subtle tilt on link cards
    (function () {
      var cards = document.querySelectorAll('.card');
      cards.forEach(function (card) {
        card.addEventListener('pointermove', function (e) {
          var rect = card.getBoundingClientRect();
          var x = (e.clientX - rect.left) / rect.width - 0.5;
          var y = (e.clientY - rect.top) / rect.height - 0.5;
          card.style.transform = 'perspective(500px) rotateX(' + (-y * 4) + 'deg) rotateY(' + (x * 6) + 'deg) translateY(-2px)';
        });
        card.addEventListener('pointerleave', function () {
          card.style.transform = '';
        });
      });
    })();
  </script>
</body>
</html>`

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  })
}
