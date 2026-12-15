import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.24.0 lib-site (docs/site-0240.md): what this line added to browser entries is bundled only where it is imported.
// Each probe bundles named imports of the built package (dependencies external, as in docs/entry-sizes.md) and looks
// for text that only the new code carries. The Node-only entries (./site, ./bundler) are not bundled for browsers.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': '"production"'}})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const ELEMENT_ZOOM = 'needs a camera model', REQUIRE = 'no finite value'

test('wheel and pinch on any element come with attachZoomGestures only', async () => {
  for (const [entry, symbols] of [['./view/interact', ['mountCameraView']], ['./view/interact', ['attachGestures', 'dragPan', 'pinchZoom', 'wheelZoom']],
    ['./view/interact', ['createCameraController', 'mapCameras']], ['./view', ['mountMapView']]] as const) {
    expect(await bundle(entry, symbols)).not.toContain(ELEMENT_ZOOM)
  }
  const zoom = await bundle('./view/interact', ['attachZoomGestures'])
  expect(zoom).toContain(ELEMENT_ZOOM)
  // The element zoom carries the wheel and the pinch, not the camera controller's motion or the map cameras.
  expect(zoom).not.toContain('turnTo')
  expect(zoom.length).toBeLessThan(8000)
}, 60000)

test('requireMedian comes with its own import', async () => {
  const plain = await bundle('./perf/steps', ['median'])
  expect(plain).not.toContain(REQUIRE)
  expect(await bundle('./perf/steps', ['requireMedian'])).toContain(REQUIRE)
}, 60000)
