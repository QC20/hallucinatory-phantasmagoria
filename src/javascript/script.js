/*
 * *****~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~*****
 *
 *   Created by Jonas Kjeldmand Jensen
 *   February 2026
 *
 *   "Hallucinatory Phantasmagoria"
 *
 *   Client-side harness for a real-time WebGL2 generative shader.
 *
 *   Renderer  – compiles and drives the GLSL fragment shader each frame,
 *               passing time, resolution, pointer, audio, feedback and
 *               cubemap uniforms. A new shader only replaces the running
 *               one when it compiles and links.
 *   Editor    – a live GLSL editor overlay with auto-indent, error
 *               highlighting, number nudging and debounced hot-reload.
 *   Store     – persists shader source to localStorage so edits survive
 *               page reloads.
 *   PointerHandler – normalises mouse / touch input into the coordinate
 *               space the shader expects and tracks multi-touch.
 *
 *   share.js  – shader <-> URL fragment (shareable links, no server).
 *   media.js  – PNG / WebM capture and microphone analysis.
 *
 * *****~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~*****
 */

let editMode = false // set to true to show the code editor on load
let resolution = 1 // set 1 for full resolution or to .5 to start with half resolution on load
let renderDelay = 1000 // delay in ms before rendering the shader after a change
let dpr = computeDpr()
let frm, originalSource, editor, store, renderer, pointers, audio, recorder
let urlMode = false // true while the shader lives in the address bar (#s=…)
let contextLost = false
let pendingShot = false
const shaderId = 'QzLEpkP'
// The animation clock. Own clock (not the rAF timestamp) so that pausing,
// seeking and recompiling never make time jump.
const clock = { time: 0, last: null, delta: 0, frame: 0, fps: 60, paused: false, dirty: true }
const $ = (id) => document.getElementById(id)
window.onload = init

function computeDpr() {
  // Floor of .25 so the half-resolution toggle also works on 1x displays.
  return Math.max(0.25, resolution * window.devicePixelRatio)
}

/* ───────────────────────────── view / layout ───────────────────────────── */

function resize() {
  const { innerWidth: width, innerHeight: height } = window

  canvas.width = Math.max(1, Math.round(width * dpr))
  canvas.height = Math.max(1, Math.round(height * dpr))

  if (renderer) {
    renderer.updateScale(dpr)
  }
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
function syncResolutionButton() {
  const half = resolution === 0.5
  const btn = $('btnToggleResolution')
  btn.setAttribute('aria-pressed', String(half))
  btn.title = half ? 'Rendering at half resolution (click for full)' : 'Rendering at full resolution (click for half)'
}
function toggleResolution() {
  resolution = resolution === 1 ? 0.5 : 1
  dpr = computeDpr()
  pointers.updateScale(dpr)
  syncResolutionButton()
  resize()
}
function reset() {
  if (urlMode) {
    urlMode = false
    Share.clearHash()
  }
  store.deleteShaderSource(shaderId)
  editor.text = originalSource
  clock.time = 0
  clock.frame = 0
  renderNow()
  toast('Reset to the original shader')
}

/* ───────────────────────────── render loop ─────────────────────────────── */

function tick(now) {
  frm = requestAnimationFrame(tick)
  const raw = clock.last === null ? 0 : (now - clock.last) / 1000
  clock.last = now

  if (!clock.paused) {
    clock.delta = Math.min(raw, 0.25) // a long stall must not teleport the animation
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
    Share.writeHash(text)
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
  area.style.cssText = 'position:fixed;opacity:0'
  document.body.appendChild(area)
  area.select()
  const ok = document.execCommand('copy')
  area.remove()
  if (!ok) throw new Error('clipboard unavailable')
}
async function copyShareLink() {
  try {
    const url = await Share.url(editor.text)
    try {
      await copyText(url)
      toast(url.length > 8000 ? `Link copied, but ${url.length} characters is long for some apps` : 'Link copied. It contains the whole shader.')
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
    downloadBlob(blob, `phantasmagoria-${timestamp()}.png`)
    toast('Saved a screenshot')
  }, 'image/png')
}
async function toggleRecording() {
  const btn = $('btnRecord')
  if (recorder.active) {
    const blob = await recorder.stop()
    btn.setAttribute('aria-pressed', 'false')
    downloadBlob(blob, `phantasmagoria-${timestamp()}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`)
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
    toast('Microphone on. Shaders can read the audio and audioLevels uniforms.', 4000)
  } catch (err) {
    toast(err.name === 'NotAllowedError' ? 'Microphone permission was denied' : err.message, 5000)
  }
}
function togglePause() {
  clock.paused = !clock.paused
  clock.dirty = true
  $('btnPause').setAttribute('aria-pressed', String(clock.paused))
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
    `${canvas.width}×${canvas.height} (${dpr.toFixed(2)}×)`,
    `t ${clock.time.toFixed(2)} s · frame ${clock.frame}`,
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
  // Stay visible while the editor or help is open, or while the bar is in use.
  if (!editor.hidden || $('help').open || controls.matches(':hover') || controls.contains(document.activeElement)) {
    return wake()
  }
  document.body.classList.add('idle')
}
function fatal(message) {
  const p = document.createElement('p')
  p.className = 'fatal'
  p.textContent = message
  document.body.appendChild(p)
}

/* ───────────────────────────────── init ────────────────────────────────── */

async function init() {
  document.title = 'Hallucinatory Phantasmagoria'

  try {
    renderer = new Renderer(canvas, dpr)
  } catch (err) {
    return fatal(err.message)
  }
  pointers = new PointerHandler(canvas, dpr)
  store = new Store(location.origin + location.pathname)
  editor = new Editor(codeEditor, error, indicator)
  audio = new AudioInput()
  recorder = new Recorder(canvas)
  editor.onRun = renderNow
  editor.onNudge = renderNow
  editor.onEscape = () => setEditorVisible(false)
  codeEditor.addEventListener('input', render)

  originalSource = await loadDefaultSource()
  let initial = originalSource
  let note = ''
  try {
    const shared = await Share.readHash()
    if (shared !== null) {
      initial = shared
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
      note = note || 'Restored your saved edits. The ⏮ button returns to the original.'
    }
  }
  editor.text = initial

  setEditorVisible(editMode)
  syncResolutionButton()
  if (!Recorder.supported) $('btnRecord').hidden = true
  if (!document.fullscreenEnabled) $('btnFullscreen').hidden = true

  resize()
  renderThis()
  frm = requestAnimationFrame(tick)
  window.onresize = resize
  if (note) toast(note, 5000)

  wireControls()
  wireKeyboard()
  wireDragAndDrop()
  wireContextLoss()
  window.addEventListener('hashchange', async () => {
    try {
      const text = await Share.readHash()
      if (text !== null && text !== editor.text) {
        urlMode = true
        editor.text = text
        renderNow()
        toast('Loaded the shader from the link')
      }
    } catch (err) {
      toast(`Could not open the shared link: ${err.message}`)
    }
  })
  document.addEventListener('visibilitychange', () => {
    clock.last = null
  })
  document.addEventListener('fullscreenchange', () => {
    $('btnFullscreen').setAttribute('aria-pressed', String(!!document.fullscreenElement))
  })
  for (const type of ['pointermove', 'pointerdown', 'keydown', 'wheel']) {
    window.addEventListener(type, wake, { passive: true })
  }
  wake()
}
function wireControls() {
  const on = (id, fn) => $(id).addEventListener('click', fn)
  on('btnToggleView', toggleView)
  on('btnToggleResolution', toggleResolution)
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

    if ($('help').open) return // the dialog owns the keyboard (Esc closes it)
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
      home: () => { clock.time = 0; clock.frame = 0; clock.dirty = true },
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

/* ───────────────────────────────── Renderer ────────────────────────────── */

class Renderer {
  #vertexSrc = "#version 300 es\nprecision highp float;\nin vec4 position;\nvoid main(){gl_Position=position;}"
  #fragmtSrc = "#version 300 es\nprecision highp float;\nout vec4 O;\nuniform float time;\nuniform vec2 resolution;\nvoid main() {\n\tvec2 uv=gl_FragCoord.xy/resolution;\n\tO=vec4(uv,sin(time)*.5+.5,1);\n}"
  #vertices = [-1, 1, -1, -1, 1, 1, 1, -1]

  // Shadertoy compatibility: a source with mainImage() and no #version / main()
  // gets this header and footer (twigl and Shady do the same kind of wrapping).
  // "#line 1" keeps error line numbers pointing at the user's own code.
  static #PRELUDE = [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2D;',
    'uniform vec3 iResolution;',
    'uniform float iTime;',
    'uniform float iTimeDelta;',
    'uniform float iFrameRate;',
    'uniform int iFrame;',
    'uniform vec4 iMouse;',
    'uniform vec4 iDate;',
    'uniform float iSampleRate;',
    'uniform vec3 iChannelResolution[4];',
    'uniform float iChannelTime[4];',
    'uniform sampler2D iChannel0;', // microphone spectrum (row 0) + waveform (row 1)
    'uniform sampler2D iChannel1;', // previous frame
    'uniform sampler2D iChannel2;', // black
    'uniform sampler2D iChannel3;', // black
    'out vec4 _fragColor;',
    '#line 1',
    '',
  ].join('\n')
  static #POSTLUDE = '\nvoid main(){ _fragColor = vec4(0.,0.,0.,1.); mainImage(_fragColor, gl_FragCoord.xy); }\n'
  static #UNIFORMS = [
    'resolution', 'time', 'timeDelta', 'frame', 'date', 'move', 'touch', 'pointerCount', 'pointers',
    'cubeMap', 'audio', 'audioLevels', 'backbuffer',
    'iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate',
    'iChannelResolution', 'iChannelTime', 'iChannel0', 'iChannel1', 'iChannel2', 'iChannel3',
  ]

  static prepare(source) {
    const hasVersion = /^\s*#version\b/m.test(source)
    const hasMain = /\bvoid\s+main\s*\(/.test(source)
    const hasMainImage = /\bvoid\s+mainImage\s*\(/.test(source)
    if (!hasVersion && hasMainImage && !hasMain) {
      return Renderer.#PRELUDE + source + Renderer.#POSTLUDE
    }
    return source
  }

  constructor(canvas, scale) {
    this.canvas = canvas
    this.scale = scale
    // No MSAA / depth: a single full-screen quad needs neither (and a plain
    // framebuffer keeps the backbuffer blit simple).
    this.gl = canvas.getContext("webgl2", { antialias: false, depth: false, stencil: false })
    if (!this.gl) {
      throw new Error("This experience needs WebGL2, which is unavailable in this browser or has been disabled.")
    }
    const gl = this.gl
    this.syncViewport()
    this.program = null
    this.uniforms = {}
    this.usesCubeMap = false
    this.usesBackbuffer = false
    this.cubeMap = null
    this.targets = null
    this.time = 0
    this.timeDelta = 0
    this.frame = 0
    this.frameRate = 60
    this.mouseMove = [0, 0]
    this.mouseCoords = [0, 0]
    this.mouse4 = [0, 0, 0, 0]
    this.pointerCoords = [0, 0]
    this.nbrOfPointers = 0
    this.audioLevels = [0, 0, 0]
    this.sampleRate = 48000

    this.buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.#vertices), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

    // Microphone data: 512 x 2, row 0 = spectrum, row 1 = waveform (Shadertoy layout).
    this.audioTexture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.audioTexture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    this.audioData = new Uint8Array(1024)
    this.audioData.fill(128, 512)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 512, 2, 0, gl.RED, gl.UNSIGNED_BYTE, this.audioData)
    this.#sampler(gl.LINEAR)

    this.blackTexture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.blackTexture)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]))
    this.#sampler(gl.NEAREST)
  }
  get defaultSource() { return this.#fragmtSrc }
  #sampler(filter) {
    const { gl } = this
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  }
  syncViewport() {
    // The canvas bitmap is already sized in device pixels (see resize()).
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height)
  }

  /**
   * Compile and link `source`. The running program is replaced only on success.
   * @returns {string|null} the compiler / linker log on failure, otherwise null
   */
  updateShader(source) {
    const { gl } = this
    const compile = (type, text) => {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, text)
      gl.compileShader(shader)
      return shader
    }
    const vs = compile(gl.VERTEX_SHADER, this.#vertexSrc)
    const fs = compile(gl.FRAGMENT_SHADER, Renderer.prepare(source))
    const program = gl.createProgram()
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.bindAttribLocation(program, 0, "position")
    gl.linkProgram(program)

    let log = null
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      log = gl.getShaderInfoLog(fs) || "The fragment shader failed to compile."
    } else if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      log = gl.getShaderInfoLog(vs) || "The vertex shader failed to compile."
    } else if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      log = gl.getProgramInfoLog(program) || "The shader program failed to link."
    }
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (log !== null) {
      gl.deleteProgram(program)
      return log
    }

    if (this.program) gl.deleteProgram(this.program)
    this.program = program
    this.uniforms = {}
    for (const name of Renderer.#UNIFORMS) {
      this.uniforms[name] = gl.getUniformLocation(program, name)
    }
    const u = this.uniforms
    this.usesCubeMap = u.cubeMap !== null
    this.usesBackbuffer = u.backbuffer !== null || u.iChannel1 !== null
    if (this.usesCubeMap && !this.cubeMap) this.createCubeMap()
    this.clearTargets() // feedback starts from black for every new program
    return null
  }
  updateClock(time, delta, frame, fps) {
    this.time = time
    this.timeDelta = delta
    this.frame = frame
    this.frameRate = fps
  }
  updateMove(deltas) {
    this.mouseMove = deltas
  }
  updateMouse(coords) {
    this.mouseCoords = coords
  }
  updateMouse4(mouse) {
    this.mouse4 = mouse
  }
  updatePointerCoords(coords) {
    this.pointerCoords = coords
  }
  updatePointerCount(nbr) {
    this.nbrOfPointers = nbr
  }
  updateScale(scale) {
    this.scale = scale
    this.syncViewport()
    this.freeTargets() // feedback buffers follow the canvas size
  }
  updateAudio(spectrum, waveform, levels, sampleRate) {
    const { gl } = this
    this.audioData.set(spectrum, 0)
    this.audioData.set(waveform, 512)
    this.audioLevels = levels
    this.sampleRate = sampleRate
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.audioTexture)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RED, gl.UNSIGNED_BYTE, this.audioData)
  }
  clearAudio() {
    this.updateAudio(new Uint8Array(512), new Uint8Array(512).fill(128), [0, 0, 0], this.sampleRate)
  }
  createCubeMap() {
    const { gl } = this
    const cubeMap = gl.createTexture()
    this.cubeMap = cubeMap
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, cubeMap)

    const imgpath='https://assets.codepen.io/4386748'
    const faces = [
        [gl.TEXTURE_CUBE_MAP_POSITIVE_X, '01posx.jpg'],
        [gl.TEXTURE_CUBE_MAP_NEGATIVE_X, '01negx.jpg'],
        [gl.TEXTURE_CUBE_MAP_POSITIVE_Y, '01posy.jpg'],
        [gl.TEXTURE_CUBE_MAP_NEGATIVE_Y, '01negy.jpg'],
        [gl.TEXTURE_CUBE_MAP_POSITIVE_Z, '01posz.jpg'],
        [gl.TEXTURE_CUBE_MAP_NEGATIVE_Z, '01negz.jpg'],
    ]

    for (let [target, url] of faces) {
        const level = 0
        const internalFormat = gl.RGBA
        const width = 512
        const height = 512
        const format = gl.RGBA
        const type = gl.UNSIGNED_BYTE
        gl.texImage2D(target, level, internalFormat, width, height, 0, format, type, null)
        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.onload = () => {
            gl.activeTexture(gl.TEXTURE0)
            gl.bindTexture(gl.TEXTURE_CUBE_MAP, cubeMap)
            gl.texImage2D(target, level, internalFormat, format, type, image)
        }
        image.src = `${imgpath}/${url}?width=512&height=512&format=auto`
    }
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  }

  /* Ping-pong render targets behind the `backbuffer` uniform (twigl-style feedback). */
  #makeTarget(width, height, float) {
    const { gl } = this
    const texture = gl.createTexture()
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    if (float) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    }
    this.#sampler(gl.LINEAR)
    const fbo = gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (!complete) {
      gl.deleteTexture(texture)
      gl.deleteFramebuffer(fbo)
      return null
    }
    return { texture, fbo }
  }
  #ensureTargets(width, height) {
    if (this.targets && this.targetSize[0] === width && this.targetSize[1] === height) return
    this.freeTargets()
    const { gl } = this
    // Half floats keep feedback smooth (no 8-bit banding); fall back to RGBA8 where unsupported.
    const float = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
    let pair = float ? [this.#makeTarget(width, height, true), this.#makeTarget(width, height, true)] : [null, null]
    if (!pair[0] || !pair[1]) {
      pair.forEach((t) => t && (gl.deleteTexture(t.texture), gl.deleteFramebuffer(t.fbo)))
      pair = [this.#makeTarget(width, height, false), this.#makeTarget(width, height, false)]
    }
    this.targets = pair
    this.targetSize = [width, height]
    this.ping = 0
    this.clearTargets()
  }
  clearTargets() {
    if (!this.targets) return
    const { gl } = this
    for (const target of this.targets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo)
      gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 0])
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
  freeTargets() {
    if (!this.targets) return
    const { gl } = this
    for (const target of this.targets) {
      gl.deleteTexture(target.texture)
      gl.deleteFramebuffer(target.fbo)
    }
    this.targets = null
  }

  /**
   * Draw one frame.
   * @param {number} now seconds on the animation clock
   * @param {{advance?: boolean}} options advance=false redraws without stepping the feedback buffer
   */
  render(now = 0, { advance = true } = {}) {
    const { gl, program, canvas, uniforms: u } = this
    if (!program || gl.isContextLost()) return

    const w = canvas.width
    const h = canvas.height
    const d = new Date()
    const date = [d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000]

    gl.useProgram(program)
    // original uniforms
    gl.uniform2f(u.resolution, w, h)
    gl.uniform1f(u.time, now)
    gl.uniform2f(u.move, ...this.mouseMove)
    gl.uniform2f(u.touch, ...this.mouseCoords)
    gl.uniform1i(u.pointerCount, this.nbrOfPointers)
    gl.uniform2fv(u.pointers, this.pointerCoords)
    gl.uniform1i(u.cubeMap, 0)
    // additions, in the project's naming style
    gl.uniform1f(u.timeDelta, this.timeDelta)
    gl.uniform1i(u.frame, this.frame)
    gl.uniform4f(u.date, ...date)
    gl.uniform1i(u.audio, 1)
    gl.uniform3fv(u.audioLevels, this.audioLevels)
    gl.uniform1i(u.backbuffer, 2)
    // Shadertoy names
    gl.uniform3f(u.iResolution, w, h, 1)
    gl.uniform1f(u.iTime, now)
    gl.uniform1f(u.iTimeDelta, this.timeDelta)
    gl.uniform1f(u.iFrameRate, this.frameRate)
    gl.uniform1i(u.iFrame, this.frame)
    gl.uniform4f(u.iMouse, ...this.mouse4)
    gl.uniform4f(u.iDate, ...date)
    gl.uniform1f(u.iSampleRate, this.sampleRate)
    gl.uniform3fv(u.iChannelResolution, [512, 2, 1, w, h, 1, 1, 1, 1, 1, 1, 1])
    gl.uniform1fv(u.iChannelTime, [0, 0, 0, 0])
    gl.uniform1i(u.iChannel0, 1)
    gl.uniform1i(u.iChannel1, 2)
    gl.uniform1i(u.iChannel2, 3)
    gl.uniform1i(u.iChannel3, 3)

    if (this.usesCubeMap) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, this.cubeMap)
    }
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.audioTexture)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.blackTexture)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)

    if (this.usesBackbuffer) {
      this.#ensureTargets(w, h)
      const read = this.targets[this.ping]
      const write = this.targets[1 - this.ping]
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, read.texture)
      gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo)
      gl.viewport(0, 0, w, h)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      // Show what was just computed, and keep it for the next frame.
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, write.fbo)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      if (advance) this.ping = 1 - this.ping
    } else {
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
  }
}

/* ────────────────────────────────── Store ──────────────────────────────── */

class Store {
  constructor(key) {
    this.key = String(key)
    this.memory = new Map() // used when localStorage is unavailable (private mode, sandboxed frames)
    try {
      this.store = window.localStorage
    } catch (err) {
      this.store = null
    }
  }
  #ownShadersKey = 'ownShaders'
  #StorageType = Object.freeze({
    shader: 'fragmentSource',
    config: 'config'
  })
  #encode(text) {
    // btoa() alone throws on anything outside Latin-1 (e.g. a non-ASCII URL).
    return btoa(String.fromCharCode(...new TextEncoder().encode(text)))
  }
  #getKeyPrefix(type) {
    return `${type}${this.#encode(this.key)}`
  }
  #getKey(type, name) {
    return `${this.#getKeyPrefix(type)}${this.#encode(name)}`
  }
  #read(key) {
    try {
      return this.store ? this.store.getItem(key) : (this.memory.get(key) ?? null)
    } catch (err) {
      return this.memory.get(key) ?? null
    }
  }
  #write(key, value) {
    try {
      if (this.store) return this.store.setItem(key, value)
    } catch (err) {
      /* quota exceeded or blocked: keep it for this session instead */
    }
    this.memory.set(key, value)
  }
  #remove(key) {
    this.memory.delete(key)
    try {
      if (this.store) this.store.removeItem(key)
    } catch (err) {
      /* nothing to do */
    }
  }
  putShaderSource(name, source) {
    const storageType = this.#StorageType.shader
    this.#write(this.#getKey(storageType, name), source)
  }
  getShaderSource(name) {
    const storageType = this.#StorageType.shader
    return this.#read(this.#getKey(storageType, name))
  }
  deleteShaderSource(name) {
    const storageType = this.#StorageType.shader
    this.#remove(this.#getKey(storageType, name))
  }
  /** @returns {{title:string, uuid:string}[]} */
  getOwnShaders() {
    const storageType = this.#StorageType.config
    const result = this.#read(this.#getKey(storageType, this.#ownShadersKey))

    return result ? JSON.parse(result) : []
  }
  /** @param {{title:string, uuid:string}[]} shader */
  putOwnShader(shader) {
    const ownShaders = this.getOwnShaders()
    const storageType = this.#StorageType.config
    const index = ownShaders.findIndex((s) => s.uuid === shader.uuid)
    if (index === -1) {
      ownShaders.push(shader)
    } else {
      ownShaders[index] = shader
    }
    this.#write(this.#getKey(storageType, this.#ownShadersKey), JSON.stringify(ownShaders))
  }
  deleteOwnShader(uuid) {
    const ownShaders = this.getOwnShaders()
    const storageType = this.#StorageType.config
    this.#write(this.#getKey(storageType, this.#ownShadersKey), JSON.stringify(ownShaders.filter((s) => s.uuid !== uuid) ))
    this.deleteShaderSource(uuid)
  }
  /** @param {string[]} keep The names of the shaders to keep*/
  cleanup(keep=[]) {
    if (!this.store) return
    const storageType = this.#StorageType.shader
    const ownShaders = this.getOwnShaders().map((s) => this.#getKey(storageType, s.uuid))
    const premadeShaders = keep.map((name) => this.#getKey(storageType, name))
    const keysToKeep = [...ownShaders, ...premadeShaders]
    const result = []

    for (let i = 0; i < this.store.length; i++) {
      const key = this.store.key(i)

      if (key.startsWith(this.#getKeyPrefix(this.#StorageType.shader)) && !keysToKeep.includes(key)) {
        result.push(key)
      }
    }

    result.forEach((key) => this.#remove(key))
  }
}

/* ─────────────────────────────── PointerHandler ────────────────────────── */

class PointerHandler {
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

/* ────────────────────────────────── Editor ─────────────────────────────── */

class Editor {
  constructor(textarea, errorfield, errorindicator) {
    this.textarea = textarea
    this.errorfield = errorfield
    this.errorindicator = errorindicator
    // Hooks set by the app: compile now, close the editor, a number was nudged.
    this.onRun = null
    this.onEscape = null
    this.onNudge = null
    textarea.addEventListener('keydown', this.handleKeydown.bind(this))
    textarea.addEventListener('scroll', this.handleScroll.bind(this))
  }
  get hidden() { return this.textarea.classList.contains('hidden') }
  set hidden(value) { value ? this.#hide() : this.#show() }
  get text() { return this.textarea.value }
  set text(value) { this.textarea.value = value }
  get scrollTop() { return this.textarea.scrollTop }
  set scrollTop(value) { this.textarea.scrollTop = value }
  setError(message) {
    // textContent, never innerHTML: the log can echo text from shaders arriving via links.
    this.errorfield.textContent = message
    this.errorfield.classList.add('opaque')
    const match = message.match(/ERROR: \d+:(\d+):/)
    const lineNumber = match ? parseInt(match[1]) : 0
    const overlay = document.createElement('pre')

    overlay.classList.add('overlay')
    overlay.textContent = '\n'.repeat(lineNumber)

    document.body.appendChild(overlay)

    const offsetTop = parseInt(getComputedStyle(overlay).height)

    this.errorindicator.style.setProperty('--top', offsetTop + 'px')
    this.errorindicator.style.visibility = 'visible'

    document.body.removeChild(overlay)
  }
  clearError() {
    this.errorfield.textContent = ''
    this.errorfield.classList.remove('opaque')
    this.errorfield.blur()
    this.errorindicator.style.visibility = 'hidden'
  }
  focus() {
    this.textarea.focus()
  }
  #hide() {
    for (const el of [this.errorindicator, this.errorfield, this.textarea]) {
      el.classList.add('hidden')
    }
  }
  #show() {
    for (const el of [this.errorindicator, this.errorfield, this.textarea]) {
      el.classList.remove('hidden')
    }
    this.focus()
  }
  handleScroll() {
    this.errorindicator.style.setProperty('--scroll-top', `${this.textarea.scrollTop}px`)
  }
  handleKeydown(event) {
    const mod = event.ctrlKey || event.metaKey
    if (event.key === "Enter" && mod) {
      event.preventDefault()
      if (this.onRun) this.onRun()
    } else if (event.key === "Escape") {
      event.preventDefault()
      if (this.onEscape) this.onEscape()
    } else if (event.altKey && !mod && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault()
      this.nudge(event.key === "ArrowUp" ? 1 : -1, event.shiftKey)
    } else if (event.key === "Tab") {
      event.preventDefault()
      this.handleTabKey(event.shiftKey)
    } else if (event.key === "Enter") {
      event.preventDefault()
      this.handleEnterKey()
    }
  }
  /**
   * Find the numeric literal under `caret` and step it by one unit of its last
   * decimal place (x10 with `big`). Like the sliders in glslEditor, but with
   * the keyboard: 0.205 -> 0.206, 33 -> 34, .5 -> .6.
   * @returns {{start:number, end:number, text:string}|null} the replacement range, or null
   */
  static nudgeNumber(text, caret, direction, big = false) {
    const lineStart = text.lastIndexOf('\n', caret - 1) + 1
    let lineEnd = text.indexOf('\n', caret)
    if (lineEnd === -1) lineEnd = text.length
    const line = text.slice(lineStart, lineEnd)
    const column = caret - lineStart

    // Not part of an identifier (vec3, T10), a swizzle/field (.x2), or an exponent (1e-3).
    const literal = /(?<![\w.])(?<![eE][+-])(\d+\.?\d*|\.\d+)(?![\w.])/g
    for (const m of line.matchAll(literal)) {
      const from = m.index
      const to = from + m[0].length
      if (column < from || column > to) continue

      // A leading minus belongs to the number when it is a sign, not a binary operator.
      let start = from
      let negative = false
      if (line[from - 1] === '-') {
        const prev = line.slice(0, from - 1).trimEnd().slice(-1)
        if (prev === '' || !/[\w)\].]/.test(prev)) {
          negative = true
          start = from - 1
        }
      }
      const decimals = m[0].includes('.') ? m[0].split('.')[1].length : 0
      const step = Math.pow(10, -decimals) * (big ? 10 : 1)
      let value = Number((parseFloat(m[0]) * (negative ? -1 : 1) + direction * step).toFixed(decimals))
      if (value === 0) value = 0 // no "-0"

      let body = Math.abs(value).toFixed(decimals)
      if (decimals === 0 && m[0].endsWith('.')) body += '.' // keep the "2." style
      if (m[0].startsWith('.') && Math.abs(value) < 1) body = body.replace(/^0/, '') // keep the ".5" style
      let out = (value < 0 ? '-' : '') + body
      // "x-1." nudged below zero must not become "x--1." (a decrement operator).
      if (value < 0 && !negative && /[-+]/.test(line[from - 1] || '')) out = ' ' + out
      return { start: lineStart + start, end: lineStart + to, text: out }
    }
    return null
  }
  nudge(direction, big) {
    const editor = this.textarea
    const hit = Editor.nudgeNumber(editor.value, editor.selectionStart, direction, big)
    if (!hit) return
    editor.setSelectionRange(hit.start, hit.end)
    if (!document.execCommand('insertText', false, hit.text)) {
      editor.setRangeText(hit.text, hit.start, hit.end, 'end')
      editor.dispatchEvent(new Event('input', { bubbles: true }))
    }
    // Keep the number selected so the next press continues from it.
    editor.setSelectionRange(hit.start, hit.start + hit.text.length)
    if (this.onNudge) this.onNudge()
  }
  handleTabKey(shiftPressed) {
    if (this.#getSelectedText() !== "") {
      if (shiftPressed) {
        this.#unindentSelectedText()
        return
      }
      this.#indentSelectedText()
    } else {
      this.#indentAtCursor()
    }
  }
  #getSelectedText() {
    const editor = this.textarea
    const start = editor.selectionStart
    const end = editor.selectionEnd
    return editor.value.substring(start, end)
  }
  #indentAtCursor() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart

    document.execCommand('insertText', false, '\t')
    editor.selectionStart = editor.selectionEnd = cursorPos + 1
  }
  #indentSelectedText() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart
    const selectedText = this.#getSelectedText()
    const lines = selectedText.split('\n')
    const indentedText = lines.map(line => '\t' + line).join('\n')

    document.execCommand('insertText', false, indentedText)
    editor.selectionStart = cursorPos
  }
  #unindentSelectedText() {
    const editor = this.textarea
    const cursorPos = editor.selectionStart
    const selectedText = this.#getSelectedText()
    const lines = selectedText.split('\n')
    const indentedText = lines.map(line => line.replace(/^\t/, '').replace(/^ /, '')).join('\n')

    document.execCommand('insertText', false, indentedText)
    editor.selectionStart = cursorPos
  }
  handleEnterKey() {
    const editor = this.textarea
    const visibleTop = editor.scrollTop
    const cursorPosition = editor.selectionStart

    let start = cursorPosition - 1
    while (start >= 0 && editor.value[start] !== '\n') {
      start--
    }

    let newLine = ''
    while (start < cursorPosition - 1 && (editor.value[start + 1] === ' ' || editor.value[start + 1] === '\t')) {
      newLine += editor.value[start + 1]
      start++
    }

    document.execCommand('insertText', false, '\n' + newLine)
    editor.selectionStart = editor.selectionEnd = cursorPosition + 1 + newLine.length
    editor.scrollTop = visibleTop // Prevent the editor from scrolling
    const lineHeight = editor.scrollHeight / editor.value.split('\n').length
    const line = editor.value.substring(0, cursorPosition).split('\n').length

    // Do the actual layout calculation in order to get the correct scroll position
    const visibleBottom = editor.scrollTop + editor.clientHeight
    const lineTop = lineHeight * (line - 1)
    const lineBottom = lineHeight * (line + 2)

    // If the cursor is outside the visible range, scroll the editor
    if (lineTop < visibleTop) editor.scrollTop = lineTop
    if (lineBottom > visibleBottom) editor.scrollTop = lineBottom - editor.clientHeight
  }
}
