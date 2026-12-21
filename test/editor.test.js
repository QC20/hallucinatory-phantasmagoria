import test from 'node:test'
import assert from 'node:assert/strict'
import { Editor } from '../src/javascript/editor.js'

// Nudge the number under `caret` in `text` and return the resulting text (or null if there is no number there).
function nudge(text, caret, direction = 1, big = false) {
  const hit = Editor.nudgeNumber(text, caret, direction, big)
  return hit && text.slice(0, hit.start) + hit.text + text.slice(hit.end)
}

test('steps a number by one unit of its last decimal place', () => {
  assert.equal(nudge('x = 0.205;', 6), 'x = 0.206;')
  assert.equal(nudge('x = 0.205;', 6, -1), 'x = 0.204;')
  assert.equal(nudge('x = 33;', 5), 'x = 34;')
  assert.equal(nudge('x = 2.;', 5), 'x = 3.;')
})

test('keeps the leading-dot style', () => {
  assert.equal(nudge('x = .5;', 5), 'x = .6;')
})

test('Shift steps by ten units', () => {
  assert.equal(nudge('x = 33;', 5, 1, true), 'x = 43;')
  assert.equal(nudge('x = 0.205;', 6, 1, true), 'x = 0.215;')
})

test('handles signs and zero', () => {
  assert.equal(nudge('x = -2.5;', 6), 'x = -2.4;')
  assert.equal(nudge('x = 0.1;', 5, -1), 'x = 0.0;')
  assert.equal(nudge('x-1.', 3, -1), 'x-0.', 'a minus after an identifier is an operator, not a sign')
  assert.equal(nudge('a = b - 3;', 8), 'a = b - 4;')
})

test('leaves identifiers, swizzles and exponents alone', () => {
  assert.equal(nudge('vec3 a;', 3), null)
  assert.equal(nudge('T10', 2), null)
  assert.equal(nudge('a.x2', 3), null)
  assert.equal(nudge('1e-3', 1), null)
})

test('does nothing when the caret is not on a number', () => {
  assert.equal(nudge('x = 3;', 0), null)
  assert.equal(nudge('', 0), null)
})

test('only looks at the caret\'s own line', () => {
  const text = 'a = 1;\nb = 20;\nc = 3;'
  assert.equal(nudge(text, text.indexOf('20') + 1), 'a = 1;\nb = 21;\nc = 3;')
})
