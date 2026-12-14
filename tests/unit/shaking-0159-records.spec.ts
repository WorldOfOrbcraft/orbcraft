import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.15.9 lib-content (docs/content-0159.md, #9): encodeRecords and its kin are bundled only where they are imported. The
// region encoding shares their byte writer and nothing else (d3 external as in docs/entry-sizes.md).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports['./content'].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const RECORDS = 'orbcraft.records/v1', REGIONS = 'orbcraft.regions/v1'
test('the records encoding is bundled only where it is imported', async () => {
  for (const symbols of [['encodeRegionLayers', 'decodeRegionLayers'], ['decodeRegionTopology'], ['parseContentPack', 'indexChronoScale']]) {
    expect(await bundle(symbols)).not.toContain(RECORDS)
  }
  const records = await bundle(['encodeRecords', 'decodeRecords', 'encodeRecordLayers', 'decodeRecordLayers'])
  expect(records).toContain(RECORDS)
  expect(records).not.toContain(REGIONS)
  // A Worker's receiving side: the decoder alone, a few kB with the reader.
  const decoder = await bundle(['decodeRecords'])
  expect(decoder).toContain(RECORDS)
  expect(decoder.length).toBeLessThan(3000)
  // The shared byte writer and reader stay internal.
  const content = await import(join(root, pkg.exports['./content'].import))
  for (const name of ['Writer', 'Reader', 'exactDigits', 'LIMIT']) expect(name in content).toBe(false)
}, 60000)
