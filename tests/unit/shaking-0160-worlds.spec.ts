import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.16.0 lib-worlds (docs/worlds-0160.md): the three new entries (/content/seeds, /content/days, /content/frames) are
// bundled only where they are imported. /content and the other entries take nothing of them (d3 external, as in
// docs/entry-sizes.md), and each new entry takes nothing it does not need.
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
const MARKS = ['seedPartition:', 'Day calendar', 'a local plane needs']

test('no import of the existing entries takes anything of the new ones', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack', 'indexChronoScale']], ['./content', ['checkRegionTopology', 'buildRegionTopology', 'refineRegionLayer', 'snapRegionLayer']],
    ['./content', ['formatTime', 'createTimeIndex', 'defineWorld', 'frameOf']], ['./overlays', ['createRegionPainter', 'placeMapLabels', 'mapLabelBoxes']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of MARKS) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  // /content as a whole is not one of the new entries' importers either.
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['seedPartition', 'createDayCalendar', 'frameConverter', 'frameToParent']) expect(name in content).toBe(false)
}, 60000)

test('each new entry takes only what it needs', async () => {
  const seeds = await bundle('./content/seeds', ['seedPartition'])
  expect(seeds).toContain('seedPartition:')
  for (const mark of ['Day calendar', 'a local plane needs']) expect(seeds).not.toContain(mark)
  expect(seeds).not.toMatch(/from\s*"(d3-geo|earcut)"/)
  const days = await bundle('./content/days', ['createDayCalendar', 'formatDay', 'dayToAxis'])
  expect(days).not.toMatch(/from\s*"/)
  expect(days).not.toContain('january')
  const frames = await bundle('./content/frames', ['frameConverter'])
  expect(frames).not.toMatch(/from\s*"/)
  // Small enough to ship on a first screen: gzip sizes of these probes stay under these bounds.
  const sizes = Object.fromEntries([['seeds', seeds], ['days', days], ['frames', frames]].map(([name, code]) => [name, gzipSync(code, {level: 9}).length]))
  // 0.18.0: +0.7 kB for cells past a hemisphere (docs/bodies-0180.md).
  // 0.23.0 (docs/planar-0230.md): holes nested by /content/nestRings instead of an inline copy: +~850 B.
  expect(sizes.seeds).toBeLessThan(9400)
  expect(sizes.days).toBeLessThan(2500)
  // 0.23.0: +0.1 kB for core/sphereMath's destination, central angle and bearing in place of inline formulas (docs/sphere-0230.md).
  // 0.24.0: +4 B for the cylindrical link as one cylindricalChart (docs/geo-0240.md).
  // 0.25.0: the byte limit of frames is gone (no budgets this round; local-plane unitsPerDegree adds ~100 B gzip).
}, 60000)
