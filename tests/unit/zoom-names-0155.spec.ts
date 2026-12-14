import {describe, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import * as names from '../../src/core/projectionNames.ts'
import {coreProjectionDefinitions, matchZoom, projectionNames} from '../../src/index.ts'
import {extendedProjections, measureUnitBounds, projectionCatalog} from '../../src/projections/index.ts'

// docs/zoom-names-0155.md: matchZoom of a definition and of the azimuthal maps before they load, the closed-form
// bounds of the azimuthal maps, the registry apart from createProjection, and the names alone.
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const LOG2 = Math.log2, TAU = 2 * Math.PI
const AZIMUTHAL: import('../../src/core/types').ProjectionId[] = ['azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic']
const byId = (id: string) => projectionCatalog.find(definition => definition.id === id)
const widthOf = (definition: import('../../src/core/projection').ProjectionDefinition | undefined) => {const [[x0], [x1]] = definition!.bounds!(); return x1 - x0}
const cameras = [[0, 0, 3], [20, 30, 2], [-100, 60, 5.5], [45, -45, 1], [10, 80, 0], [0, 89, 4]].map(([longitude, latitude, zoom]) => ({longitude, latitude, zoom}))

// Each case in a fresh process: whether a map is registered is what is tried.
function fresh(code: string) {
  const source = `import * as core from ${JSON.stringify(pathToFileURL(join(root, 'src/core/projection.ts')).href)}\n` +
    `const out = []; const attempt = f => {try {return f()} catch (error) {return String(error.message)}}\n${code}\nconsole.log(JSON.stringify(out))\n`
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-zoom-')), file = join(work, 'case.mjs')
  try {
    writeFileSync(file, source)
    const run = Bun.spawnSync([process.execPath, file], {cwd: root})
    if (run.exitCode !== 0) throw Error(run.stderr.toString())
    return JSON.parse(run.stdout.toString())
  } finally {rmSync(work, {recursive: true, force: true})}
}
const byIdUrl = (id: string) => JSON.stringify(pathToFileURL(join(root, 'src/projections/by-id', id + '.ts')).href)

describe('matchZoom of the four azimuthal maps, written out', () => {
  test('the widths are those of the definitions and the scales those measured on d3, to 1e-9', () => {
    for (const id of AZIMUTHAL) {
      const definition = byId(id)!
      // The same map under an id matchZoom has no table for: its scale is measured on its d3 projection.
      const measured = {...definition, id: `custom:${id}` as const}
      for (const camera of cameras) {
        expect(Math.abs(matchZoom('equirectangular', id, camera) - matchZoom('equirectangular', measured, camera))).toBeLessThan(1e-9)
        expect(Math.abs(matchZoom(id, 'mercator', camera) - matchZoom(measured, 'mercator', camera))).toBeLessThan(1e-9)
      }
    }
    // The closed forms: 4, 2π, 2 tan 71°, 2√3 wide; the stereographic map halves the scale at its middle.
    expect(widthOf(byId('azimuthal-equal-area'))).toBe(4)
    expect(widthOf(byId('azimuthal-equidistant'))).toBe(TAU)
    expect(widthOf(byId('stereographic'))).toBeCloseTo(2 * Math.tan(71 * Math.PI / 180), 14)
    expect(widthOf(byId('gnomonic'))).toBe(2 * Math.sqrt(3))
    const camera = {longitude: 0, latitude: 0, zoom: 3}
    expect(matchZoom('equirectangular', 'azimuthal-equal-area', camera)).toBe(3 + LOG2(4 / TAU))
    expect(matchZoom('equirectangular', 'azimuthal-equidistant', camera)).toBe(3)
    expect(matchZoom('equirectangular', 'stereographic', camera)).toBeCloseTo(3 + LOG2(widthOf(byId('stereographic')) / TAU / .5), 14)
    expect(matchZoom('equirectangular', 'gnomonic', camera)).toBeCloseTo(3 + LOG2(2 * Math.sqrt(3) / TAU), 14)
  })

  test('known before /projections/<id> has loaded; any other map needs registering, or its definition', () => {
    const [laea, aed, unknown, mollweide, registered] = fresh(`
      const camera = {longitude: 10, latitude: 40, zoom: 2}
      out.push(core.matchZoom('equirectangular', 'azimuthal-equal-area', camera), core.matchZoom('equirectangular', 'azimuthal-equidistant', camera))
      out.push(attempt(() => core.matchZoom('equirectangular', 'mollweide', camera)))
      const {definition, register} = await import(${byIdUrl('mollweide')})
      out.push(core.matchZoom('equirectangular', definition, camera))
      register()
      out.push(core.matchZoom('equirectangular', 'mollweide', camera))`)
    expect(laea).toBe(2 + LOG2(4 / TAU))
    expect(aed).toBe(2)
    expect(unknown).toBe('Unknown projection mollweide: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections')
    // Mollweide is equal-area and 4√2 wide.
    expect(mollweide).toBeCloseTo(2 + LOG2(4 * Math.SQRT2 / TAU), 9)
    expect(registered).toBe(mollweide)
  })

  test('a definition keeps its own latitude range, as normalizeCamera does once it is registered', () => {
    const [unregistered, ...registered] = fresh(`
      const {definition, register} = await import(${byIdUrl('conic-conformal')})
      const camera = {longitude: 0, latitude: 89, zoom: 1}
      out.push(core.matchZoom('equirectangular', definition, camera))
      register()
      out.push(core.matchZoom('equirectangular', 'conic-conformal', camera), core.matchZoom('equirectangular', 'conic-conformal', {...camera, latitude: 85}))`)
    expect(unregistered).toBe(registered[0])
    expect(registered[0]).toBe(registered[1])
  })

  test('every map but the four: a definition gives what its id gives once registered, to the bit', () => {
    const [same] = fresh(`
      const {projectionCatalog, registerExtendedProjections} = await import(${JSON.stringify(pathToFileURL(join(root, 'src/projections/index.ts')).href)})
      registerExtendedProjections()
      const cameras = ${JSON.stringify(cameras)}
      out.push(projectionCatalog.every(definition => cameras.every(camera => core.matchZoom('mercator', definition, camera) === core.matchZoom('mercator', definition.id, camera))))`)
    expect(same).toBe(true)
  })
})

describe('the bounds of the azimuthal maps as closed forms', () => {
  // docs/zoom-names-0155.md: measureUnitBounds samples d3's clip circle, inside the closed form by the clip margin of d3
  // (180° − 0.001° for the equal-area and equidistant discs) or by its sampling (tan 71°, tan 60°: 3e-8 and 4e-8), and 7e-9 outside
  // it for the equal-area disc, where d3's formula is noisy next to the antipode. Since 0.15.6 the measure climbs between
  // its samples (docs/proj-0156.md) and finds more of that noise: 1.8e-7 outside the disc.
  const closed = {'azimuthal-equal-area': [2, 2e-7], 'azimuthal-equidistant': [Math.PI, 6e-6], stereographic: [Math.tan(71 * Math.PI / 180), 1e-7], gnomonic: [Math.sqrt(3), 1e-7]}
  test.each(Object.keys(closed))('%s', id => {
    const [radius, tolerance] = closed[id as keyof typeof closed], definition = byId(id), measured = measureUnitBounds(definition!.create)
    expect(definition!.bounds!()).toEqual([[-radius, -radius], [radius, radius]])
    for (const corner of [0, 1]) for (const axis of [0, 1]) expect(Math.abs(Math.abs(measured[corner][axis]) - radius) / radius).toBeLessThan(tolerance)
  })
})

// The package as a site's bundler meets it: dist, d3 external or bundled.
const entryFile = (entry: string) => pkg.exports[entry] ? join(root, pkg.exports[entry].import) : join(root, 'dist/projections/by-id', entry.slice('./projections/'.length) + '.js')
async function bundle(entry: string, symbols: string[], withD3 = false) {
  const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].filter(name => !withD3 || !name.startsWith('d3-'))
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-zoom-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(entryFile(entry))}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external: external.flatMap(name => [name, name + '/*'])})
    return (await Promise.all(result.outputs.map(output => output.text()))).join('')
  } finally {rmSync(work, {recursive: true, force: true})}
}
const gzip = (text: string) => gzipSync(text, {level: 9}).length
// What the core definitions bring: their names and Equal Earth's width (Bun keeps an import of d3-geo's unused names
// when d3 is external, so those names prove nothing).
const coreCode = /Equal Earth|等积地球|5\.413259967393/

describe('registering a map bundles no core definition', () => {
  test.each([
    ['./projections/azimuthal-equal-area', ['register'], 800],
    ['./projections/mollweide', ['register'], 750],
    // Since 0.15.5 the definition carries the frame of the cone, which reads its own bounds (docs/frames-core-0155.md).
    ['./projections/conic-conformal', ['register'], 1800],
    ['.', ['registerProjection'], 400],
    // 0.23.0: +70 B for the shared stream probe and the seam argument of wrapLongitude (docs/sphere-0230.md).
    ['.', ['registerProjection', 'normalizeCamera', 'invertPoint'], 970],
  ])('%s %p', async (entry, symbols, most) => {
    const code = await bundle(entry, symbols)
    expect(code).not.toMatch(coreCode)
    expect(gzip(code)).toBeLessThanOrEqual(most)
  })
  test('with d3 bundled, a register() is its definition and the registry: within 300 B gzip of the definition alone', async () => {
    for (const id of ['azimuthal-equal-area', 'stereographic']) {
      const [register, definition] = await Promise.all([bundle('./projections/' + id, ['register'], true), bundle('./projections/' + id, ['definition'], true)])
      expect(register).not.toMatch(coreCode)
      expect(gzip(register) - gzip(definition)).toBeLessThan(300)
    }
  })
  test('createProjection still brings the core five', async () => {
    expect(await bundle('.', ['createProjection'])).toMatch(coreCode)
  })
  test('the registry keeps its rules without the core table: a core id takes only its own definition', () => {
    expect(fresh(`
      const {registerProjection, registeredProjections} = await import(${JSON.stringify(pathToFileURL(join(root, 'src/core/projectionRegistry.ts')).href)})
      out.push(attempt(() => registerProjection({...core.coreProjectionDefinitions[1]})))
      out.push(attempt(() => registerProjection(core.coreProjectionDefinitions[1])) ?? 'ok')
      out.push(registeredProjections().length)`)).toEqual(['Projection mercator is already registered', 'ok', 5])
  })
})

const camel = (id: string, suffix: string) => id.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase()) + suffix
describe('names alone', () => {
  test('one Label for each projection: the name of its Name and of its definition, a separate object', () => {
    for (const name of projectionNames) {
      const label = names[camel(name.id, 'Label') as keyof typeof names]
      expect(label).toEqual(name.name)
      expect(label).not.toBe(name.name)
      expect(label).toEqual(projectionCatalog.find(definition => definition.id === name.id)!.name)
      expect(Object.keys(label).sort()).toEqual(['en', 'zh'])
    }
    expect(Object.keys(names).filter(key => key.endsWith('Label'))).toHaveLength(projectionNames.length)
    expect(projectionCatalog).toHaveLength(coreProjectionDefinitions.length + extendedProjections.length)
  })
  test('a Label bundles its two strings alone, smaller than its Name; a Name is as large as in 0.15.4', async () => {
    const [label, name, sixLabels, sixNames] = await Promise.all([
      bundle('.', ['mollweideLabel']), bundle('.', ['mollweideName']),
      bundle('.', ['equalEarthLabel', 'mercatorLabel', 'orthographicLabel', 'azimuthalEqualAreaLabel', 'mollweideLabel', 'robinsonLabel']),
      bundle('.', ['equalEarthName', 'mercatorName', 'orthographicName', 'azimuthalEqualAreaName', 'mollweideName', 'robinsonName']),
    ])
    expect(label).toContain('摩尔威德')
    expect(label).not.toMatch(/pseudocylindrical|equal-area|"mollweide"/)
    expect(gzip(label)).toBeLessThanOrEqual(gzip(name) - 50)
    expect(gzip(sixLabels)).toBeLessThanOrEqual(gzip(sixNames) - 80)
    // 149 B and 386 B gzip in 0.15.4 (docs/entry-sizes.md).
    expect(gzip(name)).toBeLessThanOrEqual(149)
    expect(gzip(sixNames)).toBeLessThanOrEqual(386)
  })
})
