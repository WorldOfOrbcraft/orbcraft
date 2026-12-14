import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.15.9 (docs/view-0159.md, #9): pointInView is an export of its own. An application that imports viewGeometry,
// drawRegions or cullingState and not it bundles none of it (d3 external as in docs/entry-sizes.md).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports['./overlays'].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// The cap of no width that pointInView asks about.
const MARK = 'Float64Array.of(0,0,0,0,1,0)'
test('pointInView is bundled only where it is imported', async () => {
  for (const symbols of [['viewGeometry'], ['drawRegions'], ['cullingState'], ['viewGeometry', 'cullingState']]) expect(await bundle(symbols)).not.toContain(MARK)
  const alone = await bundle(['viewGeometry']), both = await bundle(['viewGeometry', 'pointInView'])
  expect(both).toContain(MARK)
  // What it adds to viewGeometry: a few hundred bytes, the caps being shared.
  expect(both.length - alone.length).toBeLessThan(500)
}, 60000)
