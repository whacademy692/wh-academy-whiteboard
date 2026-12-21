// Plain drawing primitives of a page background. The same list is painted on a canvas
// and written into the PDF, so the two always look alike.

export interface BgLine {
  x0: number
  y0: number
  x1: number
  y1: number
  color: string
  width: number
  dash?: number[]
}
export interface BgDot {
  x: number
  y: number
  r: number
  color: string
}
export interface BgText {
  x: number
  y: number
  text: string
  size: number
  color: string
  align: 'left' | 'center' | 'right'
  base: 'top' | 'middle' | 'bottom'
  bold?: boolean
  italic?: boolean
}
export interface BgShape {
  lines: BgLine[]
  dots: BgDot[]
  texts: BgText[]
}
