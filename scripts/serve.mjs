#!/usr/bin/env node
/*
 * A tiny static file server for local development and release checks.
 *
 *   node scripts/serve.mjs [directory] [--port 8000] [--host 127.0.0.1]
 *
 * Why not `python3 -m http.server`? Because this one answers with the same
 * security headers production uses (read from `_headers`), so a Content
 * Security Policy mistake shows up on your machine instead of on your users'.
 * It also serves 404.html with a real 404 status and the right MIME types for
 * .glsl and .webmanifest. No dependencies.
 */
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
}

/** Parse the global (`/*`) block of a Netlify / Cloudflare Pages `_headers` file. */
export function parseHeaders(text) {
  const headers = {}
  let inGlobalBlock = false
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue
    if (!/^\s/.test(raw)) {
      inGlobalBlock = raw.trim() === '/*'
      continue
    }
    if (!inGlobalBlock) continue
    const colon = raw.indexOf(':')
    if (colon > 0) headers[raw.slice(0, colon).trim()] = raw.slice(colon + 1).trim()
  }
  return headers
}

/**
 * Headers that are right for production but wrong for a plain-http local server:
 * `upgrade-insecure-requests` would make the browser fetch every file over https,
 * and HSTS would pin localhost to https.
 */
export function forLocalHttp(headers) {
  const out = { ...headers }
  delete out['Strict-Transport-Security']
  if (out['Content-Security-Policy']) {
    out['Content-Security-Policy'] = out['Content-Security-Policy']
      .split(';')
      .map((directive) => directive.trim())
      .filter((directive) => directive && directive !== 'upgrade-insecure-requests')
      .join('; ')
  }
  return out
}

export function createStaticServer(root, { cache = 'no-cache' } = {}) {
  root = resolve(root)
  const headersFile = join(root, '_headers')
  const baseHeaders = existsSync(headersFile) ? forLocalHttp(parseHeaders(readFileSync(headersFile, 'utf8'))) : {}

  return createServer(async (req, res) => {
    const send = (status, body, type = 'text/plain; charset=utf-8', extra = {}) => {
      res.writeHead(status, { ...baseHeaders, 'Content-Type': type, 'Cache-Control': cache, ...extra })
      res.end(req.method === 'HEAD' ? undefined : body)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed', undefined, { Allow: 'GET, HEAD' })

    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    } catch {
      return send(400, 'Bad request')
    }
    const target = normalize(join(root, pathname))
    if (target !== root && !target.startsWith(root + sep)) return send(403, 'Forbidden')

    try {
      let file = target
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
      send(200, await readFile(file), MIME[extname(file)] || 'application/octet-stream')
    } catch {
      const notFound = join(root, '404.html')
      if (existsSync(notFound)) return send(404, await readFile(notFound), MIME['.html'])
      send(404, 'Not found')
    }
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name, fallback) => {
    const i = args.indexOf(`--${name}`)
    return i >= 0 ? args[i + 1] : fallback
  }
  const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
  const root = resolve(positional[0] || fileURLToPath(new URL('..', import.meta.url)))
  const port = Number(option('port', process.env.PORT || 8000))
  const host = option('host', '127.0.0.1')
  createStaticServer(root).listen(port, host, () => {
    console.log(`Serving ${root}\n  http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/`)
  })
}
