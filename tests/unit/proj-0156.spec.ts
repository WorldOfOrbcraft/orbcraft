import {describe, expect, test} from 'bun:test'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {gzipSync} from 'node:zlib'
import {build} from 'vite'
import {matchZoom, visiblePointProjector} from '../../src/index.ts'
import {extendedProjections, measureCentreScale, measureUnitBounds} from '../../src/projections/index.ts'

// docs/proj-0156.md: bounds measured between whole degrees (#43), matchZoom from the definitions' centreScale (#59), and
// the register() of each /projections/<id> apart from registerProjection (#51).
const root = fileURLToPath(new URL('../../', import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const RAD = Math.PI / 180
const byId = (id: string) => extendedProjections.find(definition => definition.id === id)
const gzip = (text: string) => gzipSync(text, {level: 9}).length

// The measure of 0.15.5, step for step: every whole degree and the clip circle every 0.25°.
function wholeDegrees(create: () => import('d3-geo').GeoProjection, [south, north]: readonly [number,number] = [-90, 90]) {
  const projection = create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0]).clipExtent(null), visible = visiblePointProjector(projection)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = (point: import('../../src/core/types').LonLat) => {
    const pixel = visible(point)
    if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) return
    x0 = Math.min(x0, pixel[0]); x1 = Math.max(x1, pixel[0]); y0 = Math.min(y0, pixel[1]); y1 = Math.max(y1, pixel[1])
  }
  for (let lon = -180; lon <= 180; lon++) {
    for (let lat = Math.ceil(south); lat <= north; lat++) add([lon, lat])
    add([lon, south]); add([lon, north])
  }
  const angle = projection.clipAngle()
  if (angle) for (let azimuth = 0; azimuth < 360; azimuth += .25) {
    const r = (angle - 1e-6) * RAD, a = azimuth * RAD
    add([Math.atan2(Math.sin(a) * Math.sin(r), Math.cos(r)) / RAD, Math.asin(Math.sin(r) * Math.cos(a)) / RAD])
  }
  return [[x0, y0], [x1, y1]]
}
// matchZoom's measure of 0.15.5, step for step.
function measuredScale(definition: import('../../src/core/projection').ProjectionDefinition, latitude: number) {
  const phi = definition.camera === 'longitude' ? Math.max(-89.99, Math.min(89.99, latitude)) : 0, h = 1e-4
  const projection = definition.create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0])
  const east = projection([h, phi]), west = projection([-h, phi]), north = projection([0, phi + h]), south = projection([0, phi - h])
  const area = Math.abs((east![0] - west![0]) * (north![1] - south![1]) - (east![1] - west![1]) * (north![0] - south![0])) / (4 * h * h * RAD * RAD)
  return Math.sqrt(area / Math.cos(phi * RAD))
}
const widthOf = (definition: import('../../src/core/projection').ProjectionDefinition) => {const [[x0], [x1]] = definition.bounds!(); return x1 - x0}

describe('#43: measureUnitBounds between whole degrees', () => {
  // A denser measure (every 0.1° of the sphere, every 0.001° along the edges and the clip circle, every 0.002° within
  // 0.1° of the eight farthest points of each side; .local tools, docs/proj-0156.md) found these; the whole degrees
  // fell short of them by 1.7e-5, 9.3e-5 and 8.8e-6.
  const dense = {
    loximuthal: [[-2.9393222955202813, -1.5707963267948966], [2.9393222955202813, 1.5707963267948966]],
    bonne: [[-2.1354346033150557, -2.4834477607451366], [2.1354346033150557, 1.5707963267948966]],
    polyconic: [[-3.141592653589793, -2.4076333596285115], [3.141592653589793, 2.4076333596285115]],
  }
  test.each(Object.keys(dense))('%s: the measure and the bounds carried reach the denser measure', id => {
    const definition = byId(id), measured = measureUnitBounds(definition!.create, definition!.latitudeRange), carried = definition!.bounds!(), old = wholeDegrees(definition!.create)
    for (const axis of [0, 1]) {
      expect(measured[0][axis]).toBeLessThanOrEqual(dense[id as keyof typeof dense][0][axis] + 1e-12)
      expect(measured[1][axis]).toBeGreaterThanOrEqual(dense[id as keyof typeof dense][1][axis] - 1e-12)
      expect(carried[0][axis]).toBeLessThanOrEqual(dense[id as keyof typeof dense][0][axis])
      expect(carried[1][axis]).toBeGreaterThanOrEqual(dense[id as keyof typeof dense][1][axis])
    }
    // What 0.15.5 measured was short on one side at least.
    expect(old[0][0] > dense[id as keyof typeof dense][0][0] || old[0][1] > dense[id as keyof typeof dense][0][1] || old[1][1] < dense[id as keyof typeof dense][1][1]).toBe(true)
  })
  test('every map of the catalogue: the measure never falls inside the whole degrees, and moves at most by what was missed', () => {
    for (const definition of extendedProjections) {
      // The star maps of 0.18.0: see names-chunks.spec.ts.
      if (['berghaus', 'peirce-quincuncial', 'gringorten-quincuncial'].includes(definition.id)) continue
      const measured = measureUnitBounds(definition.create, definition.latitudeRange), old = wholeDegrees(definition.create, definition.latitudeRange!)
      for (const axis of [0, 1]) {
        expect([definition.id, measured[0][axis] <= old[0][axis], measured[1][axis] >= old[1][axis]]).toEqual([definition.id, true, true])
        // Bonne's southern edge moved most, by 9.3e-5; transverse Mercator's x by 0.01 (its carried square is 2π).
        // Of the maps of 0.18.0, August's edge lies 4.3e-4 beyond the whole degrees, Bottomley's and Laskowski's 1.2e-4.
        const most = definition.id === 'transverse-mercator' ? .011 : definition.id === 'august' ? 5e-4 : ['bottomley', 'laskowski'].includes(definition.id) ? 2e-4 : 1e-4
        expect(old[0][axis] - measured[0][axis]).toBeLessThan(most)
        expect(measured[1][axis] - old[1][axis]).toBeLessThan(most)
      }
    }
  }, 60000)
  test('a site\'s definition: one long call, still', () => {
    const start = performance.now()
    measureUnitBounds(byId('bonne')!.create)
    expect(performance.now() - start).toBeLessThan(500)
  })
})

describe('#59: matchZoom reads centreScale', () => {
  const latitudes = [-89.99, -85, -60, -30, 0, 15, 45, 60, 80, 85, 89.99]
  test('maps the camera turns: within 5e-13 of the scale 0.15.5 measured (with the width each carries)', () => {
    for (const definition of extendedProjections.filter(definition => definition.camera === 'rotate')) {
      const table = ['azimuthal-equal-area', 'azimuthal-equidistant', 'stereographic', 'gnomonic'].includes(definition.id)
      if (table) continue // matchZoom's table since 0.15.5 (zoom-names-0155.spec.ts)
      const old = Math.log2(measuredScale(definition, 0) / widthOf(definition)), now = Math.log2((definition.centreScale as number) / widthOf(definition))
      expect([definition.id, Math.abs(now - old) <= 5e-13]).toEqual([definition.id, true])
      const camera = {longitude: 10, latitude: 40, zoom: 3}
      expect(Math.abs(matchZoom('equirectangular', definition, camera) - (3 + Math.log2(1 / (2 * Math.PI)) - now))).toBeLessThan(1e-12)
    }
  })
  test('maps that keep the normal aspect: closed forms, within 5e-10 of 0.15.5 to ±60° and 2e-9 to ±85°, the measure\'s own error', () => {
    // The maps cut into lobes (0.18.0) keep their lobes as the camera turns the globe about its axis. Gringorten's
    // quincuncial map is left out: its closed form √(2/π) is exact, and d3's raw projection is too rough at 10⁻⁴° to measure it.
    const longitude = extendedProjections.filter(definition => definition.camera === 'longitude' && definition.id !== 'gringorten-quincuncial')
    expect(longitude.map(definition => definition.id).sort()).toEqual(['behrmann', 'berghaus', 'conic-conformal', 'conic-equal-area', 'conic-equidistant', 'gall-peters', 'gall-stereographic', 'interrupted-boggs', 'interrupted-homolosine', 'interrupted-mollweide', 'interrupted-sinusoidal', 'lambert-cylindrical-equal-area', 'miller', 'patterson', 'peirce-quincuncial'])
    for (const definition of longitude) {
      const [south, north] = definition.latitudeRange ?? [-90, 90]
      for (const latitude of latitudes) {
        const phi = Math.max(south, Math.min(north, latitude)), camera = {longitude: 0, latitude, zoom: 2}
        const old = 2 + Math.log2(1 / (2 * Math.PI) / (measuredScale(definition, phi) / widthOf(definition)))
        // The central differences of 0.15.5 lose digits towards the poles on the equal-area maps (docs/proj-0156.md).
        // Within 5° of a pole of Mollweide's lobes (0.18.0), whose centreScale is the exact 1, they lose 2.7e-6.
        const tolerance = Math.abs(phi) <= 60 ? 5e-10 : Math.abs(phi) <= 85 ? 2e-9 : /interrupted-(homolosine|mollweide)/.test(definition.id) ? 3e-6 : 1e-6
        expect([definition.id, latitude, Math.abs(matchZoom('equirectangular', definition, camera) - old) < tolerance]).toEqual([definition.id, latitude, true])
      }
    }
  })
  test('a site\'s definition gives its own centreScale, or measureCentreScale measures it as 0.15.5 did, to the bit', () => {
    const own = (id: string) => ({...byId(id)!, id: `custom:${id}` as const, centreScale: undefined})
    expect(() => matchZoom('equirectangular', own('robinson'), {longitude: 0, latitude: 0, zoom: 1})).toThrow('Projection custom:robinson gives no centreScale')
    for (const id of ['robinson', 'eckert-2', 'conic-conformal', 'miller']) {
      const definition = own(id), measured = {...definition, centreScale: measureCentreScale(definition.create, definition.camera)}
      for (const latitude of [0, 33, -70]) {
        const camera = {longitude: 5, latitude, zoom: 2.5}, [south, north] = definition.latitudeRange ?? [-90, 90]
        const old = 2.5 + Math.log2(1 / (2 * Math.PI) / (measuredScale(definition, Math.max(south, Math.min(north, latitude))) / widthOf(definition)))
        expect(matchZoom('equirectangular', measured, camera)).toBe(old)
      }
    }
  })
})

// The package as a site's bundler meets it: dist, d3 external.
const entryFile = (entry: string) => join(root, pkg.exports[entry].import).replaceAll('\\', '/')
const byIdFile = (id: string) => join(root, 'dist/projections/by-id', id + '.js').replaceAll('\\', '/')
async function bundle(code: string) {
  mkdirSync(join(root, '.local'), {recursive: true})
  const dir = mkdtempSync(join(root, '.local', 'proj-0156-'))
  try {
    writeFileSync(join(dir, 'main.js'), code)
    const output = [await build({root: dir, logLevel: 'silent', configFile: false, build: {write: false, modulePreload: false, minify: true, rollupOptions: {input: join(dir, 'main.js'), external: id => /^d3-/.test(id)}}})].flat().map(result => {if (!('output' in result)) throw Error('Unexpected watch mode'); return result})[0].output
    return output.filter(chunk => chunk.type === 'chunk')
  } finally {rmSync(dir, {recursive: true, force: true})}
}

describe('#59 and #51 in a bundle', () => {
  test('matchZoom carries no measuring', async () => {
    const [main] = await bundle(`import {matchZoom} from '${entryFile('.')}'\nglobalThis.z = matchZoom\n`)
    expect(main.code).not.toMatch(/\.rotate\(|1e-4|\.0001/)
    // 0.25.0 (lib-view): the byte limit (800 B gzip) was taken out; matchZoom knows four more maps (docs/view-0250.md).
  }, 60000)
  test('a page that may register two maps carries no registerProjection before it does, and each map is still one chunk', async () => {
    const chunks = await bundle(`import {createProjection, invertPoint, normalizeCamera} from '${entryFile('.')}'
globalThis.draw = (k, c) => invertPoint(createProjection(k, normalizeCamera(c, k), {width: 100, height: 100}), k, [1, 1])
const loads = {mollweide: () => import('${byIdFile('mollweide')}'), conic: () => import('${byIdFile('conic-conformal')}')}
globalThis.load = id => loads[id]().then(m => m.register())\n`)
    const main = chunks.find(chunk => chunk.isEntry)
    expect(main!.code).not.toMatch(/already registered/)
    const files = chunks.map(chunk => chunk.fileName)
    expect(chunks.filter(chunk => !chunk.isEntry).map(chunk => chunk.imports.filter((name: string) => files.includes(name) && name !== main!.fileName).length)).toEqual([0, 0])
  }, 60000)
})

// Each case in a fresh process: whether a map is registered is what is tried.
function fresh(code: string) {
  const source = `import * as core from ${JSON.stringify(pathToFileURL(join(root, 'src/core/projection.ts')).href)}\n` +
    `const out = []; const attempt = f => {try {return f()} catch (error) {return String(error.message)}}\n${code}\nconsole.log(JSON.stringify(out))\n`
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-proj-0156-')), file = join(work, 'case.mjs')
  try {
    writeFileSync(file, source)
    const run = Bun.spawnSync([process.execPath, file], {cwd: root})
    if (run.exitCode !== 0) throw Error(run.stderr.toString())
    return JSON.parse(run.stdout.toString())
  } finally {rmSync(work, {recursive: true, force: true})}
}
const byIdUrl = (id: string) => JSON.stringify(pathToFileURL(join(root, 'src/projections/by-id', id + '.ts')).href)

describe('#51: register() of /projections/<id> does what registerProjection did', () => {
  test('it registers the map and its frame, twice harmlessly, and the latitude range of a kind asked for before', () => {
    const out = fresh(`
      const frames = await import(${JSON.stringify(pathToFileURL(join(root, 'src/core/frames.ts')).href)})
      const conic = await import(${byIdUrl('conic-conformal')})
      const camera = {longitude: 0, latitude: 89, zoom: 1}
      out.push(attempt(() => core.createProjection('conic-conformal', camera, {width: 100, height: 100})))
      out.push(core.normalizeCamera(camera, 'conic-conformal').latitude)
      conic.register(); conic.register()
      out.push(core.normalizeCamera(camera, 'conic-conformal').latitude)
      out.push(core.registeredProjections().includes('conic-conformal'), frames.registeredProjectionFrames().includes(conic.conicConformalFrame))
      out.push(typeof core.createProjection('conic-conformal', camera, {width: 100, height: 100}))
      const mollweide = await import(${byIdUrl('mollweide')})
      core.registerProjection({...mollweide.definition})
      out.push(attempt(() => mollweide.register()))
      out.push(attempt(() => core.registerProjection(conic.definition)))`)
    expect(out).toEqual([
      'Unknown projection conic-conformal: register it, e.g. registerExtendedProjections() from @dajiaohuang/orbcraft/projections',
      89, 85, true, true, 'function', 'Projection mollweide is already registered', null,
    ])
  })
})

// Bun.build, minified, d3 external, gzip level 9, as `tools/perf/entry-sizes.ts`; the numbers are 0.15.5's (docs/proj-0156.md).
// Since 0.15.9 (#59) the messages of the errors are written for development only, so the probe is a production build
// (NODE_ENV "production", as the tool has built since 0.15.6); Bun keeps the 40 characters of nodeEnvWritten that the
// folded test no longer calls, which Vite and Rollup drop (docs/bundle-0159.md).
async function shaken(entry: string, symbols: string[]) {
  const external = [...Object.keys(pkg.peerDependencies), ...Object.keys(pkg.dependencies)].flatMap(name => [name, name + '/*'])
  const file0 = pkg.exports[entry] ? join(root, pkg.exports[entry].import) : byIdFile(entry.slice('./projections/'.length))
  const work = mkdtempSync(join(tmpdir(), 'orbcraft-proj-0156-shake-')), file = join(work, 'probe.mjs')
  try {
    writeFileSync(file, `export {${symbols.join(', ')}} from ${JSON.stringify(file0)}\n`)
    const result = await Bun.build({entrypoints: [file], minify: true, target: 'browser', format: 'esm', external, define: {'process.env.NODE_ENV': '"production"'}})
    return gzip((await Promise.all(result.outputs.map(output => output.text()))).join(''))
  } finally {rmSync(work, {recursive: true, force: true})}
}
describe('sizes against 0.15.5', () => {
  test.each([
    ['.', ['matchZoom'], 850 - 100],
    // 0.25.0 (lib-view): createProjection, normalizeCamera, registeredProjections and matchZoom (1879 B) taken out:
    // matchZoom knows four more maps (docs/view-0250.md).
    // createProjection alone: 10 B smaller minified, within 10 B gzip.
    ['.', ['createProjection'], 1490 + 10],
    // 0.23.0: +86 B for the shared stream probe and the seam argument of wrapLongitude (docs/sphere-0230.md).
    ['.', ['normalizeCamera', 'invertPoint'], 674 + 86],
    // Bun: +5 B for nodeEnvWritten, which it keeps (above); under Vite 8.4.2 registerProjection is 39 B smaller than in 0.15.8.
    ['.', ['registerProjection'], 336 + 5],
    ['./projections/mollweide', ['register'], 669 - 40],
    ['./projections/azimuthal-equal-area', ['register'], 727 - 40],
    // 0.23.0: up to +9 B each for RAD imported from core/angles (a literal, longer than Math.PI / 180) (docs/sphere-0230.md).
    ['./projections/conic-conformal', ['register'], 1683 + 10 + 5],
    ['./projections/conic-equal-area', ['register'], 1678 - 40 + 4],
    // 0.18.0: Miller carries its frame (#9): registerProjectionFrame and the formula, +111 B (docs/proj-0180.md).
    ['./projections/miller', ['register'], 512 - 100 + 111 + 9],
  ])('%s %p', async (entry, symbols, most) => {
    expect(await shaken(entry, symbols)).toBeLessThanOrEqual(most)
  }, 60000)
})
