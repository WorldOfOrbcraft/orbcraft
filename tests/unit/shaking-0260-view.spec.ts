import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.26.0 lib-view (docs/view-0260.md): the camera in the URL and the zoom levels stay out of the imports that do not use
// them, and `projectionReady` asks for no loader. Each is marked by text the bundler keeps. Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, pkg.exports[entry].import))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: [...external, './projections/by-id/*', '../by-id/*']})
    expect(result.success).toBe(true)
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const MARKS = {url: 'replaceState', levels: 'thresholds must rise'}

test('existing imports take nothing of the camera URL or the zoom levels', async () => {
  for (const [entry, symbols] of [
    ['./view', ['planeCameras']], ['./view', ['mountMapView']], ['./view', ['createPlaneProjection', 'planeScaleBar']],
    ['./view/interact', ['mountCameraView', 'mapCameras']], ['./view/interact', ['attachZoomGestures']], ['./view/interact', ['attachGestures', 'planeCameras']],
    ['./view/interact', ['stateCameras']], ['./react/camera', ['CameraView']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const [name, mark] of Object.entries(MARKS)) expect(code, `${entry} ${symbols} has ${name}`).not.toContain(mark)
  }
}, 120000)

test('the new code comes with what uses it', async () => {
  const url = await bundle('./view/interact', ['createCameraUrl'])
  expect(url).toContain(MARKS.url)
  expect(url).not.toContain(MARKS.levels)
  expect(await bundle('./view', ['parseCamera', 'formatCamera'])).not.toContain(MARKS.url)
  const levels = await bundle('./view', ['zoomLevels'])
  expect(levels).toContain(MARKS.levels)
  expect(levels).not.toContain(MARKS.url)
  expect(await bundle('./react/camera', ['useCameraUrl'])).toContain(MARKS.url)
}, 120000)

test('projectionReady and the groups bring no loader; a name brings its own alone', async () => {
  for (const symbols of [['projectionReady'], ['groupProjectionChoices'], ['projectionGroupOf', 'projectionReady']]) expect(await bundle('./projections/catalog', symbols)).not.toContain('by-id/')
  const one = await bundle('./projections/catalog', ['mollweideChoice', 'projectionReady', 'groupProjectionChoices'])
  expect(one).toContain('by-id/mollweide')
  for (const other of ['by-id/robinson', 'by-id/peirce-quincuncial', 'by-id/winkel-tripel']) expect(one).not.toContain(other)
}, 120000)
