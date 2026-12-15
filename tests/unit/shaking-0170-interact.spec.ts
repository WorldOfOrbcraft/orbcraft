import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.17.0 lib-interact (docs/interact-0170.md): what this line added is bundled only where it is imported. Each probe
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
// Text of each new piece: the controller's motion query, the gestures' listeners, the line hit test, the keys of border classes.
const CONTROLLER = 'prefers-reduced-motion', GESTURES = 'lostpointercapture', STROKE_HIT = 'isPointInStroke', CLASSES = '`b${'

test('./view carries neither the controller nor the gestures, but for mountMapView, which is built on them (0.23.0)', async () => {
  for (const symbols of [['prepareMapCanvas', 'mapPath'], ['fitCamera'], ['planeCameras'], ['afterFirstPaint']]) {
    const code = await bundle('./view', symbols)
    expect(code).not.toContain(CONTROLLER)
    expect(code).not.toContain(GESTURES)
  }
  // 0.23.0 (docs/interact-0230.md): mountMapView is a thin wrapper of mountCameraView: one implementation of gestures.
  const mount = await bundle('./view', ['mountMapView'])
  expect(mount).toContain(CONTROLLER)
  expect(mount).toContain(GESTURES)
  const controller = await bundle('./view/interact', ['createCameraController'])
  expect(controller).toContain(CONTROLLER)
  expect(controller).not.toContain(GESTURES)
  expect(controller).not.toContain('d3-geo')
  // 0.25.0 (lib-view): the length limit (5000) was taken out; the controller gained insets and centreOn (docs/view-0250.md).
  // A camera model alone: no controller, no gestures.
  const model = await bundle('./view/interact', ['mapCameras'])
  expect(model).not.toContain(CONTROLLER)
  expect(model).not.toContain(GESTURES)
  const gestures = await bundle('./view/interact', ['attachGestures', 'dragPan'])
  expect(gestures).toContain(GESTURES)
  expect(gestures).not.toContain(CONTROLLER)
  expect(gestures).not.toContain('d3-geo')
}, 60000)

test('picking is apart from drawing; the Worker of ./raster tests lines, the page side does not', async () => {
  for (const symbols of [['drawRegions'], ['drawPlaneRegions'], ['viewGeometry'], ['featurePaths']]) {
    const code = await bundle('./overlays', symbols)
    expect(code).not.toContain(STROKE_HIT)
    expect(code).not.toContain(CLASSES)
  }
  const lines = await bundle('./overlays/pick', ['pickLine', 'pickPoint'])
  // d3's import stays as an external import does, but nothing of screenLines (its stream sink) comes with it.
  expect(lines).not.toContain('lineStart')
  expect(lines).not.toContain(STROKE_HIT)
  expect(lines.length).toBeLessThan(1500)
  expect(await bundle('./overlays/pick', ['pathPicker'])).toContain(STROKE_HIT)
  expect(await bundle('./raster/worker', ['serveMapRaster'])).toContain(STROKE_HIT)
  expect(await bundle('./raster', ['createMapRaster'])).not.toContain(STROKE_HIT)
  // The painter reads `borderClasses` but carries no classifying: that comes with borderClasses alone.
  expect(await bundle('./overlays', ['createRegionPainter'])).not.toContain(CLASSES)
  expect(await bundle('./overlays', ['borderClasses', 'borderKinds'])).toContain(CLASSES)
}, 60000)
