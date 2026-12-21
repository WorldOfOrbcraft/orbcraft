import {describe, expect, test} from 'bun:test'
import {readFileSync} from 'node:fs'
import {geoPath} from 'd3-geo'
import {createProjection, invertPoint, normalizeCamera, panCamera, zoomCamera, projections, registeredProjections, registerProjection, projectionDefinition} from '../../src/core/projection.ts'
import {coreProjectionIds, extendedProjectionIds} from '../../src/core/projectionIds.ts'
import {extendedProjections, measuredBounds, projectionCatalog, registerExtendedProjections} from '../../src/projections/index.ts'
// The terrain kernels are inlined by the build: the raster test runs on dist, with its own registry.
import {renderTerrain} from '../../dist/terrain.js'
import {registerExtendedProjections as registerBuilt} from '../../dist/projections.js'
import {decodeProject} from '../../src/editor/project.ts'
import {builtInBackends} from '../../src/core/scene.ts'

// What createProjection, panCamera and zoomCamera gave on 9dc971d (fixtures/make-projection-legacy.ts).
const legacy = JSON.parse(readFileSync(new URL('./fixtures/projection-legacy.json', import.meta.url), 'utf8'))
const same = (value: unknown) => JSON.parse(JSON.stringify(value))

describe('the five projections of 0.14.4', () => {
  test('give the same values as before the catalogue', () => {
    expect(legacy.length).toBe(60)
    // Keep exact structure and limit platform libm drift in pixel and angular coordinates.
    const reference = (v: unknown): unknown => {
      if (process.platform !== 'linux') return v
      if (typeof v === 'number') return expect.closeTo(v, 9)
      if (Array.isArray(v)) return v.map(reference)
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, reference(x)]))
      return v
    }
    for (const record of legacy) {
      const {kind, camera, viewport} = record, p = createProjection(kind, camera, viewport)
      const pixels = []
      for (let x = 0; x <= viewport.width; x += viewport.width / 8) for (let y = 0; y <= viewport.height; y += viewport.height / 8) pixels.push([x, y])
      const points = []
      for (let lon = -180; lon <= 180; lon += 22.5) for (let lat = -90; lat <= 90; lat += 15) points.push([lon, lat])
      expect(same({scale: p.scale(), rotate: p.rotate(), center: p.center(), translate: p.translate(), clipExtent: p.clipExtent(), clipAngle: p.clipAngle() ?? null,
        normalized: normalizeCamera(camera, kind), projected: points.map(point => p(point as [number, number])), inverted: pixels.map(pixel => p.invert!(pixel as [number, number])),
        zoomed: zoomCamera(camera, kind, viewport, camera.zoom + .7, [viewport.width * .3, viewport.height * .6]), panned: panCamera(camera, kind, viewport, 37, -21)}))
        .toEqual(reference((({kind: _k, camera: _c, viewport: _v, ...rest}) => rest)(record)))
    }
  })
  test('are all the core knows, and the canvas backend lists them', () => {
    expect([...projections]).toEqual([...coreProjectionIds])
    expect(builtInBackends.find(b => b.id === 'canvas')!.projections).toEqual(coreProjectionIds)
  })
})

describe('registration', () => {
  test('an unregistered projection is a clear error, and the catalogue registers by id', () => {
    const id = 'van-der-grinten'
    if (!projectionDefinition(id)) expect(() => createProjection(id, {longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 256})).toThrow(/register/)
    registerExtendedProjections([id])
    expect(projectionDefinition(id)!.id).toBe(id)
    registerExtendedProjections()
    registerExtendedProjections()
    expect(registeredProjections().sort()).toEqual([...coreProjectionIds, ...extendedProjectionIds].sort())
    expect(extendedProjections.map(d => d.id)).toEqual([...extendedProjectionIds])
  })
  test('a custom projection registers, and an id cannot be taken twice', () => {
    const base = projectionDefinition('equal-earth')
    const custom = {...base!, id: 'custom:wide' as const, unitWidth: undefined, bounds: measuredBounds(base!.create), name: {en: 'Wide', zh: '宽'}}
    registerProjection(custom)
    // Equal Earth reaches x = 2√3·π / (3·A1) at the equator and 180°, A1 = 1.340264 (Šavrič, Patterson and Jenny 2018).
    expect(custom.bounds()[1][0]).toBeCloseTo(2.70662998, 6)
    expect(createProjection('custom:wide', {longitude: 0, latitude: 0, zoom: 0}, {width: 256, height: 256}).scale()).toBeCloseTo(256 / (2 * 2.70662998), 4)
    expect(() => registerProjection({...custom})).toThrow(/already/)
  })
  test('a projection without an inverse cannot be picked, panned or zoomed about a point', () => {
    const base = projectionDefinition('equal-earth')
    registerProjection({...base!, id: 'custom:forward-only', create: () => Object.assign(base!.create(), {invert: undefined})})
    const camera = {longitude: 10, latitude: 5, zoom: 1}, p = createProjection('custom:forward-only', camera, viewport)
    expect(p.invert).toBeUndefined()
    expect(invertPoint(p, 'custom:forward-only', [320, 200])).toBeNull()
    expect(panCamera(camera, 'custom:forward-only', viewport, 30, 10)).toEqual(camera)
    expect(zoomCamera(camera, 'custom:forward-only', viewport, 2, [100, 100])).toEqual({...camera, zoom: 2})
  })
  test('project files accept every catalogue id and refuse others', () => {
    const settings = {backend: 'canvas', lod: 'sphere', seaLevelM: 0, exaggeration: 1, seed: 1, scalar: false, classes: false, timeMyr: 0, drift: false}
    const project = (projection: string) => ({version: 1, name: 'x', planet: {id: 'p', name: 'p', radiusM: 1e6, coordinates: 'body-fixed-east-north-degrees' as const}, camera: {longitude: 0, latitude: 0, zoom: 0}, layers: [], terrain: {width: 2, height: 2, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: [0, 0, 0, 0]}, notes: '', referenceUrls: [], settings: {...settings, projection}})
    for (const id of [...coreProjectionIds, ...extendedProjectionIds, 'custom:mine'] as const) expect(decodeProject(JSON.stringify(project(id))).settings!.projection).toBe(id)
    expect(() => decodeProject(JSON.stringify(project('craig')))).toThrow(/studio settings/)
  })
})

const viewport = {width: 640, height: 400}
const cameras = [{longitude: 0, latitude: 0, zoom: 0}, {longitude: 30, latitude: 20, zoom: 1.5}, {longitude: -150, latitude: -45, zoom: 3}, {longitude: 175, latitude: 60, zoom: 5}]
registerExtendedProjections()
registerBuilt()

describe.each(projectionCatalog.map(d => [d.id, d]))('%s', (id, definition) => {
  const [south, north] = definition.latitudeRange ?? [-90, 90]
  test('the world at zoom 0 fits 256 pixels wide, and d3 agrees with the measured bounds', () => {
    const p = createProjection(id, {longitude: 0, latitude: 0, zoom: 0}, {width: 1024, height: 1024})
    const [[x0, y0], [x1, y1]] = p.clipExtent()!
    // d3's own outline of the sphere, under the clip of the map, lies inside the world measured from points.
    const [[bx0, by0], [bx1, by1]] = geoPath(p).bounds({type: 'Sphere'})
    expect(bx1 - bx0).toBeLessThanOrEqual(256 + 1e-6)
    if (!definition.unitWidth) {
      expect(bx1 - bx0).toBeGreaterThan(256 - .75)
      expect(x1 - x0).toBeCloseTo(256, 6)
    }
    expect(Number.isFinite(by1 - by0) && by1 > by0 && y1 >= y0).toBe(true)
  })
  test('normalizeCamera keeps the latitude range and wraps longitude', () => {
    expect(normalizeCamera({longitude: 190, latitude: 95, zoom: 20}, id)).toEqual({longitude: -170, latitude: north, zoom: 14})
    expect(normalizeCamera({longitude: -190, latitude: -95, zoom: -3}, id)).toEqual({longitude: 170, latitude: south, zoom: 0})
  })
  test('invertPoint returns the point projected, and null off the map', () => {
    let checked = 0
    for (const camera of cameras) {
      const p = createProjection(id, camera, viewport)
      for (let lon = -175; lon <= 175; lon += 25) for (let lat = Math.max(south, -80); lat <= Math.min(north, 80); lat += 20) {
        const pixel = p([camera.longitude + lon, lat])
        if (!pixel || pixel[0] < 1 || pixel[1] < 1 || pixel[0] > viewport.width - 1 || pixel[1] > viewport.height - 1) continue
        const back = invertPoint(p, id, pixel)
        if (!back) continue // a point d3 would clip, e.g. beyond a clip circle
        const again = p(back)
        expect(Math.hypot(again![0] - pixel[0], again![1] - pixel[1])).toBeLessThan(.1)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(20)
    const far = createProjection(id, {longitude: 0, latitude: 0, zoom: 0}, {width: 4000, height: 4000})
    expect(invertPoint(far, id, [2, 2])).toBeNull()
  })
  test('pan moves the camera point under the pointer and zoom keeps its anchor', () => {
    for (const camera of cameras.slice(0, 3)) {
      const start = normalizeCamera(camera, id)
      const p = createProjection(id, start, viewport)
      const centre = invertPoint(p, id, [viewport.width / 2, viewport.height / 2])
      expect(centre).not.toBeNull()
      // A drag shorter than panCamera's step puts the point that lay behind it at the centre.
      const target = invertPoint(p, id, [viewport.width / 2 - 12, viewport.height / 2 + 8])
      const moved = panCamera(start, id, viewport, 12, -8)
      const middle = invertPoint(createProjection(id, moved, viewport), id, [viewport.width / 2, viewport.height / 2])
      expect(Math.abs(middle![1] - target![1])).toBeLessThan(1e-6)
      expect(Math.abs(((middle![0] - target![0]) % 360 + 540) % 360 - 180)).toBeLessThan(1e-6)
      // A long drag moves the map, unless a map cut into lobes (0.18.0) has a gap between them under the pointer, where
      // panCamera finds no point and leaves the camera.
      const long = createProjection(id, panCamera(start, id, viewport, 60, -40), viewport)(centre!)
      if (!('lobes' in p.preclip())) expect(Math.hypot(long![0] - viewport.width / 2, long![1] - viewport.height / 2)).toBeGreaterThan(40)
      // The first of a few anchors that lies on the map (the fan of a conic map leaves corners empty).
      const anchor = [[40, 30], [-40, -30], [40, -30], [-40, 30], [12, 8], [-12, -8]].map(([dx, dy]) => [viewport.width / 2 + dx, viewport.height / 2 + dy]).find(pixel => invertPoint(p, id, pixel as [number, number]))
      const point = invertPoint(p, id, anchor! as [number, number])
      const zoomed = zoomCamera(start, id, viewport, start.zoom + 1, anchor! as [number, number])
      expect(zoomed.zoom).toBe(start.zoom + 1)
      const pixel = createProjection(id, zoomed, viewport)(point!)
      expect(Math.hypot(pixel![0] - anchor![0], pixel![1] - anchor![1])).toBeLessThan(.5)
    }
  })
  test('a terrain raster paints the pixels that lie on the map', () => {
    const grid = {width: 72, height: 36, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: Float32Array.from({length: 72 * 36}, (_, i) => Math.sin(i / 7) * 3000)}
    const rgba = renderTerrain(grid, {id: 1, camera: {longitude: 20, latitude: 15, zoom: .6}, projection: id, viewport: {width: 320, height: 200}, width: 160, height: 100,
      planet: {id: 'p', name: 'p', radiusM: 3389500, coordinates: 'body-fixed-east-north-degrees'}, style: {seaLevelM: 0, exaggeration: 1, hillshade: true}})
    expect(rgba.length).toBe(160 * 100 * 4)
    // As many pixels are painted as there are raster pixels whose centre inverts to a point of the sphere.
    const p = createProjection(id, {longitude: 20, latitude: 15, zoom: .6}, {width: 320, height: 200})
    let opaque = 0, onMap = 0
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) opaque++
    for (let y = 0; y < 100; y++) for (let x = 0; x < 160; x++) if (invertPoint(p, id, [(x + .5) * 2, (y + .5) * 2])) onMap++
    expect(onMap).toBeGreaterThan(160 * 100 * .1)
    expect(Math.abs(opaque - onMap)).toBeLessThan(onMap * .03)
  })
})
