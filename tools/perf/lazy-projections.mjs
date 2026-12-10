#!/usr/bin/env bun
// What loading projections of the catalogue later costs the chunk that loads them, under Vite as a site builds.
//
//   bun tools/perf/lazy-projections.mjs [packageRoot] [--json]
//
// packageRoot is a checkout whose dist/ is built (default: this one). A page like a site's map chunk (createProjection,
// invertPoint and panCamera of the core, d3-geo's geoPath and graticule, two other pages behind import() so that
// Vite's preload helper is there in every variant) is built as an application (Vite, minified, d3 bundled), once
// without a lazy projection and once for each way of loading the two azimuthal maps later. The sizes are of the
// importer (main.js) and of the chunks only the lazy import loads; gzip is zlib level 9, brotli Node's default.
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {brotliCompressSync, gzipSync} from 'node:zlib'
import {build} from 'vite'

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const json = process.argv.includes('--json')
const dist = path => join(root, 'dist', path).replaceAll('\\', '/')
const page = `import {createProjection, invertPoint, panCamera} from '${dist('orbcraft.js')}'
import {geoGraticule10, geoPath} from 'd3-geo'
const projection = createProjection(globalThis.kind ?? 'orthographic', {longitude: 0, latitude: 0, zoom: 0}, {width: 300, height: 300})
globalThis.out = [geoPath(projection)(geoGraticule10()), invertPoint(projection, 'orthographic', [1, 2]), panCamera]
globalThis.pages = [() => import('./a.js'), () => import('./b.js')]
`
export const variants = {
  'no lazy projection': '',
  'registerExtendedProjections (/projections)': `globalThis.load = id => import('${dist('projections.js')}').then(m => m.registerExtendedProjections([id]))\n`,
  '/projections/<id> register': `globalThis.load = id => (id === 'azimuthal-equal-area' ? import('${dist('projections/by-id/azimuthal-equal-area.js')}') : import('${dist('projections/by-id/azimuthal-equidistant.js')}')).then(m => m.register())\n`,
}

/** The chunks of a page with this lazy code: [{file, text}], the importer first. */
export async function buildPage(lazy) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-lazy-'))
  try {
    writeFileSync(join(work, 'main.js'), page + lazy)
    writeFileSync(join(work, 'c.js'), 'export const shared = n => n * 2\n')
    writeFileSync(join(work, 'a.js'), "import {shared} from './c.js'; export const a = shared(1)\n")
    writeFileSync(join(work, 'b.js'), "import {shared} from './c.js'; export const b = shared(2)\n")
    const result = await build({root: work, logLevel: 'silent', configFile: false,
      resolve: {alias: {'d3-geo': join(root, 'node_modules/d3-geo'), 'd3-geo-projection': join(root, 'node_modules/d3-geo-projection')}},
      build: {outDir: join(work, 'out'), write: false, minify: true, rollupOptions: {input: join(work, 'main.js'), output: {entryFileNames: '[name].js', chunkFileNames: '[name].js'}}}})
    const chunks = [result].flat().flatMap(output => output.output).filter(item => item.type === 'chunk')
    return chunks.map(chunk => ({file: chunk.fileName, text: chunk.code})).sort((a, b) => (b.file === 'main.js') - (a.file === 'main.js'))
  } finally {rmSync(work, {recursive: true, force: true})}
}
export const sizes = text => ({bytes: Buffer.byteLength(text), gzip: gzipSync(text, {level: 9}).length, brotli: brotliCompressSync(text).length})

if (import.meta.main) {
  const rows = []
  for (const [name, lazy] of Object.entries(variants)) {
    const chunks = await buildPage(lazy)
    const lazyOnly = chunks.filter(chunk => !['main.js', 'a.js', 'b.js', 'c.js'].includes(chunk.file))
    rows.push({name, importer: sizes(chunks[0].text), lazy: lazyOnly.map(chunk => ({file: chunk.file, ...sizes(chunk.text)}))})
  }
  if (json) console.log(JSON.stringify(rows))
  else {
    const base = rows[0].importer
    for (const row of rows) {
      console.log(`${row.name}: importer ${row.importer.bytes} / ${row.importer.gzip} gzip / ${row.importer.brotli} br (+${row.importer.gzip - base.gzip} gzip, +${row.importer.brotli - base.brotli} br)`)
      for (const chunk of row.lazy) console.log(`    ${chunk.file.padEnd(28)} ${chunk.bytes} / ${chunk.gzip} gzip / ${chunk.brotli} br`)
    }
  }
}
