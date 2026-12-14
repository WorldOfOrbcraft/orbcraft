import {describe, expect, test} from 'bun:test'
import {geoArea, geoEqualEarth, geoMercator, geoOrthographic, geoEquirectangular} from 'd3-geo'
import {
  distortion, graticule, graticuleLabels, graticuleText, greatCircleRoute, nightHemisphere, rhumbRoute, scaleBar,
  solarAltitude, terminator, tissotIndicatrices,
} from '../../src/guides/index.ts'
import {greatCircleLatitudeAt, rhumbBearing, sphereContains} from '../../src/geodesy/index.ts'

const rad = Math.PI / 180, R = 3389500 // Mars: nothing here is the Earth's.
const deepFreeze = <T>(x: T): T => {if (Array.isArray(x) || (x && typeof x === 'object')) {Object.values(x).forEach(deepFreeze); Object.freeze(x)} return x}
const angleGap = (a: number, b: number) => {const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d)}

describe('distortion from the projection (Snyder 1987 for the closed forms)', () => {
  test('Mercator: h = k = sec φ, conformal, areal scale sec² φ', () => {
    const mercator = geoMercator().scale(150).translate([400, 300])
    for (const lat of [0, 20, 45, 60, 80]) {
      const d = distortion(mercator, [30, lat]), sec = 1 / Math.cos(lat * rad)
      expect(d!.h).toBeCloseTo(sec, 6); expect(d!.k).toBeCloseTo(sec, 6)
      expect(d!.a).toBeCloseTo(sec, 6); expect(d!.b).toBeCloseTo(sec, 6)
      expect(d!.areaScale).toBeCloseTo(sec * sec, 5)
      expect(d!.angularDistortion).toBeLessThan(1e-3)
    }
  })
  test('Equal Earth: areal scale 1, and k from the closed form of Šavrič, Patterson and Jenny (2018) differentiated by hand', () => {
    const equalEarth = geoEqualEarth().scale(170).translate([480, 250]).rotate([-20, 0])
    const [A1, A2, A3, A4] = [1.340264, -0.081106, 0.000893, 0.003796], M = Math.sqrt(3) / 2
    for (const lat of [-75, -40, 0, 10, 33, 60, 85]) {
      const d = distortion(equalEarth, [50, lat])
      expect(d!.areaScale).toBeCloseTo(1, 6)
      // x = λ · 2√3 cos θ / (3 (A1 + 3A2θ² + 7A3θ⁶ + 9A4θ⁸)) with sin θ = (√3/2) sin φ; k = (∂x/∂λ) / cos φ.
      const theta = Math.asin(M * Math.sin(lat * rad)), t2 = theta * theta
      const k = 2 * Math.sqrt(3) * Math.cos(theta) / (3 * (A1 + 3 * A2 * t2 + t2 * t2 * t2 * (7 * A3 + 9 * A4 * t2))) / Math.cos(lat * rad)
      expect(d!.k).toBeCloseTo(k, 6)
      if (lat !== 0) expect(d!.angularDistortion).toBeGreaterThan(0)
    }
  })
  test('orthographic: along the radius from the centre the scale is cos c, across it 1, and the area scale cos c', () => {
    const globe = geoOrthographic().scale(200).translate([300, 300]).rotate([-10, -20])
    for (const [at, c] of [[[10, 50], 30], [[10, -40], 60], [[10, 20], 0]] as const) {
      const d = distortion(globe, [...at]), cos = Math.cos(c * rad)
      // On the central meridian the radial direction is north: h = cos c, k = 1.
      expect(d!.h).toBeCloseTo(cos, 6); expect(d!.k).toBeCloseTo(1, 6)
      expect(d!.areaScale).toBeCloseTo(cos, 6)
    }
    expect(distortion(globe, [190, -20])).toBeNull()
  })
  test('the drawn ellipse of an equirectangular map has the axes and the turn its derivatives say', () => {
    const plate = geoEquirectangular().scale(100)
    const d = distortion(plate, [0, 60])
    // h = 1, k = sec 60° = 2: the major axis runs along x.
    expect(d!.ellipse.major).toBeCloseTo(200, 4); expect(d!.ellipse.minor).toBeCloseTo(100, 4)
    expect(angleGap(d!.ellipse.rotation, 0) % 180).toBeLessThan(1e-6)
  })
})

describe('scale bars', () => {
  test('a Mercator bar at 60° covers half the ground per pixel of one at the equator', () => {
    const mercator = geoMercator().scale(1000)
    const equator = scaleBar(mercator, [0, 0], R), north = scaleBar(mercator, [0, 60], R)
    expect(equator!.metresPerPixel).toBeCloseTo(R / 1000, 6)
    expect(north!.metresPerPixel / equator!.metresPerPixel).toBeCloseTo(0.5, 6)
    for (const bar of [equator, north]) {
      expect(bar!.pixels).toBeLessThanOrEqual(120)
      expect(bar!.pixels).toBeGreaterThan(120 / 5 - 1e-9)
      expect([1, 2, 5]).toContain(+(bar!.metres / 10 ** Math.floor(Math.log10(bar!.metres))).toFixed(9))
      expect(bar!.isotropic).toBe(true)
    }
  })
  test('an Equal Earth bar says it holds for its direction only, and directions differ', () => {
    const map = geoEqualEarth().scale(200)
    const east = scaleBar(map, [60, 50], R), north = scaleBar(map, [60, 50], R, {direction: 'north'})
    expect(east!.isotropic).toBe(false)
    expect(Math.abs(east!.metresPerPixel / north!.metresPerPixel - 1)).toBeGreaterThan(0.01)
    expect(() => scaleBar(map, [0, 0], 0)).toThrow()
  })
})

describe('day and night for any body', () => {
  test('the night cap is a hemisphere round the antipode, and its edge is where the star stands on the horizon', () => {
    const subsolar = deepFreeze<[number,number]>([40, 23])
    const night = nightHemisphere(subsolar)
    expect(geoArea(night)).toBeCloseTo(2 * Math.PI, 3)
    expect(sphereContains(night, [-140, -23])).toBe(true)
    expect(sphereContains(night, [40, 23])).toBe(false)
    for (const vertex of terminator(subsolar).coordinates) expect(Math.abs(solarAltitude(subsolar, vertex as [number, number]))).toBeLessThan(1e-9)
    const civil = terminator(subsolar, {depression: 6})
    for (const vertex of civil.coordinates) expect(solarAltitude(subsolar, vertex as [number, number])).toBeCloseTo(-6, 9)
    // A cap smaller than a hemisphere: 2π(1 − cos 84°).
    expect(geoArea(nightHemisphere(subsolar, {depression: 6}))).toBeCloseTo(2 * Math.PI * (1 - Math.cos(84 * rad)), 3)
    expect(solarAltitude(subsolar, subsolar)).toBeCloseTo(90, 9)
  })
})

describe('graticules', () => {
  test('lines at multiples of the step, labels and their text, an extent across the antimeridian', () => {
    const world = graticule({step: [30, 30]})
    expect(world.filter(l => l.properties.kind === 'meridian').map(l => l.properties.value)).toEqual([-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150])
    expect(world.filter(l => l.properties.kind === 'parallel').map(l => l.properties.value)).toEqual([-60, -30, 0, 30, 60])
    for (const line of world) for (let i = 1; i < line.geometry.coordinates.length; i++) {
      const [p, q] = [line.geometry.coordinates[i - 1], line.geometry.coordinates[i]]
      expect(Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]))).toBeLessThanOrEqual(1 + 1e-9)
    }
    const pacific = graticule({step: [10, 10], extent: [[160, -20], [-160, 20]]})
    expect(pacific.filter(l => l.properties.kind === 'meridian').map(l => l.properties.value)).toEqual([160, 170, 180, -170, -160])
    expect(pacific.find(l => l.properties.value === 0 && l.properties.kind === 'parallel')!.geometry.coordinates.every(([lon]) => lon >= 160 || lon <= -160)).toBe(true)
    const labels = graticuleLabels(pacific, {parallelLongitude: 165})
    expect(labels.find(l => l.kind === 'meridian' && l.value === -170)).toEqual({kind: 'meridian', value: -170, position: [-170, -20] as [number, number], text: '170°W'})
    expect(labels.find(l => l.kind === 'parallel' && l.value === 10)!.position).toEqual([165, 10])
    expect([graticuleText('meridian', 180), graticuleText('parallel', -15), graticuleText('meridian', 0), graticuleText('parallel', 2.5)]).toEqual(['180°', '15°S', '0°', '2.5°N'])
    expect(graticule({step: [90, 45], poleGap: 10})[0].geometry.coordinates.at(-1)![1]).toBe(80)
  })
})

describe('routes and indicatrices', () => {
  test('a great circle across the antimeridian is cut there, at the latitude where the circle meets it, and stays on the circle', () => {
    const a = deepFreeze<[number,number]>([150, -10]), b = deepFreeze<[number,number]>([-120, 40])
    const route = greatCircleRoute(a, b)
    expect(route.coordinates.length).toBe(2)
    const [west, east] = route.coordinates, crossing = greatCircleLatitudeAt(a, b, 180)!
    expect(west.at(-1)).toEqual([180, crossing]); expect(east[0]).toEqual([-180, crossing])
    for (const part of route.coordinates) for (const p of part) {
      if (Math.abs(p[0]) === 180) continue
      expect(greatCircleLatitudeAt(a, b, p[0])).toBeCloseTo(p[1], 9)
    }
    expect(greatCircleRoute([10, 0], [20, 5]).coordinates.length).toBe(1)
    expect(greatCircleRoute([0, 0], [180, 0]).coordinates).toEqual([])
  })
  test('a rhumb line keeps its bearing at every vertex and is cut at the antimeridian', () => {
    const a = [170, -30], b = [-150, 20]
    const route = rhumbRoute(a as [number, number], (b as [number, number]), {precision: 0.5}), bearing = rhumbBearing(a as [number, number], (b as [number, number]))
    expect(route.coordinates.length).toBe(2)
    for (const part of route.coordinates) for (const p of part.slice(1)) expect(angleGap(rhumbBearing(a as [number, number], p as [number, number]), bearing)).toBeLessThan(1e-8)
    expect(route.coordinates[0].at(-1)![0]).toBe(180)
    expect(route.coordinates[1][0][0]).toBe(-180)
  })
  test('indicatrices carry the distortion at their centres and draw as circles of the given radius', () => {
    const mercator = geoMercator()
    const [eq, high] = tissotIndicatrices(mercator, deepFreeze([[0, 0], [0, 60]]), {radius: 2})
    expect(high.properties.distortion!.areaScale).toBeCloseTo(4, 4)
    expect(eq.properties.distortion!.areaScale).toBeCloseTo(1, 6)
    // 48 edges cut about (2π/48)²/6 = 0.29% off the cap 2π(1 − cos 2°).
    expect(geoArea(eq.geometry) / (2 * Math.PI * (1 - Math.cos(2 * rad))) - 1).toBeCloseTo(-((2 * Math.PI / 48) ** 2) / 6, 4)
  })
})

test('guides rest on d3-geo, the core types and the spherical geodesy alone', async () => {
  const {readdirSync, readFileSync} = await import('node:fs')
  const base = new URL('../../src/guides/', import.meta.url), found = new Set()
  for (const name of readdirSync(base)) for (const [, path] of readFileSync(new URL(name, base), 'utf8').matchAll(/from '([^']+)'/g)) {
    if (!path.startsWith('./')) found.add(path)
  }
  // 0.23.0: and core's leaf modules with no imports (angles, unit-sphere arithmetic, the stream probe).
  expect([...found].sort()).toEqual(['../core/angles', '../core/sphereMath', '../core/streamProbe', '../core/types', '../geodesy/sphere', 'd3-geo'])
})
