import {describe, expect, it} from 'vitest'
import {createProjection, invertPoint, visiblePointProjector, panCamera, zoomCamera, normalizeCamera, projections, definePlanet, surfaceDistanceM, surfacePosition, sphericalMapCollection, mapDisplayDetail} from '../../src/index'
import {defineElevationGrid, sampleElevation, renderTerrain, connectedOcean, rasterCoast, encodeCoast, decodeCoast} from '../../src/terrain/index'
import {fromLegacyView, toLegacyView} from '../../src/adapters'
import {geoArea} from 'd3-geo'

const viewport = {width: 1000, height: 600}, camera = {longitude: 160, latitude: 25, zoom: 2}
const planet = definePlanet({id: 'test', name: 'Test', radiusM: 1_000_000, coordinates: 'body-fixed-east-north-degrees'})
describe('projection and camera contracts', () => {
  it.each(projections)('%s shares forward/inverse, pan and zoom coordinates', kind => {
    const projection = createProjection(kind, camera, viewport)
    expect(projection([camera.longitude, camera.latitude])![0]).toBeCloseTo(500, 5)
    expect(projection([camera.longitude, camera.latitude])![1]).toBeCloseTo(300, 5)
    const anchor: [number, number] = [540, 320], point = invertPoint(projection, kind, anchor)!
    expect(point).not.toBeNull()
    const zoomed = zoomCamera(camera, kind, viewport, 3, anchor)
    const next = createProjection(kind, zoomed, viewport)(point)!
    expect(Math.hypot(next[0] - anchor[0], next[1] - anchor[1])).toBeLessThan(.2)
    const panned = panCamera(camera, kind, viewport, 40, 0)
    expect(panned.longitude).toBeLessThan(camera.longitude)
  })
  it('clips the globe back and empty corners in both picking directions', () => {
    const p = createProjection('orthographic', {longitude: 0, latitude: 0, zoom: 1}, viewport)
    expect(visiblePointProjector(p)([180, 0])).toBeNull()
    expect(invertPoint(p, 'orthographic', [0, 0])).toBeNull()
    expect(visiblePointProjector(p)([0, 0])).toEqual([500, 300])
  })
  it('keeps application zoom limits out of the shared implementation', () => {
    expect(normalizeCamera({longitude: 541, latitude: 99, zoom: 20}, 'mercator', {min: 1, max: 6})).toEqual({longitude: -179, latitude: 85.0511287798066, zoom: 6})
  })
  it('keeps original camera order in the migration adapter', () => {
    const legacy = {center: [12, 150] as [number, number], zoom: 4}
    expect(fromLegacyView(legacy)).toEqual({longitude: 150, latitude: 12, zoom: 4})
    expect(toLegacyView(fromLegacyView(legacy))).toEqual(legacy)
  })
})
describe('planet independence', () => {
  it('uses the configured radius in distances and body-fixed positions', () => {
    expect(surfaceDistanceM(planet, [0, 0], [90, 0])).toBeCloseTo(Math.PI * planet.radiusM / 2)
    expect(surfaceDistanceM({...planet, radiusM: 2_000_000}, [0, 0], [90, 0])).toBeCloseTo(Math.PI * planet.radiusM)
    expect(surfacePosition(planet, [0, 0], 100)[0]).toBe(1_000_100)
    expect(surfacePosition(planet, [90, 0])[1]).toBeCloseTo(1_000_000)
  })
  it('rejects an invalid external planet definition', () => {
    expect(() => definePlanet({...planet, radiusM: 0})).toThrow('positive radiusM')
  })
})
describe('terrain and coast extraction', () => {
  const grid = defineElevationGrid({width: 3, height: 2, values: new Float32Array([0, 10, 0, 20, 30, 20]), bounds: [-180, -90, 180, 90]})
  it('bilinearly samples a body-fixed grid across the longitude seam', () => {
    expect(sampleElevation(grid, 0, 0)).toBe(20)
    expect(sampleElevation(grid, 180, 0)).toBe(sampleElevation(grid, -180, 0))
    expect(sampleElevation(grid, 360, 0)).toBe(sampleElevation(grid, 0, 0))
  })
  it('keeps absent coverage and noData transparent', () => {
    const regional = defineElevationGrid({...grid, bounds: [-10, -10, 10, 10]})
    expect(sampleElevation(regional, 30, 0)).toBeNull()
    expect(sampleElevation({...grid, noData: 10}, 0, 0)).toBeNull()
    expect(() => defineElevationGrid({...grid, values: new Float32Array(1)})).toThrow('Invalid elevation grid')
  })
  it('uses the exact vector globe outline for terrain alpha', () => {
    const rgba = renderTerrain(grid, {id: 1, camera: {longitude: 0, latitude: 0, zoom: 1}, projection: 'orthographic', viewport, width: 100, height: 60, planet, style: {seaLevelM: 0, exaggeration: 1, hillshade: false}})
    expect(rgba[3]).toBe(0)
    expect(rgba[(30 * 100 + 50) * 4 + 3]).toBe(255)
  })
  it('does not flood an isolated below-water basin from another ocean seed', () => {
    const mask = connectedOcean([-1, 3, -1, -1, 3, -1], 3, 2, 0, [0])
    expect([...mask.ocean]).toEqual([1, 0, 0, 1, 0, 0])
  })
  it('retains raster boundary coordinates through compact coastline encoding', () => {
    const coast = rasterCoast([0, 1, 0, 1], 2, 2, [0, 0, 2, 2])
    expect(coast.coordinates).toEqual([[[1, 2], [1, 0]]])
    expect(decodeCoast(encodeCoast(coast))).toEqual(coast)
  })
})
describe('display geometry', () => {
  it('normalizes small spherical polygons without mutating source bytes', () => {
    const source = {type: 'FeatureCollection' as const, features: [{type: 'Feature' as const, properties: {}, geometry: {type: 'Polygon' as const, coordinates: [[[0, 0], [20, 0], [20, 20], [0, 20], [0, 0]]]}}]}
    const original = JSON.stringify(source), result = sphericalMapCollection(source)
    expect(geoArea(result)).toBeLessThan(2 * Math.PI)
    expect(JSON.stringify(source)).toBe(original)
    expect(sphericalMapCollection(source)).toBe(result)
    const preview = mapDisplayDetail(result, 1)
    expect(preview.type).toBe('FeatureCollection')
    expect(JSON.stringify(source)).toBe(original)
  })
})
