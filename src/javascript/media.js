/*
 * Media helpers: capture (PNG / WebM), microphone analysis, downloads.
 *
 *   compositeFrame – flattens the WebGL canvas onto black. The shader writes
 *                    alpha = 0 for its border and watermark and relies on the
 *                    page background showing through, so a raw toBlob() would
 *                    lose those pixels. Compositing first captures what you see.
 *   Recorder       – canvas → WebM/MP4 through MediaRecorder (twigl, Shader Sandbox).
 *   AudioInput     – microphone → 512×2 spectrum / waveform texture data in the
 *                    same layout Shadertoy uses (Shady, Shader Sandbox, twigl).
 */

export function compositeFrame(source, target, ctx = target.getContext('2d')) {
  const { width, height } = target
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(source, 0, 0, width, height)
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export function timestamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

export class Recorder {
  static get supported() {
    return (
      typeof MediaRecorder === 'function' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function'
    )
  }
  static pickMimeType() {
    const candidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ]
    return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || ''
  }
  constructor(source) {
    this.source = source
    this.recorder = null
    this.stage = null
    this.ctx = null
    this.chunks = []
    this.startedAt = 0
  }
  get active() {
    return this.recorder !== null
  }
  get elapsed() {
    return this.active ? (performance.now() - this.startedAt) / 1000 : 0
  }
  start({ fps = 60 } = {}) {
    // Encoders prefer even dimensions, and the size must not change mid-take.
    const width = Math.max(2, this.source.width & ~1)
    const height = Math.max(2, this.source.height & ~1)
    this.stage = document.createElement('canvas')
    this.stage.width = width
    this.stage.height = height
    this.ctx = this.stage.getContext('2d', { alpha: false })
    this.chunks = []

    const options = {}
    const mimeType = Recorder.pickMimeType()
    if (mimeType) options.mimeType = mimeType
    options.videoBitsPerSecond = Math.round(Math.min(40e6, Math.max(8e6, width * height * fps * 0.1)))

    this.stream = this.stage.captureStream(fps)
    this.recorder = new MediaRecorder(this.stream, options)
    this.recorder.ondataavailable = (e) => {
      if (e.data && e.data.size) this.chunks.push(e.data)
    }
    this.capture()
    this.startedAt = performance.now()
    this.recorder.start(1000)
  }
  /** Call once per rendered frame while recording. */
  capture() {
    if (this.active) compositeFrame(this.source, this.stage, this.ctx)
  }
  /** @returns {Promise<Blob>} */
  stop() {
    return new Promise((resolve) => {
      const recorder = this.recorder
      this.recorder = null
      recorder.onstop = () => {
        const type = recorder.mimeType || 'video/webm'
        this.stream.getTracks().forEach((track) => track.stop())
        this.stage = this.ctx = this.stream = null
        resolve(new Blob(this.chunks, { type }))
        this.chunks = []
      }
      recorder.stop()
    })
  }
}

export class AudioInput {
  static get supported() {
    return !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getUserMedia)
  }
  constructor() {
    this.active = false
    this.freq = new Uint8Array(512) // spectrum, low → high frequency
    this.wave = new Uint8Array(512) // waveform, 128 = silence
    this.levels = [0, 0, 0] // low / mid / high band energy, 0..1
    this.sampleRate = 48000
    this.#time = new Uint8Array(1024)
  }
  #time
  async start() {
    if (!AudioInput.supported) {
      throw new Error('Microphone access needs a secure context (https:// or localhost).')
    }
    // Raw signal: voice processing would flatten exactly what a visualiser wants to see.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    })
    const Context = window.AudioContext || window.webkitAudioContext
    this.context = new Context()
    await this.context.resume()
    this.sampleRate = this.context.sampleRate
    this.analyser = this.context.createAnalyser()
    this.analyser.fftSize = 1024 // → 512 frequency bins
    this.analyser.smoothingTimeConstant = 0.8
    // Deliberately not connected to the speakers: no feedback loop.
    this.context.createMediaStreamSource(this.stream).connect(this.analyser)
    this.active = true
  }
  stop() {
    this.active = false
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop())
    if (this.context) this.context.close()
    this.stream = this.context = this.analyser = null
    this.freq.fill(0)
    this.wave.fill(128)
    this.levels = [0, 0, 0]
  }
  update() {
    if (!this.active) return
    this.analyser.getByteFrequencyData(this.freq)
    this.analyser.getByteTimeDomainData(this.#time)
    this.wave.set(this.#time.subarray(0, 512))

    const binHz = this.sampleRate / this.analyser.fftSize
    const band = (fromHz, toHz) => {
      const from = Math.max(0, Math.floor(fromHz / binHz))
      const to = Math.min(this.freq.length, Math.max(from + 1, Math.ceil(toHz / binHz)))
      let sum = 0
      for (let i = from; i < to; i++) sum += this.freq[i]
      return sum / (to - from) / 255
    }
    this.levels = [band(20, 250), band(250, 2000), band(2000, 8000)]
  }
}
