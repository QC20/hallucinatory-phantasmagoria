/*
 * Caption – the quiet title that surfaces whenever the dream moves into a new
 * scene ("Weightless Orchid Vortex"), like a museum label that appears and
 * leaves. It is decorative, so it is hidden from screen readers; the same
 * information is available in the stats overlay (I).
 */
export class Caption {
  constructor(element, { hold = 7000 } = {}) {
    this.element = element
    this.title = element.querySelector('.caption-title')
    this.meta = element.querySelector('.caption-meta')
    this.hold = hold
    this.enabled = true
    this.timer = 0
  }

  show(title, meta) {
    if (!this.enabled) return
    this.title.textContent = title
    this.meta.textContent = meta
    this.element.classList.add('show')
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.hide(), this.hold)
  }

  hide() {
    clearTimeout(this.timer)
    this.element.classList.remove('show')
  }

  setEnabled(enabled) {
    this.enabled = enabled
    if (!enabled) this.hide()
  }
}
