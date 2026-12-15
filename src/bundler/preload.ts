// Route preloads (0.19.0, #132): a site whose pages are chunks loaded on demand waits, on a first visit, for the shell
// to download, parse and run before the page's chunk is even requested, and for the page's code before its data is.
// A small inline script in the built index.html can start them at once: it reads `location.pathname`, finds the route
// and adds `modulepreload` links for the route's chunks (and what they import, but not what the shell has already),
// `preload` links for their stylesheets and `preload as=fetch` for its data. teyvat-atlas wrote this in its
// vite.config.ts (about 40 lines); this is that as a plugin for Vite, with the table also written to a file
// (`.vite/route-preload.json`) that ./site's first-screen budget reads (`measureFirstScreen({route})`).
//
// Build time, Node; the inline script it writes is 344 bytes and the table. Extension points: a route names its
// chunks by name, by a pattern of the module id or by a function of the chunk; its data by URL or by a pattern of the
// emitted assets; `transform` may rewrite the table (another CDN, a data file per locale) before it is written.
//
// 0.24.0 (docs/site-0240.md): data may also be taken from Vite's public folder by a pattern (`{public: /\.json$/}`,
// nirn's outline under public/content), and a URL path given as it is is checked against the output (an emitted
// asset or a public file): a rename that leaves the table pointing at nothing is reported at build time (`checkData`).

import {listFiles} from './files'

/** The parts of an output chunk and asset this reads, as Rollup, Rolldown and Vite give them. */
interface OutputChunk {type: 'chunk'; fileName: string; name: string; isEntry: boolean; isDynamicEntry: boolean; facadeModuleId: string | null; imports: string[]; viteMetadata?: {importedCss?: Set<string>}}
interface OutputAsset {type: 'asset'; fileName: string; names?: string[]; name?: string}
type Bundle = Record<string, OutputChunk | OutputAsset | {type: string; fileName: string}>

export interface RoutePreload {
  /**
   * The URL path: a string matches it and the paths below it (`/names` matches `/names` and `/names/x`, not
   * `/namesake`); with `exact` only itself; `/` is always exact. A RegExp is tested on `location.pathname`.
   */
  path: string | RegExp
  exact?: boolean
  /**
   * The route's chunks: by chunk name (Vite names a lazily imported page after its file: `MapPage`), by a pattern of
   * the facade module's id, or a function of the chunk. Their static imports come with them; the entry and what it
   * imports statically are left out (the page loads them already).
   */
  chunks?: readonly (string | RegExp | ((chunk: OutputChunk) => boolean))[]
  /**
   * Data to fetch: URL paths as they are (`/content/outline.json`), a pattern of emitted asset file names (`/\.bin$/`),
   * or (0.24.0) `{public: pattern}`, a pattern of the paths of files in Vite's public folder (`content/outline.json`).
   * A route may mix them: its first screen's `.bin` assets and the outline under public/ (lands-between).
   */
  data?: readonly RoutePreloadData[]
}
/** One data entry of a route (see RoutePreload.data). */
export type RoutePreloadData = string | RegExp | {public: string | RegExp}

/** One row of the table: the route's test and URL paths of its modules, stylesheets and data. */
export interface RoutePreloadRow {
  /** A RegExp source tested on `location.pathname`. */
  test: string
  /** The route as written (its path, or the RegExp's source), for reports. */
  route: string
  modules: string[]
  styles: string[]
  data: string[]
}

export interface RoutePreloadOptions {
  routes: readonly RoutePreload[]
  /** Write the inline script into index.html (Vite). Default true. */
  inline?: boolean
  /** The table as JSON in the output, for budgets and tests; default `.vite/route-preload.json`; false for none. */
  manifest?: string | false
  /** The URL base of the output; default Vite's `base`, else `/`. */
  base?: string
  /** `crossorigin` of the data preloads, to match how the page fetches them; default `anonymous` (fetch()'s default). */
  crossOrigin?: 'anonymous' | 'use-credentials'
  /** Preload the chunks' stylesheets (`<link rel=preload as=style>`). Default true. */
  styles?: boolean
  /** A chunk name that matches no chunk fails the build (default true); false skips the route's chunk. */
  strict?: boolean
  /** Rewrites the table before it is written. */
  transform?: (rows: RoutePreloadRow[]) => RoutePreloadRow[]
  /**
   * 0.24.0: a data URL path given as it is (under `base`) that is neither an emitted asset nor a file of the public
   * folder: `warn` (the default) warns at build time, `error` fails the build, false does not look. A `{public}` pattern
   * that matches nothing is treated the same. Paths to another host (`https://…`) are not checked.
   */
  checkData?: 'warn' | 'error' | false
  /** 0.24.0: the public folder; default Vite's `publicDir` (none when Vite has it off). */
  publicDir?: string | false
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** The RegExp source of a route's path. */
export function routeTest(route: Pick<RoutePreload, 'path' | 'exact'>): string {
  if (route.path instanceof RegExp) return route.path.source
  const path = '/' + route.path.replace(/^\/+|\/+$/g, '')
  return path === '/' || route.exact ? `^${escape(path)}$` : `^${escape(path)}(?:/|$)`
}

/**
 * The preload table of a bundle (pure: the bundle is only read). Throws for a chunk name that matches nothing unless
 * `strict` is false.
 */
export function routePreloadTable(bundle: Bundle, options: RoutePreloadOptions & {publicFiles?: readonly string[]; onMissingData?: (message: string) => void}): RoutePreloadRow[] {
  const base = (options.base ?? '/').replace(/\/?$/, '/')
  const publicFiles = options.publicFiles ?? []
  const chunks = Object.values(bundle).filter((item): item is OutputChunk => item.type === 'chunk')
  const assets = Object.values(bundle).filter((item): item is OutputAsset => item.type === 'asset')
  const byFile = new Map(chunks.map(chunk => [chunk.fileName, chunk]))
  // What the page has already: the entries and their static imports.
  const loaded = new Set<string>()
  const load = (file: string) => {
    if (loaded.has(file)) return
    loaded.add(file)
    byFile.get(file)?.imports.forEach(load)
  }
  for (const chunk of chunks) if (chunk.isEntry) load(chunk.fileName)
  const rows = options.routes.map(route => {
    const modules = new Set<string>(), styles = new Set<string>(), data: string[] = []
    const visit = (file: string) => {
      if (loaded.has(file) || modules.has(file)) return
      modules.add(file)
      const chunk = byFile.get(file)
      if (options.styles !== false) for (const css of chunk?.viteMetadata?.importedCss ?? []) styles.add(css)
      chunk?.imports.forEach(visit)
    }
    for (const want of route.chunks ?? []) {
      const found = chunks.filter(chunk => typeof want === 'string' ? chunk.name === want && !chunk.isEntry
        : want instanceof RegExp ? !!chunk.facadeModuleId && want.test(chunk.facadeModuleId.replace(/\\/g, '/')) : want(chunk))
      if (!found.length && options.strict !== false) throw new Error(`routePreload: no chunk ${String(want)} for route ${String(route.path)} (chunks: ${chunks.map(chunk => chunk.name).join(', ')})`)
      found.forEach(chunk => visit(chunk.fileName))
    }
    for (const want of route.data ?? []) {
      if (typeof want === 'string') {
        data.push(want)
        if (options.onMissingData && !/^(?:[a-z]+:)?\/\//i.test(want)) {
          const at = want.split(/[?#]/)[0], file = at.startsWith(base) ? at.slice(base.length) : at.replace(/^\/+/, '')
          if (!assets.some(asset => asset.fileName === file) && !publicFiles.includes(file)) options.onMissingData(`routePreload: route ${String(route.path)}: data ${want} is neither an emitted asset nor a file of the public folder`)
        }
      } else if (want instanceof RegExp) {
        for (const asset of assets) if (want.test(asset.fileName)) data.push(base + asset.fileName)
      } else {
        const found = publicFiles.filter(file => typeof want.public === 'string' ? file === want.public.replace(/^\/+/, '') : want.public.test(file))
        if (!found.length) options.onMissingData?.(`routePreload: route ${String(route.path)}: no file of the public folder matches ${String(want.public)}`)
        for (const file of found) data.push(base + file)
      }
    }
    return {test: routeTest(route), route: route.path instanceof RegExp ? route.path.source : route.path,
      modules: [...modules].map(file => base + file), styles: [...styles].map(file => base + file), data}
  })
  return options.transform ? options.transform(rows) : rows
}

/**
 * The inline script for a table: the first row whose test matches `location.pathname` gets `modulepreload` links for
 * its modules, `preload as=style` for its stylesheets and `preload as=fetch` (with `crossOrigin`) for its data.
 */
export function routePreloadScript(rows: readonly RoutePreloadRow[], options: Pick<RoutePreloadOptions, 'crossOrigin'> = {}): string {
  const table = JSON.stringify(rows.map(row => [row.test, row.modules, row.styles, row.data]))
  return `{const p=location.pathname,r=${table}.find(r=>new RegExp(r[0]).test(p));if(r){const a=(h,l,s)=>{const e=document.createElement('link');e.rel=l;e.href=h;`
    + `if(s){e.as=s;if(s==='fetch')e.crossOrigin=${JSON.stringify(options.crossOrigin ?? 'anonymous')}}document.head.append(e)};`
    + `r[1].forEach(h=>a(h,'modulepreload'));r[2].forEach(h=>a(h,'preload','style'));r[3].forEach(h=>a(h,'preload','fetch'))}}`
}

export interface RoutePreloadPlugin {
  name: string
  apply: 'build'
  configResolved(config: {base?: string; publicDir?: string}): void
  generateBundle: {order: 'post'; handler: (this: {emitFile(file: {type: 'asset'; fileName: string; source: string}): string; warn?(message: string): void; error?(message: string): never}, options: unknown, bundle: Bundle) => void}
  transformIndexHtml: {order: 'post'; handler: (html: string, context: {bundle?: Bundle}) => {tag: string; children: string; injectTo: 'head-prepend'}[] | undefined}
}

/**
 * A Vite plugin (build only) that starts each route's chunks and data from an inline script in index.html, and writes
 * the table to `.vite/route-preload.json`.
 *
 * ```ts
 * plugins: [routePreload({routes: [
 *   {path: '/', chunks: ['MapPage'], data: [/\.bin$/, '/content/outline.json']},
 *   {path: '/names', chunks: ['NamesPage']}, {path: '/about', chunks: ['AboutPage']},
 * ]})]
 * ```
 */
export function routePreload(options: RoutePreloadOptions): RoutePreloadPlugin {
  let base = options.base, publicDir = options.publicDir ?? false
  let publicFiles: string[] | null = null
  const settings = () => ({...options, base: base ?? '/', publicFiles: publicFiles ??= publicDir ? listFiles(publicDir) : []})
  return {
    name: 'orbcraft-route-preload',
    apply: 'build',
    configResolved(config) {
      if (options.base === undefined && typeof config.base === 'string') base = config.base
      if (options.publicDir === undefined && config.publicDir) publicDir = config.publicDir
    },
    generateBundle: {order: 'post', handler(_options, bundle) {
      // The data is checked once per build, here, where the plugin context can warn or fail the build.
      const check = options.checkData ?? 'warn'
      const onMissingData = check === false ? undefined : (message: string) => {
        if (check === 'error') { if (this.error) this.error(message); throw new Error(message) }
        if (this.warn) this.warn(message); else console.warn(message)
      }
      const table = routePreloadTable(bundle, {...settings(), onMissingData})
      if (options.manifest === false) return
      this.emitFile({type: 'asset', fileName: options.manifest ?? '.vite/route-preload.json', source: JSON.stringify(table, null, 2) + '\n'})
    }},
    transformIndexHtml: {order: 'post', handler(_html, context) {
      if (options.inline === false || !context.bundle) return undefined
      return [{tag: 'script', children: routePreloadScript(routePreloadTable(context.bundle, settings()), options), injectTo: 'head-prepend'}]
    }},
  }
}
