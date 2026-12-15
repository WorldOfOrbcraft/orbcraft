import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.17.0 lib-labels (docs/labels-0170.md): /labels is bundled only where it is imported; /overlays, /guides and
// /content take nothing of it, and within /labels the layout alone brings neither the region anchors (and with them
// the pole search of /content) nor the graticule. Needs `bun run build:lib` (dist), as the other shaking tests.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Text that only the new modules hold (their error messages).
const LAYOUT = 'gridLabelIndex: cell', POINTS = 'pointLabelCandidates: unknown', GRATICULE = 'graticuleLabelRequests: steps'
const MARKS = [LAYOUT, POINTS, GRATICULE]
const gzip = (code: string) => gzipSync(code, {level: 9}).length

test('no import of the existing entries takes anything of /labels', async () => {
  for (const [entry, symbols] of [
    ['./overlays', ['placeMapLabels', 'mapLabelBoxes', 'createRegionPainter', 'drawRegions']],
    ['./guides', ['graticule', 'graticuleLabels', 'graticuleLabelBoxes']],
    ['./content', ['regionLabelPoint', 'regionAt']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of MARKS) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  for (const entry of ['./overlays', './guides', './content']) {
    const module = await import(join(root, pkg.exports[entry].import))
    for (const name of ['layoutLabels', 'gridLabelIndex', 'regionLabelAnchors', 'graticuleLabelRequests']) expect(name in module).toBe(false)
  }
}, 60000)

test('/labels takes only what it needs', async () => {
  const layout = await bundle('./labels', ['layoutLabels', 'gridLabelIndex'])
  expect(layout).toContain(LAYOUT)
  for (const mark of [POINTS, GRATICULE]) expect(layout).not.toContain(mark)
  expect(layout).not.toMatch(/from\s*"/)
  const points = await bundle('./labels', ['layoutLabels', 'pointLabelCandidates'])
  expect(points).not.toContain(GRATICULE)
  const regions = await bundle('./labels', ['layoutLabels', 'regionLabelAnchors', 'regionLabelCandidates'])
  expect(regions).not.toContain(GRATICULE)
  const graticule = await bundle('./labels', ['layoutLabels', 'graticuleLabelRequests', 'graticuleRuns'])
  const all = await bundle('./labels', ['layoutLabels', 'gridLabelIndex', 'listLabelIndex', 'placedLabelBoxes', 'labelProjector', 'pointLabelCandidates',
    'lineLabelCandidates', 'regionLabelAnchors', 'regionLabelCandidates', 'graticuleLabelRequests', 'graticuleRuns'])
  const sizes = {layout: gzip(layout), points: gzip(points), regions: gzip(regions), graticule: gzip(graticule), all: gzip(all)}
  console.log(JSON.stringify({gzip: sizes, min: {layout: layout.length, points: points.length, regions: regions.length, graticule: graticule.length, all: all.length}}))
  // 0.18.0 (docs/render-0180.md): `parts` and per-request `gap` add about 280 B. 0.25.0 (docs/labels-0250.md): the
  // byte limits of the layout and the regions are gone (lib-labels-0250: `markers` took them over); sizes are printed.
  expect(sizes.points).toBeLessThan(2000)
  // The region anchors bring the pole search of /content (regionLabelPoint) and nothing else of /content.
  expect(regions).not.toContain('checkRegionTopology')
  // 0.19.0 (docs/labels-0190.md): `around` and Region/Feature sources add about 120 B to the regions; edges,
  // convergence, limb and the projection cache about 900 B to the graticule.
  // 0.23.0: +23 B for labelProjector as core/streamProbe (docs/sphere-0230.md).
  // 0.20.0 (docs/view-0200.md): `within: 'auto'` (viewExtent, about 1.5 kB), the stride and bisection and `offCanvas`
  // add about 2.1 kB to the graticule.
  expect(sizes.graticule).toBeLessThan(6700)
  expect(sizes.all).toBeLessThan(10200)
}, 60000)
