import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.19.0 lib-geometry (docs/geometry-0190.md): the distance cells (/content/seed-distance), nestRings and the region
// raster (/raster/regions) are bundled only where they are imported. Needs `bun run build:lib` (dist).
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

test('existing imports take nothing of the new code', async () => {
  const seeds = await bundle('./content/seeds', ['seedPartition'])
  for (const mark of ['distanceCells', 'resolution must be', 'warp']) expect(seeds).not.toContain(mark)
  const union = await bundle('./content/union', ['unionRegions', 'unionRegionGroups'])
  expect(union).not.toContain('.reverse()')
  const worker = await bundle('./raster/worker', ['serveMapRaster'])
  expect(worker).not.toContain('pickable')
  expect(worker).not.toMatch(/createRegionPainter|decodeRegionTopology/)
}, 60000)

test('the new entries carry their own code', async () => {
  const cells = await bundle('./content/seed-distance', ['distanceCells'])
  expect(cells).toContain('resolution must be')
  expect(cells).not.toMatch(/from\s*"/)
  const regions = await bundle('./raster/regions', ['serveRegionRaster'])
  expect(regions).toContain('pickable')
}, 60000)
