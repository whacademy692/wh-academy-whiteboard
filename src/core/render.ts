import type { BgDot, BgLine, BgShape } from './bgshape'
import { fontCss } from './fonts'
import { drawRuns } from './richtext'
import { strokePolygon } from './geometry'
import { draw3D } from './three'
import { planeShape } from './plane'
import type { Background, PlaneOpts, ShapeMeta, Stroke, View3D } from './types'

export { TEXT_FONT } from './fonts'

export const HIGHLIGHT_ALPHA = 0.35

export const BG_COLOR: Record<Background, string> = {
  none: 'transparent',
  white: '#ffffff',
  black: '#14181c',
  math: '#ffffff',
  english4: '#ffffff',
  urdu: '#fffdf6',
  lined: '#ffffff',
  dots: '#ffffff',
  axes: '#ffffff',
  plane2d: '#ffffff',
  argand: '#ffffff',
  plane3d: '#ffffff',
}

export type { BgDot, BgLine, BgShape, BgText } from './bgshape'

const GRID = '#d3dcec'
const GRID_MAJOR = '#aebbd3'

/** Straight lines, dots and texts of a page background of w x h logical px. */
export function backgroundShape(bg: Background, w: number, h: number, plane?: PlaneOpts): BgShape {
  if (bg === 'plane2d' || bg === 'argand' || bg === 'plane3d' || bg === 'axes') {
    return planeShape(bg === 'axes' ? 'plane2d' : bg, w, h, plane)
  }
  const lines: BgLine[] = []
  const dots: BgDot[] = []
  const hl = (y: number, color: string, width: number, x0 = 0, x1 = w, dash?: number[]) =>
    lines.push({ x0, y0: y, x1, y1: y, color, width, dash })
  const vl = (x: number, color: string, width: number, y0 = 0, y1 = h) =>
    lines.push({ x0: x, y0, x1: x, y1, color, width })

  switch (bg) {
    case 'math': {
      for (let x = 0; x <= w; x += 40) vl(x, x % 200 === 0 ? GRID_MAJOR : GRID, x % 200 === 0 ? 1.6 : 1)
      for (let y = 0; y <= h; y += 40) hl(y, y % 200 === 0 ? GRID_MAJOR : GRID, y % 200 === 0 ? 1.6 : 1)
      break
    }
    case 'english4': {
      // four-line handwriting sets: top, dashed mid, red base, bottom
      for (let y0 = 10; y0 + 120 <= h; y0 += 140) {
        hl(y0, '#9db4de', 1.4)
        hl(y0 + 38, '#9db4de', 1.2, 0, w, [10, 8])
        hl(y0 + 76, '#e07a7a', 1.8)
        hl(y0 + 114, '#9db4de', 1.4)
      }
      break
    }
    case 'urdu': {
      for (let y = 90; y < h; y += 66) hl(y, '#9db4de', 1.4)
      vl(w - 120, '#e07a7a', 1.8)
      break
    }
    case 'lined': {
      for (let y = 90; y < h; y += 60) hl(y, '#9db4de', 1.4)
      vl(130, '#e07a7a', 1.8)
      break
    }
    case 'dots': {
      for (let x = 40; x < w; x += 40)
        for (let y = 40; y < h; y += 40) dots.push({ x, y, r: 2, color: '#9aa7bd' })
      break
    }
    default:
      break
  }
  return { lines, dots, texts: [] }
}

export function drawBackground(ctx: CanvasRenderingContext2D, bg: Background, w: number, h: number, plane?: PlaneOpts, three?: View3D): void {
  ctx.save()
  if (bg === 'none') {
    ctx.restore()
    return
  }
  if (bg === 'plane3d') {
    draw3D(ctx, w, h, three, plane)
    ctx.restore()
    return
  }
  ctx.fillStyle = BG_COLOR[bg]
  ctx.fillRect(0, 0, w, h)
  const shape = backgroundShape(bg, w, h, plane)
  ctx.lineCap = 'butt'
  for (const l of shape.lines) {
    ctx.beginPath()
    ctx.strokeStyle = l.color
    ctx.lineWidth = l.width
    ctx.setLineDash(l.dash ?? [])
    ctx.moveTo(l.x0, l.y0)
    ctx.lineTo(l.x1, l.y1)
    ctx.stroke()
  }
  ctx.setLineDash([])
  for (const d of shape.dots) {
    ctx.beginPath()
    ctx.fillStyle = d.color
    ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2)
    ctx.fill()
  }
  for (const t of shape.texts) {
    ctx.font = `${t.italic ? 'italic ' : ''}${t.bold ? '700 ' : ''}${t.size}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
    ctx.fillStyle = t.color
    ctx.textAlign = t.align
    ctx.textBaseline = t.base
    ctx.fillText(t.text, t.x, t.y)
  }
  ctx.restore()
}

const pathCache = new WeakMap<Stroke, Path2D>()

export function polygonPath(poly: number[][]): Path2D {
  const p = new Path2D()
  const n = poly.length
  if (n === 0) return p
  if (n < 3) {
    p.arc(poly[0][0], poly[0][1], 1, 0, Math.PI * 2)
    return p
  }
  p.moveTo(poly[0][0], poly[0][1])
  for (let i = 1; i < n - 1; i++) {
    const mx = (poly[i][0] + poly[i + 1][0]) / 2
    const my = (poly[i][1] + poly[i + 1][1]) / 2
    p.quadraticCurveTo(poly[i][0], poly[i][1], mx, my)
  }
  p.closePath()
  return p
}

export function strokePath(s: Stroke): Path2D {
  let p = pathCache.get(s)
  if (!p) {
    p = polygonPath(strokePolygon(s))
    pathCache.set(s, p)
  }
  return p
}

export const SHAPE_FILL_ALPHA = 0.16

/** Dash pattern of a dashed outline for a pen of this width. */
export function dashFor(size: number): number[] {
  return [Math.max(8, size * 3), Math.max(7, size * 2.2)]
}

function shapePathObj(path: { p: number[]; c: boolean }): Path2D {
  const p2 = new Path2D()
  const q = path.p
  if (q.length < 2) return p2
  p2.moveTo(q[0], q[1])
  for (let i = 2; i + 1 < q.length; i += 2) p2.lineTo(q[i], q[i + 1])
  if (path.c) p2.closePath()
  return p2
}

const shapeCache = new WeakMap<ShapeMeta, Path2D[]>()

function shapePaths(m: ShapeMeta): Path2D[] {
  let v = shapeCache.get(m)
  if (!v) {
    v = m.paths.map(shapePathObj)
    shapeCache.set(m, v)
  }
  return v
}

export const HL_ALPHA = 0.38

export function drawShape(ctx: CanvasRenderingContext2D, color: string, size: number, m: ShapeMeta): void {
  const paths = shapePaths(m)
  ctx.save()
  ctx.lineWidth = size
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = color
  m.paths.forEach((sp, i) => {
    if (m.hl) {
      ctx.save()
      ctx.globalAlpha = HL_ALPHA
      ctx.fillStyle = color
      ctx.fill(paths[i])
      ctx.restore()
      return
    }
    if (m.solid && sp.c) {
      ctx.fillStyle = color
      ctx.fill(paths[i])
    } else if (m.fill && sp.c && !sp.d) {
      ctx.save()
      ctx.globalAlpha = SHAPE_FILL_ALPHA
      ctx.fillStyle = color
      ctx.fill(paths[i])
      ctx.restore()
    }
    ctx.setLineDash(sp.d ? dashFor(size) : [])
    ctx.stroke(paths[i])
  })
  ctx.restore()
}


/** Draw a text label whose left/top corner is at the stroke's first point. */
export function drawText(ctx: CanvasRenderingContext2D, s: Stroke): void {
  const t = s.text
  if (!t) return
  ctx.save()
  ctx.font = fontCss(t, t.fs)
  ctx.fillStyle = s.color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  if (t.rich) {
    drawRuns(ctx, t.rich, t.ff, t.fs, s.pts[0], s.pts[1])
    ctx.restore()
    return
  }
  ctx.fillText(t.s, s.pts[0], s.pts[1])
  if (t.u) ctx.fillRect(s.pts[0], s.pts[1] + t.fs * 1.06, ctx.measureText(t.s).width, Math.max(1.5, t.fs / 14))
  ctx.restore()
}

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke): void {
  if (s.text) {
    drawText(ctx, s)
    return
  }
  if (s.shape) {
    drawShape(ctx, s.color, s.size, s.shape)
    return
  }
  ctx.save()
  ctx.fillStyle = s.color
  if (s.tool === 'highlighter') ctx.globalAlpha = HIGHLIGHT_ALPHA
  ctx.fill(strokePath(s))
  ctx.restore()
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[]): void {
  for (const s of strokes) drawStroke(ctx, s)
}
