import {describe, expect, test} from 'bun:test'
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {geoMercator, geoStereographic, type GeoProjection} from 'd3-geo'
import {orbcraftModules} from '../../src/bundler'
import {builtInViewCamera} from '../../src/core/builtInViews'
import {createProjection, visiblePointProjector} from '../../src/core/projection'
import {checkPrecision, setPrecision, withPrecision} from '../../src/core/precision'
import {Ellipsoid, WGS84, geodesicLine, geodesicPath, geodesicPathLength, sphereDistance} from '../../src/geodesy'
import {
  azimuthalEqualAreaChoice, equalEarthChoice, findProjectionChoice, loadProjectionChoice, mollweideChoice, naturalEarthChoice,
  orthographicChoice, projectionChoice, projectionReady, readProjectionChoice,
} from '../../src/projections/catalog'
import {mapCameras, rotatingCameras} from '../../src/view/mapCameras'
import {planeCameras} from '../../src/view/planeCamera'
import {polarCameras, polarProjection, projectionCameras} from '../../src/view/projectionCameras'
import {register as registerStereographic} from '../../src/projections/by-id/stereographic'
import type {Camera, Viewport} from '../../src/core/types'

// 0.35.0, the library needs of the 0.35 site audit (docs/releases.md): camera `precision` (homo, evo-neon and
// solar-clean each wrapped `project` for it), `withPrecision` (homo's try/finally around single draws), polar views
// and fitted framing for `projectionCameras` (solar-clean's `surfaceCameras`), catalogue lookups by id (seven sites)
// geodesic paths on an ellipsoid (homo's `shared/measure.ts`) and chunk groups by public entry (evo-neon's and homo's
// `vite.config.ts` named built files of the library).
registerStereographic()
const viewport: Viewport = {width: 800, height: 600}
const camera: Camera = {longitude: 12, latitude: 34, zoom: 2}
const precisionOf = (projection: GeoProjection) => projection.precision()
const near = (a: number, b: number, within = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(within)

describe('mapCameras({precision})', () => {
  test('createProjection makes 0.5; a number sets it on every projection the model makes', () => {
    near(precisionOf(mapCameras('equal-earth').project(camera, viewport)), 0.5)
    near(precisionOf(mapCameras('equal-earth', {precision: 0.7}).project(camera, viewport)), 0.7)
    near(precisionOf(mapCameras('equal-earth', {precision: 0}).project(camera, viewport)), 0)
    near(precisionOf(mapCameras('equal-earth', {precision: 2}).project(camera, viewport)), 2)
  })
  test('a function of the id serves one options object for several maps (homo: 0.3 for the globe, 0.7 for the others)', () => {
    const options = {precision: (kind: string) => kind === 'orthographic' ? 0.3 : 0.7}
    near(precisionOf(mapCameras('orthographic', options).project(camera, viewport)), 0.3)
    near(precisionOf(mapCameras('mercator', options).project(camera, viewport)), 0.7)
    // undefined: the projection keeps what createProjection gave it.
    near(precisionOf(mapCameras('mercator', {precision: () => undefined}).project(camera, viewport)), 0.5)
  })
  test('the projection is the one createProjection makes: same pixels, still a built-in view, with a clip margin too', () => {
    const model = mapCameras('natural-earth', {precision: 0.7}), made = model.project(camera, viewport)
    const plain = createProjection('natural-earth', camera, viewport)
    for (const point of [[0, 0], [100, 60], [-170, -40], [179, 10]] as [number, number][]) expect(made(point)).toEqual(plain(point))
    expect(builtInViewCamera(made, 'natural-earth', viewport)).toEqual(camera)
    const wide = mapCameras('natural-earth', {precision: 0.7, clipMargin: 8}).project(camera, viewport)
    expect(wide.clipExtent()).toEqual([[-8, -8], [808, 608]])
    near(precisionOf(wide), 0.7)
  })
  test('without options the model is what it was: precision untouched, the same projection object kind', () => {
    const made = mapCameras('orthographic').project(camera, viewport)
    near(precisionOf(made), 0.5)
    expect(builtInViewCamera(made, 'orthographic', viewport)).toEqual(camera)
  })
  test('rotatingCameras over it keeps the precision (homo, evo-neon)', () => {
    const turned = rotatingCameras(mapCameras('mercator', {precision: 0.7})).project({...camera, bearing: 30}, viewport)
    near(precisionOf(turned), 0.7)
    near(turned.angle(), 30, 1e-9)
  })
  test('a precision d3 cannot use is refused when the model is made', () => {
    for (const bad of [-1, NaN, Infinity]) expect(() => mapCameras('mercator', {precision: bad})).toThrow(RangeError)
    expect(() => mapCameras('mercator', {precision: () => -1})).toThrow(RangeError)
  })
  test('a plane frame accepts the option and ignores it: it has nothing to resample', () => {
    const plane = planeCameras({extent: [0, 0, 1000, 500]}, {precision: 0.7})
    const made = plane.project({longitude: 500, latitude: 250, zoom: 0}, viewport)
    expect(typeof made.precision).toBe('undefined')
    expect(setPrecision(made, 2)).toBe(made)
    expect(withPrecision(made, 2, () => 'drawn')).toBe('drawn')
  })
})

describe('withPrecision', () => {
  const projection = () => createProjection('equal-earth', camera, viewport)
  test('sets the precision for the draw, returns its value and puts the projection\'s own back', () => {
    const p = projection()
    const seen = withPrecision(p, 2, () => precisionOf(p))
    near(seen, 2)
    near(precisionOf(p), 0.5)
    expect(withPrecision(p, 0, () => [precisionOf(p), 7])).toEqual([0, 7])
  })
  test('restores when the draw throws, and nested calls restore in order', () => {
    const p = projection()
    expect(() => withPrecision(p, 2, () => {throw new Error('draw failed')})).toThrow('draw failed')
    near(precisionOf(p), 0.5)
    withPrecision(p, 2, () => {
      withPrecision(p, 0, () => near(precisionOf(p), 0))
      near(precisionOf(p), 2)
    })
    near(precisionOf(p), 0.5)
  })
  test('the lines it draws are resampled to the precision: fewer vertices at 2 than at 0.1', () => {
    const p = projection(), line: GeoJSON.LineString = {type: 'LineString', coordinates: [[-170, -50], [170, 50]]}
    const points = (precision: number) => {
      const out: number[][] = []
      withPrecision(p, precision, () => {
        const sink = p.stream({point: (x: number, y: number) => out.push([x, y]), lineStart() {}, lineEnd() {}, polygonStart() {}, polygonEnd() {}, sphere() {}})
        sink.lineStart()
        for (const [lon, lat] of line.coordinates) sink.point(lon, lat)
        sink.lineEnd()
      })
      return out.length
    }
    expect(points(0.1)).toBeGreaterThan(points(2))
  })
  test('refuses a precision d3 cannot use, before drawing', () => {
    let drawn = false
    expect(() => withPrecision(projection(), -1, () => {drawn = true})).toThrow(RangeError)
    expect(drawn).toBe(false)
    expect(() => checkPrecision(NaN)).toThrow(RangeError)
  })
})

describe('projectionCameras({precision, fitMargin}) and polar views', () => {
  // solar-clean's surfaceCameras: the page measured the fit once for each viewport and gave the camera model the projection with it.
  const solar = () => {
    let fitted: {width: number; height: number; scale: number; translate: [number, number]} | null = null
    const base = () => geoStereographic().rotate([0, -90, 0]).clipAngle(90).precision(0.3)
    return projectionCameras(v => {
      if (!fitted || fitted.width !== v.width || fitted.height !== v.height) {
        const fit = base().fitExtent([[6, 6], [v.width - 6, v.height - 6]], {type: 'Sphere'})
        fitted = {width: v.width, height: v.height, scale: fit.scale(), translate: fit.translate()}
      }
      return base().scale(fitted.scale).translate(fitted.translate)
    }, {pan: 'translate'})
  }
  test('fitMargin reproduces the by-hand fit: the same pixels at every camera, for two viewport sizes', () => {
    const by = solar(), option = projectionCameras(() => geoStereographic().rotate([0, -90, 0]).clipAngle(90), {pan: 'translate', fitMargin: 6, precision: 0.3})
    for (const v of [viewport, {width: 390, height: 844}]) {
      const start = by.fitted(v)
      expect(option.fitted(v)).toEqual(start)
      for (const c of [start, {...start, zoom: 1.5}, by.pan(by.zoom(start, v, 2, [200, 150]), v, 30, -20)]) {
        const a = by.project(c, v), b = option.project(c, v)
        for (const point of [[0, 90], [30, 60], [-120, 20], [10, 85]] as [number, number][]) expect(b(point)).toEqual(a(point))
        near(precisionOf(b), 0.3)
      }
    }
  })
  test('fitMargin 0 touches the edges of the viewport; a margin leaves its pixels clear', () => {
    const make = () => geoStereographic().rotate([0, -90, 0]).clipAngle(90)
    for (const margin of [0, 10]) {
      const model = projectionCameras(make, {pan: 'translate', fitMargin: margin}), p = model.project(model.fitted(viewport), viewport)
      const pole = p([0, 90])!, rim = p([0, 0])!
      near(Math.hypot(rim[0] - pole[0], rim[1] - pole[1]), (Math.min(viewport.width, viewport.height) - 2 * margin) / 2, 1e-6)
    }
  })
  test('zoom scales the fitted map; a pan slides it (translate)', () => {
    const model = projectionCameras(() => geoStereographic().rotate([0, -90, 0]).clipAngle(90), {pan: 'translate', fitMargin: 4})
    const start = model.fitted(viewport), zoomed = model.zoom(start, viewport, 1, [400, 300])
    near(model.project(zoomed, viewport).scale() / model.project(start, viewport).scale(), 2, 1e-9)
    const panned = model.pan(zoomed, viewport, 60, 0), before = model.project(zoomed, viewport).invert!([300, 300])!
    const after = model.project(panned, viewport)(before)!
    near(after[0], 360, 1e-3); near(after[1], 300, 1e-3)
  })
  test('without the options the model is unchanged', () => {
    const make = (v: Viewport) => geoMercator().fitExtent([[0, 0], [v.width, v.height]], {type: 'Sphere'})
    const model = projectionCameras(make), p = model.project(model.fitted(viewport), viewport)
    near(precisionOf(p), precisionOf(make(viewport)))
  })
  test('bad options are refused', () => {
    const make = () => geoStereographic()
    expect(() => projectionCameras(make, {precision: -1})).toThrow(RangeError)
    expect(() => projectionCameras(make, {fitMargin: -1})).toThrow(RangeError)
    expect(() => projectionCameras(make, {fitMargin: NaN})).toThrow(RangeError)
  })
  test('polarProjection: the pole in the middle, the hemisphere clipped; polarCameras fits it', () => {
    const north = polarProjection('north'), south = polarProjection('south')
    near(north.clipAngle()!, 90)
    const n = north.translate(), s = south.translate()
    expect(north([0, 90])).toEqual(n)
    expect(south([0, -90])).toEqual(s)
    for (const [pole, other] of [['north', -90], ['south', 90]] as const) {
      const model = polarCameras(pole, {margin: 6}), start = model.fitted(viewport), p = model.project(start, viewport)
      const centre = p([0, pole === 'north' ? 90 : -90])!
      near(centre[0], viewport.width / 2); near(centre[1], viewport.height / 2)
      // The far pole is not shown: the hemisphere is clipped (a point the stream drops is not visible).
      expect(visiblePointProjector(p)([0, other])).toBeNull()
      // The equator is the rim of the disc, 6 px clear of the tighter side of the viewport.
      const rim = p([0, 0])!
      near(Math.hypot(rim[0] - centre[0], rim[1] - centre[1]), (Math.min(viewport.width, viewport.height) - 12) / 2, 1e-6)
    }
    expect(polarCameras('north', {precision: 0.3}).project({longitude: 0, latitude: 90, zoom: 0}, viewport).precision()).toBeCloseTo(0.3, 9)
  })
  test('an azimuthal map of the catalogue by id, and an unknown id says what to do', () => {
    expect(() => polarProjection('north', 'custom:no-such-map')).toThrow(/register/)
    near(polarProjection('south', 'orthographic').clipAngle()!, 90)
  })
})

describe('catalogue lookups by id', () => {
  const list = [equalEarthChoice, naturalEarthChoice, orthographicChoice, mollweideChoice, azimuthalEqualAreaChoice]
  test('findProjectionChoice: the choice of the list, or undefined for anything else', () => {
    expect(findProjectionChoice(list, 'mollweide')).toBe(mollweideChoice)
    expect(findProjectionChoice(list, 'robinson')).toBeUndefined()
    expect(findProjectionChoice(list, null)).toBeUndefined()
    expect(findProjectionChoice(list, undefined)).toBeUndefined()
  })
  test('readProjectionChoice: a value from a URL, with a fallback id or the first choice', () => {
    expect(readProjectionChoice(list, 'orthographic', 'equal-earth').id).toBe('orthographic')
    expect(readProjectionChoice(list, 'bogus', 'natural-earth').id).toBe('natural-earth')
    expect(readProjectionChoice(list, null).id).toBe('equal-earth')
    expect(() => readProjectionChoice(list, 'x', 'robinson')).toThrow(RangeError)
    expect(() => readProjectionChoice([], 'x')).toThrow(RangeError)
  })
  test('loadProjectionChoice: resolves at once for a known map, loads a listed one, rejects an unlisted one', async () => {
    await loadProjectionChoice(list, 'equal-earth')
    let loads = 0
    const made = projectionChoice({id: 'custom:fake-0350', name: {en: 'Fake', zh: '假'}, family: 'other', properties: []} as never, async () => ({register() {loads++}}))
    await loadProjectionChoice([made], 'custom:fake-0350')
    expect(loads).toBe(1)
    expect(projectionReady('custom:fake-0350')).toBe(false)
    await expect(loadProjectionChoice(list, 'robinson')).rejects.toThrow('No projection choice for robinson')
    await loadProjectionChoice(list, 'mollweide')
    expect(projectionReady('mollweide')).toBe(true)
    await loadProjectionChoice(list, 'mollweide')
  })
})

describe('geodesic paths on an ellipsoid', () => {
  const wgs84 = new Ellipsoid(WGS84.a, WGS84.f), R = 6371008.8, ball = new Ellipsoid(R, 0)
  test('legs, total and bearings are the inverse problem leg by leg', () => {
    const points: [number, number][] = [[0, 0], [10, 20], [-170, 60], [-175, -10]]
    const {legs, total} = geodesicPath(wgs84, points)
    expect(legs.length).toBe(3)
    let sum = 0
    for (let i = 0; i < 3; i++) {
      const direct = wgs84.inverse(points[i], points[i + 1])
      expect(legs[i]).toEqual({distance: direct.distance, initialBearing: direct.initialBearing, finalBearing: direct.finalBearing})
      sum += direct.distance
    }
    expect(total).toBe(sum)
    expect(geodesicPathLength(wgs84, points)).toBe(sum)
  })
  test('a degree of meridian on WGS84, and on a sphere the great circle', () => {
    near(geodesicPathLength(wgs84, [[0, 0], [0, 1]]), 110574.389, 1e-3)
    near(geodesicPathLength(ball, [[10, 20], [100, -30], [-40, 5]]), sphereDistance([10, 20], [100, -30], R) + sphereDistance([100, -30], [-40, 5], R), 1e-4)
  })
  test('fewer than two positions: no legs and no length', () => {
    expect(geodesicPath(wgs84, [])).toEqual({legs: [], total: 0})
    expect(geodesicPathLength(wgs84, [[3, 4]])).toBe(0)
  })
  test('invalid positions are refused', () => {
    expect(() => geodesicPath(wgs84, [[0, 0], [NaN, 0]])).toThrow(RangeError)
    expect(() => geodesicPath(wgs84, [[0, 0], [10, 91]])).toThrow(RangeError)
    expect(() => geodesicLine(wgs84, [[0, 0], [1, 91]])).toThrow(RangeError)
  })
  test('geodesicLine: the input positions are kept, parts are at most the step long, and the parts lie on the geodesic', () => {
    const points: [number, number][] = [[-120, 35], [-60, 60], [20, 10]]
    const line = geodesicLine(wgs84, points, {step: 100_000})
    expect(line.type).toBe('LineString')
    expect(line.coordinates[0]).toEqual(points[0])
    expect(line.coordinates.at(-1)).toEqual(points[2])
    expect(line.coordinates).toContainEqual(points[1])
    let along = 0
    for (let i = 1; i < line.coordinates.length; i++) {
      const {distance} = wgs84.inverse(line.coordinates[i - 1] as [number, number], line.coordinates[i] as [number, number])
      expect(distance).toBeLessThanOrEqual(100_000 * (1 + 1e-9))
      along += distance
    }
    // The sampled line is the path: its parts add up to the legs (the points are on the geodesic).
    near(along / geodesicPathLength(wgs84, points), 1, 1e-9)
  })
  test('geodesicLine: the default step is 50 km, maxParts bounds a leg, a single position is a one-position line', () => {
    const pair: [number, number][] = [[0, 0], [0, 10]]
    const distance = geodesicPathLength(wgs84, pair)
    expect(geodesicLine(wgs84, pair).coordinates.length).toBe(Math.ceil(distance / 50_000) + 1)
    expect(geodesicLine(wgs84, pair, {step: 1, maxParts: 7}).coordinates.length).toBe(8)
    expect(geodesicLine(wgs84, [[5, 6]]).coordinates).toEqual([[5, 6]])
    expect(geodesicLine(wgs84, []).coordinates).toEqual([])
    expect(() => geodesicLine(wgs84, pair, {step: 0})).toThrow(RangeError)
    expect(() => geodesicLine(wgs84, pair, {maxParts: 0})).toThrow(RangeError)
  })
})

describe('orbcraftModules: chunk groups by the library\'s public entries', () => {
  // A package as the build leaves it: entries, shared chunks in dist/core, an import() and a file of another package.
  const root = mkdtempSync(join(tmpdir(), 'orbcraft-closure-'))
  const write = (file: string, code: string) => {mkdirSync(join(root, file, '..'), {recursive: true}); writeFileSync(join(root, file), code)}
  write('package.json', JSON.stringify({name: '@dajiaohuang/orbcraft', exports: {'.': {types: './t.d.ts', import: './dist/index.js'}, './view': {import: './dist/view.js'}, './plain': './dist/plain.js'}}))
  write('dist/index.js', 'import{a}from"./core/a.js";export*from"./core/b.js";export const lazy=()=>import("./lazy.js");import "d3-geo";')
  write('dist/view.js', "import {a} from './core/a.js'\nimport './core/c.js'\nexport {d} from \"./core/d.js\"")
  write('dist/plain.js', 'export const plain=1')
  write('dist/lazy.js', 'import"./core/e.js"')
  for (const name of ['a', 'b', 'c', 'd', 'e']) write(`dist/core/${name}.js`, name === 'a' ? 'import{b}from"./b.js";export const a=b' : `export const ${name}=1`)
  const at = (file: string) => resolve(root, file).replace(/\\/g, '/')
  const names = (set: ReadonlySet<string>) => [...set].map(file => file.slice(at('dist').length + 1)).sort()
  test('an entry and what it imports statically; import() is left out unless asked for', () => {
    const modules = orbcraftModules(['.'], {root})
    expect(names(modules.files)).toEqual(['core/a.js', 'core/b.js', 'index.js'])
    expect(names(orbcraftModules(['.'], {root, dynamic: true}).files)).toEqual(['core/a.js', 'core/b.js', 'core/e.js', 'index.js', 'lazy.js'])
    expect(names(orbcraftModules(['./view'], {root}).files)).toEqual(['core/a.js', 'core/b.js', 'core/c.js', 'core/d.js', 'view.js'])
    expect(names(orbcraftModules(['./plain', '.'], {root}).files)).toEqual(['core/a.js', 'core/b.js', 'index.js', 'plain.js'])
  })
  test('except takes out what other entries need', () => {
    expect(names(orbcraftModules(['./view'], {root, except: ['.']}).files)).toEqual(['core/c.js', 'core/d.js', 'view.js'])
  })
  test('test() answers for a module id: a path, with a query, as a part, and not for anything else', () => {
    const modules = orbcraftModules(['.'], {root})
    expect(modules.test(at('dist/core/a.js'))).toBe(true)
    expect(modules.test(at('dist/core/a.js').replace(/\//g, '\\'))).toBe(true)
    expect(modules.test(at('dist/core/a.js') + '?v=1')).toBe(true)
    expect(modules.test(at('dist/core/a.js') + '?orbcraft-split=3')).toBe(true)
    expect(modules.test(at('dist/core/c.js'))).toBe(false)
    expect(modules.test('\0rolldown/runtime.js')).toBe(false)
    expect(modules.test(at('src/core/a.js'))).toBe(false)
  })
  test('an unknown subpath is refused, and a package that is not there says so', () => {
    expect(() => orbcraftModules(['./nope'], {root})).toThrow(RangeError)
    expect(() => orbcraftModules(['.'], {root: join(root, 'missing')})).toThrow()
  })
  // Against the built library, when it is built (bun run build:lib): the root entry's closure holds the projection modules.
  const built = resolve(import.meta.dir, '../../dist/view-interact.js')
  test.skipIf(!existsSync(built))('the built library: the entries\' closures hold their shared chunks, and the unexported subpaths none', () => {
    const interact = orbcraftModules(['./view/interact']), rootEntry = orbcraftModules(['.'])
    expect(interact.files.size).toBeGreaterThan(1)
    const core = [...rootEntry.files].filter(file => /\/dist\/core\/projection\.js$/.test(file))
    expect(core.length).toBe(1)
    expect(interact.test(core[0])).toBe(true)
    expect(orbcraftModules(['./view/interact'], {except: ['.']}).test(core[0])).toBe(false)
  })
  test('cleanup', () => {rmSync(root, {recursive: true, force: true})})
})
