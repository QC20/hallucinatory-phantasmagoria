import test from 'node:test'
import assert from 'node:assert/strict'
import { Share } from '../src/javascript/share.js'

// Compressed links need "deflate-raw", which every current browser has but Node only gained in 21.2 / 20.12.
const compressed = { skip: Share.compressed ? false : 'this engine has no deflate-raw' }
const SOURCE = '#version 300 es\nprecision highp float;\nout vec4 O;\nvoid main(){ O = vec4(1., .5, .25, 1.); } // héllo ✨'

test('a shader survives the trip into a URL fragment and back', async () => {
  const payload = await Share.encode(SOURCE)
  assert.match(payload, /^[sr]=[\w-]+$/)
  assert.equal(payload.startsWith('s='), Share.compressed, 'compressed when the engine can, plain otherwise')
  const read = await Share.read('#' + payload)
  assert.equal(read.source, SOURCE)
  assert.equal(read.seed, null)
  assert.equal(read.time, null)
  assert.equal(await Share.decode('#' + payload), SOURCE)
})

test('a dream and a moment need no shader', async () => {
  const fragment = Share.compose({ seed: 0x5eed0001, time: 93.54 })
  assert.equal(fragment, 'd=5eed0001&t=93.5')
  assert.deepEqual(await Share.read('#' + fragment), { source: null, seed: 0x5eed0001, time: 93.5 })
})

test('dream, moment and shader combine in any order', async () => {
  const payload = await Share.encode(SOURCE)
  const combined = Share.compose({ seed: 255, time: 12, payload })
  assert.match(combined, /^d=000000ff&t=12\.0&[sr]=/)
  const read = await Share.read(combined)
  assert.deepEqual([read.source, read.seed, read.time], [SOURCE, 255, 12])
  const reversed = await Share.read(`t=12&${payload}&d=ff`)
  assert.deepEqual([reversed.source, reversed.seed, reversed.time], [SOURCE, 255, 12])
})

test('links made by the previous version (#s= and #r= alone) still open', async () => {
  const bytes = new TextEncoder().encode(SOURCE)
  const raw = 'r=' + Buffer.from(bytes).toString('base64url')
  assert.equal((await Share.read('#' + raw)).source, SOURCE)
})

test('a compressed link made by the previous version still opens', compressed, async () => {
  const deflated = 's=' + (await Share.encode(SOURCE)).slice(2)
  assert.equal((await Share.read('#' + deflated)).source, SOURCE)
})

test('foreign and malformed fragments read as "not ours"', async () => {
  for (const fragment of ['', '#', '#about', '#foo=bar', '#s', '#=', undefined, null, '#d=xyz', '#t=abc']) {
    const read = await Share.read(fragment)
    assert.deepEqual(read, { source: null, seed: null, time: null }, `fragment ${JSON.stringify(fragment)}`)
  }
})

test('times are validated', async () => {
  for (const bad of ['-1', 'NaN', 'Infinity', '1e9', '1e', '']) assert.equal((await Share.read(`#t=${bad}`)).time, null, `t=${bad}`)
  assert.equal((await Share.read('#t=0')).time, 0)
  assert.equal((await Share.read('#t=86400.5')).time, 86400.5)
  assert.equal(Share.compose({ time: -5 }), 't=0.0', 'negative times are clamped when writing')
  assert.equal(Share.compose({ time: 1e12 }), 't=10000000.0', 'huge times are clamped when writing')
  assert.equal(Share.compose({ time: NaN }), '')
})

test('unknown keys and unsafe characters are ignored', async () => {
  const read = await Share.read('#d=ff&evil=<script>&t=3&x=1')
  assert.deepEqual([read.seed, read.time, read.source], [255, 3, null])
  assert.equal((await Share.read('#d=ff&d=aa')).seed, 255, 'the first value wins')
})

test('a decompression bomb is refused, not inflated into memory', compressed, async () => {
  const zeros = new Uint8Array(2 * 1024 * 1024) // compresses to a few kilobytes
  const stream = new Blob([zeros]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer())
  assert.ok(compressed.length < 8000, 'the bomb is small on the wire')
  await assert.rejects(Share.read('#s=' + Buffer.from(compressed).toString('base64url')), /too large/i)
})

test('oversized shaders are refused when sharing', async () => {
  await assert.rejects(Share.encode('x'.repeat(300 * 1024)), /too large/i)
})

test('invalid payloads reject instead of producing garbage', async () => {
  await assert.rejects(Share.read('#s=AAAA'))
  await assert.rejects(Share.read('#r=' + Buffer.from([0xff, 0xfe, 0xfd]).toString('base64url')), /./, 'invalid UTF-8')
})
