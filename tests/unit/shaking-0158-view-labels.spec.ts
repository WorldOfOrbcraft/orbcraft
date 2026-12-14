import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.15.8 (docs/view-labels-0158.md): the culling by the canvas of a map of a sphere (#68) lives in regions.ts, out of
// what drawPlaneRegions shares with drawRegions; mapLabelBoxes and graticuleLabelBoxes (#57) are functions of their
// own. An application that imports none of them bundles none of it and is no larger than in 0.15.7 (minified bytes
// measured on a7cf5ba's dist, d3 external as in docs/entry-sizes.md).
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

// The canvas is given to the projection as a clip rectangle only by canvasView: `clipExtent([[` is its mark.
const CANVAS = 'clipExtent([[', BOXES = 'graticuleLabelBoxes needs'
// [entry, symbols, minified bytes in 0.15.7, a string only the new code has]
const probes: [string, string[], number, string][] = [
  ['./overlays', ['drawPlaneRegions'], 9047, CANVAS],
  ['./overlays', ['drawPlaneRegions', 'warmPlaneRegionPaths', 'planeFrameProjection'], 10716, CANVAS],
  ['./overlays', ['placeMapLabels'], 671, CANVAS],
  ['./view', ['placeMapLabels'], 704, CANVAS],
  // 0.18.0: +268 B, the lobed maps' branch of sphereView and capState and the probes off whole degrees (docs/proj-0180.md).
  // 0.23.0: +64 for the one winding of geodesy/sphereWinding in place of the overlays' shorter copy (docs/sphere-0230.md).
  ['./overlays', ['viewGeometry'], 38918 + 64, CANVAS],
  // 0.23.0: +45 for the shared wrapLongitude of core/angles (with its seam argument) (docs/sphere-0230.md).
  ['./guides', ['graticule', 'graticuleText'], 1262 + 45, BOXES],
  // 0.23.0: +240 for the shared stream probe of core/streamProbe (point call written out in `project` for speed) (docs/sphere-0230.md).
  ['./guides', ['scaleBar'], 1182 + 240, BOXES],
]
for (const [entry, symbols, bytes, marker] of probes) test(`${entry} ${symbols.join(', ')} is no larger than in 0.15.7`, async () => {
  const code = await bundle(entry, symbols)
  expect(code).not.toContain(marker)
  expect(code.length).toBeLessThanOrEqual(bytes)
}, 30000)
test('the new code is where it should be', async () => {
  expect(await bundle('./overlays', ['drawRegions'])).toContain(CANVAS)
  expect(await bundle('./overlays', ['createRegionPainter'])).toContain(CANVAS)
  expect(await bundle('./guides', ['graticuleLabels'])).not.toContain(BOXES)
  expect(await bundle('./guides', ['graticuleLabelBoxes'])).toContain(BOXES)
}, 30000)
