// Shared helpers for the test suite.
import { PALETTES } from '../src/javascript/director.js'

const TAU = Math.PI * 2
const circ = (a, b, period) => {
  const d = Math.abs(a - b) % period
  return Math.min(d, period - d)
}

/** Everything about a dream state that a viewer could tell apart, as a vector. Periodic values use sin/cos. */
export function features(state) {
  const { flow, shape, detail, look, scene } = state
  const p = PALETTES[scene.palette]
  const angle = (value, period) => [Math.cos((TAU * value) / period), Math.sin((TAU * value) / period)]
  return [
    ...angle(flow[0], TAU), // roll
    ...angle(flow[1], 2), // travel
    ...angle(flow[2], 4), // colour phase
    ...angle(flow[3], TAU), // filament phase
    Math.log(shape[0]) / Math.log(12),
    shape[1] / 0.4,
    shape[2] / 0.55,
    shape[3] / 0.4,
    detail[0] / 20,
    detail[1] / 0.4,
    detail[2] / 2.6,
    look[0] / 0.1,
    look[1] / 0.1,
    scene.arms / 14,
    scene.twist / 3,
    ...p.a,
    ...p.d,
  ]
}

export const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]))

/**
 * Smallest distance between any two samples at least `gap` samples apart: how close the
 * dream ever comes to repeating itself. A periodic signal scores ~0.
 */
export function nearestRecurrence(vectors, gap) {
  let best = Infinity
  let at = [0, 0]
  for (let i = 0; i < vectors.length; i++) {
    for (let j = i + gap; j < vectors.length; j++) {
      const d = distance(vectors[i], vectors[j])
      if (d < best) {
        best = d
        at = [i, j]
      }
    }
  }
  return { distance: best, at }
}

export { circ, TAU }
