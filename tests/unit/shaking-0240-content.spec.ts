import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.24.0 lib-content (docs/content-0240.md): the new functions are bundled only where they are used. The probes bundle
// the source of each entry with identifiers kept, so they can look for functions by name (the built files are minified;
// their byte counts, before and after, are in docs/content-0240.md); d3 and React stay external as in
// docs/entry-sizes.md.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const SOURCES: Record<string, string> = {
  './content': 'src/content/index.ts', './content/placing': 'src/content/placing.ts', './content/model': 'src/content/model.ts', './labels': 'src/labels/index.ts',
}
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, SOURCES[entry]).split('\\').join('/'))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: {whitespace: true, syntax: true, identifiers: false}, target: 'browser', format: 'esm', external})
    if (!result.success) throw new AggregateError(result.logs, 'bundle failed')
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}

test('round-trip equality, the shorthand and the label offsets stay out of the imports that do not use them', async () => {
  for (const symbols of [['encodeRegionLayers', 'decodeRegionLayers'], ['parseContentPack', 'indexChronoScale'], ['localized']]) {
    const code = await bundle('./content', symbols)
    for (const name of ['sameRing', 'sameRegionLayers', 'mergeRelabel', 'NAME_VERIFICATION_LABELS']) expect(code).not.toContain(name)
  }
  const same = await bundle('./content', ['sameRegionLayers'])
  expect(same).toContain('sameRing')
  expect(same).not.toContain('encodeRegionTopology')
  for (const symbols of [['layoutLabels'], ['pointLabelCandidates'], ['graticuleLabelRequests']]) {
    expect(await bundle('./labels', symbols)).not.toContain('offsetLabelCandidates')
  }
  expect(await bundle('./labels', ['regionLabelCandidates'])).toContain('offsetLabelCandidates')
  expect(await bundle('./content/placing', ['placedRef', 'lineAnchor'])).not.toContain('expandWhere')
  expect(await bundle('./content/model', ['placementDescription'])).not.toContain('placeSectionProblem')
  // A registry without wording does not carry the built-in label tables.
  const registry = await bundle('./content', ['createRegistry'])
  expect(registry).toContain('mergeRelabel')
  expect(registry).not.toContain('Coined by this site')
  expect(registry).not.toContain('PLACEMENT_PRECISIONS')
}, 120000)
