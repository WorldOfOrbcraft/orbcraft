import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.17.0 lib-geometry (docs/geometry-0170.md): the new entries (/content/levels, /content/sphere-surface) and the
// new guard of /content/repair are bundled only where they are imported; sphereArea, repairRegionLayer and the
// /content functions take nothing of them. Needs `bun run build:lib` (dist), as the other shaking tests.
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
// Text that only the new code holds.
const MARKS = ['encodeDetailSet:', 'no detail level', 'after repair', 'topology problem']

test('no import of the existing entries takes anything of the new code', async () => {
  for (const [entry, symbols] of [
    ['./content', ['encodeRegionLayers', 'decodeRegionLayers', 'refineRegionLayer', 'createEdgeRefiner']], ['./content', ['encodeRecords', 'decodeRecords']],
    ['./content/repair', ['repairRegionLayer']], ['./content/seeds', ['seedPartition']], ['./content/antimeridian', ['splitLayerAtAntimeridian']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of MARKS) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
    expect(code, `${entry} ${symbols} has the sphere surface`).not.toContain('Math.tan(Math.acos(')
  }
  // sphereArea and sphereCentroid stay the d3 calls they were: windForSphere is not in them.
  const area = await bundle('./geodesy', ['sphereArea', 'sphereCentroid'])
  expect(area).not.toContain('FeatureCollection')
  expect(gzipSync(area, {level: 9}).length).toBeLessThan(300)
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['encodeDetailSet', 'regionDetailEncoder', 'recordDetailEncoder', 'createDetailLoader', 'chooseDetailLevel', 'sphereSurface', 'roundingGuard']) expect(name in content).toBe(false)
}, 60000)

test('each new entry takes only what it needs', async () => {
  const surface = await bundle('./content/sphere-surface', ['sphereSurface'])
  expect(surface).not.toMatch(/from\s*"/)
  // 0.18.0: +0.6 kB for trigonometry that is the same on every engine (docs/bodies-0180.md).
  expect(gzipSync(surface, {level: 9}).length).toBeLessThan(1800)
  // The loader alone carries no encoder: it decodes through the caller's function.
  const loader = await bundle('./content/levels', ['createDetailLoader', 'chooseDetailLevel', 'degreesPerPixel'])
  expect(loader).not.toContain('ORBT')
  expect(gzipSync(loader, {level: 9}).length).toBeLessThan(700)
  const records = await bundle('./content/levels', ['encodeDetailSet', 'recordDetailEncoder'])
  expect(records).not.toContain('checkRegionTopology')
  for (const mark of ['after repair', 'emptied']) expect(records).not.toContain(mark)
  const guard = await bundle('./content/repair', ['roundingGuard'])
  expect(guard).toContain('after repair')
}, 60000)
