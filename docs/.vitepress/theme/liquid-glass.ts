// Apple-style "liquid glass": a real refraction effect, not just blur.
// For each element we draw a displacement map from a convex glass bezel (Snell's law, n = 1.5),
// plus a specular rim-light map, and wrap both in an SVG filter used as `backdrop-filter: url(#id)`.
// Only Chromium accepts SVG filters in backdrop-filter, so other browsers keep the plain blur look.

export type GlassSpec = { radius: number; bezel: number; strength: number; aberration?: number }

const IOR = 1.5

// Convex squircle surface profile and the refraction it causes, sampled across the bezel.
function refractionTable(samples = 128) {
  const height = (t: number) => Math.pow(1 - Math.pow(1 - t, 4), 0.25)
  const table: number[] = []
  let peak = 0
  for (let i = 0; i < samples; i++) {
    const t = (i + 0.5) / samples
    const step = 1 / samples
    const slope = (height(Math.min(1, t + step)) - height(Math.max(0, t - step))) / (2 * step)
    const incident = Math.atan(slope * 0.55)
    const refracted = Math.asin(Math.sin(incident) / IOR)
    const bend = Math.tan(incident - refracted)
    table.push(bend)
    peak = Math.max(peak, bend)
  }
  return table.map(value => value / (peak || 1))
}
const TABLE = refractionTable()

function roundedRect(px: number, py: number, w: number, h: number, r: number) {
  const hx = w / 2, hy = h / 2
  const dx = px - hx, dy = py - hy
  const qx = Math.abs(dx) - (hx - r), qy = Math.abs(dy) - (hy - r)
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0))
  const sdf = outside + Math.min(Math.max(qx, qy), 0) - r
  let nx: number, ny: number
  if (qx > 0 && qy > 0) { const len = Math.hypot(qx, qy) || 1; nx = (qx / len) * Math.sign(dx); ny = (qy / len) * Math.sign(dy) }
  else if (qx > qy) { nx = Math.sign(dx); ny = 0 }
  else { nx = 0; ny = Math.sign(dy) }
  return { depth: -sdf, nx, ny }
}

function maps(w: number, h: number, spec: GlassSpec) {
  const radius = Math.min(spec.radius, w / 2, h / 2)
  const bezel = Math.min(spec.bezel, Math.min(w, h) / 2)
  const disp = document.createElement('canvas'); disp.width = w; disp.height = h
  const light = document.createElement('canvas'); light.width = w; light.height = h
  const dctx = disp.getContext('2d')!, lctx = light.getContext('2d')!
  const dimg = dctx.createImageData(w, h), limg = lctx.createImageData(w, h)
  const lx = -0.62, ly = -0.78 // light comes from the top left
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const { depth, nx, ny } = roundedRect(x + 0.5, y + 0.5, w, h, radius)
      let rx = 128, ry = 128, alpha = 0
      if (depth >= 0 && depth < bezel) {
        const t = depth / bezel
        const bend = TABLE[Math.min(TABLE.length - 1, Math.floor(t * TABLE.length))]
        rx = 128 - nx * bend * 127 // sample from the inside of the glass
        ry = 128 - ny * bend * 127
        const facing = nx * lx + ny * ly
        const rim = Math.pow(1 - t, 2.4)
        alpha = Math.min(1, (Math.max(0, facing) * 0.95 + Math.max(0, -facing) * 0.4) * rim * 1.15)
      }
      dimg.data[i] = rx; dimg.data[i + 1] = ry; dimg.data[i + 2] = 128; dimg.data[i + 3] = 255
      limg.data[i] = 255; limg.data[i + 1] = 255; limg.data[i + 2] = 255; limg.data[i + 3] = Math.round(alpha * 255)
    }
  }
  dctx.putImageData(dimg, 0, 0); lctx.putImageData(limg, 0, 0)
  return { displacement: disp.toDataURL('image/png'), specular: light.toDataURL('image/png') }
}

export function glassFilter(id: string, w: number, h: number, spec: GlassSpec) {
  const { displacement, specular } = maps(w, h, spec)
  const s = spec.strength * 2 // feDisplacementMap shifts by (value - 0.5) * scale
  const ab = spec.aberration ?? 0.07
  const channel = (name: string, scale: number, matrix: string) =>
    `<feDisplacementMap in="SourceGraphic" in2="map" scale="${scale.toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="d${name}"/>` +
    `<feColorMatrix in="d${name}" type="matrix" values="${matrix}" result="c${name}"/>`
  return `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
    `<feImage href="${displacement}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>` +
    channel('r', s * (1 + ab), '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0') +
    channel('g', s, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0') +
    channel('b', s * (1 - ab), '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0') +
    `<feBlend in="cr" in2="cg" mode="screen" result="rg"/><feBlend in="rg" in2="cb" mode="screen" result="rgb"/>` +
    `<feImage href="${specular}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="spec"/>` +
    `<feComposite in="spec" in2="rgb" operator="over"/>` +
    `</filter>`
}

export function supportsRefraction() {
  if (typeof navigator === 'undefined') return false
  const brands = (navigator as any).userAgentData?.brands as { brand: string }[] | undefined
  if (brands?.some(item => /Chromium/i.test(item.brand))) return true
  return /Chrome\/\d+/.test(navigator.userAgent) && !/Firefox|FxiOS/.test(navigator.userAgent)
}
