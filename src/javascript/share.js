/*
 * Share – put a whole shader into a URL fragment and read it back.
 *
 * Inspired by twigl / glslEditor ("watchHash") / Shader Sandbox share links:
 * the page URL *is* the document, so a link carries the shader with it and no
 * server is involved.
 *
 *   #s=<base64url(deflate-raw(utf8 source))>   compressed (preferred)
 *   #r=<base64url(utf8 source)>                fallback when CompressionStream
 *                                              is not available
 *
 * Everything decoded here is untrusted input, so the output size is capped
 * (protects against decompression bombs) and callers must only ever treat the
 * result as text.
 */
const Share = (() => {
  const MAX_BYTES = 256 * 1024
  const MAX_FRAGMENT = 400 * 1024
  const canCompress =
    typeof CompressionStream === 'function' && typeof DecompressionStream === 'function'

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

  /** @returns {Promise<string>} the fragment payload, e.g. "s=eJz…" (no leading #) */
  async function encode(text) {
    const bytes = new TextEncoder().encode(text)
    if (bytes.length > MAX_BYTES) throw new Error('Shader is too large to share as a link')
    if (canCompress) {
      return 's=' + toBase64Url(await pump(bytes, new CompressionStream('deflate-raw'), MAX_BYTES))
    }
    return 'r=' + toBase64Url(bytes)
  }

  /** @returns {Promise<string|null>} source text, or null if the fragment is not ours */
  async function decode(fragment) {
    const match = /^#?(s|r)=([\w-]*)$/.exec(fragment || '')
    if (!match || match[2].length > MAX_FRAGMENT) return null
    let bytes = fromBase64Url(match[2])
    if (match[1] === 's') {
      if (!canCompress) throw new Error('This browser cannot open compressed share links')
      bytes = await pump(bytes, new DecompressionStream('deflate-raw'), MAX_BYTES)
    } else if (bytes.length > MAX_BYTES) {
      throw new Error('Shared shader is too large')
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }

  let ticket = 0

  return {
    /** Full shareable URL for a shader. */
    async url(text) {
      return `${baseUrl()}#${await encode(text)}`
    },
    /** Shader stored in the current URL, null when there is none. Rejects when it is malformed. */
    readHash() {
      return decode(location.hash)
    },
    /** Mirror a shader into the address bar (latest call wins, no page reload). */
    async writeHash(text) {
      const mine = ++ticket
      try {
        const payload = await encode(text)
        if (mine === ticket) history.replaceState(null, '', `${baseUrl()}#${payload}`)
      } catch (err) {
        console.warn('Could not update the share link:', err)
      }
    },
    clearHash() {
      ticket++
      try {
        history.replaceState(null, '', baseUrl())
      } catch (err) {
        /* sandboxed frames may forbid it */
      }
    },
    encode,
    decode,
  }
})()
