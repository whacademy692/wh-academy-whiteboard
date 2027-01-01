/** A label whose words differ in colour, bold, italic or underline is kept as runs (one line of text). */
import { fontCss, type FontStyle } from './fonts'

export interface Run {
  t: string
  b: boolean
  i: boolean
  u: boolean
  c: string
}

const same = (a: Run, b: Run) => a.b === b.b && a.i === b.i && a.u === b.u && a.c === b.c

export const runFont = (r: Run, ff: FontStyle['ff'], fs: number): string => fontCss({ ff, b: r.b, i: r.i }, fs)

function hex(c: string): string {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c)
  if (m) return '#' + [m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c.toLowerCase() : ''
}

/** what was typed in an editable box, as runs; new lines become spaces because a label is one line */
export function parseRuns(root: Node, base: Omit<Run, 't'>): Run[] {
  const out: Run[] = []
  const push = (t: string, s: Omit<Run, 't'>) => {
    if (!t) return
    const run = { t, ...s }
    const last = out[out.length - 1]
    if (last && same(last, run)) last.t += t
    else out.push(run)
  }
  const walk = (node: Node, s: Omit<Run, 't'>) => {
    node.childNodes.forEach((n) => {
      if (n.nodeType === 3) push((n.nodeValue ?? '').replace(/\u200b/g, '').replace(/[\n\u00a0]+/g, ' '), s)
      else if (n instanceof HTMLElement) {
        const o = { ...s }
        const tag = n.tagName
        const st = n.style
        if (tag === 'B' || tag === 'STRONG') o.b = true
        if (tag === 'I' || tag === 'EM') o.i = true
        if (tag === 'U') o.u = true
        if (st.fontWeight) o.b = /^(bold|bolder|[6-9]00)$/.test(st.fontWeight)
        if (st.fontStyle) o.i = st.fontStyle === 'italic'
        const deco = `${st.textDecorationLine} ${st.textDecoration}`
        if (/underline/.test(deco)) o.u = true
        else if (/\bnone\b/.test(deco)) o.u = false
        const c = hex(st.color) || (tag === 'FONT' ? hex(n.getAttribute('color') ?? '') : '')
        if (c) o.c = c
        walk(n, o)
      }
    })
  }
  walk(root, base)
  return out
}

/** Runs as plain tags. Style attributes are not used: the board's content security policy ignores them. */
export function fillRuns(el: HTMLElement, runs: readonly Run[], ownColor: string): void {
  el.textContent = ''
  for (const r of runs) {
    let node: Node = document.createTextNode(r.t)
    const wrap = (tag: string) => {
      const w = document.createElement(tag)
      w.append(node)
      node = w
      return w
    }
    if (r.u) wrap('u')
    if (r.i) wrap('i')
    if (r.b) wrap('b')
    if (r.c !== ownColor) wrap('font').setAttribute('color', r.c)
    el.append(node)
  }
}

export function runsWidth(ctx: CanvasRenderingContext2D, runs: readonly Run[], ff: FontStyle['ff'], fs: number): number {
  let w = 0
  for (const r of runs) {
    ctx.font = runFont(r, ff, fs)
    w += ctx.measureText(r.t).width
  }
  return w
}

export function drawRuns(ctx: CanvasRenderingContext2D, runs: readonly Run[], ff: FontStyle['ff'], fs: number, x: number, y: number): void {
  let at = x
  for (const r of runs) {
    ctx.font = runFont(r, ff, fs)
    ctx.fillStyle = r.c
    const w = ctx.measureText(r.t).width
    ctx.fillText(r.t, at, y)
    if (r.u) ctx.fillRect(at, y + fs * 1.06, w, Math.max(1.5, fs / 14))
    at += w
  }
}

/** key names are shown only on a computer with a mouse, never on a phone or tablet */
export const isPC = (): boolean =>
  typeof navigator !== 'undefined' &&
  !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) &&
  (!window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches)
export const keyName = (k: string): string => (/Mac/.test(navigator.userAgent) ? '⌘' : 'Ctrl+') + k.toUpperCase()
