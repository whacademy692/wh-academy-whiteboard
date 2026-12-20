import { getStroke } from 'perfect-freehand'
import type { Stroke } from './types'

/** Smooth outline polygon of a stroke (perfect-freehand), in logical px. */
export function strokePolygon(s: Stroke, last = true): number[][] {
  const pts: number[][] = []
  for (let i = 0; i + 2 < s.pts.length; i += 3) {
    pts.push([s.pts[i], s.pts[i + 1], s.pts[i + 2]])
  }
  if (pts.length === 0) return []
  const hl = s.tool === 'highlighter'
  return getStroke(pts, {
    size: s.size,
    thinning: hl ? 0 : 0.55,
    smoothing: 0.55,
    streamline: 0.5,
    simulatePressure: !s.pen,
    last,
    start: { taper: 0, cap: true },
    end: { taper: 0, cap: true },
  })
}

export function strokeBounds(s: Stroke): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (let i = 0; i + 2 < s.pts.length; i += 3) {
    const x = s.pts[i]
    const y = s.pts[i + 1]
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  const h = s.size / 2
  return { x0: x0 - h, y0: y0 - h, x1: x1 + h, y1: y1 + h }
}

function distToSegSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax
  const dy = by - ay
  const l2 = dx * dx + dy * dy
  let t = l2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / l2
  t = Math.max(0, Math.min(1, t))
  const cx = ax + t * dx
  const cy = ay + t * dy
  const ex = px - cx
  const ey = py - cy
  return ex * ex + ey * ey
}

/** Does a round eraser of radius r at (x, y) touch this stroke? */
export function strokeHit(s: Stroke, x: number, y: number, r: number): boolean {
  const b = strokeBounds(s)
  if (x < b.x0 - r || x > b.x1 + r || y < b.y0 - r || y > b.y1 + r) return false
  const reach = r + s.size / 2
  const reachSq = reach * reach
  const p = s.pts
  if (p.length < 6) {
    return p.length >= 2 && (x - p[0]) ** 2 + (y - p[1]) ** 2 <= reachSq
  }
  for (let i = 0; i + 5 < p.length; i += 3) {
    if (distToSegSq(x, y, p[i], p[i + 1], p[i + 3], p[i + 4]) <= reachSq) return true
  }
  return false
}

/** Strokes touched by an eraser moving from (x0,y0) to (x1,y1). */
export function hitAlong(
  strokes: readonly Stroke[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
): Stroke[] {
  const len = Math.hypot(x1 - x0, y1 - y0)
  const steps = Math.max(1, Math.ceil(len / Math.max(2, r / 2)))
  const hit: Stroke[] = []
  const seen = new Set<string>()
  for (let i = 0; i <= steps; i++) {
    const t = i / steps
    const x = x0 + (x1 - x0) * t
    const y = y0 + (y1 - y0) * t
    for (const s of strokes) {
      if (seen.has(s.id)) continue
      if (strokeHit(s, x, y, r)) {
        seen.add(s.id)
        hit.push(s)
      }
    }
  }
  return hit
}
