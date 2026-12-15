import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gzipSync} from 'node:zlib'

// 0.19.0 lib-model (docs/model-0190.md): placing from descriptions and evidence chunks are entries of their own, the
// section layout is a function of its own, and the new model helpers stay out of what checking needs. Needs
// `bun run build:lib` (dist).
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
  placing: 'is described through itself', describers: 'its label point', evidence: 'orbcraft.evidence-manifest/v1' as const, section: '"below"',
  descriptions: 'Worked out by the editors', pointers: 'unknown source', span: 'the relative ends cross'
}

test('existing imports take nothing of the new code they do not use', async () => {
  for (const [entry, symbols] of [
    ['./content', ['parseContentPack']], ['./content', ['outlineContentPack', 'fillContentOutline']], ['./content', ['auditContentPack']],
    ['./content', ['splitContentPack', 'contentPackManifest']], ['./content/frames', ['frameToParent', 'frameConverter']], ['./content/frames', ['nestedLayout', 'frameTree']],
    // 0.25.0: NestingDiagram draws sections (layout="section"), so it holds sectionLayout; it left this list (docs/content-0250.md).
    ['./content/model', ['formatLocator', 'formatRelativeTime']], ['./react/model', ['PlacementLegend']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const mark of [MARKS.placing, MARKS.describers, MARKS.evidence, MARKS.section, MARKS.descriptions, MARKS.span]) expect(code, `${entry} ${symbols} has ${mark}`).not.toContain(mark)
  }
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['placeDescribed', 'splitEvidence', 'createEvidenceLoader', 'sectionLayout', 'placeGroups', 'sourcePointers']) expect(name in content).toBe(false)
}, 60000)

test('the new entries and functions carry only themselves', async () => {
  const placing = await bundle('./content/placing', ['placeDescribed', 'placedRef'])
  for (const mark of [MARKS.placing, MARKS.describers]) expect(placing).toContain(mark)
  for (const mark of [MARKS.evidence, MARKS.span, MARKS.pointers, 'validateContentPack']) expect(placing).not.toContain(mark)
  const loader = await bundle('./content/evidence-chunks', ['createEvidenceLoader', 'evidenceChunkOf'])
  expect(loader).toContain('subject index')
  // A page that reads evidence does not carry the writer (serialization, digests).
  expect(loader).not.toContain('SHA-256')
  const section = await bundle('./content/frames', ['sectionLayout'])
  expect(section).toContain(MARKS.section)
  expect(section).not.toContain('a local-plane link needs a plane frame')
  const profile = await bundle('./content/model', ['modelProfile'])
  for (const mark of [MARKS.descriptions, 'halfway between']) expect(profile, `modelProfile has ${mark}`).not.toContain(mark)
  const groups = await bundle('./content/model', ['placeGroups'])
  for (const mark of [MARKS.pointers, MARKS.descriptions]) expect(groups).not.toContain(mark)
  const sizes = {
    placing: gz(placing), loader: gz(loader), split: gz(await bundle('./content/evidence-chunks', ['splitEvidence'])), section: gz(section),
    groups: gz(groups), describe: gz(await bundle('./content/model', ['placementDescription'])), pointers: gz(await bundle('./content/model', ['sourcePointers', 'formatSourcePointer'])),
    profile: gz(profile),
  }
  // 0.23.0: +69 B for core/sphereMath (atan2 interpolation, central angle) in place of acos and the haversine (docs/sphere-0230.md).
  // After the merge with the runtime and planar lines (shared core/random, planar rings) placing measured 6014 B.
  // 0.24.0: +~370 B for the where shorthand and roundAnchors (expandWhere, docs/content-0240.md): 6,385 B measured.
  expect(sizes.placing).toBeLessThan(6450)
  expect(sizes.loader).toBeLessThan(1100)
  expect(sizes.split).toBeLessThan(2300)
  expect(sizes.section).toBeLessThan(1300)
  expect(sizes.groups).toBeLessThan(600)
  expect(sizes.describe).toBeLessThan(1500)
  expect(sizes.pointers).toBeLessThan(2200)
  // 0.20.0: placement precision, frames without distances, open far ends (docs/model-0200.md).
  // 0.24.0: +~430 B for the checks of line-place sections (docs/content-0240.md): 6,798 B measured.
  // 0.25.0: the byte limit of the model profile is gone (no budgets this round; stricter names-only checks, docs/content-0250.md).
}, 60000)
