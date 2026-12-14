import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.16.0 lib-data (docs/data-0160.md): the five new entries (/content/repair, /content/union, /data/shapefile,
// /data/contours, /geodesy/locate) are bundled only where they are imported; /content, /data and /geodesy take nothing
// of them, and the options added to auditContentPack (`verbatim`, `nonEntityRefs`, `orphans`) bring no module with them.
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
// Text that only the new modules hold (error messages and report kinds).
const MARKS = {
  repair: '"twist"', union: 'unionRegions:', shapefile: 'dbf: shorter than its header',
  contours: 'contourBands:', locate: 'locateOnSphere:',
}
const ALL = Object.values(MARKS)

test('no import of the existing entries takes anything of the new ones', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack', 'auditContentPack']], ['./content', ['checkRegionTopology', 'snapRegionLayer', 'dissolveRegions']],
    ['./content', ['buildSearchIndex']], ['./data', ['cogSource']], ['./data/topojson', ['topoFeature']],
    ['./geodesy', ['sphereDistance', 'initialBearing']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of ALL) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['repairRegionLayer', 'unionRegions', 'unionRegionGroups']) expect(name in content).toBe(false)
  const data = await import(join(root, pkg.exports['./data'].import))
  for (const name of ['readShapefile', 'readDbf', 'contourLines', 'contourBands']) expect(name in data).toBe(false)
  const geodesy = await import(join(root, pkg.exports['./geodesy'].import))
  expect('locateOnSphere' in geodesy).toBe(false)
}, 60000)

test('each new entry takes only what it needs', async () => {
  const codes = {
    repair: await bundle('./content/repair', ['repairRegionLayer']),
    union: await bundle('./content/union', ['unionRegions', 'unionRegionGroups']),
    shapefile: await bundle('./data/shapefile', ['readShapefile', 'readDbf', 'readProjection']),
    contours: await bundle('./data/contours', ['contourLines', 'contourAreas', 'contourBands']),
    locate: await bundle('./geodesy/locate', ['locateOnSphere']),
  }
  for (const [name, code] of Object.entries(codes)) {
    // Only declared dependencies stay external (earcut comes with snapRegionLayer's module, as for /content).
    for (const [, from] of code.matchAll(/from\s*"([^"]*)"/g)) expect(Object.keys(pkg.dependencies ?? {}), `${name} imports ${from}`).toContain(from)
    for (const [other, mark] of Object.entries(MARKS)) if (other !== name) expect(code, `${name} has ${mark}`).not.toContain(mark)
  }
  // Keep the original JS budgets. Only these two synchronous entry points
  // may embed one specific prebuilt binary, with a separate total budget.
  // 0.23.0 (docs/planar-0230.md): contours 15500 → 15900 for the shared ring assembly (vertex ids, holes at any depth).
  for (const [name, kernel, limit] of [['repair', 'geometry', 28500], ['contours', 'contours', 15900]] as const) {
    const binary = readFileSync(join(root, 'src/native', kernel + 'Binary.ts'), 'utf8').split("'")[1]
    expect(gzipSync(codes[name], {level: 9}).length).toBeLessThan(limit)
    expect(codes[name].includes(binary)).toBe(true)
    codes[name] = codes[name].replace(binary, '')
  }
  const sizes = Object.fromEntries(Object.entries(codes).map(([name, code]) => {
    expect(code.includes('AGFzbQ')).toBe(false)
    return [name, gzipSync(code, {level: 9}).length]
  }))
  expect(sizes.repair).toBeLessThan(12000)
  expect(sizes.union).toBeLessThan(4500)
  expect(sizes.shapefile).toBeLessThan(3200)
  // 0.23.0 (docs/planar-0230.md): shared ring assembly (/content/nestRings: holes at any depth, vertex ids instead of
  // string keys) and bisected cuts, for 2.9–5.1× faster contours: +~720 B.
  expect(sizes.contours).toBeLessThan(3800)
  expect(sizes.locate).toBeLessThan(4200)
}, 60000)
