import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.26.0 lib-labels (docs/labels-0260.md): the area names, the names along lines, the SVG output and the coverage audit
// are bundled only where they are used. The probes bundle the source of each entry with identifiers kept, so they can
// look for functions by name; d3 and React stay external as in docs/entry-sizes.md.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const SOURCES: Record<string, string> = {'./labels': 'src/labels/index.ts', './overlays': 'src/overlays/index.ts'}
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, SOURCES[entry]).split('\\').join('/'))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: {whitespace: true, syntax: true, identifiers: false}, target: 'browser', format: 'esm', external})
    if (!result.success) throw new AggregateError(result.logs, 'bundle failed')
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}

test('area names, lines, SVG output and the coverage audit stay out of imports that do not use them', async () => {
  for (const symbols of [['layoutLabels'], ['createMapLabels'], ['graticuleLabelRequests'], ['curvedLineLabelCandidates'], ['drawMapLabel']]) {
    const code = await bundle('./labels', symbols)
    for (const name of ['addAreaLabels', 'areaLabelAnchors', 'addCurvedLineLabels', 'drawCurvedLabel', 'svgLabel', 'svgCurvedLabel', 'MAP_LABEL_LAYOUT']) expect(code).not.toContain(name)
  }
  // Graticule labels carry the rim and the format only as options of the one function.
  expect(await bundle('./labels', ['layoutLabels'])).not.toContain('rimCost')
  const areas = await bundle('./labels', ['addAreaLabels'])
  for (const name of ['regionLabelAnchors', 'withFallbacks', 'regionLabelCandidates']) expect(areas).toContain(name)
  for (const name of ['addCurvedLineLabels', 'svgLabel', 'curvedLineLabelCandidates', 'graticuleLabelRequests']) expect(areas).not.toContain(name)
  const curved = await bundle('./labels', ['addCurvedLineLabels'])
  expect(curved).toContain('curvedLineLabelCandidates')
  for (const name of ['addAreaLabels', 'createMapLabels', 'regionLabelAnchors']) expect(curved).not.toContain(name)
  const svg = await bundle('./labels', ['svgLabel'])
  expect(svg).toContain('labelVariant')
  for (const name of ['curvedLineLabelCandidates', 'withFallbacks', 'createMapLabels']) expect(svg).not.toContain(name)
  for (const symbols of [['drawRegions'], ['createRegionPainter'], ['borderClasses'], ['woundForSphere']]) {
    expect(await bundle('./overlays', symbols)).not.toContain('auditRegionCoverage')
  }
  expect(await bundle('./overlays', ['auditRegionCoverage'])).not.toContain('createRegionPainter')
}, 120000)
