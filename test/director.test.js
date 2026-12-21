import test from 'node:test'
import assert from 'node:assert/strict'
import {
  PALETTES,
  SCENE_JITTER,
  SCENE_PERIOD,
  WIPE_SECONDS,
  createDirector,
  createPack,
  formatSeed,
  noise,
  packDream,
  parseSeed,
  rand,
} from '../src/javascript/director.js'
import { TAU, circ, features, nearestRecurrence } from './helpers.js'

const SEEDS = [0, 1, 0x5eed0001, 0xdeadbeef, 0xffffffff]

test('rand is deterministic, in [0, 1) and evenly spread', () => {
  let sum = 0
  for (let i = 0; i < 20000; i++) {
    const r = rand(42, i)
    assert.ok(r >= 0 && r < 1)
    assert.equal(r, rand(42, i))
    sum += r
  }
  assert.ok(Math.abs(sum / 20000 - 0.5) < 0.01, 'mean should be about one half')
  assert.notEqual(rand(1, 5), rand(2, 5), 'seed matters')
})

test('noise is smooth, bounded and centred', () => {
  let sum = 0
  let max = 0
  const n = 40000
  for (let i = 0; i < n; i++) {
    const x = i * 0.05
    const v = noise(7, x)
    max = Math.max(max, Math.abs(v))
    sum += v
    assert.ok(Math.abs(v - noise(7, x + 0.001)) < 0.01, `noise jumps near x=${x}`)
  }
  assert.ok(max < 1.2, `noise stays near [-1, 1] (peak ${max})`)
  assert.ok(Math.abs(sum / n) < 0.05, 'noise has no drift')
})

test('seeds round-trip through their URL form', () => {
  for (const seed of SEEDS) assert.equal(parseSeed(formatSeed(seed)), seed)
  assert.equal(formatSeed(255), '000000ff')
  for (const bad of ['', 'xyz', '123456789', '-1', '1.5', null, undefined]) assert.equal(parseSeed(bad), null, `rejects ${bad}`)
})

test('a seed always plays the same dream, and seeds differ', () => {
  const a = createDirector(123)
  const b = createDirector(123)
  for (const t of [0, 1.5, 77, 1234.5, 90000]) assert.deepEqual(a.at(t), b.at(t))
  assert.notDeepEqual(createDirector(1).at(500).flow, createDirector(2).at(500).flow)
})

test('time can be sought in any order and gives the same answer (a pure function of seed and t)', () => {
  const sequential = createDirector(99)
  const jumpy = createDirector(99)
  const times = Array.from({ length: 200 }, (_, i) => i * 37.31)
  const expected = times.map((t) => sequential.at(t))
  const shuffled = times.map((t, i) => [t, i]).sort((x, y) => ((x[1] * 7919) % 211) - ((y[1] * 7919) % 211))
  for (const [t, i] of shuffled) assert.deepEqual(jumpy.at(t), expected[i])
})

test('every value is finite for any time, including days in and bad input', () => {
  for (const seed of SEEDS) {
    const d = createDirector(seed)
    for (const t of [-5, NaN, Infinity, 0, 0.001, 59.9, 3600, 86400, 864000, 1e7]) {
      const s = d.at(t)
      for (const group of [s.flow, s.shape, s.detail, s.look, [s.blend, s.age]]) {
        for (const v of group) assert.ok(Number.isFinite(v), `seed ${seed} t=${t}: ${v}`)
      }
    }
  }
  assert.equal(createDirector(1).at(-5).t, 0)
  assert.equal(createDirector(1).at(NaN).t, 0)
})

test('values stay in the ranges the shader was tuned for', () => {
  for (const seed of SEEDS) {
    const d = createDirector(seed)
    for (let t = 0; t < 7200; t += 11) {
      const { flow, shape, detail, look } = d.at(t)
      assert.ok(flow[0] >= 0 && flow[0] < TAU, 'roll is wrapped')
      assert.ok(flow[1] >= 0 && flow[1] < 2, 'travel is wrapped to the cell period')
      assert.ok(flow[2] >= 0 && flow[2] < 4, 'colour phase is wrapped')
      assert.ok(flow[3] >= 0 && flow[3] < TAU, 'filament phase is wrapped')
      assert.ok(shape[0] >= 0.85 - 1e-9 && shape[0] <= 10 + 1e-9, `roundness ${shape[0]}`)
      assert.ok(shape[1] >= 0.12 - 1e-9 && shape[1] <= 0.4 + 1e-9, `size ${shape[1]}`)
      assert.ok(shape[2] >= 0.18 - 1e-9 && shape[2] <= 0.55 + 1e-9, `softness ${shape[2]}`)
      assert.ok(shape[3] >= 0.15 - 1e-9 && shape[3] <= 0.4 + 1e-9, `glow ${shape[3]}`)
      assert.ok(detail[0] >= 8 - 1e-9 && detail[0] <= 20 + 1e-9, `filament ${detail[0]}`)
      assert.ok(detail[1] >= 0 && detail[1] <= 0.4 + 1e-9, `melt ${detail[1]}`)
      assert.ok(Math.abs(look[0]) < 0.2 && Math.abs(look[1]) < 0.2, 'meander stays gentle')
    }
  }
})

test('scene structure is always something the shader can close seamlessly around the ring', () => {
  const arms = new Set()
  const twists = new Set()
  const palettes = new Set()
  for (let seed = 0; seed < 300; seed++) {
    const d = createDirector(seed)
    for (let k = 0; k < 20; k++) {
      const s = d.sceneAt(d.boundary(k) + 1)
      assert.ok(Number.isInteger(s.arms) && s.arms >= 4 && s.arms <= 14, `arms ${s.arms}`)
      assert.ok(Number.isInteger(s.twist) && Math.abs(s.twist) <= 3, `twist ${s.twist}`)
      assert.ok(Number.isInteger(s.harmonics) && s.harmonics >= 1, `harmonics ${s.harmonics}`)
      assert.ok(PALETTES[s.palette], 'palette exists')
      assert.match(s.title, /^[A-Z][a-z]+ [A-Za-z]+ [A-Za-z]+$/)
      arms.add(s.arms)
      twists.add(s.twist)
      palettes.add(s.palette)
    }
  }
  assert.equal(arms.size, 9, 'all nine arm counts occur')
  assert.equal(twists.size, 7, 'all seven twists occur')
  assert.equal(palettes.size, PALETTES.length, 'every palette occurs')
})

test('palettes cannot go negative (the shader takes square roots)', () => {
  for (const p of PALETTES) {
    for (let ch = 0; ch < 3; ch++) assert.ok(p.a[ch] - Math.abs(p.b[ch]) >= -1e-9, `${p.name} channel ${ch} dips below zero`)
    for (const c of p.c) assert.equal((c * 4) % 1, 0, `${p.name}: c must be a multiple of 1/4 so wrapped phase stays exact`)
    assert.ok(p.weight > 0)
  }
  assert.equal(new Set(PALETTES.map((p) => p.name)).size, PALETTES.length, 'palette names are unique')
})

test('scenes arrive on a schedule with room for the wipe to finish', () => {
  assert.ok(SCENE_PERIOD - 2 * SCENE_JITTER > WIPE_SECONDS, 'a wipe always finishes before the next scene starts')
  for (const seed of SEEDS) {
    const d = createDirector(seed)
    assert.equal(d.boundary(0), 0)
    for (let k = 1; k < 500; k++) {
      const gap = d.boundary(k + 1) - d.boundary(k)
      assert.ok(gap >= SCENE_PERIOD - 2 * SCENE_JITTER - 1e-9 && gap <= SCENE_PERIOD + 2 * SCENE_JITTER + 1e-9, `scene ${k} lasts ${gap}`)
    }
    for (let t = 0; t < 20000; t += 13.7) {
      const s = d.at(t)
      assert.ok(d.boundary(s.scene.index) <= t + 1e-9 && t < d.boundary(s.scene.index + 1), `t=${t} is not inside scene ${s.scene.index}`)
    }
  }
})

test('a scene wipes in smoothly and leaves nothing to pop', () => {
  const d = createDirector(2024)
  const b = d.boundary(3)
  const before = d.at(b - 0.01)
  assert.equal(before.blend, 0)
  assert.equal(before.scenes[0], before.scenes[1], 'one scene on screen outside a wipe')

  let last = -1
  for (let dt = 0; dt < WIPE_SECONDS - 0.01; dt += 0.05) {
    const s = d.at(b + dt)
    assert.ok(s.blend >= last - 1e-12, 'blend only grows')
    assert.ok(s.blend >= 0 && s.blend <= 1)
    assert.equal(s.scenes[1].index, 3)
    assert.equal(s.scenes[0].index, 2)
    last = s.blend
  }
  assert.ok(last > 0.99, `the wipe ends at 1 (${last})`)

  const after = d.at(b + WIPE_SECONDS + 0.01)
  assert.equal(after.blend, 0)
  assert.equal(after.scenes[0].index, 3)
  assert.equal(after.scenes[1].index, 3)
})

test('motion is continuous: no value jumps between frames (60 fps, ten minutes, several dreams)', () => {
  const dt = 1 / 60
  // Largest believable change per frame for each channel, from the speeds the director allows.
  const limit = { travel: 0.08, roll: 0.01, colour: 0.015, stripe: 0.4, shape: 0.004, detail: 0.02, look: 0.002 }
  for (const seed of [3, 0xabcdef, 0x5eed0001]) {
    const d = createDirector(seed)
    let prev = d.at(0)
    for (let i = 1; i <= 36000; i++) {
      const s = d.at(i * dt)
      assert.ok(circ(s.flow[1], prev.flow[1], 2) < limit.travel, `travel jumps at t=${i * dt}`)
      assert.ok(circ(s.flow[0], prev.flow[0], TAU) < limit.roll, `roll jumps at t=${i * dt}`)
      assert.ok(circ(s.flow[2], prev.flow[2], 4) < limit.colour, `colour jumps at t=${i * dt}`)
      assert.ok(circ(s.flow[3], prev.flow[3], TAU) < limit.stripe, `filament phase jumps at t=${i * dt}`)
      for (let k = 0; k < 4; k++) assert.ok(Math.abs(s.shape[k] - prev.shape[k]) < limit.shape * (k === 0 ? 10 : 1), `shape[${k}] jumps at t=${i * dt}`)
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(s.detail[k] - prev.detail[k]) < limit.detail * (k === 0 ? 10 : 1), `detail[${k}] jumps at t=${i * dt}`)
      assert.ok(Math.abs(s.look[0] - prev.look[0]) < limit.look && Math.abs(s.look[1] - prev.look[1]) < limit.look, 'look jumps')
      prev = s
    }
  }
})

test('the dream never comes back to where it has been (four hours, three dreams)', () => {
  // Sample every six seconds, then find the closest two moments that are at least 90 s apart.
  // A fixed set of sine waves, like the original piece, returns to ~0; the director stays far away.
  for (const seed of [1, 0xdeadbeef, 0x5eed0001]) {
    const d = createDirector(seed)
    const vectors = []
    for (let t = 0; t < 4 * 3600; t += 6) vectors.push(features(d.at(t)))
    const { distance } = nearestRecurrence(vectors, 15)
    assert.ok(distance > 0.25, `seed ${seed.toString(16)}: two moments differ by only ${distance.toFixed(3)}`)
  }
})

test('the recurrence metric can see a repeat (control: the original piece\'s fixed sine waves)', () => {
  const vectors = []
  for (let t = 0; t < 4 * 3600; t += 6) vectors.push([Math.sin(0.2 * t), Math.cos(t), Math.cos(0.5 * t), ((0.5 * t) % 2) / 2])
  assert.ok(nearestRecurrence(vectors, 15).distance < 0.01, 'a fixed set of waves does come back')
})

test('packDream writes the layout the shader expects', () => {
  const pack = createPack()
  assert.equal(pack.flow.length, 4)
  assert.equal(pack.shape.length, 4)
  assert.equal(pack.detail.length, 4)
  assert.equal(pack.look.length, 2)
  assert.equal(pack.scene.length, 8, 'vec4[2]')
  assert.equal(pack.palette.length, 24, 'vec3[8]')
  // A fresh pack is the original piece: eight arms, a twist of two, the Phantasm palette.
  assert.deepEqual([...pack.scene.slice(0, 3)], [8, 2, 107])
  assert.deepEqual([...pack.palette.slice(0, 3)], PALETTES[0].a)

  const d = createDirector(0x5eed0001)
  const state = d.at(d.boundary(1) + 4)
  assert.ok(state.blend > 0 && state.blend < 1, 'mid-wipe')
  packDream(state, pack)
  assert.equal(pack.scene[0], state.scenes[0].arms)
  assert.equal(pack.scene[4], state.scenes[1].arms)
  const incoming = PALETTES[state.scenes[1].palette]
  assert.deepEqual([...pack.palette.slice(12, 15)], incoming.a.map((v) => Math.fround(v)))
  assert.deepEqual([...pack.palette.slice(21, 24)], incoming.d.map((v) => Math.fround(v)))
  assert.equal(pack.blend, state.blend)
  assert.ok(pack.seed >= 0 && pack.seed < 1)
})
