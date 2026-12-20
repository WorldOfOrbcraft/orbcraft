import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.24.0 lib-geo (docs/geo-0240.md): the whole-grid hillshade, polar caps, distances from an outline and the
// cylindrical chart stay out of the imports that do not use them. Needs `bun run build:lib` (dist).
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
const MARKS = {
  grid: 'hillshadeGrid needs', wasmGrid: 'hillshade_grid', polar: 'A polar edge',
  outline: 'A distance from an outline', chart: 'toSphere',
}

test('existing imports take nothing of the new code they do not use', async () => {
  for (const [entry, symbols] of [
    ['./terrain', ['renderTerrain']], ['./terrain', ['shadeTerrainPoints']], ['./terrain', ['sampleElevation']], ['./terrain', ['generateTerrain']],
    ['./geodesy', ['windForSphere']], ['./geodesy', ['sphereArea', 'sphereCentroid']], ['./geodesy', ['sphereDistance']],
    ['./content/frames', ['nestedLayout']], ['./content/frames', ['frameMetric']], ['./content/antimeridian', ['isSeamStep']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const [name, mark] of Object.entries(MARKS)) expect(code, `${entry} ${symbols} has ${name}`).not.toContain(mark)
  }
}, 90000)

test('the new functions carry what they need, and detailPixels no WASM grid kernel', async () => {
  // 0.45: hillshadeGrid runs a TypeScript port of the crate, so it carries the checks but no WASM grid kernel.
  const grid = await bundle('./terrain', ['hillshadeGrid'])
  expect(grid).toContain(MARKS.grid)
  expect(grid).not.toContain(MARKS.wasmGrid)
  const detail = await bundle('./terrain', ['detailPixels'])
  for (const mark of [MARKS.grid, MARKS.wasmGrid]) expect(detail).not.toContain(mark)
  const cap = await bundle('./geodesy', ['polarCap'])
  expect(cap).toContain(MARKS.polar)
  expect(cap).not.toContain(MARKS.outline)
  const inside = await bundle('./geodesy', ['sphereInsideBy'])
  expect(inside).toContain(MARKS.outline)
  expect(inside).not.toContain(MARKS.polar)
  expect(await bundle('./content/frames', ['frameToParent'])).toContain(MARKS.chart)
}, 90000)
