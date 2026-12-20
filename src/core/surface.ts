import { hitAlong } from './geometry'
import { History, makeDelOp } from './history'
import { drawBackground, drawStroke, drawStrokes, polygonPath } from './render'
import { strokePolygon } from './geometry'
import type { Background, Page, Stroke, Tool } from './types'
import { PAGE_H, PAGE_W, uid } from './types'

export interface ToolState {
  tool: Tool
  color: string
  /** line width (pen/highlighter) or eraser radius*2, in logical px */
  size: number
}

export interface SurfaceOptions {
  getTool(): ToolState
  /** draw with a finger even after a stylus was seen */
  allowTouch(): boolean
  /** something on the page changed (stroke added/removed/background) */
  onChange(): void
  /** this surface was touched: it becomes the target of undo/redo/clear */
  onFocus(s: Surface): void
  onHistory(): void
}

/**
 * One drawing page on screen: a background+strokes canvas and a live canvas for
 * the stroke being drawn. Strokes are stored in logical page units, so the page
 * looks the same at any screen size and exports crisply.
 */
export class Surface {
  readonly el: HTMLDivElement
  private readonly frame: HTMLDivElement
  private readonly base: HTMLCanvasElement
  private readonly live: HTMLCanvasElement
  private readonly baseCtx: CanvasRenderingContext2D
  private readonly liveCtx: CanvasRenderingContext2D
  private page: Page | null = null
  private hist: History | null = null
  private ro: ResizeObserver
  private penSeen = false
  private activeId: number | null = null
  private current: Stroke | null = null
  private erasing: { last: [number, number]; removed: Stroke[]; orig: Stroke[] } | null = null
  private cssW = 0
  private cssH = 0
  private scale = 1
  focused = false

  constructor(private readonly opts: SurfaceOptions) {
    this.el = document.createElement('div')
    this.el.className = 'surface'
    this.frame = document.createElement('div')
    this.frame.className = 'surface__frame'
    this.base = document.createElement('canvas')
    this.live = document.createElement('canvas')
    this.base.className = 'surface__base'
    this.live.className = 'surface__live'
    this.frame.append(this.base, this.live)
    this.el.append(this.frame)
    this.baseCtx = this.base.getContext('2d')!
    this.liveCtx = this.live.getContext('2d')!

    this.live.addEventListener('pointerdown', (e) => this.down(e))
    this.live.addEventListener('pointermove', (e) => this.move(e))
    this.live.addEventListener('pointerup', (e) => this.up(e))
    this.live.addEventListener('pointercancel', (e) => this.up(e))
    this.live.addEventListener('pointerleave', () => this.clearLive())
    this.live.addEventListener('contextmenu', (e) => e.preventDefault())

    this.ro = new ResizeObserver(() => this.refit())
    this.ro.observe(this.el)
  }

  destroy(): void {
    this.ro.disconnect()
  }

  /** The positioned box that holds the page; a site iframe can be put inside it. */
  get frameEl(): HTMLElement {
    return this.frame
  }

  get currentPage(): Page | null {
    return this.page
  }

  get history(): History | null {
    return this.hist
  }

  /** Let clicks and scrolls reach whatever is under the ink (a framed site page). */
  setPassThrough(on: boolean): void {
    this.el.classList.toggle('is-passthrough', on)
  }

  setFocused(f: boolean): void {
    this.focused = f
    this.el.classList.toggle('is-active', f)
  }

  setPage(page: Page | null, hist: History | null): void {
    this.cancelGesture()
    this.page = page
    this.hist = hist
    this.render()
  }

  /** Fit the 16:9 page inside the available area (letterboxed). */
  refit(): void {
    const w = this.el.clientWidth
    const h = this.el.clientHeight
    if (w < 8 || h < 8) return
    const k = Math.min(w / PAGE_W, h / PAGE_H)
    const cssW = Math.floor(PAGE_W * k)
    const cssH = Math.floor(PAGE_H * k)
    if (cssW === this.cssW && cssH === this.cssH) return
    this.cssW = cssW
    this.cssH = cssH
    this.scale = cssW / PAGE_W
    this.frame.style.width = `${cssW}px`
    this.frame.style.height = `${cssH}px`
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    for (const c of [this.base, this.live]) {
      c.width = Math.round(cssW * dpr)
      c.height = Math.round(cssH * dpr)
      c.style.width = `${cssW}px`
      c.style.height = `${cssH}px`
    }
    this.render()
  }

  render(): void {
    const ctx = this.baseCtx
    const k = this.base.width / PAGE_W
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.base.width, this.base.height)
    ctx.setTransform(k, 0, 0, k, 0, 0)
    if (!this.page) return
    drawBackground(ctx, this.page.bg)
    drawStrokes(ctx, this.page.strokes)
  }

  // ---- editing -----------------------------------------------------------

  undo(): void {
    if (!this.page || !this.hist) return
    if (this.hist.undo(this.page)) this.changed()
  }

  redo(): void {
    if (!this.page || !this.hist) return
    if (this.hist.redo(this.page)) this.changed()
  }

  clearPage(): void {
    if (!this.page || !this.hist || this.page.strokes.length === 0) return
    const op = makeDelOp(this.page, [...this.page.strokes])
    this.page.strokes = []
    this.hist.push(op)
    this.changed()
  }

  setBackground(bg: Background): void {
    if (!this.page || !this.hist || this.page.bg === bg) return
    this.hist.push({ t: 'bg', from: this.page.bg, to: bg })
    this.page.bg = bg
    this.changed()
  }

  private changed(): void {
    this.render()
    this.opts.onChange()
    this.opts.onHistory()
  }

  // ---- pointer input -----------------------------------------------------

  private toLogical(e: PointerEvent): [number, number] {
    const r = this.live.getBoundingClientRect()
    return [((e.clientX - r.left) * PAGE_W) / r.width, ((e.clientY - r.top) * PAGE_H) / r.height]
  }

  private cancelGesture(): void {
    this.current = null
    this.erasing = null
    this.activeId = null
    this.clearLive()
  }

  private clearLive(): void {
    this.liveCtx.setTransform(1, 0, 0, 1, 0, 0)
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height)
  }

  private down(e: PointerEvent): void {
    if (!this.page || !this.hist) return
    if (e.pointerType === 'pen') this.penSeen = true
    if (e.pointerType === 'touch' && this.penSeen && !this.opts.allowTouch()) return // palm rejection
    if (e.pointerType === 'mouse' && e.button !== 0) return
    if (this.activeId !== null) return // already drawing with another pointer
    e.preventDefault()
    this.opts.onFocus(this)
    this.live.setPointerCapture(e.pointerId)
    this.activeId = e.pointerId

    const ts = this.opts.getTool()
    const barrelEraser = e.pointerType === 'pen' && (e.buttons & 32) !== 0
    const tool: Tool = barrelEraser ? 'eraser' : ts.tool
    const [x, y] = this.toLogical(e)

    if (tool === 'eraser') {
      this.erasing = { last: [x, y], removed: [], orig: [...this.page.strokes] }
      this.eraseTo(x, y, x, y)
      return
    }
    const p = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5
    this.current = {
      id: uid(),
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: ts.color,
      size: ts.size,
      pts: [x, y, p],
      pen: e.pointerType === 'pen',
    }
    this.drawLive()
  }

  private move(e: PointerEvent): void {
    if (e.pointerId !== this.activeId) {
      this.hover(e)
      return
    }
    const batch = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const events = batch.length ? batch : [e]
    for (const ev of events) {
      const [x, y] = this.toLogical(ev)
      if (this.erasing) {
        const [lx, ly] = this.erasing.last
        this.eraseTo(lx, ly, x, y)
        this.erasing.last = [x, y]
      } else if (this.current) {
        const pts = this.current.pts
        const n = pts.length
        if (Math.hypot(x - pts[n - 3], y - pts[n - 2]) < 0.8) continue
        pts.push(x, y, e.pointerType === 'pen' ? ev.pressure || 0.5 : 0.5)
      }
    }
    if (this.current) this.drawLive()
  }

  private up(e: PointerEvent): void {
    if (e.pointerId !== this.activeId) return
    this.activeId = null
    try {
      this.live.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }
    if (this.erasing) {
      const { removed, orig } = this.erasing
      this.erasing = null
      this.clearLive()
      if (removed.length && this.page && this.hist) {
        // They were already taken off the page while dragging; record one undo step.
        const ids = new Set(removed.map((r) => r.id))
        const ss: Stroke[] = []
        const at: number[] = []
        orig.forEach((st, i) => {
          if (ids.has(st.id)) {
            ss.push(st)
            at.push(i)
          }
        })
        this.hist.push({ t: 'del', ss, at })
        this.opts.onChange()
        this.opts.onHistory()
      }
      return
    }
    const s = this.current
    this.current = null
    this.clearLive()
    if (!s || !this.page || !this.hist) return
    this.page.strokes.push(s)
    this.hist.push({ t: 'add', ss: [s] })
    const ctx = this.baseCtx
    const k = this.base.width / PAGE_W
    ctx.setTransform(k, 0, 0, k, 0, 0)
    drawStroke(ctx, s)
    this.opts.onChange()
    this.opts.onHistory()
  }

  private hover(e: PointerEvent): void {
    if (this.activeId !== null) return
    const ts = this.opts.getTool()
    if (ts.tool !== 'eraser' || e.pointerType === 'touch') {
      this.clearLive()
      return
    }
    const [x, y] = this.toLogical(e)
    this.clearLive()
    const ctx = this.liveCtx
    const k = this.live.width / PAGE_W
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.beginPath()
    ctx.arc(x, y, ts.size / 2, 0, Math.PI * 2)
    ctx.lineWidth = 2 / this.scale
    ctx.strokeStyle = '#4f46e5'
    ctx.stroke()
  }

  private drawLive(): void {
    const s = this.current
    if (!s) return
    this.clearLive()
    const ctx = this.liveCtx
    const k = this.live.width / PAGE_W
    ctx.setTransform(k, 0, 0, k, 0, 0)
    ctx.fillStyle = s.color
    if (s.tool === 'highlighter') ctx.globalAlpha = 0.35
    ctx.fill(polygonPath(strokePolygon(s, false)))
    ctx.globalAlpha = 1
  }

  private eraseTo(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.page || !this.erasing) return
    const r = this.opts.getTool().size / 2
    const hit = hitAlong(this.page.strokes, x0, y0, x1, y1, r)
    if (hit.length === 0) return
    const ids = new Set(hit.map((h) => h.id))
    this.erasing.removed.push(...hit)
    this.page.strokes = this.page.strokes.filter((s) => !ids.has(s.id))
    this.render()
  }
}
