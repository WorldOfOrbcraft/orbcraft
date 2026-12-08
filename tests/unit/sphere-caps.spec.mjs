import {describe, expect, test} from 'bun:test'
import {geoEqualEarth, geoInterpolate, geoOrthographic, geoStereographic} from 'd3-geo'
import {capInView, capOfLine, capOfPolygons, sphereView} from '../../src/overlays/caps.ts'

const RAD = Math.PI / 180
const unit = ([lon, lat]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]
/** Angle in degrees between a cap's centre and a point. */
const away = (cap, point) => {
  const [x, y, z] = unit(point)
  return Math.acos(Math.max(-1, Math.min(1, cap[0] * x + cap[1] * y + cap[2] * z))) / RAD
}
/** A ring round a point, clockwise on a map with north up unless told otherwise. */
const ring = (lon, lat, radius, steps = 24, clockwise = true) => {
  const points = []
  for (let k = 0; k < steps; k++) {
    const a = (clockwise ? -1 : 1) * k / steps * 2 * Math.PI
    points.push([lon + radius * Math.cos(a) / Math.cos(lat * RAD), lat + radius * Math.sin(a)])
  }
  points.push(points[0])
  return points
}

describe('caps of what d3 draws on a sphere', () => {
  test('a cap holds every point and every great-circle edge of a clockwise polygon', () => {
    for (const outline of [ring(20, 30, 8), ring(-170, -60, 12, 9), [[-50, 10], [-50, 40], [30, 40], [30, 10], [-50, 10]], ring(0, 88, 1.5, 12)]) {
      const cap = capOfPolygons([[outline]])
      expect(cap).not.toBeNull()
      const radius = cap[3] / RAD
      expect(radius).toBeLessThan(80)
      expect(cap[4]).toBeCloseTo(Math.cos(cap[3]), 12)
      expect(cap[5]).toBeCloseTo(Math.sin(cap[3]), 12)
      let farthest = 0
      for (let i = 0; i + 1 < outline.length; i++) {
        const along = geoInterpolate(outline[i], outline[i + 1])
        for (const t of [0, 0.25, 0.5, 0.75, 1]) farthest = Math.max(farthest, away(cap, along(t)))
      }
      expect(farthest).toBeLessThanOrEqual(radius + 1e-6)
      // And it is no wider than its farthest point.
      expect(Math.max(...outline.map(point => away(cap, point)))).toBeCloseTo(radius, 6)
    }
  })

  test('no cap where d3 would read the rest of the globe, or where nothing can be vouched for', () => {
    // Counter-clockwise as drawn: the inside is everything else.
    expect(capOfPolygons([[ring(20, 30, 8, 24, false)]])).toBeNull()
    // Long edges far north: clockwise in the plane, counter-clockwise on the sphere.
    expect(capOfPolygons([[[[-50, 60], [0, 62], [50, 60], [-50, 60]]]])).toBeNull()
    expect(capOfPolygons([[[[-50, 60], [50, 60], [0, 62], [-50, 60]]]])).not.toBeNull()
    // A hole larger than its outline, and a figure of eight whose halves cancel.
    expect(capOfPolygons([[ring(10, 10, 3), ring(10, 10, 6, 24, false)]])).toBeNull()
    expect(capOfPolygons([[[[60, -40], [70, -30], [70, -40], [60, -30], [60, -40]]]])).toBeNull()
    // A hole inside its outline, and a hole that lies outside it but is smaller.
    expect(capOfPolygons([[ring(10, 10, 6), ring(10, 10, 3, 24, false)]])).not.toBeNull()
    expect(capOfPolygons([[ring(10, 10, 6), ring(30, 10, 3, 24, false)]])).not.toBeNull()
    // Too wide, across a jump of longitude, nothing at all, no area.
    expect(capOfPolygons([[[[-100, 30], [-100, 70], [100, 70], [100, 30], [-100, 30]]]])).toBeNull()
    expect(capOfPolygons([[[[175, -30], [175, -20], [-175, -20], [-175, -30], [175, -30]]]])).not.toBeNull()
    expect(capOfPolygons([[ring(-90, 0, 4)], [ring(90, 0, 4)]])).toBeNull()
    expect(capOfPolygons([])).toBeNull()
    expect(capOfPolygons([[]])).toBeNull()
    expect(capOfPolygons([[[[100, 10], [110, 12], [100, 10]]]])).toBeNull()
    expect(capOfPolygons([[[[100, 20], [100, 20], [100, 20]]]])).toBeNull()
    expect(capOfPolygons([[[[0, 0], [NaN, 5], [5, 5], [0, 0]]]])).toBeNull()
    // Every polygon of several is judged on its own.
    expect(capOfPolygons([[ring(10, 10, 3)], [ring(20, 15, 3)]])).not.toBeNull()
    expect(capOfPolygons([[ring(10, 10, 3)], [ring(20, 15, 3, 24, false)]])).toBeNull()
    // Very small regions keep their sign.
    expect(capOfPolygons([[ring(-20, 48, 0.0000004, 8)]])).not.toBeNull()
    expect(capOfPolygons([[ring(-20, 48, 0.0000004, 8, false)]])).toBeNull()
  })

  test('a line gets a cap whichever way it runs', () => {
    const cap = capOfLine([10, 10, 12, 14, 20, 11, 15, 5])
    expect(cap[3] / RAD).toBeGreaterThan(4)
    expect(cap[3] / RAD).toBeLessThan(8)
    for (const point of [[10, 10], [12, 14], [20, 11], [15, 5]]) expect(away(cap, point)).toBeLessThanOrEqual(cap[3] / RAD + 1e-6)
    expect(capOfLine([20, 11, 12, 14, 10, 10])).not.toBeNull()
    expect(capOfLine([])).toBeNull()
    // Sixty degrees either side of the antimeridian is a cap; eighty-five either side of a meridian is too wide.
    expect(capOfLine([-120, 0, 120, 0])[3] / RAD).toBeCloseTo(60, 6)
    expect(capOfLine([-85, 0, 85, 0])).toBeNull()
  })

  test('what a globe shows: the near side, and of that what the clip rectangle holds', () => {
    const globe = geoOrthographic().rotate([-10, -5]).scale(300).translate([400, 250])
    const whole = sphereView(globe)
    expect(whole.shown).toBeNull()
    expect(whole.seam).toBeNull()
    expect(whole.outer[3] / RAD).toBeCloseTo(90, 3)
    expect(away(whole.outer, [10, 5])).toBeLessThan(1e-4)
    // The start of d3's clipping and both poles of the turned sphere.
    expect(whole.marks.length).toBe(9)
    expect(capInView(whole, capOfPolygons([[ring(30, 20, 5)]]))).toBe(true)
    expect(capInView(whole, capOfPolygons([[ring(-160, -10, 5)]]))).toBe(false)
    // Across the edge of the globe: left to d3.
    expect(capInView(whole, capOfPolygons([[ring(100, 5, 5)]]))).toBe(true)
    // From close by, with a clip rectangle on the map.
    const close = sphereView(geoOrthographic().rotate([-10, -5]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(close.shown[3] / RAD).toBeGreaterThan(8)
    expect(close.shown[3] / RAD).toBeLessThan(16)
    expect(capInView(close, capOfPolygons([[ring(12, 6, 2)]]))).toBe(true)
    expect(capInView(close, capOfPolygons([[ring(60, 20, 5)]]))).toBe(false)
    expect(capInView(close, capOfPolygons([[ring(-160, -10, 5)]]))).toBe(false)
    // Lines are judged by the caps alone.
    expect(capInView(close, capOfLine([12, 6, 13, 7]), false)).toBe(true)
    expect(capInView(close, capOfLine([60, 20, 62, 22]), false)).toBe(false)
    expect(capInView(whole, capOfLine([98, 5, 102, 5]), false)).toBe(true)
    expect(capInView(whole, capOfLine([-160, -10, -158, -8]), false)).toBe(false)
  })

  test('what a world map shows, and when nothing can be told', () => {
    const make = (scale, extent = [[0, 0], [800, 500]]) => geoEqualEarth().rotate([-100, 0]).scale(scale).translate([400, 250]).clipExtent(extent)
    // The whole world in a canvas wider than the map: the rectangle reaches off the map.
    expect(sphereView(make(150))).toBeNull()
    // No clip rectangle and no clip circle.
    expect(sphereView(geoEqualEarth().scale(2000))).toBeNull()
    const close = sphereView(make(2000))
    expect(close.inner).toBeNull()
    expect(close.outer).toBeNull()
    expect(close.seam).not.toBeNull()
    expect(close.marks.length).toBe(6)
    expect(away(close.shown, [100, 0])).toBeLessThan(1)
    expect(capInView(close, capOfPolygons([[ring(104, 3, 2)]]))).toBe(true)
    expect(capInView(close, capOfPolygons([[ring(150, 3, 2)]]))).toBe(false)
    // On the cut of the turned sphere, at longitude -80, and at its poles: left to d3.
    expect(capInView(close, capOfPolygons([[ring(-80, 30, 3)]]))).toBe(true)
    expect(capInView(close, capOfPolygons([[ring(-77, 30, 3)]]))).toBe(true)
    expect(capInView(close, capOfPolygons([[ring(-70, 30, 3)]]))).toBe(false)
    // Westward round the north pole is clockwise seen from above it: the cap round the pole. Eastward is the rest of the globe.
    const polar = capOfPolygons([[[[0, 85], [-90, 85], [180, 85], [90, 85], [0, 85]]]])
    // The centre is the mean direction of the ring's points, the closing point among them: a little off the pole.
    expect(polar[3] / RAD).toBeGreaterThan(5)
    expect(polar[3] / RAD).toBeLessThan(7)
    expect(capInView(close, polar)).toBe(true)
    expect(capOfPolygons([[[[0, 85], [90, 85], [180, 85], [-90, 85], [0, 85]]]])).toBeNull()
    expect(capInView(close, capOfPolygons([[ring(0, 80, 3)]]))).toBe(false)
    // A projection that clips in a way of its own is not judged.
    const own = make(2000)
    own.preclip(own.preclip())
    expect(sphereView(own)).toBeNull()
    // Without a way back from pixels there is no telling what a rectangle shows.
    const oneWay = Object.assign(point => make(2000)(point), {rotate: () => [-100, 0, 0], clipAngle: () => 0, clipExtent: () => [[0, 0], [800, 500]]})
    expect(sphereView(oneWay)).toBeNull()
    // A clip circle wider than a quarter turn does not keep polygons clear of the cut.
    const wide = sphereView(geoStereographic().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(wide.outer[3] / RAD).toBeCloseTo(142, 3)
    expect(wide.seam).not.toBeNull()
    expect(capInView(wide, capOfPolygons([[ring(150, 3, 2)]]))).toBe(false)
    expect(capInView(wide, capOfPolygons([[ring(-80, 30, 3)]]))).toBe(true)
  })
})
