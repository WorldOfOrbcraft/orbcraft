// vercel.json for a static site built by Vite: written from a few options, read back the way Vercel reads it, and
// checked against the built files. Node only (the `./site` entry); nothing here reaches a browser bundle.
//
// Twenty sites each wrote a scripts/vercel-json.ts (or vercel-config.ts) around vercelBrotliRoutes() with the same
// four parts: the Brotli rewrites of the precompressed folders, a year's immutable cache for hashed files, no-cache
// for the rest, and the single-page fallback to /index.html, keeping /data out of it. They differed in the mistakes:
// a rule given twice (hyborian), a fallback that also answers for a missing /data file with the page, extensions
// compressed but not routed (#105). `vercelSiteConfig()` writes the four parts from one description; `routeVercel()`
// answers a request as Vercel would from any vercel.json, which `lintVercelConfig()` and `serveVercel()` (./serve)
// use, so a site tests the very file it deploys.

import {ACCEPTS_BROTLI, PRECOMPRESS_EXTENSIONS, vercelBrotliRoutes} from '../bundler/precompress'
import {startsAsGzip} from '../data/gzip'
import {precompressedPathOf, precompressedPaths} from '../bundler/layout'

export interface VercelHas {type: 'header' | 'query' | 'cookie' | 'host'; key?: string; value?: string}
export interface VercelRewrite {source: string; destination: string; has?: VercelHas[]; missing?: VercelHas[]}
export interface VercelRedirect extends VercelRewrite {permanent?: boolean; statusCode?: number}
export interface VercelHeaderRule {source: string; has?: VercelHas[]; missing?: VercelHas[]; headers: {key: string; value: string}[]}
/** The parts of vercel.json that this module writes and reads; other keys are kept as they are. */
export interface VercelConfig {
  $schema?: string
  framework?: string | null
  buildCommand?: string
  installCommand?: string
  outputDirectory?: string
  cleanUrls?: boolean
  trailingSlash?: boolean
  rewrites?: VercelRewrite[]
  redirects?: VercelRedirect[]
  headers?: VercelHeaderRule[]
  [key: string]: unknown
}

/** A folder of the build whose files precompressAssets() moved to `<path>-br` and `<path>-identity`. */
export interface PrecompressedFolder {
  /** URL path, such as `/assets` or `/content`. */
  path: string
  /**
   * Whether every file name carries a content hash (Vite's `/assets`): then they are cached for a year, immutable;
   * otherwise `no-cache`. Default true for `/assets`, false for any other folder.
   */
  hashed?: boolean
  /**
   * 0.24.0: the folder's `Cache-Control` in place of the one `hashed` chooses (`public, max-age=0, must-revalidate`,
   * `public, max-age=3600`). A hashed folder given one that is not immutable is no longer left out of the no-cache rule.
   */
  cacheControl?: string
}

/** 0.24.0: a data folder with a `Cache-Control` of its own (default `no-cache`). */
export interface DataFolder {path: string; cacheControl?: string}

export interface VercelSiteOptions {
  buildCommand?: string
  /** Default `bun install --frozen-lockfile`. */
  installCommand?: string
  /** Default `dist`. */
  outputDirectory?: string
  /** Default `vite`; null leaves Vercel to detect it. */
  framework?: string | null
  /** Folders precompressed with precompressAssets(); default `[{path: '/assets'}]`. An empty list for none. */
  precompressed?: readonly (string | PrecompressedFolder)[]
  /**
   * The extensions compressed, without the dot: pass the same list to precompressAssets({extensions}) (or use
   * precompressSite(), which reads it from here). Default `PRECOMPRESS_EXTENSIONS` (scripts, stylesheets, JSON, …);
   * add `PRECOMPRESS_DATA_EXTENSIONS` for `.bin`, `.pbf` and `.wasm` (#105).
   */
  extensions?: readonly string[]
  /**
   * 0.20.0 (#177): extensions whose fallback copy precompression stores gzip-compressed and the rules send with
   * `Content-Encoding: gzip` (precompressAssets and vercelBrotliRoutes `gzipFallback`): binary data such as `bin`, so
   * that the upload holds no uncompressed copy. A subset of `extensions`. Default none.
   */
  gzipFallback?: readonly string[]
  /** 0.24.0: precompressAssets `others` for every precompressed folder: `error` fails on a file it would not compress. */
  others?: 'keep' | 'error'
  /** Other folders of hashed files, served as they are and cached immutable (`/fonts`). */
  hashed?: readonly string[]
  /**
   * Folders of data files fetched by the page (default `['/data']`): `no-cache`, and never answered by the
   * single-page fallback, so a missing file is a 404 rather than the page's HTML with status 200. 0.24.0: a folder
   * may carry its own `cacheControl` (`{path: '/data', cacheControl: 'public, max-age=3600'}`); a folder that is also
   * in `precompressed` gets one set of rules (its Brotli rules with that cache), not two (open-worlds #5).
   */
  data?: readonly (string | DataFolder)[]
  /**
   * The single-page fallback to `/index.html`: true (the default) for every path outside the folders above;
   * a list of route patterns (`/entries/:id`, `/(en|zh)/(.*)`) for those only; false for none.
   */
  spa?: boolean | readonly string[]
  /** The page the fallback serves; default `/index.html`. */
  page?: string
  /** Placed after the generated rewrites (Vercel takes the first that matches) and headers (later ones win). */
  rewrites?: readonly VercelRewrite[]
  headers?: readonly VercelHeaderRule[]
  redirects?: readonly VercelRedirect[]
  /** Any other keys of vercel.json, written as given. */
  extra?: Record<string, unknown>
}

export const VERCEL_SCHEMA = 'https://openapi.vercel.sh/vercel.json'
export const IMMUTABLE = 'public, max-age=31536000, immutable'
export const NO_CACHE = 'no-cache'

const trim = (path: string) => '/' + path.replace(/^\/+|\/+$/g, '')
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The precompressed folders of the options, normalised. */
export function precompressedFolders(options: Pick<VercelSiteOptions, 'precompressed'>): (Required<Omit<PrecompressedFolder, 'cacheControl'>> & Pick<PrecompressedFolder, 'cacheControl'>)[] {
  return (options.precompressed ?? ['/assets']).map(folder => {
    const {path, hashed, cacheControl} = typeof folder === 'string' ? {path: folder, hashed: undefined, cacheControl: undefined} : folder
    const at = trim(path)
    return {path: at, hashed: hashed ?? at === '/assets', ...(cacheControl ? {cacheControl} : {})}
  })
}
/** 0.24.0: the data folders of the options, normalised (default `/data`, `no-cache`). */
export function dataFolders(options: Pick<VercelSiteOptions, 'data'>): Required<DataFolder>[] {
  return (options.data ?? ['/data']).map(folder => typeof folder === 'string' ? {path: trim(folder), cacheControl: NO_CACHE} : {path: trim(folder.path), cacheControl: folder.cacheControl ?? NO_CACHE})
}

/**
 * vercel.json for a static single-page site whose build precompressAssets() compressed: the Brotli rewrites of each
 * precompressed folder (vercelBrotliRoutes), `immutable` for hashed folders only, `no-cache` for everything else
 * (the page, data, unhashed folders), and the single-page fallback, which leaves the folders alone.
 *
 * ```ts
 * // site.config.mjs (orbcraft-site vercel writes it, orbcraft-site check compares it)
 * export default defineSite({vercel: {buildCommand: 'bun run build && orbcraft-site precompress',
 *   precompressed: ['/assets', {path: '/content', hashed: false}], extensions: [...PRECOMPRESS_EXTENSIONS, 'bin']}})
 * ```
 */
export function vercelSiteConfig(options: VercelSiteOptions = {}): VercelConfig {
  const folders = precompressedFolders(options)
  const extensions = options.extensions ?? PRECOMPRESS_EXTENSIONS
  const hashed = (options.hashed ?? []).map(trim)
  const dataList = dataFolders(options)
  const data = dataList.map(folder => folder.path)
  const page = options.page ?? '/index.html'
  const rewrites: VercelRewrite[] = [], headers: VercelHeaderRule[] = []
  // A folder both precompressed and data: one set of rules, with the data folder's cache unless the folder names one.
  const cacheOf = (folder: ReturnType<typeof precompressedFolders>[number]) => folder.cacheControl
    ?? dataList.find(each => each.path === folder.path)?.cacheControl ?? (folder.hashed ? IMMUTABLE : NO_CACHE)
  for (const folder of folders) {
    const routes = vercelBrotliRoutes({path: folder.path, extensions, cacheControl: cacheOf(folder), gzipFallback: options.gzipFallback})
    rewrites.push(...routes.rewrites)
    headers.push(...routes.headers)
  }
  for (const path of hashed) headers.push({source: `${path}/(.*)`, headers: [{key: 'Cache-Control', value: IMMUTABLE}]})
  for (const folder of dataList) if (!folders.some(each => each.path === folder.path)) headers.push({source: `${folder.path}/(.*)`, headers: [{key: 'Cache-Control', value: folder.cacheControl}]})
  // Everything not under a folder with a cache of its own gets no-cache: the page at every route, unhashed folders.
  const own = [...folders.filter(folder => cacheOf(folder) !== NO_CACHE).map(folder => folder.path), ...hashed,
    ...dataList.filter(folder => folder.cacheControl !== NO_CACHE && !folders.some(each => each.path === folder.path)).map(folder => folder.path)]
  headers.push({source: own.length ? `/((?!${own.map(path => escapeRegExp(path.slice(1)) + '/').join('|')}).*)` : '/(.*)', headers: [{key: 'Cache-Control', value: NO_CACHE}]})
  rewrites.push(...(options.rewrites ?? []))
  headers.push(...(options.headers ?? []))
  const spa = options.spa ?? true
  if (spa === true) {
    const kept = [...new Set([...folders.flatMap(folder => {const copies = precompressedPaths(folder.path); return [folder.path, copies.br, copies.identity]}), ...hashed, ...data])]
    rewrites.push({source: kept.length ? `/((?!${kept.map(path => escapeRegExp(path.slice(1)) + '/').join('|')}).*)` : '/(.*)', destination: page})
  } else if (spa) for (const source of spa) rewrites.push({source, destination: page})
  const config: VercelConfig = {$schema: VERCEL_SCHEMA}
  if (options.framework !== null) config.framework = options.framework ?? 'vite'
  config.installCommand = options.installCommand ?? 'bun install --frozen-lockfile'
  if (options.buildCommand) config.buildCommand = options.buildCommand
  config.outputDirectory = options.outputDirectory ?? 'dist'
  if (options.redirects?.length) config.redirects = [...options.redirects]
  config.rewrites = rewrites
  config.headers = headers
  return Object.assign(config, options.extra)
}

/** vercel.json as written: two-space JSON and a final newline, as the sites wrote it. */
export function formatVercelJson(config: VercelConfig): string {
  return JSON.stringify(config, null, 2) + '\n'
}

// ---------------------------------------------------------------------------------------------------------------
// Reading a source pattern as Vercel does (path-to-regexp 6): `:name`, `:name(regex)`, `:name*`, `:name+`, `:name?`,
// unnamed `(regex)` groups and literal text; case-insensitive, an optional trailing slash.

export interface CompiledSource {regex: RegExp; names: (string | number)[]}
const compiled = new Map<string, CompiledSource>()

/** Reads the regular expression in parentheses that starts at `start` (the `(`); returns it and the index after `)`. */
function group(source: string, start: number): [string, number] {
  let depth = 0, inClass = false
  for (let i = start; i < source.length; i++) {
    const char = source[i]
    if (char === '\\') { i++; continue }
    if (inClass) { if (char === ']') inClass = false; continue }
    if (char === '[') inClass = true
    else if (char === '(') depth++
    else if (char === ')' && --depth === 0) return [source.slice(start + 1, i), i + 1]
  }
  throw new SyntaxError(`vercel source ${JSON.stringify(source)}: unbalanced parenthesis`)
}

/** The regular expression of a vercel.json `source`, and the name (or number) of each capture, in order. */
export function compileVercelSource(source: string): CompiledSource {
  const known = compiled.get(source)
  if (known) return known
  let out = '', unnamed = 0
  const names: (string | number)[] = []
  for (let i = 0; i < source.length;) {
    const char = source[i]
    if (char === '\\') { out += escapeRegExp(source[i + 1] ?? ''); i += 2; continue }
    let name: string | number | null = null, pattern: string | null = null
    if (char === ':') {
      const match = /^[A-Za-z_][A-Za-z0-9_]*/.exec(source.slice(i + 1))
      if (!match) throw new SyntaxError(`vercel source ${JSON.stringify(source)}: a name must follow ':' at ${i}`)
      name = match[0]; i += 1 + name.length
      if (source[i] === '(') [pattern, i] = group(source, i)
    } else if (char === '(') {
      name = unnamed++;
      [pattern, i] = group(source, i)
    } else { out += escapeRegExp(char); i++; continue }
    const modifier = source[i] === '*' || source[i] === '+' || source[i] === '?' ? source[i++] : ''
    // Nested groups of the user's regex must not capture, so that captures are counted as names are.
    const body = (pattern ?? '[^\\/#\\?]+?').replace(/\((?!\?)/g, '(?:').replace(/\\\(\?:/g, '\\(')
    names.push(name)
    // A segment prefix `/` goes with an optional or repeated parameter.
    const prefixed = modifier && out.endsWith('/')
    if (prefixed) out = out.slice(0, -1)
    const slash = prefixed ? '\\/' : ''
    if (modifier === '?') out += `(?:${slash}(${body}))?`
    else if (modifier === '*') out += `(?:${slash}((?:${body})(?:\\/(?:${body}))*))?`
    else if (modifier === '+') out += `${slash}((?:${body})(?:\\/(?:${body}))*)`
    else out += `(${body})`
  }
  const result = {regex: new RegExp(`^${out}(?:\\/)?$`, 'i'), names}
  compiled.set(source, result)
  return result
}

/** The parameters of `path` under `source` (named and numbered), or null when it does not match. */
export function matchVercelSource(source: string, path: string): Record<string, string> | null {
  const {regex, names} = compileVercelSource(source)
  const match = regex.exec(path)
  if (!match) return null
  const params: Record<string, string> = {}
  names.forEach((name, index) => { params[String(name)] = match[index + 1] ?? '' })
  return params
}

export interface VercelRequest {
  path: string
  /** Request headers by lower-case name. */
  headers?: Record<string, string | undefined>
  query?: Record<string, string | undefined>
}
function satisfied(conditions: VercelHas[] | undefined, request: VercelRequest, present: boolean): boolean {
  if (!conditions) return true
  return conditions.every(condition => {
    let value: string | undefined
    if (condition.type === 'header') value = request.headers?.[String(condition.key).toLowerCase()]
    else if (condition.type === 'query') value = request.query?.[String(condition.key)]
    else if (condition.type === 'host') value = request.headers?.host
    else value = undefined
    const found = value !== undefined && (condition.value === undefined || new RegExp(`^(?:${condition.value})$`).test(value))
    return found === present
  })
}
function substitute(destination: string, params: Record<string, string>): string {
  return destination.replace(/:([A-Za-z_][A-Za-z0-9_]*)|\$(\d+)/g, (whole, name, number) => {
    if (name !== undefined) return name in params ? params[name] : whole
    const index = Number(number) - 1
    return String(index) in params ? params[String(index)] : whole
  })
}

export interface VercelResponse {
  status: number
  /** The file served, as a URL path of the output folder (`/assets-br/index-abc.js`), or null. */
  file: string | null
  /** The headers that the config's rules give, by lower-case name (a later rule wins). */
  headers: Record<string, string>
  /** Set for a redirect, or for a rewrite to another host. */
  location?: string
  /** The rewrite or redirect that answered, by index in its list. */
  rewrite?: number
  redirect?: number
  /** Set for a redirect that `cleanUrls` or `trailingSlash` makes, not a rule of `redirects` (0.18.0). */
  implicit?: 'cleanUrls' | 'trailingSlash'
}

/**
 * The redirects `cleanUrls` and `trailingSlash` add, before those of `redirects` (0.18.0), as Vercel's routing
 * utilities write them: with `cleanUrls`, `/a/index.html` and `/a/index` go to `/a` and `/a.html` to `/a`; with
 * `trailingSlash: true` a path whose last segment has no dot gains a slash and a file path loses one; with `false`
 * every path but `/` loses its slash. Status 308. Null when none applies.
 */
export function implicitRedirect(config: Pick<VercelConfig, 'cleanUrls' | 'trailingSlash'>, path: string): {location: string; kind: 'cleanUrls' | 'trailingSlash'} | null {
  const slash = config.trailingSlash === true
  if (config.cleanUrls) {
    const index = /^\/(?:(.+)\/)?index(?:\.html)?\/?$/.exec(path)
    if (index) return {location: index[1] ? `/${index[1]}${slash ? '/' : ''}` : '/', kind: 'cleanUrls'}
    const html = /^\/(.+)\.html\/?$/.exec(path)
    if (html) return {location: `/${html[1]}${slash ? '/' : ''}`, kind: 'cleanUrls'}
  }
  if (slash) {
    if (/^\/(?:[^/]+\/)*[^/.]+$/.test(path)) return {location: `${path}/`, kind: 'trailingSlash'}
    if (/^\/(?:[^/]+\/)*[^/]+\.\w+\/$/.test(path)) return {location: path.slice(0, -1), kind: 'trailingSlash'}
  } else if (config.trailingSlash === false && path.length > 1 && path.endsWith('/')) return {location: path.replace(/\/+$/, '') || '/', kind: 'trailingSlash'}
  return null
}

/** The files that may answer a path, in order: the path itself, `<path>.html` with `cleanUrls`, then `<path>/index.html`. */
function candidates(config: Pick<VercelConfig, 'cleanUrls'>, path: string): string[] {
  const base = path.replace(/\/+$/, '')
  const out = path.endsWith('/') ? [] : [path]
  if (config.cleanUrls && base) out.push(`${base}.html`)
  out.push(`${base}/index.html`)
  return out
}

/**
 * How Vercel answers a request from a static output with this vercel.json: redirects first, then a file at the
 * path (`/` is `/index.html`), then the first rewrite whose source and conditions match (a rewrite never applies
 * where a file exists), else 404. `exists(path)` says whether the output has a file at a URL path. The headers are
 * those of every header rule that matches the requested path. Since 0.18.0 `cleanUrls` and `trailingSlash` are
 * modelled (`implicitRedirect`, before the rules of `redirects`), and a folder's `index.html` answers for it
 * (`/en/` and `/en` serve `/en/index.html`; with `cleanUrls`, `/about` serves `/about.html`).
 */
export function routeVercel(config: VercelConfig, request: VercelRequest, exists: (path: string) => boolean): VercelResponse {
  const path = request.path
  const headers: Record<string, string> = {}
  for (const rule of config.headers ?? []) {
    if (matchVercelSource(rule.source, path) && satisfied(rule.has, request, true) && satisfied(rule.missing, request, false)) {
      for (const {key, value} of rule.headers) headers[key.toLowerCase()] = value
    }
  }
  const implicit = config.cleanUrls || config.trailingSlash !== undefined ? implicitRedirect(config, path) : null
  if (implicit) return {status: 308, file: null, headers, location: implicit.location, implicit: implicit.kind}
  const redirects = config.redirects ?? []
  for (let index = 0; index < redirects.length; index++) {
    const rule = redirects[index], params = matchVercelSource(rule.source, path)
    if (params && satisfied(rule.has, request, true) && satisfied(rule.missing, request, false)) {
      return {status: rule.statusCode ?? (rule.permanent === false ? 307 : 308), file: null, headers, location: substitute(rule.destination, params), redirect: index}
    }
  }
  for (const file of candidates(config, path)) if (exists(file)) return {status: 200, file, headers}
  const rewrites = config.rewrites ?? []
  for (let index = 0; index < rewrites.length; index++) {
    const rule = rewrites[index], params = matchVercelSource(rule.source, path)
    if (!params || !satisfied(rule.has, request, true) || !satisfied(rule.missing, request, false)) continue
    const target = substitute(rule.destination, params)
    if (/^https?:\/\//.test(target)) return {status: 200, file: null, headers, location: target, rewrite: index}
    const file = target.split('?')[0]
    return exists(file) ? {status: 200, file, headers, rewrite: index} : {status: 404, file: null, headers, rewrite: index}
  }
  return {status: 404, file: null, headers}
}

// ---------------------------------------------------------------------------------------------------------------

export interface SiteIssue {
  /** The checker that found it. */
  checker: string
  severity: 'error' | 'warning'
  message: string
  /** The file it is about, relative to the site's root, when there is one. */
  file?: string
}

export interface LintVercelOptions {
  /**
   * The built files, as URL paths of the output folder (`/index.html`, `/assets-br/index-abc.js`); with them every
   * file is requested as a browser would, and each answer checked. Without, only the rules are checked.
   */
  files?: Iterable<string>
  /**
   * URL paths that must answer with the page (the routes of the app); default `/`. 0.24.0: or with a prerendered page
   * of their own (`/map.html` with `cleanUrls`, `/entry/x/index.html`), when the build has it.
   */
  routes?: readonly string[]
  /** Folders of data files that must never be answered with the page; default `['/data']`. */
  data?: readonly string[]
  /** A file name with a content hash; default: `-` or `.` and 8 or more letters, digits, `_` or `-` before the extension. */
  hashedName?: RegExp
  /**
   * 0.19.0 (#143): the folders whose Brotli copies the rules serve (`/assets`); default those the rewrites name (a
   * rewrite to `<dir>-br/:file`). A folder of the build with no copies yet (built, not precompressed) is one warning —
   * run `orbcraft-site precompress` — and its files are linted for everything but their encoding.
   */
  precompressed?: readonly string[]
  /**
   * 0.20.0 (#177): the first bytes of a built file (by URL path), to check that a fallback sent with
   * `Content-Encoding: gzip` is stored gzip-compressed and one sent without is not. Without it, a gzip fallback is
   * accepted on the rules' word.
   */
  head?: (path: string) => Uint8Array | null
}

/** How far a precompressed folder of a build is (0.19.0): copies of every file, of none, or of some. */
export type PrecompressState = 'precompressed' | 'plain' | 'partial' | 'absent'
/**
 * The state of each folder in a build's file list (URL paths): `precompressed` when its files are in `<dir>-br` and
 * `<dir>-identity` and none is left in `<dir>`, `plain` when they are only in `<dir>` (built, not precompressed),
 * `partial` when both, `absent` when neither. `compressed(path)` says which files of `<dir>` precompression moves (the
 * extensions the rules serve; default all): others (images, fonts) stay in `<dir>` and do not count.
 */
export function precompressState(files: Iterable<string>, folders: readonly string[], compressed: (path: string) => boolean = () => true): Record<string, PrecompressState> {
  const out: Record<string, PrecompressState> = {}
  const counts = folders.map(folder => ({folder: trim(folder), sides: precompressedPaths(trim(folder)), plain: 0, copies: 0}))
  for (const file of files) for (const count of counts) {
    if (file.startsWith(count.folder + '/')) { if (compressed(file)) count.plain++ }
    else if (file.startsWith(count.sides.br + '/') || file.startsWith(count.sides.identity + '/')) count.copies++
  }
  for (const {folder, plain, copies} of counts) out[folder] = copies ? plain ? 'partial' : 'precompressed' : plain ? 'plain' : 'absent'
  return out
}
/** The folders whose Brotli copies a configuration's rewrites serve (`<dir>/:file(…)` → `<dir>-br/:file`). */
export function brotliFolders(config: VercelConfig): string[] {
  const out = new Set<string>()
  for (const rewrite of config.rewrites ?? []) {
    const match = /^(\/.*?)\/:file\b/.exec(rewrite.source)
    if (match && rewrite.destination === `${precompressedPaths(match[1]).br}/:file`) out.add(match[1])
  }
  return [...out]
}
export const HASHED_NAME = /[-.][A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+$/

/**
 * Checks a vercel.json against the build, by asking routeVercel() what each request gets: rules given twice; the
 * app's routes answer with the page, uncached; each built file reached at its own URL (a file moved to
 * `<dir>-identity` that no rewrite brings back is a 404, the #105 trap), Brotli copies sent with
 * `Content-Encoding: br` only to clients that accept it; `immutable` only on file names with a hash; a missing data
 * file not answered with the page.
 */
export function lintVercelConfig(config: VercelConfig, options: LintVercelOptions = {}): SiteIssue[] {
  const issues: SiteIssue[] = []
  const add = (severity: SiteIssue['severity'], message: string) => issues.push({checker: 'vercel-json', severity, message, file: 'vercel.json'})
  for (const [list, name] of [[config.rewrites, 'rewrites'], [config.headers, 'headers'], [config.redirects, 'redirects']] as const) {
    const seen = new Map<string, number>()
    ;(list as unknown[] | undefined)?.forEach((rule, index) => {
      const key = JSON.stringify(rule)
      if (seen.has(key)) add('warning', `${name}[${index}] repeats ${name}[${seen.get(key)}] (${(rule as {source: string}).source})`)
      else seen.set(key, index)
    })
    for (const rule of (list ?? []) as {source: string}[]) {
      try { compileVercelSource(rule.source) } catch (error) { add('error', (error as Error).message) }
    }
  }
  if (issues.some(issue => issue.severity === 'error')) return issues
  const files = new Set(options.files ?? [])
  const exists = (path: string) => files.has(path)
  const hashedName = options.hashedName ?? HASHED_NAME
  const brotli = {'accept-encoding': 'gzip, deflate, br, zstd'}, plain = {'accept-encoding': 'gzip, deflate'}
  for (const route of options.routes ?? ['/']) {
    const path = route.split('?')[0]
    const answer = routeVercel(config, {path, headers: brotli}, each => each === '/index.html' || exists(each))
    // 0.24.0: a prerendered page of its own (`/map` → `/map.html` with cleanUrls, `/entry/x` → `/entry/x/index.html`) answers too.
    const own = answer.file !== null && answer.file !== '/index.html' && candidates(config, path).includes(answer.file) && /\.html$/.test(answer.file)
    if (answer.status !== 200 || (answer.file !== '/index.html' && !own)) add('error', `${route} does not answer with /index.html or a page of its own (${answer.status} ${answer.file ?? ''})`)
    if (/immutable/.test(answer.headers['cache-control'] ?? '')) add('error', `${route} (the page) is cached immutable`)
  }
  for (const folder of options.data ?? ['/data']) {
    const answer = routeVercel(config, {path: `${trim(folder)}/missing-file.json`, headers: brotli}, exists)
    if (answer.file === '/index.html') add('error', `a missing file under ${trim(folder)}/ is answered with the page: the fallback must leave ${trim(folder)}/ out`)
  }
  if (!files.size) return issues
  // Each file the browser asks for by its own name: files moved to <dir>-br/<dir>-identity are asked for at <dir>.
  const moved = new Map<string, string>()
  for (const file of files) {
    const match = /^(\/.+?)-(br|identity)(\/.+)$/.exec(file)
    if (!match) continue
    const sides = precompressedPaths(match[1])
    if (files.has((match[2] === 'br' ? sides.identity : sides.br) + match[3])) moved.set(match[1] + match[3], match[1])
  }
  const copies = [...new Set(moved.values())].flatMap(dir => {const sides = precompressedPaths(dir); return [sides.br + '/', sides.identity + '/']})
  const asked = new Set<string>(moved.keys())
  for (const file of files) if (!copies.some(prefix => file.startsWith(prefix))) asked.add(file)
  // Folders built but not yet precompressed: said once; their files' encoding is not linted (#143).
  // The files precompression moves: those a Brotli rewrite of the configuration serves.
  const brotliSources = (config.rewrites ?? []).filter(rewrite => /-br\/:file$/.test(rewrite.destination)).map(rewrite => rewrite.source)
  const state = precompressState(files, options.precompressed ?? brotliFolders(config), path => brotliSources.some(source => matchVercelSource(source, path) !== null))
  const unpacked = Object.keys(state).filter(folder => state[folder] === 'plain').map(folder => folder + '/')
  for (const folder of unpacked) add('warning', `${folder.slice(0, -1)} is not precompressed: run orbcraft-site precompress (or precompressSite) after the build; until then its Brotli rules are not checked`)
  for (const folder of Object.keys(state).filter(folder => state[folder] === 'partial')) {
    add('error', `${folder} is partly precompressed: files are both in ${folder} and in ${folder}-br/${folder}-identity (precompress a fresh build once)`)
  }
  // Per file, grouped by folder and kind, so that a build not yet precompressed is one issue, not hundreds.
  const groups = new Map<string, {message: string; paths: string[]}>()
  const fail = (path: string, kind: string, message: string) => {
    const folder = path.slice(0, path.indexOf('/', 1) + 1 || path.length)
    const key = folder + '\0' + kind
    const group = groups.get(key) ?? groups.set(key, {message, paths: []}).get(key)!
    group.paths.push(path)
  }
  for (const path of [...asked].sort()) {
    let withBr = routeVercel(config, {path, headers: brotli}, exists)
    let without = routeVercel(config, {path, headers: plain}, exists)
    // 0.24.0: with cleanUrls a page is asked for at its clean URL (`/map.html` redirects to `/map`, which serves it).
    if (withBr.implicit === 'cleanUrls' && withBr.location) {
      const at = withBr.location, clean = routeVercel(config, {path: at, headers: brotli}, exists)
      if (clean.file === path) { withBr = clean; without = routeVercel(config, {path: at, headers: plain}, exists) }
    }
    if (withBr.status !== 200) {
      fail(path, 'status', moved.has(path) ? `answer ${withBr.status}: moved by precompressAssets, but no rewrite serves the extension (pass the same extensions to both)` : `answer ${withBr.status}`)
      continue
    }
    if (moved.has(path)) {
      const dir = moved.get(path)!
      if (withBr.file !== precompressedPathOf(dir, path, 'br') || withBr.headers['content-encoding'] !== 'br') fail(path, 'br', `not served from ${dir}-br with Content-Encoding: br to a client that accepts Brotli`)
      const fallback = without.headers['content-encoding']
      if (without.file !== precompressedPathOf(dir, path, 'identity') || (fallback && fallback !== 'gzip')) fail(path, 'identity', `not served as built (from ${dir}-identity, without Content-Encoding or stored gzip) to a client without Brotli`)
      else if (options.head) {
        const head = options.head(without.file!), zipped = !!head && startsAsGzip(head)
        if (fallback === 'gzip' && !zipped) fail(path, 'gzip', `sent with Content-Encoding: gzip from ${dir}-identity, but not stored gzip-compressed (precompress with the same gzipFallback)`)
        if (!fallback && zipped && !/\.(?:gz|tgz)$/i.test(path)) fail(path, 'gzip', `stored gzip-compressed in ${dir}-identity, but sent without Content-Encoding (pass the same gzipFallback to the rules)`)
      }
    } else if (withBr.headers['content-encoding'] && !unpacked.some(prefix => path.startsWith(prefix))) {
      fail(path, 'encoding', `sent with Content-Encoding: ${withBr.headers['content-encoding']} but not compressed (is the build precompressed? run precompressSite / orbcraft-site precompress before checking)`)
    }
    const cache = withBr.headers['cache-control'] ?? ''
    if (/immutable/.test(cache) && !hashedName.test(path)) fail(path, 'immutable', 'cached immutable without a hash in the name')
    if (path.endsWith('.html') && /immutable|max-age=[1-9]/.test(cache)) fail(path, 'html', `a page, cached (${cache})`)
  }
  for (const {message, paths} of groups.values()) {
    const examples = paths.slice(0, 3).join(', ') + (paths.length > 3 ? ', …' : '')
    add('error', paths.length === 1 ? `${paths[0]}: ${message}` : `${paths.length} files: ${message} (${examples})`)
  }
  return issues
}

/** `ACCEPTS_BROTLI`, re-exported for tests of `has` conditions. */
export {ACCEPTS_BROTLI}
