// Per-plugin branding for the shared plugin dashboard (Gladiator and Centurion use the same screens).
import { inject, provide, type InjectionKey } from 'vue'

export type DashboardBrand = {
  id: 'gladiator' | 'centurion'
  name: string
  linkCommand: string
  reloadCommand: string
  linkPermission: string
  configFile: string
  tokenFile: string
  minVersion: string
  banner: string
  background: string
  themeClass: string
  page: string
  guide: string
}

export const BRANDS: Record<DashboardBrand['id'], DashboardBrand> = {
  gladiator: {
    id: 'gladiator', name: 'Gladiator', linkCommand: '/gladiator link dashboard', reloadCommand: '/gladiator reload',
    linkPermission: 'gladiator.dashboard.link', configFile: "Gladiator's config.yml", tokenFile: 'plugins/Gladiator/dashboard-link.token',
    minVersion: 'Gladiator 1.4.1', banner: '/assets/gladiator/logo-banner.jpg', background: '/assets/gladiator/lightning-bg.jpg',
    themeClass: 'pd-gladiator', page: '/account/plugin-dashboards/gladiator', guide: '/products/gladiator#link-a-server',
  },
  centurion: {
    id: 'centurion', name: 'Centurion', linkCommand: '/ct link', reloadCommand: '/cg reload',
    linkPermission: 'centurion.admin', configFile: "CenturionGuard's config.yml", tokenFile: 'plugins/CenturionGuard/dashboard-link.token',
    minVersion: 'Centurion 1.3.0', banner: '/assets/centurion/logo-banner.jpg', background: '/assets/centurion/bg.svg',
    themeClass: 'pd-centurion', page: '/account/plugin-dashboards/centurion', guide: '/products/centurion#web-dashboard',
  },
}

const KEY: InjectionKey<DashboardBrand> = Symbol('pd-brand')
export const provideBrand = (brand: DashboardBrand) => provide(KEY, brand)
export const useBrand = () => inject(KEY, BRANDS.gladiator)
export const brandFor = (id: unknown) => (id === 'centurion' ? BRANDS.centurion : BRANDS.gladiator)
