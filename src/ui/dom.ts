export type Child = Node | string | null | undefined | false

/** Tiny element builder. Never sets a `style` attribute (the page CSP forbids it). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue
    if (k === 'class') el.className = String(v)
    else if (k === 'text') el.textContent = String(v)
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener)
    } else el.setAttribute(k, v === true ? '' : String(v))
  }
  for (const c of kids) if (c) el.append(c)
  return el
}

export interface ModalButton<T> {
  label: string
  value: T
  kind?: 'primary' | 'danger' | 'plain'
}

/** Our own confirm box: window.confirm is blocked or ugly inside panels and on tablets. */
export function modal<T>(title: string, text: string, buttons: ModalButton<T>[]): Promise<T> {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement as HTMLElement | null
    const close = (v: T) => {
      overlay.remove()
      prevFocus?.focus?.()
      resolve(v)
    }
    const btns = buttons.map((b) =>
      h('button', { class: `btn btn--${b.kind ?? 'plain'}`, type: 'button', onClick: () => close(b.value) }, b.label),
    )
    const overlay = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'modal__box' }, h('h2', { class: 'modal__title' }, title), h('p', { class: 'modal__text' }, text), h('div', { class: 'modal__btns' }, ...btns)),
    )
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close(buttons[buttons.length - 1].value)
    })
    document.body.append(overlay)
    btns[0]?.focus()
  })
}

let toastTimer: ReturnType<typeof setTimeout> | null = null
export function toast(text: string): void {
  let el = document.getElementById('toast')
  if (!el) {
    el = h('div', { id: 'toast', class: 'toast', role: 'status' })
    document.body.append(el)
  }
  el.textContent = text
  el.classList.add('is-on')
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el?.classList.remove('is-on'), 3500)
}
