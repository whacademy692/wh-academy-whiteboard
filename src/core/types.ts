// Data model of a board. Everything here is plain JSON so it can be stored in
// IndexedDB as-is and exported to a file later. Nothing in this app is ever sent
// to a server.

/** Logical page size. All strokes live in these units; the screen scales them. */
export const PAGE_W = 1600
export const PAGE_H = 900

export type Tool = 'pen' | 'highlighter' | 'eraser'

export type Background =
  | 'none' // transparent: ink over a site page
  | 'white'
  | 'black'
  | 'math' // squared boxes
  | 'english4' // four-line handwriting ruling
  | 'urdu' // ruled lines with a margin
  | 'lined'
  | 'dots'
  | 'axes'

export interface Stroke {
  id: string
  tool: 'pen' | 'highlighter'
  color: string
  /** final line width in logical px */
  size: number
  /** flat list: x, y, pressure, x, y, pressure, ... */
  pts: number[]
  /** true when the points came from a real stylus (pressure is meaningful) */
  pen: boolean
}

export interface Page {
  id: string
  bg: Background
  strokes: Stroke[]
  /** site page shown under the ink (exercise boards) */
  site?: string
}

export type BoardKind = 'board' | 'exercise'

export type SideMode = 'off' | 'notes' | 'blank'

export interface SideState {
  mode: SideMode
  /** width of the side pane as a fraction of the window (0.2 - 0.6) */
  frac: number
}

export interface Board {
  v: 1
  id: string
  kind: BoardKind
  title: string
  createdAt: number
  updatedAt: number
  /** last time a PDF of this board was saved; null = never exported */
  exportedAt: number | null
  pages: Page[]
  notes: string
  /** the "blank window" in the side pane */
  scratch: Page
  side: SideState
}

export interface BoardSummary {
  id: string
  kind: BoardKind
  title: string
  updatedAt: number
  exportedAt: number | null
  pageCount: number
}

export const PALETTE = [
  '#111827', // ink black
  '#f9fafb', // chalk white
  '#2563eb', // blue
  '#dc2626', // red
  '#16a34a', // green
  '#f59e0b', // amber
  '#7c3aed', // violet
  '#ec4899', // pink
] as const

export const PEN_SIZES = [3, 6, 11] as const
export const HIGHLIGHTER_SIZES = [18, 28, 40] as const
export const ERASER_SIZES = [14, 26, 44] as const

export const BACKGROUNDS: { id: Background; label: string }[] = [
  { id: 'white', label: 'Plain white' },
  { id: 'black', label: 'Blackboard' },
  { id: 'math', label: 'Math boxes' },
  { id: 'english4', label: 'English 4-line' },
  { id: 'urdu', label: 'Urdu ruled' },
  { id: 'lined', label: 'Lined' },
  { id: 'dots', label: 'Dots' },
  { id: 'axes', label: 'Graph axes' },
]

export function isDark(bg: Background): boolean {
  return bg === 'black'
}

let counter = 0
export function uid(): string {
  counter = (counter + 1) % 1e6
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10)
  return `${Date.now().toString(36)}${counter.toString(36)}${rnd}`
}

export function newPage(bg: Background = 'white', site?: string): Page {
  const p: Page = { id: uid(), bg, strokes: [] }
  if (site) p.site = site
  return p
}

export function newBoard(title = 'Untitled board', kind: BoardKind = 'board', site?: string): Board {
  const now = Date.now()
  return {
    v: 1,
    id: uid(),
    kind,
    title,
    createdAt: now,
    updatedAt: now,
    exportedAt: null,
    pages: [kind === 'exercise' ? newPage('none', site) : newPage('white')],
    notes: '',
    scratch: newPage('white'),
    side: { mode: 'off', frac: 0.34 },
  }
}

export function summarize(b: Board): BoardSummary {
  return {
    id: b.id,
    kind: b.kind ?? 'board',
    title: b.title,
    updatedAt: b.updatedAt,
    exportedAt: b.exportedAt,
    pageCount: b.pages.length,
  }
}

/** A board has unsaved-to-PDF work when it changed after its last export. */
export function needsExport(b: { updatedAt: number; exportedAt: number | null }): boolean {
  return b.exportedAt === null || b.updatedAt > b.exportedAt
}

export function hasInk(b: Board): boolean {
  return (
    b.pages.some((p) => p.strokes.length > 0) ||
    b.scratch.strokes.length > 0 ||
    b.notes.trim().length > 0
  )
}
