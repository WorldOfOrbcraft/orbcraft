// Serves a built site on 127.0.0.1 as Vercel would serve it with the site's own vercel.json (routeVercel): the
// Brotli copies with Content-Encoding to clients that accept them, the cache headers, the single-page fallback.
// Six sites each wrote a scripts/serve.ts that copied these rules by hand, and so tested the copy rather than the
// file they deploy. Node only.

import {createReadStream, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join, normalize, resolve, sep} from 'node:path'
import {routeVercel, type VercelConfig} from './vercel'

/** Content types by extension, as Vercel sends them for the files a site builds. */
export const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8', '.geojson': 'application/geo+json', '.topojson': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.pbf': 'application/x-protobuf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.wat': 'text/plain; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.mp4': 'video/mp4', '.webm': 'video/webm',
}

export interface ServeVercelOptions {
  /** The built folder (the `outputDirectory`). */
  dir: string
  /** The vercel.json to apply; default none (files and 404 only). */
  config?: VercelConfig
  /** 0 (the default) for a free port. */
  port?: number
  /** Called for each request served, for logs or counts. */
  onRequest?: (path: string, status: number, file: string | null) => void
}
export interface ServedSite {origin: string; port: number; close(): Promise<void>}

/** Starts the server; resolves once it listens, with its origin and `close()`. */
export function serveVercel(options: ServeVercelOptions): Promise<ServedSite> {
  const root = resolve(options.dir)
  const config = options.config ?? {}
  const fileAt = (path: string): string | null => {
    const file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) return null
    try { return statSync(file).isFile() ? file : null } catch { return null }
  }
  const server = createServer((request, response) => {
    let path: string
    try { path = decodeURIComponent(new URL(request.url ?? '/', 'http://x').pathname) } catch { response.writeHead(400).end(); return }
    const url = new URL(request.url ?? '/', 'http://x')
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(request.headers)) if (typeof value === 'string') headers[key] = value
    const answer = routeVercel(config, {path, headers, query: Object.fromEntries(url.searchParams)}, at => fileAt(at) !== null)
    const file = answer.file ? fileAt(answer.file) : null
    options.onRequest?.(path, file ? answer.status : answer.location ? answer.status : 404, answer.file)
    if (answer.location && !file) {
      response.writeHead(answer.status >= 300 ? answer.status : 502, {location: answer.location, ...answer.headers}).end()
      return
    }
    if (!file) { response.writeHead(404, {'content-type': 'text/plain; charset=utf-8', ...answer.headers}).end('not found'); return }
    const out: Record<string, string | number> = {'content-type': CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', ...answer.headers}
    out['content-length'] = statSync(file).size
    response.writeHead(200, out)
    if (request.method === 'HEAD') response.end()
    else createReadStream(file).pipe(response)
  })
  return new Promise((done, failed) => {
    server.once('error', failed)
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      done({origin: `http://127.0.0.1:${port}`, port, close: () => new Promise(end => { server.close(() => end()); server.closeAllConnections?.() })})
    })
  })
}
