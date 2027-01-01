import { boundsOf, copyStrokes, rubStroke, transformStroke } from './edit'
import { fontCss, type FontStyle } from './fonts'
import { hitAlong, strokeHit, strokePolygon, textWidth } from './geometry'
import { fillRuns, parseRuns, type Run } from './richtext'
import { defaultView } from './three'
import { History, makeDelOp, type Op } from './history'
import { IDENTITY, inkXf, rebaseStrokes, sameXf, type InkXf } from './inkxf'
import { PPU_DEFAULT, PPU_MAX, PPU_MIN, fmtNum, niceStep, resolvePlane } from './plane'
import { drawBackground, drawShape, drawStroke, drawStrokes, polygonPath } from './render'
import { buildShape, shapeBigEnough } from './shapes'
import { brandOn } from './brandstate'
import { drawBrand } from './brand'
import { isDark, isPlane, pageSize, screenPageSize, uid } from './types'
import type { Background, Orient, Page, ShapeKind, ShapeMeta, Stroke, Tool } from './types'

export interface ToolState {
  tool: Tool
  color: string
  /** line width (pen/highlighter/shape), eraser diameter or text size, in screen px at the start */
  size: number
  shape: ShapeKind
  fill: boolean
  /** point tool: write the letter (A, B, C...) and/or the coordinates next to the point */
  pointLabel: boolean
  pointCoords: boolean
  /** eraser: rub out only the part under it (else the whole item) */
  rub: boolean
  /** style of new text labels */
  font: FontStyle
}

export type FitMode = 'page' | 'width' | 'free'

export interface SurfaceOptions {
  getTool(): ToolState
  /** draw with a finger even after a stylus was seen */
  allowTouch(): boolean
  /** something on the page changed (stroke added/removed/background) */
  onChange(): void
  /** this surface was touched: it becomes the target of undo/redo/clear */
  onFocus(s: Surface): void
  onHistory(): void
  /** the selection of the select tool changed */
  onSelect?(): void
  /** the zoom or position changed */
  onView?(): void
  /** this surface never zooms (exercise screens, side window): always fits the page */
  viewLocked?: boolean
}

const MIN_ZOOM = 0.4
const MAX_ZOOM = 8

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Copy and paste work across pages and boards while the board is open. */
let clipboard: Stroke[] = []
let pasteShift = 0

interface SelDrag {
  mode: 'move' | 'scale' | 'box'
  x0: number
  y0: number
  x: number
  y: number
  before: Stroke[]
  picked: Stroke[]
  ax: number
  ay: number
}

/**
 * One drawing page on screen. Two canvases fill the area: one with the background and
 * the finished strokes, one for the stroke being drawn. A small "camera" (scale and
 * offset) maps page units to screen pixels, so zooming and panning stay sharp at any
 * level. On a graph page the zoom works on the axes instead (like GeoGebra): the grid
 * and numbers are redrawn for the new scale and the ink stays on its coordinates.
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
  private activeType = ''
  private sel = new Set<string>()
  private selDrag: SelDrag | null = null
  private orbit: { sx: number; sy: number; yaw: number; pitch: number; px: number; py: number; pan: boolean } | null = null
  private current: Stroke | null = null
  private shapeDrag: { x0: number; y0: number; x1: number; y1: number } | null = null
  private panDrag: { sx: number; sy: number; tx: number; ty: number; ox: number; oy: number } | null = null
  private erasing: { last: [number, number]; removed: Stroke[]; orig: Stroke[] } | null = null
  private touches = new Map<number, { x: number; y: number }>()
  private gesture: {
    d0: number
    s0: number
    mx0: number
    my0: number
    tx0: number
    ty0: number
    ppu0: number
    ox0: number
    oy0: number
  } | null = null
  private editor: { input: HTMLDivElement; box: HTMLDivElement; base: Omit<Run, 't'>; x: number; y: number; from: number[]; fs: number; color: string; done: boolean; dragging: boolean; font: FontStyle; old?: Stroke } | null = null
  private cssW = 0
  private cssH = 0
  private dpr = 1
  /** page units -> css px: x = tx + s * pageX */
  private s = 1
  private tx = 0
  private ty = 0
  private fit: FitMode = 'page'
  private raf = 0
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
    this.el.append(this.frame, this.base, this.live)
    this.baseCtx = this.base.getContext('2d')!
    this.liveCtx = this.live.getContext('2d')!

    this.live.addEventListener('pointerdown', (e) => this.down(e))
    this.live.addEventListener('pointermove', (e) => this.move(e))
    this.live.addEventListener('pointerup', (e) => this.up(e))
    this.live.addEventListener('pointercancel', (e) => this.up(e))
    this.live.addEventListener('pointerleave', () => {
      if (this.activeId === null) this.clearLive()
    })
    this.live.addEventListener('contextmenu', (e) => e.preventDefault())
    this.live.addEventListener('dblclick', (e) => this.dblclick(e))
    this.live.addEventListener('wheel', (e) => this.wheel(e), { passive: false })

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
    if (on) this.commitText()
  }

  setFocused(f: boolean): void {
    this.focused = f
    this.el.classList.toggle('is-active', f)
  }

  setPage(page: Page | null, hist: History | null): void {
    this.cancelGesture()
    this.commitText()
    if (this.page !== page) this.sel.clear()
    this.page = page
    this.hist = hist
    if (this.fit === 'free') this.fit = 'page'
    this.applyView()
    this.render()
    this.opts.onView?.()
  }

  // ---- view (zoom and position) -------------------------------------------

  private pgSize(): { w: number; h: number } {
    return this.page ? pageSize(this.page) : pageSize({})
  }

  /** On a graph page zoom and move work on the axes, not on the sheet. */
  get isPlanePage(): boolean {
    return !!this.page && isPlane(this.page.bg)
  }

  get is3D(): boolean {
    return this.page?.bg === 'plane3d'
  }

  private view3D() {
    const pg = this.page!
    return pg.three ?? (pg.three = defaultView())
  }

  private zoom3D(f: number): void {
    const v = this.view3D()
    v.zoom = clamp(v.zoom * f, 0.02, 50)
    this.planeChanged()
  }

  private xf(): InkXf {
    return this.page ? inkXf(this.page) : IDENTITY
  }

  private fitScale(): number {
    const { w, h } = this.pgSize()
    return Math.min(this.cssW / w, this.cssH / h)
  }

  /** Zoom as a percentage ("fit the whole page" = 100; on graphs the axes scale). */
  get zoomPercent(): number {
    if (this.is3D && this.page) return Math.round((this.page.three?.zoom ?? 1) * 100)
    if (this.isPlanePage && this.page) {
      return Math.round((resolvePlane(this.page.bg, this.page.plane).ppu / PPU_DEFAULT) * 100)
    }
    const f = this.fitScale()
    return f > 0 ? Math.round((this.s / f) * 100) : 100
  }

  get fitMode(): FitMode {
    return this.fit
  }

  private clampView(): void {
    const { w, h } = this.pgSize()
    const cw = w * this.s
    const ch = h * this.s
    const M = 48
    this.tx = cw <= this.cssW ? (this.cssW - cw) / 2 : Math.min(M, Math.max(this.cssW - cw - M, this.tx))
    this.ty = ch <= this.cssH ? (this.cssH - ch) / 2 : Math.min(M, Math.max(this.cssH - ch - M, this.ty))
  }

  private applyView(): void {
    if (this.cssW < 8 || this.cssH < 8) return
    const { w } = this.pgSize()
    if (this.opts.viewLocked || this.isPlanePage) this.fit = 'page'
    if (this.fit === 'page') {
      this.s = this.fitScale()
      this.tx = 0
      this.ty = 0
    } else if (this.fit === 'width') {
      this.s = this.cssW / w
      this.tx = 0
    }
    this.clampView()
    this.placeFrame()
  }

  private placeFrame(): void {
    const { w, h } = this.pgSize()
    this.frame.style.left = `${this.tx}px`
    this.frame.style.top = `${this.ty}px`
    this.frame.style.width = `${w * this.s}px`
    this.frame.style.height = `${h * this.s}px`
  }

  /** Whole page in view (on a graph: axes back to the start scale and place). */
  fitPage(): void {
    if (this.opts.viewLocked) return
    if (this.is3D) {
      const v = this.view3D()
      const d = defaultView()
      v.yaw = d.yaw
      v.pitch = d.pitch
      v.zoom = d.zoom
      delete v.px
      delete v.py
      this.planeChanged()
      return
    }
    if (this.isPlanePage && this.page) {
      const o = this.page.plane
      if (o) {
        delete o.ppu
        delete o.ox
        delete o.oy
      }
      this.planeChanged()
      return
    }
    this.fit = 'page'
    this.applyView()
    this.render()
    this.opts.onView?.()
  }

  fitWidth(): void {
    if (this.opts.viewLocked || this.isPlanePage) return
    this.fit = 'width'
    this.ty = 0
    this.applyView()
    this.render()
    this.opts.onView?.()
  }

  /** css px (inside this surface) -> page units */
  private cssToPage(cx: number, cy: number): [number, number] {
    return [(cx - this.tx) / this.s, (cy - this.ty) / this.s]
  }

  /** Zoom by a factor around a screen point (default: the middle). */
  zoomBy(f: number, ax = this.cssW / 2, ay = this.cssH / 2): void {
    if (this.opts.viewLocked || this.cssW < 8) return
    if (this.is3D) {
      this.zoom3D(f)
      return
    }
    if (this.isPlanePage) {
      this.zoomPlane(f, ax, ay)
      return
    }
    const fs = this.fitScale()
    const ns = clamp(this.s * f, fs * MIN_ZOOM, fs * MAX_ZOOM)
    const px = (ax - this.tx) / this.s
    const py = (ay - this.ty) / this.s
    this.s = ns
    this.tx = ax - px * ns
    this.ty = ay - py * ns
    this.fit = Math.abs(ns - fs) < 1e-6 ? 'page' : 'free'
    this.clampView()
    this.placeFrame()
    this.scheduleRender()
    this.opts.onView?.()
  }

  private zoomPlane(f: number, ax: number, ay: number): void {
    const pg = this.page
    if (!pg) return
    const { w, h } = this.pgSize()
    const r = resolvePlane(pg.bg, pg.plane)
    const ppu = clamp(r.ppu * f, PPU_MIN, PPU_MAX)
    const real = ppu / r.ppu
    const [px, py] = this.cssToPage(ax, ay)
    const cx = r.ox * w
    const cy = r.oy * h
    const o = pg.plane ?? (pg.plane = {})
    o.ppu = ppu
    o.ox = (px - (px - cx) * real) / w
    o.oy = (py - (py - cy) * real) / h
    this.planeChanged()
  }

  panBy(dx: number, dy: number): void {
    if (this.opts.viewLocked) return
    if (this.is3D) {
      const v = this.view3D()
      v.px = (v.px ?? 0) + dx / this.s
      v.py = (v.py ?? 0) + dy / this.s
      this.planeChanged()
      return
    }
    if (this.isPlanePage && this.page) {
      const { w, h } = this.pgSize()
      const r = resolvePlane(this.page.bg, this.page.plane)
      const o = this.page.plane ?? (this.page.plane = {})
      o.ox = r.ox + dx / this.s / w
      o.oy = r.oy + dy / this.s / h
      this.planeChanged()
      return
    }
    this.tx += dx
    this.ty += dy
    if (this.fit === 'page') this.fit = 'free'
    this.clampView()
    this.placeFrame()
    this.scheduleRender()
  }

  private scheduleRender(): void {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.render()
    })
  }

  private wheel(e: WheelEvent): void {
    if (this.opts.viewLocked) return
    const r = this.live.getBoundingClientRect()
    if (this.isPlanePage) {
      e.preventDefault()
      const d = clamp(e.deltaY, -50, 50)
      this.zoomBy(Math.exp(-d * 0.012), e.clientX - r.left, e.clientY - r.top)
      return
    }
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const d = clamp(e.deltaY, -50, 50)
      this.zoomBy(Math.exp(-d * 0.01), e.clientX - r.left, e.clientY - r.top)
      return
    }
    const { w, h } = this.pgSize()
    if (w * this.s > this.cssW + 1 || h * this.s > this.cssH + 1) {
      e.preventDefault()
      this.panBy(e.shiftKey ? -e.deltaY : -e.deltaX, e.shiftKey ? 0 : -e.deltaY)
    }
  }

  /** Re-measure the area (window resized, sidebar toggled) and redraw. */
  refit(): void {
    const W = this.el.clientWidth
    const H = this.el.clientHeight
    if (W < 8 || H < 8) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    if (W !== this.cssW || H !== this.cssH || dpr !== this.dpr) {
      this.cssW = W
      this.cssH = H
      this.dpr = dpr
      for (const c of [this.base, this.live]) {
        c.width = Math.round(W * dpr)
        c.height = Math.round(H * dpr)
        c.style.width = `${W}px`
        c.style.height = `${H}px`
      }
    }
    this.applyView()
    this.render()
    this.opts.onView?.()
  }

  /** A page size that exactly fills this area (no empty margins). */
  screenSize(): { w: number; h: number } | null {
    const W = this.el.clientWidth
    const H = this.el.clientHeight
    if (W < 8 || H < 8) return null
    return screenPageSize(W, H)
  }

  /** Give a page the shape of the screen, without an undo step (new pages). */
  matchScreen(p: Page): void {
    const z = this.screenSize()
    if (z && !p.orient) p.size = z
  }

  /** "Fit to screen": the page takes the shape of the screen area. */
  fitToScreen(): void {
    const pg = this.page
    const z = this.screenSize()
    if (!pg || !this.hist || !z) return
    const cur = pg.size
    if (cur && cur.w === z.w && cur.h === z.h) return
    this.commitText()
    this.hist.push({ t: 'size', from: cur ? { ...cur } : undefined, to: z })
    pg.size = { ...z }
    delete pg.orient
    this.fit = 'page'
    this.applyView()
    this.changed()
  }

  // ---- drawing the page ------------------------------------------------------

  private pageCtx(ctx: CanvasRenderingContext2D): void {
    const k = this.dpr * this.s
    ctx.setTransform(k, 0, 0, k, this.dpr * this.tx, this.dpr * this.ty)
  }

  /** Transform for ink: page units plus the graph's own map (identity off graphs). */
  private inkCtx(ctx: CanvasRenderingContext2D): InkXf {
    this.pageCtx(ctx)
    const x = this.xf()
    if (x !== IDENTITY) {
      ctx.translate(x.tx, x.ty)
      ctx.scale(x.k, x.k)
    }
    return x
  }

  render(): void {
    const ctx = this.baseCtx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, this.base.width, this.base.height)
    if (!this.page) return
    const { w, h } = this.pgSize()
    const bg = this.page.bg
    if (bg !== 'none') {
      // soft shadow under the sheet
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.shadowColor = 'rgba(15, 23, 42, 0.28)'
      ctx.shadowBlur = 18 * this.dpr
      ctx.shadowOffsetY = 4 * this.dpr
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(this.tx * this.dpr, this.ty * this.dpr, w * this.s * this.dpr, h * this.s * this.dpr)
      ctx.restore()
    }
    this.pageCtx(ctx)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    drawBackground(ctx, bg, w, h, this.page.plane, this.page.three)
    if (bg !== 'none' && brandOn()) drawBrand(ctx, w, h, isDark(bg))
    this.inkCtx(ctx)
    drawStrokes(ctx, this.page.strokes)
    ctx.restore()
    this.drawSelection(ctx)
  }

  // ---- editing -----------------------------------------------------------

  undo(): void {
    if (!this.page || !this.hist) return
    this.commitText()
    this.clearSelection()
    if (this.hist.undo(this.page)) this.changedAfterHistory()
  }

  redo(): void {
    if (!this.page || !this.hist) return
    this.commitText()
    this.clearSelection()
    if (this.hist.redo(this.page)) this.changedAfterHistory()
  }

  private changedAfterHistory(): void {
    this.applyView()
    this.changed()
  }

  clearPage(): void {
    if (!this.page || !this.hist || this.page.strokes.length === 0) return
    this.commitText()
    const op = makeDelOp(this.page, [...this.page.strokes])
    this.page.strokes = []
    this.hist.push(op)
    this.changed()
  }

  setBackground(bg: Background): void {
    const pg = this.page
    if (!pg || !this.hist || pg.bg === bg) return
    this.commitText()
    const before = inkXf(pg)
    const from = pg.bg
    pg.bg = bg
    const after = inkXf(pg)
    if (pg.strokes.length > 0 && !sameXf(before, after)) {
      // ink on a graph lives in coordinates: carry it over so it stays where it is on screen
      rebaseStrokes(pg.strokes, before, after)
      this.hist.clear()
    } else {
      this.hist.push({ t: 'bg', from, to: bg })
    }
    this.fit = 'page'
    this.applyView()
    this.changed()
  }

  setOrientation(o: Orient): void {
    const pg = this.page
    if (!pg || !this.hist) return
    const cur: Orient = pg.orient === 'port' ? 'port' : 'land'
    if (cur === o && !pg.size) return
    const op: Op = { t: 'orient', from: cur, to: o }
    if (pg.size) op.sizeFrom = { ...pg.size }
    this.hist.push(op)
    if (o === 'port') pg.orient = 'port'
    else delete pg.orient
    delete pg.size
    this.fit = 'page'
    this.changedAfterHistory()
  }

  /** The page's settings (axis names, grid, zoom...) changed. Not an undo step. */
  planeChanged(): void {
    this.changed()
  }

  private changed(): void {
    this.render()
    this.opts.onChange()
    this.opts.onHistory()
    this.opts.onView?.()
  }

  // ---- pointer input -----------------------------------------------------

  private cssPoint(e: PointerEvent): [number, number] {
    const r = this.live.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }

  /** Pointer position in page units. */
  private toPage(e: PointerEvent): [number, number] {
    const [cx, cy] = this.cssPoint(e)
    return this.cssToPage(cx, cy)
  }

  /** Pointer position in ink units (what strokes are stored in). */
  private toInk(e: PointerEvent): [number, number] {
    const [px, py] = this.toPage(e)
    const x = this.xf()
    return [(px - x.tx) / x.k, (py - x.ty) / x.k]
  }

  private inPage(x: number, y: number): boolean {
    const { w, h } = this.pgSize()
    return x >= 0 && y >= 0 && x <= w && y <= h
  }

  private cancelGesture(): void {
    this.current = null
    this.shapeDrag = null
    this.panDrag = null
    this.erasing = null
    this.selDrag = null
    this.orbit = null
    this.activeId = null
    this.gesture = null
    this.touches.clear()
    this.clearLive()
  }

  private clearLive(): void {
    this.liveCtx.setTransform(1, 0, 0, 1, 0, 0)
    this.liveCtx.clearRect(0, 0, this.live.width, this.live.height)
  }

  private beginPinch(): void {
    // a stroke that a finger had just started is dropped: it was the first touch of a pinch
    this.current = null
    this.shapeDrag = null
    this.panDrag = null
    this.erasing = null
    this.selDrag = null
    this.orbit = null
    if (this.activeId !== null) {
      try {
        this.live.releasePointerCapture(this.activeId)
      } catch {
        /* already released */
      }
    }
    this.activeId = null
    this.clearLive()
    const pts = [...this.touches.values()]
    const [a, b] = pts
    const r = this.page ? resolvePlane(this.page.bg, this.page.plane) : null
    this.gesture = {
      d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      s0: this.s,
      mx0: (a.x + b.x) / 2,
      my0: (a.y + b.y) / 2,
      tx0: this.tx,
      ty0: this.ty,
      ppu0: this.is3D ? this.view3D().zoom : (r?.ppu ?? PPU_DEFAULT),
      ox0: r?.ox ?? 0.5,
      oy0: r?.oy ?? 0.5,
    }
  }

  private pinchMove(): void {
    const g = this.gesture
    if (!g) return
    const [a, b] = [...this.touches.values()]
    if (!a || !b) return
    const d = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2
    if (this.is3D) {
      this.view3D().zoom = clamp(g.ppu0 * (d / g.d0), 0.02, 50)
      this.planeChanged()
      return
    }
    if (this.isPlanePage && this.page) {
      const { w, h } = this.pgSize()
      const ppu = clamp(g.ppu0 * (d / g.d0), PPU_MIN, PPU_MAX)
      const real = ppu / g.ppu0
      const [px0, py0] = this.cssToPage(g.mx0, g.my0)
      const [px, py] = this.cssToPage(mx, my)
      const o = this.page.plane ?? (this.page.plane = {})
      o.ppu = ppu
      o.ox = (px - (px0 - g.ox0 * w) * real) / w
      o.oy = (py - (py0 - g.oy0 * h) * real) / h
      this.planeChanged()
      return
    }
    const fs = this.fitScale()
    const ns = clamp(g.s0 * (d / g.d0), fs * MIN_ZOOM, fs * MAX_ZOOM)
    const px = (g.mx0 - g.tx0) / g.s0
    const py = (g.my0 - g.ty0) / g.s0
    this.s = ns
    this.tx = mx - px * ns
    this.ty = my - py * ns
    this.fit = 'free'
    this.clampView()
    this.placeFrame()
    this.scheduleRender()
    this.opts.onView?.()
  }

  private down(e: PointerEvent): void {
    if (!this.page || !this.hist) return
    if (e.pointerType === 'pen') this.penSeen = true
    const ts0 = this.opts.getTool()

    if (e.pointerType === 'touch') {
      const [cx, cy] = this.cssPoint(e)
      // a palm resting while the stylus writes never starts a gesture
      const penBusy = this.activeId !== null && this.activeType === 'pen'
      if (!penBusy && !this.opts.viewLocked) {
        this.touches.set(e.pointerId, { x: cx, y: cy })
        if (this.touches.size === 2) {
          this.live.setPointerCapture(e.pointerId)
          this.beginPinch()
          e.preventDefault()
          return
        }
        if (this.touches.size > 2) return
      }
      if (this.penSeen && !this.opts.allowTouch() && ts0.tool !== 'hand') return // palm rejection
    }
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1 && !(this.is3D && e.button === 2)) return
    if (this.activeId !== null || this.gesture) return // already busy with another pointer
    e.preventDefault()
    this.commitText()
    this.opts.onFocus(this)
    this.live.setPointerCapture(e.pointerId)
    this.activeId = e.pointerId
    this.activeType = e.pointerType

    const ts = ts0
    const barrelEraser = e.pointerType === 'pen' && (e.buttons & 32) !== 0
    const tool: Tool = barrelEraser ? 'eraser' : e.button === 1 || e.button === 2 ? 'hand' : ts.tool
    const [x, y] = this.toInk(e)
    const [px, py] = this.toPage(e)
    const k = this.xf().k

    if (tool === 'hand') {
      if (this.opts.viewLocked) {
        this.activeId = null
        return
      }
      const [cx, cy] = this.cssPoint(e)
      if (this.is3D) {
        // drag turns the whole graph; Shift + drag moves it
        const v = this.view3D()
        this.orbit = { sx: cx, sy: cy, yaw: v.yaw, pitch: v.pitch, px: v.px ?? 0, py: v.py ?? 0, pan: e.shiftKey }
        this.el.classList.add('is-panning')
        return
      }
      const r = resolvePlane(this.page.bg, this.page.plane)
      this.panDrag = { sx: cx, sy: cy, tx: this.tx, ty: this.ty, ox: r.ox, oy: r.oy }
      this.el.classList.add('is-panning')
      return
    }
    if (tool === 'select') {
      this.selectDown(x, y, e.shiftKey)
      return
    }
    if (tool === 'eraser') {
      this.erasing = { last: [x, y], removed: [], orig: [...this.page.strokes] }
      this.eraseTo(x, y, x, y)
      return
    }
    if (!this.inPage(px, py)) {
      this.activeId = null
      return
    }
    if (tool === 'text') {
      this.activeId = null
      const old = this.labelAt(x, y)
      if (old) this.beginText(old.pts[0], old.pts[1], ts, old, e)
      else this.beginText(x, y, ts)
      return
    }
    if (tool === 'point') {
      this.activeId = null
      this.placePoint(x, y, ts)
      return
    }
    if (tool === 'shape') {
      this.shapeDrag = { x0: x, y0: y, x1: x, y1: y }
      return
    }
    const p = e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5
    this.current = {
      id: uid(),
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color: ts.color,
      size: ts.size / k,
      pts: [x, y, p],
      pen: e.pointerType === 'pen',
    }
    this.drawLive()
  }

  private move(e: PointerEvent): void {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      const [cx, cy] = this.cssPoint(e)
      this.touches.set(e.pointerId, { x: cx, y: cy })
      if (this.gesture) {
        this.pinchMove()
        return
      }
    }
    if (e.pointerId !== this.activeId) {
      this.hover(e)
      return
    }
    if (this.orbit) {
      const [cx, cy] = this.cssPoint(e)
      const o = this.orbit
      const v = this.view3D()
      if (o.pan) {
        v.px = o.px + (cx - o.sx) / this.s
        v.py = o.py + (cy - o.sy) / this.s
      } else {
        v.yaw = o.yaw + (cx - o.sx) * 0.008
        v.pitch = clamp(o.pitch + (cy - o.sy) * 0.008, -Math.PI / 2, Math.PI / 2)
      }
      this.scheduleRender()
      return
    }
    if (this.selDrag) {
      this.selectMove(...this.toInk(e))
      return
    }
    if (this.panDrag) {
      const [cx, cy] = this.cssPoint(e)
      const d = this.panDrag
      if (this.isPlanePage && this.page) {
        const { w, h } = this.pgSize()
        const o = this.page.plane ?? (this.page.plane = {})
        o.ox = d.ox + (cx - d.sx) / this.s / w
        o.oy = d.oy + (cy - d.sy) / this.s / h
        this.planeChanged()
        return
      }
      this.tx = d.tx + (cx - d.sx)
      this.ty = d.ty + (cy - d.sy)
      if (this.fit === 'page') this.fit = 'free'
      this.clampView()
      this.placeFrame()
      this.scheduleRender()
      return
    }
    const batch = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const events = batch.length ? batch : [e]
    for (const ev of events) {
      const [x, y] = this.toInk(ev)
      if (this.erasing) {
        const [lx, ly] = this.erasing.last
        this.eraseTo(lx, ly, x, y)
        this.erasing.last = [x, y]
      } else if (this.shapeDrag) {
        this.shapeDrag.x1 = x
        this.shapeDrag.y1 = y
      } else if (this.current) {
        const pts = this.current.pts
        const n = pts.length
        if (Math.hypot(x - pts[n - 3], y - pts[n - 2]) * this.xf().k < 0.8) continue
        pts.push(x, y, e.pointerType === 'pen' ? ev.pressure || 0.5 : 0.5)
      }
    }
    if (this.current) this.drawLive()
    else if (this.shapeDrag) this.drawShapeLive()
  }

  private up(e: PointerEvent): void {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId)
      if (this.gesture) {
        if (this.touches.size < 2) this.gesture = null
        try {
          this.live.releasePointerCapture(e.pointerId)
        } catch {
          /* released */
        }
        return
      }
    }
    if (e.pointerId !== this.activeId) return
    this.activeId = null
    try {
      this.live.releasePointerCapture(e.pointerId)
    } catch {
      /* already released */
    }
    if (this.orbit) {
      this.orbit = null
      this.el.classList.remove('is-panning')
      this.planeChanged()
      return
    }
    if (this.selDrag) {
      this.selectUp(e)
      return
    }
    if (this.panDrag) {
      this.panDrag = null
      this.el.classList.remove('is-panning')
      this.opts.onView?.()
      return
    }
    if (this.erasing) {
      const { removed, orig } = this.erasing
      this.erasing = null
      this.clearLive()
      if (this.opts.getTool().rub) {
        const after = this.page?.strokes
        if (after && this.hist && (after.length !== orig.length || after.some((s, i) => s !== orig[i]))) {
          this.hist.push({ t: 'swap', before: orig, after: after.slice() })
          this.opts.onChange()
          this.opts.onHistory()
        }
        return
      }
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
    if (this.shapeDrag) {
      const d = this.shapeDrag
      this.shapeDrag = null
      this.clearLive()
      if (!this.page || !this.hist || e.type === 'pointercancel') return
      const k = this.xf().k
      if (!shapeBigEnough(d.x0 * k, d.y0 * k, d.x1 * k, d.y1 * k)) return
      const ts = this.opts.getTool()
      const meta = this.makeShape(ts, d)
      if (meta.paths.length === 0) return
      this.commitMany([{ id: uid(), tool: 'pen', color: ts.color, size: ts.size / k, pts: [], pen: false, shape: meta }])
      return
    }
    const s = this.current
    this.current = null
    this.clearLive()
    if (!s || !this.page || !this.hist) return
    // a tap (no drag) with the pen on a label opens it for typing instead of leaving a dot
    if (s.tool === 'pen' && s.pts.length >= 3) {
      const slack = 4 / this.xf().k
      let still = true
      for (let i = 3; i + 2 < s.pts.length; i += 3) if (Math.hypot(s.pts[i] - s.pts[0], s.pts[i + 1] - s.pts[1]) > slack) still = false
      const old = still ? this.labelAt(s.pts[0], s.pts[1]) : undefined
      if (old) {
        this.render()
        this.beginText(old.pts[0], old.pts[1], this.opts.getTool(), old, e)
        return
      }
    }
    this.commitMany([s])
  }

  private commitMany(ss: Stroke[]): void {
    if (!this.page || !this.hist) return
    this.page.strokes.push(...ss)
    this.hist.push({ t: 'add', ss })
    const ctx = this.baseCtx
    const { w, h } = this.pgSize()
    this.pageCtx(ctx)
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, w, h)
    ctx.clip()
    this.inkCtx(ctx)
    for (const s of ss) drawStroke(ctx, s)
    ctx.restore()
    this.opts.onChange()
    this.opts.onHistory()
  }

  private makeShape(ts: ToolState, d: { x0: number; y0: number; x1: number; y1: number }): ShapeMeta {
    const k = this.xf().k
    const kind = ts.shape
    const meta: ShapeMeta = {
      kind,
      fill: ts.fill,
      paths: buildShape(kind, { x0: d.x0, y0: d.y0, x1: d.x1, y1: d.y1, size: ts.size / k }),
    }
    if (kind === 'hlbox') meta.hl = true
    return meta
  }

  private hover(e: PointerEvent): void {
    if (this.activeId !== null) return
    const ts = this.opts.getTool()
    if (ts.tool !== 'eraser' || e.pointerType === 'touch') {
      this.clearLive()
      return
    }
    const [x, y] = this.toPage(e)
    this.clearLive()
    const ctx = this.liveCtx
    this.pageCtx(ctx)
    ctx.beginPath()
    ctx.arc(x, y, ts.size / 2, 0, Math.PI * 2)
    ctx.lineWidth = 2 / this.s
    ctx.strokeStyle = '#4f46e5'
    ctx.stroke()
  }

  private drawLive(): void {
    const s = this.current
    if (!s) return
    this.clearLive()
    const ctx = this.liveCtx
    this.inkCtx(ctx)
    ctx.fillStyle = s.color
    if (s.tool === 'highlighter') ctx.globalAlpha = 0.35
    ctx.fill(polygonPath(strokePolygon(s, false)))
    ctx.globalAlpha = 1
  }

  private drawShapeLive(): void {
    const d = this.shapeDrag
    if (!d) return
    this.clearLive()
    const ts = this.opts.getTool()
    const ctx = this.liveCtx
    const k = this.inkCtx(ctx).k
    drawShape(ctx, ts.color, ts.size / k, this.makeShape(ts, d))
  }

  private eraseTo(x0: number, y0: number, x1: number, y1: number): void {
    if (!this.page || !this.erasing) return
    const r = this.opts.getTool().size / 2 / this.xf().k
    if (this.opts.getTool().rub) {
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(2, r / 2)))
      let changed = false
      for (let i = 0; i <= n; i++) {
        const x = x0 + ((x1 - x0) * i) / n
        const y = y0 + ((y1 - y0) * i) / n
        const next: Stroke[] = []
        for (const s of this.page.strokes) {
          const parts = rubStroke(s, x, y, r)
          if (parts) changed = true
          next.push(...(parts ?? [s]))
        }
        // a point is one thing: touching its dot or its label removes both
        const gone = new Set(this.page.strokes.filter((s) => s.point && !next.includes(s)).map((s) => s.point))
        this.page.strokes = gone.size ? next.filter((s) => !s.point || !gone.has(s.point)) : next
      }
      if (changed) this.render()
      return
    }
    const hit = hitAlong(this.page.strokes, x0, y0, x1, y1, r)
    if (hit.length === 0) return
    const ids = new Set(hit.map((h) => h.id))
    this.erasing.removed.push(...hit)
    this.page.strokes = this.page.strokes.filter((s) => !ids.has(s.id))
    this.render()
  }

  // ---- text labels and points ----------------------------------------------

  private labelAt(x: number, y: number): Stroke | undefined {
    const tol = 4 / this.s / this.xf().k
    return [...(this.page?.strokes ?? [])].reverse().find((s) => s.text && !s.point && strokeHit(s, x, y, tol))
  }

  /** Open a small text box on the page at ink position (x, y). Words in it can be coloured or restyled. */
  private beginText(x: number, y: number, ts: ToolState, old?: Stroke, at?: MouseEvent): void {
    if (!this.page) return
    this.commitText()
    const k = this.xf().k
    const font = old?.text ?? { ...ts.font }
    const color = old ? old.color : ts.color
    // the box itself is plain; bold, italic and underline are tags inside it so that each can be switched off
    const base = { b: false, i: false, u: false, c: color }
    const input = document.createElement('div')
    input.className = 'surface__text'
    input.contentEditable = 'true'
    input.spellcheck = false
    input.setAttribute('role', 'textbox')
    input.setAttribute('aria-label', 'Type the label, then press Enter')
    if (old?.text) fillRuns(input, old.text.rich ?? [{ t: old.text.s, b: old.text.b !== false, i: !!old.text.i, u: !!old.text.u, c: color }], color)
    const grip = document.createElement('button')
    grip.type = 'button'
    grip.className = 'surface__grip'
    grip.title = 'Drag to move this text'
    grip.setAttribute('aria-label', 'Move this text')
    grip.textContent = '✥'
    const box = document.createElement('div')
    box.className = 'surface__tbox'
    box.append(grip, input)
    this.editor = { input, box, base, x, y, from: [x, y], fs: old?.text ? old.text.fs : ts.size / k, color, done: false, dragging: false, font, old }
    const ed = this.editor
    this.placeEditor()
    input.addEventListener('keydown', (ev) => {
      ev.stopPropagation()
      const key = ev.key.toLowerCase()
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (key === 'b' || key === 'i' || key === 'u')) {
        ev.preventDefault()
        this.formatText(key)
      } else if (ev.key === 'Enter') {
        ev.preventDefault()
        this.commitText()
      } else if (ev.key === 'Escape') {
        ev.preventDefault()
        this.cancelText()
      }
    })
    input.addEventListener('paste', (ev) => {
      ev.preventDefault()
      document.execCommand('insertText', false, (ev.clipboardData?.getData('text/plain') ?? '').replace(/\s+/g, ' '))
    })
    input.addEventListener('drop', (ev) => ev.preventDefault())
    // the toolbar's font list may take the focus; the toolbar's buttons and colours do not
    input.addEventListener('blur', () => { if (!ed.dragging) this.commitText() })
    box.addEventListener('pointerdown', (ev) => ev.stopPropagation())
    grip.addEventListener('pointerdown', (ev) => {
      ev.preventDefault()
      ed.dragging = true
      grip.setPointerCapture(ev.pointerId)
      let last = [ev.clientX, ev.clientY]
      const move = (m: PointerEvent) => {
        const scale = this.xf().k * this.s
        ed.x += (m.clientX - last[0]) / scale
        ed.y += (m.clientY - last[1]) / scale
        last = [m.clientX, m.clientY]
        this.placeEditor()
      }
      const up = () => {
        ed.dragging = false
        grip.removeEventListener('pointermove', move)
        grip.removeEventListener('pointerup', up)
        grip.removeEventListener('pointercancel', up)
        input.focus()
      }
      grip.addEventListener('pointermove', move)
      grip.addEventListener('pointerup', up)
      grip.addEventListener('pointercancel', up)
    })
    this.el.append(box)
    input.focus()
    const sel = window.getSelection()
    let range = at && document.caretRangeFromPoint ? document.caretRangeFromPoint(at.clientX, at.clientY) : null
    if (!range || !input.contains(range.startContainer)) {
      let last: Node = input
      while (last.lastChild) last = last.lastChild
      range = document.createRange()
      range.setStart(last, last.nodeType === 3 ? (last.nodeValue ?? '').length : 0)
      range.collapse(true)
    }
    sel?.removeAllRanges()
    sel?.addRange(range)
    document.execCommand('styleWithCSS', false, 'false')
    if (!old && font.b !== false) document.execCommand('bold')
    if (!old && font.i) document.execCommand('italic')
    if (!old && font.u) document.execCommand('underline')
    this.opts.onSelect?.()
  }

  /** Bold, italic, underline or a colour on the selected words (or on what is typed next). */
  formatText(what: 'b' | 'i' | 'u' | 'c', color?: string): boolean {
    const ed = this.editor
    if (!ed) return false
    if (document.activeElement !== ed.input) ed.input.focus()
    document.execCommand('styleWithCSS', false, 'false')
    if (what === 'c') document.execCommand('foreColor', false, color)
    else document.execCommand(what === 'b' ? 'bold' : what === 'i' ? 'italic' : 'underline')
    return true
  }

  private placeEditor(): void {
    const ed = this.editor
    if (!ed) return
    const x = this.xf()
    const px = x.tx + x.k * ed.x
    const py = x.ty + x.k * ed.y
    const size = Math.max(18, ed.fs * x.k * this.s)
    ed.box.style.left = `${this.tx + px * this.s}px`
    ed.box.style.top = `${this.ty + py * this.s}px`
    const st = ed.input.style
    st.font = fontCss({ ff: ed.font.ff, b: ed.base.b }, size)
    st.color = ed.color
    st.minWidth = `${Math.max(120, size * 4)}px`
  }

  /** Put a symbol (θ, π, √...) into the open text box. */
  insertText(sym: string): void {
    const ed = this.editor
    if (!ed) return
    if (document.activeElement !== ed.input) ed.input.focus()
    document.execCommand('insertText', false, sym)
  }

  get textOpen(): boolean {
    return this.editor !== null
  }

  private cancelText(): void {
    const ed = this.editor
    if (!ed) return
    ed.done = true
    this.editor = null
    ed.box.remove()
  }

  commitText(): void {
    const ed = this.editor
    if (!ed || ed.done || !this.page || !this.hist) return
    ed.done = true
    this.editor = null
    const runs = parseRuns(ed.input, ed.base)
    ed.box.remove()
    // trim the ends and keep a label to 120 characters
    let room = 120
    for (const r of runs) {
      r.t = r.t.replace(/\s+/g, ' ')
      if (r === runs[0]) r.t = r.t.replace(/^ /, '')
      r.t = r.t.slice(0, room)
      room -= r.t.length
    }
    while (runs.length && !runs[runs.length - 1].t.trim()) runs.pop()
    if (runs.length) runs[runs.length - 1].t = runs[runs.length - 1].t.replace(/\s+$/, '')
    const text = runs.map((r) => r.t).join('')
    // one style everywhere is stored on the label; only mixed styles are stored word by word
    const one = runs.find((r) => r.t.trim())
    const mixed = !!one && runs.some((r) => r.t.trim() && (r.b !== one.b || r.i !== one.i || r.u !== one.u || r.c !== one.c))
    const ff = ed.font.ff
    const b = one ? one.b : ed.base.b
    const i = one ? one.i : false
    const u = one ? one.u : false
    const color = one ? one.c : ed.color
    const rich = mixed ? runs.filter((r) => r.t) : undefined
    if (ed.old) {
      const old = ed.old
      const before = this.page.strokes.slice()
      const after = text
        ? before.map((s) => (s === old ? { ...s, color, pts: [ed.x, ed.y, ...s.pts.slice(2)], text: { ...s.text!, s: text, b, i, u, rich } } : s))
        : before.filter((s) => s !== old)
      this.swap(before, after)
      return
    }
    if (!text) return
    this.commitMany([{ id: uid(), tool: 'pen', color, size: 1, pts: [ed.x, ed.y, 0.5], pen: false, text: { s: text, fs: ed.fs, ff, b, i, u, rich } }])
  }

  // ---- select, move, resize, copy ------------------------------------------

  /** Apply a new stroke list as one undo step. */
  private swap(before: Stroke[], after: Stroke[]): void {
    if (!this.page || !this.hist) return
    this.page.strokes = after.slice()
    this.hist.push({ t: 'swap', before, after })
    this.changed()
  }

  get selection(): Stroke[] {
    return this.page ? this.page.strokes.filter((s) => this.sel.has(s.id)) : []
  }

  private pick(ids: Iterable<Stroke>): void {
    for (const s of ids) {
      this.sel.add(s.id)
      // a dot and its label travel together
      if (s.point) for (const o of this.page?.strokes ?? []) if (o.point === s.point) this.sel.add(o.id)
    }
  }

  clearSelection(): void {
    if (this.sel.size === 0) return
    this.sel.clear()
    this.render()
    this.opts.onSelect?.()
  }

  selectAll(): void {
    this.sel.clear()
    this.pick(this.page?.strokes ?? [])
    this.render()
    this.opts.onSelect?.()
  }

  /** Selection box in css px of this surface. */
  private selBox(): { x: number; y: number; w: number; h: number } | null {
    const b = boundsOf(this.selection)
    if (!b) return null
    const x = this.xf()
    const X = (v: number) => this.tx + this.s * (x.tx + x.k * v)
    const Y = (v: number) => this.ty + this.s * (x.ty + x.k * v)
    return { x: X(b.x0) - 6, y: Y(b.y0) - 6, w: X(b.x1) - X(b.x0) + 12, h: Y(b.y1) - Y(b.y0) + 12 }
  }

  private drawSelection(ctx: CanvasRenderingContext2D): void {
    const box = this.selBox()
    const d = this.selDrag
    ctx.save()
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.strokeStyle = '#2563eb'
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 4])
    if (box) {
      ctx.strokeRect(box.x, box.y, box.w, box.h)
      ctx.setLineDash([])
      ctx.fillStyle = '#ffffff'
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.arc(box.x + box.w, box.y + box.h, 9, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
    if (d?.mode === 'box') {
      const x = this.xf()
      const X = (v: number) => this.tx + this.s * (x.tx + x.k * v)
      const Y = (v: number) => this.ty + this.s * (x.ty + x.k * v)
      ctx.setLineDash([6, 4])
      ctx.lineWidth = 1.5
      ctx.strokeRect(X(d.x0), Y(d.y0), X(d.x) - X(d.x0), Y(d.y) - Y(d.y0))
    }
    ctx.restore()
  }

  private selectDown(x: number, y: number, add: boolean): void {
    if (!this.page) return
    const k = this.xf().k
    const tol = 12 / this.s / k
    const b = boundsOf(this.selection)
    const drag = (mode: SelDrag['mode'], ax = 0, ay = 0) => {
      this.selDrag = { mode, x0: x, y0: y, x, y, before: this.page!.strokes.slice(), picked: this.selection, ax, ay }
    }
    if (b && Math.hypot(x - b.x1, y - b.y1) <= tol * 2) {
      drag('scale', b.x0, b.y0)
      return
    }
    const hit = [...this.page.strokes].reverse().find((s) => strokeHit(s, x, y, tol))
    const inside = !!b && x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1
    if (add && hit && this.sel.has(hit.id)) this.sel.delete(hit.id)
    else if (hit && !this.sel.has(hit.id)) {
      if (!add) this.sel.clear()
      this.pick([hit])
    }
    if (hit || inside) drag('move')
    else {
      if (!add) this.sel.clear()
      drag('box')
    }
    this.render()
    this.opts.onSelect?.()
  }

  private selectMove(x: number, y: number): void {
    const d = this.selDrag
    if (!d || !this.page) return
    d.x = x
    d.y = y
    if (d.mode !== 'box') {
      const moved = new Map<string, Stroke>()
      let k = 1
      if (d.mode === 'scale') k = clamp(Math.max((x - d.ax) / Math.max(1, d.x0 - d.ax), (y - d.ay) / Math.max(1, d.y0 - d.ay)), 0.1, 20)
      const dx = d.mode === 'move' ? x - d.x0 : 0
      const dy = d.mode === 'move' ? y - d.y0 : 0
      for (const s of d.picked) moved.set(s.id, transformStroke(s, dx, dy, k, d.ax, d.ay))
      this.page.strokes = d.before.map((s) => moved.get(s.id) ?? s)
    }
    this.scheduleRender()
  }

  private selectUp(e?: PointerEvent): void {
    const d = this.selDrag
    this.selDrag = null
    if (!d || !this.page) return
    if (e && !e.shiftKey && d.mode !== 'scale' && Math.hypot(d.x - d.x0, d.y - d.y0) * this.xf().k < 4) {
      const old = this.labelAt(d.x0, d.y0)
      if (old) {
        this.page.strokes = d.before
        this.render()
        this.beginText(old.pts[0], old.pts[1], this.opts.getTool(), old, e)
        return
      }
    }
    if (d.mode === 'box') {
      const x0 = Math.min(d.x0, d.x)
      const x1 = Math.max(d.x0, d.x)
      const y0 = Math.min(d.y0, d.y)
      const y1 = Math.max(d.y0, d.y)
      if (x1 - x0 > 2 || y1 - y0 > 2) {
        this.pick(
          this.page.strokes.filter((s) => {
            const b = boundsOf([s])!
            return b.x1 >= x0 && b.x0 <= x1 && b.y1 >= y0 && b.y0 <= y1
          }),
        )
      }
      this.render()
    } else if (Math.hypot(d.x - d.x0, d.y - d.y0) * this.xf().k * this.s > 2) {
      this.swap(d.before, this.page.strokes.slice())
    } else {
      this.page.strokes = d.before
      this.render()
    }
    this.opts.onSelect?.()
  }

  copySelection(): boolean {
    const s = this.selection
    if (!s.length) return false
    clipboard = copyStrokes(s, 0, 0)
    pasteShift = 0
    return true
  }

  paste(): boolean {
    if (!this.page || !clipboard.length) return false
    pasteShift += 30 / this.xf().k
    this.addCopies(copyStrokes(clipboard, pasteShift, pasteShift))
    return true
  }

  duplicateSelection(): void {
    const d = 30 / this.xf().k
    if (this.selection.length) this.addCopies(copyStrokes(this.selection, d, d))
  }

  private addCopies(copies: Stroke[]): void {
    this.commitMany(copies)
    this.sel = new Set(copies.map((c) => c.id))
    this.render()
    this.opts.onSelect?.()
  }

  deleteSelection(): void {
    if (!this.page || !this.selection.length) return
    const before = this.page.strokes.slice()
    const after = before.filter((s) => !this.sel.has(s.id))
    this.sel.clear()
    this.swap(before, after)
    this.opts.onSelect?.()
  }

  recolorSelection(color: string): void {
    if (!this.page || !this.selection.length) return
    const before = this.page.strokes.slice()
    this.swap(before, before.map((s) => (this.sel.has(s.id) ? { ...s, color, ...(s.text?.rich ? { text: { ...s.text, rich: s.text.rich.map((r) => ({ ...r, c: color })) } } : {}) } : s)))
  }

  /** Change font or size (in screen px at the start) of the selected labels. */
  restyleSelection(patch: FontStyle & { fs?: number }): void {
    const words: Partial<Run> = {}
    for (const key of ['b', 'i', 'u'] as const) if (patch[key] !== undefined) words[key] = patch[key]
    if (!this.page || !this.selection.some((s) => s.text)) return
    const before = this.page.strokes.slice()
    const k = this.xf().k
    this.swap(
      before,
      before.map((s) => (this.sel.has(s.id) && s.text ? { ...s, text: { ...s.text, ...patch, fs: patch.fs ? patch.fs / k : s.text.fs, rich: s.text.rich?.map((r) => ({ ...r, ...words })) } } : s)),
    )
  }

  private dblclick(e: MouseEvent): void {
    const ts = this.opts.getTool()
    if (!this.page || (ts.tool !== 'select' && ts.tool !== 'text')) return
    const r = this.live.getBoundingClientRect()
    const [px, py] = this.cssToPage(e.clientX - r.left, e.clientY - r.top)
    const x = this.xf()
    const ix = (px - x.tx) / x.k
    const iy = (py - x.ty) / x.k
    const hit = [...this.page.strokes].reverse().find((s) => s.text && !s.point && strokeHit(s, ix, iy, 4))
    if (!hit) return
    this.commitText()
    this.clearSelection()
    this.beginText(hit.pts[0], hit.pts[1], ts, hit)
  }

  /** A dot with its letter (A, B, C...) and, on a graph, its coordinates. */
  private placePoint(x: number, y: number, ts: ToolState): void {
    const pg = this.page
    if (!pg) return
    const r = resolvePlane(pg.bg, pg.plane)
    const k = this.xf().k
    const flat = r.kind !== 'plane3d' && isPlane(pg.bg)
    const unit = flat ? niceStep(72 / r.ppu) : 1
    let mx = x
    let my = y
    let cx = 0
    let cy = 0
    if (flat) {
      cx = x / PPU_DEFAULT
      cy = -y / PPU_DEFAULT
      if (pg.plane?.snap !== false) {
        cx = Math.round(cx / unit) * unit
        cy = Math.round(cy / unit) * unit
        mx = cx * PPU_DEFAULT
        my = -cy * PPU_DEFAULT
      }
    }
    const used = new Set<string>()
    for (const s of pg.strokes) {
      const m = s.point && /^pt-([A-Z]+\d*)-/.exec(s.point)
      if (m) used.add(m[1])
    }
    let letter = ''
    for (let n = 0; n < 260 && !letter; n++) {
      const cand = String.fromCharCode(65 + (n % 26)) + (n >= 26 ? String(Math.floor(n / 26)) : '')
      if (!used.has(cand)) letter = cand
    }
    const group = `pt-${letter}-${uid()}`
    const rad = Math.max(6, ts.size * 1.4) / k
    const dot: Stroke = {
      id: uid(),
      tool: 'pen',
      color: ts.color,
      size: 2 / k,
      pts: [],
      pen: false,
      point: group,
      shape: { kind: 'dot', fill: false, solid: true, paths: buildShape('dot', { x0: mx - rad, y0: my - rad, x1: mx + rad, y1: my + rad, size: 2 }) },
    }
    const out: Stroke[] = [dot]
    let label = ''
    if (ts.pointLabel) label = letter
    if (ts.pointCoords && flat) {
      const step = pg.plane?.snap === false ? unit / 10 : unit
      const a = fmtNum(cx, step)
      const b = fmtNum(cy, step)
      const co = r.kind === 'argand' ? `${a}${cy < 0 ? '-' : '+'}${fmtNum(Math.abs(cy), step)}i` : `${a}, ${b}`
      label += `(${co})`
    }
    if (label) {
      const fs = 30 / k
      out.push({
        id: uid(),
        tool: 'pen',
        color: ts.color,
        size: 1,
        pts: [mx + rad + 6 / k, my - rad - fs * 1.15, 0.5],
        pen: false,
        point: group,
        text: { s: label, fs },
      })
    }
    this.commitMany(out)
  }

  /** Width of a label in page-less units (kept here so tests and the PDF agree). */
  static labelWidth(text: string, fs: number): number {
    return textWidth(text, fs)
  }
}
