// Changes to finished strokes. Every function returns NEW stroke objects (the old ones stay
// untouched), so one undo step is simply "the list before" and "the list after".
import { strokeBounds, strokeHit } from './geometry'
import { uid, type ShapePath, type Stroke } from './types'

export function boundsOf(ss: readonly Stroke[]): { x0: number; y0: number; x1: number; y1: number } | null {
  if (ss.length === 0) return null
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const s of ss) {
    const b = strokeBounds(s)
    x0 = Math.min(x0, b.x0)
    y0 = Math.min(y0, b.y0)
    x1 = Math.max(x1, b.x1)
    y1 = Math.max(y1, b.y1)
  }
  return { x0, y0, x1, y1 }
}

/** Scale by k about (ax, ay), then move by (dx, dy). The line thickness stays; text grows. */
export function transformStroke(s: Stroke, dx: number, dy: number, k = 1, ax = 0, ay = 0): Stroke {
  const X = (x: number) => ax + (x - ax) * k + dx
  const Y = (y: number) => ay + (y - ay) * k + dy
  const out: Stroke = { ...s, pts: s.pts.slice() }
  for (let i = 0; i + 1 < out.pts.length; i += 3) {
    out.pts[i] = X(out.pts[i])
    out.pts[i + 1] = Y(out.pts[i + 1])
  }
  if (s.text) out.text = { ...s.text, fs: s.text.fs * k }
  if (s.shape) {
    out.shape = {
      ...s.shape,
      paths: s.shape.paths.map((p) => {
        const q = p.p.slice()
        for (let i = 0; i + 1 < q.length; i += 2) {
          q[i] = X(q[i])
          q[i + 1] = Y(q[i + 1])
        }
        return { ...p, p: q }
      }),
    }
  }
  return out
}

/** Fresh copies (new ids; a dot and its label stay a pair), shifted by (dx, dy). */
export function copyStrokes(ss: readonly Stroke[], dx: number, dy: number): Stroke[] {
  const groups = new Map<string, string>()
  return ss.map((s) => {
    const c = transformStroke(s, dx, dy)
    c.id = uid()
    if (c.point) {
      let g = groups.get(c.point)
      if (!g) {
        g = `${c.point.split('-').slice(0, 2).join('-')}-${uid()}`
        groups.set(c.point, g)
      }
      c.point = g
    }
    return c
  })
}

const STEP = 3

/** Cut a polyline of points (size `w` numbers each) where it runs through the circle. null = untouched. */
function cutRuns(p: number[], w: number, x: number, y: number, r: number): number[][] | null {
  if (p.length < w) return null
  const dense: number[] = p.slice(0, w)
  for (let i = w; i + 1 < p.length; i += w) {
    const n = Math.max(1, Math.ceil(Math.hypot(p[i] - p[i - w], p[i + 1] - p[i - w + 1]) / STEP))
    for (let j = 1; j <= n; j++) for (let c = 0; c < w; c++) dense.push(p[i - w + c] + ((p[i + c] - p[i - w + c]) * j) / n)
  }
  const runs: number[][] = []
  let cur: number[] = []
  let cut = false
  for (let i = 0; i + 1 < dense.length; i += w) {
    if (Math.hypot(dense[i] - x, dense[i + 1] - y) <= r) {
      cut = true
      if (cur.length >= w * 2) runs.push(cur)
      cur = []
    } else cur.push(...dense.slice(i, i + w))
  }
  if (cur.length >= w * 2) runs.push(cur)
  return cut ? runs : null
}

/** Rub out only what lies under the circle. Returns null when the stroke is not touched. */
export function rubStroke(s: Stroke, x: number, y: number, r: number): Stroke[] | null {
  if (!strokeHit(s, x, y, r)) return null
  // text, filled dots and marker boxes cannot be split: they go as a whole
  if (s.text || s.shape?.solid || s.shape?.hl) return []
  const reach = r + s.size * 0.3
  if (s.shape) {
    let changed = false
    const paths: ShapePath[] = []
    for (const path of s.shape.paths) {
      const q = path.c && path.p.length >= 6 ? [...path.p, path.p[0], path.p[1]] : path.p
      const runs = cutRuns(q, 2, x, y, reach)
      if (!runs) paths.push(path)
      else {
        changed = true
        for (const run of runs) paths.push({ p: run, c: false, ...(path.d ? { d: true } : {}) })
      }
    }
    if (!changed) return null
    return paths.length ? [{ ...s, id: uid(), shape: { ...s.shape, paths } }] : []
  }
  if (s.pts.length === 3) return []
  const runs = cutRuns(s.pts, 3, x, y, reach)
  if (!runs) return null
  return runs.map((pts) => ({ ...s, id: uid(), pts }))
}
