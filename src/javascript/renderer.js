/*
 * Renderer – owns the WebGL2 context and draws one full-screen quad.
 *
 * A new shader is compiled and linked on the side and replaces the running
 * program only when both succeed; otherwise the compiler log is returned so the
 * editor can show it. The renderer also owns the microphone texture, the
 * optional feedback buffers behind `backbuffer`, and the Shadertoy wrapper.
 */
import { createPack } from './director.js'

export class Renderer {
  #vertexSrc = '#version 300 es\nprecision highp float;\nin vec4 position;\nvoid main(){gl_Position=position;}'
  #fragmtSrc = '#version 300 es\nprecision highp float;\nout vec4 O;\nuniform float time;\nuniform vec2 resolution;\nvoid main() {\n\tvec2 uv=gl_FragCoord.xy/resolution;\n\tO=vec4(uv,sin(time)*.5+.5,1);\n}'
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
    'audio', 'audioLevels', 'backbuffer',
    'dreamFlow', 'dreamShape', 'dreamDetail', 'dreamLook', 'dreamScene', 'dreamPalette', 'dreamBlend', 'dreamSeed',
    'iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate',
    'iChannelResolution', 'iChannelTime', 'iChannel0', 'iChannel1', 'iChannel2', 'iChannel3',
  ]

  /** Wrap Shadertoy-style source; anything else passes through untouched. */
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
    this.gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' })
    if (!this.gl) {
      throw new Error('This experience needs WebGL2, which is unavailable in this browser or has been disabled.')
    }
    const gl = this.gl
    this.syncViewport()
    this.program = null
    this.uniforms = {}
    this.usesBackbuffer = false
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
    this.dream = createPack()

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
    gl.bindAttribLocation(program, 0, 'position')
    gl.linkProgram(program)

    let log = null
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      log = gl.getShaderInfoLog(fs) || 'The fragment shader failed to compile.'
    } else if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      log = gl.getShaderInfoLog(vs) || 'The vertex shader failed to compile.'
    } else if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      log = gl.getProgramInfoLog(program) || 'The shader program failed to link.'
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
    this.usesBackbuffer = u.backbuffer !== null || u.iChannel1 !== null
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
  /** @param {ReturnType<typeof createPack>} pack the Director's score, packed for upload (see packDream) */
  updateDream(pack) {
    this.dream = pack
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
    // additions, in the project's naming style
    gl.uniform1f(u.timeDelta, this.timeDelta)
    gl.uniform1i(u.frame, this.frame)
    gl.uniform4f(u.date, ...date)
    gl.uniform1i(u.audio, 1)
    gl.uniform3fv(u.audioLevels, this.audioLevels)
    gl.uniform1i(u.backbuffer, 2)
    // the dream (see director.js)
    const dream = this.dream
    gl.uniform4fv(u.dreamFlow, dream.flow)
    gl.uniform4fv(u.dreamShape, dream.shape)
    gl.uniform4fv(u.dreamDetail, dream.detail)
    gl.uniform2fv(u.dreamLook, dream.look)
    gl.uniform4fv(u.dreamScene, dream.scene)
    gl.uniform3fv(u.dreamPalette, dream.palette)
    gl.uniform1f(u.dreamBlend, dream.blend)
    gl.uniform1f(u.dreamSeed, dream.seed)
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
