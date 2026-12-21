/*
 * *****~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~*****
 *
 *   Created by Jonas Kjeldmand Jensen
 *   February 2026
 *
 *   "Hallucinatory Phantasmagoria"
 *
 *   The application: it wires the pieces together and runs the render loop.
 *
 *   director.js – the seeded, never-repeating score that drives the shader
 *   renderer.js – compiles and draws the GLSL fragment shader
 *   editor.js   – the live GLSL editor overlay
 *   store.js    – localStorage for shader edits and preferences
 *   pointer.js  – mouse / touch input and hover
 *   share.js    – dreams and shaders <-> URL fragments (shareable links)
 *   media.js    – PNG / WebM capture and microphone analysis
 *   quality.js  – adaptive resolution
 *   caption.js  – the title that surfaces when a new scene arrives
 *
 * *****~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~*****
 */
import { Renderer } from './renderer.js'
import { Editor } from './editor.js'
import { Store } from './store.js'
import { PointerHandler } from './pointer.js'
import { Share } from './share.js'
import { Recorder, AudioInput, compositeFrame, downloadBlob, timestamp } from './media.js'
import { createDirector, createPack, packDream, randomSeed, formatSeed } from './director.js'
import { QualityGovernor } from './quality.js'
import { Caption } from './caption.js'

const $ = (id) => document.getElementById(id)
const canvas = $('canvas')
const codeEditor = $('codeEditor')

const editMode = false // set to true to show the code editor on load
const renderDelay = 1000 // delay in ms before rendering the shader after a change
const shaderId = 'QzLEpkP'
const CALM_SPEED = 0.4 // calm mode runs the whole dream, scenes included, at this fraction of normal speed
const QUALITY_MODES = ['auto', 'full', 'half']

let frm, originalSource, editor, store, renderer, pointers, audio, recorder, caption
let urlMode = false // true while the shader lives in the address bar (#s=…)
let contextLost = false
let pendingShot = false
let quality = 'auto'
let introStart = null // a moment requested by a share link, applied when the viewer enters

// The animation clock. Own clock (not the rAF timestamp) so that pausing,
// seeking and recompiling never make time jump. `speed` < 1 is calm mode.
const clock = { time: 0, last: null, delta: 0, frame: 0, fps: 60, paused: false, dirty: true, speed: 1 }
// The dream: a seeded score (see director.js). `pinned` means the seed came from the address bar.
const dream = { seed: 0, director: null, pinned: false, sceneIndex: -1, pack: createPack() }
const governor = new QualityGovernor()
const look = { x: 0, y: 0 } // eased pointer parallax, in screen heights
let dpr = 1

/* ───────────────────────────── view / layout ───────────────────────────── */

function nativeDpr() {
  // Beyond 2x the extra pixels are invisible under this much grain, but cost 2.25x the GPU time on a 3x phone.
  return Math.min(window.devicePixelRatio || 1, 2)
}
function qualityFactor() {
  return quality === 'half' ? 0.5 : quality === 'full' ? 1 : governor.scale
}
function computeDpr() {
  // Floor of .25 so the half-resolution mode also works on 1x displays.
  return Math.max(0.25, qualityFactor() * nativeDpr())
}
function resize() {
  dpr = computeDpr()
  const { innerWidth: width, innerHeight: height } = window

  canvas.width = Math.max(1, Math.round(width * dpr))
  canvas.height = Math.max(1, Math.round(height * dpr))

  if (renderer) renderer.updateScale(dpr)
  if (pointers) pointers.updateScale(dpr)
  clock.dirty = true
}
function setEditorVisible(visible) {
  editor.hidden = !visible
  canvas.style.setProperty('--canvas-z-index', visible ? -1 : 0)
  $('btnToggleView').setAttribute('aria-pressed', String(visible))
  document.body.classList.toggle('editing', visible)
  wake()
}
function toggleView() {
  setEditorVisible(editor.hidden)
}
function syncQualityButton() {
  const btn = $('btnToggleResolution')
  const label = { auto: 'Auto', full: 'Full', half: 'Half' }[quality]
  btn.querySelector('.label').textContent = label
  btn.setAttribute('aria-label', `Render quality: ${label}`)
  btn.title =
    quality === 'auto'
      ? 'Render quality: Auto. Resolution adapts to keep the frame rate smooth (click for Full)'
      : quality === 'full'
        ? 'Render quality: Full resolution (click for Half)'
        : 'Render quality: Half resolution, easiest on the GPU (click for Auto)'
}
function setQuality(mode) {
  quality = mode
  store.setPref('quality', mode)
  governor.reset(1)
  syncQualityButton()
  resize()
}
function cycleQuality() {
  const next = QUALITY_MODES[(QUALITY_MODES.indexOf(quality) + 1) % QUALITY_MODES.length]
  setQuality(next)
  toast(`Render quality: ${next === 'auto' ? 'Auto (adapts to your GPU)' : next === 'full' ? 'Full' : 'Half'}`)
}
function reset() {
  if (urlMode) {
    urlMode = false
    Share.clearHash()
    dream.pinned = false
  }
  store.deleteShaderSource(shaderId)
  editor.text = originalSource
  clock.time = 0
  clock.frame = 0
  dream.sceneIndex = -1
  renderNow()
  toast('Reset to the original shader')
}

/* ───────────────────────────────── the dream ───────────────────────────── */

function setDream(seed, { pinned = false, time = 0 } = {}) {
  dream.seed = seed >>> 0
  dream.director = createDirector(dream.seed)
  dream.pinned = pinned
  dream.sceneIndex = -1
  clock.time = time
  clock.dirty = true
}
function newDream() {
  setDream(randomSeed())
  if (urlMode) persist(editor.text)
  else Share.clearHash()
  toast(`New dream ${formatSeed(dream.seed)}`)
}
function dreamExtras() {
  return { seed: dream.seed, time: clock.time }
}
/** Let the vanishing point lean towards the cursor, and relax back when it rests. */
function steerLook(state, seconds) {
  const hover = pointers.hover
  const fresh = performance.now() - hover.at < 4000
  const rect = canvas.getBoundingClientRect()
  const tx = fresh && rect.width ? ((hover.x - rect.left) / rect.width - 0.5) * 0.34 : 0
  const ty = fresh && rect.height ? (0.5 - (hover.y - rect.top) / rect.height) * 0.34 : 0
  const ease = 1 - Math.exp(-seconds * 2.2)
  look.x += (tx - look.x) * ease
  look.y += (ty - look.y) * ease
  state.look[0] += look.x
  state.look[1] += look.y
}
function announceScene(state) {
  if (state.scene.index === dream.sceneIndex) return
  dream.sceneIndex = state.scene.index
  if (!$('intro').open) caption.show(state.scene.title, `Dream ${formatSeed(dream.seed)}`)
}
function setCalm(on, { quiet = false } = {}) {
  clock.speed = on ? CALM_SPEED : 1
  store.setPref('calm', on)
  $('btnCalm').setAttribute('aria-pressed', String(on))
  if (!quiet) toast(on ? 'Calm mode: everything moves more slowly' : 'Calm mode off')
}
function toggleCalm() {
  setCalm(clock.speed === 1)
}
function toggleCaptions() {
  const on = !caption.enabled
  caption.setEnabled(on)
  store.setPref('captions', on)
  if (on) dream.sceneIndex = -1 // announce the current scene again
  toast(on ? 'Titles on' : 'Titles off')
}

/* ───────────────────────────── render loop ─────────────────────────────── */

function tick(now) {
  frm = requestAnimationFrame(tick)
  const raw = clock.last === null ? 0 : (now - clock.last) / 1000
  clock.last = now
  const real = Math.min(raw, 0.25) // a long stall must not teleport the animation

  if (!clock.paused) {
    clock.delta = real * clock.speed
    clock.time += clock.delta
    clock.frame++
    if (raw > 0) clock.fps += (1 / raw - clock.fps) * 0.1
  } else {
    clock.delta = 0
  }

  if (now - statsLast > 250) {
    statsLast = now
    updateStats()
  }
  if (contextLost || (clock.paused && !clock.dirty && !pendingShot)) return

  const state = dream.director.at(clock.time)
  announceScene(state)
  steerLook(state, real)
  renderer.updateDream(packDream(state, dream.pack))
  renderer.updateClock(clock.time, clock.delta, clock.frame, clock.fps)
  renderer.updateMouse(pointers.first)
  renderer.updatePointerCount(pointers.count)
  renderer.updatePointerCoords(pointers.coords)
  renderer.updateMove(pointers.move)
  renderer.updateMouse4(pointers.shadertoy)
  if (audio.active) {
    audio.update()
    renderer.updateAudio(audio.freq, audio.wave, audio.levels, audio.sampleRate)
  }
  renderer.render(clock.time, { advance: !clock.paused })
  clock.dirty = false

  // Capture in the same task as the draw: the drawing buffer is only valid until the frame is presented.
  if (recorder.active) recorder.capture()
  if (pendingShot) {
    pendingShot = false
    saveScreenshot()
  }

  // Adaptive resolution: only judge frames that were really drawn, and never change the size mid-recording.
  if (quality === 'auto' && !clock.paused && !recorder.active && raw > 0 && governor.push(raw * 1000) !== null) {
    resize()
  }
}
function renderThis() {
  editor.clearError()
  const text = editor.text
  persist(text)
  const log = renderer.updateShader(text)

  if (log) {
    editor.setError(log)
  }
  clock.dirty = true
}
const debounce = (fn, delay) => {
  let timerId
  const run = (...args) => {
    clearTimeout(timerId)
    timerId = setTimeout(() => fn(...args), delay)
  }
  run.cancel = () => clearTimeout(timerId)
  return run
}
const render = debounce(renderThis, renderDelay)
function renderNow() {
  render.cancel()
  renderThis()
}

/* ───────────────────────── persistence / sharing ───────────────────────── */

function persist(text) {
  if (urlMode) {
    Share.writeHash(text, dream.pinned ? { seed: dream.seed } : {})
  } else if (text === originalSource) {
    store.deleteShaderSource(shaderId) // an untouched shader follows the file on disk
  } else {
    store.putShaderSource(shaderId, text)
  }
}
async function loadDefaultSource() {
  try {
    const response = await fetch('src/shaders/fragment.glsl')
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return await response.text()
  } catch (err) {
    console.error(err)
    toast('Could not load src/shaders/fragment.glsl. Serve this folder over http:// (browsers block fetch() on file://).', 9000)
    return renderer.defaultSource
  }
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
    return
  } catch (err) {
    /* fall through to the legacy path */
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('clipboard unavailable')
}
async function copyShareLink() {
  try {
    // An untouched shader is not part of the link: the dream and the moment are enough.
    const modified = editor.text !== originalSource
    const url = await Share.url(modified ? editor.text : null, dreamExtras())
    try {
      await copyText(url)
      toast(
        url.length > 8000
          ? `Link copied, but ${url.length} characters is long for some apps`
          : modified
            ? 'Link copied. It opens this moment of this dream with your shader.'
            : 'Link copied. It opens this exact moment of this dream.',
      )
    } catch (err) {
      window.prompt('Copy this link:', url)
    }
  } catch (err) {
    toast(err.message)
  }
}
function saveSource() {
  downloadBlob(new Blob([editor.text], { type: 'text/plain' }), `phantasmagoria-${timestamp()}.glsl`)
  toast('Saved the shader as a .glsl file')
}
async function loadFile(file) {
  if (file.size > 512 * 1024) return toast('That file is too large to be a shader')
  const text = await file.text()
  if (text.slice(0, 2000).includes('\0')) return toast('That does not look like a text shader')
  editor.text = text
  renderNow()
  toast(`Loaded ${file.name}`)
}
/** Apply whatever a URL fragment carries: a dream, a moment, a shader. */
function applyFragment({ source, seed, time }, { announce = true } = {}) {
  if (seed !== null && seed !== dream.seed) {
    setDream(seed, { pinned: true, time: time ?? 0 })
  } else if (time !== null) {
    clock.time = time
    clock.dirty = true
  }
  if (seed !== null) dream.pinned = true
  if (source !== null && source !== editor.text) {
    urlMode = true
    editor.text = source
    renderNow()
    if (announce) toast('Loaded the shader from the link')
  } else if (source !== null) {
    urlMode = true
  }
}

/* ───────────────────────────── capture / audio ─────────────────────────── */

function requestScreenshot() {
  pendingShot = true
}
function saveScreenshot() {
  const frame = document.createElement('canvas')
  frame.width = canvas.width
  frame.height = canvas.height
  compositeFrame(canvas, frame)
  frame.toBlob((blob) => {
    if (!blob) return toast('Could not create the screenshot')
    downloadBlob(blob, `phantasmagoria-${formatSeed(dream.seed)}-${timestamp()}.png`)
    toast('Saved a screenshot')
  }, 'image/png')
}
async function toggleRecording() {
  const btn = $('btnRecord')
  if (recorder.active) {
    const blob = await recorder.stop()
    btn.setAttribute('aria-pressed', 'false')
    downloadBlob(blob, `phantasmagoria-${formatSeed(dream.seed)}-${timestamp()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`)
    toast('Saved the recording (video only)')
    return
  }
  if (!Recorder.supported) return toast('Recording is not supported in this browser')
  try {
    recorder.start({ fps: 60 })
    clock.dirty = true
    btn.setAttribute('aria-pressed', 'true')
    toast('Recording. Press R again to stop and save.')
  } catch (err) {
    toast(`Could not start recording: ${err.message}`)
  }
}
async function toggleMic() {
  const btn = $('btnMic')
  if (audio.active) {
    audio.stop()
    renderer.clearAudio()
    btn.setAttribute('aria-pressed', 'false')
    clock.dirty = true
    toast('Microphone off')
    return
  }
  try {
    await audio.start()
    btn.setAttribute('aria-pressed', 'true')
    toast('Microphone on. The dream now listens: bass swells the glow, mids widen the tiles, treble stirs the melt.', 6000)
  } catch (err) {
    toast(err.name === 'NotAllowedError' ? 'Microphone permission was denied' : err.message, 5000)
  }
}
function togglePause() {
  clock.paused = !clock.paused
  clock.dirty = true
  $('btnPause').setAttribute('aria-pressed', String(clock.paused))
  syncWakeLock()
}
function seek(seconds) {
  clock.time = Math.max(0, clock.time + seconds)
  clock.dirty = true
}
function toggleFullscreen() {
  if (document.fullscreenElement) {
    document.exitFullscreen()
  } else {
    document.documentElement.requestFullscreen().catch((err) => toast(err.message))
  }
}

/* Keep the screen awake while the piece plays: it is made to be left running on a wall or a TV. */
let wakeLock = null
let wakeBusy = false
async function syncWakeLock() {
  if (!('wakeLock' in navigator) || wakeBusy) return
  wakeBusy = true
  try {
    const want = !document.hidden && !clock.paused
    if (want && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen')
      wakeLock.addEventListener('release', () => {
        wakeLock = null
      })
    } else if (!want && wakeLock) {
      await wakeLock.release()
      wakeLock = null
    }
  } catch (err) {
    /* denied (low battery, or the page is not visible): the screen may sleep, which is fine */
  } finally {
    wakeBusy = false
  }
}

/* ───────────────────────────── small UI pieces ─────────────────────────── */

let toastTimer
function toast(message, ms = 2600) {
  const el = $('toast')
  el.textContent = message
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => el.classList.remove('show'), ms)
}
let statsLast = 0
function updateStats() {
  const el = $('stats')
  if (el.classList.contains('hidden')) return
  const lines = [
    clock.paused ? 'paused' : `${clock.fps.toFixed(0)} fps · ${(1000 / clock.fps).toFixed(1)} ms`,
    `${canvas.width}×${canvas.height} (${dpr.toFixed(2)}×, ${quality})`,
    `t ${clock.time.toFixed(2)} s · frame ${clock.frame}${clock.speed === 1 ? '' : ' · calm'}`,
    `dream ${formatSeed(dream.seed)} · scene ${dream.sceneIndex + 1}`,
  ]
  if (audio.active) lines.push(`mic ${audio.levels.map((v) => v.toFixed(2)).join(' ')}`)
  if (recorder.active) lines.push(`● rec ${recorder.elapsed.toFixed(0)} s`)
  el.textContent = lines.join('\n')
}
function toggleStats() {
  const el = $('stats')
  el.classList.toggle('hidden')
  updateStats()
}
function toggleHelp() {
  const dialog = $('help')
  dialog.open ? dialog.close() : dialog.showModal()
}
let idleTimer
function wake() {
  document.body.classList.remove('idle')
  clearTimeout(idleTimer)
  idleTimer = setTimeout(goIdle, 3000)
}
function goIdle() {
  const controls = $('controls')
  // Stay visible while the editor or a dialog is open, or while the bar is in use.
  if (!editor.hidden || $('help').open || $('intro').open || controls.matches(':hover') || controls.contains(document.activeElement)) {
    return wake()
  }
  document.body.classList.add('idle')
}
function fatal(message) {
  const box = document.createElement('div')
  box.className = 'fatal'
  box.setAttribute('role', 'alert')
  const title = document.createElement('h1')
  title.textContent = 'Hallucinatory Phantasmagoria'
  const text = document.createElement('p')
  text.textContent = message
  const hint = document.createElement('p')
  hint.className = 'fatal-hint'
  hint.textContent = 'A current version of Chrome, Edge, Firefox or Safari on a device with a GPU will run it.'
  const still = document.createElement('img')
  still.src = 'assets/preview.jpg'
  still.alt = 'A still from the piece: a glowing, spiralling tunnel of iridescent tiles.'
  still.width = 640
  still.height = 336
  box.append(title, text, hint, still)
  document.body.appendChild(box)
}
let lastProblem = 0
function reportProblem(error) {
  console.error(error)
  // One calm notice at most every 10 s, however many errors fly.
  if (performance.now() - lastProblem < 10000) return
  lastProblem = performance.now()
  toast('Something went wrong. Details are in the console; reloading usually fixes it.', 6000)
}
function registerServiceWorker() {
  const forced = new URLSearchParams(location.search).has('sw')
  if (!('serviceWorker' in navigator) || (location.protocol !== 'https:' && !forced)) return
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('Offline support is unavailable:', err))
}

/* ───────────────────────────────── init ────────────────────────────────── */

async function init() {
  try {
    renderer = new Renderer(canvas, dpr)
  } catch (err) {
    return fatal(err.message)
  }
  store = new Store(location.origin + location.pathname)
  pointers = new PointerHandler(canvas, dpr)
  editor = new Editor(codeEditor, $('error'), $('indicator'))
  audio = new AudioInput()
  recorder = new Recorder(canvas)
  caption = new Caption($('caption'))
  editor.onRun = renderNow
  editor.onNudge = renderNow
  editor.onEscape = () => setEditorVisible(false)
  codeEditor.addEventListener('input', render)

  /* preferences */
  quality = QUALITY_MODES.includes(store.getPref('quality')) ? store.getPref('quality') : 'auto'
  caption.setEnabled(store.getPref('captions', true) !== false)
  const prefersCalm = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  setCalm(store.getPref('calm', prefersCalm) === true, { quiet: true })

  originalSource = await loadDefaultSource()
  let initial = originalSource
  let note = ''
  let fromLink = { source: null, seed: null, time: null }
  try {
    fromLink = await Share.read(location.hash)
    if (fromLink.source !== null) {
      initial = fromLink.source
      urlMode = true
      note = 'Loaded the shader from the link. Edits stay in the address bar.'
    }
  } catch (err) {
    note = `Could not open the shared link: ${err.message}`
  }
  if (!urlMode) {
    const saved = store.getShaderSource(shaderId)
    if (saved && saved !== originalSource) {
      initial = saved
      note = note || 'Restored your saved edits. The reset button returns to the original.'
    }
  }
  editor.text = initial

  // Every visit is a new dream, unless a link names one.
  if (fromLink.seed !== null) {
    setDream(fromLink.seed, { pinned: true, time: fromLink.time ?? 0 })
    note = note || (fromLink.time !== null ? 'Opened a shared moment. The dream plays on from here.' : 'Opened a shared dream.')
    if (!urlMode) Share.writeDream({ seed: dream.seed }) // consumed the moment; a reload starts the dream from the top
  } else {
    setDream(randomSeed())
  }
  introStart = fromLink.time

  setEditorVisible(editMode)
  syncQualityButton()
  if (!Recorder.supported) $('btnRecord').hidden = true
  if (!document.fullscreenEnabled) $('btnFullscreen').hidden = true
  if (!AudioInput.supported) $('btnMic').hidden = true

  resize()
  renderThis()
  frm = requestAnimationFrame(tick)
  window.addEventListener('resize', resize)
  if (note) toast(note, 5000)

  wireControls()
  wireKeyboard()
  wireDragAndDrop()
  wireContextLoss()
  wireIntro()
  window.addEventListener('hashchange', async () => {
    try {
      applyFragment(await Share.read(location.hash))
    } catch (err) {
      toast(`Could not open the shared link: ${err.message}`)
    }
  })
  document.addEventListener('visibilitychange', () => {
    clock.last = null
    syncWakeLock()
  })
  document.addEventListener('fullscreenchange', () => {
    $('btnFullscreen').setAttribute('aria-pressed', String(!!document.fullscreenElement))
  })
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(type, wake, { passive: true })
  }
  window.addEventListener('error', (e) => {
    if (!e.filename || e.filename.startsWith(location.origin)) reportProblem(e.error || e.message)
  })
  window.addEventListener('unhandledrejection', (e) => reportProblem(e.reason))
  wake()
  syncWakeLock()
  registerServiceWorker()

  // A small, stable handle for the curious (try phantasmagoria.seek(600) in the console).
  window.phantasmagoria = Object.freeze({
    get seed() { return formatSeed(dream.seed) },
    get time() { return clock.time },
    get scene() { return dream.director.sceneAt(clock.time) },
    director: () => dream.director,
    newDream,
    seek: (t) => { clock.time = Math.max(0, Number(t) || 0); clock.dirty = true },
    load: (seed, time = 0) => setDream(parseInt(seed, 16) >>> 0, { pinned: false, time }),
  })
}
function wireIntro() {
  const intro = $('intro')
  // First visit: a short notice about flashing light and motion, with the dream already alive behind it.
  if (store.getPref('introSeen', false) !== true) intro.showModal()
  const enter = () => {
    store.setPref('introSeen', true)
    if (introStart !== null) {
      clock.time = introStart
      introStart = null
    }
    dream.sceneIndex = -1
    clock.dirty = true
    wake()
  }
  intro.addEventListener('close', enter)
  $('introEnter').addEventListener('click', () => intro.close())
  $('introCalm').addEventListener('click', () => {
    setCalm(true, { quiet: true })
    intro.close()
  })
}
function wireControls() {
  const on = (id, fn) => $(id).addEventListener('click', fn)
  on('btnNewDream', newDream)
  on('btnCalm', toggleCalm)
  on('btnToggleView', toggleView)
  on('btnToggleResolution', cycleQuality)
  on('btnReset', reset)
  on('btnPause', togglePause)
  on('btnScreenshot', requestScreenshot)
  on('btnRecord', toggleRecording)
  on('btnMic', toggleMic)
  on('btnShare', copyShareLink)
  on('btnFullscreen', toggleFullscreen)
  on('btnHelp', toggleHelp)
}
function wireKeyboard() {
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented && e.target === codeEditor) return // the editor already handled it
    const key = e.key.toLowerCase()
    const mod = e.ctrlKey || e.metaKey

    if ($('help').open || $('intro').open) return // a dialog owns the keyboard (Esc closes it)
    if (mod && key === 'l') {
      e.preventDefault()
      return toggleView()
    }
    if (mod && key === 's') {
      e.preventDefault()
      return saveSource()
    }
    if (key === 'escape') {
      if (!editor.hidden) setEditorVisible(false)
      return
    }
    if (e.target === codeEditor || mod || e.altKey) return
    // Let a focused button keep its native Space / Enter behaviour.
    if (e.target instanceof HTMLButtonElement && (key === ' ' || key === 'enter')) return

    const arrows = key === 'arrowleft' || key === 'arrowright'
    if (e.repeat && !arrows) return
    const actions = {
      ' ': togglePause,
      arrowleft: () => seek(e.shiftKey ? -5 : -1),
      arrowright: () => seek(e.shiftKey ? 5 : 1),
      home: () => { clock.time = 0; clock.frame = 0; dream.sceneIndex = -1; clock.dirty = true },
      n: newDream,
      z: toggleCalm,
      t: toggleCaptions,
      q: cycleQuality,
      e: toggleView,
      f: toggleFullscreen,
      s: requestScreenshot,
      r: toggleRecording,
      m: toggleMic,
      i: toggleStats,
      c: copyShareLink,
      h: toggleHelp,
      '?': toggleHelp,
    }
    if (!Object.hasOwn(actions, key)) return
    // Without this, "e" would also type an "e" into the editor it just opened.
    e.preventDefault()
    actions[key]()
  })
}
function wireDragAndDrop() {
  const hasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files')
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    document.body.classList.add('dragging')
  })
  window.addEventListener('dragleave', (e) => {
    if (e.relatedTarget === null) document.body.classList.remove('dragging')
  })
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return
    e.preventDefault()
    document.body.classList.remove('dragging')
    const file = e.dataTransfer.files[0]
    if (file) loadFile(file)
  })
}
function wireContextLoss() {
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault() // required, otherwise the context is never restored
    contextLost = true
    toast('The GPU context was lost. Waiting for it to come back…', 6000)
  })
  canvas.addEventListener('webglcontextrestored', () => {
    renderer = new Renderer(canvas, dpr)
    contextLost = false
    resize()
    renderThis()
    toast('The GPU context is back')
  })
}

init().catch((err) => {
  console.error(err)
  fatal(err && err.message ? err.message : 'Something went wrong while starting.')
})
