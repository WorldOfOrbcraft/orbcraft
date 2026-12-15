import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.15.6's order, step, side, the clip test of seamLabels and boxes that touch live in graticuleLabels, and keepSelection
// in VectorEditor: an application importing other names of /guides or /editor bundles none of it and is no larger than
// in 0.15.5 (minified bytes measured on ca94858's dist, d3 external as in docs/entry-sizes.md).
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
// [entry, symbols, a string only the new code has]. 0.25.0 (docs/nobudget-0250.md): the byte ceilings against
// 0.15.5 are gone; the marks are the check, and tools/perf/entry-sizes.ts measures the sizes.
const probes: [string, string[], string][] = [
  ['./guides', ['graticule'], 'Label steps'],
  ['./guides', ['graticule', 'graticuleText'], 'Label steps'],
  ['./guides', ['terminator', 'nightHemisphere'], 'Label steps'],
  ['./guides', ['scaleBar'], 'Label steps'],
  ['./editor', ['createEditState', 'execute', 'undo', 'redo'], 'keepSelection'],
  ['./editor', ['pickFeature', 'snapPointer'], 'keepSelection'],
]
for (const [entry, symbols, marker] of probes) test(`${entry} ${symbols.join(', ')} carries none of the new code`, async () => {
  expect(await bundle(entry, symbols)).not.toContain(marker)
}, 30000)
test('the new code is where it should be', async () => {
  expect(await bundle('./guides', ['graticuleLabels'])).toContain('Label steps')
  expect(await bundle('./editor', ['VectorEditor'])).toContain('keepSelection')
}, 30000)
