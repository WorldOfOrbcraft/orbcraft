import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.25.0 lib-view (docs/view-0250.md): the cells that read the star maps' bounds, the camera models of page-built
// projections and presented planes and the picker's catalogue stay out of the imports that do not use them. Each is
// marked by text the bundler keeps (property names and literals). Needs `bun run build:lib` (dist).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const external = Object.keys({...pkg.dependencies, ...pkg.peerDependencies}).flatMap(name => [name, name + '/*'])
const fileOf = (entry: string) => {
  const exact = pkg.exports[entry]
  if (exact) return join(root, exact.import)
  return join(root, pkg.exports['./projections/*'].import.replace('*', entry.slice('./projections/'.length)))
}
async function bundle(entry: string, symbols: readonly string[]) {
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(fileOf(entry))}\n`)
    // The catalogue's loaders stay imports of their own modules (a chunk each in a site's bundle); since 0.37.0 a
    // choice is a module of its own (dist/projections/choices/<id>.js) and imports its loader as ../by-id/<id>.
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: [...external, './projections/by-id/*', '../by-id/*']})
    expect(result.success).toBe(true)
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const MARKS = {
  cells: 'columns??40', pageCameras: 'fitted(', presented: 'elevation??90', catalog: 'endsWith("-quincuncial")',
}

test('existing imports take nothing of the new code they do not use', async () => {
  for (const [entry, symbols] of [
    ['./projections/interrupted-homolosine', ['register']], ['./projections/interrupted-mollweide', ['definition']],
    ['./projections', ['interruptedHomolosineFrame']], ['./projections', ['lobeClip', 'interruptedFrame']],
    ['./view', ['planeCameras']], ['./view', ['createPlaneProjection', 'planeScaleBar']], ['./view/interact', ['mountCameraView', 'mapCameras']],
    ['./view/interact', ['attachZoomGestures']], ['./view/interact', ['planeCameras', 'attachGestures']],
  ] as const) {
    const code = await bundle(entry, symbols)
    for (const [name, mark] of Object.entries(MARKS)) expect(code, `${entry} ${symbols} has ${name}`).not.toContain(mark)
  }
}, 120000)

test('the new code comes with what uses it, a choice with its own loader alone', async () => {
  expect(await bundle('./projections/peirce-quincuncial', ['register'])).toContain(MARKS.cells)
  const pages = await bundle('./view/interact', ['projectionCameras'])
  expect(pages).toContain(MARKS.pageCameras)
  expect(pages).not.toContain(MARKS.presented)
  const presented = await bundle('./view/interact', ['presentedPlaneCameras'])
  expect(presented).toContain(MARKS.presented)
  expect(presented).not.toContain(MARKS.pageCameras)
  const one = await bundle('./projections/catalog', ['mollweideChoice'])
  expect(one).toContain(MARKS.catalog)
  expect(one).toContain('by-id/mollweide')
  for (const other of ['by-id/robinson', 'by-id/peirce-quincuncial', 'by-id/winkel-tripel']) expect(one).not.toContain(other)
  const all = await bundle('./projections/catalog', ['projectionChoices'])
  for (const id of ['by-id/robinson', 'by-id/peirce-quincuncial', 'by-id/winkel-tripel']) expect(all).toContain(id)
}, 120000)
