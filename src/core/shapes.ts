import type { ShapeKind, ShapePath } from './types'

type P = [number, number]

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  line: 'Line',
  arrow: 'Arrow',
  darrow: 'Double arrow',
  dashed: 'Dashed line',
  curvedarrow: 'Curved arrow',
  rect: 'Rectangle',
  square: 'Square',
  rrect: 'Rounded box',
  circle: 'Circle',
  ellipse: 'Ellipse',
  semicircle: 'Semicircle',
  triangle: 'Triangle',
  rtriangle: 'Right triangle',
  rhombus: 'Rhombus',
  parallelogram: 'Parallelogram',
  trapezium: 'Trapezium',
  pentagon: 'Pentagon',
  hexagon: 'Hexagon',
  star: 'Star',
  cube: 'Cube',
  cuboid: 'Cuboid',
  cylinder: 'Cylinder',
  cone: 'Cone',
  sphere: 'Sphere',
  pyramid: 'Pyramid',
  axes2d: 'Axes cross',
  numberline: 'Number line',
  venn2: 'Venn, 2 sets',
  venn3: 'Venn, 3 sets',
  angle: 'Angle',
  brace: 'Brace',
  hlbox: 'Highlight box',
  dot: 'Point',
}

/** Shapes drawn from a start point to an end point (direction matters). */
const DIRECTED = new Set<ShapeKind>(['line', 'arrow', 'darrow', 'dashed', 'curvedarrow', 'angle'])
/** Shapes that keep equal width and height. */
const EQUAL = new Set<ShapeKind>(['square', 'circle', 'cube', 'sphere'])

const poly = (pts: P[], closed = true, d = false): ShapePath => {
  const out: ShapePath = { p: pts.flat(), c: closed }
  if (d) out.d = true
  return out
}

function arcPts(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 48): P[] {
  const pts: P[] = []
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
  }
  return pts
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): ShapePath {
  const pts = arcPts(cx, cy, rx, ry, 0, Math.PI * 2, 72)
  pts.pop()
  return poly(pts, true)
}

function regular(cx: number, cy: number, rx: number, ry: number, n: number, start: number): P[] {
  const pts: P[] = []
  for (let i = 0; i < n; i++) {
    const a = start + (Math.PI * 2 * i) / n
    pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)])
  }
  return pts
}

/** A "V" arrow head with its tip at (x, y) for a line coming from (fx, fy). */
function head(fx: number, fy: number, x: number, y: number, len: number): ShapePath {
  const a = Math.atan2(y - fy, x - fx)
  const w = 0.45
  return poly(
    [
      [x - len * Math.cos(a - w), y - len * Math.sin(a - w)],
      [x, y],
      [x - len * Math.cos(a + w), y - len * Math.sin(a + w)],
    ],
    false,
  )
}

function bez(p0: P, p1: P, p2: P, p3: P, n = 20): P[] {
  const out: P[] = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const m = 1 - t
    out.push([
      m * m * m * p0[0] + 3 * m * m * t * p1[0] + 3 * m * t * t * p2[0] + t * t * t * p3[0],
      m * m * m * p0[1] + 3 * m * m * t * p1[1] + 3 * m * t * t * p2[1] + t * t * t * p3[1],
    ])
  }
  return out
}

export interface ShapeInput {
  x0: number
  y0: number
  x1: number
  y1: number
  /** pen width: arrow heads and ticks scale with it */
  size: number
}

/** The outlines of a shape dragged from (x0,y0) to (x1,y1). */
export function buildShape(kind: ShapeKind, inp: ShapeInput): ShapePath[] {
  let { x0, y0, x1, y1 } = inp
  const hl = Math.max(14, inp.size * 3 + 8)

  if (DIRECTED.has(kind)) {
    const len = Math.hypot(x1 - x0, y1 - y0)
    if (kind === 'line') return [poly([[x0, y0], [x1, y1]], false)]
    if (kind === 'dashed') return [poly([[x0, y0], [x1, y1]], false, true)]
    if (kind === 'arrow') return [poly([[x0, y0], [x1, y1]], false), head(x0, y0, x1, y1, Math.min(hl, len * 0.6))]
    if (kind === 'darrow') {
      const hh = Math.min(hl, len * 0.4)
      return [poly([[x0, y0], [x1, y1]], false), head(x0, y0, x1, y1, hh), head(x1, y1, x0, y0, hh)]
    }
    if (kind === 'curvedarrow') {
      const mx = (x0 + x1) / 2
      const my = (y0 + y1) / 2
      const nx = -(y1 - y0)
      const ny = x1 - x0
      const c: P = [mx + nx * 0.3, my + ny * 0.3]
      const pts: P[] = []
      for (let i = 0; i <= 30; i++) {
        const t = i / 30
        const m = 1 - t
        pts.push([m * m * x0 + 2 * m * t * c[0] + t * t * x1, m * m * y0 + 2 * m * t * c[1] + t * t * y1])
      }
      const before = pts[pts.length - 3]
      return [poly(pts, false), head(before[0], before[1], x1, y1, Math.min(hl, len * 0.5))]
    }
    // angle: first ray along the drag, second ray 60 degrees counter-clockwise
    const a1 = Math.atan2(y1 - y0, x1 - x0)
    const a2 = a1 - Math.PI / 3
    const r = Math.min(len * 0.28, 70)
    return [
      poly([[x0, y0], [x1, y1]], false),
      poly([[x0, y0], [x0 + len * Math.cos(a2), y0 + len * Math.sin(a2)]], false),
      poly(arcPts(x0, y0, r, r, a2, a1, 24), false),
    ]
  }

  if (EQUAL.has(kind)) {
    const side = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
    x1 = x0 + Math.sign(x1 - x0 || 1) * side
    y1 = y0 + Math.sign(y1 - y0 || 1) * side
  }
  const l = Math.min(x0, x1)
  const r = Math.max(x0, x1)
  const t = Math.min(y0, y1)
  const b = Math.max(y0, y1)
  const w = r - l
  const h = b - t
  const cx = (l + r) / 2
  const cy = (t + b) / 2

  switch (kind) {
    case 'rect':
    case 'square':
    case 'hlbox':
      return [poly([[l, t], [r, t], [r, b], [l, b]])]
    case 'rrect': {
      const k = Math.min(w, h) * 0.2
      const pts: P[] = [
        ...arcPts(r - k, t + k, k, k, -Math.PI / 2, 0, 8),
        ...arcPts(r - k, b - k, k, k, 0, Math.PI / 2, 8),
        ...arcPts(l + k, b - k, k, k, Math.PI / 2, Math.PI, 8),
        ...arcPts(l + k, t + k, k, k, Math.PI, Math.PI * 1.5, 8),
      ]
      return [poly(pts)]
    }
    case 'circle':
    case 'ellipse':
    case 'dot':
      return [ellipsePath(cx, cy, w / 2, h / 2)]
    case 'semicircle':
      return [poly(arcPts(cx, b, w / 2, h, Math.PI, Math.PI * 2, 48))]
    case 'triangle':
      return [poly([[cx, t], [r, b], [l, b]])]
    case 'rtriangle': {
      const m = Math.max(10, Math.min(30, Math.min(w, h) * 0.14))
      return [poly([[l, t], [l, b], [r, b]]), poly([[l, b - m], [l + m, b - m], [l + m, b]], false)]
    }
    case 'rhombus':
      return [poly([[cx, t], [r, cy], [cx, b], [l, cy]])]
    case 'parallelogram': {
      const k = w * 0.22
      return [poly([[l + k, t], [r, t], [r - k, b], [l, b]])]
    }
    case 'trapezium': {
      const k = w * 0.2
      return [poly([[l + k, t], [r - k, t], [r, b], [l, b]])]
    }
    case 'pentagon':
      return [poly(regular(cx, cy, w / 2, h / 2, 5, -Math.PI / 2))]
    case 'hexagon':
      return [poly(regular(cx, cy, w / 2, h / 2, 6, 0))]
    case 'star': {
      const pts: P[] = []
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (Math.PI * i) / 5
        const k = i % 2 === 0 ? 1 : 0.42
        pts.push([cx + (w / 2) * k * Math.cos(a), cy + (h / 2) * k * Math.sin(a)])
      }
      return [poly(pts)]
    }
    case 'cube':
    case 'cuboid': {
      const d = Math.min(w, h) * 0.3
      return [
        poly([[l, t + d], [r - d, t + d], [r - d, b], [l, b]]), // front face
        poly([[l, t + d], [l + d, t], [r, t], [r - d, t + d]], false), // top
        poly([[r, t], [r, b - d], [r - d, b]], false), // right side
        poly([[l + d, t], [l + d, b - d]], false, true), // hidden edges
        poly([[l + d, b - d], [r, b - d]], false, true),
        poly([[l, b], [l + d, b - d]], false, true),
      ]
    }
    case 'cylinder': {
      const ry = Math.min(w * 0.2, h * 0.16)
      return [
        ellipsePath(cx, t + ry, w / 2, ry),
        poly([[l, t + ry], [l, b - ry]], false),
        poly([[r, t + ry], [r, b - ry]], false),
        poly(arcPts(cx, b - ry, w / 2, ry, 0, Math.PI, 36), false),
        poly(arcPts(cx, b - ry, w / 2, ry, Math.PI, Math.PI * 2, 36), false, true),
      ]
    }
    case 'cone': {
      const ry = Math.min(w * 0.2, h * 0.15)
      return [
        poly([[l, b - ry], [cx, t], [r, b - ry]], false),
        poly(arcPts(cx, b - ry, w / 2, ry, 0, Math.PI, 36), false),
        poly(arcPts(cx, b - ry, w / 2, ry, Math.PI, Math.PI * 2, 36), false, true),
      ]
    }
    case 'sphere':
      return [
        ellipsePath(cx, cy, w / 2, h / 2),
        poly(arcPts(cx, cy, w / 2, h * 0.14, 0, Math.PI, 36), false),
        poly(arcPts(cx, cy, w / 2, h * 0.14, Math.PI, Math.PI * 2, 36), false, true),
      ]
    case 'pyramid': {
      const qx = w * 0.2
      const qy = h * 0.2
      return [
        poly([[l, b], [r - qx, b], [r, b - qy]], false),
        poly([[l, b], [cx, t], [r - qx, b]], false),
        poly([[cx, t], [r, b - qy]], false),
        poly([[l, b], [l + qx, b - qy], [r, b - qy]], false, true),
        poly([[cx, t], [l + qx, b - qy]], false, true),
      ]
    }
    case 'axes2d': {
      const k = Math.min(hl, Math.min(w, h) * 0.2)
      return [
        poly([[l, cy], [r, cy]], false),
        poly([[cx, b], [cx, t]], false),
        head(l, cy, r, cy, k),
        head(r, cy, l, cy, k),
        head(cx, b, cx, t, k),
        head(cx, t, cx, b, k),
      ]
    }
    case 'numberline': {
      const k = Math.min(hl, w * 0.1)
      const tick = Math.max(8, Math.min(16, (h || 24) / 2))
      const out: ShapePath[] = [poly([[l, cy], [r, cy]], false), head(l, cy, r, cy, k), head(r, cy, l, cy, k)]
      for (let i = 1; i <= 9; i++) {
        const x = l + (w * i) / 10
        out.push(poly([[x, cy - tick], [x, cy + tick]], false))
      }
      return out
    }
    case 'venn2': {
      const rad = Math.min(h * 0.36, w * 0.27)
      return [
        poly([[l, t], [r, t], [r, b], [l, b]]),
        ellipsePath(cx - rad * 0.55, cy, rad, rad),
        ellipsePath(cx + rad * 0.55, cy, rad, rad),
      ]
    }
    case 'venn3': {
      const rad = Math.min(h * 0.3, w * 0.22)
      return [
        poly([[l, t], [r, t], [r, b], [l, b]]),
        ellipsePath(cx, cy - rad * 0.55, rad, rad),
        ellipsePath(cx - rad * 0.7, cy + rad * 0.45, rad, rad),
        ellipsePath(cx + rad * 0.7, cy + rad * 0.45, rad, rad),
      ]
    }
    case 'brace': {
      const m = cy
      const pts: P[] = [
        ...bez([l, b], [l, m], [l + w * 0.06, m], [l + w * 0.2, m]),
        ...bez([l + w * 0.2, m], [cx - w * 0.1, m], [cx, m], [cx, t]).slice(1),
        ...bez([cx, t], [cx, m], [cx + w * 0.1, m], [r - w * 0.2, m]).slice(1),
        ...bez([r - w * 0.2, m], [r - w * 0.06, m], [r, m], [r, b]).slice(1),
      ]
      return [poly(pts, false)]
    }
    default:
      return []
  }
}

/** Bigger than a stray tap? Tiny drags make no shape. */
export function shapeBigEnough(x0: number, y0: number, x1: number, y1: number): boolean {
  return Math.hypot(x1 - x0, y1 - y0) >= 8
}

export const SHAPE_GROUPS: { label: string; kinds: ShapeKind[] }[] = [
  { label: 'Lines', kinds: ['line', 'arrow', 'darrow', 'dashed', 'curvedarrow', 'angle', 'brace'] },
  { label: 'Flat shapes', kinds: ['rect', 'square', 'rrect', 'circle', 'ellipse', 'semicircle', 'triangle', 'rtriangle', 'rhombus', 'parallelogram', 'trapezium', 'pentagon', 'hexagon', 'star'] },
  { label: 'Solids', kinds: ['cube', 'cuboid', 'cylinder', 'cone', 'sphere', 'pyramid'] },
  { label: 'Diagrams', kinds: ['axes2d', 'numberline', 'venn2', 'venn3'] },
  { label: 'Highlight', kinds: ['hlbox'] },
]
