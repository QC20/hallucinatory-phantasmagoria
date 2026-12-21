/*
 * PointerHandler – normalises mouse / touch input into the coordinate space the
 * shader expects (pixels, origin bottom-left), tracks multi-touch, keeps a
 * Shadertoy-style iMouse, and remembers where the cursor hovers so the tunnel
 * can lean towards it.
 */
export class PointerHandler {
  constructor(element, scale) {
    this.scale = scale
    this.active = false
    this.pointers = new Map()
    this.lastCoords = [0,0]
    this.moves = [0,0]
    // Shadertoy iMouse: xy = last drag position, zw = click position,
    // z > 0 while a button is down, w > 0 only on the frame of the click.
    this.mouse = [0,0,0,0]
    this.down = false
    this.clicked = false
    // Where the cursor last was over the canvas (CSS pixels), pressed or not. Drives the parallax.
    this.hover = { x: 0, y: 0, at: -Infinity }
    const map = (element, scale, x, y) => [x * scale, element.height - y * scale]
    const release = (e) => {
      if (this.count === 1) {
        this.lastCoords = this.first
      }
      this.pointers.delete(e.pointerId)
      this.active = this.pointers.size > 0
      this.down = this.active
    }
    element.addEventListener("pointerdown", (e) => {
      this.active = true
      const p = map(element, this.getScale(), e.clientX, e.clientY)
      this.pointers.set(e.pointerId, p)
      this.mouse = [p[0], p[1], p[0], p[1]]
      this.down = true
      this.clicked = true
      // Keep receiving moves when a drag leaves the canvas.
      try { element.setPointerCapture(e.pointerId) } catch (err) { /* synthetic pointer */ }
    })
    element.addEventListener("pointerup", release)
    element.addEventListener("pointercancel", release)
    element.addEventListener("pointerleave", (e) => {
      if (element.hasPointerCapture && element.hasPointerCapture(e.pointerId)) return
      release(e)
    })
    element.addEventListener("pointermove", (e) => {
      this.hover.x = e.clientX
      this.hover.y = e.clientY
      this.hover.at = performance.now()
      if (!this.active) return
      const p = map(element, this.getScale(), e.clientX, e.clientY)
      this.lastCoords = p
      this.pointers.set(e.pointerId, p)
      this.mouse[0] = p[0]
      this.mouse[1] = p[1]
      this.moves = [this.moves[0]+e.movementX, this.moves[1]+e.movementY]
    })
  }
  getScale() {
    return this.scale
  }
  updateScale(scale) { this.scale = scale }
  reset() {
    this.pointers.clear()
    this.active = false
    this.down = false
    this.moves = [0,0]
  }
  get count() {
    return this.pointers.size
  }
  get move() {
    return this.moves
  }
  get coords() {
    return this.pointers.size > 0 ? Array.from(this.pointers.values()).map((p) => [...p]).flat() : [0, 0]
  }
  get first() {
    return this.pointers.values().next().value || this.lastCoords
  }
  /** Shadertoy-style iMouse, with the sign conventions applied. */
  get shadertoy() {
    const [x, y, cx, cy] = this.mouse
    const result = [x, y, this.down ? Math.abs(cx) : -Math.abs(cx), this.clicked ? Math.abs(cy) : -Math.abs(cy)]
    this.clicked = false
    return result
  }
}
