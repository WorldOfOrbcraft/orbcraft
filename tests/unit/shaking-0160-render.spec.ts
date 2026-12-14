import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.16.0 lib-render (docs/render-0160.md): what this line added is bundled only where it is imported. Each probe
// bundles named imports of the built package (d3 external, as in docs/entry-sizes.md) and looks for text that only
// the new code carries.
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
// Text of each new piece: the option featurePaths reads, the plane camera's error, the idle wait, the messages.
const PLANE = 'extent of some width', IDLE = 'requestIdleCallback', WOUND = 'asWound', RASTER = 'map raster was disposed', SERVE = 'transferToImageBitmap'

test('the plane camera, fitCamera and afterFirstPaint are bundled only where imported', async () => {
  const mount = await bundle('./view', ['mountMapView', 'prepareMapCanvas', 'mapPath'])
  for (const text of [PLANE, IDLE, RASTER]) expect(mount).not.toContain(text)
  // fitCamera samples the rectangle and moves the camera; no plane camera with it.
  const fit = await bundle('./view', ['fitCamera'])
  expect(fit).not.toContain(PLANE)
  expect(fit).not.toContain(IDLE)
  expect(await bundle('./view', ['planeCameras'])).toContain(PLANE)
  const idle = await bundle('./view', ['afterFirstPaint'])
  expect(idle).toContain(IDLE)
  expect(idle.length).toBeLessThan(1500)
}, 60000)

test('drawRegions and the region painter do not carry featurePaths', async () => {
  for (const symbols of [['drawRegions'], ['createRegionPainter'], ['drawPlaneRegions'], ['viewGeometry']]) {
    const code = await bundle('./overlays', symbols)
    expect(code).not.toContain(WOUND)
    expect(code).not.toContain(PLANE)
  }
  expect(await bundle('./overlays', ['featurePaths'])).toContain(WOUND)
}, 60000)

test('the page side of ./raster has no d3 and no projection; the Worker side is apart', async () => {
  const page = await bundle('./raster', ['createMapRaster'])
  expect(page).toContain(RASTER)
  expect(page).not.toContain('d3-geo')
  expect(page).not.toContain(SERVE)
  expect(page).not.toContain(IDLE)
  // 0.23.0 (docs/runtime-0230.md): the page side speaks through the library's WorkerRpc, about 2.2 kB more minified.
  expect(page.length).toBeLessThan(4500)
  const worker = await bundle('./raster/worker', ['serveMapRaster'])
  expect(worker).toContain(SERVE)
  expect(worker).not.toContain(RASTER)
}, 60000)
