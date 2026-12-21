/*
 * Store – persists the shader you are editing and a few preferences in
 * localStorage. Keys are derived from the page location (without the `#`
 * fragment), so several copies of the project on one origin do not collide.
 * If localStorage is blocked (private mode, sandboxed frames) or full, it falls
 * back to memory for the rest of the session instead of throwing.
 */
export class Store {
  #types = Object.freeze({ shader: 'fragmentSource', config: 'config' })

  constructor(key) {
    this.key = String(key)
    this.memory = new Map()
    try {
      this.store = window.localStorage
    } catch (err) {
      this.store = null
    }
  }
  #encode(text) {
    // btoa() alone throws on anything outside Latin-1 (e.g. a non-ASCII URL).
    return btoa(String.fromCharCode(...new TextEncoder().encode(text)))
  }
  #getKey(type, name) {
    return `${type}${this.#encode(this.key)}${this.#encode(name)}`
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
    this.#write(this.#getKey(this.#types.shader, name), source)
  }
  getShaderSource(name) {
    return this.#read(this.#getKey(this.#types.shader, name))
  }
  deleteShaderSource(name) {
    this.#remove(this.#getKey(this.#types.shader, name))
  }

  /** Small preferences (calm mode, captions, "intro seen"). Values are stored as JSON. */
  getPref(name, fallback = null) {
    const raw = this.#read(this.#getKey(this.#types.config, `pref:${name}`))
    if (raw === null) return fallback
    try {
      return JSON.parse(raw)
    } catch (err) {
      return fallback
    }
  }
  setPref(name, value) {
    this.#write(this.#getKey(this.#types.config, `pref:${name}`), JSON.stringify(value))
  }
}
