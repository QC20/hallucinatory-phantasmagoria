/*
 * QualityGovernor – keeps the piece smooth on whatever GPU it lands on.
 *
 * It watches how long frames take and trades pixels for speed: when frames
 * run slow it renders fewer of them (down to `min` of the native resolution),
 * and every so often, when things have been calm for a while, it probes one
 * step back up. A probe that fails within a few seconds triples the wait before
 * the next one, so a GPU that sits right on the edge does not flicker between
 * two sizes. The caller owns what "scale" means; this class only decides it.
 *
 * Pure logic with no DOM access, so it is unit tested with simulated frames.
 */
export class QualityGovernor {
  /**
   * @param {{min?:number, max?:number, targetFps?:number, step?:number, probeAfter?:number}} options
   */
  constructor({ min = 0.4, max = 1, targetFps = 50, step = 0.85, probeAfter = 30 } = {}) {
    this.min = min
    this.max = max
    this.step = step
    this.budget = 1000 / targetFps
    this.baseProbeWait = probeAfter
    this.reset(max)
  }

  /** Start over at `scale` (used when the viewer picks a mode or the canvas is resized for good). */
  reset(scale = this.max) {
    this.scale = Math.min(this.max, Math.max(this.min, scale))
    this.ema = this.budget * 0.9
    this.slowFrames = 0
    this.calm = 0 // seconds of consecutive good frames
    this.sinceChange = 0 // seconds since the scale last moved
    this.probeWait = this.baseProbeWait
    this.probing = false
  }

  /**
   * Feed the interval of one rendered frame, in milliseconds.
   * @returns {number|null} the new scale when it changed, otherwise null
   */
  push(frameMs) {
    // A stall (debugger, a long GC pause) says nothing about the GPU. Slow frames, even very slow ones, do.
    if (!(frameMs > 0) || frameMs > 1000) return null
    const seconds = frameMs / 1000
    this.ema += (frameMs - this.ema) * 0.1
    this.sinceChange += seconds

    const slow = this.ema > this.budget
    this.slowFrames = slow ? this.slowFrames + 1 : 0
    this.calm = slow ? 0 : this.calm + seconds

    // A failed probe is called off quickly; a first reaction waits for a little more evidence.
    const evidence = this.probing ? 15 : 40
    const patience = this.probing ? 0.4 : 1.5
    if (slow && this.slowFrames >= evidence && this.sinceChange > patience && this.scale > this.min) {
      if (this.probing && this.sinceChange < 10) this.probeWait = Math.min(900, this.probeWait * 3)
      this.probing = false
      return this.#move(Math.max(this.min, this.scale * this.step))
    }
    if (!slow && this.calm > this.probeWait && this.scale < this.max) {
      this.probing = true
      return this.#move(Math.min(this.max, this.scale / this.step))
    }
    return null
  }

  #move(scale) {
    this.scale = scale
    this.sinceChange = 0
    this.slowFrames = 0
    this.calm = 0
    this.ema = this.budget * 0.9
    return scale
  }
}
