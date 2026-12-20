import { strokePolygon } from './geometry'
import type { Background, Stroke } from './types'
import { PAGE_H, PAGE_W } from './types'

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
}

/** Straight lines of a background, in logical px. Shared by canvas and PDF drawing. */
export interface BgLine {
  x0: number
  y0: number
  x1: number
  y1: number
  color: string
  width: number
  dash?: number[]
}
export interface BgDot {
  x: number
  y: number
  r: number
  color: string
}
export interface BgShape {
  lines: BgLine[]
  dots: BgDot[]
}

const GRID = '#d3dcec'
const GRID_MAJOR = '#aebbd3'

export function backgroundShape(bg: Background): BgShape {
  const lines: BgLine[] = []
  const dots: BgDot[] = []
  const h = (y: number, color: string, width: number, x0 = 0, x1 = PAGE_W, dash?: number[]) =>
    lines.push({ x0, y0: y, x1, y1: y, color, width, dash })
  const v = (x: number, color: string, width: number, y0 = 0, y1 = PAGE_H) =>
    lines.push({ x0: x, y0, x1: x, y1, color, width })

  switch (bg) {
    case 'math': {
      for (let x = 0; x <= PAGE_W; x += 40) v(x, x % 200 === 0 ? GRID_MAJOR : GRID, x % 200 === 0 ? 1.6 : 1)
      for (let y = 0; y <= PAGE_H; y += 40) h(y, y % 200 === 0 ? GRID_MAJOR : GRID, y % 200 === 0 ? 1.6 : 1)
      break
    }
    case 'english4': {
      // four-line handwriting sets: top, dashed mid, red base, bottom
      for (let y0 = 10; y0 + 120 <= PAGE_H; y0 += 140) {
        h(y0, '#9db4de', 1.4)
        h(y0 + 38, '#9db4de', 1.2, 0, PAGE_W, [10, 8])
        h(y0 + 76, '#e07a7a', 1.8)
        h(y0 + 114, '#9db4de', 1.4)
      }
      break
    }
    case 'urdu': {
      for (let y = 90; y < PAGE_H; y += 66) h(y, '#9db4de', 1.4)
      v(PAGE_W - 120, '#e07a7a', 1.8)
      break
    }
    case 'lined': {
      for (let y = 90; y < PAGE_H; y += 60) h(y, '#9db4de', 1.4)
      v(130, '#e07a7a', 1.8)
      break
    }
    case 'dots': {
      for (let x = 40; x < PAGE_W; x += 40)
        for (let y = 40; y < PAGE_H; y += 40) dots.push({ x, y, r: 2, color: '#9aa7bd' })
      break
    }
    case 'axes': {
      const cx = PAGE_W / 2
      const cy = PAGE_H / 2
      for (let x = cx % 40; x <= PAGE_W; x += 40) v(x, GRID, 1)
      for (let y = cy % 40; y <= PAGE_H; y += 40) h(y, GRID, 1)
      h(cy, '#1f2937', 2.4)
      v(cx, '#1f2937', 2.4)
      for (let x = cx % 80; x <= PAGE_W; x += 80) {
        if (Math.abs(x - cx) < 1) continue
        lines.push({ x0: x, y0: cy - 7, x1: x, y1: cy + 7, color: '#1f2937', width: 2 })
      }
      for (let y = cy % 80; y <= PAGE_H; y += 80) {
        if (Math.abs(y - cy) < 1) continue
        lines.push({ x0: cx - 7, y0: y, x1: cx + 7, y1: y, color: '#1f2937', width: 2 })
      }
      // arrow heads
      lines.push({ x0: PAGE_W - 22, y0: cy - 9, x1: PAGE_W - 4, y1: cy, color: '#1f2937', width: 2.4 })
      lines.push({ x0: PAGE_W - 22, y0: cy + 9, x1: PAGE_W - 4, y1: cy, color: '#1f2937', width: 2.4 })
      lines.push({ x0: cx - 9, y0: 22, x1: cx, y1: 4, color: '#1f2937', width: 2.4 })
      lines.push({ x0: cx + 9, y0: 22, x1: cx, y1: 4, color: '#1f2937', width: 2.4 })
      break
    }
    default:
      break
  }
  return { lines, dots }
}

export function drawBackground(ctx: CanvasRenderingContext2D, bg: Background): void {
  ctx.save()
  if (bg === 'none') {
    ctx.restore()
    return
  }
  ctx.fillStyle = BG_COLOR[bg]
  ctx.fillRect(0, 0, PAGE_W, PAGE_H)
  const shape = backgroundShape(bg)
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

export function drawStroke(ctx: CanvasRenderingContext2D, s: Stroke): void {
  ctx.save()
  ctx.fillStyle = s.color
  if (s.tool === 'highlighter') ctx.globalAlpha = HIGHLIGHT_ALPHA
  ctx.fill(strokePath(s))
  ctx.restore()
}

export function drawStrokes(ctx: CanvasRenderingContext2D, strokes: readonly Stroke[]): void {
  for (const s of strokes) drawStroke(ctx, s)
}
