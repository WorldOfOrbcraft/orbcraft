// 0.23.0 sphere line: one implementation each of the angle constants and longitude wrap (core/angles), the unit-sphere
// arithmetic (core/sphereMath), the stream probe (core/streamProbe) and the winding for d3 (geodesy/sphereWinding).
import {describe, expect, test} from 'bun:test'
import {geoArea, geoDistance, geoInterpolate, geoOrthographic, geoEquirectangular} from 'd3-geo'
import {DEG, RAD, shorterTurn, wrapLongitude} from '../../src/core/angles'
import {centralAngle, destinationByAngle, greatCircleInterpolator, initialBearing, interpolateGreatCircle, toUnitVector, vectorAngle} from '../../src/core/sphereMath'
import {streamProbe} from '../../src/core/streamProbe'
import {visiblePointProjector} from '../../src/core/projection'
import {wrapLongitude as geodesyWrap, sphereDestination} from '../../src/geodesy/sphere'
import {windPolygonForD3} from '../../src/geodesy/sphereWinding'
import {slerp} from '../../src/editor/sphere'
import {fixWinding} from '../../src/editor/validate'
import {sphericalMapCollection} from '../../src/geometry/projectionGeometry'
import {woundForSphere} from '../../src/overlays/regions'
import {labelProjector} from '../../src/labels/candidates'
import {placeDescribed} from '../../src/content/placing'

// A small deterministic generator (tests only).
const random = (seed: number) => () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296}

describe('core/angles', () => {
  test('RAD and DEG are exactly Math.PI / 180 and 180 / Math.PI', () => {
    expect(RAD).toBe(Math.PI / 180)
    expect(DEG).toBe(180 / Math.PI)
  })
  test('wrapLongitude: west seam by default, east seam keeps the sign; ./geodesy is the east alias', () => {
    expect(wrapLongitude(180)).toBe(-180)
    expect(wrapLongitude(540)).toBe(-180)
    expect(wrapLongitude(180, 'east')).toBe(180)
    expect(wrapLongitude(540, 'east')).toBe(180)
    expect(wrapLongitude(-180, 'east')).toBe(-180)
    expect(wrapLongitude(190, 'east')).toBe(-170)
    // As a callback the index is not a seam.
    expect([180, 540].map(wrapLongitude as unknown as (value: number, index: number) => number)).toEqual([-180, -180])
    const next = random(1)
    const oldGeodesy = (lon: number) => {const x = ((lon + 180) % 360 + 360) % 360 - 180; return x === -180 && lon > 0 ? 180 : x}
    for (let i = 0; i < 2000; i++) {
      const v = (next() - 0.5) * 2000, special = [180, -180, 540, -540, 0, 360][i % 6]
      for (const x of [v, special]) {
        expect(wrapLongitude(x)).toBe(((x + 180) % 360 + 360) % 360 - 180)
        expect(geodesyWrap(x)).toBe(oldGeodesy(x))
        expect(wrapLongitude(x, 'east')).toBe(oldGeodesy(x))
      }
    }
  })
  test('shorterTurn is the ((d % 360) + 540) % 360 - 180 the view wrote, to rounding', () => {
    const next = random(2)
    for (let i = 0; i < 2000; i++) {
      const a = (next() - 0.5) * 1000, b = (next() - 0.5) * 1000
      expect(shorterTurn(a, b)).toBeCloseTo((((b - a) % 360) + 540) % 360 - 180, 9)
    }
    expect(shorterTurn(0, 180)).toBe(-180)
  })
})

describe('core/sphereMath', () => {
  test('centralAngle keeps short arcs and near-antipodes (acos loses both)', () => {
    // 1e-12 rad along the equator, and a point 1e-10 rad from the antipode.
    expect(centralAngle([0, 0], [1e-12 * DEG, 0]) / 1e-12).toBeCloseTo(1, 6)
    expect(Math.PI - centralAngle([0, 0], [180, 1e-10 * DEG])).toBeCloseTo(1e-10, 15)
    const u = toUnitVector([0, 0]), v = toUnitVector([1e-12 * DEG, 0])
    expect(Math.acos(Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))).toBe(0)
    expect(vectorAngle(u, v) / 1e-12).toBeCloseTo(1, 6)
  })
  test('centralAngle agrees with d3 geoDistance', () => {
    const next = random(3)
    for (let i = 0; i < 1000; i++) {
      const a: [number, number] = [next() * 360 - 180, next() * 180 - 90], b: [number, number] = [next() * 360 - 180, next() * 180 - 90]
      expect(Math.abs(centralAngle(a, b) - geoDistance(a, b))).toBeLessThan(1e-12)
    }
  })
  test('interpolateGreatCircle: short arcs interpolate (the acos slerp returned the start), antipodes are NaN', () => {
    const a: [number, number] = [10, 20], b: [number, number] = [10 + 2e-9, 20]
    const mid = interpolateGreatCircle(a, b, 0.5)
    expect(mid[0]).toBeCloseTo(10 + 1e-9, 13)
    expect(slerp(a, b, 0.5)[0]).toBeCloseTo(10 + 1e-9, 13)
    expect(interpolateGreatCircle([0, 0], [180, 0], 0.5).every(Number.isNaN)).toBe(true)
    expect(interpolateGreatCircle(a, a, 0.3)).toEqual(a)
  })
  test('interpolateGreatCircle and greatCircleInterpolator agree with d3 geoInterpolate', () => {
    const next = random(4)
    for (let i = 0; i < 500; i++) {
      const a: [number, number] = [next() * 360 - 180, next() * 170 - 85], b: [number, number] = [next() * 360 - 180, next() * 170 - 85], t = next()
      const ours = interpolateGreatCircle(a, b, t), fn = greatCircleInterpolator(a, b)(t), d3 = geoInterpolate(a, b)(t)
      expect(centralAngle(ours, d3)).toBeLessThan(1e-9)
      expect(centralAngle(ours, fn)).toBeLessThan(1e-13)
    }
  })
  test('destinationByAngle matches the textbook form away from the poles and its limit at a pole', () => {
    const next = random(5)
    const textbook = (start: [number, number], bearing: number, d: number) => {
      const t = bearing * RAD, p1 = start[1] * RAD
      const sp = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t)
      const l = Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * sp)
      return [start[0] + l * DEG, Math.asin(sp) * DEG] as [number, number]
    }
    for (let i = 0; i < 1000; i++) {
      const s: [number, number] = [next() * 360 - 180, next() * 170 - 85], b = next() * 360, d = next() * 3
      expect(centralAngle(destinationByAngle(s, b, d), textbook(s, b, d))).toBeLessThan(1e-12)
      // Round trip through the bearing and the angle.
      const e = destinationByAngle(s, b, d)
      expect(Math.abs(centralAngle(s, e) - d)).toBeLessThan(1e-12)
      if (d > 1e-6 && d < 3.1) expect(Math.abs(shorterTurn(initialBearing(s, e), b))).toBeLessThan(1e-7)
    }
    // Starting at (nearly) the pole, bearing b along meridian 0 reaches longitude 180 − b.
    expect(destinationByAngle([0, 90], 30, 0.1)[0]).toBeCloseTo(150, 9)
    expect(destinationByAngle([0, 90 - 1e-9], 30, 0.1)[0]).toBeCloseTo(150, 5)
    // sphereDestination is it with metres.
    expect(sphereDestination([0, 0], 90, 1000, 1000)).toEqual(destinationByAngle([0, 0], 90, 1, 'east'))
  })
  test('content placing: between two antipodal places is a problem, not a NaN position', () => {
    const result = placeDescribed([
      {id: 'a', where: {kind: 'at', position: [0, 0] as [number, number]}}, {id: 'b', where: {kind: 'at', position: [180, 0] as [number, number]}},
      {id: 'c', where: {kind: 'between', a: 'a', b: 'b'}}, {id: 'd', where: {kind: 'between', a: 'a', b: 'a'}},
    ], {regions: [], frame: {shape: 'sphere', radiusM: 6_371_000}})
    expect(result.places.get('d')!.position).toEqual([0, 0])
    expect(result.places.has('c')).toBe(false)
    expect(result.problems.some(p => p.id === 'c' && /antipodal/.test(p.message))).toBe(true)
  })
})

describe('core/streamProbe', () => {
  test('the far side of a globe is not drawn; the probe is visiblePointProjector and labelProjector', () => {
    const globe = geoOrthographic().rotate([0, 0]).translate([100, 100]).scale(100)
    const probe = streamProbe(globe), old = visiblePointProjector(globe), label = labelProjector(globe)
    expect(probe.project([0, 0])).toEqual([100, 100])
    expect(probe.shown([0, 0]) && probe.x === 100 && probe.y === 100).toBe(true)
    expect(probe.project([180, 0])).toBeNull()
    expect(probe.shown([180, 0])).toBe(false)
    expect(old([10, 10])).toEqual(probe.project([10, 10]))
    expect(label([10, 10])).toEqual(probe.project([10, 10]))
  })
  test('offCanvas: only the clip rectangle is taken off, and put back', () => {
    const map = geoEquirectangular().translate([0, 0]).scale(1).clipExtent([[0, 0], [1, 1]])
    expect(streamProbe(map).project([-90, 0])).toBeNull()
    expect(streamProbe(map, {offCanvas: true}).project([-90, 0])?.[0]).toBeCloseTo(-Math.PI / 2, 12)
    expect(map.clipExtent()).toEqual([[0, 0], [1, 1]])
  })
  test('a plain function is called with the caller position; non-finite pixels are not drawn', () => {
    const seen: unknown[] = []
    const plain = (p: [number, number]) => {seen.push(p); return p[0] > 0 ? [p[0] * 2, p[1]] as [number, number] : [NaN, 0] as [number, number]}
    const position: [number, number] = [3, 4], probe = streamProbe(plain)
    expect(probe.project(position)).toEqual([6, 4])
    expect(seen[0]).toBe(position)
    expect(probe.project([-1, 0])).toBeNull()
  })
})

describe('winding for d3: one rule (windPolygonForD3)', () => {
  const ring = (lat: number, east: boolean) => {
    const out: number[][] = []
    for (let k = 0; k <= 360; k++) out.push([(east ? -180 + k : 180 - k), lat])
    return out
  }
  const band = 2 * Math.PI * (Math.sin(30 * RAD) - Math.sin(-30 * RAD))
  test('editor fixWinding: a band between two rings round the pole (geoArea > 2π turned each ring to its smaller cap)', () => {
    for (const east of [true, false]) {
      const fixed = fixWinding({type: 'Polygon', coordinates: [ring(30, east), ring(-30, east)]}) as GeoJSON.Polygon
      expect(geoArea(fixed)).toBeCloseTo(band, 3)
    }
  })
  test('sphericalMapCollection (from evo) reads the band, and a cap round the pole, as the rest of the library', () => {
    const collection: GeoJSON.FeatureCollection = {type: 'FeatureCollection', features: [
      {type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [ring(30, true), ring(-30, true)]}},
      {type: 'Feature', properties: {}, geometry: {type: 'Polygon', coordinates: [ring(60, false)]}},
    ]}
    const [b, cap] = sphericalMapCollection(collection).features
    expect(geoArea(b)).toBeCloseTo(band, 3)
    expect(geoArea(cap)).toBeCloseTo(2 * Math.PI * (1 - Math.sin(60 * RAD)), 3)
  })
  test('named poles: the cap round that pole whichever way the ring runs, as woundForSphere north/south did', () => {
    const south = 2 * Math.PI * (1 + Math.sin(10 * RAD))
    for (const east of [true, false]) {
      expect(geoArea({type: 'Polygon', coordinates: windPolygonForD3([ring(10, east)], false, 'south')})).toBeCloseTo(south, 3)
      expect(geoArea(woundForSphere({type: 'Polygon', coordinates: [ring(10, east)]}, 'south'))).toBeCloseTo(south, 3)
      expect(geoArea(woundForSphere({type: 'Polygon', coordinates: [ring(10, east)]}, 'north'))).toBeCloseTo(4 * Math.PI - south, 3)
      expect(geoArea(woundForSphere({type: 'Polygon', coordinates: [ring(10, east)]}))).toBeCloseTo(4 * Math.PI - south, 3)
    }
  })
  test('a ring closed along a pole (as splitAtAntimeridian closes a cut cap) is a figure of the plane', () => {
    const cap = [[-180, -60], [180, -60], [180, -90], [-180, -90], [-180, -60]]
    const wound = windPolygonForD3([cap])
    expect(geoArea({type: 'Polygon', coordinates: wound})).toBeLessThan(2 * Math.PI)
    // An open ring is read with its closing edge: anticlockwise in the plane, so it is turned.
    expect(windPolygonForD3([[[0, 0], [10, 0], [10, 10], [0, 10]]])[0]).toEqual([[0, 10], [10, 10], [10, 0], [0, 0]])
  })
})
