import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.15.6's order, step, side, the clip test of seamLabels and boxes that touch live in graticuleLabels, and keepSelection
// in VectorEditor: an application importing other names of /guides or /editor bundles none of it and is no larger than
// in 0.15.5 (minified bytes measured on ca94858's dist, d3 external as in docs/entry-sizes.md).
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
const gzip = (text: string) => gzipSync(text, {level: 9}).length

// [entry, symbols, minified bytes in 0.15.5, a string only the new code has]
const probes: [string, string[], number, string][] = [
  // 0.23.0: +45 for the shared wrapLongitude of core/angles (with its seam argument) (docs/sphere-0230.md).
  ['./guides', ['graticule'], 1102 + 45, 'Label steps'],
  ['./guides', ['graticule', 'graticuleText'], 1262 + 45, 'Label steps'],
  ['./guides', ['terminator', 'nightHemisphere'], 500, 'Label steps'],
  // 0.23.0: +240 for the shared stream probe of core/streamProbe (point call written out in `project` for speed) (docs/sphere-0230.md).
  ['./guides', ['scaleBar'], 1182 + 240, 'Label steps'],
  // 0.18.0: +246 for the replace-features command of the topology edits (docs/edit-0180.md)
  // 0.23.0: +39 B for the box sweep of selfIntersection (docs/planar-0230.md); +1183 for the library's one winding
  // (windPolygonForD3; d3's geoArea was external and free here) and the atan2 interpolation (docs/sphere-0230.md).
  ['./editor', ['createEditState', 'execute', 'undo', 'redo'], 8080 + 1183, 'keepSelection'],
  // 0.18.0: +190 for a list of exclusions and the snap index's hook (docs/edit-0180.md)
  // 0.23.0: +21 B, ringsContain over pointInRings of /geometry/planar; +429 for the shared stream probe and core/sphereMath (docs/sphere-0230.md).
  ['./editor', ['pickFeature', 'snapPointer'], 5070 + 429, 'keepSelection'],
]
for (const [entry, symbols, bytes, marker] of probes) test(`${entry} ${symbols.join(', ')} is no larger than in 0.15.5`, async () => {
  const code = await bundle(entry, symbols)
  expect(code).not.toContain(marker)
  expect(code.length).toBeLessThanOrEqual(bytes)
  expect(gzip(code)).toBeLessThan(bytes)
}, 30000)
test('the new code is where it should be', async () => {
  expect(await bundle('./guides', ['graticuleLabels'])).toContain('Label steps')
  expect(await bundle('./editor', ['VectorEditor'])).toContain('keepSelection')
}, 30000)
