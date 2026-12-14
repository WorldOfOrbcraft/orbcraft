// Serves a built site on 127.0.0.1 as Vercel would serve it with the site's own vercel.json (routeVercel): the
// Brotli copies with Content-Encoding to clients that accept them, the cache headers, the single-page fallback.
// Six sites each wrote a scripts/serve.ts that copied these rules by hand, and so tested the copy rather than the
// file they deploy. Node only.
//
// 0.23.0 (audit group 16): the one local static server of the library. `serveSite` is the server; a router decides
// what each request gets. `vercelRouter(config)` routes by vercel.json, `staticRouter()` serves a folder as it is
// (orbcraft-phone-perf's former server: single-page fallback, `.br`/`.gz` copies beside files, the precompressed
// layout of ./bundler/layout, `no-store`). One content-type table for both. Extension point: pass your own router.

import {createReadStream, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join, normalize, resolve, sep} from 'node:path'
import {acceptsEncoding, findPrecompressed, findSibling} from '../bundler/layout'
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

/** What a router answers for one request. */
export interface SiteRoute {
  status: number
  /** The file to send, as a URL path of the folder, or null. */
  file: string | null
  /** Response headers, lower-case names. */
  headers: Record<string, string>
  /** A redirect or external rewrite target, sent when there is no file. */
  location?: string
  /** The URL path whose extension names the content type when `file` is a compressed copy (`a.js` for `a.js.br`). */
  typeOf?: string
}
export interface SiteRequest {path: string; headers: Record<string, string>; query: Record<string, string>}
/** Decides what a request gets; `exists` takes URL paths of the folder and says whether a file is there. */
export type SiteRouter = (request: SiteRequest, exists: (path: string) => boolean) => SiteRoute

export interface ServeSiteOptions {
  /** The built folder (the `outputDirectory`). */
  dir: string
  route: SiteRouter
  /** 0 (the default) for a free port. */
  port?: number
  /** Called for each request served, for logs or counts. */
  onRequest?: (path: string, status: number, file: string | null) => void
}
export interface ServedSite {origin: string; port: number; close(): Promise<void>}

/** The content type of a file name by its extension (`CONTENT_TYPES`, else `application/octet-stream`). */
export function contentTypeOf(name: string): string {
  return CONTENT_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'
}

/** Starts a server for a folder that answers each request as `route` decides; resolves once it listens. */
export function serveSite(options: ServeSiteOptions): Promise<ServedSite> {
  const root = resolve(options.dir)
  const fileAt = (path: string): string | null => {
    const file = normalize(join(root, path))
    if (file !== root && !file.startsWith(root + sep)) return null
    try { return statSync(file).isFile() ? file : null } catch { return null }
  }
  const exists = (path: string) => fileAt(path) !== null
  const server = createServer((request, response) => {
    let path: string, url: URL
    try { url = new URL(request.url ?? '/', 'http://x'); path = decodeURIComponent(url.pathname) } catch { response.writeHead(400).end(); return }
    const headers: Record<string, string> = {}
    for (const [key, value] of Object.entries(request.headers)) if (typeof value === 'string') headers[key] = value
    const answer = options.route({path, headers, query: Object.fromEntries(url.searchParams)}, exists)
    const file = answer.file ? fileAt(answer.file) : null
    options.onRequest?.(path, file ? answer.status : answer.location ? answer.status : 404, answer.file)
    if (answer.location && !file) {
      response.writeHead(answer.status >= 300 ? answer.status : 502, {location: answer.location, ...answer.headers}).end()
      return
    }
    if (!file) { response.writeHead(answer.status >= 400 ? answer.status : 404, {'content-type': 'text/plain; charset=utf-8', ...answer.headers}).end('not found'); return }
    const out: Record<string, string | number> = {'content-type': contentTypeOf(answer.typeOf ?? file), ...answer.headers}
    out['content-length'] = statSync(file).size
    response.writeHead(answer.status, out)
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

/** Routes by a vercel.json (routeVercel): what `serveVercel` serves with. */
export function vercelRouter(config: VercelConfig = {}): SiteRouter {
  return (request, exists) => routeVercel(config, request, exists)
}

export interface StaticRouterOptions {
  /** A path without an extension falls back to `path.html`, `path/index.html`, then `/index.html`. Default true. */
  fallback?: boolean
  /** `Cache-Control` of every answer; default `no-store` (a measurement never reads a cache). False for none. */
  cacheControl?: string | false
}
/**
 * Serves a folder as it is: a file with a `.br` or `.gz` copy beside it is sent compressed to a client that accepts
 * that; a path in a folder that precompressAssets() moved (`/assets/a.js` in `assets-br/`, `assets-identity/`) is
 * sent from the Brotli copy to a client that accepts Brotli, as built otherwise; a path without an extension falls
 * back to the page.
 */
export function staticRouter(options: StaticRouterOptions = {}): SiteRouter {
  const fallback = options.fallback ?? true, cache = options.cacheControl ?? 'no-store'
  return (request, exists) => {
    const headers: Record<string, string> = {vary: 'accept-encoding'}
    if (cache) headers['cache-control'] = cache
    // A path that climbs out of the folder (`/..%2f..`) is refused before any fallback reads it (serveVercel instead
    // answers it as Vercel does: no such file, so the rules decide).
    let depth = 0
    for (const part of request.path.split(/[\\/]/)) if ((depth += part === '..' ? -1 : part && part !== '.' ? 1 : 0) < 0) return {status: 403, file: null, headers}
    const accept = request.headers['accept-encoding'], br = acceptsEncoding(accept, 'br')
    if (exists(request.path)) {
      const copy = findSibling(request.path, {br, gzip: acceptsEncoding(accept, 'gzip')}, exists)
      if (!copy) return {status: 200, file: request.path, headers}
      return {status: 200, file: copy.path, headers: {...headers, 'content-encoding': copy.encoding!}, typeOf: request.path}
    }
    const moved = findPrecompressed(request.path, br, exists)
    if (moved) return {status: 200, file: moved.path, headers: moved.encoding ? {...headers, 'content-encoding': moved.encoding} : headers}
    if (fallback && !extname(request.path)) {
      const base = request.path.replace(/\/+$/, '')
      const page = [...base ? [base + '.html', base + '/index.html'] : [], '/index.html'].find(exists)
      if (page) return {status: 200, file: page, headers}
    }
    return {status: 404, file: null, headers}
  }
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

/** Serves a build as Vercel would with `config`; resolves once it listens, with its origin and `close()`. */
export function serveVercel(options: ServeVercelOptions): Promise<ServedSite> {
  return serveSite({dir: options.dir, port: options.port, onRequest: options.onRequest, route: vercelRouter(options.config)})
}

export interface ServeStaticOptions extends StaticRouterOptions {
  /** 0 (the default) for a free port. */
  port?: number
  onRequest?: (path: string, status: number, file: string | null) => void
}
/** Serves a folder as it is (see staticRouter); the server orbcraft-phone-perf and tools/perf measure builds with. */
export function serveStatic(dir: string, options: ServeStaticOptions = {}): Promise<ServedSite> {
  return serveSite({dir, port: options.port, onRequest: options.onRequest, route: staticRouter(options)})
}
