// Small behaviours for the glass redesign: shrinking nav pill on scroll and magnetic buttons.
const magnetic = 'a.home-button, .VPButton, .lumen-auth-button, .lumen-nav-menu-button, .home-entry-card, .studio-sidebar-search'

export function createSiteChrome() {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const root = document.documentElement
  let scrollFrame = 0
  let pointerFrame = 0
  let current: HTMLElement | null = null

  const onScroll = () => {
    cancelAnimationFrame(scrollFrame)
    scrollFrame = requestAnimationFrame(() => root.classList.toggle('lumen-scrolled', window.scrollY > 24))
  }
  const release = () => {
    if (!current) return
    current.style.removeProperty('--mag-x')
    current.style.removeProperty('--mag-y')
    current.classList.remove('lumen-magnetic')
    current = null
  }
  const move = (event: PointerEvent) => {
    if (reduce.matches || event.pointerType === 'touch') return
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>(magnetic) : null
    if (target !== current) release()
    if (!target) return
    current = target
    target.classList.add('lumen-magnetic')
    cancelAnimationFrame(pointerFrame)
    pointerFrame = requestAnimationFrame(() => {
      const box = target.getBoundingClientRect()
      const x = ((event.clientX - box.left) / box.width - 0.5) * 2
      const y = ((event.clientY - box.top) / box.height - 0.5) * 2
      const pull = target.matches('.home-entry-card') ? 4 : 7
      target.style.setProperty('--mag-x', `${(x * pull).toFixed(1)}px`)
      target.style.setProperty('--mag-y', `${(y * pull * 0.7).toFixed(1)}px`)
    })
  }

  window.addEventListener('scroll', onScroll, { passive: true })
  document.addEventListener('pointermove', move, { passive: true })
  document.addEventListener('pointerleave', release)
  onScroll()
  return {
    dispose() {
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('pointermove', move)
      document.removeEventListener('pointerleave', release)
      cancelAnimationFrame(scrollFrame)
      cancelAnimationFrame(pointerFrame)
      release()
      root.classList.remove('lumen-scrolled')
    },
  }
}
