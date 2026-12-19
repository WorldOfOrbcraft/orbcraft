import {expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

// 0.27.0 lib-ui (docs/ui-0270.md): each new component is in the imports that use it and in no other: the imports that do
// not use the shell, the map controls or the relation graph carry none of their code, one component carries none of
// another's, and the projection picker brings no loader. Each is marked by a class name the bundler keeps. Needs
// `bun run build:lib` (dist).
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
const MARKS = {
  shell: 'oc-shell-skip', search: 'oc-search-hits', language: 'oc-language', entry: 'oc-entry-card', chips: 'oc-chips',
  toolbar: 'oc-map-toolbar', projection: 'oc-projection', layers: 'oc-layers', legend: 'oc-legend-title', swatch: 'oc-swatch', scale: 'oc-scale-bar', card: 'oc-map-card-header', drawer: 'oc-drawer-backdrop',
  graph: 'oc-relation-center', mapUrl: 'createMapCameraUrl needs', url: 'replaceState',
}
type Mark = keyof typeof MARKS
const ALL = Object.keys(MARKS) as Mark[]
const lacks = (code: string, ...names: Mark[]) => {for (const name of names) expect(code, `has ${name}`).not.toContain(MARKS[name])}
/** The code has the marks of `has` and no other. */
const only = (code: string, ...has: Mark[]) => {
  for (const name of has) expect(code, `lacks ${name}`).toContain(MARKS[name])
  lacks(code, ...ALL.filter(name => !has.includes(name)))
}

test('the imports that do not use the new components carry none of them', async () => {
  const none = ALL.filter(name => name !== 'url')
  for (const [entry, symbols] of [
    ['./react/model', ['NameCard', 'PlacementBadge']], ['./react/content', ['TimeAxis', 'EventLedger']], ['./react/popup', ['MapPopup']], ['./react/camera', ['CameraView']],
    ['./react/camera', ['useCameraUrl']], ['./react', ['PlanetCanvas']], ['./view', ['mountMapView']], ['./view', ['createCameraUrl']], ['./adapters', ['fromLegacyView', 'toLegacyView']],
  ] as const) lacks(await bundle(entry, symbols), ...none)
}, 120000)

test('a component of the shell brings none of another', async () => {
  // The router writes the history itself: `replaceState` is its own, not the camera link's.
  only(await bundle('./react/shell', ['Link', 'navigate', 'usePath', 'setSearchParams']), 'url')
  only(await bundle('./react/shell', ['SiteShell']), 'shell', 'url')
  only(await bundle('./react/shell', ['LanguageToggle', 'useLanguage']), 'language')
  only(await bundle('./react/shell', ['SearchBox']), 'search', 'url')
  only(await bundle('./react/shell', ['SearchHits']), 'search', 'url')
  only(await bundle('./react/shell', ['EntryCard']), 'entry', 'url')
  only(await bundle('./react/shell', ['Chips']), 'chips', 'url')
}, 120000)

test('a control of a map brings none of another; the picker brings no loader', async () => {
  only(await bundle('./react/map-ui', ['MapButton']))
  only(await bundle('./react/map-ui', ['ZoomControls']), 'toolbar')
  only(await bundle('./react/map-ui', ['Legend']), 'legend', 'swatch')
  only(await bundle('./react/map-ui', ['LayerToggles']), 'layers', 'swatch')
  only(await bundle('./react/map-ui', ['ScaleBar']), 'scale')
  only(await bundle('./react/map-ui', ['FullscreenButton']))
  only(await bundle('./react/map-ui', ['MapCard']), 'card')
  only(await bundle('./react/map-ui', ['Drawer']), 'drawer')
  const picker = await bundle('./react/map-ui', ['ProjectionSelect'])
  only(picker, 'projection')
  expect(picker).not.toContain('by-id/')
  // A picker that names three choices brings those three loaders and no others.
  const named = await bundle('./projections/catalog', ['mollweideChoice', 'robinsonChoice'])
  expect(named).toContain('by-id/mollweide')
  expect(named).not.toContain('by-id/winkel-tripel')
}, 120000)

test('the graph and the map link are their own', async () => {
  only(await bundle('./react/graph', ['RelationGraph']), 'graph')
  const link = await bundle('./view', ['createMapCameraUrl'])
  only(link, 'mapUrl', 'url')
  expect(await bundle('./view', ['mapCameraFromQuery', 'withMapCameraQuery'])).not.toContain(MARKS.url)
  only(await bundle('./react/camera', ['useMapCameraUrl']), 'mapUrl', 'url')
}, 120000)
