/*
 * Share – put a dream (and optionally a whole shader) into a URL fragment and
 * read it back.
 *
 * Inspired by twigl / glslEditor ("watchHash") / Shader Sandbox share links:
 * the page URL *is* the document, so a link carries everything with it and no
 * server is involved.
 *
 *   #d=<seed>            a dream: eight hex digits
 *   &t=<seconds>         a moment inside it (the link opens there, then plays on)
 *   &s=<payload>         a shader, deflated and base64url encoded
 *   &r=<payload>         the same, uncompressed, when CompressionStream is missing
 *
 * Any combination works, and the original single-key links (`#s=…`, `#r=…`)
 * still open. Everything decoded here is untrusted input: the output size is
 * capped (protects against decompression bombs), numbers are validated, and
 * callers must only ever treat the shader as text.
 */
import { formatSeed, parseSeed } from './director.js'

export const Share = (() => {
  const MAX_BYTES = 256 * 1024
  const MAX_FRAGMENT = 400 * 1024
  const MAX_TIME = 1e7 // seconds, a little over 115 days
  // Some engines have the stream classes but not the "deflate-raw" format (Node before 21.2, Safari before 16.4).
  const canCompress = (() => {
    if (typeof CompressionStream !== 'function' || typeof DecompressionStream !== 'function') return false
    try {
      new CompressionStream('deflate-raw')
      new DecompressionStream('deflate-raw')
      return true
    } catch (err) {
      return false
    }
  })()

  const toBase64Url = (bytes) => {
    let binary = ''
    for (let i = 0; i < bytes.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }

  const fromBase64Url = (text) => {
    const b64 = text.replace(/-/g, '+').replace(/_/g, '/')
    const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  }

  /** Runs bytes through a (de)compression stream, aborting past `limit` bytes. */
  const pump = async (bytes, transform, limit) => {
    const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader()
    const chunks = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await reader.cancel()
        throw new Error('Shared shader is too large')
      }
      chunks.push(value)
    }
    const out = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.length
    }
    return out
  }

  const baseUrl = () => location.href.split('#')[0]

  /** @returns {Promise<string>} a shader payload such as "s=eJz…" (no leading #) */
  async function encode(text) {
    const bytes = new TextEncoder().encode(text)
    if (bytes.length > MAX_BYTES) throw new Error('Shader is too large to share as a link')
    if (canCompress) {
      return 's=' + toBase64Url(await pump(bytes, new CompressionStream('deflate-raw'), MAX_BYTES))
    }
    return 'r=' + toBase64Url(bytes)
  }

  /** Split "#d=…&t=…" into a Map. Only known keys, only safe characters, first one wins. */
  function params(fragment) {
    const out = new Map()
    for (const part of String(fragment || '').replace(/^#/, '').split('&')) {
      const m = /^(s|r|d|t)=([\w.-]*)$/.exec(part)
      if (m && !out.has(m[1])) out.set(m[1], m[2])
    }
    return out
  }

  async function decodePayload(kind, value) {
    if (value.length > MAX_FRAGMENT) return null
    let bytes = fromBase64Url(value)
    if (kind === 's') {
      if (!canCompress) throw new Error('This browser cannot open compressed share links')
      bytes = await pump(bytes, new DecompressionStream('deflate-raw'), MAX_BYTES)
    } else if (bytes.length > MAX_BYTES) {
      throw new Error('Shared shader is too large')
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }

  /**
   * Read everything a fragment carries.
   * @returns {Promise<{source:string|null, seed:number|null, time:number|null}>}
   *   all null when the fragment is not ours. Rejects when the shader payload is malformed.
   */
  async function read(fragment) {
    const found = params(fragment)
    let source = null
    for (const kind of ['s', 'r']) {
      if (source === null && found.has(kind)) source = await decodePayload(kind, found.get(kind))
    }
    const seed = found.has('d') ? parseSeed(found.get('d')) : null
    const t = found.get('t') ? Number(found.get('t')) : NaN
    const time = Number.isFinite(t) && t >= 0 && t <= MAX_TIME ? t : null
    return { source, seed, time }
  }

  /** Build the fragment (no leading #) for any mix of shader payload, seed and time. */
  function compose({ payload = null, seed = null, time = null } = {}) {
    const parts = []
    if (seed !== null && seed !== undefined) parts.push(`d=${formatSeed(seed)}`)
    if (time !== null && time !== undefined && Number.isFinite(time)) parts.push(`t=${Math.min(MAX_TIME, Math.max(0, time)).toFixed(1)}`)
    if (payload) parts.push(payload)
    return parts.join('&')
  }

  let ticket = 0
  const replace = (fragment) => {
    try {
      history.replaceState(null, '', fragment ? `${baseUrl()}#${fragment}` : baseUrl())
    } catch (err) {
      /* sandboxed frames may forbid it */
    }
  }

  return {
    /** Full shareable URL. `extras` may carry { seed, time }; `text` is the shader, or null to share only the dream. */
    async url(text, extras = {}) {
      const payload = text === null ? null : await encode(text)
      return `${baseUrl()}#${compose({ ...extras, payload })}`
    },
    read,
    /** Mirror the shader (and a pinned seed) into the address bar. Latest call wins, no reload. */
    async writeHash(text, extras = {}) {
      const mine = ++ticket
      try {
        const payload = await encode(text)
        if (mine === ticket) replace(compose({ ...extras, payload }))
      } catch (err) {
        console.warn('Could not update the share link:', err)
      }
    },
    /** Mirror only the dream (no shader) into the address bar; `extras` null clears it. */
    writeDream(extras) {
      ticket++
      replace(extras ? compose(extras) : '')
    },
    clearHash() {
      ticket++
      replace('')
    },
    compose,
    encode,
    /** True when this engine can deflate share links; otherwise they are written uncompressed. */
    compressed: canCompress,
    /** The shader in a fragment, or null. Kept for callers that only care about the source. */
    async decode(fragment) {
      return (await read(fragment)).source
    },
  }
})()
