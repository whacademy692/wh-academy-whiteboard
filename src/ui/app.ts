import { History } from '../core/history'
import { BRAND_NAME, loadLogo, onLogoReady } from '../core/brand'
import { setBrand } from '../core/brandstate'
import { defaultNames, PPU_DEFAULT, PPU_MAX, PPU_MIN, resolvePlane } from '../core/plane'
import { drawBackground, drawShape, drawStrokes } from '../core/render'
import { SHAPE_GROUPS, SHAPE_LABELS, buildShape } from '../core/shapes'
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
import { FONTS, type FontStyle } from '../core/fonts'
import { EXAMPLES, VIEW_PRESETS, defaultView, namedPoints, parseObj } from '../core/three'
import {
  BACKGROUNDS,
  ERASER_SIZES,
  HIGHLIGHTER_SIZES,
  PALETTE,
  PEN_SIZES,
  TEXT_SIZES,
  MORE_COLORS,
  HIGHLIGHT_COLORS,
  hasInk,
  isDark,
  isPlane,
  needsExport,
  newBoard,
  newPage,
  uid,
  type Background,
  type Board,
  type BoardKind,
  type BoardSummary,
  type Page,
  type PlaneOpts,
  type ShapeKind,
  type SideMode,
  type Tool,
  pageSize,
} from '../core/types'
import { boardToPdf, downloadBlob, safeFileName, savePdf } from '../export/pdf'
import { h, modal, toast } from './dom'
import { isPC, keyName } from '../core/richtext'

export interface AppConfig {
  kind: BoardKind
  /** exercise mode: the site page shown under the ink */
  site: string | null
  /** opened inside a page of the site: show a "Back to page" button */
  embed?: boolean
}

type Dock = 'top' | 'bottom' | 'left' | 'right'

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
    embed: q.get('embed') === '1',
  }
}

const LS_SIDE = 'whb:sidebar'
const LS_DOCK = 'whb:dock'
const LS_STYLE = 'whb:style'
const TEXT_PX: readonly number[] = TEXT_SIZES
const OBJ_COLORS = ['#dc2626', '#2563eb', '#16a34a', '#7c3aed', '#ea580c', '#0891b2', '#db2777']

function readStyle(): { rub: boolean; textSize: number; font: FontStyle } {
  const d = { rub: true, textSize: 4, font: {} as FontStyle }
  try {
    return { ...d, ...(JSON.parse(lsGet(LS_STYLE) ?? '{}') as object) }
  } catch {
    return d
  }
}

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
  private penColor: string = PALETTE[0]
  private markColor: string = HIGHLIGHT_COLORS[0]
  private pointLabel = true
  private pointCoords = true
  private get color(): string {
    return this.tool === 'highlighter' ? this.markColor : this.penColor
  }
  private set color(c: string) {
    if (this.tool === 'highlighter') this.markColor = c
    else this.penColor = c
  }
  private sizeIdx: Record<Tool, number> = { pen: 1, highlighter: 1, eraser: 1, shape: 0, hand: 1, text: readStyle().textSize, point: 0, select: 1 }
  private rub = readStyle().rub
  private font: FontStyle = readStyle().font
  private dock: Dock = (['top', 'bottom', 'left', 'right'] as const).find((d) => d === lsGet(LS_DOCK)) ?? (window.innerWidth < 600 ? 'left' : 'top')
  private flyOpen = false
  private quickShut = false
  private spinning = 0
  private panel3dShut = false
  private err3d = ''
  private readonly flyEl = h('div', { class: 'fly' })
  private readonly panel3d = h('div', { class: 'panel3d', hidden: true })
  private colEl = h('div', { class: 'col' })
  private shapeKind: ShapeKind = 'line'
  private shapeFill = false
  private panel: 'none' | 'shapes' | 'page' | 'colors' = 'none'
  private readonly subEl = h('div', { class: 'subbar' })
  private readonly zoomEl = h('div', { class: 'zoombar', role: 'group', 'aria-label': 'Zoom' })
  private fitBtn = h('button', { class: 'btn', type: 'button', onClick: () => this.main.fitPage() }, 'Page')
  private widthBtn = h('button', { class: 'btn', type: 'button', title: 'Fit the page width (scroll down for the rest)', onClick: () => this.main.fitWidth() }, 'Width')
  private zoomLabel = h('button', { class: 'btn btn--zoom', type: 'button', title: 'Fit the whole page', onClick: () => this.main.fitPage() }, '100%')
  private fingerOk = false
  private sideTab: 'pages' | 'boards' = 'pages'
  private sideCollapsed = lsGet(LS_SIDE) ? lsGet(LS_SIDE) === 'collapsed' : window.innerWidth < 1100
  private boardList: BoardSummary[] = []
  private draw = false // exercise mode: ink on (page locked) or off (page scrolls)
  private iframe: HTMLIFrameElement | null = null
  private readonly barFab = h('div', { class: 'mini', role: 'toolbar', 'aria-label': 'Quick tools' })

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
  private exportTick = h('span', { class: 'tick', 'aria-hidden': 'true' })
  private exportBtn = h('button', { class: 'btn btn--primary', type: 'button', onClick: () => void this.exportPdf() }, 'Save PDF', this.exportTick)
  private exporting = false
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
      onFocus: (s: Surface) => {
        this.stopSpin()
        this.setActive(s)
        if (this.flyOpen) {
          this.flyOpen = false
          this.renderBar()
        }
      },
      onHistory: () => this.refreshHistoryButtons(),
      onSelect: () => {
        if (this.tool === 'select') this.renderBar()
      },
    }
    this.main = new Surface({
      ...common,
      onChange: () => this.touch('main'),
      onView: () => this.refreshZoom(),
      viewLocked: this.cfg.kind === 'exercise',
    })
    this.scratch = new Surface({ ...common, onChange: () => this.touch('scratch'), viewLocked: true })
    this.active = this.main
  }

  // ---- start-up ----------------------------------------------------------

  async start(): Promise<void> {
    void requestPersistence()
    loadLogo()
    onLogoReady(() => {
      this.main.render()
      this.scratch.render()
      this.renderSide()
    })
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
    // toolbar buttons and colours must not take the focus from a label that is being typed
    this.root.addEventListener('mousedown', (e) => {
      if (this.active.textOpen && (e.target as HTMLElement).closest('button')) e.preventDefault()
    }, true)
  }

  private async createBoard(): Promise<void> {
    const stamp = new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    const title = this.cfg.kind === 'exercise' ? `Exercise class ${stamp}` : `Whiteboard ${stamp}`
    const b = newBoard(title, this.cfg.kind, this.cfg.site ?? undefined)
    if (this.cfg.kind !== 'exercise') this.main.matchScreen(b.pages[0])
    await putBoard(b)
    await this.openLoaded(b)
  }

  private async openLoaded(b: Board): Promise<void> {
    await this.saver.flush()
    b.kind = b.kind ?? 'board'
    for (const pg of [...b.pages, b.scratch]) if ((pg.bg as string) === 'axes') pg.bg = 'plane2d'
    setBrand(b.brand !== false)
    this.board = b
    this.pageIdx = 0
    this.hists.clear()
    void setLastBoardId(this.cfg.kind, b.id).catch(() => undefined)
    this.titleInput.value = b.title
    this.notesEl.value = b.notes
    this.attachPage()
    this.main.refit()
    this.applySide()
    this.renderBar()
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
      this.tool === 'text'
        ? TEXT_PX[i] ?? 42
        : this.tool === 'highlighter'
          ? HIGHLIGHTER_SIZES[i]
          : this.tool === 'eraser'
            ? ERASER_SIZES[i]
            : PEN_SIZES[i]
    return {
      tool: this.tool,
      color: this.color,
      size,
      rub: this.rub,
      font: this.font,
      shape: this.shapeKind,
      fill: this.shapeFill,
      pointLabel: this.pointLabel,
      pointCoords: this.pointCoords,
    }
  }

  private attachPage(): void {
    this.stopSpin()
    this.err3d = ''
    this.main.setPage(this.page, this.histFor(this.page))
    this.scratch.setPage(this.board.scratch, this.histFor(this.board.scratch))
    this.setActive(this.main)
  }

  private setActive(s: Surface): void {
    const changed = this.active !== s
    this.active = s
    this.main.setFocused(s === this.main)
    this.scratch.setFocused(s === this.scratch)
    this.refreshHistoryButtons()
    if (changed && this.board) this.renderSub()
  }

  private saveStyle(): void {
    lsSet(LS_STYLE, JSON.stringify({ rub: this.rub, textSize: this.sizeIdx.text, font: this.font }))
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
    const ink = hasInk(this.board)
    this.exportBadge.textContent = need ? 'Not saved as PDF' : ink ? 'PDF saved' : 'Nothing drawn yet'
    this.exportBadge.classList.toggle('is-warn', need)
    this.exportBadge.classList.toggle('is-ok', !need)
    // The label never changes: the button always saves again. A tick shows the state.
    this.exportTick.textContent = !need && ink ? ' ✓' : ''
    this.exportBtn.title = !need && ink ? 'Saved before. Click to save a fresh PDF again.' : 'Save this board as a PDF'
  }

  // ---- shell -------------------------------------------------------------

  private buildShell(): void {
    this.root.classList.add('app')
    this.root.classList.toggle('is-exercise', this.cfg.kind === 'exercise')

    this.mainBox.append(this.main.el, this.zoomEl, this.barFab)
    if (this.cfg.kind === 'exercise' && this.cfg.site) {
      this.iframe = h('iframe', {
        class: 'site',
        title: 'Site page under the pen',
        src: this.cfg.site,
        allow: 'fullscreen',
        referrerpolicy: 'no-referrer',
      })
      this.main.frameEl.prepend(this.iframe)
      this.setDraw(false)
    }

    this.paneEl.append(this.buildPaneHeader(), this.paneBody)
    this.workEl.append(this.mainBox, this.splitter, this.paneEl)
    this.mainBox.append(this.panel3d)
    this.colEl.append(this.barEl, this.workEl, this.flyEl)
    this.root.append(this.sideEl, this.colEl)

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
    this.renderZoom()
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
    const rail = this.dock === 'left' || this.dock === 'right'
    this.colEl.className = `col dock-${this.dock}`
    this.flyEl.replaceChildren()
    this.flyEl.hidden = !(rail && this.flyOpen && !bar.hidden)
    const exercise = this.cfg.kind === 'exercise'

    const toolBtn = (t: Tool, label: string, extra = '') =>
      h(
        'button',
        {
          class: 'btn btn--tool' + (this.tool === t ? ' is-on' : '') + extra,
          type: 'button',
          'aria-pressed': this.tool === t,
          onClick: () => this.toolClicked(t),
        },
        label,
      )
    const tools = h('div', { class: 'grp', role: 'group', 'aria-label': 'Tools' })
    tools.append(toolBtn('pen', 'Pen'), toolBtn('highlighter', 'Marker'), toolBtn('eraser', 'Eraser'))
    tools.append(
      h(
        'button',
        {
          class: 'btn btn--tool' + (this.tool === 'shape' ? ' is-on' : ''),
          type: 'button',
          'aria-pressed': this.tool === 'shape',
          'aria-expanded': this.panel === 'shapes',
          title: 'Draw shapes and diagrams',
          onClick: () => {
            this.tool = 'shape'
            this.main.clearSelection()
            this.panel = this.panel === 'shapes' ? 'none' : 'shapes'
            if (rail) this.flyOpen = this.panel === 'shapes' || !this.flyOpen
            this.renderBar()
          },
        },
        `Shapes ${this.panel === 'shapes' ? '▴' : '▾'}`,
      ),
    )
    if (this.tool === 'shape') {
      tools.append(
        h(
          'button',
          {
            class: 'btn' + (this.shapeFill ? ' is-on' : ''),
            type: 'button',
            'aria-pressed': this.shapeFill,
            title: 'Colour the inside of closed shapes lightly',
            onClick: () => {
              this.shapeFill = !this.shapeFill
              this.renderBar()
            },
          },
          'Fill',
        ),
      )
    }
    tools.append(toolBtn('text', 'Text'))
    if (!exercise) tools.append(toolBtn('select', 'Select'), toolBtn('point', 'Point'), toolBtn('hand', this.main.is3D ? 'Rotate' : 'Move'))

    const colors = h('div', { class: 'grp', role: 'group', 'aria-label': 'Colour' })
    const quick: readonly string[] = this.tool === 'highlighter' ? HIGHLIGHT_COLORS : PALETTE
    const swatch = (c: string) => {
      const b = h('button', {
        class: 'swatch' + (this.color.toLowerCase() === c.toLowerCase() ? ' is-on' : ''),
        type: 'button',
        'aria-label': `Colour ${c}`,
        'aria-pressed': this.color.toLowerCase() === c.toLowerCase(),
        onClick: () => this.pickColor(c),
      })
      b.style.setProperty('--c', c)
      return b
    }
    quick.forEach((c) => colors.append(swatch(c)))
    if (!quick.some((c) => c.toLowerCase() === this.color.toLowerCase())) colors.append(swatch(this.color))
    colors.append(
      h(
        'button',
        {
          class: 'btn' + (this.panel === 'colors' ? ' is-on' : ''),
          type: 'button',
          'aria-expanded': this.panel === 'colors',
          title: 'Many more colours, and your own colour',
          onClick: () => {
            this.panel = this.panel === 'colors' ? 'none' : 'colors'
            this.renderBar()
          },
        },
        `Colours ${this.panel === 'colors' ? '▴' : '▾'}`,
      ),
    )

    const sizes = h('div', { class: 'grp', role: 'group', 'aria-label': 'Size' })
    const sizeTool: Tool = this.tool === 'hand' ? 'pen' : this.tool
    sizes.hidden = this.tool === 'text' || this.tool === 'select'
    const eraseKind = (v: boolean, label: string, hint: string) =>
      h('button', { class: 'btn' + (this.rub === v ? ' is-on' : ''), type: 'button', title: hint, 'aria-pressed': this.rub === v, onClick: () => { this.rub = v; this.saveStyle(); this.renderBar(); this.renderQuick() } }, label)
    ;[0, 1, 2].forEach((i) => {
      const dot = h('span', { class: 'dot' })
      dot.style.setProperty('--d', `${10 + i * 8}px`)
      sizes.append(
        h(
          'button',
          {
            class: 'btn btn--size' + (this.sizeIdx[sizeTool] === i ? ' is-on' : ''),
            type: 'button',
            'aria-label': ['Small', 'Medium', 'Large'][i],
            'aria-pressed': this.sizeIdx[sizeTool] === i,
            onClick: () => {
              this.sizeIdx[sizeTool] = i
              this.renderBar()
              this.renderQuick()
            },
          },
          dot,
        ),
      )
    })
    if (this.tool === 'eraser') sizes.append(eraseKind(true, 'Rub', 'Rub out only the part under the eraser'), eraseKind(false, 'Whole', 'Remove the whole drawing that is touched'))

    const edit = h(
      'div',
      { class: 'grp' },
      this.undoBtn,
      this.redoBtn,
      h('button', { class: 'btn', type: 'button', onClick: () => this.active.clearPage() }, 'Clear'),
    )

    const parts: HTMLElement[] = [tools, colors, sizes, edit]

    if (exercise) {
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
      parts.push(
        h(
          'div',
          { class: 'grp' },
          h(
            'button',
            {
              class: 'btn' + (this.panel === 'page' ? ' is-on' : ''),
              type: 'button',
              'aria-expanded': this.panel === 'page',
              title: 'Background, graph paper, portrait or landscape, logo',
              onClick: () => {
                this.panel = this.panel === 'page' ? 'none' : 'page'
                this.renderBar()
              },
            },
            `Page ${this.panel === 'page' ? '▴' : '▾'}`,
          ),
        ),
      )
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
        h('button', { class: 'btn', type: 'button', title: 'Shrink the toolbar to a small icon', onClick: () => this.setBarHidden(true) }, 'Icon'),
        this.dockPicker(),
      ),
    )
    const back = this.cfg.embed ? h('button', { class: 'btn btn--back', type: 'button', onClick: () => void this.backToPage() }, rail ? '← Back' : '← Back to page') : null
    if (rail) {
      // a narrow rail of tools; colours, sizes and the rest open beside it
      tools.querySelectorAll('button').forEach((b) => {
        if (b.textContent?.startsWith('Shapes')) b.textContent = 'Shapes'
      })
      const dot = h('button', { class: 'swatch', type: 'button', 'aria-label': 'Colour and options' })
      dot.style.setProperty('--c', this.color)
      dot.addEventListener('click', () => this.toggleFly())
      this.exportBtn.firstChild!.textContent = 'PDF'
      bar.append(
        ...[back, tools, dot, this.undoBtn, this.redoBtn, this.exportBtn, h('button', { class: 'btn' + (this.flyOpen ? ' is-on' : ''), type: 'button', onClick: () => this.toggleFly() }, 'Options')].filter((x) => x !== null),
      )
      const rest = parts.filter((p) => p !== tools && p !== edit)
      rest.forEach((p) => {
        if (p.contains(this.exportBtn)) p.querySelector('.btn--primary')?.remove()
      })
      this.flyEl.append(...rest, h('div', { class: 'grp' }, h('button', { class: 'btn', type: 'button', onClick: () => this.active.clearPage() }, 'Clear')), this.subEl)
    } else {
      this.exportBtn.firstChild!.textContent = 'Save PDF'
      if (back) bar.append(back)
      bar.append(...parts, this.subEl)
    }
    this.renderSub()
    this.refreshHistoryButtons()
    this.refreshStatus()
    this.syncCursor()
  }

  private pickColor(c: string): void {
    // while a label is being typed the colour goes to the selected words, or to what is typed next
    if (this.active.formatText('c', c)) {
      this.color = c
      this.renderBar()
      this.renderQuick()
      return
    }
    if (this.tool === 'select' && this.active.selection.length) this.active.recolorSelection(c)
    else if (this.tool === 'eraser' || this.tool === 'hand') this.tool = 'pen'
    this.color = c
    this.renderBar()
    this.renderQuick()
  }

  private toolClicked(t: Tool): void {
    if (this.dock === 'left' || this.dock === 'right') this.flyOpen = this.tool === t ? !this.flyOpen : true
    this.setTool(t)
  }

  private toggleFly(): void {
    this.flyOpen = !this.flyOpen
    this.renderBar()
  }

  private dockPicker(): HTMLElement {
    const sel = h('select', { class: 'sel', 'aria-label': 'Where the toolbar sits', title: 'Where the toolbar sits' })
    for (const [v, label] of [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right']] as const) sel.append(h('option', { value: v, selected: v === this.dock }, label))
    sel.addEventListener('change', () => {
      this.dock = sel.value as Dock
      lsSet(LS_DOCK, this.dock)
      this.flyOpen = false
      this.renderBar()
    })
    return sel
  }

  private async backToPage(): Promise<void> {
    this.stopSpin()
    this.active.commitText()
    await this.saver.flush()
    window.parent.postMessage({ type: 'wha-board-back' }, window.location.origin)
  }

  private syncCursor(): void {
    this.main.el.classList.toggle('is-hand', this.tool === 'hand')
    this.scratch.el.classList.toggle('is-hand', this.tool === 'hand')
  }

  // ---- second row: shapes, page settings, graph-paper settings ----------------

  private renderSub(): void {
    const sub = this.subEl
    sub.replaceChildren()
    this.barEl.querySelector(':scope > .tray')?.remove()
    this.flyEl.querySelector(':scope > .tray')?.remove()
    const host = this.dock === 'left' || this.dock === 'right' ? this.flyEl : this.barEl
    if (this.panel === 'shapes') host.append(this.shapesTray())
    if (this.panel === 'colors') host.append(this.colorsTray())
    const opts = this.toolOptions()
    if (opts) sub.append(opts)
    if (this.panel === 'page' && this.cfg.kind !== 'exercise') sub.append(this.pageSettings())
    const pg = this.active.currentPage
    if (pg && isPlane(pg.bg) && pg.bg !== 'plane3d' && this.cfg.kind !== 'exercise') sub.append(this.planeSettings(pg))
    this.render3dPanel()
    sub.hidden = sub.childElementCount === 0
    requestAnimationFrame(() => {
      this.main.refit()
      this.scratch.refit()
    })
  }

  /** A small row under the toolbar for the tool in use (text symbols, point labels). */
  private fontControls(onChange: (patch: FontStyle & { fs?: number }) => void, cur: FontStyle, fsIdx: number): HTMLElement {
    const wrap = h('div', { class: 'grp', role: 'group', 'aria-label': 'Text style' })
    const ff = h('select', { class: 'sel', 'aria-label': 'Font style' })
    FONTS.forEach((f) => ff.append(h('option', { value: f.id, selected: f.id === (cur.ff ?? 'sys') }, f.label)))
    ff.addEventListener('change', () => onChange({ ff: ff.value }))
    const fz = h('select', { class: 'sel', 'aria-label': 'Font size' })
    TEXT_PX.forEach((n, i) => fz.append(h('option', { value: String(i), selected: i === fsIdx }, `Size ${n}`)))
    fz.addEventListener('change', () => {
      this.sizeIdx.text = Number(fz.value)
      onChange({ fs: TEXT_PX[Number(fz.value)] })
    })
    const tg = (k: 'b' | 'i' | 'u', label: string, name: string, on: boolean) => {
      const b = h('button', { class: `btn btn--f${k}` + (on ? ' is-on' : ''), type: 'button', 'aria-pressed': on, 'aria-label': name, title: isPC() ? `${name} (${keyName(k)})` : name }, label)
      if (isPC()) b.append(h('kbd', {}, keyName(k)))
      b.addEventListener('mousedown', (e) => e.preventDefault())
      b.addEventListener('click', () => { if (!this.active.formatText(k)) onChange({ [k]: !on }) })
      return b
    }
    wrap.append(ff, fz, tg('b', 'B', 'Bold', cur.b !== false), tg('i', 'I', 'Italic', !!cur.i), tg('u', 'U', 'Underline', !!cur.u))
    return wrap
  }

  private toolOptions(): HTMLElement | null {
    if (this.tool === 'select') {
      const row = h('div', { class: 'psettings', role: 'group', 'aria-label': 'Selection' })
      const picked = this.active.selection
      const act = (label: string, fn: () => void, off = false, hint = '') => h('button', { class: 'btn', type: 'button', disabled: off, title: hint, onClick: () => { fn(); this.renderBar() } }, label)
      row.append(
        act('Duplicate', () => this.active.duplicateSelection(), !picked.length, 'Ctrl+D'),
        act('Copy', () => void this.active.copySelection(), !picked.length, 'Ctrl+C'),
        act('Paste', () => void this.active.paste(), false, 'Ctrl+V'),
        act('Delete', () => this.active.deleteSelection(), !picked.length, 'Delete key'),
        act('Select all', () => this.active.selectAll(), false, 'Ctrl+A'),
        h('span', { class: 'fld__t' }, picked.length ? `${picked.length} selected. Drag to move, round handle to resize, a colour recolours.` : 'Click a drawing, or drag a box around several.'),
      )
      const t = picked.find((x) => x.text)?.text
      if (t) {
        const idx = TEXT_PX.findIndex((n) => n >= t.fs - 0.5)
        row.append(this.fontControls((patch) => { this.active.restyleSelection(patch); this.renderBar() }, t, idx))
      }
      return row
    }
    if (this.tool === 'text') {
      const row = h('div', { class: 'psettings', role: 'group', 'aria-label': 'Text options' })
      row.append(
        this.fontControls((patch) => {
          const { fs: _fs, ...f } = patch
          this.font = { ...this.font, ...f }
          this.saveStyle()
          this.renderBar()
        }, this.font, this.sizeIdx.text),
        h('span', { class: 'fld__t' }, 'Click and type, then press Enter. Click a label to edit it, drag ✥ to move it, select words to colour or style them.'),
      )
      for (const sym of ['θ', 'α', 'β', 'π', 'λ', 'Δ', '∠', '°', '√', '²', '³', '±', '×', '÷', '≤', '≥', '≠', '∞', '→']) {
        const b = h('button', { class: 'btn btn--sym', type: 'button', 'aria-label': `Insert ${sym}` }, sym)
        // keep the focus in the text box while a symbol is inserted
        b.addEventListener('mousedown', (e) => e.preventDefault())
        b.addEventListener('click', () => this.active.insertText(sym))
        row.append(b)
      }
      return row
    }
    if (this.tool === 'point') {
      const row = h('div', { class: 'psettings', role: 'group', 'aria-label': 'Point labels' })
      const tg = (label: string, get: () => boolean, set: (v: boolean) => void, hint: string) => {
        const b = h('button', { class: 'btn' + (get() ? ' is-on' : ''), type: 'button', 'aria-pressed': get(), title: hint }, `${label}: ${get() ? 'On' : 'Off'}`)
        b.addEventListener('click', () => {
          set(!get())
          b.classList.toggle('is-on', get())
          b.setAttribute('aria-pressed', String(get()))
          b.textContent = `${label}: ${get() ? 'On' : 'Off'}`
        })
        return b
      }
      row.append(
        h('span', { class: 'fld__t' }, 'Click to put a point.'),
        tg('Letter', () => this.pointLabel, (v) => (this.pointLabel = v), 'Write A, B, C next to each point'),
        tg('Coordinates', () => this.pointCoords, (v) => (this.pointCoords = v), 'Write (x, y) next to the point on a graph'),
      )
      return row
    }
    return null
  }

  private colorsTray(): HTMLElement {
    const wrap = h('div', { class: 'tray tray--colors', role: 'group', 'aria-label': 'Colours' })
    const input = h('input', { class: 'colorin', type: 'color', value: /^#[0-9a-f]{6}$/i.test(this.color) ? this.color : '#2563eb', 'aria-label': 'Choose any colour' })
    input.addEventListener('input', () => {
      this.color = input.value
      if (this.tool === 'eraser' || this.tool === 'hand') this.tool = 'pen'
    })
    input.addEventListener('change', () => this.renderBar())
    wrap.append(
      h('div', { class: 'tray__head' }, h('span', { class: 'tray__hint' }, 'Pick a colour, or make your own:'), input, h('button', { class: 'btn', type: 'button', onClick: () => { this.panel = 'none'; this.renderBar() } }, 'Close')),
    )
    const grid = (list: readonly string[]) => {
      const g = h('div', { class: 'cgrid' })
      list.forEach((c) => {
        const b = h('button', {
          class: 'swatch' + (this.color.toLowerCase() === c.toLowerCase() ? ' is-on' : ''),
          type: 'button',
          'aria-label': `Colour ${c}`,
          onClick: () => this.pickColor(c),
        })
        b.style.setProperty('--c', c)
        g.append(b)
      })
      return g
    }
    wrap.append(h('span', { class: 'tray__label' }, 'Marker colours'), grid(HIGHLIGHT_COLORS), h('span', { class: 'tray__label' }, 'All colours'), grid(MORE_COLORS))
    return wrap
  }

  private shapesTray(): HTMLElement {
    const wrap = h('div', { class: 'tray', role: 'group', 'aria-label': 'Shapes' })
    wrap.append(h('div', { class: 'tray__head' }, h('span', { class: 'tray__hint' }, 'Pick a shape, then drag on the page. Use Fill in the toolbar to colour the inside.'), h('button', { class: 'btn', type: 'button', onClick: () => { this.panel = 'none'; this.renderBar() } }, 'Close')))
    for (const g of SHAPE_GROUPS) {
      const row = h('div', { class: 'tray__row' }, h('span', { class: 'tray__label' }, g.label))
      for (const k of g.kinds) {
        const cv = h('canvas', { class: 'shapethumb', width: '96', height: '64', 'aria-hidden': 'true' })
        const ctx = cv.getContext('2d')
        if (ctx) {
          ctx.lineCap = 'round'
          const sq = k === 'square' || k === 'circle' || k === 'cube' || k === 'sphere'
          const paths = buildShape(k, { x0: sq ? 26 : 10, y0: 10, x1: sq ? 70 : 86, y1: 54, size: 3 })
          drawShape(ctx, '#1e293b', 3, { kind: k, paths, fill: false })
        }
        row.append(
          h(
            'button',
            {
              class: 'shapebtn' + (this.shapeKind === k ? ' is-on' : ''),
              type: 'button',
              'aria-pressed': this.shapeKind === k,
              onClick: () => {
                this.shapeKind = k
                this.tool = 'shape'
                this.panel = 'none' // the picker closes so the whole page is free to draw on
                this.renderBar()
              },
            },
            cv,
            h('span', { class: 'shapebtn__t' }, SHAPE_LABELS[k]),
          ),
        )
      }
      wrap.append(row)
    }
    return wrap
  }

  private pageSettings(): HTMLElement {
    const pg = this.active.currentPage
    const wrap = h('div', { class: 'psettings' })
    const sel = h('select', { class: 'sel', 'aria-label': 'Page background', onChange: (e: Event) => this.setBackground((e.target as HTMLSelectElement).value as Background) })
    BACKGROUNDS.forEach((b) => sel.append(h('option', { value: b.id, selected: b.id === (pg?.bg ?? 'white') }, b.label)))
    const port = pg?.orient === 'port' && !pg?.size
    const scr = !!pg?.size
    const land = !port && !scr
    wrap.append(
      h('label', { class: 'fld' }, h('span', {}, 'Background'), sel),
      h(
        'div',
        { class: 'grp', role: 'group', 'aria-label': 'Page shape' },
        h('button', { class: 'btn' + (scr ? ' is-on' : ''), type: 'button', 'aria-pressed': scr, title: 'Make the page exactly as big as the screen: no empty edges', onClick: () => this.fitToScreen() }, 'Fit to screen'),
        h('button', { class: 'btn' + (land ? ' is-on' : ''), type: 'button', 'aria-pressed': land, onClick: () => this.setOrientation('land') }, 'Landscape'),
        h('button', { class: 'btn' + (port ? ' is-on' : ''), type: 'button', 'aria-pressed': port, onClick: () => this.setOrientation('port') }, 'Portrait'),
      ),
      h(
        'button',
        {
          class: 'btn' + (this.board.brand !== false ? ' is-on' : ''),
          type: 'button',
          'aria-pressed': this.board.brand !== false,
          title: 'Show the W.H. Academy logo on every page and in the PDF',
          onClick: () => {
            this.board.brand = this.board.brand === false
            setBrand(this.board.brand !== false)
            this.main.render()
            this.scratch.render()
            this.touch('main')
            this.renderBar()
          },
        },
        'Logo on pages',
      ),
    )
    return wrap
  }

  private planeSettings(pg: Page): HTMLElement {
    const wrap = h('div', { class: 'psettings psettings--plane', role: 'group', 'aria-label': 'Graph settings' })
    const rp = resolvePlane(pg.bg, pg.plane)
    const dn = defaultNames(pg.bg)
    const surface = this.active
    const edit = (fn: (o: PlaneOpts) => void) => {
      const o: PlaneOpts = pg.plane ?? (pg.plane = {})
      fn(o)
      surface.planeChanged()
    }
    const nameInput = (label: string, key: 'xName' | 'yName' | 'zName', def: string) => {
      const inp = h('input', {
        class: 'fld__in',
        type: 'text',
        maxlength: '12',
        value: pg.plane?.[key] ?? def,
        placeholder: def,
        'aria-label': `${label} name`,
        autocomplete: 'off',
        spellcheck: 'false',
      })
      inp.addEventListener('input', () =>
        edit((o) => {
          const v = inp.value.trim()
          if (v) o[key] = v
          else delete o[key]
        }),
      )
      return h('label', { class: 'fld' }, h('span', {}, label), inp)
    }
    const kind = rp.kind
    wrap.append(
      nameInput(kind === 'argand' ? 'Real' : 'Name x', 'xName', dn.x),
      nameInput(kind === 'argand' ? 'Imag.' : 'Name y', 'yName', dn.y),
    )
    if (kind === 'plane3d') wrap.append(nameInput('Name z', 'zName', dn.z))

    const toggle = (label: string, key: 'grid' | 'numbers' | 'snap', cur: boolean, hint: string) => {
      let on = cur
      const b = h(
        'button',
        {
          class: 'btn' + (on ? ' is-on' : ''),
          type: 'button',
          'aria-pressed': on,
          title: hint,
          onClick: () => {
            on = !on
            b.classList.toggle('is-on', on)
            b.setAttribute('aria-pressed', String(on))
            b.textContent = `${label}: ${on ? 'On' : 'Off'}`
            edit((o) => {
              o[key] = on
            })
          },
        },
        `${label}: ${on ? 'On' : 'Off'}`,
      )
      return b
    }
    wrap.append(
      toggle('Grid', 'grid', rp.grid, 'Show or hide the grid lines (axes stay)'),
      ...(kind === 'plane3d' ? [] : [toggle('Snap', 'snap', pg.plane?.snap !== false, 'Points land exactly on grid numbers')]),
      toggle('Numbers', 'numbers', rp.numbers, 'Show or hide the numbers on the axes'),
    )
    const zoomBy = (f: number) =>
      edit((o) => {
        o.ppu = Math.min(PPU_MAX, Math.max(PPU_MIN, (resolvePlane(pg.bg, o).ppu || PPU_DEFAULT) * f))
      })
    wrap.append(
      h(
        'div',
        { class: 'grp', role: 'group', 'aria-label': 'Axis scale' },
        h('span', { class: 'fld__t' }, 'Scale'),
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Zoom the axes out', onClick: () => zoomBy(1 / 1.25) }, '−'),
        h('button', { class: 'btn', type: 'button', 'aria-label': 'Zoom the axes in', onClick: () => zoomBy(1.25) }, '+'),
        h('button', { class: 'btn', type: 'button', title: 'Back to the normal scale', onClick: () => edit((o) => { delete o.ppu }) }, 'Reset'),
      ),
      h(
        'div',
        { class: 'grp', role: 'group', 'aria-label': 'Origin position' },
        h('span', { class: 'fld__t' }, 'Origin'),
        h('button', { class: 'btn', type: 'button', title: 'Origin in the middle: all four quadrants', onClick: () => edit((o) => { delete o.ox; delete o.oy }) }, 'Centre'),
        h('button', { class: 'btn', type: 'button', title: 'Origin at the lower left: first quadrant only', onClick: () => edit((o) => { o.ox = 0.12; o.oy = kind === 'plane3d' ? 0.72 : 0.88 }) }, 'Corner'),
      ),
    )
    return wrap
  }

  // ---- 3D graph ------------------------------------------------------------

  private stopSpin(): void {
    if (!this.spinning) return
    cancelAnimationFrame(this.spinning)
    this.spinning = 0
    if (this.board) this.render3dPanel()
  }

  private toggleSpin(): void {
    if (this.spinning) {
      this.stopSpin()
      return
    }
    const pg = this.page
    const step = () => {
      const v = pg.three ?? (pg.three = defaultView())
      v.yaw += 0.006
      this.main.render()
      this.spinning = requestAnimationFrame(step)
    }
    this.spinning = requestAnimationFrame(step)
    this.render3dPanel()
  }

  /** The object list of a 3D page: type "A=(1,2,3)", "2x+y-z=4", "z=x^2", "sphere((0,0,0),3)"... */
  private render3dPanel(): void {
    const box = this.panel3d
    const pg = this.main.currentPage
    box.hidden = !pg || pg.bg !== 'plane3d' || this.cfg.kind === 'exercise'
    if (box.hidden || !pg) return
    const v = pg.three ?? (pg.three = defaultView())
    const save = () => {
      this.main.planeChanged()
      this.render3dPanel()
    }
    box.replaceChildren()
    const head = h('button', { class: 'btn', type: 'button', 'aria-expanded': !this.panel3dShut, onClick: () => { this.panel3dShut = !this.panel3dShut; this.render3dPanel() } }, this.panel3dShut ? '3D objects ▸' : '3D objects ▾')
    box.append(head)
    if (this.panel3dShut) return
    const input = h('input', { class: 'in3d', type: 'text', maxlength: '120', placeholder: 'z = x^2/4  or  (1,2,3)', 'aria-label': 'New 3D object', autocomplete: 'off', spellcheck: 'false' })
    const add = (src: string) => {
      const text = src.trim()
      if (!text) return
      try {
        parseObj(text, namedPoints(v.objs))
      } catch (e) {
        this.err3d = (e as Error).message
        this.render3dPanel()
        const again = box.querySelector<HTMLInputElement>('.in3d')
        if (again) again.value = text
        return
      }
      this.err3d = ''
      v.objs.push({ id: uid(), src: text, color: OBJ_COLORS[v.objs.length % OBJ_COLORS.length] })
      save()
    }
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') add(input.value)
    })
    const ex = h('select', { class: 'sel', 'aria-label': 'Examples' }, h('option', { value: '' }, 'Add an example…'))
    EXAMPLES.forEach((e) => ex.append(h('option', { value: e }, e)))
    ex.addEventListener('change', () => add(ex.value))
    box.append(h('div', { class: 'row3d' }, input, h('button', { class: 'btn btn--primary', type: 'button', onClick: () => add(input.value) }, 'Add')), ex)
    if (this.err3d) box.append(h('p', { class: 'err3d', role: 'alert' }, this.err3d))
    for (const o of v.objs) {
      const dot = h('button', { class: 'swatch' + (o.hidden ? ' is-off' : ''), type: 'button', title: 'Show or hide', 'aria-label': `Show or hide ${o.src}`, onClick: () => { o.hidden = !o.hidden; save() } })
      dot.style.setProperty('--c', o.hidden ? '#ffffff' : o.color)
      box.append(h('div', { class: 'row3d' }, dot, h('span', { class: 'src3d' }, o.src), h('button', { class: 'btn btn--danger', type: 'button', 'aria-label': `Delete ${o.src}`, onClick: () => { v.objs = v.objs.filter((x) => x.id !== o.id); save() } }, '×')))
    }
    const presets = h('div', { class: 'row3d row3d--wrap' })
    VIEW_PRESETS.forEach((p) => presets.append(h('button', { class: 'btn', type: 'button', onClick: () => { this.stopSpin(); v.yaw = p.yaw; v.pitch = p.pitch; save() } }, p.label)))
    const flag = (label: string, on: boolean, fn: () => void) => h('button', { class: 'btn' + (on ? ' is-on' : ''), type: 'button', 'aria-pressed': on, onClick: fn }, label)
    presets.append(
      flag('Rotate', this.tool === 'hand', () => this.setTool('hand')),
      flag('Auto turn', !!this.spinning, () => this.toggleSpin()),
      flag('Grid', v.grid !== false, () => { v.grid = v.grid === false; save() }),
      flag('Numbers', v.numbers !== false, () => { v.numbers = v.numbers === false; save() }),
      h('button', { class: 'btn', type: 'button', onClick: () => { this.stopSpin(); this.main.fitPage(); this.render3dPanel() } }, 'Reset view'),
    )
    const names = h('div', { class: 'row3d' })
    for (const [key, axis] of [['xName', 'x'], ['yName', 'y'], ['zName', 'z']] as const) {
      const inp = h('input', { class: 'in3d', type: 'text', maxlength: '12', placeholder: axis, 'aria-label': `Name ${axis} name`, autocomplete: 'off' })
      inp.value = pg.plane?.[key] ?? ''
      inp.addEventListener('input', () => {
        const plane = { ...pg.plane }
        if (inp.value) plane[key] = inp.value
        else delete plane[key]
        pg.plane = plane
        this.main.planeChanged()
      })
      names.append(inp)
    }
    box.append(presets, h('span', { class: 'fld__t' }, 'Axis names'), names, h('p', { class: 'hint' }, 'Rotate: drag to turn, Shift+drag to move, wheel or pinch to zoom. With the pen, right-drag turns. Pen writing stays on the screen while the graph turns.'))
  }

  // ---- zoom bar ------------------------------------------------------------

  private renderZoom(): void {
    const z = this.zoomEl
    z.replaceChildren()
    if (this.cfg.kind === 'exercise') {
      z.hidden = true
      return
    }
    z.append(
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Zoom out', onClick: () => this.main.zoomBy(1 / 1.25) }, '−'),
      this.zoomLabel,
      h('button', { class: 'btn', type: 'button', 'aria-label': 'Zoom in', onClick: () => this.main.zoomBy(1.25) }, '+'),
      this.fitBtn,
      this.widthBtn,
      h('button', { class: 'btn', type: 'button', title: 'Make the page exactly as big as the screen: no empty edges', onClick: () => this.fitToScreen() }, 'Fit screen'),
    )
  }

  private refreshZoom(): void {
    this.zoomLabel.textContent = `${this.main.zoomPercent}%`
    const plane = this.main.isPlanePage
    this.fitBtn.textContent = plane ? 'Reset' : 'Page'
    this.fitBtn.title = plane ? 'Back to the starting scale and place of the axes' : 'Fit the whole page in view'
    this.widthBtn.hidden = plane
  }

  private fitToScreen(): void {
    this.active.fitToScreen()
    this.renderBar()
  }

  private setOrientation(o: 'land' | 'port'): void {
    this.active.setOrientation(o)
    this.renderBar()
  }

  /** The small icon with a thin strip of the current tool's choices. */
  private renderQuick(): void {
    const box = this.barFab
    if (box.hidden) return
    box.replaceChildren()
    const full = h('button', { class: 'mini__main', type: 'button', title: 'Open the full toolbar (drag to move)', 'aria-label': 'Open the full toolbar' }, h('img', { src: './logo.png', alt: '', width: '34', height: '34' }))
    let moved = false
    full.addEventListener('pointerdown', (e) => {
      moved = false
      const r = box.getBoundingClientRect()
      const host = this.mainBox.getBoundingClientRect()
      const dx = e.clientX - r.left
      const dy = e.clientY - r.top
      const mv = (ev: PointerEvent) => {
        if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return
        moved = true
        box.style.left = `${Math.min(host.width - 60, Math.max(0, ev.clientX - host.left - dx))}px`
        box.style.top = `${Math.min(host.height - 60, Math.max(0, ev.clientY - host.top - dy))}px`
      }
      const up = () => {
        window.removeEventListener('pointermove', mv)
        window.removeEventListener('pointerup', up)
      }
      window.addEventListener('pointermove', mv)
      window.addEventListener('pointerup', up)
    })
    full.addEventListener('click', () => {
      if (!moved) this.setBarHidden(false)
    })
    const fold = h('button', { class: 'mini__b', type: 'button', 'aria-expanded': !this.quickShut, 'aria-label': this.quickShut ? 'Show quick tools' : 'Hide quick tools', onClick: () => { this.quickShut = !this.quickShut; this.renderQuick() } }, this.quickShut ? '▾' : '▴')
    box.append(full, fold)
    if (this.quickShut) return
    const strip = h('div', { class: 'mini__strip' })
    const tb = (t: Tool, glyph: string, name: string) => h('button', { class: 'mini__b' + (this.tool === t ? ' is-on' : ''), type: 'button', title: name, 'aria-label': name, onClick: () => { this.setTool(t); this.renderQuick() } }, glyph)
    strip.append(tb('pen', '✎', 'Pen'), tb('highlighter', '▌', 'Marker'), tb('eraser', '⌫', 'Eraser'), tb('select', '➤', 'Select'))
    if (this.cfg.kind !== 'exercise') strip.append(tb('hand', '✥', this.main.is3D ? 'Rotate' : 'Move'))
    if (this.tool === 'eraser') {
      const eb = (v: boolean, t: string, name: string) => h('button', { class: 'mini__b' + (this.rub === v ? ' is-on' : ''), type: 'button', title: name, 'aria-label': name, onClick: () => { this.rub = v; this.saveStyle(); this.renderQuick() } }, t)
      strip.append(eb(true, '◐', 'Rub part only'), eb(false, '●', 'Erase whole item'))
    } else if (this.tool !== 'hand') {
      for (const c of this.tool === 'highlighter' ? HIGHLIGHT_COLORS : PALETTE) {
        const b = h('button', { class: 'swatch' + (this.color.toLowerCase() === c.toLowerCase() ? ' is-on' : ''), type: 'button', 'aria-label': `Colour ${c}`, onClick: () => this.pickColor(c) })
        b.style.setProperty('--c', c)
        strip.append(b)
      }
    }
    if (this.tool === 'select') {
      strip.append(
        h('button', { class: 'mini__b', type: 'button', title: 'Duplicate', 'aria-label': 'Duplicate', onClick: () => this.active.duplicateSelection() }, '⧉'),
        h('button', { class: 'mini__b', type: 'button', title: 'Delete', 'aria-label': 'Delete', onClick: () => this.active.deleteSelection() }, '✕'),
      )
    } else if (this.tool !== 'hand' && this.tool !== 'text') {
      const t = this.tool
      ;[0, 1, 2].forEach((i) => {
        const dot = h('span', { class: 'dot' })
        dot.style.setProperty('--d', `${8 + i * 7}px`)
        strip.append(h('button', { class: 'mini__b' + (this.sizeIdx[t] === i ? ' is-on' : ''), type: 'button', 'aria-label': ['Small', 'Medium', 'Large'][i], onClick: () => { this.sizeIdx[t] = i; this.renderQuick() } }, dot))
      })
    }
    strip.append(h('button', { class: 'mini__b', type: 'button', title: 'Undo', 'aria-label': 'Undo', onClick: () => this.active.undo() }, '↶'))
    box.append(strip)
  }

  private setBarHidden(hide: boolean): void {
    this.barEl.hidden = hide
    this.flyOpen = false
    this.flyEl.hidden = true
    this.barFab.hidden = !hide
    this.renderQuick()
    requestAnimationFrame(() => {
      this.main.refit()
      this.scratch.refit()
    })
  }

  private setTool(t: Tool): void {
    if (t !== 'select') this.main.clearSelection()
    if (t !== 'select') this.scratch.clearSelection()
    this.tool = t
    if (t !== 'shape' && this.panel === 'shapes') this.panel = 'none'
    if (t !== 'text') this.main.commitText()
    this.renderBar()
  }

  private setBackground(bg: Background): void {
    const surf = this.active
    const prev = surf.currentPage?.bg
    const pl = surf.currentPage?.plane
    if (pl) {
      // axis names belong to the kind of graph: back to that graph's own names
      delete pl.xName
      delete pl.yName
      delete pl.zName
    }
    surf.setBackground(bg)
    // on a 3D graph the first thing wanted is to turn it
    if (bg === 'plane3d') this.tool = 'hand'
    else if (this.tool === 'hand') this.tool = 'pen'
    // keep ink visible: black ink on a blackboard is invisible, white chalk on white too
    if (isDark(bg) && this.penColor === PALETTE[0]) this.penColor = PALETTE[1]
    else if (prev && isDark(prev) && !isDark(bg) && this.penColor === PALETTE[1]) this.penColor = PALETTE[0]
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
    const np = newPage(bg, this.cfg.site ?? undefined, this.page.orient)
    if (this.page.size) np.size = { ...this.page.size }
    if (this.page.plane && this.cfg.kind !== 'exercise') np.plane = { ...this.page.plane }
    this.board.pages.splice(this.pageIdx + 1, 0, np)
    this.touch('main')
    this.selectPage(this.pageIdx + 1)
  }

  private duplicatePage(): void {
    const src = this.page
    const copy: Page = {
      id: uid(),
      bg: src.bg,
      site: src.site,
      strokes: src.strokes.map((s) => ({ ...structuredClone(s), id: uid() })),
    }
    if (src.orient) copy.orient = src.orient
    if (src.size) copy.size = { ...src.size }
    if (src.plane) copy.plane = { ...src.plane }
    if (src.three) copy.three = structuredClone(src.three)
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
    const brand = h(
      'div',
      { class: 'brand' },
      h('img', { class: 'brand__logo', src: './logo.png', alt: '', width: '40', height: '40' }),
      this.sideCollapsed ? null : h('span', { class: 'brand__t' }, BRAND_NAME),
    )
    side.append(brand, toggle)

    if (this.sideCollapsed) {
      // rail: just the page numbers
      const rail = h('div', { class: 'rail' })
      this.board.pages.forEach((_, i) =>
        rail.append(
          h('button', { class: 'btn btn--rail' + (i === this.pageIdx ? ' is-on' : ''), type: 'button', 'aria-label': `Page ${i + 1}`, onClick: () => this.selectPage(i) }, String(i + 1)),
        ),
      )
      rail.append(h('button', { class: 'btn btn--rail', type: 'button', 'aria-label': 'Add page', title: 'Add a page to this board', onClick: () => this.addPage() }, '+'))
      rail.append(h('button', { class: 'btn btn--rail', type: 'button', title: 'All boards / new board', onClick: () => { this.sideCollapsed = false; this.sideTab = 'boards'; this.renderSide(); requestAnimationFrame(() => this.main.refit()) } }, 'All'))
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
      const sz = pageSize(p)
      const tw = 240
      const th = Math.round((tw * sz.h) / sz.w)
      const cv = h('canvas', { class: 'thumb' + (p.orient === 'port' ? ' thumb--port' : ''), width: String(tw), height: String(th) })
      const ctx = cv.getContext('2d')
      if (ctx) {
        const k = cv.width / sz.w
        ctx.fillStyle = '#eef0f4'
        ctx.fillRect(0, 0, cv.width, cv.height)
        ctx.setTransform(k, 0, 0, k, 0, 0)
        drawBackground(ctx, p.bg, sz.w, sz.h, p.plane, p.three)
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
    if (this.exporting) return
    this.exporting = true
    const name = safeFileName(b.title)
    let out: Awaited<ReturnType<typeof savePdf>>
    try {
      toast('Preparing PDF…')
      out = await savePdf(() => boardToPdf(b), name)
    } catch {
      this.exporting = false
      toast('PDF could not be created. Your board is still safe on this device.')
      return
    }
    this.exporting = false
    b.exportedAt = Date.now()
    if (b.id === this.board.id) this.board.exportedAt = b.exportedAt
    try {
      await putBoard(b)
      await this.refreshBoardList()
    } catch {
      /* the PDF itself is saved; the badge just may not update */
    }
    this.renderSide()
    this.refreshStatus()
    const where = `“${out.name}” is in your Downloads folder.`
    toast(`PDF saved. ${where}`)
    for (;;) {
      const next = await modal<'keep' | 'delete' | 'again'>(
        'PDF saved',
        `${where} Delete this board from this device now? You can also keep it and delete it later from the Boards tab. If the file did not appear, use “Download again”.`,
        [
          { label: 'Keep board', value: 'keep', kind: 'primary' },
          { label: 'Download again', value: 'again' },
          { label: 'Delete board', value: 'delete', kind: 'danger' },
        ],
      )
      if (next === 'again') {
        downloadBlob(out.blob, name)
        continue
      }
      if (next === 'delete') await this.removeBoard(b.id)
      return
    }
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
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
    const mod = e.ctrlKey || e.metaKey
    const k = e.key.toLowerCase()
    const sel = this.active.selection.length > 0
    const after = (fn: () => unknown) => {
      e.preventDefault()
      fn()
      this.renderBar()
    }
    if (mod && k === 'c' && sel) after(() => this.active.copySelection())
    else if (mod && k === 'x' && sel) after(() => { this.active.copySelection(); this.active.deleteSelection() })
    else if (mod && k === 'v') after(() => { if (this.active.paste()) this.tool = 'select' })
    else if (mod && k === 'd' && sel) after(() => this.active.duplicateSelection())
    else if (mod && k === 'a') after(() => { this.tool = 'select'; this.active.selectAll() })
    else if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && sel) after(() => this.active.deleteSelection())
    else if (e.key === 'Escape' && sel) after(() => this.active.clearSelection())
    else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) this.active.redo()
      else this.active.undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault()
      this.active.redo()
    } else if (!mod && e.key === 'p') this.setTool('pen')
    else if (!mod && e.key === 'h') this.setTool('highlighter')
    else if (!mod && e.key === 'e') this.setTool('eraser')
    else if (!mod && e.key === 't') this.setTool('text')
    else if (!mod && e.key === 'o' && this.cfg.kind !== 'exercise') this.setTool('point')
    else if (!mod && e.key === 'v' && this.cfg.kind !== 'exercise') this.setTool('select')
    else if (!mod && e.key === 'm' && this.cfg.kind !== 'exercise') this.setTool('hand')
    else if (!mod && e.key === 's') {
      this.tool = 'shape'
      this.panel = 'shapes'
      this.renderBar()
    } else if (!mod && (e.key === '+' || e.key === '=')) this.main.zoomBy(1.25)
    else if (!mod && (e.key === '-' || e.key === '_')) this.main.zoomBy(1 / 1.25)
    else if (!mod && e.key === '0') this.main.fitPage()
  }
}
