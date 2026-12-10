#!/usr/bin/env bun
// Bundled size of every entry of a built package, and of a few imports that sites make.
//
//   bun tools/perf/entry-sizes.mjs [packageRoot] [--json]
//
// packageRoot is a checkout whose dist/ is built (default: this one). Each entry is bundled
// alone as `export * from '<entry>'` (the probes import named symbols) with Bun.build, minified,
// for the browser (`/server` for Node); dependencies and peer dependencies stay external, so the
// numbers are the package's own code. gzip is zlib level 9. Workers, WASM and other assets an entry points at by
// URL are not counted; WASM inlined in a script is.
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {gzipSync} from 'node:zlib'

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const json = process.argv.includes('--json')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]
  .flatMap(name => [name, name + '/*'])

/** What sites import from the entries they share; a probe is skipped where a symbol does not exist. */
const probes = [
  ['. createProjection, normalizeCamera, invertPoint', '.', ['createProjection', 'normalizeCamera', 'invertPoint']],
  ['. wrapSigned', '.', ['wrapSigned']],
  ['. normalizeCamera, invertPoint', '.', ['normalizeCamera', 'invertPoint']],
  ['/projections measureUnitBounds', './projections', ['measureUnitBounds']],
  ['/overlays drawRegions', './overlays', ['drawRegions']],
  ['/overlays viewGeometry', './overlays', ['viewGeometry']],
  ['/overlays planeGeometry', './overlays', ['planeGeometry']],
  ['/overlays drawPlaneRegions', './overlays', ['drawPlaneRegions']],
  ['/overlays placeMapLabels', './overlays', ['placeMapLabels']],
  ['/overlays createRegionPainter', './overlays', ['createRegionPainter']],
  ['/canvas paintMapGeometry', './canvas', ['paintMapGeometry']],
  ['/view mountMapView', './view', ['mountMapView']],
  ['/content parseContentPack, indexChronoScale', './content', ['parseContentPack', 'indexChronoScale']],
  ['/react/content TimeAxis', './react/content', ['TimeAxis']],
  ['/editor createEditState, execute, undo, redo', './editor', ['createEditState', 'execute', 'undo', 'redo']],
  ['/editor decodeProject, encodeProject', './editor', ['decodeProject', 'encodeProject']],
  ['/editor VectorEditor', './editor', ['VectorEditor']],
  ['. projectionNames', '.', ['projectionNames']],
  ['. fitZoom', '.', ['fitZoom']],
  ['/projections registerExtendedProjections', './projections', ['registerExtendedProjections']],
  ['/projections/azimuthal-equal-area register', './projections/azimuthal-equal-area', ['register']],
  ['/projections/mollweide register', './projections/mollweide', ['register']],
  ['/simulation diffuseTerrain, runSimulation', './simulation', ['diffuseTerrain', 'runSimulation']],
]

const work = mkdtempSync(join(tmpdir(), 'orbcraft-sizes-'))
async function measure(name, code, target = 'browser') {
  const file = join(work, name.replace(/[^a-z0-9]+/gi, '_') + '.mjs')
  writeFileSync(file, code)
  const result = await Bun.build({entrypoints: [file], minify: true, target, format: 'esm', external, throw: false})
  if (!result.success) return {error: result.logs.map(log => log.message).join('; ')}
  let bytes = 0, gzip = 0
  for (const output of result.outputs) {
    if (output.kind !== 'entry-point' && output.kind !== 'chunk') continue
    const data = Buffer.from(await output.arrayBuffer())
    bytes += data.length
    gzip += gzipSync(data, {level: 9}).length
  }
  return {bytes, gzip}
}

/** The target of an entry, an export with a `*` (`./projections/*`) standing for each name it matches. */
function targetOf(entry) {
  if (pkg.exports[entry]) return pkg.exports[entry]
  for (const [pattern, target] of Object.entries(pkg.exports)) {
    const [head, tail] = pattern.split('*')
    if (tail === undefined || !entry.startsWith(head) || !entry.endsWith(tail)) continue
    const name = entry.slice(head.length, entry.length - tail.length)
    return {types: target.types.replace('*', name), import: target.import.replace('*', name)}
  }
}

const rows = []
try {
  for (const [entry, target] of Object.entries(pkg.exports)) {
    // A pattern stands for many entries; the probes take some of them.
    if (entry.includes('*')) continue
    rows.push({name: entry, ...await measure('entry' + entry, `export * from ${JSON.stringify(join(root, target.import))}\n`, entry === './server' ? 'node' : 'browser')})
  }
  for (const [name, entry, symbols] of probes) {
    const target = targetOf(entry)
    if (!target) continue
    const exported = await import(join(root, target.import)).catch(() => null)
    if (exported && symbols.some(symbol => !(symbol in exported))) continue
    rows.push({name, probe: true, ...await measure('probe ' + name, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, target.import))}\n`)})
  }
} finally {
  rmSync(join(work), {recursive: true, force: true})
}
if (json) console.log(JSON.stringify(rows))
else for (const row of rows) console.log(row.name.padEnd(52), row.error ?? `${row.bytes}\t${row.gzip}`)
