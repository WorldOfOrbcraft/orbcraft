// lib-geo-0240 (docs/geo-0240.md): antipodal interpolation, celestial longitudes, caps round a stated pole, distance
// from an outline (plane and sphere), cylindrical charts, layers cut at build time and whole-grid hillshade.
import {test, expect, describe} from 'bun:test'
import {geoContains, geoInterpolate} from 'd3-geo'
import type {MultiPolygon, Polygon} from '../../src/core/geojson'
import {lcg} from '../fixtures/random'
import {wrapLongitude, wrapLongitudeTo, skyLongitude, fromSkyLongitude, RAD} from '../../src/core/angles.ts'
import {arcAngle, centralAngle, fromUnitVector, fromUnitVectorTo, greatCircleInterpolator, interpolateGreatCircle, toUnitVector} from '../../src/core/sphereMath.ts'
import {windForSphere, polarCap, sphereSignedDistance, sphereInsideBy, sphereArea} from '../../src/geodesy/index.ts'
import {pointInsideBy, flatPointInsideBy, flatRingsOf, signedDistance} from '../../src/geometry/planar.ts'
import {cylindricalChart, frameToParent, parentToFrame} from '../../src/content/frames.ts'
import {splitLayerAtAntimeridian, splitAtAntimeridian, isSeamStep} from '../../src/content/antimeridian.ts'
import {encodeRegionLayers, decodeRegionLayers} from '../../src/content/encode.ts'
import type {RegionLayer, WorldFrame} from '../../src/content/types.ts'
import {hillshadeGrid, shadeElevationGrid} from '../../src/terrain/hillshadeGrid.ts'
import {hillshadeLight, hillshadeShade, type HillshadeStyle} from '../../src/terrain/hillshade.ts'
import * as terrainEntry from '../../src/terrain/index.ts'

describe('antipodal great-circle interpolation', () => {
  const a = [10, 20], b = [-170, -20]
  test('without via: NaN, as since 0.23.0', () => {
    expect(interpolateGreatCircle(a, b, .5)).toEqual([NaN, NaN])
    expect(greatCircleInterpolator(a, b)(.25)).toEqual([NaN, NaN])
  })
  test('via picks the half circle through it; ends and spacing hold', () => {
    const via = [100, 0], at = greatCircleInterpolator(a, b, via)
    for (const t of [0, .1, .25, .5, .75, 1]) {
      const p = at(t), q = greatCircleInterpolator(a, b, via)(t)
      expect(Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1])).toBeLessThan(1e-12)
      expect(centralAngle(a, p)).toBeCloseTo(t * Math.PI, 12)
    }
    expect(centralAngle(at(1), b)).toBeLessThan(1e-9)
    // The circle passes through via: some t reaches it.
    const nearest = Math.min(...Array.from({length: 1001}, (_, i) => centralAngle(at(i / 1000), via)))
    expect(nearest).toBeLessThan(2e-3)
    // A different via gives the other side.
    expect(centralAngle(at(.5), greatCircleInterpolator(a, b, [-80, 0])(.5))).toBeCloseTo(Math.PI, 9)
  })
  test('via on the line through the ends, and via on ordinary arcs, change nothing', () => {
    expect(greatCircleInterpolator(a, b, a)(.5)).toEqual([NaN, NaN])
    expect(greatCircleInterpolator(a, b, b)(.5)).toEqual([NaN, NaN])
    const c = [30, 40], d = [60, -10]
    expect(greatCircleInterpolator(c, d, [0, 90])(.3)).toEqual(interpolateGreatCircle(c, d, .3))
    const g = geoInterpolate(c as [number, number], d as [number, number])(.3)
    expect(Math.abs(g[0] - interpolateGreatCircle(c, d, .3)[0])).toBeLessThan(1e-9)
  })
})

describe('celestial longitudes', () => {
  test('wrapLongitudeTo ranges: signed (-180, 180], positive [0, 360); wrapLongitude unchanged', () => {
    expect([180, -180, 540, -540, 0, -0, 190, -190].map(v => wrapLongitudeTo(v, 'signed'))).toEqual([180, 180, 180, 180, 0, 0, -170, 170])
    expect([360, -1e-15, -10, 370, 720, 0].map(v => wrapLongitudeTo(v, 'positive'))).toEqual([0, 0, 350, 10, 0, 0])
    expect([180, -180].map(v => wrapLongitude(v))).toEqual([-180, -180])
    expect([180, -180].map(v => wrapLongitude(v, 'east'))).toEqual([180, -180])
  })
  test('fromUnitVectorTo: right ascension in [0, 360) and declination', () => {
    const r = lcg(7)
    for (let i = 0; i < 2000; i++) {
      const ra = r() * 360, dec = r() * 178 - 89, [lon, lat] = fromUnitVectorTo(toUnitVector([ra, dec]), 'positive')
      expect(lon >= 0 && lon < 360).toBe(true)
      expect(Math.abs(wrapLongitudeTo(lon - ra, 'signed'))).toBeLessThan(1e-9)
      expect(lat).toBeCloseTo(dec, 9)
    }
    expect(fromUnitVectorTo([1, -1e-300, 0], 'positive')[0]).toBe(0)
    expect(fromUnitVectorTo([-1, -0, 0], 'signed')[0]).toBe(180)
    expect(fromUnitVector([-1, -0, 0])[0]).toBe(-180)
  })
  test('skyLongitude: l = -lon in (-180, 180], inverse in [0, 360)', () => {
    expect([0, 90, 180, 270, 359.5].map(l => skyLongitude(l))).toEqual([0, -90, 180, 90, 0.5])
    expect([0, -90, 180, 90, 0.5, -180].map(lon => fromSkyLongitude(lon))).toEqual([0, 90, 180, 270, 359.5, 180])
    const r = lcg(3)
    for (let i = 0; i < 1000; i++) {const l = r() * 360; expect(Math.abs(fromSkyLongitude(skyLongitude(l)) - l)).toBeLessThan(1e-12)}
  })
})

describe('caps round a stated pole', () => {
  const ring = (lat: number) => [...Array.from({length: 36}, (_, i) => [-180 + 10 * i, lat]), [180, lat], [-180, lat]]
  test('windForSphere polar: a lone ring round the axis is the cap of the named pole', () => {
    const edge: Polygon = {type: 'Polygon', coordinates: [ring(20)]}
    expect(geoContains(windForSphere(edge), [0, 90])).toBe(true)
    const south = windForSphere(edge, {polar: 'south'})
    expect(geoContains(south, [0, -90])).toBe(true)
    expect(geoContains(south, [0, 90])).toBe(false)
    expect(sphereArea(south, 1) / (4 * Math.PI)).toBeCloseTo((1 + Math.sin(20 * RAD)) / 2, 3)
    // The input is left alone, and a feature collection is walked with the option.
    expect(edge.coordinates[0][0]).toEqual([-180, 20])
    const fc = windForSphere({type: 'FeatureCollection', features: [{type: 'Feature', properties: {}, geometry: edge}]}, {polar: 'south'})
    expect(geoContains(fc, [0, -90])).toBe(true)
    // Two rings: the band in every mode.
    const band: Polygon = {type: 'Polygon', coordinates: [ring(-10), ring(-60)]}
    for (const polar of ['nearer', 'north', 'south'] as const) {
      const w = windForSphere(band, {polar})
      expect([geoContains(w, [0, -30]), geoContains(w, [0, -90]), geoContains(w, [0, 30])]).toEqual([true, false, false])
    }
  })
  test('polarCap: edges by latitude, key points and functions; holes make bands', () => {
    const cap = polarCap('south', [[-180, 30], [0, 50], [90, 10]])
    expect(geoContains(cap, [0, -90])).toBe(true)
    expect(geoContains(cap, [0, 45])).toBe(true)
    expect(geoContains(cap, [0, 55])).toBe(false)
    expect(geoContains(cap, [90, 15])).toBe(false)
    // Linear in longitude round the whole turn: from 90° (10) on to 180° (30).
    expect(geoContains(cap, [135, 19])).toBe(true)
    expect(geoContains(cap, [135, 21])).toBe(false)
    const north = polarCap('north', -30)
    expect(geoContains(north, [0, 90]) && geoContains(north, [0, -25]) && !geoContains(north, [0, -35])).toBe(true)
    const band = polarCap('south', lon => -50 + 5 * Math.sin(lon * RAD), {hole: -80, step: 5})
    expect([geoContains(band, [0, -60]), geoContains(band, [0, -85]), geoContains(band, [0, -40])]).toEqual([true, false, false])
    expect(() => polarCap('north', [])).toThrow()
    expect(() => polarCap('north', 95)).toThrow()
  })
})

describe('distance from an outline', () => {
  const square = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], hole = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]
  test('plane: pointInsideBy and the flat form agree with signedDistance', () => {
    const r = lcg(11), flat = flatRingsOf([square, hole])
    for (let i = 0; i < 4000; i++) {
      const x = r() * 12 - 1, y = r() * 12 - 1, m = r() * 3, d = signedDistance(flat, x, y)
      expect(pointInsideBy([square, hole], x, y, m)).toBe(d >= m && d > 0)
      expect(flatPointInsideBy(flat, x, y, m)).toBe(d >= m && d > 0)
    }
    expect(pointInsideBy([square], 5, 5, 5)).toBe(true)
    expect(pointInsideBy([square], 5, 5, 5.0001)).toBe(false)
    expect(pointInsideBy([square], 0, 5, 0)).toBe(false)
  })
  test('arcAngle: beside the arc, beyond its ends, at its pole', () => {
    expect(arcAngle([5, 3], [0, 0], [10, 0])).toBeCloseTo(3 * RAD, 12)
    expect(arcAngle([15, 0], [0, 0], [10, 0])).toBeCloseTo(5 * RAD, 12)
    expect(arcAngle([0, 90], [0, 0], [10, 0])).toBeCloseTo(Math.PI / 2, 12)
    expect(arcAngle([180, 0], [0, 0], [10, 0])).toBeCloseTo(170 * RAD, 12)
    expect(arcAngle([1, 1], [0, 0], [0, 0])).toBeCloseTo(centralAngle([1, 1], [0, 0]), 12)
    // A meridian arc: the foot moves along it.
    expect(arcAngle([1, 45], [0, 10], [0, 80])).toBeCloseTo(Math.asin(Math.cos(45 * RAD) * Math.sin(RAD)), 12)
  })
  test('sphere: signed distance in metres, sphereInsideBy at the margin', () => {
    const R = 6371e3, region = windForSphere({type: 'Polygon', coordinates: [square, hole]} as Polygon)
    // To the meridian edge at 0°: asin(cos 5° sin 2°), a little under 2°.
    expect(sphereSignedDistance(region, [2, 5], R) / R).toBeCloseTo(Math.asin(Math.cos(5 * RAD) * Math.sin(2 * RAD)), 12)
    expect(sphereSignedDistance(region, [5, 5], R) < 0).toBe(true)
    expect(sphereSignedDistance(region, [-3, 5], R) / R).toBeCloseTo(-Math.asin(Math.cos(5 * RAD) * Math.sin(3 * RAD)), 12)
    const d = sphereSignedDistance(region, [2, 5], R)
    expect(sphereInsideBy(region, [2, 5], d - 1, R)).toBe(true)
    expect(sphereInsideBy(region, [2, 5], d + 1, R)).toBe(false)
    expect(sphereInsideBy(region, [5, 5], 0, R)).toBe(false)
    const multi: MultiPolygon = {type: 'MultiPolygon', coordinates: [[square], [[[20, 0], [30, 0], [30, 10], [20, 10], [20, 0]]]]}
    expect(sphereSignedDistance(windForSphere(multi), [25, 5], R) / (R * RAD)).toBeCloseTo(5, 1)
    expect(() => sphereInsideBy(region, [2, 5], 1, 0)).toThrow()
  })
})

describe('cylindrical charts', () => {
  test('a plate carrée with a standard parallel, x = lon cos 35°, y = lat (westeros)', () => {
    const chart = cylindricalChart({projection: 'equirectangular', standardParallel: 35}), k = Math.cos(35 * RAD)
    expect(chart.toPlane([40, 20])![0]).toBeCloseTo(40 * k, 12)
    expect(chart.toPlane([40, 20])![1]).toBeCloseTo(20, 12)
    expect(chart.toSphere([40 * k, 20])![0]).toBeCloseTo(40, 12)
    expect(() => cylindricalChart({projection: 'equirectangular', standardParallel: 90})).toThrow()
  })
  test('frameToParent and parentToFrame are the chart', () => {
    const link = {kind: 'cylindrical' as const, projection: 'mercator' as const, standardParallel: 20, centralMeridian: 30, origin: [5, -2] as [number, number], unitsPerDegree: 3}
    const world: WorldFrame = {id: 'w', label: {en: 'w'}, shape: 'sphere', radiusM: 1e6} as WorldFrame
    const chart: WorldFrame = {id: 'c', label: {en: 'c'}, shape: 'plane', parent: {frame: 'w', position: [0, 0], link}} as WorldFrame
    const c = cylindricalChart(link)
    for (const p of [[10, 10], [170, -60], [-150, 80]] as [number, number][]) {
      expect(parentToFrame(chart, world, p)).toEqual(c.toPlane(p))
      const xy = c.toPlane(p)!
      expect(frameToParent(chart, world, xy)).toEqual(c.toSphere(xy))
    }
    expect(c.toPlane([0, 90])).toBeNull()
  })
})

test('a layer cut at the antimeridian at build time survives encoding: seams stay seams, the page need not cut again (dune)', () => {
  const cap = (lat: number) => [...Array.from({length: 72}, (_, i) => [-180 + 5 * i, lat + 3 * Math.sin(i / 4)]), [-180, lat]]
  const layer: RegionLayer = {id: 'l', title: {en: 'l'}, claims: [], regions: [
    {id: 'pole', name: {en: 'pole'}, geometry: {type: 'Polygon', coordinates: [cap(60)]}},
    {id: 'across', name: {en: 'across'}, geometry: {type: 'Polygon', coordinates: [[[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]]}},
  ]} as RegionLayer
  const cut = splitLayerAtAntimeridian(layer)
  const decoded = decodeRegionLayers(encodeRegionLayers(cut, {digits: 6}))[0]
  for (const region of decoded.regions) {
    const g = region.geometry
    expect(splitAtAntimeridian(g)).toBe(g)
    const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
    const seams = polygons.flat().reduce((n, ring) => n + ring.slice(1).filter((p, i) => isSeamStep(ring[i][0], ring[i][1], p[0], p[1])).length, 0)
    expect(seams).toBeGreaterThan(0)
  }
})

describe('whole-grid hillshade', () => {
  const mola = (W: number, H: number) => {
    const r = lcg(9), values = new Float32Array(W * H)
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) values[j * W + i] = 4000 * Math.sin(i * .07) * Math.cos(j * .11) + r() * 300 - 1500
    // Node grid spanning 360°: the last column is the first again.
    for (let j = 0; j < H; j++) values[j * W + W - 1] = values[j * W]
    return values
  }
  test('ochre: the MOLA hillshade (az 315°, alt 45°, ×12, clamp at 0) equals hillshadeGrid away from the pole rows', () => {
    const W = 721, H = 361, z = mola(W, H), R = 3_389_500
    // ochre-atlas src/map/relief-decode.ts at 0.23.0, verbatim apart from formatting.
    const CELL_M = (Math.PI * R) / 360, ochre = new Float32Array(z.length), az = 315 * Math.PI / 180, alt = 45 * Math.PI / 180
    for (let j = 0; j < H; j++) {
      const lat = 90 - j * .5, dx = Math.max(CELL_M * Math.cos(lat * Math.PI / 180), CELL_M * .05) * 2, dy = CELL_M * 2
      const n = Math.max(j - 1, 0), s = Math.min(j + 1, H - 1)
      for (let i = 0; i < W; i++) {
        const w = i === 0 ? W - 2 : i - 1, e = i === W - 1 ? 1 : i + 1
        const gx = (z[j * W + e] - z[j * W + w]) / dx * 12, gy = (z[n * W + i] - z[s * W + i]) / dy * 12
        const slope = Math.atan(Math.hypot(gx, gy)), aspect = Math.atan2(gy, -gx)
        ochre[j * W + i] = Math.max(0, Math.sin(alt) * Math.cos(slope) + Math.cos(alt) * Math.sin(slope) * Math.cos(az - Math.PI / 2 - aspect))
      }
    }
    const style: HillshadeStyle = {light: hillshadeLight(315, 45), clamp: [0, Infinity]}
    const grid = {width: W, height: H, bounds: [-180, -90, 180, 90] as [number, number, number, number], values: z}
    for (const backend of ['ts', 'wasm'] as const) {
      const shade = hillshadeGrid(grid, {radiusM: R, style, exaggeration: 12, minCosLatitude: .05}, backend)
      let worst = 0
      for (let j = 1; j < H - 1; j++) for (let i = 0; i < W; i++) worst = Math.max(worst, Math.abs(shade[j * W + i] - ochre[j * W + i]))
      expect(worst).toBeLessThan(1e-5)
    }
  })
  test('homo: dem.worker shading (light 0.8, 0.8, 1; clamp 0.35–1.25; 0–4500 m ramp) from the library', () => {
    const W = 120, H = 120, bounds: [number, number, number, number] = [10, 45, 11, 46], r = lcg(4)
    const values = Float32Array.from({length: W * H}, (_, i) => 1500 + 800 * Math.sin(i % W * .2) * Math.cos(Math.floor(i / W) * .15) + r() * 20)
    // homo src/workers/dem.worker.ts at 0.23.0 (shading part), with cos at each row's latitude, which homo takes once at mid-latitude.
    const M = 6378137 * Math.PI / 180, homo = new Uint8Array(W * H * 4), metersY = (bounds[3] - bounds[1]) * M / H
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const lat = bounds[3] - (y + .5) / H * (bounds[3] - bounds[1]), metersX = (bounds[2] - bounds[0]) * M * Math.max(.02, Math.cos(lat * Math.PI / 180)) / W
      const index = y * W + x, value = values[index]
      const left = values[y * W + Math.max(0, x - 1)], right = values[y * W + Math.min(W - 1, x + 1)], up = values[Math.max(0, y - 1) * W + x], down = values[Math.min(H - 1, y + 1) * W + x]
      const runX = (Math.min(W - 1, x + 1) - Math.max(0, x - 1)) * metersX, runY = (Math.min(H - 1, y + 1) - Math.max(0, y - 1)) * metersY
      const dx = (right - left) / runX, dy = (down - up) / runY, shade = Math.max(.35, Math.min(1.25, (1 + (-dx + dy) * .8) / Math.sqrt(1 + dx * dx + dy * dy)))
      const t = Math.max(0, Math.min(1, value / 4500)), rr = 80 + t * 150, g = 115 + t * 115, b = 83 + t * 140
      homo[index * 4] = Math.min(255, rr * shade); homo[index * 4 + 1] = Math.min(255, g * shade); homo[index * 4 + 2] = Math.min(255, b * shade); homo[index * 4 + 3] = 255
    }
    const pixels = shadeElevationGrid({width: W, height: H, bounds, values}, {radiusM: 6378137, registration: 'cell', style: {light: [.8, .8, 1], clamp: [.35, 1.25]}, palette: [[0, [80, 115, 83]], [4500, [230, 230, 223]]]})
    let worst = 0
    for (let i = 0; i < pixels.length; i++) worst = Math.max(worst, Math.abs(pixels[i] - homo[i]))
    // homo's Uint8Array truncates, the library rounds half to even.
    expect(worst).toBeLessThanOrEqual(1)
  })
  test('TypeScript and WASM agree: node and cell grids, no-data, wrap, east-west slope', () => {
    const r = lcg(21)
    for (const [bounds, registration, noData, slope] of [
      [[-180, -90, 180, 90], 'node', undefined, 'gradient'], [[-180, -60, 180, 60], 'cell', -9999, 'gradient'],
      [[20, 10, 30, 18], 'node', -9999, 'east-west'], [[150, -40, 230, 35], 'cell', undefined, 'gradient'],
    ] as [[number, number, number, number], 'node' | 'cell', number | undefined, 'gradient' | 'east-west'][]) {
      const W = 97, H = 61, values = Float32Array.from({length: W * H}, (_, i) => 3000 * Math.sin(i * .013) + r() * 900)
      if (noData !== undefined) for (let i = 3; i < values.length; i += 17) values[i] = noData
      values[100] = NaN
      const grid = {width: W, height: H, bounds, values, noData}, options = {radiusM: 2e6, registration, exaggeration: 3, style: {light: [1, .5, 1], clamp: [.3, 1.4], slope}} as const
      const ts = hillshadeGrid(grid, options, 'ts'), wasm = hillshadeGrid(grid, options, 'wasm')
      let worst = 0
      for (let i = 0; i < ts.length; i++) {
        expect(Number.isNaN(ts[i])).toBe(Number.isNaN(wasm[i]))
        if (!Number.isNaN(ts[i])) worst = Math.max(worst, Math.abs(ts[i] - wasm[i]))
      }
      expect(Number.isNaN(ts[100])).toBe(true)
      expect(worst).toBeLessThan(1e-6)
    }
  })
  test('wrap: a global node grid is seamless; the grid is not changed; bad input throws', () => {
    const W = 73, H = 37, values = Float32Array.from({length: W * H}, (_, i) => 2000 * Math.sin((i % W) / (W - 1) * 2 * Math.PI * 3 + 1))
    const copy = values.slice(), grid = {width: W, height: H, bounds: [-180, -90, 180, 90] as [number, number, number, number], values}
    const shade = hillshadeGrid(grid, {radiusM: 6e6})
    for (let y = 0; y < H; y++) expect(shade[y * W]).toBeCloseTo(shade[y * W + W - 1], 6)
    expect(values).toEqual(copy)
    const open = hillshadeGrid(grid, {radiusM: 6e6, wrap: false})
    expect(Math.abs(open[18 * W] - shade[18 * W])).toBeGreaterThan(1e-4)
    expect(() => hillshadeGrid(grid, {radiusM: 0})).toThrow()
    expect(() => hillshadeGrid({...grid, width: 1}, {radiusM: 1})).toThrow()
    // A flat grid takes the light's up component (clamped).
    expect(hillshadeGrid({...grid, values: new Float32Array(W * H)}, {radiusM: 6e6, style: {light: [1, 1, .9], clamp: [0, 2]}})[500]).toBeCloseTo(hillshadeShade(0, 0, 1, 1, .9, 0, 2), 6)
  })
  test('./terrain exports the hillshade functions', () => {
    for (const name of ['hillshadeShade', 'hillshadeFactor', 'hillshadeLight', 'packHillshade', 'hillshadeGrid', 'shadeElevationGrid', 'RELIEF_HILLSHADE', 'DETAIL_HILLSHADE']) expect(name in terrainEntry).toBe(true)
  })
})
