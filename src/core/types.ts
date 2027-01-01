// Data model of a board. Everything here is plain JSON so it can be stored in
// IndexedDB as-is and exported to a file later. Nothing in this app is ever sent
// to a server.

/** Logical page sizes. All strokes live in these units; the screen scales them. */
export const PAGE_W = 1600
export const PAGE_H = 900
export const PORT_W = 1200
export const PORT_H = 1680

export type Orient = 'land' | 'port'

/** Size of a page in logical px: a custom size ("fit to screen"), else landscape 16:9 or portrait close to A4. */
export function pageSize(p: { orient?: Orient; size?: { w: number; h: number } }): { w: number; h: number } {
  if (p.size) return p.size
  return p.orient === 'port' ? { w: PORT_W, h: PORT_H } : { w: PAGE_W, h: PAGE_H }
}

/** A page size that has the same shape as a screen area of cssW x cssH (width 1600 or 1200). */
export function screenPageSize(cssW: number, cssH: number): { w: number; h: number } {
  const port = cssH > cssW
  const w = port ? PORT_W : PAGE_W
  const h = Math.round(Math.min(2400, Math.max(500, (w * cssH) / Math.max(1, cssW))))
  return { w, h }
}

export type Tool = 'pen' | 'highlighter' | 'eraser' | 'shape' | 'hand' | 'text' | 'point' | 'select'

export const SHAPE_KINDS = [
  'line', 'arrow', 'darrow', 'dashed', 'curvedarrow',
  'rect', 'square', 'rrect', 'circle', 'ellipse', 'semicircle',
  'triangle', 'rtriangle', 'rhombus', 'parallelogram', 'trapezium', 'pentagon', 'hexagon', 'star',
  'cube', 'cuboid', 'cylinder', 'cone', 'sphere', 'pyramid',
  'axes2d', 'numberline', 'venn2', 'venn3', 'angle', 'brace',
  'hlbox', 'dot',
] as const
export type ShapeKind = (typeof SHAPE_KINDS)[number]

/** One drawn outline of a shape: a flat x,y list, closed or open, solid or dashed. */
export interface ShapePath {
  p: number[]
  c: boolean
  d?: boolean
}
export interface ShapeMeta {
  kind: ShapeKind
  paths: ShapePath[]
  /** translucent fill inside closed solid outlines */
  fill: boolean
  /** filled fully (a point) */
  solid?: boolean
  /** highlighter box: see-through colour, no outline */
  hl?: boolean
}

/** A text label: `pts` holds its left/top corner. */
export interface TextMeta {
  s: string
  /** font size in the stroke's own units */
  fs: number
  ff?: string
  b?: boolean
  i?: boolean
  u?: boolean
  /** only when words of one label differ in colour or style */
  rich?: import('./richtext').Run[]
}

export type Background =
  | 'none' // transparent: ink over a site page
  | 'white'
  | 'black'
  | 'math' // squared boxes
  | 'english4' // four-line handwriting ruling
  | 'urdu' // ruled lines with a margin
  | 'lined'
  | 'dots'
  | 'axes' // old boards: now the same as plane2d
  | 'plane2d' // x-y graph with numbers
  | 'argand' // complex plane: Re / Im
  | 'plane3d' // x-y-z axes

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
  /** a ruled shape (line, circle, cube...) instead of freehand ink; then `pts` is empty */
  shape?: ShapeMeta
  /** a typed label instead of ink */
  text?: TextMeta
  /** which part of a labelled point this stroke is (kept together on erase) */
  point?: string
}

/** Settings of a graph-paper background (all optional: defaults depend on the kind). */
export interface PlaneOpts {
  xName?: string
  yName?: string
  zName?: string
  grid?: boolean
  numbers?: boolean
  /** pixels per unit: the axes zoom */
  ppu?: number
  /** snap points to the grid (default on) */
  snap?: boolean
  /** where the origin sits, as a fraction of the page (0..1) */
  ox?: number
  oy?: number
}

export interface Page {
  id: string
  bg: Background
  strokes: Stroke[]
  /** site page shown under the ink (exercise boards) */
  site?: string
  /** missing = landscape */
  orient?: Orient
  /** custom size ("fit to screen"); overrides `orient` */
  size?: { w: number; h: number }
  plane?: PlaneOpts
  /** the 3D view of a 'plane3d' page */
  three?: View3D
}

/** One object of the 3D view; `src` is what was typed, everything else is derived from it. */
export interface Obj3 {
  id: string
  src: string
  color: string
  hidden?: boolean
}

export interface View3D {
  /** turn about the z axis, radians */
  yaw: number
  /** tilt: 0 = looking level, PI/2 = straight down */
  pitch: number
  /** 1 = the start size */
  zoom: number
  objs: Obj3[]
  /** shift of the origin from the middle of the page */
  px?: number
  py?: number
  grid?: boolean
  numbers?: boolean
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
  /** show the W.H. Academy logo on every page (missing = yes) */
  brand?: boolean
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
/** Font sizes of text labels (screen px at the start; scaled with the page) */
export const TEXT_SIZES = [20, 24, 30, 36, 42, 50, 60, 72, 84, 96, 120, 144] as const

/** More colours: a grid of hues (dark to light) plus greys. */
export const MORE_COLORS: string[] = [
  '#000000', '#374151', '#6b7280', '#9ca3af', '#d1d5db', '#ffffff',
  '#7f1d1d', '#b91c1c', '#ef4444', '#f87171', '#fca5a5', '#fee2e2',
  '#7c2d12', '#c2410c', '#f97316', '#fb923c', '#fdba74', '#ffedd5',
  '#713f12', '#a16207', '#eab308', '#facc15', '#fde047', '#fef9c3',
  '#14532d', '#15803d', '#22c55e', '#4ade80', '#86efac', '#dcfce7',
  '#134e4a', '#0f766e', '#14b8a6', '#2dd4bf', '#5eead4', '#ccfbf1',
  '#1e3a8a', '#1d4ed8', '#3b82f6', '#60a5fa', '#93c5fd', '#dbeafe',
  '#4c1d95', '#6d28d9', '#8b5cf6', '#a78bfa', '#c4b5fd', '#ede9fe',
  '#831843', '#be185d', '#ec4899', '#f472b6', '#f9a8d4', '#fce7f3',
  '#78350f', '#92400e', '#b45309', '#d97706', '#a3a3a3', '#525252',
]

/** Marker colours: bright and see-through. */
export const HIGHLIGHT_COLORS = ['#facc15', '#4ade80', '#f472b6', '#38bdf8', '#fb923c', '#a78bfa'] as const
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
  { id: 'plane2d', label: 'Graph (x-y axes)' },
  { id: 'argand', label: 'Argand plane (Re-Im)' },
  { id: 'plane3d', label: '3D graph (rotate)' },
]

export function isDark(bg: Background): boolean {
  return bg === 'black'
}

/** Is this background a numbered coordinate plane (with axis settings)? */
export function isPlane(bg: Background): boolean {
  return bg === 'plane2d' || bg === 'argand' || bg === 'plane3d' || bg === 'axes'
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

export function newPage(bg: Background = 'white', site?: string, orient?: Orient): Page {
  const p: Page = { id: uid(), bg, strokes: [] }
  if (site) p.site = site
  if (orient === 'port') p.orient = 'port'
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
