#!/usr/bin/env node
/*
 * Release packaging: copies exactly the files a visitor needs into dist/ and
 * stamps the few values that depend on where the site is deployed.
 *
 *   node scripts/build.mjs [--url https://example.com/path/] [--out dist]
 *
 * The site has no bundler and needs none: it is plain files, and the source
 * tree runs as it is. This step only
 *   1. leaves out development files (tests, scripts, CI, docs),
 *   2. rewrites the canonical site URL (the one in package.json "homepage")
 *      to the one you deploy to, in every page, manifest, sitemap and robots.txt,
 *   3. stamps the service worker with a build id so a deploy retires the old
 *      offline cache, and the sitemap with today's date.
 *
 * The URL can also come from the SITE_URL environment variable. No dependencies.
 */
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const TEXT = new Set(['.html', '.xml', '.txt', '.json', '.webmanifest', '.js', '.css', '.svg', '.glsl'])

// What ships. Everything else in the repository is for development.
export const SHIPPED_FILES = ['index.html', '404.html', 'manifest.webmanifest', 'sw.js', 'robots.txt', 'sitemap.xml', '_headers', 'vercel.json', '.nojekyll', 'LICENSE']
export const SHIPPED_DIRS = ['src', 'assets']

export function normaliseSiteUrl(value) {
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error(`The site URL must be https (got ${url.protocol}//${url.host})`)
  }
  url.search = ''
  url.hash = ''
  return url.href.endsWith('/') ? url.href : `${url.href}/`
}

/** Replace the development URL with the deployment URL. Pure, so it is easy to test. */
export function retarget(text, from, to) {
  return from === to ? text : text.split(from).join(to)
}

export function stampServiceWorker(text, buildId) {
  if (!/const VERSION = '[^']*'/.test(text)) throw new Error("sw.js has no `const VERSION = '…'` line to stamp")
  return text.replace(/const VERSION = '[^']*'/, `const VERSION = '${buildId}'`)
}

export function stampSitemap(text, isoDate) {
  return text.replace(/<lastmod>[^<]*<\/lastmod>/g, `<lastmod>${isoDate}</lastmod>`)
}

function gitSha() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7)
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return 'local'
  }
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* walk(path)
    else yield path
  }
}

export async function build({ url, out = 'dist' } = {}) {
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const source = normaliseSiteUrl(pkg.homepage)
  const target = normaliseSiteUrl(url || process.env.SITE_URL || pkg.homepage)
  const buildId = `${pkg.version}-${gitSha()}`
  const outDir = resolve(ROOT, out)
  if (relative(ROOT, outDir).startsWith('..') || outDir === ROOT) throw new Error('The output directory must be inside the project and not the project itself')

  await rm(outDir, { recursive: true, force: true })
  await mkdir(outDir, { recursive: true })
  for (const file of SHIPPED_FILES) await cp(join(ROOT, file), join(outDir, file))
  for (const dir of SHIPPED_DIRS) await cp(join(ROOT, dir), join(outDir, dir), { recursive: true })

  const today = new Date().toISOString().slice(0, 10)
  let files = 0
  let bytes = 0
  for await (const path of walk(outDir)) {
    files++
    bytes += (await stat(path)).size
    if (!TEXT.has(extname(path)) && !path.endsWith('_headers')) continue
    const before = await readFile(path, 'utf8')
    let text = retarget(before, source, target)
    if (path.endsWith('sw.js')) text = stampServiceWorker(text, buildId)
    if (path.endsWith('sitemap.xml')) text = stampSitemap(text, today)
    if (text !== before) await writeFile(path, text)
  }
  return { outDir, target, buildId, files, bytes }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name) => {
    const i = args.indexOf(`--${name}`)
    return i >= 0 ? args[i + 1] : undefined
  }
  try {
    const result = await build({ url: option('url'), out: option('out') })
    console.log(`Built ${result.files} files (${(result.bytes / 1024).toFixed(0)} KiB) into ${relative(process.cwd(), result.outDir) || '.'}`)
    console.log(`  site URL  ${result.target}`)
    console.log(`  build id  ${result.buildId}`)
  } catch (err) {
    console.error(`Build failed: ${err.message}`)
    process.exit(1)
  }
}
