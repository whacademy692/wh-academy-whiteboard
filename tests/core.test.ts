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
    expect(safeFileName('Ex 2.3: Q4 / adjoint?', new Date('2026-12-20T00:00:00Z'))).toBe('Ex 2.3 Q4 adjoint 2026-12-20.pdf')
    expect(safeFileName('///', new Date('2026-12-20T00:00:00Z'))).toBe('Whiteboard 2026-12-20.pdf')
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
