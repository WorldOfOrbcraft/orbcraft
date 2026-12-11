// Compresses a build's scripts, stylesheets and JSON at Brotli quality 11 after the build, for a host that serves
// what the build left as it is (Vercel), and writes the vercel.json rules that serve them. It runs at build time in
// Node; nothing here reaches a browser bundle. Evo, Azeroth and Arda each wrote this recipe (docs/bundling.md,
// "Brotli at quality 11 on Vercel").
//
// Vercel compresses static files itself with Brotli at quality 3 (Arda measured every probed file at exactly that
// quality, Azeroth within 14 bytes per file), which on scripts is larger than gzip -9. It serves no precompressed
// copies, and a rewrite does not apply where a file exists, so each file moves out of its directory: `<dir>-br/`
// holds it at quality 11, checked to decode to the built bytes, and `<dir>-identity/` as built, under the same path.
// The rules rewrite `/<dir>/<path>` to the first, with `Content-Encoding: br`, for a client that accepts Brotli, and to
// the second for the rest, which the CDN compresses as before. Files of other types stay where they are.

import {mkdir, readdir, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {dirname, join, relative} from 'node:path'
import {promisify} from 'node:util'
import {brotliCompress, brotliDecompressSync, constants, gunzipSync, gzip} from 'node:zlib'

export interface PrecompressOptions {
  /** The directory whose files to compress, such as `dist/assets`. */
  dir: string
  /**
   * Where the copies go. `'vercel'` (the default): `<dir>-br` and `<dir>-identity`, the files moved out of `dir`;
   * `{br, identity}` names the two directories; `'sibling'`: `<file>.br` beside each file, which stays (for a server
   * that looks for one: nginx `brotli_static`, Caddy `precompressed br`).
   */
  out?: 'vercel' | 'sibling' | {br: string; identity: string}
  /** Brotli quality, 0–11; the default is 11. */
  quality?: number
  /** The files to compress, by path relative to `dir` with `/`; the default is `PRECOMPRESS_FILES`. */
  include?: RegExp | ((path: string) => boolean)
  /**
   * The extensions to compress, without the dot, in place of `include` (since 0.17.0): the same list that
   * `vercelBrotliRoutes({extensions})` takes, so that the files moved and the rules that serve them cannot differ.
   * Binary data (`.bin` region files, `.pbf`, `.wasm`) is not compressed by default; add `PRECOMPRESS_DATA_EXTENSIONS`.
   */
  extensions?: readonly string[]
  /** Files compressed at once; the default is 4. */
  concurrency?: number
  /**
   * 0.20.0 (#177): the extensions (without the dot) whose fallback copy in `<dir>-identity` is stored gzip-compressed
   * (level 9) instead of as built, for a client that does not accept Brotli; `vercelBrotliRoutes({gzipFallback})` with
   * the same list sends it with `Content-Encoding: gzip`. For binary data the host does not compress itself (`bin`,
   * `pbf`): the upload then holds no uncompressed copy of them. Not for the `'sibling'` layout. Default none.
   */
  gzipFallback?: readonly string[]
}
/** The files compressed by default: scripts, stylesheets, JSON, source maps, SVG and WebAssembly text. */
export const PRECOMPRESS_FILES = /\.(?:[cm]?js|css|json|map|svg|txt|xml|wat)$/i
/** The extensions of `PRECOMPRESS_FILES`, and the default of `vercelBrotliRoutes({extensions})` (since 0.17.0). */
export const PRECOMPRESS_EXTENSIONS: readonly string[] = ['js', 'mjs', 'cjs', 'css', 'json', 'map', 'svg', 'txt', 'xml', 'wat']
/**
 * Binary data that Brotli shrinks and that sites build into their assets (since 0.17.0, #105): region and record
 * files (`.bin`), vector tiles (`.pbf`), WebAssembly and GeoJSON/TopoJSON. Not compressed unless asked for: pass
 * `[...PRECOMPRESS_EXTENSIONS, ...PRECOMPRESS_DATA_EXTENSIONS]` to both precompressAssets and vercelBrotliRoutes.
 * Images, fonts and media are compressed already and stay out.
 */
export const PRECOMPRESS_DATA_EXTENSIONS: readonly string[] = ['bin', 'pbf', 'wasm', 'geojson', 'topojson']

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A regular expression for file names that end in one of the extensions (without the dot), ignoring case. */
export function extensionPattern(extensions: readonly string[]): RegExp {
  if (!extensions.length) throw new RangeError('extensionPattern: no extension')
  return new RegExp(`\\.(?:${extensions.map(extension => escapeRegExp(extension.replace(/^\./, ''))).join('|')})$`, 'i')
}

export interface PrecompressedFile {
  path: string
  bytes: number
  brotli: number
  /** 0.20.0: bytes of the fallback copy (`bytes` as built, or its gzip size with `gzipFallback`); 0 for `'sibling'`. */
  fallback: number
  /** 0.20.0: `gzip` when the fallback is stored gzip-compressed, else null. */
  fallbackEncoding: 'gzip' | null
}
export interface PrecompressResult {
  files: PrecompressedFile[]
  /** Bytes as built and at the chosen quality, summed. */
  bytes: number
  brotli: number
  /**
   * 0.20.0 (#177): what these files add to the upload: the Brotli copies and the fallbacks (the `'sibling'` layout: the
   * files as built and their `.br`). Compare with `bytes`, the build as it was.
   */
  upload: number
  /** The directories written (none for `'sibling'`). */
  br: string | null
  identity: string | null
}

async function walk(dir: string, base = dir, out: string[] = []): Promise<string[]> {
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) await walk(path, base, out)
    else if (entry.isFile()) out.push(relative(base, path).split('\\').join('/'))
  }
  return out
}

/**
 * Compresses each file of `dir` that `include` takes at Brotli `quality`, checks that the copy decodes to the file's
 * bytes (or throws), and places the copies as `out` says. With the default layout `dir` keeps only the files not
 * taken; run it once on a fresh build (it throws when no file is taken). Pair it with `vercelBrotliRoutes()`.
 *
 * ```ts
 * // scripts/precompress.mjs, after the build in Vercel's buildCommand
 * import {precompressAssets} from '@dajiaohuang/orbcraft/bundler'
 * await precompressAssets({dir: 'dist/assets'})
 * ```
 */
export async function precompressAssets(options: PrecompressOptions): Promise<PrecompressResult> {
  const {dir, quality = 11, concurrency = 4} = options
  const compress = promisify(brotliCompress)
  if (!Number.isInteger(quality) || quality < 0 || quality > 11) throw new RangeError(`precompressAssets: quality ${quality} is not an integer from 0 to 11`)
  if (options.include && options.extensions) throw new TypeError('precompressAssets: pass include or extensions, not both')
  const include = options.include ?? (options.extensions ? extensionPattern(options.extensions) : PRECOMPRESS_FILES)
  const taken = (path: string) => typeof include === 'function' ? include(path) : include.test(path)
  const layout = options.out ?? 'vercel'
  const trimmed = dir.replace(/[\\/]+$/, '')
  const target = layout === 'sibling' ? null : layout === 'vercel' ? {br: `${trimmed}-br`, identity: `${trimmed}-identity`} : layout
  const fallbackGzip = options.gzipFallback?.length ? extensionPattern(options.gzipFallback) : null
  if (fallbackGzip && layout === 'sibling') throw new TypeError("precompressAssets: gzipFallback needs the '-identity' layout, not 'sibling'")
  const deflate = promisify(gzip)
  const paths = (await walk(dir)).filter(taken).sort()
  if (!paths.length) throw new Error(`precompressAssets: no file to compress in ${dir}`)
  if (target) for (const side of [target.br, target.identity]) await rm(side, {recursive: true, force: true})
  const files: PrecompressedFile[] = new Array(paths.length)
  let next = 0
  const work = async () => {
    for (let index; (index = next++) < paths.length;) {
      const path = paths[index], source = join(dir, path)
      const bytes = await readFile(source)
      const encoded = await compress(bytes, {params: {[constants.BROTLI_PARAM_QUALITY]: quality, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length}})
      if (!brotliDecompressSync(encoded).equals(bytes)) throw new Error(`precompressAssets: ${path} does not decode to its bytes`)
      let fallback = bytes.length, fallbackEncoding: 'gzip' | null = null
      if (target) {
        await mkdir(dirname(join(target.br, path)), {recursive: true})
        await mkdir(dirname(join(target.identity, path)), {recursive: true})
        await writeFile(join(target.br, path), encoded)
        if (fallbackGzip?.test(path)) {
          const zipped = await deflate(bytes, {level: 9})
          if (!gunzipSync(zipped).equals(bytes)) throw new Error(`precompressAssets: ${path} does not decode to its bytes (gzip)`)
          await writeFile(join(target.identity, path), zipped)
          await rm(source)
          fallback = zipped.length; fallbackEncoding = 'gzip'
        } else await rename(source, join(target.identity, path))
      } else await writeFile(source + '.br', encoded)
      files[index] = {path, bytes: bytes.length, brotli: encoded.length, fallback: target ? fallback : 0, fallbackEncoding}
    }
  }
  await Promise.all(Array.from({length: Math.max(1, Math.min(concurrency, paths.length))}, work))
  // The directories the default layout emptied go; a file not taken keeps its directory.
  if (target) await removeEmpty(dir)
  const sum = (of: (file: PrecompressedFile) => number) => files.reduce((total, file) => total + of(file), 0)
  return {files, bytes: sum(file => file.bytes), brotli: sum(file => file.brotli), upload: target ? sum(file => file.brotli + file.fallback) : sum(file => file.bytes + file.brotli),
    br: target?.br ?? null, identity: target?.identity ?? null}
}
async function removeEmpty(dir: string): Promise<boolean> {
  let empty = true
  for (const entry of await readdir(dir, {withFileTypes: true})) {
    if (!entry.isDirectory() || !(await removeEmpty(join(dir, entry.name)))) empty = false
  }
  if (empty) await rm(dir, {recursive: true, force: true})
  return empty
}

/**
 * An `Accept-Encoding` value that accepts Brotli, as a regular expression for a vercel.json `has` condition: `br`
 * as a coding of its own, unless it is given `q=0` (`br;q=0`, `br; q=0.000`). The three sites' rule.
 */
export const ACCEPTS_BROTLI = '(?!.*\\bbr\\s*;\\s*q\\s*=\\s*0(?:\\.0*)?\\s*(?:,|$))(?:.*[\\s,])?br(?:[\\s,;].*)?'

export interface VercelBrotliOptions {
  /** The URL path the build serves the directory at, such as `/assets` or `/evo/assets`. */
  path: string
  /** The URL paths of the two directories; the default is `<path>-br` and `<path>-identity`. */
  br?: string
  identity?: string
  /** The extensions moved, without the dot; the default is those of `PRECOMPRESS_FILES`. */
  extensions?: readonly string[]
  /**
   * `Cache-Control` for every file under `path`, or false for none; the default
   * `public, max-age=31536000, immutable` is for hashed file names only.
   */
  cacheControl?: string | false
  /**
   * 0.20.0 (#177): the extensions whose `-identity` copy precompressAssets({gzipFallback}) stored gzip-compressed: they
   * are sent with `Content-Encoding: gzip` to a client without Brotli (the Brotli rule, later, wins for the others).
   */
  gzipFallback?: readonly string[]
}
export interface VercelRoutes {
  rewrites: {source: string; has?: {type: 'header'; key: string; value: string}[]; destination: string}[]
  headers: {source: string; has?: {type: 'header'; key: string; value: string}[]; headers: {key: string; value: string}[]}[]
}
/**
 * The `rewrites` and `headers` of vercel.json that serve what `precompressAssets()` wrote: put them before the
 * project's own (Vercel takes the first rewrite that matches).
 */
export function vercelBrotliRoutes(options: VercelBrotliOptions): VercelRoutes {
  const path = options.path.replace(/\/+$/, '')
  const br = options.br ?? `${path}-br`, identity = options.identity ?? `${path}-identity`
  const extensions = options.extensions ?? PRECOMPRESS_EXTENSIONS
  const file = `.+\\.(?:${extensions.map(extension => escapeRegExp(extension.replace(/^\./, ''))).join('|')})`
  const has = [{type: 'header' as const, key: 'accept-encoding', value: ACCEPTS_BROTLI}]
  const cacheControl = options.cacheControl ?? 'public, max-age=31536000, immutable'
  return {
    rewrites: [
      {source: `${path}/:file(${file})`, has, destination: `${br}/:file`},
      {source: `${path}/:file(${file})`, destination: `${identity}/:file`},
    ],
    headers: [
      ...(cacheControl ? [{source: `${path}/(.*)`, headers: [{key: 'Cache-Control', value: cacheControl}]}] : []),
      {source: `${path}/(${file})`, headers: [{key: 'Vary', value: 'Accept-Encoding'}]},
      ...(options.gzipFallback?.length ? [{source: `${path}/(.+\\.(?:${options.gzipFallback.map(extension => escapeRegExp(extension.replace(/^\./, ''))).join('|')}))`,
        headers: [{key: 'Content-Encoding', value: 'gzip'}]}] : []),
      {source: `${path}/(${file})`, has, headers: [{key: 'Content-Encoding', value: 'br'}]},
    ],
  }
}
