import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.17.0 lib-model (docs/model-0170.md): the checks, resolvers and formatters of the newer content-model fields live in
// /content/model; /content keeps only what outlines, merges and the audit's reference checks need, and the nesting
// layout of /content/frames is bundled only where it is imported. Needs `bun run build:lib` (dist).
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
  names: 'names-only pack does not carry', locators: 'locator needs one of', placements: 'Stated in the work', relative: 'anchors form a cycle',
  ordinal: 'is not younger than', rules: 'model-counts', nameTable: 'no standing for', layout: '"rings"',
}
const ALL = Object.values(MARKS)

test('the existing entries take nothing of /content/model', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack']], ['./content', ['parseContentPack', 'auditContentPack']], ['./content', ['outlineContentPack', 'fillContentOutline']],
    ['./content', ['buildSearchIndex', 'searchDocumentsOf']], ['./content', ['formatTime', 'defineWorld']], ['./content/frames', ['frameToParent', 'frameConverter']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of ALL) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['modelProfile', 'modelProblems', 'textPolicyProblems', 'resolveRelativeTimes', 'nameRecordsFrom', 'eraInterval', 'relativeInterval', 'nestedLayout']) expect(name in content).toBe(false)
  expect(content.MODEL_PROFILE).toBe('orbcraft.model')
}, 60000)

test('/content/model and the nesting helpers take only what they need', async () => {
  const model = await bundle('./content/model', ['modelProfile'])
  for (const mark of [MARKS.names, MARKS.locators, MARKS.placements, 'bounds differ', MARKS.rules]) expect(model).toContain(mark)
  // Checking does not bring the resolvers, formatters, name tables or layouts.
  for (const mark of [MARKS.relative, MARKS.nameTable, 'vol. ', '不到']) expect(model, `modelProfile has ${mark}`).not.toContain(mark)
  const format = await bundle('./content/model', ['formatLocator', 'formatRelativeTime'])
  for (const mark of [MARKS.names, MARKS.rules, MARKS.relative]) expect(format).not.toContain(mark)
  const layout = await bundle('./content/frames', ['nestedLayout', 'frameTree'])
  expect(layout).not.toContain('a local-plane link needs a plane frame')
  for (const [, from] of model.matchAll(/from\s*"([^"]*)"/g)) expect(Object.keys(pkg.dependencies ?? {})).toContain(from)
  const sizes = {
    profile: gzipSync(model, {level: 9}).length, format: gzipSync(format, {level: 9}).length, layout: gzipSync(layout, {level: 9}).length,
    all: gzipSync(await bundle('./content/model', ['modelProfile', 'resolveRelativeTimes', 'formatLocator', 'formatRelativeTime', 'realmTree', 'placeStacks', 'nameRecordsFrom', 'eraInterval']), {level: 9}).length,
  }
  // 0.20.0: placement precision, frames without distances and open far ends in the checks (docs/model-0200.md).
  // 0.24.0: +~430 B for the checks of line-place sections (PlaceRef.sections, docs/content-0240.md): 6,798 B measured.
  // 0.25.0: the byte limit of the model profile is gone (no budgets this round; stricter names-only checks, docs/content-0250.md).
  expect(sizes.format).toBeLessThan(1700)
  // 0.19.0: +141 B for the padding and header checks (#144, docs/model-0190.md).
  expect(sizes.layout).toBeLessThan(1300)
  // 0.19.0: two-ended relative spans, source pointers and place shapes in the checks and the resolver (docs/model-0190.md).
  // 0.20.0: the same in checks and resolver, +~440 B (docs/model-0200.md).
  // 0.25.0: the byte limit of all model functions together is gone (no budgets this round, docs/content-0250.md).
}, 60000)
