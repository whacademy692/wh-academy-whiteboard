import type { BgLine, BgShape, BgText } from './bgshape'
import type { Background, PlaneOpts } from './types'

/** A plane's settings with every default filled in. */
export interface ResolvedPlane {
  kind: 'plane2d' | 'argand' | 'plane3d'
  xName: string
  yName: string
  zName: string
  grid: boolean
  numbers: boolean
  ppu: number
  ox: number
  oy: number
}

export const PPU_MIN = 2
export const PPU_MAX = 8000
export const PPU_DEFAULT = 80

export function planeKind(bg: Background): ResolvedPlane['kind'] {
  return bg === 'argand' ? 'argand' : bg === 'plane3d' ? 'plane3d' : 'plane2d'
}

export function defaultNames(bg: Background): { x: string; y: string; z: string } {
  if (bg === 'argand') return { x: 'Re', y: 'Im', z: 'z' }
  return { x: 'x', y: 'y', z: 'z' }
}

export function resolvePlane(bg: Background, o: PlaneOpts = {}): ResolvedPlane {
  const kind = planeKind(bg)
  const names = defaultNames(bg)
  const three = kind === 'plane3d'
  return {
    kind,
    xName: o.xName ?? names.x,
    yName: o.yName ?? names.y,
    zName: o.zName ?? names.z,
    grid: o.grid ?? true,
    numbers: o.numbers ?? true,
    ppu: clamp(o.ppu ?? PPU_DEFAULT, PPU_MIN, PPU_MAX),
    ox: clamp(o.ox ?? (three ? 0.42 : 0.5), -400, 400),
    oy: clamp(o.oy ?? (three ? 0.6 : 0.5), -400, 400),
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/** Smallest "nice" step (1, 2 or 5 times a power of ten) that is at least `min`. */
export function niceStep(min: number): number {
  if (!(min > 0)) return 1
  const exp = Math.floor(Math.log10(min))
  const base = 10 ** exp
  for (const m of [1, 2, 5, 10]) {
    if (m * base >= min * 0.9999) return m * base
  }
  return 10 * base
}

/** Number text for an axis label: no rounding noise, plain minus sign. */
export function fmtNum(v: number, step: number): string {
  if (Math.abs(v) < step * 1e-6) return '0'
  const dec = Math.min(6, Math.max(0, -Math.floor(Math.log10(step) + 1e-9)))
  const t = v.toFixed(dec)
  return dec > 0 ? t.replace(/\.?0+$/, '') : t
}

const GRID = '#d3dcec'
const GRID_MAJOR = '#aebbd3'
const AXIS = '#1f2937'
const LABEL = '#334155'
const NAME = '#3730a3'

function arrow(lines: BgLine[], x: number, y: number, ang: number, len = 20, half = 8): void {
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  // base of the head is `len` behind the tip along the axis
  const bx = x - c * len
  const by = y - s * len
  lines.push({ x0: bx - s * half, y0: by + c * half, x1: x, y1: y, color: AXIS, width: 2.6 })
  lines.push({ x0: bx + s * half, y0: by - c * half, x1: x, y1: y, color: AXIS, width: 2.6 })
}

function planeFlat(w: number, h: number, o: ResolvedPlane): BgShape {
  const lines: BgLine[] = []
  const texts: BgText[] = []
  const cx = o.ox * w
  const cy = o.oy * h
  const ppu = o.ppu
  const u = niceStep(72 / ppu)
  const mant = Math.round(u / 10 ** Math.floor(Math.log10(u)))
  const sub = mant === 2 ? 4 : 5
  const minor = u / sub
  const argand = o.kind === 'argand'

  if (o.grid) {
    const showMinor = minor * ppu >= 9
    const step = showMinor ? minor : u
    const per = showMinor ? sub : 1
    const k0 = Math.ceil((0 - cx) / (step * ppu))
    const k1 = Math.floor((w - cx) / (step * ppu))
    for (let k = k0; k <= k1; k++) {
      const x = cx + k * step * ppu
      const major = k % per === 0
      lines.push({ x0: x, y0: 0, x1: x, y1: h, color: major ? GRID_MAJOR : GRID, width: major ? 1.6 : 1 })
    }
    const j0 = Math.ceil((cy - h) / (step * ppu))
    const j1 = Math.floor(cy / (step * ppu))
    for (let j = j0; j <= j1; j++) {
      const y = cy - j * step * ppu
      const major = j % per === 0
      lines.push({ x0: 0, y0: y, x1: w, y1: y, color: major ? GRID_MAJOR : GRID, width: major ? 1.6 : 1 })
    }
  }

  // axes with arrows at both ends
  lines.push({ x0: 6, y0: cy, x1: w - 6, y1: cy, color: AXIS, width: 2.6 })
  lines.push({ x0: cx, y0: 6, x1: cx, y1: h - 6, color: AXIS, width: 2.6 })
  arrow(lines, w - 4, cy, 0)
  arrow(lines, 4, cy, Math.PI)
  arrow(lines, cx, 4, -Math.PI / 2)
  arrow(lines, cx, h - 4, Math.PI / 2)

  // When an axis has been panned off the page its numbers stay on the nearest edge,
  // like in GeoGebra, so there is always something to read.
  const ay = clamp(cy, 44, h - 44)
  const ax = clamp(cx, 44, w - 44)
  const labelBelow = ay < h - 70
  const labelRight = ax < 80
  const fs = 24
  for (let k = Math.ceil((40 - cx) / (u * ppu)); k <= Math.floor((w - 40 - cx) / (u * ppu)); k++) {
    if (k === 0) continue
    const x = cx + k * u * ppu
    lines.push({ x0: x, y0: cy - 7, x1: x, y1: cy + 7, color: AXIS, width: 2 })
    if (o.numbers) {
      texts.push({ x, y: labelBelow ? ay + 12 : ay - 12, text: fmtNum(k * u, u), size: fs, color: LABEL, align: 'center', base: labelBelow ? 'top' : 'bottom' })
    }
  }
  for (let j = Math.ceil((cy - (h - 40)) / (u * ppu)); j <= Math.floor((cy - 40) / (u * ppu)); j++) {
    if (j === 0) continue
    const y = cy - j * u * ppu
    lines.push({ x0: cx - 7, y0: y, x1: cx + 7, y1: y, color: AXIS, width: 2 })
    if (o.numbers) {
      let t = fmtNum(j * u, u)
      if (argand) t = t === '1' ? 'i' : t === '-1' ? '-i' : t + 'i'
      texts.push({ x: labelRight ? ax + 12 : ax - 12, y, text: t, size: fs, color: LABEL, align: labelRight ? 'left' : 'right', base: 'middle' })
    }
  }
  if (o.numbers && cx > 0 && cx < w && cy > 0 && cy < h) {
    texts.push({ x: labelRight ? cx + 12 : cx - 12, y: labelBelow ? cy + 12 : cy - 12, text: 'O', size: fs, color: LABEL, align: labelRight ? 'left' : 'right', base: labelBelow ? 'top' : 'bottom' })
  }
  // axis names at the arrow tips
  texts.push({ x: w - 30, y: ay - 14, text: o.xName, size: 30, color: NAME, align: 'right', base: 'bottom', bold: true, italic: true })
  texts.push({ x: ax + 16, y: 30, text: o.yName, size: 30, color: NAME, align: 'left', base: 'top', bold: true, italic: true })
  return { lines, dots: [], texts }
}

function plane3d(w: number, h: number, o: ResolvedPlane): BgShape {
  const lines: BgLine[] = []
  const texts: BgText[] = []
  const cx = o.ox * w
  const cy = o.oy * h
  const ppu = o.ppu
  // x to the right, y up, z toward the lower left (oblique view, depth drawn at 0.6)
  const zx = -0.6 * Math.cos(Math.PI / 4)
  const zy = 0.6 * Math.sin(Math.PI / 4)
  const u = niceStep(64 / ppu)

  if (o.grid) {
    const step = u / 2 * ppu >= 22 ? u / 2 : u
    const k0 = Math.ceil((0 - cx) / (step * ppu))
    const k1 = Math.floor((w - cx) / (step * ppu))
    for (let k = k0; k <= k1; k++) {
      const major = Math.abs((k * step) / u - Math.round((k * step) / u)) < 1e-6
      lines.push({ x0: cx + k * step * ppu, y0: 0, x1: cx + k * step * ppu, y1: h, color: major ? GRID_MAJOR : GRID, width: major ? 1.4 : 1 })
    }
    const j0 = Math.ceil((cy - h) / (step * ppu))
    const j1 = Math.floor(cy / (step * ppu))
    for (let j = j0; j <= j1; j++) {
      const major = Math.abs((j * step) / u - Math.round((j * step) / u)) < 1e-6
      lines.push({ x0: 0, y0: cy - j * step * ppu, x1: w, y1: cy - j * step * ppu, color: major ? GRID_MAJOR : GRID, width: major ? 1.4 : 1 })
    }
  }

  // how far each half-axis can run before it leaves the page (margin 46px)
  const reach = (dx: number, dy: number): number => {
    const tx = dx > 0 ? (w - 46 - cx) / dx : dx < 0 ? (46 - cx) / dx : Infinity
    const ty = dy > 0 ? (h - 46 - cy) / dy : dy < 0 ? (46 - cy) / dy : Infinity
    return Math.max(0, Math.min(tx, ty))
  }
  const axes: { dx: number; dy: number; name: string; lab: 'x' | 'y' | 'z' }[] = [
    { dx: ppu, dy: 0, name: o.xName, lab: 'x' },
    { dx: 0, dy: -ppu, name: o.yName, lab: 'y' },
    { dx: zx * ppu, dy: zy * ppu, name: o.zName, lab: 'z' },
  ]
  for (const a of axes) {
    const pos = reach(a.dx, a.dy)
    const neg = reach(-a.dx, -a.dy)
    // negative half dashed, positive half solid with an arrow
    lines.push({ x0: cx, y0: cy, x1: cx - a.dx * neg, y1: cy - a.dy * neg, color: AXIS, width: 2, dash: [12, 9] })
    lines.push({ x0: cx, y0: cy, x1: cx + a.dx * pos, y1: cy + a.dy * pos, color: AXIS, width: 2.8 })
    const ang = Math.atan2(a.dy, a.dx)
    arrow(lines, cx + a.dx * pos, cy + a.dy * pos, ang)
    // ticks and numbers every `u` units on the positive half
    // the depth axis is drawn shorter, so its ticks are spaced for its own length
    const ua = a.lab === 'z' ? niceStep(60 / (0.6 * ppu)) : u
    const kmax = Math.floor((pos - 0.35) / ua)
    for (let k = 1; k <= kmax; k++) {
      const px = cx + a.dx * k * ua
      const py = cy + a.dy * k * ua
      const tx = a.lab === 'x' ? 0 : a.lab === 'y' ? 8 : 6
      const ty = a.lab === 'x' ? 8 : a.lab === 'y' ? 0 : 6
      lines.push({ x0: px - tx, y0: py - ty, x1: px + tx, y1: py + ty, color: AXIS, width: 2 })
      if (o.numbers) {
        const t = fmtNum(k * ua, ua)
        if (a.lab === 'x') texts.push({ x: px, y: py + 12, text: t, size: 22, color: LABEL, align: 'center', base: 'top' })
        else if (a.lab === 'y') texts.push({ x: px - 14, y: py, text: t, size: 22, color: LABEL, align: 'right', base: 'middle' })
        else texts.push({ x: px - 12, y: py + 6, text: t, size: 22, color: LABEL, align: 'right', base: 'top' })
      }
    }
    const tipx = cx + a.dx * pos
    const tipy = cy + a.dy * pos
    if (a.lab === 'x') texts.push({ x: tipx - 4, y: tipy - 16, text: a.name, size: 30, color: NAME, align: 'right', base: 'bottom', bold: true, italic: true })
    else if (a.lab === 'y') texts.push({ x: tipx + 16, y: tipy + 4, text: a.name, size: 30, color: NAME, align: 'left', base: 'top', bold: true, italic: true })
    else texts.push({ x: tipx - 8, y: tipy + 12, text: a.name, size: 30, color: NAME, align: 'right', base: 'top', bold: true, italic: true })
  }
  texts.push({ x: cx - 12, y: cy + 10, text: 'O', size: 24, color: LABEL, align: 'right', base: 'top' })
  return { lines, dots: [], texts }
}

/** Background shape of a coordinate plane page (2D graph, Argand plane or 3D axes). */
export function planeShape(bg: Background, w: number, h: number, opts?: PlaneOpts): BgShape {
  const o = resolvePlane(bg, opts)
  return o.kind === 'plane3d' ? plane3d(w, h, o) : planeFlat(w, h, o)
}
