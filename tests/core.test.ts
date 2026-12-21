import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { hitAlong, strokeHit } from '../src/core/geometry'
import { History, makeDelOp } from '../src/core/history'
import { AutoSaver, deleteBoard, getBoard, listBoards, putBoard } from '../src/core/store'
import { hasInk, needsExport, newBoard, newPage, uid, type Stroke } from '../src/core/types'
import { latinOnly, safeFileName } from '../src/export/pdf'
import { readConfig, safeSiteUrl } from '../src/ui/app'

function stroke(x0: number, y0: number, x1: number, y1: number): Stroke {
  return { id: uid(), tool: 'pen', color: '#111827', size: 6, pts: [x0, y0, 0.5, x1, y1, 0.5], pen: false }
}

describe('history', () => {
  it('undoes and redoes add', () => {
    const p = newPage()
    const h = new History()
    const s = stroke(0, 0, 100, 0)
    p.strokes.push(s)
    h.push({ t: 'add', ss: [s] })
    expect(h.undo(p)).toBe(true)
    expect(p.strokes).toHaveLength(0)
    expect(h.redo(p)).toBe(true)
    expect(p.strokes).toEqual([s])
  })

  it('restores deleted strokes in their original order', () => {
    const p = newPage()
    const [a, b, c, d] = [stroke(0, 0, 1, 1), stroke(0, 10, 1, 11), stroke(0, 20, 1, 21), stroke(0, 30, 1, 31)]
    p.strokes.push(a, b, c, d)
    const h = new History()
    const op = makeDelOp(p, [b, d])
    p.strokes = p.strokes.filter((s) => s !== b && s !== d)
    h.push(op)
    h.undo(p)
    expect(p.strokes.map((s) => s.id)).toEqual([a.id, b.id, c.id, d.id])
  })

  it('a new action clears redo', () => {
    const p = newPage()
    const h = new History()
    const s1 = stroke(0, 0, 1, 1)
    p.strokes.push(s1)
    h.push({ t: 'add', ss: [s1] })
    h.undo(p)
    h.push({ t: 'bg', from: 'white', to: 'black' })
    expect(h.canRedo).toBe(false)
  })

  it('undoes a background change', () => {
    const p = newPage('white')
    const h = new History()
    p.bg = 'black'
    h.push({ t: 'bg', from: 'white', to: 'black' })
    h.undo(p)
    expect(p.bg).toBe('white')
  })
})

describe('eraser geometry', () => {
  it('hits a stroke it crosses and misses a far one', () => {
    const near = stroke(100, 100, 300, 100)
    const far = stroke(100, 500, 300, 500)
    expect(strokeHit(near, 200, 110, 14)).toBe(true)
    expect(strokeHit(far, 200, 110, 14)).toBe(false)
  })

  it('finds strokes along a fast drag', () => {
    const a = stroke(100, 100, 100, 200)
    const b = stroke(300, 100, 300, 200)
    const hit = hitAlong([a, b], 0, 150, 400, 150, 10)
    expect(hit.map((s) => s.id).sort()).toEqual([a.id, b.id].sort())
  })
})

describe('board rules', () => {
  it('knows when a PDF is out of date', () => {
    expect(needsExport({ updatedAt: 5, exportedAt: null })).toBe(true)
    expect(needsExport({ updatedAt: 5, exportedAt: 9 })).toBe(false)
    expect(needsExport({ updatedAt: 10, exportedAt: 9 })).toBe(true)
  })

  it('empty board has no ink; notes count as content', () => {
    const b = newBoard('x')
    expect(hasInk(b)).toBe(false)
    b.notes = 'hello'
    expect(hasInk(b)).toBe(true)
  })

  it('exercise boards start on a transparent page', () => {
    const b = newBoard('ex', 'exercise', 'https://whacademypk.com/games/exercise-solutions.html')
    expect(b.pages[0].bg).toBe('none')
    expect(b.pages[0].site).toContain('exercise-solutions')
  })
})

describe('site allow-list', () => {
  it('accepts only our own https site', () => {
    expect(safeSiteUrl('https://whacademypk.com/games/exercise-solutions.html')).not.toBeNull()
    expect(safeSiteUrl('https://www.whacademypk.com/')).not.toBeNull()
    expect(safeSiteUrl('/games/exercise-solutions.html')).toBe('https://whacademypk.com/games/exercise-solutions.html')
    expect(safeSiteUrl('http://whacademypk.com/')).toBeNull()
    expect(safeSiteUrl('https://evil.example.com/')).toBeNull()
    expect(safeSiteUrl('https://whacademypk.com.evil.com/')).toBeNull()
    expect(safeSiteUrl('javascript:alert(1)')).toBeNull()
    expect(safeSiteUrl(null)).toBeNull()
  })

  it('reads the mode from the address', () => {
    expect(readConfig('').kind).toBe('board')
    expect(readConfig('?mode=exercise').kind).toBe('exercise')
    expect(readConfig('?mode=exercise&src=https://x.com/').site).toContain('whacademypk.com')
  })
})

describe('pdf helpers', () => {
  it('makes safe file names', () => {
    expect(safeFileName('Ex 2.3: Q4 / adjoint?', new Date(2026, 11, 20, 9, 5))).toBe('Ex 2.3 Q4 adjoint 2026-12-20 0905.pdf')
    expect(safeFileName('///', new Date(2026, 11, 20, 14, 30))).toBe('Whiteboard 2026-12-20 1430.pdf')
  })
  it('keeps Roman Urdu and replaces unsupported letters', () => {
    expect(latinOnly('Kal ka sabaq “matrix” ہے')).toBe('Kal ka sabaq "matrix" ??')
  })
})

describe('local storage', () => {
  it('saves, lists, reloads and deletes a board', async () => {
    const b = newBoard('Test board')
    b.pages[0].strokes.push(stroke(0, 0, 50, 50))
    await putBoard(b)
    const list = await listBoards()
    expect(list.find((x) => x.id === b.id)?.pageCount).toBe(1)
    const back = await getBoard(b.id)
    expect(back?.pages[0].strokes).toHaveLength(1)
    await deleteBoard(b.id)
    expect(await getBoard(b.id)).toBeUndefined()
  })

  it('autosaver writes the latest version once', async () => {
    const states: string[] = []
    const saver = new AutoSaver((s) => states.push(s), 5)
    const b = newBoard('Auto')
    saver.schedule(b)
    b.title = 'Auto 2'
    saver.schedule(b)
    await saver.flush()
    expect((await getBoard(b.id))?.title).toBe('Auto 2')
    expect(states.at(-1)).toBe('saved')
    await deleteBoard(b.id)
  })
})

import { planeShape, niceStep, fmtNum, resolvePlane } from '../src/core/plane'
import { backgroundShape } from '../src/core/render'
import { SHAPE_KINDS, pageSize } from '../src/core/types'
import { buildShape, shapeBigEnough } from '../src/core/shapes'
import { strokeBounds } from '../src/core/geometry'

describe('page size', () => {
  it('is landscape by default and portrait on request', () => {
    expect(pageSize({})).toEqual({ w: 1600, h: 900 })
    expect(pageSize({ orient: 'port' })).toEqual({ w: 1200, h: 1680 })
  })
  it('orientation changes undo and redo', () => {
    const p = newPage()
    const h = new History()
    h.push({ t: 'orient', from: 'land', to: 'port' })
    p.orient = 'port'
    expect(h.undo(p)).toBe(true)
    expect(p.orient).toBeUndefined()
    expect(h.redo(p)).toBe(true)
    expect(p.orient).toBe('port')
  })
})

describe('coordinate planes', () => {
  it('picks nice steps and clean number text', () => {
    expect(niceStep(0.9)).toBe(1)
    expect(niceStep(1.1)).toBe(2)
    expect(niceStep(2.1)).toBe(5)
    expect(niceStep(5.1)).toBe(10)
    expect(niceStep(0.12)).toBeCloseTo(0.2)
    expect(fmtNum(0.30000000000000004, 0.1)).toBe('0.3')
    expect(fmtNum(-2, 1)).toBe('-2')
    expect(fmtNum(1e-12, 1)).toBe('0')
  })
  it('2D plane: axis names, numbers and grid switches', () => {
    const base = planeShape('plane2d', 1600, 900)
    const names = base.texts.map((t) => t.text)
    expect(names).toContain('x')
    expect(names).toContain('y')
    expect(names).toContain('O')
    expect(names).toContain('1')
    expect(names).toContain('-1')
    const renamed = planeShape('plane2d', 1600, 900, { xName: 't', yName: 'v(t)' })
    expect(renamed.texts.map((t) => t.text)).toEqual(expect.arrayContaining(['t', 'v(t)']))
    const noGrid = planeShape('plane2d', 1600, 900, { grid: false })
    expect(noGrid.lines.length).toBeLessThan(base.lines.length / 3)
    expect(noGrid.lines.length).toBeGreaterThan(5) // axes, arrows and ticks remain
    const noNum = planeShape('plane2d', 1600, 900, { numbers: false })
    expect(noNum.texts.map((t) => t.text)).not.toContain('1')
    expect(noNum.texts.map((t) => t.text)).toContain('x')
  })
  it('zooming the axes changes the tick numbers', () => {
    const near = planeShape('plane2d', 1600, 900, { ppu: 300 }).texts.map((t) => t.text)
    const far = planeShape('plane2d', 1600, 900, { ppu: 20 }).texts.map((t) => t.text)
    expect(near).toContain('0.5')
    expect(far).toContain('10')
    expect(far).not.toContain('0.5')
  })
  it('Argand plane labels the imaginary axis with i', () => {
    const t = planeShape('argand', 1600, 900).texts.map((x) => x.text)
    expect(t).toContain('Re')
    expect(t).toContain('Im')
    expect(t).toContain('i')
    expect(t).toContain('-i')
    expect(t).toContain('2i')
  })
  it('3D axes have three named axes and dashed negative halves', () => {
    const s = planeShape('plane3d', 1600, 900, { zName: 'w' })
    const t = s.texts.map((x) => x.text)
    expect(t).toEqual(expect.arrayContaining(['x', 'y', 'w']))
    expect(s.lines.filter((l) => l.dash).length).toBe(3)
  })
  it('works in portrait too and stays inside the page', () => {
    const s = planeShape('plane2d', 1200, 1680)
    for (const t of s.texts) {
      expect(t.x).toBeGreaterThan(-5)
      expect(t.x).toBeLessThan(1205)
      expect(t.y).toBeGreaterThan(-5)
      expect(t.y).toBeLessThan(1685)
    }
  })
  it('clamps the scale and keeps the origin on the page', () => {
    const r = resolvePlane('plane2d', { ppu: 1e6, ox: 5, oy: -3 })
    expect(r.ppu).toBe(8000)
    expect(r.ox).toBeLessThanOrEqual(400)
    expect(r.oy).toBeGreaterThanOrEqual(-400)
  })
  it('old "axes" pages draw like the 2D graph', () => {
    expect(backgroundShape('axes', 1600, 900).texts.length).toBe(backgroundShape('plane2d', 1600, 900).texts.length)
  })
})

describe('shapes', () => {
  it('every kind builds finite, non-empty outlines', () => {
    for (const k of SHAPE_KINDS) {
      const paths = buildShape(k, { x0: 100, y0: 100, x1: 400, y1: 300, size: 6 })
      expect(paths.length, k).toBeGreaterThan(0)
      for (const p of paths) {
        expect(p.p.length, k).toBeGreaterThanOrEqual(4)
        expect(p.p.every((n) => Number.isFinite(n)), k).toBe(true)
      }
    }
  })
  it('works for a drag in any direction', () => {
    for (const k of SHAPE_KINDS) {
      const paths = buildShape(k, { x0: 400, y0: 300, x1: 100, y1: 100, size: 6 })
      expect(paths.length, k).toBeGreaterThan(0)
    }
  })
  it('square and circle stay equal-sided', () => {
    const sq = buildShape('square', { x0: 0, y0: 0, x1: 300, y1: 100, size: 4 })[0].p
    const xs = sq.filter((_, i) => i % 2 === 0)
    const ys = sq.filter((_, i) => i % 2 === 1)
    expect(Math.max(...xs) - Math.min(...xs)).toBe(Math.max(...ys) - Math.min(...ys))
  })
  it('ignores a tiny accidental drag', () => {
    expect(shapeBigEnough(0, 0, 3, 2)).toBe(false)
    expect(shapeBigEnough(0, 0, 80, 2)).toBe(true)
  })
  it('a shape stroke is found and erased by its outline, not its inside', () => {
    const shape: Stroke = {
      id: uid(), tool: 'pen', color: '#000', size: 6, pts: [], pen: false,
      shape: { kind: 'rect', fill: false, paths: buildShape('rect', { x0: 100, y0: 100, x1: 300, y1: 200, size: 6 }) },
    }
    expect(strokeHit(shape, 200, 100, 8)).toBe(true) // on the top edge
    expect(strokeHit(shape, 100, 150, 8)).toBe(true) // on the left edge
    expect(strokeHit(shape, 200, 150, 8)).toBe(false) // empty inside
    expect(hitAlong([shape], 200, 40, 200, 160, 8)).toEqual([shape])
    const b = strokeBounds(shape)
    expect(b.x0).toBeLessThan(100)
    expect(b.x1).toBeGreaterThan(300)
  })
})

import { inkXf, rebaseStrokes, sameXf, IDENTITY } from '../src/core/inkxf'
import { screenPageSize } from '../src/core/types'

describe('graph ink coordinates', () => {
  it('identity off graphs, scaled on graphs', () => {
    const flat = newPage('white')
    expect(inkXf(flat)).toBe(IDENTITY)
    const g = newPage('plane2d')
    const x = inkXf(g)
    expect(x.k).toBeCloseTo(1, 5) // starting scale = 80 px per unit
    g.plane = { ppu: 160 }
    expect(inkXf(g).k).toBeCloseTo(2, 5)
  })
  it('rebase keeps ink at the same place on the page', () => {
    const p = newPage('plane2d')
    p.plane = { ppu: 160, ox: 0.25, oy: 0.75 }
    const from = IDENTITY
    const to = inkXf(p)
    const s: Stroke = { id: 'a', tool: 'pen', color: '#000', size: 4, pts: [100, 50, 0.5, 120, 80, 0.5], pen: false }
    rebaseStrokes([s], from, to)
    // page position = tx + k * ink must equal the old page position
    expect(to.tx + to.k * s.pts[0]).toBeCloseTo(100, 4)
    expect(to.ty + to.k * s.pts[1]).toBeCloseTo(50, 4)
    expect(sameXf(from, to)).toBe(false)
  })
  it('fit to screen gives the screen shape and an undoable size op', () => {
    const z = screenPageSize(1000, 500)
    expect(z.w / z.h).toBeCloseTo(2, 1)
    const p = newPage('white')
    const h = new History()
    h.push({ t: 'size', from: undefined, to: z })
    p.size = { ...z }
    expect(pageSize(p).w).toBe(z.w)
    h.undo(p)
    expect(p.size).toBeUndefined()
    h.redo(p)
    expect(p.size?.w).toBe(z.w)
  })
})

describe('highlight box, dots and labelled points', () => {
  it('hlbox and dot build closed outlines', () => {
    for (const k of ['hlbox', 'dot'] as const) {
      const paths = buildShape(k, { x0: 10, y0: 10, x1: 90, y1: 60, size: 4 })
      expect(paths.length).toBeGreaterThan(0)
      expect(paths[0].c).toBe(true)
    }
  })
  it('erasing the dot also removes its label', () => {
    const dot: Stroke = {
      id: 'd', tool: 'pen', color: '#000', size: 2, pts: [], pen: false, point: 'pt-A-1',
      shape: { kind: 'dot', fill: false, solid: true, paths: buildShape('dot', { x0: 90, y0: 90, x1: 110, y1: 110, size: 2 }) },
    }
    const label: Stroke = { id: 'l', tool: 'pen', color: '#000', size: 1, pts: [400, 400, 0.5], pen: false, point: 'pt-A-1', text: { s: 'A', fs: 30 } }
    const other: Stroke = { id: 'o', tool: 'pen', color: '#000', size: 2, pts: [800, 800, 0.5, 820, 820, 0.5], pen: false }
    const hit = hitAlong([dot, label, other], 100, 100, 100, 100, 8)
    expect(hit.map((s) => s.id).sort()).toEqual(['d', 'l'])
  })
  it('text strokes have bounds and can be hit', () => {
    const t: Stroke = { id: 't', tool: 'pen', color: '#000', size: 1, pts: [50, 50, 0.5], pen: false, text: { s: 'Hello', fs: 30 } }
    const b = strokeBounds(t)
    expect(b.x1).toBeGreaterThan(b.x0)
    expect(strokeHit(t, 60, 60, 4)).toBe(true)
    expect(strokeHit(t, 900, 900, 4)).toBe(false)
  })
})
