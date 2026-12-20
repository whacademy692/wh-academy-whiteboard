import { strokePolygon } from '../core/geometry'
import { BG_COLOR, HIGHLIGHT_ALPHA, backgroundShape } from '../core/render'
import type { Board, Page } from '../core/types'
import { PAGE_H, PAGE_W } from '../core/types'

/** File name safe for every phone, tablet and PC. */
export function safeFileName(title: string, when = new Date()): string {
  const base =
    title
      .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60) || 'Whiteboard'
  const d = when.toISOString().slice(0, 10)
  return `${base} ${d}.pdf`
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

function drawPage(doc: Doc, page: Page, label: string): void {
  const [bgr, bgg, bgb] = hexToRgb(page.bg === 'none' ? '#ffffff' : BG_COLOR[page.bg])
  doc.setFillColor(bgr, bgg, bgb)
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F')

  const shape = backgroundShape(page.bg)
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

  if (page.bg === 'none') {
    // Pixels of a framed site page cannot be copied out, so the PDF carries the ink
    // together with a caption saying which page it was drawn on.
    doc.setTextColor(120, 120, 140)
    doc.setFontSize(18)
    doc.text(latinOnly(label), 24, PAGE_H - 20)
  }

  for (const s of page.strokes) {
    const poly = strokePolygon(s)
    if (poly.length < 3) {
      if (poly.length === 0) continue
      const [r, g, b] = hexToRgb(s.color)
      doc.setFillColor(r, g, b)
      doc.circle(poly[0][0], poly[0][1], Math.max(1, s.size / 2), 'F')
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
      doc.addPage([PAGE_W, PAGE_H], 'landscape')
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

/** Build the PDF of a whole board. jsPDF is loaded only now, not at startup. */
export async function boardToPdf(board: Board): Promise<Blob> {
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'px',
    format: [PAGE_W, PAGE_H],
    hotfixes: ['px_scaling'],
    compress: true,
  })
  doc.setProperties({ title: latinOnly(board.title), creator: 'W.H. Academy Whiteboard' })
  board.pages.forEach((p, i) => {
    if (i > 0) doc.addPage([PAGE_W, PAGE_H], 'landscape')
    const label = p.site ? `Screen ${i + 1} - ${p.site}` : `Page ${i + 1}`
    drawPage(doc, p, label)
  })
  if (board.scratch.strokes.length > 0) {
    doc.addPage([PAGE_W, PAGE_H], 'landscape')
    drawPage(doc, board.scratch, 'Side window')
  }
  if (board.notes.trim()) {
    doc.addPage([PAGE_W, PAGE_H], 'landscape')
    drawNotes(doc, board.title, board.notes)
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
