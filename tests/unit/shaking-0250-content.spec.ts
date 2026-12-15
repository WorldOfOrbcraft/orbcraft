import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.25.0 lib-content (docs/content-0250.md): the new functions are bundled only where they are used. Bundles of the
// entry sources with identifiers kept, so the probes can look for functions by name; d3 and React external. No byte
// limits (the 0.25 round dropped them): these are structural checks.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const SOURCES: Record<string, string> = {
  './content': 'src/content/index.ts', './content/model': 'src/content/model.ts', './content/frames': 'src/content/frames.ts',
  './react/content': 'src/react/content/index.ts', './react/model': 'src/react/model/index.ts'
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
const NEW = ['fromJson', 'JsonShapeError', 'calendarTicks', 'windowOfYears', 'datingsDisagree', 'claimNatureLabel', 'Illustrative', 'compareFrameConversion', 'readsLikeSentence', 'citationLocator']

test('the 0.25 content additions stay out of the imports that do not use them', async () => {
  for (const symbols of [['encodeRegionLayers', 'decodeRegionLayers'], ['parseContentPack', 'indexChronoScale'], ['localized'], ['createRegistry'], ['formatTime', 'fictionalTimeSystem']]) {
    const code = await bundle('./content', symbols)
    for (const name of NEW) expect(code).not.toContain(name)
  }
  expect(await bundle('./content', ['fromJson'])).not.toContain('validateContentPack')
  const frames = await bundle('./content/frames', ['frameConverter'])
  for (const name of ['compareFrameConversion', 'sectionLayout', 'samplePoints']) expect(frames).not.toContain(name)
  expect(await bundle('./content/frames', ['nestedLayout'])).not.toContain('sectionLayout')
  expect(await bundle('./react/model', ['NestingDiagram'])).toContain('sectionLayout')
  expect(await bundle('./content/model', ['placementDescription'])).not.toContain('readsLikeSentence')
  expect(await bundle('./content/model', ['formatLocator'])).toContain('citationLocator')
  expect(await bundle('./content/model', ['formatLocator'])).not.toContain('readsLikeSentence')
  // React: the time axis does not carry the tick helpers, the ledger not the nature table, the badge not the locators.
  const axis = await bundle('./react/content', ['TimeAxis'])
  for (const name of ['calendarTicks', 'windowOfYears', 'datingsDisagree']) expect(axis).not.toContain(name)
  expect(await bundle('./react/content', ['EventLedger'])).not.toContain('Illustrative')
  expect(await bundle('./react/content', ['Datings'])).toContain('datingsDisagree')
  expect(await bundle('./react/model', ['VerificationMark'])).not.toContain('sourcePointers')
  expect(await bundle('./react/model', ['PlacementBadge'])).not.toContain('citationLocator')
  expect(await bundle('./react/model', ['NameCard'])).toContain('sourcePointers')
}, 180000)
