import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.18.0 lib-ui (docs/ui-0180.md): /react/model is an entry of its own and each component brings only what it uses;
// /react/content, /content's search and /site's router take nothing of the new code they do not use; the search
// facets are their own entry. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[], target: 'browser' | 'node' = 'browser') {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target, format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const gz = (code: string) => gzipSync(code, {level: 9}).length
// Text that only each component holds.
const MARKS = {
  placement: 'oc-placement-glyph', locator: 'checked in the source', verification: '已核' as const, card: 'oc-name-card', time: 'oc-time-relative',
  eras: 'oc-eras', nesting: 'evenodd', facets: 'orbcraft.facets/v1', budget: 'no first-screen files found', perf: 'was not measured', model: 'names-only pack does not carry' as const,
}
const ALL = Object.values(MARKS)

test('each component of /react/model brings only its own code', async () => {
  const sizes: Record<string, number> = {}
  for (const [symbols, keeps] of [
    [['PlacementBadge'], ['placement']], [['VerificationMark'], ['verification']], [['LocatorCite'], ['locator']],
    [['NameCard'], ['card', 'placement', 'verification', 'locator']], [['TimeText'], ['time']], [['EraList'], ['eras']], [['NestingDiagram'], ['nesting']],
  ] as const) {
    const code = await bundle('./react/model', symbols)
    for (const [name, mark] of Object.entries(MARKS)) expect(code.includes(mark), `${symbols} has ${name}`).toBe((keeps as readonly string[]).includes(name))
    for (const [, from] of code.matchAll(/from\s*"([^"]*)"/g)) expect(from, `${symbols} imports ${from}`).toMatch(/^react(\/|$)/)
    sizes[symbols.join(', ')] = gz(code)
  }
  console.log('/react/model probes (gzip B)', JSON.stringify(sizes))
  // 0.24.0: the registry's wording (relabel) in the lookups, +~115 / +~180 B (docs/content-0240.md): 1,118 and 735 B measured.
  expect(sizes.PlacementBadge).toBeLessThan(1150)
  expect(sizes.VerificationMark).toBeLessThan(800)
  expect(sizes.LocatorCite).toBeLessThan(1800)
  // 0.25.0: the byte limit of NameCard is gone (no budgets this round; it now shows source pointers with LocatorCite, docs/content-0250.md).
  expect(sizes.TimeText).toBeLessThan(3200)
  // 0.25.0: the byte limit of NestingDiagram is gone (no budgets this round; it now draws sections, docs/content-0250.md).
}, 60000)

test('the existing entries take nothing of the new code', async () => {
  for (const [entry, symbols, target] of [
    ['./react/content', ['TimeAxis', 'NameList', 'EvidenceList'], 'browser'], ['./content', ['buildSearchIndex', 'searchContent', 'searchDocumentsOf'], 'browser'],
    ['./content', ['createScanSearch'], 'browser'], ['./content/model', ['formatLocator', 'placementLabel'], 'browser'], ['./site', ['routeVercel', 'lintVercelConfig'], 'node'],
    ['./site', ['serveVercel'], 'node'],
  ] as const) {
    const code = await bundle(entry, symbols, target)
    // 0.24.0: NameList shows each name's verification with VerificationMark (westeros #5, docs/content-0240.md).
    const own: string[] = entry === './react/content' ? [MARKS.verification] : []
    for (const mark of ALL.filter(m => m !== MARKS.model && !own.includes(m))) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
}, 60000)

test('search facets: a filter alone is small; ./site budget and perf come only when imported', async () => {
  const filter = await bundle('./content/search-facets', ['facetFilter'])
  expect(filter).not.toContain('verification')
  expect(gz(filter)).toBeLessThan(400)
  const facets = await bundle('./content/search-facets', ['searchFacetsOf', 'facetFilter'])
  expect(facets).toContain(MARKS.facets)
  expect(gz(facets)).toBeLessThan(1600)
  const budget = await bundle('./site', ['measureFirstScreen'], 'node')
  expect(budget).toContain(MARKS.budget)
  expect(budget).not.toContain(MARKS.perf)
  const perf = await bundle('./site', ['checkPerfBudgets'], 'node')
  expect(perf).toContain(MARKS.perf)
  expect(perf).not.toContain(MARKS.budget)
  expect(perf).not.toContain('application/geo+json')
}, 60000)
