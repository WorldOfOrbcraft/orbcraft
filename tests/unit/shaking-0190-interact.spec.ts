import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.19.0 lib-interact (docs/interact-0190.md): what this line added is bundled only where it is imported. Each probe
// bundles named imports of the built package (dependencies external, as in docs/entry-sizes.md) and looks for text
// that only the new code carries.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[], mode = 'production') {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': JSON.stringify(mode)}})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
// Text of each new piece: the rings of areas (screenShape, insideRings), the browser's hit test, the brand of tapPick,
// the warnings, the React binding, the turned fit's second pass, the wheel's glide.
const RINGS = '.rings', DOM = 'elementsFromPoint', BRAND = 'orbcraft.tapPick', WARN_TAP = 'both will answer a tap', WARN_MODEL = 'memoize it'

test('picking: points and lines carry neither the areas nor the browser\'s hit test; each comes with its own import', async () => {
  for (const symbols of [['pickLine', 'pickPoint'], ['pickFirst', 'pointPicker'], ['mapPicker', 'pickAll'], ['screenLines']]) {
    const code = await bundle('./overlays/pick', symbols)
    expect(code).not.toContain(RINGS)
    expect(code).not.toContain(DOM)
  }
  // As in 0.17.0: nothing of screenLines with the hit tests of points and lines.
  const lines = await bundle('./overlays/pick', ['pickLine', 'pickPoint'])
  expect(lines).not.toContain('lineStart')
  expect(lines.length).toBeLessThan(1500)
  const shape = await bundle('./overlays/pick', ['shapePicker'])
  expect(shape).toContain(RINGS)
  expect(shape).not.toContain(DOM)
  expect(shape).not.toContain('isPointInStroke')
  const areas = await bundle('./overlays/pick', ['areaPicker'])
  expect(areas).toContain(RINGS)
  // An area picker alone needs no d3 stream.
  expect(areas).not.toContain('lineStart')
  const dom = await bundle('./overlays/pick', ['domPicker'])
  expect(dom).toContain(DOM)
  expect(dom).not.toContain(RINGS)
  expect(dom.length).toBeLessThan(800)
}, 60000)

test('camera view: the brand of tapPick and the development warning come with mountCameraView only, the warning not in production', async () => {
  const mount = await bundle('./view/interact', ['mountCameraView'])
  expect(mount).toContain(BRAND)
  expect(mount).not.toContain(WARN_TAP)
  expect(await bundle('./view/interact', ['mountCameraView'], 'development')).toContain(WARN_TAP)
  for (const symbols of [['createCameraController'], ['attachGestures', 'dragPan', 'pinchZoom'], ['mapCameras'], ['rotatingCameras', 'mapCameras']]) {
    const code = await bundle('./view/interact', symbols)
    expect(code).not.toContain(BRAND)
    expect(code).not.toContain(WARN_TAP)
  }
  // The turned fit comes with rotatingCameras, not with mapCameras alone.
  const turned = await bundle('./view/interact', ['rotatingCameras'])
  // (its two passes on a map of a sphere: `wraps?2:1` minified).
  expect(turned).toContain('wraps?2:1')
  expect(await bundle('./view/interact', ['mapCameras'])).not.toContain('wraps?2:1')
}, 60000)

test('the React binding is its own entry; ./react is without it', async () => {
  const hook = await bundle('./react/camera', ['useCameraView'])
  expect(hook).toContain(BRAND)
  expect(hook).not.toContain(WARN_MODEL)
  expect(await bundle('./react/camera', ['useCameraView'], 'development')).toContain(WARN_MODEL)
  for (const [entry, symbols] of [['./react', ['MapPopup']], ['./react/hooks', ['useDebouncedValue']]] as const) {
    const code = await bundle(entry, symbols)
    expect(code).not.toContain(BRAND)
    expect(code).not.toContain('frameState')
  }
  // 0.23.0 (docs/interact-0230.md): PlanetCanvas selects with the shared tapPick gesture, but not the React camera binding.
  expect(await bundle('./react', ['PlanetCanvas'])).not.toContain('frameState')
}, 60000)
