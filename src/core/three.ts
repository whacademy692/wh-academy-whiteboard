// The 3D graph page: a small GeoGebra-like view. z is up. Objects are typed as text
// (a point, a vector, a plane equation, z = f(x,y), a sphere...), parsed here without eval,
// and painted back to front on a 2D canvas. Everything is plain JSON in the page.
import { fmtNum, niceStep } from './plane'
import type { Obj3, PlaneOpts, View3D } from './types'

export type V = [number, number, number]

export function defaultView(): View3D {
  return { yaw: -2.1, pitch: 0.45, zoom: 1, objs: [] }
}

export const VIEW_PRESETS: { id: string; label: string; yaw: number; pitch: number }[] = [
  { id: '3d', label: '3D view', yaw: -2.1, pitch: 0.45 },
  { id: 'xy', label: 'Top (x-y)', yaw: 0, pitch: Math.PI / 2 },
  { id: 'xz', label: 'Front (x-z)', yaw: 0, pitch: 0 },
  { id: 'yz', label: 'Side (y-z)', yaw: -Math.PI / 2, pitch: 0 },
]

export const EXAMPLES = [
  'A=(2,3,4)',
  'vector(3,2,4)',
  'vector((1,0,0),(3,3,3))',
  'line((0,0,0),(1,2,3))',
  'segment((2,0,0),(0,3,4))',
  'triangle((3,0,0),(0,3,0),(0,0,3))',
  '2x+3y+2z=6',
  'z=x^2/4+y^2/4',
  'z=sin(x)cos(y)',
  'x^2+y^2+z^2=9',
  'cube((0,0,1),2)',
  'cuboid((0,0,1),4,3,2)',
  'cylinder((0,0,0),2,4)',
  'cone((0,0,0),2,4)',
  'curve(2cos(t), 2sin(t), t/4, -12, 12)',
]

// ---- expressions ---------------------------------------------------------

export type Vars = Record<string, number>
export type Fn = (v: Vars) => number

const FUNCS: Record<string, (a: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
}

/** Compile "2x^2 - sin(y)" into a function of its variables. */
export function compile(text: string, allowed: string[] = ['x', 'y', 'z']): Fn {
  const src = text.replace(/\s+/g, '').replace(/π/g, 'pi').replace(/−/g, '-').replace(/²/g, '^2').replace(/³/g, '^3').replace(/√/g, 'sqrt')
  let i = 0
  const fail = (): never => {
    throw new Error(`Cannot read “${text.trim()}”`)
  }
  const word = (): string | null => {
    for (const w of [...Object.keys(FUNCS), 'pi', ...allowed, 'e']) if (src.startsWith(w, i)) return w
    return null
  }
  const sum = (): Fn => {
    let f = product()
    while (src[i] === '+' || src[i] === '-') {
      const op = src[i++]
      const a = f
      const b = product()
      f = op === '+' ? (v) => a(v) + b(v) : (v) => a(v) - b(v)
    }
    return f
  }
  const product = (): Fn => {
    let f = unary()
    for (;;) {
      const c = src[i]
      if (c === '*' || c === '·' || c === '×') {
        i++
        const a = f
        const b = unary()
        f = (v) => a(v) * b(v)
      } else if (c === '/' || c === '÷') {
        i++
        const a = f
        const b = unary()
        f = (v) => a(v) / b(v)
      } else if (c !== undefined && /[0-9.(a-z]/i.test(c)) {
        const a = f
        const b = power()
        f = (v) => a(v) * b(v)
      } else return f
    }
  }
  const unary = (): Fn => {
    if (src[i] === '-') {
      i++
      const a = unary()
      return (v) => -a(v)
    }
    if (src[i] === '+') i++
    return power()
  }
  const power = (): Fn => {
    const a = atom()
    if (src[i] !== '^') return a
    i++
    const b = unary()
    return (v) => a(v) ** b(v)
  }
  const atom = (): Fn => {
    const num = /^(\d+(\.\d*)?|\.\d+)/.exec(src.slice(i))
    if (num) {
      i += num[0].length
      const n = Number(num[0])
      return () => n
    }
    if (src[i] === '(') {
      i++
      const f = sum()
      if (src[i++] !== ')') fail()
      return f
    }
    const w = word()
    if (!w) return fail()
    i += w.length
    if (w in FUNCS) {
      const g = FUNCS[w]
      const a = power()
      return (v) => g(a(v))
    }
    if (w === 'pi') return () => Math.PI
    if (w === 'e') return () => Math.E
    return (v) => v[w] ?? 0
  }
  if (!src) fail()
  const f = sum()
  if (i !== src.length) fail()
  return f
}

/** Split at top-level commas. */
function args(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const c of s) {
    if (c === '(') depth++
    if (c === ')') depth--
    if (c === ',' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += c
  }
  out.push(cur)
  return out.map((a) => a.trim())
}

// ---- objects -------------------------------------------------------------

export type Shape3 =
  | { k: 'point'; p: V; name: string }
  | { k: 'seg'; a: V; b: V; arrow: boolean; infinite: boolean; name: string }
  | { k: 'poly'; pts: V[] }
  | { k: 'plane'; n: V; d: number }
  | { k: 'surf'; f: (x: number, y: number) => number }
  | { k: 'sphere'; c: V; r: number }
  | { k: 'box'; c: V; s: V }
  | { k: 'round'; c: V; r: number; h: number; cone: boolean }
  | { k: 'curve'; f: (t: number) => V; t0: number; t1: number }

const num = (s: string): number => {
  const v = compile(s, [])({})
  if (!Number.isFinite(v)) throw new Error(`“${s}” is not a number`)
  return v
}

/** Read one typed object. `named` holds earlier points so "triangle(A,B,C)" works. */
export function parseObj(src: string, named: Map<string, V> = new Map()): Shape3 {
  let s = src.trim()
  let name = ''
  const nm = /^([A-Za-z]\d?)\s*[=:]\s*(?=\(|vector|segment|line)/.exec(s)
  if (nm && !/^[xyz]$/.test(nm[1])) {
    name = nm[1]
    s = s.slice(nm[0].length).trim()
  }
  const point = (t: string): V => {
    const known = named.get(t)
    if (known) return known
    const m = /^\((.*)\)$/.exec(t)
    const c = m ? args(m[1]) : []
    if (c.length !== 3) throw new Error(`A point needs three numbers, like (1,2,3): “${t}”`)
    return [num(c[0]), num(c[1]), num(c[2])]
  }
  const cmd = /^([a-z]+)\s*\((.*)\)$/i.exec(s)
  const word = cmd?.[1].toLowerCase()
  if (cmd && word && !(word in FUNCS)) {
    const a = args(cmd[2])
    const need = (n: number) => {
      if (a.length !== n) throw new Error(`${word} needs ${n} values`)
    }
    const pos = (t: string) => Math.abs(num(t))
    if (word === 'vector') {
      if (a.length === 3) return { k: 'seg', a: [0, 0, 0], b: [num(a[0]), num(a[1]), num(a[2])], arrow: true, infinite: false, name }
      if (a.length === 1) return { k: 'seg', a: [0, 0, 0], b: point(a[0]), arrow: true, infinite: false, name }
      need(2)
      return { k: 'seg', a: point(a[0]), b: point(a[1]), arrow: true, infinite: false, name }
    }
    if (word === 'segment' || word === 'line') {
      need(2)
      return { k: 'seg', a: point(a[0]), b: point(a[1]), arrow: false, infinite: word === 'line', name }
    }
    if (word === 'triangle' || word === 'polygon') {
      if (a.length < 3) throw new Error('A polygon needs at least three points')
      return { k: 'poly', pts: a.map(point) }
    }
    if (word === 'sphere') {
      need(2)
      return { k: 'sphere', c: point(a[0]), r: pos(a[1]) }
    }
    if (word === 'cube') {
      need(2)
      const e = pos(a[1])
      return { k: 'box', c: point(a[0]), s: [e, e, e] }
    }
    if (word === 'cuboid') {
      need(4)
      return { k: 'box', c: point(a[0]), s: [pos(a[1]), pos(a[2]), pos(a[3])] }
    }
    if (word === 'cylinder' || word === 'cone') {
      need(3)
      return { k: 'round', c: point(a[0]), r: pos(a[1]), h: num(a[2]), cone: word === 'cone' }
    }
    if (word === 'curve') {
      need(5)
      const [fx, fy, fz] = a.slice(0, 3).map((e) => compile(e, ['t']))
      return { k: 'curve', f: (t) => [fx({ t }), fy({ t }), fz({ t })], t0: num(a[3]), t1: num(a[4]) }
    }
  }
  if (/^\(.*\)$/.test(s) && args(s.slice(1, -1)).length === 3) return { k: 'point', p: point(s), name }

  const sides = s.split('=')
  if (sides.length > 2) throw new Error('Use one = sign')
  if (sides.length === 1) {
    const f = compile(s, ['x', 'y'])
    return { k: 'surf', f: (x, y) => f({ x, y }) }
  }
  const l = compile(sides[0])
  const r = compile(sides[1])
  const F = (x: number, y: number, z: number) => l({ x, y, z }) - r({ x, y, z })
  const probes: V[] = [[1.3, -0.7, 2.1], [-2.4, 1.9, -1.1], [0.6, 3.2, 0.4], [2.2, 2.2, -2.7]]
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6 * (1 + Math.abs(a))
  const d0 = F(0, 0, 0)
  const n: V = [F(1, 0, 0) - d0, F(0, 1, 0) - d0, F(0, 0, 1) - d0]
  if (probes.every(([x, y, z]) => near(F(x, y, z), d0 + n[0] * x + n[1] * y + n[2] * z))) {
    if (Math.hypot(...n) < 1e-9) throw new Error('This equation has no x, y or z')
    return { k: 'plane', n, d: -d0 }
  }
  // a sphere: q(x²+y²+z²) + linear terms
  const q = (F(1, 0, 0) + F(-1, 0, 0)) / 2 - d0
  if (Math.abs(q) > 1e-9) {
    const b: V = [(F(1, 0, 0) - F(-1, 0, 0)) / 2, (F(0, 1, 0) - F(0, -1, 0)) / 2, (F(0, 0, 1) - F(0, 0, -1)) / 2]
    if (probes.every(([x, y, z]) => near(F(x, y, z), d0 + q * (x * x + y * y + z * z) + b[0] * x + b[1] * y + b[2] * z))) {
      const c: V = [-b[0] / (2 * q), -b[1] / (2 * q), -b[2] / (2 * q)]
      const r2 = c[0] ** 2 + c[1] ** 2 + c[2] ** 2 - d0 / q
      if (r2 > 0) return { k: 'sphere', c, r: Math.sqrt(r2) }
      throw new Error('This sphere has no real points')
    }
  }
  // otherwise solve for z when z appears only once, to the first power
  const zc = F(0.7, -1.2, 1) - F(0.7, -1.2, 0)
  const linearZ = probes.every(([x, y, z]) => near(F(x, y, z), F(x, y, 0) + zc * z))
  if (linearZ && Math.abs(zc) > 1e-9) return { k: 'surf', f: (x, y) => -F(x, y, 0) / zc }
  throw new Error('Write it as z = …, a plane like 2x+y-z=4, or a sphere')
}

export function namedPoints(objs: readonly Obj3[]): Map<string, V> {
  const m = new Map<string, V>()
  for (const o of objs) {
    try {
      const p = parseObj(o.src, m)
      if (p.k === 'point' && p.name) m.set(p.name, p.p)
    } catch {
      /* an unreadable line is skipped */
    }
  }
  return m
}

// ---- painting ------------------------------------------------------------

interface Item {
  d: number
  draw: () => void
}

const AXIS_COL = ['#dc2626', '#16a34a', '#2563eb']
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const lerp = (a: V, b: V, t: number): V => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]

/** Keep the part of a polygon where sign*p[axis] <= lim. */
function clip(poly: V[], axis: 0 | 1 | 2, sign: 1 | -1, lim: number): V[] {
  const out: V[] = []
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % poly.length]
    const fa = sign * a[axis] - lim
    const fb = sign * b[axis] - lim
    if (fa <= 0) out.push(a)
    if (fa < 0 !== fb < 0 && fa !== fb) out.push(lerp(a, b, fa / (fa - fb)))
  }
  return out
}

export function projector(w: number, h: number, v: View3D) {
  const step = niceStep(1 / v.zoom)
  const L = step * 5
  const ppu = ((Math.min(w, h) * 0.4) / 5) * v.zoom
  const cy = Math.cos(v.yaw)
  const sy = Math.sin(v.yaw)
  const cp = Math.cos(v.pitch)
  const sp = Math.sin(v.pitch)
  const ox = w / 2 + (v.px ?? 0)
  const oy = h / 2 + (v.py ?? 0)
  const P = (p: V): { x: number; y: number; d: number } => {
    const x1 = p[0] * cy - p[1] * sy
    const y1 = p[0] * sy + p[1] * cy
    return { x: ox + x1 * ppu, y: oy - (p[2] * cp + y1 * sp) * ppu, d: y1 * cp - p[2] * sp }
  }
  return { P, L, step, ppu }
}

export function draw3D(ctx: CanvasRenderingContext2D, w: number, h: number, view?: View3D, names?: PlaneOpts): void {
  const v = view ?? defaultView()
  const { P, L, step } = projector(w, h, v)
  const items: Item[] = []
  const grid = names?.grid ?? v.grid ?? true
  const numbers = names?.numbers ?? v.numbers ?? true

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, w, h)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  const stroke = (a: V, b: V, color: string, width: number, dash: number[] = []) => {
    const A = P(a)
    const B = P(b)
    ctx.beginPath()
    ctx.setLineDash(dash)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.moveTo(A.x, A.y)
    ctx.lineTo(B.x, B.y)
    ctx.stroke()
    ctx.setLineDash([])
  }
  /** a line cut into short pieces so it passes correctly through surfaces */
  const line = (a: V, b: V, color: string, width: number, dash: number[] = [], parts = 24) => {
    for (let i = 0; i < parts; i++) {
      const p = lerp(a, b, i / parts)
      const q = lerp(a, b, (i + 1) / parts)
      items.push({ d: P(lerp(p, q, 0.5)).d, draw: () => stroke(p, q, color, width, i % 2 && dash.length ? [] : dash) })
    }
  }
  const face = (pts: V[], color: string, alpha: number, edge?: string) => {
    if (pts.length < 3) return
    const q = pts.map(P)
    // light from above and the front: faces turned away are a little darker
    const u = sub(pts[1], pts[0])
    const t = sub(pts[2], pts[0])
    const n: V = [u[1] * t[2] - u[2] * t[1], u[2] * t[0] - u[0] * t[2], u[0] * t[1] - u[1] * t[0]]
    const len = Math.hypot(...n) || 1
    const shade = 0.25 * (1 - Math.abs(n[2] * 0.8 + n[0] * 0.36 + n[1] * 0.48) / len)
    items.push({
      d: q.reduce((s, p) => s + p.d, 0) / q.length,
      draw: () => {
        ctx.beginPath()
        ctx.moveTo(q[0].x, q[0].y)
        for (let i = 1; i < q.length; i++) ctx.lineTo(q[i].x, q[i].y)
        ctx.closePath()
        ctx.globalAlpha = alpha
        ctx.fillStyle = color
        ctx.fill()
        ctx.fillStyle = '#000000'
        ctx.globalAlpha = alpha * shade
        ctx.fill()
        ctx.globalAlpha = Math.min(1, alpha + 0.12)
        ctx.strokeStyle = edge ?? color
        ctx.lineWidth = edge ? 2.5 : 1
        ctx.stroke()
        ctx.globalAlpha = 1
      },
    })
  }
  const label = (p: V, text: string, color: string, size: number, dx = 10, dy = -10, bold = true) => {
    const q = P(p)
    items.push({
      d: q.d - 0.01 * L,
      draw: () => {
        ctx.font = `${bold ? '700 ' : ''}${size}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.lineWidth = 4
        ctx.strokeStyle = 'rgba(255,255,255,0.9)'
        ctx.strokeText(text, q.x + dx, q.y + dy)
        ctx.fillStyle = color
        ctx.fillText(text, q.x + dx, q.y + dy)
      },
    })
  }

  // floor grid first (everything else is painted over it)
  if (grid) {
    for (let k = -5; k <= 5; k++) {
      stroke([k * step, -L, 0], [k * step, L, 0], '#d3dcec', 1.4)
      stroke([-L, k * step, 0], [L, k * step, 0], '#d3dcec', 1.4)
    }
  }

  const axisNames = [names?.xName ?? 'x', names?.yName ?? 'y', names?.zName ?? 'z']
  for (let a = 0; a < 3; a++) {
    const e = (t: number): V => [a === 0 ? t : 0, a === 1 ? t : 0, a === 2 ? t : 0]
    const col = AXIS_COL[a]
    line(e(-L), e(0), col, 2, [10, 8], 20)
    line(e(0), e(L * 1.15), col, 3, [], 23)
    items.push({ d: P(e(L * 1.15)).d - 0.02 * L, draw: () => head(P(e(L)), P(e(L * 1.15)), col) })
    label(e(L * 1.27), axisNames[a], col, 30, 0, 0)
    if (numbers) {
      for (let k = -5; k <= 5; k++) {
        if (k === 0) continue
        label(e(k * step), fmtNum(k * step, step), '#334155', 18, a === 2 ? -16 : 0, a === 2 ? 0 : 14, false)
      }
    }
  }
  label([0, 0, 0], 'O', '#334155', 20, -14, 14)

  function head(from: { x: number; y: number }, tip: { x: number; y: number }, color: string, size = 18): void {
    const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
    ctx.beginPath()
    ctx.moveTo(tip.x, tip.y)
    ctx.lineTo(tip.x - size * Math.cos(ang - 0.4), tip.y - size * Math.sin(ang - 0.4))
    ctx.lineTo(tip.x - size * Math.cos(ang + 0.4), tip.y - size * Math.sin(ang + 0.4))
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  const dot = (p: V, color: string, r = 7) => {
    const q = P(p)
    items.push({
      d: q.d - 0.02 * L,
      draw: () => {
        ctx.beginPath()
        ctx.arc(q.x, q.y, r, 0, Math.PI * 2)
        ctx.fillStyle = color
        ctx.fill()
      },
    })
  }
  const coords = (p: V) => `(${p.map((c) => fmtNum(Math.round(c * 100) / 100, 0.01)).join(', ')})`

  const named = new Map<string, V>()
  for (const o of v.objs) {
    let s: Shape3
    try {
      s = parseObj(o.src, named)
    } catch {
      continue
    }
    if (s.k === 'point' && s.name) named.set(s.name, s.p)
    if (o.hidden) continue
    const c = o.color
    if (s.k === 'point') {
      // dashed helpers down to the floor show where the point is
      const foot: V = [s.p[0], s.p[1], 0]
      line(s.p, foot, '#94a3b8', 1.6, [6, 6], 8)
      line(foot, [s.p[0], 0, 0], '#94a3b8', 1.6, [6, 6], 8)
      line(foot, [0, s.p[1], 0], '#94a3b8', 1.6, [6, 6], 8)
      dot(s.p, c)
      label(s.p, `${s.name}${coords(s.p)}`, c, 22, 16, -18)
    } else if (s.k === 'seg') {
      let a = s.a
      let b = s.b
      if (s.infinite) {
        const d = sub(s.b, s.a)
        const len = Math.hypot(...d) || 1
        const u: V = [d[0] / len, d[1] / len, d[2] / len]
        a = [s.a[0] - u[0] * L * 2, s.a[1] - u[1] * L * 2, s.a[2] - u[2] * L * 2]
        b = [s.a[0] + u[0] * L * 2, s.a[1] + u[1] * L * 2, s.a[2] + u[2] * L * 2]
      }
      line(a, b, c, 4, [], 48)
      if (s.arrow) {
        const from = lerp(a, b, 0.9)
        items.push({ d: P(b).d - 0.02 * L, draw: () => head(P(from), P(b), c, 22) })
        label(b, s.name || coords(sub(s.b, s.a)), c, 22, 14, -18)
      } else if (!s.infinite) {
        dot(a, c, 5)
        dot(b, c, 5)
      }
      if (s.infinite && s.name) label(s.b, s.name, c, 22)
    } else if (s.k === 'poly') {
      face(s.pts, c, 0.35, c)
      s.pts.forEach((p) => dot(p, c, 5))
    } else if (s.k === 'plane') {
      // the plane is tiled over the two axes it is least steep against, then cut to the box
      const n = s.n
      const m = (Math.abs(n[2]) >= Math.abs(n[0]) && Math.abs(n[2]) >= Math.abs(n[1]) ? 2 : Math.abs(n[1]) >= Math.abs(n[0]) ? 1 : 0) as 0 | 1 | 2
      const [i, j] = ([0, 1, 2] as const).filter((q) => q !== m)
      const at = (u: number, t: number): V => {
        const p: V = [0, 0, 0]
        p[i] = u
        p[j] = t
        p[m] = (s.d - n[i] * u - n[j] * t) / n[m]
        return p
      }
      const N = 12
      const t = (k: number) => -L + (2 * L * k) / N
      for (let a = 0; a < N; a++)
        for (let b = 0; b < N; b++) {
          let q: V[] = [at(t(a), t(b)), at(t(a + 1), t(b)), at(t(a + 1), t(b + 1)), at(t(a), t(b + 1))]
          q = clip(clip(q, m, 1, L), m, -1, L)
          face(q, c, 0.4)
        }
    } else if (s.k === 'surf') {
      const N = 36
      const t = (k: number) => -L + (2 * L * k) / N
      const z: number[][] = []
      for (let a = 0; a <= N; a++) z.push(Array.from({ length: N + 1 }, (_, b) => s.f(t(a), t(b))))
      for (let a = 0; a < N; a++)
        for (let b = 0; b < N; b++) {
          let q: V[] = [[t(a), t(b), z[a][b]], [t(a + 1), t(b), z[a + 1][b]], [t(a + 1), t(b + 1), z[a + 1][b + 1]], [t(a), t(b + 1), z[a][b + 1]]]
          if (!q.every((p) => Number.isFinite(p[2]) && Math.abs(p[2]) < L * 4)) continue
          q = clip(clip(q, 2, 1, L), 2, -1, L)
          face(q, c, 0.62)
        }
    } else if (s.k === 'sphere') {
      const NA = 24
      const NB = 14
      const at = (a: number, b: number): V => {
        const th = (2 * Math.PI * a) / NA
        const ph = -Math.PI / 2 + (Math.PI * b) / NB
        return [s.c[0] + s.r * Math.cos(ph) * Math.cos(th), s.c[1] + s.r * Math.cos(ph) * Math.sin(th), s.c[2] + s.r * Math.sin(ph)]
      }
      for (let a = 0; a < NA; a++) for (let b = 0; b < NB; b++) face([at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1)], c, 0.4)
      dot(s.c, c, 5)
    } else if (s.k === 'box') {
      const [x, y, z] = s.c
      const [a, b, d] = [s.s[0] / 2, s.s[1] / 2, s.s[2] / 2]
      const k = (i: number, j: number, m: number): V => [x + i * a, y + j * b, z + m * d]
      for (const e of [-1, 1]) {
        face([k(e, -1, -1), k(e, 1, -1), k(e, 1, 1), k(e, -1, 1)], c, 0.35, c)
        face([k(-1, e, -1), k(1, e, -1), k(1, e, 1), k(-1, e, 1)], c, 0.35, c)
        face([k(-1, -1, e), k(1, -1, e), k(1, 1, e), k(-1, 1, e)], c, 0.35, c)
      }
    } else if (s.k === 'round') {
      const N = 36
      const ring = (a: number, z: number, r: number): V => [s.c[0] + r * Math.cos((2 * Math.PI * a) / N), s.c[1] + r * Math.sin((2 * Math.PI * a) / N), s.c[2] + z]
      const top = s.cone ? 0 : s.r
      for (let a = 0; a < N; a++) {
        if (s.cone) face([ring(a, 0, s.r), ring(a + 1, 0, s.r), ring(a, s.h, 0)], c, 0.45)
        else face([ring(a, 0, s.r), ring(a + 1, 0, s.r), ring(a + 1, s.h, top), ring(a, s.h, top)], c, 0.45)
        line(ring(a, 0, s.r), ring(a + 1, 0, s.r), c, 2.5, [], 1)
        if (!s.cone) line(ring(a, s.h, s.r), ring(a + 1, s.h, s.r), c, 2.5, [], 1)
      }
      face(Array.from({ length: N }, (_, a) => ring(a, 0, s.r)), c, 0.2)
    } else {
      const N = 400
      let prev = s.f(s.t0)
      for (let i = 1; i <= N; i++) {
        const next = s.f(s.t0 + ((s.t1 - s.t0) * i) / N)
        if ([...prev, ...next].every((q) => Number.isFinite(q) && Math.abs(q) <= L * 1.5)) line(prev, next, c, 4, [], 1)
        prev = next
      }
    }
  }

  items.sort((a, b) => b.d - a.d)
  for (const it of items) it.draw()
  ctx.restore()
}
