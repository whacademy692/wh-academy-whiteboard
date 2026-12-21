// Whether the logo badge is painted on pages. One flag for the whole app.
let on = true
export function brandOn(): boolean {
  return on
}
export function setBrand(v: boolean): void {
  on = v
}
