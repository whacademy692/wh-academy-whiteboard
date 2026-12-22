import { PPU_DEFAULT, resolvePlane } from './plane'
import { isPlane, pageSize, type Page, type Stroke } from './types'

/**
 * Ink on a graph page is stored in "math pixels" (1 unit = 80 px at the start) so it stays
 * attached to the coordinates when the axes are zoomed or moved. This is the map from
 * those units to page units: page = (tx, ty) + k * ink. Other pages use the identity.
 */
export interface InkXf {
  k: number
  tx: number
  ty: number
}

export const IDENTITY: InkXf = { k: 1, tx: 0, ty: 0 }

export function inkXf(page: Pick<Page, 'bg' | 'plane' | 'size' | 'orient'>): InkXf {
  if (!isPlane(page.bg) || page.bg === 'plane3d') return IDENTITY
  const { w, h } = pageSize(page)
  const r = resolvePlane(page.bg, page.plane)
  return { k: r.ppu / PPU_DEFAULT, tx: r.ox * w, ty: r.oy * h }
}

export function sameXf(a: InkXf, b: InkXf): boolean {
  return Math.abs(a.k - b.k) < 1e-9 && Math.abs(a.tx - b.tx) < 1e-6 && Math.abs(a.ty - b.ty) < 1e-6
}

/** Re-express strokes made under map `from` so they look the same under map `to`. */
export function rebaseStrokes(strokes: Stroke[], from: InkXf, to: InkXf): void {
  const f = from.k / to.k
  const mx = (x: number) => (from.tx + from.k * x - to.tx) / to.k
  const my = (y: number) => (from.ty + from.k * y - to.ty) / to.k
  for (const s of strokes) {
    for (let i = 0; i + 1 < s.pts.length; i += 3) {
      s.pts[i] = mx(s.pts[i])
      s.pts[i + 1] = my(s.pts[i + 1])
    }
    s.size *= f
    if (s.text) s.text.fs *= f
    if (s.shape) {
      for (const p of s.shape.paths) {
        for (let i = 0; i + 1 < p.p.length; i += 2) {
          p.p[i] = mx(p.p[i])
          p.p[i + 1] = my(p.p[i + 1])
        }
      }
    }
  }
}
