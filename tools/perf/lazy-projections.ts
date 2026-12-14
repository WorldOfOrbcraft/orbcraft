#!/usr/bin/env bun
// What loading projections of the catalogue, or the editor, later costs the page that loads them, under Vite as a
// site builds.
//
//   bun tools/perf/lazy-projections.ts [packageRoot] [--json]
//
// packageRoot is a checkout whose dist/ is built (default: this one). A page like a site's map chunk (createProjection,
// invertPoint and panCamera of the core, d3-geo's geoPath and graticule, two other pages behind import() so that
// Vite's preload helper is there in every variant) is built as an application (Vite, minified, d3 bundled), once
// without a lazy import and once for each way of loading the two azimuthal maps or the editor later. "First screen" is
// main.js and the chunks it imports statically; "lazy" the chunks only the lazy import loads. gzip is zlib level 9,
// brotli Node's default.
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {brotliCompressSync, gzipSync} from 'node:zlib'
import {build} from 'vite'

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const json = process.argv.includes('--json')
const dist = (path: string) => join(root, 'dist', path).replaceAll('\\', '/')
const page = `import {createProjection, invertPoint, panCamera} from '${dist('orbcraft.js')}'
import {geoGraticule10, geoPath} from 'd3-geo'
const projection = createProjection(globalThis.kind ?? 'orthographic', {longitude: 0, latitude: 0, zoom: 0}, {width: 300, height: 300})
globalThis.out = [geoPath(projection)(geoGraticule10()), invertPoint(projection, 'orthographic', [1, 2]), panCamera]
globalThis.pages = [() => import('./a.js'), () => import('./b.js')]
`
const catalogue = `globalThis.load = id => import('${dist('projections.js')}').then(m => m.registerExtendedProjections([id]))\n`
const editor = `globalThis.edit = () => import('${dist('editor.js')}').then(m => new m.VectorEditor())\n`
/** d3-geo in a chunk of its own: still loaded by the first screen, with every binding any chunk takes from it. */
const d3Chunk = {output: {manualChunks: (id: string) => /[\\/]d3-geo[\\/]/.test(id) ? 'd3-geo' : undefined}}
/** A second copy of d3-geo for the lazy modules (as Azeroth's vite.config.ts does): d3-geo keeps no state. */
export const lazyD3Copy: import("vite").Plugin = {name: 'lazy-d3-geo-copy', enforce: 'pre', async resolveId(source: string, importer, options) {
  if (source !== 'd3-geo' || !importer || !/[\\/]dist[\\/](projections|editor)/.test(importer)) return null
  const resolved = await this.resolve(source, importer, {...options, skipSelf: true})
  return resolved && {...resolved, id: resolved.id + '?lazy'}
}}
export const variants = {
  'no lazy import': {lazy: ''},
  'registerExtendedProjections (/projections)': {lazy: catalogue},
  '/projections/<id> register': {lazy: `globalThis.load = id => (id === 'azimuthal-equal-area' ? import('${dist('projections/by-id/azimuthal-equal-area.js')}') : import('${dist('projections/by-id/azimuthal-equidistant.js')}')).then(m => m.register())\n`},
  '/projections, d3-geo in manualChunks': {lazy: catalogue, ...d3Chunk},
  '/projections, a copy of d3-geo for lazy modules': {lazy: catalogue, plugins: [lazyD3Copy]},
  '/editor VectorEditor': {lazy: editor},
  '/editor, d3-geo in manualChunks': {lazy: editor, ...d3Chunk},
  '/editor, a copy of d3-geo for lazy modules': {lazy: editor, plugins: [lazyD3Copy]},
  'no lazy import, d3-geo in manualChunks': {lazy: '', ...d3Chunk},
}

/** The chunks of a page with this lazy code: [{file, text, imports}], the importer first. */
export async function buildPage({lazy, plugins = [], output = {}}: {lazy: string; plugins?: import("vite").PluginOption[]; output?: typeof d3Chunk.output | Record<string, never>}) {
  // Under the package's node_modules, so that the page resolves d3 as an application does (and a plugin sees it).
  const cache = join(root, 'node_modules/.cache'); mkdirSync(cache, {recursive: true})
  const work = mkdtempSync(join(cache, 'orbcraft-lazy-'))
  try {
    writeFileSync(join(work, 'main.js'), page + lazy)
    writeFileSync(join(work, 'c.js'), 'export const shared = n => n * 2\n')
    writeFileSync(join(work, 'a.js'), "import {shared} from './c.js'; export const a = shared(1)\n")
    writeFileSync(join(work, 'b.js'), "import {shared} from './c.js'; export const b = shared(2)\n")
    const result = await build({root: work, logLevel: 'silent', configFile: false, plugins,
      build: {outDir: join(work, 'out'), write: false, minify: true, rollupOptions: {input: join(work, 'main.js'), output: {entryFileNames: '[name].js', chunkFileNames: '[name].js', ...output}}}})
    const chunks = [result].flat().flatMap(item => 'output' in item ? item.output : []).filter(item => item.type === 'chunk')
    return chunks.map(chunk => ({file: chunk.fileName, text: chunk.code, imports: chunk.imports})).sort((a, b) => Number(b.file === 'main.js') - Number(a.file === 'main.js'))
  } finally {rmSync(work, {recursive: true, force: true})}
}
export const sizes = (text: string) => ({bytes: Buffer.byteLength(text), gzip: gzipSync(text, {level: 9}).length, brotli: brotliCompressSync(text).length})

const add = (a: typeof none, b: typeof none) => ({bytes: a.bytes + b.bytes, gzip: a.gzip + b.gzip, brotli: a.brotli + b.brotli})
const none = {bytes: 0, gzip: 0, brotli: 0}
/** First-screen and lazy sizes of a built page (the other two pages and their shared module left out). */
export function split(chunks: Awaited<ReturnType<typeof buildPage>>) {
  const first = new Set(['main.js', ...chunks[0].imports])
  const page = chunks.filter(chunk => !['a.js', 'b.js', 'c.js'].includes(chunk.file))
  return {
    firstScreen: page.filter(chunk => first.has(chunk.file)).map(chunk => sizes(chunk.text)).reduce(add, none),
    lazy: page.filter(chunk => !first.has(chunk.file)).map(chunk => ({file: chunk.file, ...sizes(chunk.text)})),
  }
}

if (import.meta.main) {
  const rows = []
  for (const [name, variant] of Object.entries(variants)) rows.push({name, ...split(await buildPage(variant))})
  if (json) console.log(JSON.stringify(rows))
  else {
    const base = rows[0].firstScreen
    for (const row of rows) {
      const lazy = row.lazy.reduce(add, none)
      console.log(`${row.name}: first screen ${row.firstScreen.gzip} gzip / ${row.firstScreen.brotli} br (+${row.firstScreen.gzip - base.gzip} / +${row.firstScreen.brotli - base.brotli}); lazy ${lazy.gzip} gzip / ${lazy.brotli} br (${row.lazy.map(chunk => chunk.file).join(', ') || 'none'})`)
    }
  }
}
