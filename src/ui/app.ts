import { History } from '../core/history'
import { drawBackground, drawStrokes } from '../core/render'
import {
  AutoSaver,
  deleteBoard,
  getBoard,
  getLastBoardId,
  listBoards,
  putBoard,
  requestPersistence,
  setLastBoardId,
} from '../core/store'
import { Surface, type ToolState } from '../core/surface'
import {
  BACKGROUNDS,
  ERASER_SIZES,
  HIGHLIGHTER_SIZES,
  PAGE_H,
  PAGE_W,
  PALETTE,
  PEN_SIZES,
  hasInk,
  isDark,
  needsExport,
  newBoard,
  newPage,
  uid,
  type Background,
  type Board,
  type BoardKind,
  type BoardSummary,
  type Page,
  type SideMode,
  type Tool,
} from '../core/types'
import { boardToPdf, downloadBlob, safeFileName } from '../export/pdf'
import { h, modal, toast } from './dom'

export interface AppConfig {
  kind: BoardKind
  /** exercise mode: the site page shown under the ink */
  site: string | null
}

const SITE_HOSTS = new Set(['whacademypk.com', 'www.whacademypk.com'])
export const DEFAULT_EXERCISE_URL = 'https://whacademypk.com/games/exercise-solutions.html'

/** Only pages of our own site may be shown inside the board. */
export function safeSiteUrl(raw: string | null): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw, 'https://whacademypk.com/')
    if (u.protocol !== 'https:' || !SITE_HOSTS.has(u.hostname)) return null
    return u.toString()
  } catch {
    return null
  }
}

export function readConfig(search: string): AppConfig {
  const q = new URLSearchParams(search)
  const exercise = q.get('mode') === 'exercise'
  return {
    kind: exercise ? 'exercise' : 'board',
    site: exercise ? (safeSiteUrl(q.get('src')) ?? DEFAULT_EXERCISE_URL) : null,
  }
}

const LS_SIDE = 'whb:sidebar'

function lsGet(k: string): string | null {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
function lsSet(k: string, v: string): void {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* storage blocked: the preference just isn't remembered */
  }
}

function fmtDate(t: number): string {
  const d = new Date(t)
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) +
    ' ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

export class App {
  private board!: Board
  private pageIdx = 0
  private readonly hists = new Map<string, History>()
  private tool: Tool = 'pen'
  private color: string = PALETTE[0]
  private sizeIdx: Record<Tool, number> = { pen: 1, highlighter: 1, eraser: 1 }
  private fingerOk = false
  private sideTab: 'pages' | 'boards' = 'pages'
  private sideCollapsed = lsGet(LS_SIDE) ? lsGet(LS_SIDE) === 'collapsed' : window.innerWidth < 1100
  private boardList: BoardSummary[] = []
  private draw = false // exercise mode: ink on (page locked) or off (page scrolls)
  private iframe: HTMLIFrameElement | null = null
  private readonly barFab = h('button', { class: 'btn barfab', type: 'button', onClick: () => this.setBarHidden(false) }, 'Tools')

  private readonly main: Surface
  private readonly scratch: Surface
  private active: Surface

  private readonly saver: AutoSaver
  private saveState: 'saving' | 'saved' | 'error' = 'saved'
  private thumbTimer: ReturnType<typeof setTimeout> | null = null

  // dom
  private readonly root: HTMLElement
  private sideEl = h('aside', { class: 'side', 'aria-label': 'Pages and boards' })
  private barEl = h('header', { class: 'bar' })
  private workEl = h('div', { class: 'work' })
  private mainBox = h('div', { class: 'main' })
  private splitter = h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', 'aria-label': 'Resize side window' })
  private paneEl = h('section', { class: 'pane', 'aria-label': 'Side window' })
  private paneBody = h('div', { class: 'pane__body' })
  private notesEl = h('textarea', { class: 'notes', placeholder: 'Write important points here…', 'aria-label': 'Notes' })
  private titleInput = h('input', { id: 'board-title', class: 'title', type: 'text', maxlength: '80', 'aria-label': 'Board title' })
  private statusEl = h('span', { class: 'status' })
  private exportBadge = h('span', { class: 'badge' })
  private exportBtn = h('button', { class: 'btn btn--primary', type: 'button', onClick: () => void this.exportPdf() }, 'Save PDF')
  private undoBtn = h('button', { class: 'btn', type: 'button', onClick: () => this.active.undo() }, 'Undo')
  private redoBtn = h('button', { class: 'btn', type: 'button', onClick: () => this.active.redo() }, 'Redo')

  constructor(root: HTMLElement, private readonly cfg: AppConfig) {
    this.root = root
    this.saver = new AutoSaver((s) => {
      this.saveState = s
      this.refreshStatus()
    })
    const common = {
      getTool: (): ToolState => this.toolState(),
      allowTouch: () => this.fingerOk,
      onFocus: (s: Surface) => this.setActive(s),
      onHistory: () => this.refreshHistoryButtons(),
    }
    this.main = new Surface({ ...common, onChange: () => this.touch('main') })
    this.scratch = new Surface({ ...common, onChange: () => this.touch('scratch') })
    this.active = this.main
  }

  // ---- start-up ----------------------------------------------------------

  async start(): Promise<void> {
    void requestPersistence()
    this.buildShell()
    try {
      this.boardList = (await listBoards()).filter((b) => b.kind === this.cfg.kind)
      const lastId = await getLastBoardId(this.cfg.kind)
      const last = lastId ? await getBoard(lastId) : undefined
      if (last && (last.kind ?? 'board') === this.cfg.kind) await this.openLoaded(last)
      else if (this.boardList[0]) {
        const b = await getBoard(this.boardList[0].id)
        if (b) await this.openLoaded(b)
        else await this.createBoard()
      } else await this.createBoard()
    } catch {
      toast('Could not open saved boards on this device. Starting a fresh board.')
      await this.createBoard()
    }
    const flush = () => void this.saver.flush()
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush()
    })
    window.addEventListener('keydown', (e) => this.onKey(e))
  }

  private async createBoard(): Promise<void> {
    const stamp = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const title = this.cfg.kind === 'exercise' ? `Exercise class ${stamp}` : `Whiteboard ${stamp}`
    const b = newBoard(title, this.cfg.kind, this.cfg.site ?? undefined)
    await putBoard(b)
    await this.openLoaded(b)
  }

  private async openLoaded(b: Board): Promise<void> {
    await this.saver.flush()
    b.kind = b.kind ?? 'board'
    this.board = b
    this.pageIdx = 0
    this.hists.clear()
    void setLastBoardId(this.cfg.kind, b.id).catch(() => undefined)
    this.titleInput.value = b.title
    this.notesEl.value = b.notes
    this.attachPage()
    this.main.refit()
    this.applySide()
    this.boardList = (await listBoards()).filter((x) => x.kind === this.cfg.kind)
    this.renderSide()
    this.refreshStatus()
    this.refreshHistoryButtons()
  }

  // ---- state helpers -----------------------------------------------------

  private get page(): Page {
    return this.board.pages[this.pageIdx]
  }

  private histFor(p: Page): History {
    let hist = this.hists.get(p.id)
    if (!hist) {
      hist = new History()
      this.hists.set(p.id, hist)
    }
    return hist
  }

  private toolState(): ToolState {
    const i = this.sizeIdx[this.tool]
    const size =
      this.tool === 'pen' ? PEN_SIZES[i] : this.tool === 'highlighter' ? HIGHLIGHTER_SIZES[i] : ERASER_SIZES[i]
    return { tool: this.tool, color: this.color, size }
  }

  private attachPage(): void {
    this.main.setPage(this.page, this.histFor(this.page))
    this.scratch.setPage(this.board.scratch, this.histFor(this.board.scratch))
    this.setActive(this.main)
  }

  private setActive(s: Surface): void {
    this.active = s
    this.main.setFocused(s === this.main)
    this.scratch.setFocused(s === this.scratch)
    this.refreshHistoryButtons()
  }

  private touch(_which: 'main' | 'scratch'): void {
    this.board.updatedAt = Date.now()
    this.saver.schedule(this.board)
    this.refreshStatus()
    this.queueThumbs()
  }

  private queueThumbs(): void {
    if (this.thumbTimer) clearTimeout(this.thumbTimer)
    this.thumbTimer = setTimeout(() => this.renderSide(), 700)
  }

  private refreshHistoryButtons(): void {
    const hist = this.active.history
    this.undoBtn.disabled = !hist?.canUndo
    this.redoBtn.disabled = !hist?.canRedo
  }

  private refreshStatus(): void {
    if (!this.board) return
    this.statusEl.textContent =
      this.saveState === 'saving' ? 'Saving…' : this.saveState === 'error' ? 'Save failed' : 'Saved on this device'
    this.statusEl.classList.toggle('is-error', this.saveState === 'error')
    const need = needsExport(this.board) && hasInk(this.board)
    this.exportBadge.textContent = need ? 'Not saved as PDF' : 'PDF saved'
    this.exportBadge.classList.toggle('is-warn', need)
    this.exportBadge.classList.toggle('is-ok', !need)
    this.exportBtn.textContent = need ? 'Save PDF' : 'PDF saved ✓'
    this.exportBtn.classList.toggle('btn--primary', need)
  }

  // ---- shell -------------------------------------------------------------

  private buildShell(): void {
    this.root.classList.add('app')
    this.root.classList.toggle('is-exercise', this.cfg.kind === 'exercise')

    this.mainBox.append(this.main.el, this.barFab)
    if (this.cfg.kind === 'exercise' && this.cfg.site) {
      this.iframe = h('iframe', {
        class: 'site',
        title: 'Site page under the pen',
        src: this.cfg.site,
        allow: 'fullscreen',
      })
      this.main.frameEl.prepend(this.iframe)
      this.setDraw(false)
    }

    this.paneEl.append(this.buildPaneHeader(), this.paneBody)
    this.workEl.append(this.mainBox, this.splitter, this.paneEl)
    const col = h('div', { class: 'col' }, this.barEl, this.workEl)
    this.root.append(this.sideEl, col)

    this.titleInput.addEventListener('input', () => {
      this.board.title = this.titleInput.value
      this.touch('main')
    })
    this.notesEl.addEventListener('input', () => {
      this.board.notes = this.notesEl.value
      this.touch('main')
    })
    this.barFab.hidden = true
    this.wireSplitter()
    this.renderBar()
  }

  private buildPaneHeader(): HTMLElement {
    const tab = (mode: SideMode, label: string) =>
      h('button', { class: 'btn btn--tab', type: 'button', 'data-side': mode, onClick: () => this.setSide(mode) }, label)
    return h(
      'div',
      { class: 'pane__head' },
      tab('notes', 'Notes'),
      tab('blank', 'Blank window'),
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Close side window', onClick: () => this.setSide('off') }, 'Close'),
    )
  }

  // ---- toolbar -----------------------------------------------------------

  private renderBar(): void {
    const bar = this.barEl
    bar.replaceChildren()

    const tools = h('div', { class: 'grp', role: 'group', 'aria-label': 'Tools' })
    ;(['pen', 'highlighter', 'eraser'] as Tool[]).forEach((t) =>
      tools.append(
        h(
          'button',
          {
            class: 'btn btn--tool' + (this.tool === t ? ' is-on' : ''),
            type: 'button',
            'aria-pressed': this.tool === t,
            onClick: () => this.setTool(t),
          },
          t === 'pen' ? 'Pen' : t === 'highlighter' ? 'Marker' : 'Eraser',
        ),
      ),
    )

    const colors = h('div', { class: 'grp', role: 'group', 'aria-label': 'Colour' })
    PALETTE.forEach((c) => {
      const b = h('button', {
        class: 'swatch' + (this.color === c ? ' is-on' : ''),
        type: 'button',
        'aria-label': `Colour ${c}`,
        'aria-pressed': this.color === c,
        onClick: () => {
          this.color = c
          if (this.tool === 'eraser') this.tool = 'pen'
          this.renderBar()
        },
      })
      b.style.setProperty('--c', c)
      colors.append(b)
    })

    const sizes = h('div', { class: 'grp', role: 'group', 'aria-label': 'Size' })
    ;[0, 1, 2].forEach((i) => {
      const dot = h('span', { class: 'dot' })
      dot.style.setProperty('--d', `${10 + i * 8}px`)
      sizes.append(
        h(
          'button',
          {
            class: 'btn btn--size' + (this.sizeIdx[this.tool] === i ? ' is-on' : ''),
            type: 'button',
            'aria-label': ['Small', 'Medium', 'Large'][i],
            'aria-pressed': this.sizeIdx[this.tool] === i,
            onClick: () => {
              this.sizeIdx[this.tool] = i
              this.renderBar()
            },
          },
          dot,
        ),
      )
    })

    const edit = h(
      'div',
      { class: 'grp' },
      this.undoBtn,
      this.redoBtn,
      h('button', { class: 'btn', type: 'button', onClick: () => this.active.clearPage() }, 'Clear'),
    )

    const parts: HTMLElement[] = [tools, colors, sizes, edit]

    if (this.cfg.kind === 'exercise') {
      parts.push(
        h(
          'div',
          { class: 'grp' },
          h('button', { class: 'btn btn--mode' + (this.draw ? ' is-on' : ''), type: 'button', 'aria-pressed': this.draw, onClick: () => this.setDraw(!this.draw) }, this.draw ? 'Pen mode (page locked)' : 'Scroll mode (pen off)'),
          h('button', { class: 'btn', type: 'button', onClick: () => this.addPage() }, 'New screen'),
          h('button', { class: 'btn', type: 'button', onClick: () => this.reloadSite() }, 'Reload'),
        ),
      )
    } else {
      const sel = h('select', { class: 'sel', 'aria-label': 'Page background', onChange: (e: Event) => this.setBackground((e.target as HTMLSelectElement).value as Background) })
      const cur = this.active.currentPage?.bg ?? 'white'
      BACKGROUNDS.forEach((b) => sel.append(h('option', { value: b.id, selected: b.id === cur }, b.label)))
      parts.push(h('div', { class: 'grp' }, sel))
    }

    parts.push(
      h(
        'div',
        { class: 'grp' },
        h('button', { class: 'btn' + (this.board?.side.mode === 'notes' ? ' is-on' : ''), type: 'button', onClick: () => this.setSide(this.board.side.mode === 'notes' ? 'off' : 'notes') }, 'Notes'),
        h('button', { class: 'btn' + (this.board?.side.mode === 'blank' ? ' is-on' : ''), type: 'button', onClick: () => this.setSide(this.board.side.mode === 'blank' ? 'off' : 'blank') }, 'Blank'),
        h('button', { class: 'btn' + (this.fingerOk ? ' is-on' : ''), type: 'button', 'aria-pressed': this.fingerOk, title: 'With a stylus, fingers are ignored (palm rejection). Turn on to draw with a finger too.', onClick: () => { this.fingerOk = !this.fingerOk; this.renderBar() } }, 'Finger'),
      ),
      h(
        'div',
        { class: 'grp' },
        this.exportBtn,
        h('button', { class: 'btn', type: 'button', onClick: () => void this.toggleFullscreen() }, 'Full'),
        h('button', { class: 'btn', type: 'button', onClick: () => this.setBarHidden(true) }, 'Hide bar'),
      ),
      
    )
    bar.append(...parts)
    this.refreshHistoryButtons()
    this.refreshStatus()
  }

  private setBarHidden(hide: boolean): void {
    this.barEl.hidden = hide
    this.barFab.hidden = !hide
    requestAnimationFrame(() => {
      this.main.refit()
      this.scratch.refit()
    })
  }

  private setTool(t: Tool): void {
    this.tool = t
    this.renderBar()
  }

  private setBackground(bg: Background): void {
    const surf = this.active
    const prev = surf.currentPage?.bg
    surf.setBackground(bg)
    // keep ink visible: black ink on a blackboard is invisible, white chalk on white too
    if (isDark(bg) && this.color === PALETTE[0]) this.color = PALETTE[1]
    else if (prev && isDark(prev) && !isDark(bg) && this.color === PALETTE[1]) this.color = PALETTE[0]
    this.renderBar()
  }

  // ---- exercise mode -----------------------------------------------------

  private setDraw(on: boolean): void {
    this.draw = on
    this.main.setPassThrough(!on)
    this.mainBox.classList.toggle('is-drawing', on)
    if (this.barEl.childElementCount) this.renderBar()
  }

  private reloadSite(): void {
    if (this.iframe && this.cfg.site) this.iframe.src = this.cfg.site
  }

  // ---- pages -------------------------------------------------------------

  private selectPage(i: number): void {
    if (i < 0 || i >= this.board.pages.length) return
    this.pageIdx = i
    this.attachPage()
    this.renderBar()
    this.renderSide()
  }

  private addPage(): void {
    const bg: Background = this.cfg.kind === 'exercise' ? 'none' : (this.page.bg === 'none' ? 'white' : this.page.bg)
    this.board.pages.splice(this.pageIdx + 1, 0, newPage(bg, this.cfg.site ?? undefined))
    this.touch('main')
    this.selectPage(this.pageIdx + 1)
  }

  private duplicatePage(): void {
    const src = this.page
    const copy: Page = {
      id: uid(),
      bg: src.bg,
      site: src.site,
      strokes: src.strokes.map((s) => ({ ...s, id: uid(), pts: [...s.pts] })),
    }
    this.board.pages.splice(this.pageIdx + 1, 0, copy)
    this.touch('main')
    this.selectPage(this.pageIdx + 1)
  }

  private async deletePage(): Promise<void> {
    if (this.board.pages.length <= 1) {
      this.main.clearPage()
      return
    }
    if (this.page.strokes.length > 0) {
      const ok = await modal('Delete this page?', 'Everything written on this page will be removed.', [
        { label: 'Delete page', value: true, kind: 'danger' },
        { label: 'Keep it', value: false },
      ])
      if (!ok) return
    }
    this.hists.delete(this.page.id)
    this.board.pages.splice(this.pageIdx, 1)
    this.pageIdx = Math.min(this.pageIdx, this.board.pages.length - 1)
    this.touch('main')
    this.attachPage()
    this.renderBar()
    this.renderSide()
  }

  // ---- side pane ---------------------------------------------------------

  private setSide(mode: SideMode): void {
    this.board.side.mode = mode
    this.touch('main')
    this.applySide()
    this.renderBar()
  }

  private applySide(): void {
    const { mode, frac } = this.board.side
    this.workEl.classList.toggle('has-pane', mode !== 'off')
    this.paneEl.style.width = `${Math.round(frac * 100)}%`
    this.paneEl.querySelectorAll<HTMLElement>('[data-side]').forEach((b) => b.classList.toggle('is-on', b.dataset.side === mode))
    this.paneBody.replaceChildren()
    if (mode === 'notes') this.paneBody.append(this.notesEl)
    if (mode === 'blank') this.paneBody.append(this.scratch.el)
    if (mode !== 'blank' && this.active === this.scratch) this.setActive(this.main)
    requestAnimationFrame(() => {
      this.main.refit()
      this.scratch.refit()
    })
  }

  private wireSplitter(): void {
    const setFrac = (f: number) => {
      this.board.side.frac = Math.min(0.6, Math.max(0.2, f))
      this.paneEl.style.width = `${Math.round(this.board.side.frac * 100)}%`
    }
    let dragging = false
    this.splitter.addEventListener('pointerdown', (e) => {
      dragging = true
      this.splitter.setPointerCapture(e.pointerId)
      e.preventDefault()
    })
    this.splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return
      const r = this.workEl.getBoundingClientRect()
      setFrac((r.right - e.clientX) / r.width)
    })
    const end = (e: PointerEvent) => {
      if (!dragging) return
      dragging = false
      try {
        this.splitter.releasePointerCapture(e.pointerId)
      } catch {
        /* released */
      }
      this.touch('main')
    }
    this.splitter.addEventListener('pointerup', end)
    this.splitter.addEventListener('pointercancel', end)
    this.splitter.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') setFrac(this.board.side.frac + 0.03)
      else if (e.key === 'ArrowRight') setFrac(this.board.side.frac - 0.03)
      else return
      e.preventDefault()
      this.touch('main')
    })
  }

  // ---- sidebar -----------------------------------------------------------

  private renderSide(): void {
    if (!this.board) return
    const side = this.sideEl
    side.classList.toggle('is-collapsed', this.sideCollapsed)
    side.replaceChildren()

    const toggle = h(
      'button',
      {
        class: 'btn btn--toggle',
        type: 'button',
        'aria-expanded': !this.sideCollapsed,
        'aria-label': this.sideCollapsed ? 'Open sidebar' : 'Collapse sidebar',
        onClick: () => {
          this.sideCollapsed = !this.sideCollapsed
          lsSet(LS_SIDE, this.sideCollapsed ? 'collapsed' : 'open')
          this.renderSide()
          requestAnimationFrame(() => {
            this.main.refit()
            this.scratch.refit()
          })
        },
      },
      this.sideCollapsed ? '»' : '«  Collapse',
    )
    side.append(toggle)

    if (this.sideCollapsed) {
      // rail: just the page numbers
      const rail = h('div', { class: 'rail' })
      this.board.pages.forEach((_, i) =>
        rail.append(
          h('button', { class: 'btn btn--rail' + (i === this.pageIdx ? ' is-on' : ''), type: 'button', 'aria-label': `Page ${i + 1}`, onClick: () => this.selectPage(i) }, String(i + 1)),
        ),
      )
      rail.append(h('button', { class: 'btn btn--rail', type: 'button', 'aria-label': 'Add page', onClick: () => this.addPage() }, '+'))
      side.append(rail)
      return
    }

    const tabs = h(
      'div',
      { class: 'tabs', role: 'tablist' },
      h('button', { class: 'btn btn--tab' + (this.sideTab === 'pages' ? ' is-on' : ''), role: 'tab', 'aria-selected': this.sideTab === 'pages', type: 'button', onClick: () => { this.sideTab = 'pages'; this.renderSide() } }, this.cfg.kind === 'exercise' ? 'Screens' : 'Pages'),
      h('button', { class: 'btn btn--tab' + (this.sideTab === 'boards' ? ' is-on' : ''), role: 'tab', 'aria-selected': this.sideTab === 'boards', type: 'button', onClick: () => { this.sideTab = 'boards'; this.renderSide() } }, 'Boards'),
    )
    side.append(h('div', { class: 'side__title' }, h('label', { class: 'side__label', for: 'board-title' }, 'Board name'), this.titleInput))
    side.append(tabs)
    side.append(this.sideTab === 'pages' ? this.renderPages() : this.renderBoards())
    side.append(h('div', { class: 'side__foot' }, this.exportBadge, this.statusEl))
  }

  private renderPages(): HTMLElement {
    const wrap = h('div', { class: 'side__body' })
    const actions = h(
      'div',
      { class: 'grp' },
      h('button', { class: 'btn', type: 'button', onClick: () => this.addPage() }, this.cfg.kind === 'exercise' ? 'New screen' : 'Add page'),
      h('button', { class: 'btn', type: 'button', onClick: () => this.duplicatePage() }, 'Copy'),
      h('button', { class: 'btn', type: 'button', onClick: () => void this.deletePage() }, 'Delete'),
    )
    wrap.append(actions)
    this.board.pages.forEach((p, i) => {
      const cv = h('canvas', { class: 'thumb', width: '240', height: '135' })
      const ctx = cv.getContext('2d')
      if (ctx) {
        const k = cv.width / PAGE_W
        ctx.fillStyle = '#eef0f4'
        ctx.fillRect(0, 0, cv.width, cv.height)
        ctx.setTransform(k, 0, 0, k, 0, 0)
        drawBackground(ctx, p.bg)
        drawStrokes(ctx, p.strokes)
      }
      wrap.append(
        h(
          'button',
          { class: 'pagebtn' + (i === this.pageIdx ? ' is-on' : ''), type: 'button', 'aria-label': `Open page ${i + 1}`, onClick: () => this.selectPage(i) },
          cv,
          h('span', { class: 'pagebtn__n' }, `${this.cfg.kind === 'exercise' ? 'Screen' : 'Page'} ${i + 1}`),
        ),
      )
    })
    void PAGE_H
    return wrap
  }

  private renderBoards(): HTMLElement {
    const wrap = h('div', { class: 'side__body' })
    wrap.append(h('button', { class: 'btn btn--primary', type: 'button', onClick: () => void this.newBoardClicked() }, 'New board'))
    wrap.append(h('p', { class: 'hint' }, 'Boards stay only in this browser. Save a PDF, then delete the board when you no longer need it.'))
    for (const b of this.boardList) {
      const cur = b.id === this.board.id
      const need = needsExport(b) && (cur ? hasInk(this.board) : b.pageCount > 0)
      wrap.append(
        h(
          'div',
          { class: 'boardrow' + (cur ? ' is-on' : '') },
          h('button', { class: 'boardrow__open', type: 'button', onClick: () => void this.openBoard(b.id) },
            h('span', { class: 'boardrow__t' }, b.title || 'Untitled'),
            h('span', { class: 'boardrow__m' }, `${b.pageCount} ${b.pageCount === 1 ? 'page' : 'pages'} · ${fmtDate(b.updatedAt)}`),
            h('span', { class: 'badge ' + (need ? 'is-warn' : 'is-ok') }, need ? 'Not saved as PDF' : 'PDF saved'),
          ),
          h('button', { class: 'btn btn--danger', type: 'button', 'aria-label': `Delete ${b.title}`, onClick: () => void this.deleteBoardClicked(b.id) }, 'Delete'),
        ),
      )
    }
    return wrap
  }

  private async refreshBoardList(): Promise<void> {
    this.boardList = (await listBoards()).filter((x) => x.kind === this.cfg.kind)
  }

  private async newBoardClicked(): Promise<void> {
    await this.saver.flush()
    await this.createBoard()
    this.sideTab = 'pages'
    this.renderSide()
    this.renderBar()
  }

  private async openBoard(id: string): Promise<void> {
    if (id === this.board.id) return
    await this.saver.flush()
    const b = await getBoard(id)
    if (!b) {
      toast('That board could not be opened.')
      return
    }
    await this.openLoaded(b)
    this.sideTab = 'pages'
    this.renderSide()
    this.renderBar()
  }

  private async deleteBoardClicked(id: string): Promise<void> {
    await this.saver.flush()
    const b = await getBoard(id)
    if (!b) return
    let choice: 'export' | 'delete' | 'cancel' = 'delete'
    if (needsExport(b) && hasInk(b)) {
      choice = await modal<'export' | 'delete' | 'cancel'>(
        'Delete this board?',
        `“${b.title}” has not been saved as a PDF since you last changed it. Deleting removes it from this device for good.`,
        [
          { label: 'Save PDF first', value: 'export', kind: 'primary' },
          { label: 'Delete anyway', value: 'delete', kind: 'danger' },
          { label: 'Cancel', value: 'cancel' },
        ],
      )
    } else {
      choice = await modal<'export' | 'delete' | 'cancel'>('Delete this board?', `“${b.title}” will be removed from this device.`, [
        { label: 'Delete board', value: 'delete', kind: 'danger' },
        { label: 'Cancel', value: 'cancel' },
      ])
    }
    if (choice === 'cancel') return
    if (choice === 'export') {
      await this.exportBoard(b)
      return
    }
    await this.removeBoard(id)
  }

  private async removeBoard(id: string): Promise<void> {
    this.saver.cancel(id)
    await deleteBoard(id)
    await this.refreshBoardList()
    if (id === this.board.id) {
      const next = this.boardList[0] ? await getBoard(this.boardList[0].id) : undefined
      if (next) await this.openLoaded(next)
      else await this.createBoard()
    }
    this.renderSide()
    this.renderBar()
    toast('Board deleted from this device.')
  }

  // ---- export ------------------------------------------------------------

  private async exportPdf(): Promise<void> {
    await this.exportBoard(this.board)
  }

  private async exportBoard(b: Board): Promise<void> {
    toast('Preparing PDF…')
    try {
      const blob = await boardToPdf(b)
      downloadBlob(blob, safeFileName(b.title))
      b.exportedAt = Date.now()
      if (b.id === this.board.id) this.board.exportedAt = b.exportedAt
      await putBoard(b)
      await this.refreshBoardList()
      this.renderSide()
      this.refreshStatus()
    } catch {
      toast('PDF could not be created. Your board is still safe on this device.')
      return
    }
    const del = await modal<boolean>(
      'PDF saved',
      'The PDF is in your downloads. Delete this board from this device now? You can also keep it and delete it later from the Boards tab.',
      [
        { label: 'Keep board', value: false, kind: 'primary' },
        { label: 'Delete board', value: true, kind: 'danger' },
      ],
    )
    if (del) await this.removeBoard(b.id)
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      toast('Full screen is not allowed here.')
    }
  }

  // ---- keyboard ----------------------------------------------------------

  private onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement | null
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return
    const mod = e.ctrlKey || e.metaKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) this.active.redo()
      else this.active.undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      this.active.redo()
    } else if (!mod && e.key === 'p') this.setTool('pen')
    else if (!mod && e.key === 'h') this.setTool('highlighter')
    else if (!mod && e.key === 'e') this.setTool('eraser')
  }
}
