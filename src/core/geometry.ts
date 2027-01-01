import { getStroke } from 'perfect-freehand'
import { fontCss, type FontStyle } from './fonts'
import { runsWidth, type Run } from './richtext'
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

let measureCtx: CanvasRenderingContext2D | null | undefined
/** Width of a label in its own units (a real measurement in the browser, an estimate elsewhere). */
export function textWidth(text: string, fs: number, font: FontStyle = {}): number {
  if (measureCtx === undefined) {
    try {
      measureCtx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null
    } catch {
      measureCtx = null
    }
  }
  if (measureCtx) {
    measureCtx.font = fontCss(font, fs)
    const w = measureCtx.measureText(text).width
    if (w > 0) return w
  }
  return text.length * fs * 0.6
}

/** width of a stored label, with or without mixed styles */
export function labelWidth(t: { s: string; fs: number; rich?: Run[] } & FontStyle): number {
  const plain = textWidth(t.s, t.fs, t) // also prepares the measuring canvas
  return t.rich && measureCtx ? runsWidth(measureCtx, t.rich, t.ff, t.fs) : plain
}

export function strokeBounds(s: Stroke): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  const add = (x: number, y: number) => {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  if (s.text) {
    add(s.pts[0], s.pts[1])
    add(s.pts[0] + labelWidth(s.text), s.pts[1] + s.text.fs * 1.25)
    return { x0, y0, x1, y1 }
  }
  if (s.shape) {
    for (const path of s.shape.paths) for (let i = 0; i + 1 < path.p.length; i += 2) add(path.p[i], path.p[i + 1])
  } else {
    for (let i = 0; i + 2 < s.pts.length; i += 3) add(s.pts[i], s.pts[i + 1])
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
  if (s.text) return true // inside the label's box (checked above)
  const reach = r + s.size / 2
  const reachSq = reach * reach
  if (s.shape) {
    if (s.shape.hl || s.shape.solid) {
      // a highlight box or a point is hit anywhere inside it
      return true
    }
    for (const path of s.shape.paths) {
      const q = path.p
      const n = q.length
      for (let i = 0; i + 3 < n; i += 2) {
        if (distToSegSq(x, y, q[i], q[i + 1], q[i + 2], q[i + 3]) <= reachSq) return true
      }
      if (path.c && n >= 6 && distToSegSq(x, y, q[n - 2], q[n - 1], q[0], q[1]) <= reachSq) return true
    }
    return false
  }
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
  // the two halves of a labelled point (dot and label) go together
  const groups = new Set(hit.map((h) => h.point).filter((g): g is string => !!g))
  if (groups.size) {
    for (const s of strokes) {
      if (s.point && groups.has(s.point) && !seen.has(s.id)) {
        seen.add(s.id)
        hit.push(s)
      }
    }
  }
  return hit
}
