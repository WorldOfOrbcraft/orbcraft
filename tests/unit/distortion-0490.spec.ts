import {describe, expect, test} from 'bun:test'
import {geoEquirectangular, geoMercator, geoOrthographic, geoAzimuthalEquidistant} from 'd3-geo'
import {geoCylindricalEqualArea, geoMollweide} from 'd3-geo-projection'
import {distortionDomain, distortionGrid, distortionLayer, distortionSummary, distortionValue, drawTissotIndicatrices, tissotAt, tissotIndicatrices, type IndicatrixPath} from '../../src/overlays/distortion'

// Snyder (USGS PP 1395), pp. 20-24 and the projections' own pages: closed forms of h, k, ω and the area scale.
const RAD = Math.PI / 180
const near = (a: number, b: number, tolerance = 1e-7) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b))

describe('Tissot\'s indicatrix', () => {
  test('Mercator is conformal: h = k = sec φ, ω = 0, area sec² φ', () => {
    const projection = geoMercator().scale(200).translate([400, 300])
    for (const lat of [-75, -30, 0, 10, 45, 80]) {
      const t = tissotAt(projection, [37, lat])!, sec = 1 / Math.cos(lat * RAD)
      expect(near(t.h, sec)).toBe(true); expect(near(t.k, sec)).toBe(true)
      expect(near(t.a, sec)).toBe(true); expect(near(t.b, sec)).toBe(true)
      expect(near(t.area, sec * sec, 1e-6)).toBe(true)
      expect(t.angularDeformation).toBeLessThan(1e-4)
      expect(near(t.intersection, 90, 1e-6)).toBe(true)
    }
  })
  test('plate carrée: h = 1, k = sec φ, ω = 2 asin((k − 1)/(k + 1)), the major axis along the parallel', () => {
    const projection = geoEquirectangular()
    for (const lat of [15, 40, 60, -70]) {
      const t = tissotAt(projection, [-20, lat])!, k = 1 / Math.cos(lat * RAD)
      expect(near(t.h, 1)).toBe(true); expect(near(t.k, k)).toBe(true)
      expect(near(t.angularDeformation, 2 * Math.asin((k - 1) / (k + 1)) / RAD, 1e-6)).toBe(true)
      expect(Math.abs(Math.sin(t.orientation))).toBeLessThan(1e-6)
    }
  })
  test('Lambert\'s cylindrical equal-area and Mollweide: area 1; Mollweide is not conformal', () => {
    for (const lat of [-60, 0, 25, 70]) {
      const t = tissotAt(geoCylindricalEqualArea().parallel(0), [100, lat])!
      expect(near(t.area, 1, 1e-6)).toBe(true)
      expect(near(t.h, Math.cos(lat * RAD), 1e-6)).toBe(true)
      const m = tissotAt(geoMollweide(), [100, lat])!
      expect(near(m.area, 1, 1e-6)).toBe(true)
      if (lat) expect(m.angularDeformation).toBeGreaterThan(1)
    }
  })
  test('the azimuthal equidistant keeps scale 1 along the radius from its centre (h on the central meridian)', () => {
    const projection = geoAzimuthalEquidistant().rotate([0, -90])
    for (const lat of [80, 50, 20]) {
      const t = tissotAt(projection, [0, lat])!, c = (90 - lat) * RAD
      expect(near(t.h, 1, 1e-6)).toBe(true)
      expect(near(t.k, c / Math.sin(c), 1e-6)).toBe(true)
    }
  })
  test('undefined at a pole; one-sided at the antimeridian; the projection is not changed', () => {
    const projection = geoEquirectangular().scale(123)
    expect(tissotAt(projection, [0, 90])).toBeNull()
    const edge = tissotAt(projection, [180, 30])!, inside = tissotAt(projection, [179.9, 30])!
    expect(near(edge.k, inside.k, 1e-6)).toBe(true)
    expect(projection.scale()).toBe(123)
    expect(() => tissotAt(projection, [0, 91])).toThrow(RangeError)
    // A plain function, without scale(): taken on the unit sphere.
    const plain = (p: [number, number]): [number, number] => [p[0] * RAD, p[1] * RAD]
    expect(near(tissotAt(plain, [10, 60])!.k, 2)).toBe(true)
  })
})

describe('lattices and drawing', () => {
  test('a lattice of the globe is symmetric and skips the poles', () => {
    const lattice = tissotIndicatrices(geoMollweide(), {spacing: 30})
    expect(lattice.length).toBe(12 * 5)
    expect(lattice[0].position).toEqual([-165, -60])
    expect(tissotIndicatrices(geoMollweide(), {spacing: 30, bounds: [-180, -90, 180, 90]}).length).toBe(12 * 5)
  })
  test('ellipses, ellipses without path.ellipse, and projected circles', () => {
    const projection = geoOrthographic().scale(300).translate([400, 400]).clipAngle(90)
    const lattice = tissotIndicatrices(projection, {spacing: 30, bounds: [-60, -60, 60, 60]})
    const calls: string[] = []
    const record = (ellipse: boolean): IndicatrixPath => ({
      moveTo: () => calls.push('M'), lineTo: () => calls.push('L'), closePath: () => calls.push('Z'),
      ...ellipse ? {ellipse: () => { calls.push('E') }} : {},
    })
    drawTissotIndicatrices(record(true), projection, lattice)
    expect(calls.filter(c => c === 'E').length).toBe(lattice.length)
    calls.length = 0
    drawTissotIndicatrices(record(false), projection, lattice, {segments: 16})
    expect(calls.filter(c => c === 'L').length).toBe(lattice.length * 16)
    // A projected circle of 2° lies within the ellipse's semi-axes, to a few percent.
    const points: [number, number][] = []
    const t = tissotAt(projection, [30, 30])!
    drawTissotIndicatrices({moveTo: (x, y) => points.push([x, y]), lineTo: (x, y) => points.push([x, y]), closePath() {}}, projection, [t], {mode: 'circle', radius: 2})
    const radii = points.map(([x, y]) => Math.hypot(x - t.centre[0], y - t.centre[1]) / (2 * RAD * 300))
    expect(Math.max(...radii)).toBeCloseTo(t.a, 1)
    expect(Math.min(...radii)).toBeCloseTo(t.b, 1)
  })
})

describe('grids and layers', () => {
  test('a grid of log-area on an equal-area map is zero; on Mercator log₂ sec² φ', () => {
    const grid = distortionGrid(geoCylindricalEqualArea(), {measure: 'log-area', width: 37, height: 19})
    expect(grid.width).toBe(37); expect(grid.height).toBe(19); expect(grid.values.length).toBe(37 * 19)
    expect(grid.bounds).toEqual([-180, -90, 180, 90])
    for (let i = 37; i < grid.values.length - 37; i++) expect(Math.abs(grid.values[i])).toBeLessThan(1e-5)
    const mercator = distortionGrid(geoMercator(), {measure: 'log-area', width: 5, height: 7, bounds: [-20, -60, 20, 60]})
    // Rows run north to south: the first row is 60° N.
    expect(mercator.values[2]).toBeCloseTo(Math.log2(4), 4)
    expect(mercator.values[3 * 5 + 2]).toBeCloseTo(0, 6)
  })
  test('nodes where the measure is not defined take noData', () => {
    const grid = distortionGrid(geoOrthographic().clipAngle(90), {measure: 'angle', width: 9, height: 5, noData: -1})
    // d3 projects the far hemisphere of the orthographic as well, folded onto the near one: finite everywhere.
    expect(Array.from(grid.values).every(v => Number.isFinite(v))).toBe(true)
    const shape = (p: [number, number]): [number, number] | null => Math.abs(p[0]) > 90 ? null : [p[0] * RAD, p[1] * RAD]
    const cut = distortionGrid(shape, {measure: 'area', width: 9, height: 3, noData: -1})
    expect(cut.values[0]).toBe(-1)
    expect(cut.values[4]).not.toBe(-1)
  })
  test('a layer has a domain and a palette for its measure', () => {
    const layer = distortionLayer(geoMercator(), {id: 'mercator-area', measure: 'log-area', width: 19, height: 10})
    expect(layer.kind).toBe('scalar'); expect(layer.domain).toEqual(distortionDomain('log-area'))
    expect(layer.palette.length).toBe(5); expect(layer.opacity).toBe(0.6)
    const own = distortionLayer(geoMercator(), {id: 'x', measure: 'angle', width: 3, height: 3, domain: [0, 10], palette: ['#000', '#fff'], opacity: 1})
    expect(own.domain).toEqual([0, 10]); expect(own.palette).toEqual(['#000', '#fff']); expect(own.opacity).toBe(1)
  })
  test('each measure of an indicatrix', () => {
    const t = tissotAt(geoEquirectangular(), [0, 60])!
    expect(distortionValue(t, 'max-scale')).toBeCloseTo(2, 6)
    expect(distortionValue(t, 'min-scale')).toBeCloseTo(1, 6)
    expect(distortionValue(t, 'scale-ratio')).toBeCloseTo(2, 6)
    expect(distortionValue(t, 'meridian-scale')).toBeCloseTo(1, 6)
    expect(distortionValue(t, 'parallel-scale')).toBeCloseTo(2, 6)
    expect(distortionValue(t, 'area')).toBeCloseTo(2, 6)
    expect(distortionValue(t, 'airy-kavrayskiy')).toBeCloseTo(Math.LN2 / Math.SQRT2, 6)
  })
  test('summaries: equal-area keeps area, conformal keeps angles', () => {
    const cea = distortionSummary(geoCylindricalEqualArea(), {spacing: 10})
    expect(cea.minArea).toBeCloseTo(1, 5); expect(cea.maxArea).toBeCloseTo(1, 5)
    expect(cea.samples).toBe(36 * 18)
    const mercator = distortionSummary(geoMercator(), {spacing: 10, bounds: [-180, -80, 180, 80]})
    expect(mercator.maxAngle).toBeLessThan(1e-3)
    expect(mercator.maxArea).toBeCloseTo(1 / Math.cos(75 * RAD) ** 2, 4) // cell centres reach 75°
    const plate = distortionSummary(geoEquirectangular(), {spacing: 10})
    expect(plate.airyKavrayskiy).toBeGreaterThan(0.2)
    expect(plate.meanAngle).toBeGreaterThan(5)
  })
})
