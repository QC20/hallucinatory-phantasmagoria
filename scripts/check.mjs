#!/usr/bin/env node
/*
 * Repository checks: the things a release can silently get wrong.
 *
 *   node scripts/check.mjs [directory]     (default: the project root)
 *
 * Run against the source tree in CI, and against dist/ after a build. No dependencies.
 *
 *   - every local file the page, manifest and service worker point at exists,
 *     and the icon sizes in the manifest are the real pixel sizes
 *   - every ES module import resolves, and the offline precache list is complete
 *   - the Content Security Policy is identical in index.html, _headers and vercel.json
 *   - nothing at runtime talks to a third-party host (the privacy promise)
 *   - the site URL is the same everywhere (canonical, Open Graph, sitemap, robots, JSON-LD)
 *   - the CHANGELOG knows the version in package.json
 */
import { readFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const dir = resolve(process.argv[2] || ROOT)
const isDist = dir !== ROOT

const problems = []
const notes = []
const fail = (message) => problems.push(message)
const read = (path) => readFile(join(dir, path), 'utf8')
const exists = (path) => existsSync(join(dir, path))

async function* walk(base) {
  for (const entry of await readdir(base, { withFileTypes: true })) {
    const path = join(base, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else yield path
  }
}

const isLocal = (ref) => ref && !/^([a-z][a-z0-9+.-]*:|\/\/|#|data:)/i.test(ref)
const clean = (ref) => ref.split('#')[0].split('?')[0]

/** Pull the policy out of <meta http-equiv="Content-Security-Policy" content="…">. */
export function metaCsp(html) {
  const tag = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]*)"/i)
  return tag ? tag[1] : null
}

/** Directives that only exist as headers (meta CSP cannot carry them) are dropped before comparing. */
export function comparableCsp(policy) {
  return policy
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d && !d.startsWith('frame-ancestors') && d !== 'upgrade-insecure-requests')
    .sort()
    .join('; ')
}

/** PNG width and height live at a fixed offset in the IHDR chunk. */
export function pngSize(buffer) {
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null
  return [buffer.readUInt32BE(16), buffer.readUInt32BE(20)]
}

async function checkRequiredFiles() {
  const required = ['index.html', '404.html', 'manifest.webmanifest', 'sw.js', 'robots.txt', 'sitemap.xml', '_headers', 'vercel.json', 'LICENSE', 'src/shaders/fragment.glsl', 'src/styles/style.css']
  for (const file of required) if (!exists(file)) fail(`missing required file: ${file}`)
}

async function checkHtmlReferences() {
  for (const page of ['index.html', '404.html']) {
    if (!exists(page)) continue
    const html = await read(page)
    for (const [, attr, ref] of html.matchAll(/\s(src|href)="([^"]*)"/g)) {
      if (!isLocal(ref)) continue
      if (!exists(clean(ref))) fail(`${page}: ${attr}="${ref}" does not exist`)
    }
    if (page === 'index.html') {
      const symbols = new Set([...html.matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]))
      for (const [, id] of html.matchAll(/<use href="#([^"]+)"/g)) if (!symbols.has(id)) fail(`index.html: <use href="#${id}"> has no <symbol>`)
      for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) if ([...html.matchAll(new RegExp(`\\sid="${id}"`, 'g'))].length > 1) fail(`index.html: duplicate id "${id}"`)
    }
  }
}

async function checkModules() {
  const base = 'src/javascript'
  for await (const path of walk(join(dir, base))) {
    if (extname(path) !== '.js') continue
    const text = await readFile(path, 'utf8')
    for (const [, spec] of text.matchAll(/(?:from|import)\s+['"]([^'"]+)['"]/g)) {
      if (!spec.startsWith('.')) {
        fail(`${relative(dir, path)}: bare import "${spec}" (the site has no bundler, so imports must be relative paths)`)
        continue
      }
      if (!existsSync(resolve(dirname(path), spec))) fail(`${relative(dir, path)}: cannot resolve import "${spec}"`)
    }
  }
}

async function checkPrecache() {
  const sw = await read('sw.js')
  const list = sw.match(/const PRECACHE = \[([\s\S]*?)\]/)
  if (!list) return fail('sw.js: no PRECACHE list found')
  const entries = [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  for (const entry of entries) if (entry !== './' && !exists(entry)) fail(`sw.js: precache entry "${entry}" does not exist`)
  const must = ['index.html', 'manifest.webmanifest', 'src/styles/style.css', 'src/shaders/fragment.glsl']
  for await (const path of walk(join(dir, 'src/javascript'))) if (extname(path) === '.js') must.push(relative(dir, path))
  for (const file of must) if (!entries.includes(file)) fail(`sw.js: "${file}" is needed offline but missing from PRECACHE`)
  if (isDist && /const VERSION = 'dev'/.test(sw)) fail("sw.js: VERSION is still 'dev' in a build (run npm run build)")
}

async function checkManifest() {
  let manifest
  try {
    manifest = JSON.parse(await read('manifest.webmanifest'))
  } catch (err) {
    return fail(`manifest.webmanifest: ${err.message}`)
  }
  for (const key of ['name', 'short_name', 'start_url', 'display', 'icons', 'background_color', 'theme_color']) if (!manifest[key]) fail(`manifest: missing "${key}"`)
  let hasMaskable = false
  let has192 = false
  let has512 = false
  for (const icon of manifest.icons || []) {
    if (!exists(icon.src)) {
      fail(`manifest: icon ${icon.src} does not exist`)
      continue
    }
    if (icon.purpose === 'maskable') hasMaskable = true
    if (icon.sizes === '192x192') has192 = true
    if (icon.sizes === '512x512') has512 = true
    if (icon.type === 'image/png') {
      const size = pngSize(await readFile(join(dir, icon.src)))
      if (!size || `${size[0]}x${size[1]}` !== icon.sizes) fail(`manifest: ${icon.src} is ${size ? size.join('x') : 'not a PNG'}, manifest says ${icon.sizes}`)
    }
  }
  if (!has192 || !has512) fail('manifest: needs 192x192 and 512x512 PNG icons to be installable')
  if (!hasMaskable) fail('manifest: needs a maskable icon')
}

async function checkCsp() {
  const html = metaCsp(await read('index.html'))
  if (!html) return fail('index.html: no Content-Security-Policy <meta>')
  const reference = comparableCsp(html)
  const headers = (await read('_headers')).match(/^\s*Content-Security-Policy:\s*(.+)$/m)
  if (!headers) fail('_headers: no Content-Security-Policy')
  else if (comparableCsp(headers[1]) !== reference) fail('_headers: Content-Security-Policy differs from the <meta> in index.html')
  try {
    const vercel = JSON.parse(await read('vercel.json'))
    const entry = vercel.headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy')
    if (!entry) fail('vercel.json: no Content-Security-Policy')
    else if (comparableCsp(entry.value) !== reference) fail('vercel.json: Content-Security-Policy differs from the <meta> in index.html')
  } catch (err) {
    fail(`vercel.json: ${err.message}`)
  }
  if (/unsafe-inline|unsafe-eval|\*/.test(reference.replace(/'self'/g, ''))) fail('Content-Security-Policy allows unsafe-inline, unsafe-eval or a wildcard')
}

async function checkNoThirdParties() {
  const allowed = new Set(['github.com', 'qc20.github.io'])
  const files = []
  for await (const path of walk(join(dir, 'src'))) if (['.js', '.css', '.glsl'].includes(extname(path))) files.push(path)
  files.push(join(dir, 'sw.js'))
  for (const path of files) {
    const text = await readFile(path, 'utf8')
    for (const [url] of text.matchAll(/https?:\/\/[^\s'"`)>]+/g)) {
      const host = new URL(url).hostname
      if (!allowed.has(host) && !(isDist && host === new URL(await siteUrl()).hostname)) fail(`${relative(dir, path)}: references ${host}, but the site must not depend on third-party hosts`)
    }
  }
}

let cachedSiteUrl
async function siteUrl() {
  if (cachedSiteUrl) return cachedSiteUrl
  if (isDist) {
    const canonical = (await read('index.html')).match(/<link rel="canonical" href="([^"]+)"/)
    cachedSiteUrl = canonical ? canonical[1] : ''
  } else {
    cachedSiteUrl = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')).homepage
  }
  return cachedSiteUrl
}

async function checkSiteUrl() {
  const base = await siteUrl()
  if (!base || !base.endsWith('/')) return fail(`site URL "${base}" must end with a slash`)
  const html = await read('index.html')
  const absolute = [
    ...[...html.matchAll(/<(?:link|meta)\s[^>]*?(?:href|content)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]),
    ...[...html.matchAll(/"(?:url|image)":\s*"(https?:\/\/[^"]+)"/g)].map((m) => m[1]),
  ].filter((url) => !/github\.com|opensource\.org|schema\.org/.test(url))
  for (const url of absolute) if (!url.startsWith(base)) fail(`index.html: ${url} is not under the site URL ${base}`)
  if (!html.includes(`<link rel="canonical" href="${base}">`)) fail(`index.html: canonical link must be ${base}`)
  if (!html.includes(`<meta property="og:url" content="${base}">`)) fail(`index.html: og:url must be ${base}`)
  const sitemap = await read('sitemap.xml')
  for (const [, loc] of sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)) if (!loc.startsWith(base)) fail(`sitemap.xml: ${loc} is not under ${base}`)
  const robots = await read('robots.txt')
  const listed = robots.match(/^Sitemap:\s*(\S+)/m)
  if (!listed || listed[1] !== `${base}sitemap.xml`) fail(`robots.txt: Sitemap must be ${base}sitemap.xml`)
  const notFound = await read('404.html')
  for (const [, url] of notFound.matchAll(/(?:href)="(https?:\/\/[^"]+)"/g)) if (!url.startsWith(base)) fail(`404.html: ${url} is not under ${base}`)
}

async function checkChangelog() {
  if (isDist || !exists('CHANGELOG.md')) return
  const pkg = JSON.parse(await read('package.json'))
  const log = await read('CHANGELOG.md')
  if (!new RegExp(`^## \\[${pkg.version.replace(/\./g, '\\.')}\\]`, 'm').test(log)) fail(`CHANGELOG.md has no entry for version ${pkg.version}`)
}

async function budget() {
  let js = 0
  let total = 0
  for await (const path of walk(dir)) {
    if (path.includes('/.git/') || path.includes('/node_modules/')) continue
    const { size } = await stat(path)
    if (path.includes('/src/javascript/')) js += size
    if (/\/(src|assets)\//.test(path) || /\/index\.html$/.test(path)) total += size
  }
  notes.push(`JavaScript ${(js / 1024).toFixed(1)} KiB, runtime payload ${(total / 1024).toFixed(0)} KiB`)
  if (js > 150 * 1024) fail(`JavaScript is ${(js / 1024).toFixed(0)} KiB, over the 150 KiB budget`)
}

async function main() {
  const steps = [checkRequiredFiles, checkHtmlReferences, checkModules, checkPrecache, checkManifest, checkCsp, checkNoThirdParties, checkSiteUrl, checkChangelog, budget]
  for (const step of steps) {
    const before = problems.length
    try {
      await step()
    } catch (err) {
      fail(`${step.name}: ${err.message}`)
    }
    console.log(`${problems.length === before ? '✓' : '✗'} ${step.name.replace(/^check/, '').replace(/([A-Z])/g, ' $1').trim().toLowerCase() || step.name}`)
  }
  for (const note of notes) console.log(`  ${note}`)
  if (problems.length) {
    console.error(`\n${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}`)
    process.exit(1)
  }
  console.log('\nAll checks passed.')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
