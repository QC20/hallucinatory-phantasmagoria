import test from 'node:test'
import assert from 'node:assert/strict'
import { QualityGovernor } from '../src/javascript/quality.js'

/** Run a fake GPU: a frame costs `cost` ms at full resolution, scaling with the pixel count (scale squared). */
function simulate(governor, { cost, seconds, refresh = 16.7 }) {
  const changes = []
  let elapsed = 0
  while (elapsed < seconds) {
    const frameMs = Math.max(refresh, cost * governor.scale * governor.scale)
    elapsed += frameMs / 1000
    const next = governor.push(frameMs)
    if (next !== null) changes.push({ at: elapsed, scale: next })
  }
  return changes
}

test('a GPU with headroom is never touched', () => {
  const governor = new QualityGovernor()
  assert.deepEqual(simulate(governor, { cost: 9, seconds: 300 }), [])
  assert.equal(governor.scale, 1)
})

test('a slow GPU is brought down until frames fit the budget, then left alone', () => {
  const governor = new QualityGovernor() // budget: 50 fps = 20 ms
  const changes = simulate(governor, { cost: 45, seconds: 600 })
  assert.ok(changes.length > 0 && changes[0].scale < 1, 'it reacts')
  assert.ok(changes[0].at < 5, `it reacts within seconds (${changes[0].at.toFixed(1)} s)`)
  assert.ok(governor.scale <= Math.sqrt(20 / 45) + 0.001 || governor.scale === governor.min, `settled at a size whose frames fit: ${governor.scale}`)
  assert.ok(governor.scale >= governor.min)
  // Once settled it may probe upwards now and then (an up and a down each time), but with growing gaps.
  const late = changes.filter((c) => c.at > 120)
  assert.ok(late.length <= 4, `it does not flicker between sizes once settled (${late.length} changes after 2 minutes)`)
})

test('a GPU that is hopeless bottoms out at the minimum and stays there', () => {
  const governor = new QualityGovernor({ min: 0.5 })
  simulate(governor, { cost: 400, seconds: 120 })
  assert.equal(governor.scale, 0.5)
})

test('it probes back up after a long calm spell, and backs off when the probe fails', () => {
  const governor = new QualityGovernor({ probeAfter: 10 })
  governor.reset(0.7)
  // A GPU that can do ~0.8 but not 1.0: 20 ms budget at cost 30 means scale <= .816.
  const changes = simulate(governor, { cost: 30, seconds: 400 })
  const ups = changes.filter((c, i) => i > 0 && c.scale > changes[i - 1].scale)
  assert.ok(ups.length >= 1, 'it tries a larger size')
  const gaps = changes.map((c, i) => (i ? c.at - changes[i - 1].at : Infinity)).slice(1)
  assert.ok(Math.max(...gaps) > 20, 'failed probes wait longer before the next try')
  assert.ok(governor.scale <= 0.82, 'it ends at a size that works')
})

test('stalls (over a second) say nothing about the GPU, but merely slow frames do', () => {
  const governor = new QualityGovernor()
  for (let i = 0; i < 500; i++) assert.equal(governor.push(2500), null)
  for (const bad of [0, -3, NaN, Infinity]) assert.equal(governor.push(bad), null)
  assert.equal(governor.scale, 1)
  for (let i = 0; i < 200 && governor.scale === 1; i++) governor.push(300)
  assert.ok(governor.scale < 1, 'a run of 300 ms frames is a slow GPU, not a stall')
})

test('reset clamps into range and forgets history', () => {
  const governor = new QualityGovernor({ min: 0.5, max: 1 })
  governor.reset(5)
  assert.equal(governor.scale, 1)
  governor.reset(0.1)
  assert.equal(governor.scale, 0.5)
})
