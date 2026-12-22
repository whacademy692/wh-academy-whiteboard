// Font styles of text labels. System fonts need nothing; the others load from Google Fonts (index.html).
export const TEXT_FONT = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans', sans-serif"

export const FONTS: { id: string; label: string; family: string }[] = [
  { id: 'sys', label: 'Simple', family: TEXT_FONT },
  { id: 'arial', label: 'Arial', family: 'Arial, Helvetica, sans-serif' },
  { id: 'times', label: 'Times New Roman', family: "'Times New Roman', Times, serif" },
  { id: 'georgia', label: 'Georgia', family: 'Georgia, serif' },
  { id: 'verdana', label: 'Verdana', family: 'Verdana, Geneva, sans-serif' },
  { id: 'trebuchet', label: 'Trebuchet', family: "'Trebuchet MS', sans-serif" },
  { id: 'courier', label: 'Courier', family: "'Courier New', Courier, monospace" },
  { id: 'poppins', label: 'Poppins', family: 'Poppins, sans-serif' },
  { id: 'merri', label: 'Merriweather', family: 'Merriweather, serif' },
  { id: 'caveat', label: 'Caveat (handwriting)', family: 'Caveat, cursive' },
  { id: 'patrick', label: 'Patrick Hand', family: "'Patrick Hand', cursive" },
  { id: 'kalam', label: 'Kalam', family: 'Kalam, cursive' },
  { id: 'comic', label: 'Comic Neue', family: "'Comic Neue', cursive" },
  { id: 'dancing', label: 'Dancing Script', family: "'Dancing Script', cursive" },
  { id: 'oswald', label: 'Oswald', family: 'Oswald, sans-serif' },
  { id: 'mono', label: 'Roboto Mono', family: "'Roboto Mono', monospace" },
]

export interface FontStyle {
  ff?: string
  /** bold is the default: only `false` turns it off */
  b?: boolean
  i?: boolean
  u?: boolean
}

export function fontCss(t: FontStyle, fs: number): string {
  const fam = FONTS.find((f) => f.id === t.ff)?.family ?? TEXT_FONT
  return `${t.i ? 'italic ' : ''}${t.b === false ? 400 : 700} ${fs}px ${fam}`
}
