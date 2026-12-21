// The JavaScript and the GLSL must agree on the names, types and sizes of the dream uniforms.
// Nothing at runtime would catch a mismatch: WebGL silently ignores a uniform that is not there.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { createPack } from '../src/javascript/director.js'
import { Renderer } from '../src/javascript/renderer.js'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

/** @returns {Map<string, {type:string, size:number}>} every `uniform` the shader declares */
function uniformsOf(glsl) {
  const found = new Map()
  for (const [, type, name, size] of glsl.matchAll(/^\s*uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?(\w+)\s+(\w+)\s*(?:\[(\d+)\])?\s*;/gm)) {
    found.set(name, { type, size: size ? Number(size) : 1 })
  }
  return found
}

const FLOATS = { float: 1, vec2: 2, vec3: 3, vec4: 4 }

test('the default shader is GLSL ES 3.00 and declares the dream uniforms the Director feeds', async () => {
  const glsl = await read('src/shaders/fragment.glsl')
  assert.ok(glsl.startsWith('#version 300 es'), '#version must be the first line')
  const declared = uniformsOf(glsl)
  const pack = createPack()
  const expected = {
    dreamFlow: ['vec4', 1, pack.flow.length],
    dreamShape: ['vec4', 1, pack.shape.length],
    dreamDetail: ['vec4', 1, pack.detail.length],
    dreamLook: ['vec2', 1, pack.look.length],
    dreamScene: ['vec4', 2, pack.scene.length],
    dreamPalette: ['vec3', 8, pack.palette.length],
    dreamBlend: ['float', 1, 1],
  }
  for (const [name, [type, size, floats]] of Object.entries(expected)) {
    assert.ok(declared.has(name), `the shader should declare ${name}`)
    assert.equal(declared.get(name).type, type, `${name} type`)
    assert.equal(declared.get(name).size, size, `${name} array size`)
    assert.equal(FLOATS[type] * size, floats, `${name}: the shader expects ${FLOATS[type] * size} floats, the Director packs ${floats}`)
  }
})

test('every uniform the default shader declares is one the renderer looks up (otherwise it stays at zero forever)', async () => {
  const glsl = await read('src/shaders/fragment.glsl')
  const renderer = await read('src/javascript/renderer.js')
  const listed = new Set([...renderer.match(/static #UNIFORMS = \[([\s\S]*?)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]))
  for (const name of uniformsOf(glsl).keys()) assert.ok(listed.has(name), `renderer.js does not look up "${name}"`)
})

test('every uniform the renderer uploads is one it looks up', async () => {
  const renderer = await read('src/javascript/renderer.js')
  const listed = new Set([...renderer.match(/static #UNIFORMS = \[([\s\S]*?)\]/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]))
  for (const [, name] of renderer.matchAll(/gl\.uniform\w+\(u\.(\w+)/g)) assert.ok(listed.has(name), `renderer.js uploads "${name}" but never looks it up`)
})

test('the palette array in the shader holds a, b, c, d for each of two scenes', async () => {
  const glsl = await read('src/shaders/fragment.glsl')
  assert.match(glsl, /dreamPalette\[s\*4\]/)
  assert.match(glsl, /dreamPalette\[s\*4\+3\]/)
  assert.equal(uniformsOf(glsl).get('dreamPalette').size, 2 * 4)
})

test('every example shader is something the editor can compile (versioned GLSL, or Shadertoy-style mainImage)', async () => {
  const dir = new URL('../src/shaders/examples/', import.meta.url)
  const names = (await readdir(dir)).filter((n) => /\.(glsl|frag)$/.test(n))
  assert.ok(names.length >= 3)
  for (const name of names) {
    // The same path the page takes: after prepare(), it must be a complete GLSL ES 3.00 program.
    const prepared = Renderer.prepare(await readFile(new URL(name, dir), 'utf8'))
    assert.ok(/^\s*#version 300 es/m.test(prepared), `${name} has no #version 300 es after preparation`)
    assert.ok(/\bvoid\s+main\s*\(/.test(prepared), `${name} has no main() after preparation`)
  }
})
