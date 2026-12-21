import test from 'node:test'
import assert from 'node:assert/strict'
import { comparableCsp, metaCsp, pngSize } from '../scripts/check.mjs'
import { normaliseSiteUrl, retarget, stampServiceWorker, stampSitemap } from '../scripts/build.mjs'
import { forLocalHttp, parseHeaders } from '../scripts/serve.mjs'

test('the build only accepts https site URLs (http only for localhost) and normalises them', () => {
  assert.equal(normaliseSiteUrl('https://example.com'), 'https://example.com/')
  assert.equal(normaliseSiteUrl('https://example.com/dream?x=1#y'), 'https://example.com/dream/')
  assert.equal(normaliseSiteUrl('http://localhost:8000/'), 'http://localhost:8000/')
  assert.throws(() => normaliseSiteUrl('http://example.com/'), /https/)
  assert.throws(() => normaliseSiteUrl('not a url'))
})

test('retargeting rewrites every occurrence and nothing else', () => {
  const from = 'https://a.example/x/'
  const text = `<link href="${from}">\n<meta content="${from}img.jpg"> https://other.example/`
  const out = retarget(text, from, 'https://b.example/')
  assert.equal(out, '<link href="https://b.example/">\n<meta content="https://b.example/img.jpg"> https://other.example/')
  assert.equal(retarget(text, from, from), text)
})

test('the service worker and sitemap are stamped', () => {
  assert.equal(stampServiceWorker("const VERSION = 'dev'\nx", '2.0.0-abc1234'), "const VERSION = '2.0.0-abc1234'\nx")
  assert.throws(() => stampServiceWorker('no version here', 'x'))
  assert.equal(stampSitemap('<lastmod>2020-01-01</lastmod>', '2026-12-09'), '<lastmod>2026-12-09</lastmod>')
})

test('_headers parsing reads only the global block', () => {
  const text = '# comment\n/*\n  A: one\n  B: two: three\n\n/sw.js\n  Cache-Control: no-cache\n'
  assert.deepEqual(parseHeaders(text), { A: 'one', B: 'two: three' })
})

test('the local server drops the headers that only make sense over https', () => {
  const headers = {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; upgrade-insecure-requests",
    'Strict-Transport-Security': 'max-age=1',
    'X-Content-Type-Options': 'nosniff',
  }
  const local = forLocalHttp(headers)
  assert.equal(local['Content-Security-Policy'], "default-src 'none'; script-src 'self'")
  assert.equal(local['Strict-Transport-Security'], undefined)
  assert.equal(local['X-Content-Type-Options'], 'nosniff')
  assert.ok('Strict-Transport-Security' in headers, 'the input is not mutated')
})

test('CSP comparison ignores header-only directives and ordering', () => {
  const a = "default-src 'none'; script-src 'self'"
  const b = "script-src 'self'; default-src 'none'; frame-ancestors 'none'; upgrade-insecure-requests"
  assert.equal(comparableCsp(a), comparableCsp(b))
  assert.notEqual(comparableCsp(a), comparableCsp("default-src 'none'; script-src 'self' https://cdn.example"))
  assert.equal(metaCsp('<meta http-equiv="Content-Security-Policy" content="default-src \'none\'">'), "default-src 'none'")
  assert.equal(metaCsp('<html></html>'), null)
})

test('PNG sizes are read from the header', () => {
  const header = Buffer.alloc(24)
  header.writeUInt32BE(0x89504e47, 0)
  header.writeUInt32BE(192, 16)
  header.writeUInt32BE(512, 20)
  assert.deepEqual(pngSize(header), [192, 512])
  assert.equal(pngSize(Buffer.from('GIF89a')), null)
})
