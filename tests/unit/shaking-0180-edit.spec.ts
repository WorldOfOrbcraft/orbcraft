import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.18.0 lib-edit (docs/edit-0180.md): what this line added is bundled only where it is imported. Each probe bundles
// named imports of the built package (d3 external, as in docs/entry-sizes.md) and looks for text only the new code has.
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
// The topology edits (an error of splitRegion), the region check of ./content, the editor's gesture keys, the snap
// index (its typed arrays).
const TOPOLOGY = 'The cut leaves the region', CONTENT = 'duplicate region id', KEYS = 'Backspace', INDEX = 'Int32Array'

test('the editor carries no topology edits, tools, gesture or ./content check unless imported', async () => {
  const editor = await bundle('./editor', ['VectorEditor'])
  expect(editor).toContain(INDEX)
  for (const text of [TOPOLOGY, CONTENT, KEYS]) expect(editor).not.toContain(text)
  // snapPointer and pickFeature take an index but carry none of its making or searches.
  expect(await bundle('./editor', ['pickFeature', 'snapPointer'])).not.toContain(INDEX)
  expect(await bundle('./editor', ['createSnapIndex'])).toContain(INDEX)
  const state = await bundle('./editor', ['createEditState', 'execute', 'undo', 'redo'])
  for (const text of [TOPOLOGY, CONTENT, KEYS, INDEX]) expect(state).not.toContain(text)
  expect(await bundle('./editor', ['VectorEditor', 'sharedTopology'])).not.toContain(KEYS)
  expect(await bundle('./editor', ['splitTool'])).toContain(TOPOLOGY)
  // The gesture takes the editor as it is given: none of its code.
  const gesture = await bundle('./editor', ['editorGesture'])
  expect(gesture).toContain(KEYS)
  for (const text of [TOPOLOGY, CONTENT, INDEX, 'd3-geo']) expect(gesture).not.toContain(text)
  expect(await bundle('./editor/check', ['topologyCheck'])).toContain(CONTENT)
  expect(await bundle('./editor', ['VectorEditor', 'splitTool', 'joinTool', 'editorGesture'])).not.toContain(CONTENT)
}, 60000)

// Turning sets the angle (`.angle(bearing)`). Since 0.30 mapCameras records the projections it makes
// (projections/builtInViews), which reads the angle back (`.angle()`) to tell a turned projection from its own.
const TURNS = /\.angle\([^)]/
test('turning the camera and its gesture come only where imported', async () => {
  for (const symbols of [['mapCameras'], ['createCameraController'], ['attachGestures', 'dragPan', 'pinchZoom', 'wheelZoom']]) {
    const code = await bundle('./view/interact', symbols)
    expect(code).not.toMatch(TURNS)
    expect(code).not.toContain('altKey')
  }
  expect(await bundle('./view/interact', ['rotatingCameras'])).toMatch(TURNS)
  const rotate = await bundle('./view/interact', ['rotateGesture'])
  expect(rotate).toContain('altKey')
  expect(rotate).not.toContain('prefers-reduced-motion')
  for (const symbols of [['mountMapView'], ['planeCameras'], ['fitCamera']]) expect(await bundle('./view', symbols)).not.toMatch(TURNS)
}, 60000)
