import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.20.0 lib-model (docs/model-0200.md): the precision table, frame metric, the new facets, shared evidence sources and
// the slots of a year stay out of the imports that do not use them. Needs `bun run build:lib` (dist).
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
const gz = (text: string) => gzipSync(text, {level: 9}).length
// Text that only the new code holds.
const MARKS = {
  precisions: '大洲级', precisionCheck: 'unknown placement precision', metric: '"arrangement"', relativeFrame: 'describe the place with toward',
  cites: 'name:"cites"', shared: 'kept for the shared sources', openFar: '" or more"', frameCheck: 'a frame without distances cannot be measured',
}

test('existing imports take nothing of the new code they do not use', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack']], ['./content', ['createRegistry']], ['./content', ['auditContentPack']], ['./content', ['outlineContentPack']],
    ['./content/frames', ['frameToParent', 'frameConverter']], ['./content/frames', ['nestedLayout']],
    ['./content/model', ['formatLocator', 'placementLabel']], ['./content/model', ['placeGroups']], ['./content/model', ['sourcePointers', 'formatSourcePointer']],
    ['./content/search-facets', ['searchFacetsOf', 'facetFilter']], ['./content/search-facets', ['facetFilter']],
    ['./content/evidence-chunks', ['createEvidenceLoader']], ['./content/days', ['createDayCalendar', 'formatDay']],
    ['./react/model', ['PlacementBadge']], ['./react/model', ['PlacementLegend']], ['./react/model', ['NameCard']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const [name, mark] of Object.entries(MARKS)) expect(code, `${entry} ${symbols} has ${name}`).not.toContain(mark)
  }
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['placementPrecision', 'PLACEMENT_PRECISIONS', 'formatPlacement', 'frameMetric', 'citesFacet', 'yearSlots']) expect(name in content).toBe(false)
}, 90000)

test('the new functions carry what they need', async () => {
  const placement = await bundle('./content/model', ['formatPlacement', 'placementRadiusM'])
  expect(placement).toContain(MARKS.precisions)
  expect(placement).not.toContain(MARKS.precisionCheck)
  const profile = await bundle('./content/model', ['modelProfile'])
  for (const mark of [MARKS.precisionCheck, MARKS.frameCheck]) expect(profile).toContain(mark)
  const metric = await bundle('./content/frames', ['frameMetric'])
  expect(metric).toContain(MARKS.metric)
  const facets = await bundle('./content/search-facets', ['citesFacet', 'sourceFacet', 'precisionFacet'])
  expect(facets).toContain(MARKS.cites)
  const split = await bundle('./content/evidence-chunks', ['splitEvidence'])
  expect(split).toContain(MARKS.shared)
  const placing = await bundle('./content/placing', ['placeDescribed'])
  expect(placing).toContain(MARKS.relativeFrame)
  const time = await bundle('./react/model', ['TimeText'])
  expect(time).toContain(MARKS.openFar)
  const sizes = {
    placement: gz(placement), profile: gz(profile), metric: gz(metric), facets: gz(facets), split: gz(split), placing: gz(placing), time: gz(time),
    slots: gz(await bundle('./content/days', ['yearSlots'])),
  }
  console.log('0.20 model probes (gzip B)', JSON.stringify(sizes))
  expect(sizes.placement).toBeLessThan(1200)
  // 0.24.0: +~430 B for the checks of line-place sections (PlaceRef.sections, docs/content-0240.md): 6,798 B measured.
  // 0.25.0: the byte limit of the model profile is gone (no budgets this round; stricter names-only checks, docs/content-0250.md).
  expect(sizes.metric).toBeLessThan(300)
  expect(sizes.facets).toBeLessThan(1500)
  expect(sizes.split).toBeLessThan(2500)
  // 0.24.0: +~370 B for the where shorthand and roundAnchors (docs/content-0240.md): 6,302 B measured.
  expect(sizes.placing).toBeLessThan(6450)
  expect(sizes.time).toBeLessThan(3400)
  expect(sizes.slots).toBeLessThan(250)
}, 90000)
