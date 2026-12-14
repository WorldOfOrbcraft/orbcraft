import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.18.0 lib-render (docs/render-0180.md): what the line adds is bundled only where it is imported. The polar reading
// of the painters stays out of drawPlaneRegions; text along curves stays out of the layout, the index and the
// graticule requests; the region painter's hand-over to a layout imports nothing of ./labels. Needs `bun run build:lib`.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': '"production"'}})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// The polar reading (`windPolar`, the 'nearer' mode) and the glyph placement (turned glyph boxes).
const POLAR = ['"nearer"', 'Math.PI/360']
const CURVED = ['Math.atan2', 'translate(']

test('drawPlaneRegions carries no polar reading; drawRegions, the painter and featurePaths do', async () => {
  for (const symbols of [['drawPlaneRegions'], ['drawPlaneRegions', 'warmPlaneRegionPaths'], ['planeFrameProjection']]) {
    const code = await bundle('./overlays', symbols)
    for (const mark of POLAR) expect(code, `${symbols} has ${mark}`).not.toContain(mark)
  }
  for (const symbols of [['drawRegions'], ['createRegionPainter'], ['featurePaths'], ['woundForSphere']]) {
    const code = await bundle('./overlays', symbols)
    expect(code, `${symbols}`).toContain('Math.PI/360')
    // The painters do not take ./labels in: the layout is the page's function.
    expect(code).not.toContain('gridLabelIndex: cell')
  }
}, 60000)

test('the layout, its index and graticule requests carry no glyph placement', async () => {
  for (const symbols of [['layoutLabels'], ['gridLabelIndex'], ['listLabelIndex'], ['graticuleLabelRequests'], ['pointLabelCandidates', 'lineLabelCandidates']]) {
    const code = await bundle('./labels', symbols)
    for (const mark of CURVED) expect(code, `${symbols} has ${mark}`).not.toContain(mark)
  }
  // The grid index knows nothing of parts or gaps: those are the layout's.
  const index = await bundle('./labels', ['gridLabelIndex'])
  expect(index).not.toContain('.parts')
  expect(index).not.toContain('.gap')
  const curved = await bundle('./labels', ['curvedLabelCandidates'])
  expect(curved).toContain('Math.atan2')
  expect(curved).not.toContain('gridLabelIndex: cell')
}, 60000)
