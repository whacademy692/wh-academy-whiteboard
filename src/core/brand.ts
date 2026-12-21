// The W.H. Academy logo shown on every board page. It is a small image that ships
// with the board (no request to any other site).

export const BRAND_NAME = 'W.H. Academy'

let logo: HTMLImageElement | null = null
let loaded = false
const listeners = new Set<() => void>()

export function logoImage(): HTMLImageElement | null {
  return loaded ? logo : null
}

export function onLogoReady(cb: () => void): void {
  if (loaded) cb()
  else listeners.add(cb)
}

export function loadLogo(): void {
  if (logo || typeof Image === 'undefined') return
  logo = new Image()
  logo.decoding = 'async'
  logo.onload = () => {
    loaded = true
    listeners.forEach((cb) => cb())
    listeners.clear()
  }
  logo.onerror = () => {
    logo = null
  }
  logo.src = new URL('logo.png', document.baseURI).href
}

/** The logo as PNG data for the PDF (waits briefly for the image to load). */
export function logoDataUrl(): Promise<string | null> {
  return new Promise((resolve) => {
    loadLogo()
    let done = false
    const finish = () => {
      if (done) return
      done = true
      const img = logoImage()
      if (!img) return resolve(null)
      try {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth || 192
        c.height = img.naturalHeight || 192
        c.getContext('2d')!.drawImage(img, 0, 0)
        resolve(c.toDataURL('image/png'))
      } catch {
        resolve(null)
      }
    }
    onLogoReady(finish)
    setTimeout(finish, 3000)
  })
}

/** Where the badge sits on a page of w x h (logical px): bottom-right corner. */
export function brandBox(w: number, h: number, textWidth: number): { x: number; y: number; w: number; h: number; ls: number } {
  const ls = 52
  const pad = 12
  const bw = pad * 2 + ls + 10 + textWidth
  const bh = ls + pad * 2
  return { x: w - 24 - bw, y: h - 22 - bh, w: bw, h: bh, ls }
}

export const BRAND_FONT = 30

/** Paint the badge on a canvas. `dark` = blackboard page. */
export function drawBrand(ctx: CanvasRenderingContext2D, w: number, h: number, dark: boolean): void {
  ctx.save()
  ctx.font = `800 ${BRAND_FONT}px system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
  const tw = ctx.measureText(BRAND_NAME).width
  const b = brandBox(w, h, tw)
  ctx.globalAlpha = dark ? 0.9 : 0.92
  ctx.fillStyle = dark ? '#0f1417' : '#ffffff'
  ctx.strokeStyle = dark ? '#475569' : '#c7d2fe'
  ctx.lineWidth = 2
  roundRect(ctx, b.x, b.y, b.w, b.h, b.h / 2)
  ctx.fill()
  ctx.stroke()
  ctx.globalAlpha = 1
  const img = logoImage()
  if (img) ctx.drawImage(img, b.x + 12, b.y + 12, b.ls, b.ls)
  ctx.fillStyle = dark ? '#e0e7ff' : '#3730a3'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(BRAND_NAME, b.x + 12 + b.ls + 10, b.y + b.h / 2 + 1)
  ctx.restore()
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}
