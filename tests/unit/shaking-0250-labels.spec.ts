import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.25.0 lib-labels (docs/labels-0250.md): the new functions are bundled only where they are used. The probes bundle
// the source of each entry with identifiers kept, so they can look for functions by name; d3 and React stay external
// as in docs/entry-sizes.md.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const SOURCES: Record<string, string> = {
  './labels': 'src/labels/index.ts', './overlays/cloud': 'src/overlays/cloud.ts', './overlays': 'src/overlays/index.ts',
  './render/worker': 'src/render/frameScheduler.ts', './terrain': 'src/terrain/index.ts', './raster/regions': 'src/raster/regions.ts',
}
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, SOURCES[entry]).split('\\').join('/'))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: {whitespace: true, syntax: true, identifiers: false}, target: 'browser', format: 'esm', external})
    if (!result.success) throw new AggregateError(result.logs, 'bundle failed')
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}

test('markers, the label set, lines in degrees, cloud classes and catalogues, packing and the sliced palette stay out of imports that do not use them', async () => {
  for (const symbols of [['layoutLabels'], ['createLabelLayoutCache'], ['pointLabelCandidates'], ['graticuleLabelRequests'], ['curvedLabelCandidates']]) {
    const code = await bundle('./labels', symbols)
    for (const name of ['createDiscIndex', 'labelMarkers', 'createMapLabels', 'drawMapLabel', 'curvedLineLabelCandidates', 'estimateTextWidth']) expect(code).not.toContain(name)
  }
  const discs = await bundle('./labels', ['createDiscIndex'])
  expect(discs).toContain('createDiscIndex')
  for (const name of ['labelMarkers', 'layoutLabels', 'createMapLabels', 'createLabelLayoutCache']) expect(discs).not.toContain(name)
  expect(await bundle('./labels', ['curvedLabelCandidates'])).not.toContain('labelLineRuns')
  const set = await bundle('./labels', ['createMapLabels'])
  for (const name of ['labelMarkers', 'regionLabelCandidates', 'withFallbacks', 'graticuleLabelRequests']) expect(set).toContain(name)
  expect(set).not.toContain('curvedLineLabelCandidates')
  for (const symbols of [['createPointCloud']]) {
    const code = await bundle('./overlays/cloud', symbols)
    for (const name of ['createCloudIndex', 'screenGrid', 'fillCloudClasses', 'cloudClusters', 'encodePointCatalog', 'decodePointCatalog', 'pointCatalogLevels']) expect(code).not.toContain(name)
  }
  expect(await bundle('./overlays/cloud', ['decodePointCatalog'])).not.toContain('encodePointCatalog')
  for (const symbols of [['WorkerRpc'], ['serveWorkerRpc'], ['LatestFrameScheduler']]) {
    const code = await bundle('./render/worker', symbols)
    for (const name of ['function packCoordinates', 'function unpackCoordinates', 'function coordinateTransfer', 'isPackedCoordinates']) expect(code).not.toContain(name)
  }
  const palette = await bundle('./terrain', ['renderElevationPalette'])
  for (const name of ['renderElevationPaletteSliced', 'timeSlicer', 'visitProjectedRows']) expect(palette).not.toContain(name)
  expect(await bundle('./terrain', ['renderElevationPaletteSliced'])).toContain('timeSlicer')
}, 120000)
