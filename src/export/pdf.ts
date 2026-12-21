import { BRAND_FONT, BRAND_NAME, brandBox, logoDataUrl } from '../core/brand'
import { strokePolygon, textWidth } from '../core/geometry'
import { inkXf, type InkXf } from '../core/inkxf'
import { BG_COLOR, HIGHLIGHT_ALPHA, HL_ALPHA, SHAPE_FILL_ALPHA, TEXT_FONT, backgroundShape, dashFor } from '../core/render'
import type { Board, Page, Stroke } from '../core/types'
import { PAGE_H, PAGE_W, isDark, pageSize } from '../core/types'

/** File name safe for every phone, tablet and PC. */
export function safeFileName(title: string, when = new Date()): string {
  const base =
    title
      .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Whiteboard'
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
  const t = `${pad(when.getHours())}${pad(when.getMinutes())}`
  return `${base} ${d} ${t}.pdf`
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** Keep notes printable: jsPDF's built-in fonts only know Latin-1. */
export function latinOnly(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .split('')
    .map((ch) => {
      const c = ch.charCodeAt(0)
      return c === 9 || c === 10 || c === 13 || (c >= 32 && c <= 126) || (c >= 160 && c <= 255) ? ch : '?'
    })
    .join('')
}

type Doc = import('jspdf').jsPDF

// jsPDF exposes GState as a constructor on the instance, but its typings omit it.
function gstate(doc: Doc, opacity: number): unknown {
  const Ctor = (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState
  return new Ctor({ opacity })
}

function drawBrandPdf(doc: Doc, w: number, h: number, dark: boolean, logo: string | null): void {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(BRAND_FONT)
  const tw = doc.getTextWidth(BRAND_NAME)
  const b = brandBox(w, h, tw)
  const [fr, fg, fb] = dark ? [15, 20, 23] : [255, 255, 255]
  const [sr, sg, sb] = dark ? [71, 85, 105] : [199, 210, 254]
  doc.setFillColor(fr, fg, fb)
  doc.setDrawColor(sr, sg, sb)
  doc.setLineWidth(2)
  doc.roundedRect(b.x, b.y, b.w, b.h, b.h / 2, b.h / 2, 'FD')
  if (logo) doc.addImage(logo, 'PNG', b.x + 12, b.y + 12, b.ls, b.ls)
  if (dark) doc.setTextColor(224, 231, 255)
  else doc.setTextColor(55, 48, 163)
  doc.text(BRAND_NAME, b.x + 12 + b.ls + 10, b.y + b.h / 2, { baseline: 'middle' })
  doc.setFont('helvetica', 'normal')
}

function strokeShape(doc: Doc, s: Stroke, xf: InkXf): void {
  const m = s.shape
  if (!m) return
  const [r, g, b] = hexToRgb(s.color)
  const lw = s.size * xf.k
  doc.setDrawColor(r, g, b)
  doc.setFillColor(r, g, b)
  doc.setLineWidth(lw)
  doc.setLineCap('round')
  doc.setLineJoin('round')
  for (const sp of m.paths) {
    const q = sp.p
    if (q.length < 4) continue
    const X = (i: number) => xf.tx + xf.k * q[i]
    const Y = (i: number) => xf.ty + xf.k * q[i + 1]
    const segs: number[][] = []
    for (let i = 2; i + 1 < q.length; i += 2) segs.push([X(i) - X(i - 2), Y(i) - Y(i - 2)])
    if (m.hl) {
      doc.setGState(gstate(doc, HL_ALPHA))
      doc.lines(segs, X(0), Y(0), [1, 1], 'F', true)
      doc.setGState(gstate(doc, 1))
      continue
    }
    if (m.solid && sp.c) {
      doc.lines(segs, X(0), Y(0), [1, 1], 'FD', true)
      continue
    }
    if (m.fill && sp.c && !sp.d) {
      doc.setGState(gstate(doc, SHAPE_FILL_ALPHA))
      doc.lines(segs, X(0), Y(0), [1, 1], 'F', true)
      doc.setGState(gstate(doc, 1))
    }
    doc.setLineDashPattern(sp.d ? dashFor(lw) : [], 0)
    doc.lines(segs, X(0), Y(0), [1, 1], 'S', sp.c)
  }
  doc.setLineDashPattern([], 0)
}

/** Labels may hold Greek letters, roots and so on that the PDF's built-in fonts lack: draw them as a sharp picture. */
function textImage(doc: Doc, s: Stroke, xf: InkXf): void {
  const t = s.text
  if (!t) return
  const SC = 3
  const fsPage = t.fs * xf.k
  const wPage = textWidth(t.s, t.fs) * xf.k + 4
  const hPage = fsPage * 1.4
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.ceil(wPage * SC))
  c.height = Math.max(1, Math.ceil(hPage * SC))
  const ctx = c.getContext('2d')
  if (!ctx) return
  ctx.font = `600 ${fsPage * SC}px ${TEXT_FONT}`
  ctx.fillStyle = s.color
  ctx.textBaseline = 'top'
  ctx.fillText(t.s, 0, 0)
  doc.addImage(c.toDataURL('image/png'), 'PNG', xf.tx + xf.k * s.pts[0], xf.ty + xf.k * s.pts[1], wPage, hPage)
}

function drawPage(doc: Doc, page: Page, label: string, brand: boolean, logo: string | null): void {
  const { w, h } = pageSize(page)
  const [bgr, bgg, bgb] = hexToRgb(page.bg === 'none' ? '#ffffff' : BG_COLOR[page.bg])
  doc.setFillColor(bgr, bgg, bgb)
  doc.rect(0, 0, w, h, 'F')

  const shape = backgroundShape(page.bg, w, h, page.plane)
  for (const l of shape.lines) {
    const [r, g, b] = hexToRgb(l.color)
    doc.setDrawColor(r, g, b)
    doc.setLineWidth(l.width)
    doc.setLineDashPattern(l.dash ?? [], 0)
    doc.line(l.x0, l.y0, l.x1, l.y1)
  }
  doc.setLineDashPattern([], 0)
  for (const d of shape.dots) {
    const [r, g, b] = hexToRgb(d.color)
    doc.setFillColor(r, g, b)
    doc.circle(d.x, d.y, d.r, 'F')
  }
  for (const t of shape.texts) {
    const [r, g, b] = hexToRgb(t.color)
    doc.setTextColor(r, g, b)
    doc.setFont('helvetica', t.bold && t.italic ? 'bolditalic' : t.bold ? 'bold' : t.italic ? 'italic' : 'normal')
    doc.setFontSize(t.size)
    doc.text(latinOnly(t.text), t.x, t.y, { align: t.align, baseline: t.base })
  }
  doc.setFont('helvetica', 'normal')

  if (page.bg === 'none') {
    // Pixels of a framed site page cannot be copied out, so the PDF carries the ink
    // together with a caption saying which page it was drawn on.
    doc.setTextColor(120, 120, 140)
    doc.setFontSize(18)
    doc.text(latinOnly(label), 24, h - 20)
  }

  const xf = inkXf(page)
  for (const s of page.strokes) {
    if (s.text) {
      textImage(doc, s, xf)
      continue
    }
    if (s.shape) {
      strokeShape(doc, s, xf)
      continue
    }
    const poly = strokePolygon(s).map((p) => [xf.tx + xf.k * p[0], xf.ty + xf.k * p[1]])
    if (poly.length < 3) {
      if (poly.length === 0) continue
      const [r, g, b] = hexToRgb(s.color)
      doc.setFillColor(r, g, b)
      doc.circle(poly[0][0], poly[0][1], Math.max(1, (s.size * xf.k) / 2), 'F')
      continue
    }
    const segs: number[][] = []
    for (let i = 1; i < poly.length; i++) {
      segs.push([poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]])
    }
    const [r, g, b] = hexToRgb(s.color)
    doc.setFillColor(r, g, b)
    if (s.tool === 'highlighter') {
      doc.setGState(gstate(doc, HIGHLIGHT_ALPHA))
    }
    doc.lines(segs, poly[0][0], poly[0][1], [1, 1], 'F', true)
    if (s.tool === 'highlighter') {
      doc.setGState(gstate(doc, 1))
    }
  }
  if (brand) drawBrandPdf(doc, w, h, isDark(page.bg), logo)
}

function drawNotes(doc: Doc, title: string, notes: string): void {
  doc.setFillColor(255, 255, 255)
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F')
  doc.setTextColor(30, 41, 59)
  doc.setFontSize(34)
  doc.text(latinOnly(`${title} - Notes`), 60, 80)
  doc.setFontSize(24)
  const lines = doc.splitTextToSize(latinOnly(notes), PAGE_W - 120) as string[]
  let y = 140
  const lineH = 36
  for (const ln of lines) {
    if (y > PAGE_H - 50) {
      addSizedPage(doc, PAGE_W, PAGE_H)
      doc.setFillColor(255, 255, 255)
      doc.rect(0, 0, PAGE_W, PAGE_H, 'F')
      doc.setTextColor(30, 41, 59)
      doc.setFontSize(24)
      y = 70
    }
    doc.text(ln, 60, y)
    y += lineH
  }
}

function addSizedPage(doc: Doc, w: number, h: number): void {
  doc.addPage([w, h], w > h ? 'landscape' : 'portrait')
}

/** Build the PDF of a whole board. jsPDF is loaded only now, not at startup. */
export async function boardToPdf(board: Board): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const brand = board.brand !== false
  const logo = brand ? await logoDataUrl() : null
  const first = pageSize(board.pages[0] ?? {})
  const doc = new jsPDF({
    orientation: first.w > first.h ? 'landscape' : 'portrait',
    unit: 'px',
    format: [first.w, first.h],
    hotfixes: ['px_scaling'],
    compress: true,
  })
  doc.setProperties({ title: latinOnly(board.title), creator: 'W.H. Academy Whiteboard' })
  board.pages.forEach((p, i) => {
    if (i > 0) {
      const sz = pageSize(p)
      addSizedPage(doc, sz.w, sz.h)
    }
    const label = p.site ? `Screen ${i + 1} - ${p.site}` : `Page ${i + 1}`
    drawPage(doc, p, label, brand, logo)
  })
  if (board.scratch.strokes.length > 0) {
    addSizedPage(doc, PAGE_W, PAGE_H)
    drawPage(doc, board.scratch, 'Side window', brand, logo)
  }
  if (board.notes.trim()) {
    addSizedPage(doc, PAGE_W, PAGE_H)
    drawNotes(doc, board.title, board.notes)
    if (brand) drawBrandPdf(doc, PAGE_W, PAGE_H, false, logo)
  }
  return doc.output('blob')
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type SaveOutcome =
  | { result: 'cancelled' }
  | { result: 'saved' | 'downloaded'; blob: Blob; name: string }

interface SaveHandle {
  name: string
  createWritable(): Promise<{ write(b: Blob): Promise<void>; close(): Promise<void> }>
}

/**
 * Save a PDF every single time. Where the browser has a "Save as" window it is used
 * (it cannot be blocked by the browser's "multiple downloads" guard); everywhere else
 * a normal download starts. The picker must open straight from the click, so it is
 * asked for before the PDF is built.
 */
export async function savePdf(build: () => Promise<Blob>, fileName: string): Promise<SaveOutcome> {
  let handle: SaveHandle | null = null
  const w = window as unknown as {
    showSaveFilePicker?: (o: unknown) => Promise<SaveHandle>
  }
  if (typeof w.showSaveFilePicker === 'function') {
    try {
      handle = await w.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: 'PDF file', accept: { 'application/pdf': ['.pdf'] } }],
      })
    } catch (e) {
      if ((e as { name?: string }).name === 'AbortError') return { result: 'cancelled' }
      handle = null // not allowed here (frame, policy): use a normal download
    }
  }
  const blob = await build()
  if (handle) {
    try {
      const ws = await handle.createWritable()
      await ws.write(blob)
      await ws.close()
      return { result: 'saved', blob, name: handle.name }
    } catch {
      /* could not write there: fall through to a normal download */
    }
  }
  downloadBlob(blob, fileName)
  return { result: 'downloaded', blob, name: fileName }
}
