// The first-screen size budget (0.18.0): what a phone downloads before the first screen can draw, measured on the
// built output, against a budget. Sites wrote this five ways (index.html tags with or without their static imports,
// Vite's manifest, an inline preload table, precompressed or recompressed sizes); here it is one function with those
// as options, a checker (`first-screen`) and `orbcraft-site size`.
//
// The first screen is what ./bundler's firstScreenGuard guards at build time: the entry chunks and every chunk they
// import statically, never what import() loads. The guard fails a build that moves a lazily loaded module into that
// set; this budget reports a set that grew past it (0.25.0: a warning, which fails nothing; `overBudget: 'error'` makes
// it fail as before). Node only.
//
// Extension points: `include` names chunks a page always loads at once (a route chunk), `extra` adds files from the
// site's own data (an inline preload table), and the budget is per kind and per file.

import {existsSync, readdirSync, readFileSync, statSync} from 'node:fs'
import {join} from 'node:path'
import {listFiles} from '../bundler/files'
import {precompressedPathOf, precompressedPaths, type PrecompressedSide} from '../bundler/layout'
import {compressedSize} from '../bundler/size'
import {startsAsGzip} from '../data/gzip'
import {COMPRESSIBLE_TYPES, contentTypeOf} from './serve'
import type {SiteIssue} from './vercel'

export type FirstScreenKind = 'js' | 'css' | 'html'
export interface FirstScreenBudget {total?: number; js?: number; css?: number; html?: number; /** Any one file. */ file?: number
  /** 0.24.0: the data files of `FirstScreenOptions.data` (and the route's preloaded data), in all; not part of `total`. */
  data?: number}
export interface FirstScreenOptions {
  /**
   * How the first screen is found: `manifest` (Vite's `.vite/manifest.json`, written with `build.manifest: true`:
   * entries and their `imports`, with their `css`), `html` (the page's script, modulepreload and stylesheet tags, and
   * the static imports of those scripts, read from the files), or `auto` (the default: the manifest when there is one).
   */
  from?: 'auto' | 'manifest' | 'html'
  /** The page, as a URL path of the output; default `/index.html`. */
  html?: string
  /** Default `/.vite/manifest.json`. */
  manifest?: string
  /**
   * Chunks the page always loads with the first screen although import() loads them (the map route of a site whose
   * map is its first screen): by manifest key, chunk name or file, or a pattern of any of them. HTML also recognises exact
   * names in Name-HASH.js / Name.js (8-character Vite hash). Unmatched selectors fail. Static imports
   * come too.
   */
  include?: readonly (string | RegExp)[]
  /**
   * 0.19.0: the route whose preloads count (a URL path, `/`): read from the table ./bundler's routePreload writes
   * (`preloads`); its modules and stylesheets come with the first screen, as the inline script starts them.
   */
  route?: string
  /** The route preload table; default `/.vite/route-preload.json`. */
  preloads?: string
  /** More URL paths from the site's own data (an inline preload table); their static imports come too. */
  extra?: (context: {dist: string; html: string | null}) => Iterable<string>
  /**
   * 0.24.0: data the first screen fetches, reported apart from the scripts and styles (`report.data`, not in `total`):
   * URL paths of the output, or patterns of them (`/\/data\/stars.*\.bin$/`). With `route`, the data the route
   * preloads comes too. A path that is not in the output is a warning; a pattern that matches nothing an error.
   */
  data?: readonly (string | RegExp)[]
  /** Kinds counted; default js and css. `html` counts the page itself. */
  kinds?: readonly FirstScreenKind[]
  /**
   * Sizes as sent: `br` (the default; a precompressed `<folder>-br` copy when there is one, as Vercel sends it,
   * else Brotli 11), `gzip` (level 9) or `raw`.
   */
  encoding?: 'br' | 'gzip' | 'raw'
  /** Folders moved by precompression (`/assets` → `/assets-br`, `/assets-identity`); default `['/assets']`. */
  precompressed?: readonly string[]
  /**
   * Bytes in `encoding`: a total, or per kind and per file. Default none (0.25.0; before, `FIRST_SCREEN_BUDGET`, 160 KiB
   * in all): the sizes are reported and nothing is compared.
   */
  budget?: number | FirstScreenBudget
  /**
   * 0.25.0: the severity of a size over its budget. `warning` (the default) reports it and leaves `ok` alone; `error`
   * fails the report, the `first-screen` checker and `orbcraft-site size`, as every budget did before 0.25.0.
   */
  overBudget?: 'warning' | 'error'
}
export interface FirstScreenFile {path: string; kind: FirstScreenKind; raw: number; size: number}
/** 0.24.0: a data file of the first screen, sized as it is sent (see measureFirstScreen). */
export interface FirstScreenDataFile {path: string; raw: number; size: number; /** How it is sent: a stored copy, compressed by the host, or as it is. */ sent: 'precompressed' | 'stored-gzip' | 'host' | 'raw'}
export interface FirstScreenReport {
  from: 'manifest' | 'html'
  encoding: 'br' | 'gzip' | 'raw'
  files: FirstScreenFile[]
  total: number
  byKind: Record<FirstScreenKind, number>
  budget: FirstScreenBudget
  /** 0.24.0: the data files (`data`, the route's preloaded data), apart from `total`. */
  data: FirstScreenDataFile[]
  dataTotal: number
  issues: SiteIssue[]
  ok: boolean
}

/** The sites' common first-screen budget, 160 KiB; the default `budget` before 0.25.0 (`budget: FIRST_SCREEN_BUDGET` for it). */
export const FIRST_SCREEN_BUDGET = 160 * 1024
const kindOf = (path: string): FirstScreenKind | null => /\.m?js$/i.test(path) ? 'js' : /\.css$/i.test(path) ? 'css' : /\.html?$/i.test(path) ? 'html' : null
const clean = (url: string) => url.split(/[?#]/)[0]

/** The URL paths a page's tags load at once: module scripts, scripts, modulepreloads and stylesheets, in order. */
export function htmlFirstScreen(html: string, base = '/'): string[] {
  const out: string[] = []
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/gi)) {
    const attr = (name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
    const value = (name: string) => {const m = attr(name); return m ? m[1] ?? m[2] ?? m[3] : undefined}
    let url: string | undefined
    if (/^<script/i.test(tag)) url = value('src')
    else if (/^(?:modulepreload|stylesheet)$/i.test(value('rel') ?? '')) url = value('href')
    if (url && !/^(?:[a-z]+:)?\/\//i.test(url) && !url.startsWith('data:')) out.push(resolveUrl(base, clean(url)))
  }
  return out
}
/** A URL relative to the file at `from` (or a folder ending in `/`), as a URL path. */
function resolveUrl(from: string, url: string): string {
  if (url.startsWith('/')) return url
  return new URL(url, `http://x${from.startsWith('/') ? from : '/' + from}`).pathname
}
/** The relative specifiers of a script's static imports and re-exports (not import()). */
export function staticImports(code: string): string[] {
  const out: string[] = []
  for (const m of code.matchAll(/\b(?:import|export)\s*(?:[^'"`();=]*?\bfrom\s*)?["']([^"']+)["']/g)) if (/^\.{0,2}\//.test(m[1])) out.push(m[1])
  return out
}

interface Manifest {[key: string]: {file: string; name?: string; src?: string; isEntry?: boolean; imports?: string[]; css?: string[]}}

/** Measures the first screen of a built site; see FirstScreenOptions. The output is only read. */
export function measureFirstScreen(dist: string, options: FirstScreenOptions = {}): FirstScreenReport {
  const folders = (options.precompressed ?? ['/assets']).map(f => '/' + f.replace(/^\/+|\/+$/g, ''))
  const at = (path: string, side: PrecompressedSide) => {
    for (const folder of folders) {
      const copy = precompressedPathOf(folder, path, side)
      if (copy && existsSync(join(dist, copy.slice(1)))) return join(dist, copy.slice(1))
    }
    return null
  }
  /** The file of a URL path: as it is, else its precompressed identity copy. */
  const fileOf = (path: string) => {const plain = join(dist, path.slice(1)); return existsSync(plain) ? plain : at(path, 'identity')}
  const htmlPath = options.html ?? '/index.html'
  const htmlFile = fileOf(htmlPath)
  const html = htmlFile ? readFileSync(htmlFile, 'utf8') : null
  const manifestFile = join(dist, (options.manifest ?? '/.vite/manifest.json').slice(1))
  const from = options.from === 'html' || (options.from !== 'manifest' && !existsSync(manifestFile)) ? 'html' : 'manifest'
  const issues: SiteIssue[] = []
  const wanted = new Set<string>(), dataWanted = new Set<string>()
  const include = options.include ?? []
  const selectors = include.map(p => typeof p === 'string' ? p : new RegExp(p.source, p.flags.replace(/[gy]/g, '')))
  const matched = new Set<number>()
  const matches = (...names: (string | undefined)[]) => {
    let found = false
    selectors.forEach((p, i) => {
      if (names.some(n => n !== undefined && (typeof p === 'string' ? n === p : p.test(n)))) {
        matched.add(i)
        found = true
      }
    })
    return found
  }

  if (from === 'manifest') {
    let manifest: Manifest = {}
    try { manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) } catch (error) {
      issues.push({checker: 'first-screen', severity: 'error', file: options.manifest ?? '/.vite/manifest.json', message: `cannot be read: ${(error as Error).message}`})
    }
    const seen = new Set<string>()
    const walk = (key: string) => {
      if (seen.has(key)) return
      seen.add(key)
      const chunk = manifest[key]
      if (!chunk) return
      wanted.add('/' + chunk.file)
      for (const css of chunk.css ?? []) wanted.add('/' + css)
      for (const next of chunk.imports ?? []) walk(next)
    }
    for (const [key, chunk] of Object.entries(manifest)) if (matches(key, chunk.name, chunk.file, chunk.src) || chunk.isEntry) walk(key)
  } else {
    if (html === null) issues.push({checker: 'first-screen', severity: 'error', file: htmlPath, message: 'the page is missing: build first'})
    else for (const url of htmlFirstScreen(html, htmlPath)) wanted.add(url)
    if (include.length) for (const folder of folders) {
      // Chunks named by `include`: their files in the output, by file name.
      for (const dir of [join(dist, folder.slice(1)), join(dist, precompressedPaths(folder).identity.slice(1))]) if (existsSync(dir)) {
        for (const entry of readdirSync(dir, {withFileTypes: true})) {
          if (!entry.isFile() || !kindOf(entry.name)) continue
          const name = entry.name
          const path = folder + '/' + name
          const stem = name.replace(/\.(?:m?js|css)$/i, '')
          if (matches(name, path, stem, stem.replace(/-[\w-]{8}$/, ''))) wanted.add(path)
        }
      }
    }
  }
  include.forEach((selector, i) => {
    if (!matched.has(i)) issues.push({checker: 'first-screen', severity: 'error',
      message: 'unmatched firstScreen.include: ' + String(selector) + ' (' + from + ')'})
  })
  if (options.route !== undefined) {
    const table = options.preloads ?? '/.vite/route-preload.json'
    let rows: {test: string; modules?: string[]; styles?: string[]}[] | null = null
    try { rows = JSON.parse(readFileSync(join(dist, table.slice(1)), 'utf8')) } catch (error) {
      issues.push({checker: 'first-screen', severity: 'error', file: table, message: `route ${options.route}: the preload table cannot be read (${(error as Error).message}); build with ./bundler's routePreload`})
    }
    const row = rows?.find(each => new RegExp(each.test).test(options.route!)) as {modules?: string[]; styles?: string[]; data?: string[]} | undefined
    if (rows && !row) issues.push({checker: 'first-screen', severity: 'warning', file: table, message: `no preload row matches ${options.route}`})
    for (const url of [...row?.modules ?? [], ...row?.styles ?? []]) wanted.add(clean(url))
    for (const url of row?.data ?? []) if (!/^(?:[a-z]+:)?\/\//i.test(url)) dataWanted.add(clean(url))
  }
  for (const url of options.extra?.({dist, html}) ?? []) wanted.add(url.startsWith('/') ? clean(url) : '/' + clean(url))
  // The static imports of every script, read from the files (the manifest lists them already; the html way does not).
  const queue = [...wanted]
  for (let path; (path = queue.pop()) !== undefined;) {
    if (kindOf(path) !== 'js') continue
    const file = fileOf(path)
    if (!file) continue
    for (const spec of staticImports(readFileSync(file, 'utf8'))) {
      const next = resolveUrl(path, spec)
      if (!wanted.has(next)) {wanted.add(next); queue.push(next)}
    }
  }
  if (html !== null && (options.kinds ?? ['js', 'css']).includes('html')) wanted.add(htmlPath)
  if (options.data?.length) {
    // Patterns are tested on the URL paths of the output, a precompressed copy standing for the file it copies.
    let output: string[] | null = null
    const urls = () => output ??= [...new Set(listFiles(dist).map(path => {
      const url = '/' + path
      for (const folder of folders) {
        const sides = precompressedPaths(folder)
        for (const side of [sides.br, sides.identity]) if (url.startsWith(side + '/')) return folder + url.slice(side.length)
      }
      return url
    }))]
    for (const want of options.data) {
      if (typeof want === 'string') { dataWanted.add(want.startsWith('/') ? clean(want) : '/' + clean(want)); continue }
      const pattern = new RegExp(want.source, want.flags.replace(/[gy]/g, ''))
      const found = urls().filter(url => pattern.test(url))
      if (!found.length) issues.push({checker: 'first-screen', severity: 'error', message: `unmatched firstScreen.data: ${String(want)}`})
      for (const url of found) dataWanted.add(url)
    }
  }

  const encoding = options.encoding ?? 'br'
  const kinds = new Set(options.kinds ?? ['js', 'css'])
  const files: FirstScreenFile[] = []
  const byKind: Record<FirstScreenKind, number> = {js: 0, css: 0, html: 0}
  let total = 0
  for (const path of [...wanted].sort()) {
    const kind = kindOf(path)
    if (!kind || !kinds.has(kind)) continue
    const file = fileOf(path)
    if (!file) {issues.push({checker: 'first-screen', severity: 'warning', file: path, message: 'loaded by the first screen but not in the output'}); continue}
    const raw = statSync(file).size
    let size = raw
    if (encoding === 'br') {
      const br = at(path, 'br')
      size = br ? statSync(br).size : compressedSize(readFileSync(file), {encoding: 'br'})
    } else if (encoding === 'gzip') size = compressedSize(readFileSync(file), {encoding: 'gzip'})
    files.push({path, kind, raw, size})
    byKind[kind] += size
    total += size
  }
  // Data as sent: the Brotli copy of the precompressed layout; a fallback stored gzip; else compressed as the host
  // compresses (text, JSON, SVG: `COMPRESSIBLE_TYPES`) or as it is (`.bin` and other binary data is sent raw).
  const data: FirstScreenDataFile[] = []
  let dataTotal = 0
  for (const path of [...dataWanted].sort()) {
    const file = fileOf(path)
    if (!file) { issues.push({checker: 'first-screen', severity: 'warning', file: path, message: 'first-screen data not in the output'}); continue }
    const raw = statSync(file).size, br = encoding === 'br' ? at(path, 'br') : null
    const bytes = br ? null : readFileSync(file)
    const row: FirstScreenDataFile = br ? {path, raw, size: statSync(br).size, sent: 'precompressed'}
      : startsAsGzip(bytes!.subarray(0, 3)) ? {path, raw, size: raw, sent: 'stored-gzip'}
      : encoding !== 'raw' && COMPRESSIBLE_TYPES.test(contentTypeOf(path)) ? {path, raw, size: compressedSize(bytes!, {encoding}), sent: 'host'}
      : {path, raw, size: raw, sent: 'raw'}
    data.push(row)
    dataTotal += row.size
  }
  const budget: FirstScreenBudget = typeof options.budget === 'number' ? {total: options.budget} : options.budget ?? {}
  const over = options.overBudget ?? 'warning'
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KiB`
  if (budget.total !== undefined && total > budget.total) issues.push({checker: 'first-screen', severity: over, message: `first screen ${kb(total)} ${encoding} > budget ${kb(budget.total)}`})
  for (const kind of ['js', 'css', 'html'] as const) {
    const limit = budget[kind]
    if (limit !== undefined && byKind[kind] > limit) issues.push({checker: 'first-screen', severity: over, message: `first-screen ${kind} ${kb(byKind[kind])} ${encoding} > budget ${kb(limit)}`})
  }
  if (budget.data !== undefined && dataTotal > budget.data) issues.push({checker: 'first-screen', severity: over, message: `first-screen data ${kb(dataTotal)} > budget ${kb(budget.data)}`})
  if (budget.file !== undefined) for (const f of files) if (f.size > budget.file) issues.push({checker: 'first-screen', severity: over, file: f.path, message: `${kb(f.size)} ${encoding} > budget per file ${kb(budget.file)}`})
  if (!files.length && !issues.length) issues.push({checker: 'first-screen', severity: 'error', message: `no first-screen files found (${from})`})
  return {from, encoding, files, total, byKind, budget, data, dataTotal, issues, ok: !issues.some(i => i.severity === 'error')}
}
