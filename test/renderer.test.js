import test from 'node:test'
import assert from 'node:assert/strict'
import { Renderer } from '../src/javascript/renderer.js'

test('plain GLSL ES 3.00 shaders pass through untouched', () => {
  const src = '#version 300 es\nprecision highp float;\nout vec4 O;\nvoid main(){ O = vec4(1); }'
  assert.equal(Renderer.prepare(src), src)
})

test('a Shadertoy mainImage() shader is wrapped, keeping error lines pointing at the author\'s code', () => {
  const src = 'void mainImage(out vec4 c, in vec2 p) { c = vec4(p / iResolution.xy, 0, 1); }'
  const out = Renderer.prepare(src)
  assert.ok(out.startsWith('#version 300 es'))
  assert.match(out, /uniform float iTime;/)
  assert.match(out, /uniform sampler2D iChannel1;/)
  assert.ok(out.includes('#line 1\n' + src), 'source follows a "#line 1" directive')
  assert.match(out, /void main\(\)\{ _fragColor/)
})

test('a shader with its own main() or #version is never wrapped, even if it also has mainImage', () => {
  const withMain = 'void mainImage(out vec4 c, in vec2 p){c=vec4(0);}\nvoid main(){ }'
  assert.equal(Renderer.prepare(withMain), withMain)
  const versioned = '#version 300 es\nvoid mainImage(out vec4 c, in vec2 p){c=vec4(0);}'
  assert.equal(Renderer.prepare(versioned), versioned)
})
