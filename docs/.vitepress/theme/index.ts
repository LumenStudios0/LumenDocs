import DefaultTheme from 'vitepress/theme'
import { h, computed, defineComponent, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useData, useRouter } from 'vitepress'
import AccountLicenseIps from './AccountLicenseIps.vue'
import AccountLicenseClaim from './AccountLicenseClaim.vue'
import AccountProductCatalog from './AccountProductCatalog.vue'
import AccountConnectedServers from './AccountConnectedServers.vue'
import AccountDashboard from './AccountDashboard.vue'
import LoyaltyCenter from './LoyaltyCenter.vue'
import LumenPoints from './LumenPoints.vue'
import PointsShop from './PointsShop.vue'
import CouponCenter from './CouponCenter.vue'
import StaffProgression from './StaffProgression.vue'
import MemberProfiles from './MemberProfiles.vue'
import MemberIdentity from './MemberIdentity.vue'
import AccountLicenseOverview from './AccountLicenseOverview.vue'
import AccountSettings from './AccountSettings.vue'
import AdminDashboard from './AdminDashboard.vue'
import PluginDashboard from './PluginDashboard.vue'
import PluginDashboardsHub from './PluginDashboardsHub.vue'
import DocsAssistant from './DocsAssistant.vue'
import LoginPage from './LoginPage.vue'
import HomeExperience from './HomeExperience.vue'
import CommunityWorkspace from './CommunityWorkspace.vue'
import CommunityForum from './CommunityForum.vue'
import TrialRequests from './TrialRequests.vue'
import CompatibilityChecker from './CompatibilityChecker.vue'
import ErrorGuides from './ErrorGuides.vue'
import DocBookmarks from './DocBookmarks.vue'
import SiteDialog from './SiteDialog.vue'
import StaffKnowledge from './StaffKnowledge.vue'
import { createSiteDialog, siteDialogKey } from './site-dialog'
import { createStudioMotion } from './motion'
import { createSiteChrome } from './site-chrome'
import './custom.css'
import './website-tools.css'
import './motion.css'
import './glass.css'

export default {
  ...DefaultTheme,
  enhanceApp({ app }) {
    app.provide(siteDialogKey, createSiteDialog())
    app.component('AccountLicenseIps', AccountLicenseIps)
    app.component('AccountLicenseClaim', AccountLicenseClaim)
    app.component('AccountProductCatalog', AccountProductCatalog)
    app.component('AccountConnectedServers', AccountConnectedServers)
    app.component('AccountDashboard', AccountDashboard)
    app.component('PluginDashboard', PluginDashboard)
    app.component('PluginDashboardsHub', PluginDashboardsHub)
    app.component('LoyaltyCenter', LoyaltyCenter)
    app.component('LumenPoints', LumenPoints)
    app.component('PointsShop', PointsShop)
    app.component('CouponCenter', CouponCenter)
    app.component('StaffProgression', StaffProgression)
    app.component('MemberProfiles', MemberProfiles)
    app.component('MemberIdentity', MemberIdentity)
    app.component('AccountLicenseOverview', AccountLicenseOverview)
    app.component('AccountSettings', AccountSettings)
    app.component('AdminDashboard', AdminDashboard)
    app.component('HomeExperience', HomeExperience)
    app.component('LoginPage', LoginPage)
    app.component('CommunityWorkspace', CommunityWorkspace)
    app.component('CommunityForum', CommunityForum)
    app.component('TrialRequests', TrialRequests)
    app.component('CompatibilityChecker', CompatibilityChecker)
    app.component('ErrorGuides', ErrorGuides)
    app.component('DocBookmarks', DocBookmarks)
    app.component('StaffKnowledge', StaffKnowledge)
  },
  Layout: defineComponent({
    setup() {
      const router = useRouter()
      const { isDark, page } = useData()
      const previousRouteChanged = router.onAfterRouteChange
      const canGoBack = ref(false)
      const canGoForward = ref(false)
      const navMenuOpen = ref(false)
      const currentPath = ref(router.route.path)
      const isStaff = computed(() => /^\/(?:staff|admin)(?:\/|$)/.test(currentPath.value))
      const syncStaffTheme = () => document.documentElement.classList.toggle('lumen-staff-mode', isStaff.value)
      watch(isStaff, syncStaffTheme)
      const workspace = computed(() => {
        if (/^\/staff(?:\/|$)/.test(currentPath.value)) return { name: 'Staff mode', link: '/staff/', label: 'STAFF KNOWLEDGE' }
        if (/^\/admin(?:\/|$)/.test(currentPath.value)) return { name: 'Studio console', link: '/admin/', label: 'ADMINISTRATION' }
        if (/^\/account(?:\/|$)/.test(currentPath.value)) return { name: 'Customer portal', link: '/account/', label: 'YOUR WORKSPACE' }
        return { name: 'Documentation', link: '/docs/', label: 'THE LUMEN GUIDEBOOK' }
      })
      const isDocumentation = computed(() =>
        currentPath.value !== '/' && !/^\/(?:account|admin|staff)(?:\/|$)/.test(currentPath.value),
      )
      const isOperations = computed(() => /^\/(?:account|admin|staff)(?:\/|$)/.test(currentPath.value))
      let traversingHistory = false
      const topNavigationItems = [
        { text: 'Documentation', link: '/docs/', detail: 'Answers, without the digging.', emoji: '📖', group: 'Explore' },
        { text: 'Plugin catalog', link: '/plugins/', detail: 'Find your next server upgrade.', emoji: '🧩', group: 'Explore' },
        { text: 'Getting started', link: '/getting-started/', detail: 'From download to first launch.', emoji: '🚀', group: 'Explore' },
        { text: 'Compatibility checker', link: '/getting-started/compatibility', detail: 'Check declared plugin requirements.', emoji: '✅', group: 'Explore' },
        { text: 'Commissions', link: '/commissions', detail: 'Build and price your own plugin.', emoji: '🛠️', group: 'Build' },
        { text: 'Plugin dashboards', link: '/account/plugin-dashboards/', detail: 'Live tools for the plugins you own.', emoji: '📊', group: 'Build' },
        { text: 'Customer portal', link: '/account/', detail: 'Your products. Your workspace.', emoji: '🗂️', group: 'Account' },
        { text: 'Member profiles', link: '/members/', detail: 'Meet the community. Customize your profile.', emoji: '👤', group: 'Account' },
        { text: 'Product trials', link: '/account/trials', detail: 'Request and track trial access.', emoji: '🧪', group: 'Account' },
        { text: 'Studio updates', link: '/updates', detail: 'The latest product news.', emoji: '📰', group: 'Updates' },
        { text: 'Release notes', link: '/changelogs/', detail: 'See what is new at Lumen.', emoji: '🪵', group: 'Updates' },
        { text: 'Service status', link: '/status', detail: 'Service health and maintenance.', emoji: '🛰️', group: 'Updates' },
        { text: 'Support & requests', link: '/reports/', detail: 'Get a hand. Share an idea.', emoji: '💬', group: 'Support' },
      ]
      const staffNavigationItems = [
        { text: 'Command center', link: '/staff/', detail: 'Playbooks and shift tools.', emoji: '🎮', group: 'Operations' },
        { text: 'Staff Dashboard', link: '/admin/', detail: 'Customer access and operations.', emoji: '🛡️', group: 'Operations' },
        { text: 'Ticket queue', link: '/admin/#tickets', detail: 'Support, trials, updates and status.', emoji: '🎫', group: 'Operations' },
        { text: 'Plugin playbooks', link: '/staff/?category=Plugin%20playbooks', detail: 'Product-specific support references.', emoji: '📘', group: 'Playbooks' },
        { text: 'Developer desk', link: '/staff/?category=Developer%20desk', detail: 'Integration and build guidance.', emoji: '⚙️', group: 'Playbooks' },
        { text: 'Exit staff area', link: '/', detail: 'Return to the public website.', emoji: '🚪', group: 'Playbooks' },
      ]
      let studioMotion: ReturnType<typeof createStudioMotion> | undefined
      let siteChrome: ReturnType<typeof createSiteChrome> | undefined
      let routeAnimation: Animation | undefined
      let routeSweep: Animation | undefined
      let routeGeneration = 0
      let sunClicks = 0
      let moonClicks = 0
      let ambientWeatherTimer: number | undefined
      const ambientWeatherTimers: number[] = []
      let balloonPopTimer: number | undefined
      let sunExplosionAudio: AudioContext | undefined
      let sunExplosionCleanupTimer: number | undefined
      let floodImpactAudio: AudioContext | undefined
      let floodImpactCleanupTimer: number | undefined
      const defaultFavicon = '/assets/lumen-logo.png'
      const bananaFavicon = '/assets/banana-logo.svg'
      const modeToast = ref('')
      let modeToastTimer: number | undefined
      let phraseBuffer = ''
      let bananaModeEnabled = false
      const toggleBananaMode = () => {
        const root = document.documentElement
        const enabled = !root.classList.contains('lumen-banana')
        root.classList.toggle('lumen-banana', enabled)
        bananaModeEnabled = enabled
        updateFavicon(enabled)
        window.dispatchEvent(new CustomEvent('lumen-theme-mode-change'))
        modeToast.value = enabled ? '🍌 Banana mode! 🍌' : 'Banana mode off'
        window.clearTimeout(modeToastTimer)
        modeToastTimer = window.setTimeout(() => { modeToast.value = '' }, 2400)
      }

      const updateFavicon = (banana: boolean) => {
        document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]').forEach(icon => {
          icon.href = banana ? bananaFavicon : defaultFavicon
          icon.type = banana ? 'image/svg+xml' : 'image/png'
        })
      }

      const handleBalloonPop = (event: MouseEvent) => {
        const root = document.documentElement
        root.style.setProperty('--lumen-pop-x', `${event.clientX}px`)
        root.style.setProperty('--lumen-pop-y', `${event.clientY}px`)
        root.classList.remove('lumen-weather-balloon-event')
        root.classList.add('lumen-balloon-popped')
        window.clearTimeout(balloonPopTimer)
        balloonPopTimer = window.setTimeout(() => {
          root.classList.remove('lumen-balloon-popped')
        }, 4200)
      }

      const handlePointerMove = (event: PointerEvent) => {
        if (!bananaModeEnabled) return
        document.documentElement.style.setProperty('--lumen-cursor-x', `${event.clientX}px`)
        document.documentElement.style.setProperty('--lumen-cursor-y', `${event.clientY}px`)
      }

      const handleSecretKeys = (event: KeyboardEvent) => {
        const target = event.target
        if (target instanceof HTMLElement &&
          (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) {
          return
        }

        const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
        if (/^[a-z]$/.test(key)) {
          phraseBuffer = (phraseBuffer + key).slice(-'banana'.length)
          if (phraseBuffer.endsWith('banana')) {
            phraseBuffer = ''
            toggleBananaMode()
          }
        } else {
          phraseBuffer = ''
        }
      }

      const scheduleAmbientWeather = () => {
        ambientWeatherTimer = window.setTimeout(() => {
          const root = document.documentElement
          const isDark = root.classList.contains('dark')

          const startEvent = (eventClass: string, duration: number) => {
            if (root.classList.contains(eventClass)) return
            root.classList.add(eventClass)
            ambientWeatherTimers.push(window.setTimeout(() => {
              root.classList.remove(eventClass)
            }, duration))
          }

          if (isDark) {
            if (Math.random() < 0.22) startEvent('lumen-weather-meteors', 15000)
          } else {
            if (Math.random() < 0.72) startEvent('lumen-weather-rain', 24000)
            if (Math.random() < 0.18) startEvent('lumen-weather-balloon-event', 16000)
          }

          scheduleAmbientWeather()
        }, 25000 + Math.random() * 20000)
      }

      const playSunExplosion = () => {
        if (!window.AudioContext) return

        try {
          sunExplosionAudio = new AudioContext()
          const context = sunExplosionAudio
          const now = context.currentTime
          const master = context.createGain()
          master.gain.setValueAtTime(0.42, now)
          master.connect(context.destination)

          const boom = context.createOscillator()
          const boomVolume = context.createGain()
          boom.type = 'triangle'
          boom.frequency.setValueAtTime(78, now)
          boom.frequency.exponentialRampToValueAtTime(24, now + 1.8)
          boomVolume.gain.setValueAtTime(0.0001, now)
          boomVolume.gain.exponentialRampToValueAtTime(0.8, now + 0.035)
          boomVolume.gain.exponentialRampToValueAtTime(0.0001, now + 2.6)
          boom.connect(boomVolume)
          boomVolume.connect(master)
          boom.start(now)
          boom.stop(now + 2.65)

          const noiseBuffer = context.createBuffer(1, context.sampleRate * 2.5, context.sampleRate)
          const samples = noiseBuffer.getChannelData(0)
          for (let index = 0; index < samples.length; index += 1) {
            samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length)
          }

          const blast = context.createBufferSource()
          const blastFilter = context.createBiquadFilter()
          const blastVolume = context.createGain()
          blast.buffer = noiseBuffer
          blastFilter.type = 'lowpass'
          blastFilter.frequency.setValueAtTime(1800, now)
          blastFilter.frequency.exponentialRampToValueAtTime(110, now + 2.3)
          blastVolume.gain.setValueAtTime(0.0001, now)
          blastVolume.gain.exponentialRampToValueAtTime(0.48, now + 0.025)
          blastVolume.gain.exponentialRampToValueAtTime(0.0001, now + 2.35)
          blast.connect(blastFilter)
          blastFilter.connect(blastVolume)
          blastVolume.connect(master)
          blast.start(now)
          blast.stop(now + 2.4)

          sunExplosionCleanupTimer = window.setTimeout(() => {
            void context.close().catch(error => {
              console.error('Unable to close sun explosion audio:', error)
            })
            sunExplosionAudio = undefined
          }, 3000)
        } catch (error) {
          console.error('Unable to play sun explosion sound:', error)
        }
      }

      const playFloodImpact = () => {
        if (!window.AudioContext) return

        try {
          floodImpactAudio = new AudioContext()
          const context = floodImpactAudio
          const now = context.currentTime
          const master = context.createGain()
          master.gain.setValueAtTime(0.55, now)
          master.connect(context.destination)

          const impact = context.createOscillator()
          const impactVolume = context.createGain()
          impact.type = 'sine'
          impact.frequency.setValueAtTime(68, now)
          impact.frequency.exponentialRampToValueAtTime(28, now + 1.6)
          impactVolume.gain.setValueAtTime(0.0001, now)
          impactVolume.gain.exponentialRampToValueAtTime(0.75, now + 0.06)
          impactVolume.gain.exponentialRampToValueAtTime(0.0001, now + 1.75)
          impact.connect(impactVolume)
          impactVolume.connect(master)
          impact.start(now)
          impact.stop(now + 1.8)

          const noiseBuffer = context.createBuffer(1, context.sampleRate * 1.7, context.sampleRate)
          const samples = noiseBuffer.getChannelData(0)
          for (let index = 0; index < samples.length; index += 1) {
            samples[index] = (Math.random() * 2 - 1) * (1 - index / samples.length)
          }

          const surf = context.createBufferSource()
          const surfFilter = context.createBiquadFilter()
          const surfVolume = context.createGain()
          surf.buffer = noiseBuffer
          surfFilter.type = 'lowpass'
          surfFilter.frequency.setValueAtTime(1300, now)
          surfFilter.frequency.exponentialRampToValueAtTime(130, now + 1.55)
          surfVolume.gain.setValueAtTime(0.0001, now)
          surfVolume.gain.exponentialRampToValueAtTime(0.48, now + 0.08)
          surfVolume.gain.exponentialRampToValueAtTime(0.0001, now + 1.65)
          surf.connect(surfFilter)
          surfFilter.connect(surfVolume)
          surfVolume.connect(master)
          surf.start(now)

          floodImpactCleanupTimer = window.setTimeout(() => {
            void context.close().catch(error => {
              console.error('Unable to close flood impact audio:', error)
            })
            floodImpactAudio = undefined
          }, 2100)
        } catch (error) {
          console.error('Unable to play flood impact sound:', error)
        }
      }

      const handleSkyClick = () => {
        const root = document.documentElement
        if (root.classList.contains('lumen-sun-exploded') || root.classList.contains('lumen-moon-flooded')) return

        if (root.classList.contains('dark')) {
          moonClicks += 1
          if (moonClicks === 10) {
            root.classList.add('lumen-moon-flooded')
            playFloodImpact()
          }
        } else {
          sunClicks += 1
          if (sunClicks === 10) {
            root.classList.add('lumen-sun-exploded')
            playSunExplosion()
          }
        }
      }

      const handlePopState = () => {
        traversingHistory = true
        canGoForward.value = true
        canGoBack.value = window.history.length > 1
      }

      const handleNavMenuKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && navMenuOpen.value) {
          navMenuOpen.value = false
          document.querySelector<HTMLButtonElement>('.lumen-nav-menu-button')?.focus()
        }
      }

      const handleNavMenuPointerDown = (event: PointerEvent) => {
        const target = event.target
        if (target instanceof Element && !target.closest('.lumen-nav-menu')) {
          navMenuOpen.value = false
        }
      }

      const addInlineCopyButtons = () => {
        document.querySelectorAll<HTMLElement>('.VPDoc .vp-doc code:not(pre code)').forEach(code => {
          if (code.dataset.copyButton === 'true' || code.closest('a')) return
          code.dataset.copyButton = 'true'

          const button = document.createElement('button')
          button.className = 'lumen-inline-copy'
          button.type = 'button'
          button.textContent = 'Copy'
          button.setAttribute('aria-label', `Copy ${code.textContent ?? 'code'}`)
          button.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(code.textContent ?? '')
              button.textContent = 'Copied'
              window.setTimeout(() => { button.textContent = 'Copy' }, 1200)
            } catch (error) {
              console.error('Could not copy documentation text:', error)
              button.textContent = 'Failed'
              window.setTimeout(() => { button.textContent = 'Copy' }, 1600)
            }
          })
          code.after(button)
        })
      }

      const animatePage = async (nextPath: string) => {
        const navigation = ++routeGeneration
        navMenuOpen.value = false
        await previousRouteChanged?.(nextPath)
        await nextTick()
        if (navigation !== routeGeneration) return
        const previousPath = currentPath.value
        currentPath.value = nextPath
        window.dispatchEvent(new Event('lumen-staff-route'))
        addInlineCopyButtons()
        studioMotion?.refresh()
        if (traversingHistory) {
          traversingHistory = false
        } else {
          canGoForward.value = false
        }
        canGoBack.value = window.history.length > 1
        if (nextPath === previousPath) return

        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

        routeAnimation?.cancel()
        routeSweep?.cancel()
        routeSweep = document.querySelector('.lumen-route-sweep')?.animate(
          [{ transform: 'translateX(-160%) skewX(-16deg)', opacity: 0 },
            { opacity: .6, offset: .35 },
            { transform: 'translateX(180%) skewX(-16deg)', opacity: 0 }],
          { duration: 850, easing: 'cubic-bezier(.65,0,.35,1)' },
        )
        routeAnimation = document.querySelector('.VPContent')?.animate(
          [
            { opacity: 0, translate: '0 24px', filter: 'blur(5px)', scale: '.985' },
            { opacity: 1, translate: '0 0', filter: 'blur(0)', scale: '1' },
          ],
          { duration: 650, easing: 'cubic-bezier(.16,1,.3,1)' },
        )
        if (routeAnimation) studioMotion?.track(routeAnimation)
        if (routeSweep) studioMotion?.track(routeSweep)
      }

      router.onAfterRouteChange = animatePage
      onMounted(() => {
        syncStaffTheme()
        studioMotion = createStudioMotion()
        siteChrome = createSiteChrome()
        canGoBack.value = window.history.length > 1
        window.addEventListener('popstate', handlePopState)
        document.addEventListener('pointerdown', handleNavMenuPointerDown)
        window.addEventListener('keydown', handleNavMenuKeydown)
        window.addEventListener('keydown', handleSecretKeys)
        window.addEventListener('pointermove', handlePointerMove)
        addInlineCopyButtons()
        scheduleAmbientWeather()
      })
      onUnmounted(() => {
        router.onAfterRouteChange = previousRouteChanged
        routeGeneration++
        routeAnimation?.cancel()
        routeSweep?.cancel()
        studioMotion?.dispose()
        siteChrome?.dispose()
        window.removeEventListener('popstate', handlePopState)
        document.removeEventListener('pointerdown', handleNavMenuPointerDown)
        window.removeEventListener('keydown', handleNavMenuKeydown)
        window.removeEventListener('keydown', handleSecretKeys)
        window.removeEventListener('pointermove', handlePointerMove)
        window.clearTimeout(ambientWeatherTimer)
        window.clearTimeout(modeToastTimer)
        window.clearTimeout(balloonPopTimer)
        window.clearTimeout(sunExplosionCleanupTimer)
        window.clearTimeout(floodImpactCleanupTimer)
        void sunExplosionAudio?.close()
        void floodImpactAudio?.close()
        ambientWeatherTimers.forEach(timer => window.clearTimeout(timer))
        document.documentElement.classList.remove(
          'lumen-staff-mode',
          'lumen-banana',
          'lumen-weather-meteors',
          'lumen-weather-rain',
          'lumen-weather-balloon-event',
          'lumen-balloon-popped',
        )
        updateFavicon(false)
      })

      return () => h(DefaultTheme.Layout, {
        class: ['studio-shell', isDocumentation.value && 'studio-docs-shell', isOperations.value && 'studio-operations-shell'],
      }, {
        'sidebar-nav-before': () => [
          h('button', {
            class: 'studio-sidebar-close',
            type: 'button',
            'aria-label': 'Close sidebar',
            // Use VitePress's close handler so scroll lock and focus are restored.
            onClick: () => window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape' })),
          }, '×'),
          !isStaff.value && h('a', { class: 'studio-workspace', href: workspace.value.link }, [
            h('span', { class: 'studio-workspace-logo', 'aria-hidden': 'true' }, 'L'),
            h('span', [
              h('small', workspace.value.label),
              h('strong', workspace.value.name),
            ]),
            h('span', { class: 'studio-workspace-chevron', 'aria-hidden': 'true' }, '↗'),
          ]),
          !isStaff.value && h('button', {
            class: 'studio-sidebar-search',
            type: 'button',
            onClick: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true })),
          }, [
            h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
              h('circle', { cx: 10, cy: 10, r: 6 }),
              h('path', { d: 'm15 15 5 5' }),
            ]),
            h('span', 'Find an answer'),
            h('kbd', '/'),
          ]),
          isStaff.value
            ? h('div', { class: 'staff-sidebar-heading' }, [h('small', 'LUMEN / INTERNAL'), h('strong', 'Staff center'), h('span', 'Operations. Knowledge. Teamwork.')])
            : h('div', { class: 'studio-sidebar-label' }, 'WORKSPACE'),
        ],
        'sidebar-nav-after': () => isStaff.value ? h('a', { class: 'studio-sidebar-help', href: '/' }, [
          h('strong', 'Leave the staff area'),
          h('span', 'Return to the customer website.'),
          h('small', 'Exit staff mode →'),
        ]) : h('a', { class: 'studio-sidebar-help', href: '/reports/' }, [
          h('span', { class: 'studio-sidebar-help-icon', 'aria-hidden': 'true' }, '?'),
          h('strong', 'A little help goes a long way.'),
          h('span', 'Questions, bugs, or a new idea?'),
          h('small', 'Talk to the studio →'),
        ]),
        'doc-before': () => isDocumentation.value && [
          h('nav', { class: 'studio-breadcrumbs', 'aria-label': 'Breadcrumb' }, [
          h('a', { href: '/' }, 'Lumen'),
          h('span', { 'aria-hidden': 'true' }, '/'),
          h('a', { href: '/docs/' }, 'Docs'),
          h('span', { 'aria-hidden': 'true' }, '/'),
          h('span', { 'aria-current': 'page' }, page.value.title),
          ]),
          currentPath.value !== '/bookmarks' && h(DocBookmarks),
        ],
        'layout-top': () => [
          // Real liquid-glass refraction: feTurbulence warps a fractal noise field, feDisplacementMap
          // uses that field to bend the backdrop under glass surfaces (nav pill, menu panels, cards)
          // the way a curved piece of glass lenses what's behind it — not a flat CSS blur.
          h('svg', { class: 'lumen-liquid-glass-defs', 'aria-hidden': 'true', focusable: 'false' }, [
            h('defs', [
              h('filter', { id: 'lumen-liquid-glass', x: '-20%', y: '-20%', width: '140%', height: '140%', colorInterpolationFilters: 'sRGB' }, [
                h('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.008 0.012', numOctaves: 2, seed: 7, result: 'noise' }),
                h('feGaussianBlur', { in: 'noise', stdDeviation: 2, result: 'softNoise' }),
                h('feDisplacementMap', { in: 'SourceGraphic', in2: 'softNoise', scale: 18, xChannelSelector: 'R', yChannelSelector: 'G' }),
              ]),
              h('filter', { id: 'lumen-liquid-glass-strong', x: '-20%', y: '-20%', width: '140%', height: '140%', colorInterpolationFilters: 'sRGB' }, [
                h('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.01 0.018', numOctaves: 2, seed: 11, result: 'noise2' }),
                h('feGaussianBlur', { in: 'noise2', stdDeviation: 2.4, result: 'softNoise2' }),
                h('feDisplacementMap', { in: 'SourceGraphic', in2: 'softNoise2', scale: 30, xChannelSelector: 'R', yChannelSelector: 'G' }),
              ]),
            ]),
          ]),
          h('div', { class: 'lumen-route-sweep', 'aria-hidden': 'true' }),
          h('div', { class: 'lumen-day-night-fade', 'aria-hidden': 'true' }),
          h('div', { class: 'lumen-motion-backdrop', 'aria-hidden': 'true' }, [
            h('div', { class: 'lumen-motion-grid' }),
            h('div', { class: 'lumen-motion-light lumen-motion-light-one' }),
            h('div', { class: 'lumen-motion-light lumen-motion-light-two' }),
            h('svg', { class: 'lumen-motion-circuits', viewBox: '0 0 1440 900', preserveAspectRatio: 'xMidYMid slice' }, [
              ...['M-80 160H340L480 300H850L1030 120H1520', 'M-80 680H220L460 440H1030L1200 610H1520', 'M160 -80V150L340 330V650L500 810V980'].map((d, index) =>
                h('g', { style: { '--circuit': index } }, [
                  h('path', { d }),
                  h('path', { d, class: 'lumen-circuit-packet', pathLength: 1 }),
                ]),
              ),
            ]),
          ]),
          h('div', { class: 'lumen-weather-sky' }, [
            ...Array.from({ length: 12 }, (_, index) =>
              h('span', { class: `lumen-event-meteor lumen-event-meteor-${index + 1}` }),
            ),
            ...Array.from({ length: 3 }, (_, index) =>
              h('span', { class: `lumen-weather-cloud lumen-weather-cloud-${index + 1}` }),
            ),
            ...Array.from({ length: 32 }, (_, index) =>
              h('span', { class: `lumen-rain-drop lumen-rain-drop-${index + 1}` }),
            ),
            h('button', {
              class: 'lumen-weather-balloon',
              type: 'button',
              'aria-label': 'Pop the balloon and release confetti',
              title: 'Pop the balloon!',
              onClick: handleBalloonPop,
            }, [
              h('span', { class: 'lumen-balloon-string' }),
            ]),
            h('div', { class: 'lumen-track-visuals', 'aria-hidden': 'true' }, [
              h('div', { class: 'lumen-track-horizon' }, [
                ...Array.from({ length: 6 }, (_, index) =>
                  h('svg', { class: `lumen-track-lantern lumen-track-lantern-${index + 1}`, viewBox: '0 0 96 128', focusable: 'false' }, [
                    h('use', { href: '/assets/soundtrack-sprites.svg#lantern' }),
                  ]),
                ),
              ]),
              ...Array.from({ length: 3 }, (_, index) =>
                h('span', { class: `lumen-track-aurora lumen-track-aurora-${index + 1}` }),
              ),
              ...Array.from({ length: 14 }, (_, index) =>
                h('span', { class: `lumen-track-particle lumen-track-particle-${index + 1}` }),
              ),
            ]),
          ]),
          h('div', { class: 'lumen-banana-sky', 'aria-hidden': 'true' },
            [
              ...Array.from({ length: 24 }, (_, index) =>
                h('span', { class: `lumen-falling-banana lumen-falling-banana-${index + 1}` }, '🍌'),
              ),
              ...Array.from({ length: 18 }, (_, index) =>
                h('span', { class: `lumen-falling-monkey lumen-falling-monkey-${index + 1}` }, [
                  h('span', { class: 'lumen-monkey-eyes' }),
                ]),
              ),
            ],
          ),
          h('span', { class: 'lumen-banana-cursor', 'aria-hidden': 'true' }, '🍌'),
          h('div', { class: 'lumen-balloon-confetti', 'aria-hidden': 'true' },
            Array.from({ length: 48 }, (_, index) =>
              h('span', { class: `lumen-confetti-piece lumen-confetti-piece-${index + 1}` }),
            ),
          ),
          h('div', { class: 'lumen-disaster-overlay', 'aria-hidden': 'true' }, [
            h('span', { class: 'lumen-disaster-flash' }),
            h('span', { class: 'lumen-disaster-ring' }),
            ...Array.from({ length: 12 }, (_, index) =>
              h('span', { class: `lumen-disaster-debris lumen-disaster-debris-${index + 1}` }),
            ),
            ...Array.from({ length: 3 }, (_, index) =>
              h('span', { class: `lumen-flood-wave lumen-flood-wave-${index + 1}` }),
            ),
            ...Array.from({ length: 7 }, (_, index) =>
              h('span', { class: `lumen-flood-fish lumen-flood-fish-${index + 1}` }, '🐟'),
            ),
            ...Array.from({ length: 3 }, (_, index) =>
              h('span', { class: `lumen-flood-shark lumen-flood-shark-${index + 1}` }, '🦈'),
            ),
          ]),
          h('div', { class: 'lumen-mode-toast', role: 'status', 'aria-live': 'polite' }, modeToast.value),
          h('button', {
            class: 'lumen-pixel-moon',
            type: 'button',
            'aria-label': bananaModeEnabled
              ? 'Banana: click 10 times for a surprise'
              : 'Sun or moon: click 10 times for a surprise',
            title: bananaModeEnabled
              ? 'Click the banana 10 times for a surprise'
              : 'Click 10 times for a surprise',
            onClick: handleSkyClick,
          }),
        ],
        'nav-bar-content-after': () => h('div', { class: 'lumen-nav-actions' }, [
          h('div', { class: 'lumen-nav-menu' }, [
            h('button', {
              class: ['lumen-nav-menu-button', navMenuOpen.value && 'is-open'],
              type: 'button',
              'aria-label': navMenuOpen.value ? 'Close site navigation' : 'Open site navigation',
              'aria-expanded': String(navMenuOpen.value),
              'aria-controls': 'lumen-nav-menu-panel',
              onClick: () => { navMenuOpen.value = !navMenuOpen.value },
              onKeydown: async (event: KeyboardEvent) => {
                if (event.key !== 'ArrowDown') return
                event.preventDefault()
                navMenuOpen.value = true
                await nextTick()
                document.querySelector<HTMLAnchorElement>('#lumen-nav-menu-panel a')?.focus()
              },
            }, [
              h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [
                h('rect', { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }),
                h('rect', { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }),
                h('rect', { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }),
                h('rect', { x: 14, y: 14, width: 7, height: 7, rx: 1.5 }),
              ]),
              h('span', { class: 'lumen-nav-menu-label' }, isStaff.value ? 'Staff tools' : 'Explore'),
              h('svg', { class: 'lumen-nav-menu-chevron', viewBox: '0 0 12 12', 'aria-hidden': 'true' }, [
                h('path', { d: 'm3 4.5 3 3 3-3' }),
              ]),
            ]),
            navMenuOpen.value && h('nav', {
              id: 'lumen-nav-menu-panel',
              class: 'lumen-nav-menu-panel',
              'aria-label': 'Main navigation',
            }, [
              h('div', { class: 'studio-menu-heading' }, [
                h('small', isStaff.value ? 'LUMEN STAFF CENTER' : 'THE LUMEN WORKSPACE'),
                h('strong', isStaff.value ? 'Your next operation.' : 'Where would you like to go?'),
              ]),
              h('div', { class: 'lumen-nav-dropdown-groups' },
                Array.from(
                  (isStaff.value ? staffNavigationItems : topNavigationItems).reduce((groups, item) => {
                    if (!groups.has(item.group)) groups.set(item.group, [] as typeof topNavigationItems)
                    groups.get(item.group)!.push(item)
                    return groups
                  }, new Map<string, typeof topNavigationItems>()),
                ).map(([groupName, items], groupIndex) =>
                  h('div', { class: 'lumen-nav-dropdown-group', style: { '--group-index': groupIndex } }, [
                    h('p', { class: 'lumen-nav-dropdown-group-label' }, groupName),
                    ...items.map((item, index) =>
                      h('a', {
                        class: 'lumen-nav-menu-link',
                        href: item.link,
                        'aria-current': currentPath.value.startsWith(item.link) ? 'page' : undefined,
                        style: { '--menu-index': index },
                        onClick: () => { navMenuOpen.value = false },
                      }, [
                        h('span', { class: 'studio-menu-icon studio-menu-emoji', 'aria-hidden': 'true' }, item.emoji),
                        h('span', { class: 'studio-menu-copy' }, [
                          h('strong', item.text),
                          h('small', item.detail),
                        ]),
                        h('span', { class: 'studio-menu-arrow', 'aria-hidden': 'true' }, '↗'),
                      ]),
                    ),
                  ]),
                ),
              ),
              !isStaff.value && h('div', { class: 'studio-menu-footer' }, [
                h('a', {
                  class: 'studio-menu-discord',
                  href: 'https://discord.gg/lumenstudios',
                  target: '_blank',
                  rel: 'noreferrer',
                  onClick: () => { navMenuOpen.value = false },
                }, 'Join the community ↗'),
                h('button', {
                  class: 'lumen-nav-menu-theme',
                  type: 'button',
                  'aria-label': isDark.value ? 'Switch to day mode' : 'Switch to night mode',
                  onClick: () => { isDark.value = !isDark.value },
                }, isDark.value ? '☀ Light mode' : '☾ Dark mode'),
              ]),
            ]),
          ]),
          h('div', { class: 'lumen-nav-report-group' }, [
            h('a', {
              class: 'lumen-report-button',
              href: isStaff.value ? '/staff/' : '/reports/',
              'aria-label': isStaff.value ? 'Open staff command center' : 'Open the support center to submit a request',
            }, [
              h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, [
                h('path', { d: 'M12 8v9M8.5 10 5 7.5M15.5 10 19 7.5M8 13H4.5M16 13h3.5M9 5.5 7.5 3M15 5.5 16.5 3M8 17l-2 2M16 17l2 2' }),
                h('path', { d: 'M8 11a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0zM10 6h4' }),
              ]),
              h('span', isStaff.value ? 'Staff center' : 'Support center'),
            ]),
            h('div', { id: 'lumen-nav-auth' }),
          ]),
          h('div', { class: 'lumen-history-controls' }, [
            h('button', {
              type: 'button',
              disabled: !canGoBack.value,
              'aria-label': 'Go back',
              title: 'Go back',
              onClick: () => window.history.back(),
            }, '<-'),
            h('button', {
              type: 'button',
              disabled: !canGoForward.value,
              'aria-label': 'Go forward',
              title: 'Go forward',
              onClick: () => window.history.forward(),
            }, '->'),
          ]),
        ]),
        'layout-bottom': () => [h(DocsAssistant), h(SiteDialog)],
      })
    },
  }),
}
