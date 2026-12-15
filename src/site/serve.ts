// Serves a built site on 127.0.0.1 as Vercel would serve it with the site's own vercel.json (routeVercel): the
// Brotli copies with Content-Encoding to clients that accept them, the cache headers, the single-page fallback.
// Six sites each wrote a scripts/serve.ts that copied these rules by hand, and so tested the copy rather than the
// file they deploy. Node only.
//
// 0.23.0 (audit group 16): the one local static server of the library. `serveSite` is the server; a router decides
// what each request gets. `vercelRouter(config)` routes by vercel.json, `staticRouter()` serves a folder as it is
// (orbcraft-phone-perf's former server: single-page fallback, `.br`/`.gz` copies beside files, the precompressed
// layout of ./bundler/layout, `no-store`). One content-type table for both. Extension point: pass your own router.
//
// 0.24.0 (docs/site-0240.md): `encoding: 'actual'` (the default) sends a `Content-Encoding` only with a file that is
// stored so (a Brotli copy of the precompressed layout, a `.br`/`.gz` sibling, gzip bytes): a plain build served by a
// vercel.json whose rules say `br` gets its files as they are, so a check runs straight after `vite build`.
// `compress` compresses on the fly at a chosen Brotli quality (3 is what Vercel's CDN does, 11 what precompression
// stores), what stellaris, arda and azeroth kept their own servers for.

import {closeSync, createReadStream, openSync, readFileSync, readSync, statSync} from 'node:fs'
import {createServer} from 'node:http'
import {extname, join, normalize, resolve, sep} from 'node:path'
import {acceptsEncoding, BROTLI_SUFFIX, findPrecompressed, findSibling} from '../bundler/layout'
import {compressSync} from '../bundler/size'
import {portProblem} from './ports'
import {startsAsGzip} from '../data/gzip'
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

/**
 * 0.24.0: compression on the fly of what a route sends without a `Content-Encoding`, as a CDN does. A number is the
 * Brotli quality (gzip off). Brotli goes to a client that accepts it, else gzip when a level is given, else the bytes
 * as they are. Each file is compressed once per quality (kept in memory while it is unchanged).
 */
export interface OnTheFlyCompression {
  /** Brotli quality 0–11; false for none. Default 3, Vercel's own (its bytes match quality 3 for every probed file). */
  br?: number | false
  /** Gzip level 0–9 for clients without Brotli; default false (sent as they are). */
  gzip?: number | false
  /** Which responses to compress, by content type and file; default `COMPRESSIBLE_TYPES` (text, scripts, JSON, XML, SVG). */
  types?: (contentType: string, file: string) => boolean
}
/** Content types a CDN compresses by default: text, scripts, JSON, GeoJSON, XML and SVG (not images, fonts, `.bin` or WebAssembly). */
export const COMPRESSIBLE_TYPES = /^(?:text\/|application\/(?:javascript|json|geo\+json|xml|manifest\+json)|image\/svg\+xml)/
/** How a server treats the `Content-Encoding` a route asks for (0.24.0): see ServeSiteOptions.encoding. */
export type ServeEncoding = 'actual' | 'declared'

export interface ServeSiteOptions {
  /** The built folder (the `outputDirectory`). */
  dir: string
  route: SiteRouter
  /** 0 (the default) for a free port that browsers accept (`portProblem`: not 6669 and the like, not a range Windows keeps back). */
  port?: number
  /** Called for each request served, for logs or counts. */
  onRequest?: (path: string, status: number, file: string | null) => void
  /**
   * 0.24.0: `actual` (the default) sends a route's `Content-Encoding` only with a file stored that way (`br`: a file
   * in a `<dir>-br` folder or named `.br`; `gzip`: bytes that start as gzip) and leaves it off otherwise, so a plain
   * build is served as it is. `declared` sends what the route says whatever the file is (the behaviour before 0.24.0).
   */
  encoding?: ServeEncoding
  /** 0.24.0: called when `actual` leaves off a `Content-Encoding` the route gave (once per path). */
  onUndeclared?: (path: string, encoding: string, file: string) => void
  /** 0.24.0: compress on the fly (see OnTheFlyCompression); a number is the Brotli quality. Default none. */
  compress?: number | OnTheFlyCompression
}
export interface ServedSite {origin: string; port: number; close(): Promise<void>}

/** The content type of a file name by its extension (`CONTENT_TYPES`, else `application/octet-stream`). */
export function contentTypeOf(name: string): string {
  return CONTENT_TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * 0.24.0: whether a file of the build is stored in `encoding`: `br` by its place (a `<dir>-br` folder of the
 * precompressed layout, or a `.br` name; Brotli has no magic number), `gzip` by its first bytes (`head`).
 */
export function storedAs(path: string, encoding: string, head: () => Uint8Array | null): boolean {
  const url = path.split(sep).join('/')
  if (encoding === 'br') return /\.br$/i.test(url) || url.split('/').slice(0, -1).some(part => part.endsWith(BROTLI_SUFFIX))
  if (encoding === 'gzip') return /\.gz$/i.test(url) || startsAsGzip(head() ?? new Uint8Array(0))
  return false
}

/** The first `bytes` bytes of a file (fewer for a shorter one), or null when it cannot be read or is shorter than `min`. */
export function fileHead(file: string, bytes = 3, min = bytes): Uint8Array | null {
  let fd: number | undefined
  try {
    fd = openSync(file, 'r')
    const head = new Uint8Array(bytes), read = readSync(fd, head, 0, bytes, 0)
    return read >= min ? head.subarray(0, read) : null
  } catch { return null } finally { if (fd !== undefined) closeSync(fd) }
}

function compression(option: ServeSiteOptions['compress']): Required<OnTheFlyCompression> | null {
  if (option === undefined) return null
  const settings = typeof option === 'number' ? {br: option} : option
  const out = {br: settings.br ?? 3, gzip: settings.gzip ?? false, types: settings.types ?? ((type: string) => COMPRESSIBLE_TYPES.test(type))}
  if (out.br !== false && !(Number.isInteger(out.br) && out.br >= 0 && out.br <= 11)) throw new RangeError(`serveSite: Brotli quality ${out.br} is not an integer from 0 to 11`)
  if (out.gzip !== false && !(Number.isInteger(out.gzip) && out.gzip >= 0 && out.gzip <= 9)) throw new RangeError(`serveSite: gzip level ${out.gzip} is not an integer from 0 to 9`)
  return out
}

/** Starts a server for a folder that answers each request as `route` decides; resolves once it listens. */
export function serveSite(options: ServeSiteOptions): Promise<ServedSite> {
  const root = resolve(options.dir)
  const compress = compression(options.compress), honest = (options.encoding ?? 'actual') === 'actual'
  const encoded = new Map<string, Uint8Array>(), undeclared = new Set<string>()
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
    const declared = out['content-encoding']
    if (honest && typeof declared === 'string' && !storedAs(file.slice(root.length), declared.trim().toLowerCase(), () => fileHead(file, 3, 0))) {
      delete out['content-encoding']
      if (!undeclared.has(path)) {undeclared.add(path); options.onUndeclared?.(path, declared, answer.file!)}
    }
    const stat = statSync(file)
    let body: Uint8Array | null = null
    if (compress && out['content-encoding'] === undefined && answer.status === 200 && compress.types(String(out['content-type']), file)) {
      const accept = headers['accept-encoding']
      const coding = compress.br !== false && acceptsEncoding(accept, 'br') ? 'br' : compress.gzip !== false && acceptsEncoding(accept, 'gzip') ? 'gzip' : null
      if (coding) {
        const level = (coding === 'br' ? compress.br : compress.gzip) as number, key = `${file}\0${stat.mtimeMs}\0${stat.size}\0${coding}${level}`
        body = encoded.get(key) ?? null
        if (!body) encoded.set(key, body = compressSync(readFileSync(file), {encoding: coding, level}))
        out['content-encoding'] = coding
        out.vary = 'accept-encoding'
      } else if (compress.br !== false || compress.gzip !== false) out.vary = 'accept-encoding'
    }
    out['content-length'] = body ? body.length : stat.size
    response.writeHead(answer.status, out)
    if (request.method === 'HEAD') response.end()
    else if (body) response.end(body)
    else createReadStream(file).pipe(response)
  })
  const listen = (port: number) => new Promise<void>((done, failed) => { server.once('error', failed); server.listen(port, '127.0.0.1', () => { server.off('error', failed); done() }) })
  const close = () => new Promise<void>(end => { server.close(() => end()); server.closeAllConnections?.() })
  const start = async (): Promise<ServedSite> => {
    // 0.26.0: a free port is one that browsers accept (not ERR_UNSAFE_PORT's 6669 ...) and Windows keeps no range over.
    const asked = options.port ?? 0
    let port = asked
    for (let attempt = 0; ; attempt++) {
      await listen(asked)
      const address = server.address()
      port = typeof address === 'object' && address ? address.port : 0
      if (asked !== 0 || !portProblem(port)) break
      if (attempt >= 49) { await close(); throw new Error(`serveSite: no port that browsers accept in 50 tries (the last was ${port}: ${portProblem(port)})`) }
      await new Promise<void>(end => server.close(() => end()))
    }
    return {origin: `http://127.0.0.1:${port}`, port, close}
  }
  return start()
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

/** What every server of the site kit takes besides its folder and its rules. */
export type ServeCommonOptions = Pick<ServeSiteOptions, 'port' | 'onRequest' | 'encoding' | 'onUndeclared' | 'compress'>

export interface ServeVercelOptions extends ServeCommonOptions {
  /** The built folder (the `outputDirectory`). */
  dir: string
  /** The vercel.json to apply; default none (files and 404 only). */
  config?: VercelConfig
}

/**
 * Serves a build as Vercel would with `config`; resolves once it listens, with its origin and `close()`. 0.24.0: a
 * build not yet precompressed is served as it is (`encoding: 'actual'`), and `compress: 3` adds Vercel's own Brotli.
 */
export function serveVercel(options: ServeVercelOptions): Promise<ServedSite> {
  const {dir, config, ...rest} = options
  return serveSite({...rest, dir, route: vercelRouter(config)})
}

export interface ServeStaticOptions extends StaticRouterOptions, ServeCommonOptions {}
/**
 * Serves a folder as it is (see staticRouter); the server orbcraft-phone-perf and tools/perf measure builds with.
 * 0.24.0: `compress: 3` (or 11) compresses on the fly what has no stored copy.
 */
export function serveStatic(dir: string, options: ServeStaticOptions = {}): Promise<ServedSite> {
  const {fallback, cacheControl, ...rest} = options
  return serveSite({...rest, dir, route: staticRouter({fallback, cacheControl})})
}
