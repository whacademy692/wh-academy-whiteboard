import type { Background, Page, Stroke } from './types'

/** One undoable change to a page. */
export type Op =
  | { t: 'add'; ss: Stroke[] }
  | { t: 'del'; ss: Stroke[]; at: number[] }
  | { t: 'bg'; from: Background; to: Background }

/** Apply an op to a page (redo direction). */
export function applyOp(page: Page, op: Op): void {
  switch (op.t) {
    case 'add':
      page.strokes.push(...op.ss)
      break
    case 'del': {
      const ids = new Set(op.ss.map((s) => s.id))
      page.strokes = page.strokes.filter((s) => !ids.has(s.id))
      break
    }
    case 'bg':
      page.bg = op.to
      break
  }
}

/** Undo an op (inverse direction). */
export function revertOp(page: Page, op: Op): void {
  switch (op.t) {
    case 'add': {
      const ids = new Set(op.ss.map((s) => s.id))
      page.strokes = page.strokes.filter((s) => !ids.has(s.id))
      break
    }
    case 'del':
      // `at` is ascending, so inserting in order restores the original z-order.
      op.ss.forEach((s, i) => page.strokes.splice(op.at[i], 0, s))
      break
    case 'bg':
      page.bg = op.from
      break
  }
}

const LIMIT = 400

/** Undo/redo stacks of one page. Kept in memory only. */
export class History {
  private undos: Op[] = []
  private redos: Op[] = []

  push(op: Op): void {
    this.undos.push(op)
    if (this.undos.length > LIMIT) this.undos.shift()
    this.redos = []
  }

  get canUndo(): boolean {
    return this.undos.length > 0
  }

  get canRedo(): boolean {
    return this.redos.length > 0
  }

  undo(page: Page): boolean {
    const op = this.undos.pop()
    if (!op) return false
    revertOp(page, op)
    this.redos.push(op)
    return true
  }

  redo(page: Page): boolean {
    const op = this.redos.pop()
    if (!op) return false
    applyOp(page, op)
    this.undos.push(op)
    return true
  }
}

/** Build a 'del' op for the given strokes, remembering where they were. */
export function makeDelOp(page: Page, strokes: Stroke[]): Op {
  const ids = new Set(strokes.map((s) => s.id))
  const ss: Stroke[] = []
  const at: number[] = []
  page.strokes.forEach((s, i) => {
    if (ids.has(s.id)) {
      ss.push(s)
      at.push(i)
    }
  })
  return { t: 'del', ss, at }
}
