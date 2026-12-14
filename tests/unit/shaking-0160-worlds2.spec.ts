import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.16.0 lib-worlds2 (docs/worlds2-0160.md): the three new entries (/content/antimeridian, /content/nearest,
// /content/transform) are bundled only where they are imported; /content and /overlays take nothing of them, and the
// options added to existing functions (`seams`, `labelBoxes`, `datings`, `fixed`) bring no module with them.
// Needs `bun run build:lib` (dist), as the other shaking tests.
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
const MARKS = ['splitAtAntimeridian:', 'nearestRegion:', 'transformRegionLayer:']

test('no import of the existing entries takes anything of the new ones', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack', 'indexChronoScale']], ['./content', ['checkRegionTopology', 'buildRegionTopology', 'refineRegionLayer', 'regionAt']],
    ['./content', ['outlineContentPack', 'fillContentOutline']], ['./content/seeds', ['seedPartition']],
    ['./overlays', ['createRegionPainter', 'drawRegions', 'placeMapLabels']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of MARKS) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['splitAtAntimeridian', 'splitLayerAtAntimeridian', 'isSeamEdge', 'isSeamStep', 'nearestRegion', 'transformRegionLayer', 'densifyEdge']) expect(name in content).toBe(false)
}, 60000)

test('each new entry takes only what it needs', async () => {
  const antimeridian = await bundle('./content/antimeridian', ['splitLayerAtAntimeridian', 'isSeamEdge', 'isSeamStep'])
  expect(antimeridian).not.toMatch(/from\s*"/)
  for (const mark of ['nearestRegion:', 'transformRegionLayer:']) expect(antimeridian).not.toContain(mark)
  const nearest = await bundle('./content/nearest', ['nearestRegion'])
  expect(nearest).not.toMatch(/from\s*"/)
  for (const mark of ['splitAtAntimeridian:', 'transformRegionLayer:', 'checkRegionTopology']) expect(nearest).not.toContain(mark)
  const transform = await bundle('./content/transform', ['transformRegionLayer'])
  expect(transform).not.toMatch(/from\s*"/)
  const sizes = Object.fromEntries([['antimeridian', antimeridian], ['nearest', nearest], ['transform', transform]].map(([name, code]) => [name, gzipSync(code, {level: 9}).length]))
  expect(sizes.antimeridian).toBeLessThan(2500)
  expect(sizes.nearest).toBeLessThan(4000)
  expect(sizes.transform).toBeLessThan(1000)
}, 60000)
