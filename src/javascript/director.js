/*
 * Director – the score that keeps the piece from ever repeating.
 *
 * The original shader moved to a fixed set of sine waves, so the same eight
 * arms, the same tile shape and the same palette returned again and again. The
 * Director replaces that with a *seeded, endless score*: a pure function
 *
 *     createDirector(seed).at(t)  →  everything the shader needs at time t
 *
 * Because it is a pure function of (seed, t) rather than a simulation that is
 * stepped forward, it behaves well with everything a viewer can do to time:
 * pausing, seeking, restarting, recording and sharing "this exact moment" all
 * just work, and the same seed always plays the same dream.
 *
 * It composes three layers:
 *
 *   1. Velocity fields (travel, roll, colour and stripe phase). Smooth random
 *      *speeds* are integrated analytically, so positions wander without ever
 *      returning to where they were. Hours in, the camera is somewhere it has
 *      never been.
 *   2. Slow noise on the look of the tile: roundness (diamond ↔ disc ↔
 *      squircle), size, edge softness, glow, filament frequency, liquid warp.
 *   3. Scenes. Every 50-110 seconds the structure of the tunnel changes: how
 *      many arms it has, which way it spirals, and which colour family it
 *      lives in. A scene arrives as a wipe that grows out of the vanishing
 *      point, so the shader draws both scenes only during that short
 *      transition.
 *
 * This file has no DOM or WebGL dependencies, so it is unit tested in Node.
 */

export const SCENE_PERIOD = 78 // average seconds per scene
export const SCENE_JITTER = 28 // ± seconds of randomness on every boundary
export const WIPE_SECONDS = 9 // how long a scene takes to grow in

/* ───────────────────────────── seeded randomness ───────────────────────────── */

/** 32-bit avalanche mix (the murmur3 finaliser). */
export function mix32(h) {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** Deterministic number in [0, 1) for a seed and one or two integer keys. */
export function rand(seed, i, j = 0) {
  const a = mix32((seed ^ Math.imul(i | 0, 0x9e3779b1)) >>> 0)
  return mix32((a ^ Math.imul((j | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0) / 4294967296
}

/** A fresh, unpredictable seed: 32 bits from the platform's CSPRNG when there is one. */
export function randomSeed() {
  const c = globalThis.crypto
  if (c && c.getRandomValues) return c.getRandomValues(new Uint32Array(1))[0]
  return (Math.random() * 4294967296) >>> 0
}

/** Seeds travel in URLs as lowercase hex. */
export const formatSeed = (seed) => (seed >>> 0).toString(16).padStart(8, '0')

export function parseSeed(text) {
  return /^[0-9a-f]{1,8}$/i.test(String(text)) ? parseInt(text, 16) >>> 0 : null
}

/* ─────────────────────── smooth noise and its integral ─────────────────────── */

const lattice = (seed, i) => rand(seed, i) * 2 - 1

/** Catmull-Rom through four lattice values: smooth, and unlike value noise it never stalls at the knots. */
function spline(p0, p1, p2, p3, f) {
  return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f)
}

/** ∫₀ᶠ spline(…, u) du, for the same segment. */
function splineIntegral(p0, p1, p2, p3, f) {
  return 0.5 * (2 * p1 * f + ((p2 - p0) * f * f) / 2 + ((2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f * f) / 3 + ((3 * p1 - p0 - 3 * p2 + p3) * f * f * f * f) / 4)
}

/** Smooth random curve in roughly [-1, 1]. `x` is measured in lattice cells (one random value per unit). */
export function noise(seed, x) {
  const i = Math.floor(x)
  return spline(lattice(seed, i - 1), lattice(seed, i), lattice(seed, i + 1), lattice(seed, i + 2), x - i)
}

/** Two octaves: a broad swing with a little life on top. Still roughly [-1, 1]. */
export function fbm(seed, x) {
  return (noise(seed, x) * 2 + noise(seed + 1, x * 2.13 + 7.7)) / 3
}

/**
 * Exact running integral F(x) = ∫₀ˣ noise(seed, u) du, cached per whole cell so
 * that asking for an hour into the future costs no more than asking for now.
 */
function integrator(seed) {
  const sums = [0]
  const cell = (i) => [lattice(seed, i - 1), lattice(seed, i), lattice(seed, i + 1), lattice(seed, i + 2)]
  return (x) => {
    const i = Math.floor(x)
    while (sums.length <= i) {
      const n = sums.length - 1
      sums.push(sums[n] + splineIntegral(...cell(n), 1))
    }
    return sums[i] + splineIntegral(...cell(i), x - i)
  }
}

/* ───────────────────────────────── palettes ────────────────────────────────── */

/*
 * Cosine palettes (Inigo Quilez): colour(x) = a + b·cos(2π(c·x + d)).
 * "Phantasm" is the palette of the original piece, written in that form.
 * Every `c` is a multiple of ¼ so a phase that is wrapped modulo 4 is exact.
 *
 * The shader squares and then square-roots colour on its way to the screen,
 * which halves the contrast between channels. So a palette only reads as a
 * colour when its channels really differ: keep one or two near zero, and
 * keep every channel non-negative (a ≥ b) so nothing is clipped.
 */
export const PALETTES = [
  { name: 'Phantasm', weight: 3, a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [0.5, 0.5, 0.5], d: [-0.0908, 0.0683, 0.2274] },
  { name: 'Prism', weight: 2, a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [0.5, 0.5, 0.5], d: [0.0, 0.33, 0.67] },
  { name: 'Ember', weight: 2, a: [0.62, 0.2, 0.04], b: [0.5, 0.2, 0.04], c: [0.5, 0.5, 0.5], d: [0.0, 0.05, 0.1] },
  { name: 'Glacier', weight: 2, a: [0.1, 0.38, 0.62], b: [0.1, 0.38, 0.38], c: [0.5, 0.5, 0.5], d: [0.0, 0.04, 0.08] },
  { name: 'Orchid', weight: 2, a: [0.5, 0.15, 0.55], b: [0.5, 0.15, 0.45], c: [0.5, 0.5, 0.5], d: [0.0, 0.1, 0.04] },
  { name: 'Verdigris', weight: 2, a: [0.15, 0.5, 0.4], b: [0.15, 0.45, 0.35], c: [0.5, 0.5, 0.5], d: [0.1, 0.0, 0.12] },
  { name: 'Solar', weight: 1, a: [0.6, 0.45, 0.12], b: [0.4, 0.45, 0.12], c: [0.5, 0.5, 0.5], d: [0.0, 0.04, 0.0] },
  { name: 'Abyss', weight: 1, a: [0.06, 0.28, 0.48], b: [0.06, 0.28, 0.44], c: [0.5, 0.5, 0.5], d: [0.0, 0.05, 0.1] },
  { name: 'Acid', weight: 1, a: [0.5, 0.55, 0.4], b: [0.5, 0.45, 0.4], c: [0.5, 0.5, 0.5], d: [0.2, 0.0, 0.6] },
  { name: 'Rosewater', weight: 1, a: [0.62, 0.36, 0.44], b: [0.38, 0.34, 0.4], c: [0.5, 0.5, 0.5], d: [0.0, 0.08, 0.2] },
  { name: 'Nocturne', weight: 1, a: [0.35, 0.1, 0.55], b: [0.35, 0.1, 0.5], c: [0.5, 0.5, 0.5], d: [0.05, 0.15, 0.0] },
  { name: 'Aurora', weight: 2, a: [0.35, 0.55, 0.5], b: [0.35, 0.4, 0.45], c: [0.5, 0.5, 0.5], d: [0.35, 0.05, 0.6] },
  { name: 'Mercury', weight: 1, a: [0.45, 0.47, 0.52], b: [0.45, 0.47, 0.52], c: [0.5, 0.5, 0.5], d: [0.0, 0.0, 0.02] },
  { name: 'Peacock', weight: 1, a: [0.15, 0.5, 0.5], b: [0.15, 0.5, 0.5], c: [0.5, 0.5, 0.5], d: [0.6, 0.0, 0.3] },
  { name: 'Vapor', weight: 1, a: [0.55, 0.4, 0.6], b: [0.45, 0.4, 0.4], c: [0.5, 0.5, 0.5], d: [0.0, 0.5, 0.1] },
  { name: 'Marigold', weight: 1, a: [0.6, 0.45, 0.2], b: [0.4, 0.45, 0.2], c: [0.5, 0.5, 0.5], d: [0.0, 0.15, 0.55] },
]

/* ───────────────────────────────── structure ───────────────────────────────── */

/*
 * [value, weight]. `arms` is how many tiles ring the tunnel; the original has
 * eight. `twist` is how many whole cells the rows stagger by on one lap, which
 * is what makes a spiral. The angular maths only closes seamlessly for whole
 * numbers of both, so these are always integers.
 */
const ARMS = [[4, 1], [5, 1], [6, 2], [7, 1], [8, 6], [9, 1], [10, 2], [12, 3], [14, 1]]
const TWIST = [[0, 3], [1, 3], [-1, 3], [2, 2], [-2, 2], [3, 1], [-3, 1]]

function weighted(table, r) {
  const total = table.reduce((sum, [, w]) => sum + w, 0)
  let x = r * total
  for (const [value, weight] of table) {
    if ((x -= weight) < 0) return value
  }
  return table[table.length - 1][0]
}

const ADJECTIVES = ['Slow', 'Hushed', 'Fevered', 'Weightless', 'Molten', 'Glass', 'Velvet', 'Restless', 'Lucid', 'Drowned', 'Ancient', 'Electric', 'Gilded', 'Fractured', 'Patient', 'Borrowed']
const HALLS = ['Cathedral', 'Chamber', 'Throat', 'Tunnel', 'Well', 'Corridor', 'Aperture']
const SPIRALS = ['Spiral', 'Vortex', 'Staircase', 'Helix', 'Whirlpool', 'Carousel']

/** Everything about one scene that stays fixed while it plays. */
function makeScene(seed, k) {
  const r = (n) => rand(seed, k * 16 + n, 0x5ce7e)
  const arms = weighted(ARMS, r(0))
  const twist = weighted(TWIST, r(1))
  const palette = weighted(PALETTES.map((p, i) => [i, p.weight]), r(2))
  // Stripe harmonic: a whole number of waves around the tunnel keeps the filaments seamless.
  const harmonics = Math.max(1, Math.round(((28 + r(3) * 30) * arms) / Math.PI))
  const pick = (list, n) => list[Math.floor(r(n) * list.length)]
  const noun = twist === 0 ? pick(HALLS, 4) : pick(SPIRALS, 4)
  return {
    index: k,
    arms,
    twist,
    harmonics,
    palette,
    title: `${pick(ADJECTIVES, 5)} ${PALETTES[palette].name} ${noun}`,
  }
}

/* ───────────────────────────────── the director ────────────────────────────── */

const clamp01 = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => x * x * (3 - 2 * x)
const lerp = (a, b, x) => a + (b - a) * x
const wrap = (x, period) => x - Math.floor(x / period) * period
const TAU = Math.PI * 2

/**
 * @param {number} seed 32-bit unsigned integer
 * @returns {{seed:number, at:(t:number)=>object, sceneAt:(t:number)=>object, boundary:(k:number)=>number}}
 */
export function createDirector(seed) {
  seed = seed >>> 0
  const channel = (n) => mix32((seed + Math.imul(n + 1, 0x9e3779b1)) >>> 0)

  // Per-dream constants. Two dreams differ in how fast, how restless and how bright they run.
  const pace = 0.85 + rand(seed, 901) * 0.5
  const restless = 0.6 + rand(seed, 902) * 0.8

  // Integrated velocity fields.
  const travelSlow = integrator(channel(0))
  const travelFast = integrator(channel(1))
  const rollSlow = integrator(channel(2))
  const rollFast = integrator(channel(3))
  const colourSlow = integrator(channel(4))
  const stripeSlow = integrator(channel(5))

  const scenes = new Map()
  const sceneOf = (k) => {
    if (!scenes.has(k)) {
      if (scenes.size > 64) scenes.clear()
      scenes.set(k, makeScene(seed, k))
    }
    return scenes.get(k)
  }

  /** When scene k begins. Scene 0 begins at 0; the rest sit on a jittered grid so lookup is O(1). */
  const boundary = (k) => (k <= 0 ? 0 : k * SCENE_PERIOD + (rand(seed, k, 0xb0d) * 2 - 1) * SCENE_JITTER)

  const sceneIndexAt = (t) => {
    let k = Math.max(0, Math.floor(t / SCENE_PERIOD) - 1)
    while (boundary(k + 1) <= t) k++
    return k
  }

  function at(t) {
    t = Math.max(0, Number.isFinite(t) ? t : 0)

    /* velocity → position */
    // Each line is "mean speed × t" plus the exact integral of a smooth random speed.
    // Travel speed wanders between "almost still" and "rushing" around the original's 1.5 cells per second.
    const travel = 1.5 * pace * t + (0.9 * pace * travelSlow(t * 0.043)) / 0.043 + (0.5 * pace * travelFast(t * 0.13)) / 0.13
    // Camera roll: a slow spin that sometimes reverses (rad/s).
    const roll = (0.13 * rollSlow(t * 0.021)) / 0.021 + (0.05 * rollFast(t * 0.09)) / 0.09
    // Colour phase (the original cycles at 0.5 per second).
    const colour = 0.3 * t + (0.28 * colourSlow(t * 0.037)) / 0.037
    // How fast the filaments crawl (rad/s; the original is a steady 12).
    const stripe = 12 * t + (7 * stripeSlow(t * 0.05)) / 0.05

    /* bounded noise → shape of the tile and the texture */
    const n = (c, rate, offset = 0) => fbm(channel(10 + c), t * rate + offset)
    const roundness = Math.exp(lerp(Math.log(0.85), Math.log(10), clamp01(0.5 + 0.55 * n(0, 0.031 * restless))))
    const size = lerp(0.12, 0.4, clamp01(0.55 + 0.55 * n(1, 0.027 * restless)))
    const softness = lerp(0.18, 0.55, clamp01(0.5 + 0.55 * n(2, 0.041 * restless)))
    const glow = lerp(0.15, 0.4, clamp01(0.5 + 0.55 * n(3, 0.033 * restless)))
    const filament = lerp(8, 20, clamp01(0.5 + 0.55 * n(4, 0.024 * restless)))
    const warp = 0.4 * clamp01(0.35 + 0.9 * n(5, 0.019 * restless)) ** 1.6
    const warpScale = lerp(1.2, 2.6, clamp01(0.5 + 0.5 * n(6, 0.017)))

    /* the vanishing point meanders on its own */
    const look = [0.09 * n(7, 0.023), 0.07 * n(8, 0.029)]

    /* scenes */
    const k = sceneIndexAt(t)
    const current = sceneOf(k)
    const since = t - boundary(k)
    const arriving = k > 0 && since < WIPE_SECONDS
    const previous = arriving ? sceneOf(k - 1) : current
    const blend = arriving ? smooth(clamp01(since / WIPE_SECONDS)) : 0

    return {
      seed,
      t,
      scene: current,
      scenes: [previous, current],
      blend,
      /** seconds since the current scene began, for captions */
      age: since,
      /** wrapped so single-precision floats on the GPU stay exact after days of running */
      flow: [wrap(roll, TAU), wrap(travel, 2), wrap(colour, 4), wrap(stripe, TAU)],
      shape: [roundness, size, softness, glow],
      detail: [filament, warp, warpScale, wrap(t * 10, TAU)],
      look,
    }
  }

  return { seed, at, sceneAt: (t) => sceneOf(sceneIndexAt(Math.max(0, t))), boundary }
}

/* ───────────────────────────── uniform packing ─────────────────────────────── */

/**
 * Typed arrays in exactly the layout the shader's `dream*` uniforms expect.
 * A fresh pack holds the original piece (eight arms, "Phantasm" palette,
 * the original tile) so a shader renders sensibly before the first update.
 */
export function createPack() {
  const pack = {
    flow: new Float32Array(4),
    shape: new Float32Array([8, 0.2, 0.35, 0.25]),
    detail: new Float32Array([12, 0, 2, 0]),
    look: new Float32Array(2),
    scene: new Float32Array(8),
    palette: new Float32Array(24),
    blend: 0,
    seed: 0,
  }
  const home = { arms: 8, twist: 2, harmonics: 107, palette: 0 }
  packScenes([home, home], pack)
  return pack
}

function packScenes(scenes, pack) {
  scenes.forEach((scene, i) => {
    pack.scene.set([scene.arms, scene.twist, scene.harmonics, 0], i * 4)
    const { a, b, c, d } = PALETTES[scene.palette]
    pack.palette.set(a, i * 12)
    pack.palette.set(b, i * 12 + 3)
    pack.palette.set(c, i * 12 + 6)
    pack.palette.set(d, i * 12 + 9)
  })
}

/** Write a Director state into `pack` (allocated once, reused every frame). */
export function packDream(state, pack = createPack()) {
  pack.flow.set(state.flow)
  pack.shape.set(state.shape)
  pack.detail.set(state.detail)
  pack.look.set(state.look)
  packScenes(state.scenes, pack)
  pack.blend = state.blend
  pack.seed = state.seed / 4294967296
  return pack
}
