import {describe, expect, test} from 'bun:test'
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoEqualEarth, geoEquirectangular, geoGnomonic, geoInterpolate, geoMercator, geoNaturalEarth1, geoOrthographic, geoPath, geoRotation, geoStereographic, geoTransverseMercator} from 'd3-geo'
import {capInView, capOfLine, capOfPolygons, capState, seamHeld, sphereView, stretchUnseen, thinLine, thinPolygons, unitsOf} from '../../src/overlays/caps.ts'
// The frames of the thirteen maps, registered as createProjection or a site registers them.
import {withoutReading} from './frame-corpus.ts'
import {projectionFrames, registerProjectionFrame} from '../../src/core/frames.ts'

const RAD = Math.PI / 180
/** A view as of a map without a frame: d3's own clip circle, with the cut of an unknown formula behind it. */
const unframed = (projection: import('d3-geo').GeoProjection) => {
  const saved = (projectionFrames as Array<(typeof projectionFrames)[number]>).splice(0)
  try {return sphereView(projection)} finally {registerProjectionFrame(...saved)}
}
const unit = ([lon, lat]: [number, number]) => [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)]
/** Angle in degrees between a cap's centre and a point. */
const away = (cap: import('../../src/overlays/caps').Cap | null, point: [number, number]) => {
  const [x, y, z] = unit(point as [number, number])
  return Math.acos(Math.max(-1, Math.min(1, cap![0] * x + cap![1] * y + cap![2] * z))) / RAD
}
/** A ring round a point, clockwise on a map with north up unless told otherwise. */
const ring = (lon: number, lat: number, radius: number, steps = 24, clockwise = true) => {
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
      const radius = cap![3] / RAD
      expect(radius).toBeLessThan(80)
      expect(cap![4]).toBeCloseTo(Math.cos(cap![3]), 12)
      expect(cap![5]).toBeCloseTo(Math.sin(cap![3]), 12)
      let farthest = 0
      for (let i = 0; i + 1 < outline.length; i++) {
        const along = geoInterpolate(outline[i] as [number, number], (outline[i + 1] as [number, number]))
        for (const t of [0, 0.25, 0.5, 0.75, 1]) farthest = Math.max(farthest, away(cap, along(t)))
      }
      expect(farthest).toBeLessThanOrEqual(radius + 1e-6)
      // And it is no wider than its farthest point.
      expect(Math.max(...outline.map(point => away(cap, (point as [number, number]))))).toBeCloseTo(radius, 6)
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
    expect(cap![3] / RAD).toBeGreaterThan(4)
    expect(cap![3] / RAD).toBeLessThan(8)
    for (const point of [[10, 10], [12, 14], [20, 11], [15, 5]]) expect(away(cap, (point as [number, number]))).toBeLessThanOrEqual(cap![3] / RAD + 1e-6)
    expect(capOfLine([20, 11, 12, 14, 10, 10])).not.toBeNull()
    expect(capOfLine([])).toBeNull()
    // Sixty degrees either side of the antimeridian is a cap; eighty-five either side of a meridian is too wide.
    expect(capOfLine([-120, 0, 120, 0])![3] / RAD).toBeCloseTo(60, 6)
    expect(capOfLine([-85, 0, 85, 0])).toBeNull()
  })

  test('what a globe shows: the near side, and of that what the clip rectangle holds', () => {
    const globe = geoOrthographic().rotate([-10, -5]).scale(300).translate([400, 250])
    const whole = sphereView(globe)
    expect(whole!.shown).toBeNull()
    expect(whole!.seam).toBeNull()
    expect(whole!.outer![3] / RAD).toBeCloseTo(90, 3)
    expect(away(whole!.outer, [10, 5])).toBeLessThan(1e-4)
    // The start of d3's clipping and both poles of the turned sphere.
    expect(whole!.marks.length).toBe(9)
    expect(capInView(whole!, capOfPolygons([[ring(30, 20, 5)]])!)).toBe(true)
    expect(capInView(whole!, capOfPolygons([[ring(-160, -10, 5)]])!)).toBe(false)
    // Across the edge of the globe: left to d3.
    expect(capInView(whole!, capOfPolygons([[ring(100, 5, 5)]])!)).toBe(true)
    // From close by, with a clip rectangle on the map.
    const close = sphereView(geoOrthographic().rotate([-10, -5]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(close!.shown![3] / RAD).toBeGreaterThan(8)
    expect(close!.shown![3] / RAD).toBeLessThan(16)
    expect(capInView(close!, capOfPolygons([[ring(12, 6, 2)]])!)).toBe(true)
    expect(capInView(close!, capOfPolygons([[ring(60, 20, 5)]])!)).toBe(false)
    expect(capInView(close!, capOfPolygons([[ring(-160, -10, 5)]])!)).toBe(false)
    // Lines are judged by the caps alone.
    expect(capInView(close!, capOfLine([12, 6, 13, 7])!, false)).toBe(true)
    expect(capInView(close!, capOfLine([60, 20, 62, 22])!, false)).toBe(false)
    expect(capInView(whole!, capOfLine([98, 5, 102, 5])!, false)).toBe(true)
    expect(capInView(whole!, capOfLine([-160, -10, -158, -8])!, false)).toBe(false)
  })

  test('what a world map shows, and when nothing can be told', () => {
    // Turned on the canvas by a hair, so that the formula of the map is not known and what follows rests on the rectangle alone.
    const make = (scale: number, extent = [[0, 0], [800, 500]]) => geoEqualEarth().rotate([-100, 0]).angle(1e-4).scale(scale).translate([400, 250]).clipExtent((extent as [[number, number], [number, number]]))
    // The whole world in a canvas wider than the map: the rectangle reaches off the map.
    expect(sphereView(make(150))).toBeNull()
    // No clip rectangle and no clip circle.
    expect(sphereView(geoEqualEarth().angle(1e-4).scale(2000))).toBeNull()
    const close = sphereView(make(2000))
    expect(close!.inner).toBeNull()
    expect(close!.outer).toBeNull()
    expect(close!.seam).not.toBeNull()
    expect(close!.marks.length).toBe(6)
    expect(away(close!.shown, [100, 0])).toBeLessThan(1)
    expect(capInView(close!, capOfPolygons([[ring(104, 3, 2)]])!)).toBe(true)
    expect(capInView(close!, capOfPolygons([[ring(150, 3, 2)]])!)).toBe(false)
    // On the cut of the turned sphere, at longitude -80, and at its poles: left to d3.
    expect(capInView(close!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(true)
    expect(capInView(close!, capOfPolygons([[ring(-77, 30, 3)]])!)).toBe(true)
    expect(capInView(close!, capOfPolygons([[ring(-70, 30, 3)]])!)).toBe(false)
    // Westward round the north pole is clockwise seen from above it: the cap round the pole. Eastward is the rest of the globe.
    const polar = capOfPolygons([[[[0, 85], [-90, 85], [180, 85], [90, 85], [0, 85]]]])
    // The centre is the mean direction of the ring's points, the closing point among them: a little off the pole.
    expect(polar![3] / RAD).toBeGreaterThan(5)
    expect(polar![3] / RAD).toBeLessThan(7)
    expect(capInView(close!, polar!)).toBe(true)
    expect(capOfPolygons([[[[0, 85], [90, 85], [180, 85], [-90, 85], [0, 85]]]])).toBeNull()
    expect(capInView(close!, capOfPolygons([[ring(0, 80, 3)]])!)).toBe(false)
    // A projection that clips in a way of its own is not judged.
    const own = make(2000)
    own.preclip(own.preclip())
    expect(sphereView(own)).toBeNull()
    // Without a way back from pixels there is no telling what a rectangle shows.
    const oneWay = Object.assign((point: [number, number]) => make(2000)(point), {rotate: () => [-100, 0, 0], clipAngle: () => 0, clipExtent: () => [[0, 0], [800, 500]]})
    expect(sphereView(oneWay as import('d3-geo').GeoProjection)).toBeNull()
    // A clip circle wider than a quarter turn does not keep polygons clear of the cut of a map without a frame. An
    // azimuthal map with a known formula has no cut there (0.15.9, #67).
    const stereographic = geoStereographic().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const wide = unframed(stereographic), framed = sphereView(stereographic)
    expect(wide!.outer![3] / RAD).toBeCloseTo(142, 3)
    expect(wide!.seam).not.toBeNull()
    expect(capInView(wide!, capOfPolygons([[ring(150, 3, 2)]])!)).toBe(false)
    expect(capInView(wide!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(true)
    expect(framed!.seam).toBeNull()
    expect(capInView(framed!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(false)
  })
})

/** A point `distance` degrees from a centre, `bearing` degrees clockwise from north. */
const offset = ([lon, lat]: [number, number], bearing: number, distance: number) => {
  const lat1 = lat * RAD, b = bearing * RAD, d = distance * RAD
  const lat2 = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b))))
  const lon2 = lon * RAD + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2))
  return [((lon2 / RAD + 180) % 360 + 360) % 360 - 180, lat2 / RAD]
}
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0
  let t = seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
/** An outline round a centre, clockwise, its radius varying with the bearing. */
const blob = (random: () => number, centre: [number, number], radius: number, n: number) => {
  const waves = 2 + Math.floor(random() * 4), phase = random() * 360, rough = 0.35 * random()
  const points = Array.from({length: n}, (_, i) => offset(centre, i / n * 360, radius * (1 + rough * Math.sin((i / n * 360 * waves + phase) * RAD))))
  return [...points, points[0]]
}
/** Part of a ring-shaped band: the outer wall one way and the inner wall back, each with its own number of points. */
const band = (centre: [number, number], radius: number, width: number, from: number, sweep: number, outer: number, inner: number) => {
  const points = []
  for (let i = 0; i <= outer; i++) points.push(offset(centre, from + sweep * i / outer, radius))
  for (let i = 0; i <= inner; i++) points.push(offset(centre, from + sweep * (1 - i / inner), Math.max(radius * 0.02, radius - width)))
  return [...points, points[0]]
}
const pointsIn = (polygons: readonly (readonly (readonly GeoJSON.Position[])[])[]) => polygons.reduce((sum, polygon) => sum + polygon.reduce((part, outline) => part + outline.length, 0), 0)
const unitsIn = (polygons: readonly (readonly (readonly GeoJSON.Position[])[])[]) => polygons.map(polygon => polygon.map((outline: readonly GeoJSON.Position[]) => unitsOf(outline, true)))
/** Every call d3 makes to a canvas for a geometry, with its numbers. */
const commands = (projection: import('d3-geo').GeoProjection, geometry: import('geojson').Geometry | null) => {
  const out: (string | number)[] = []
  const context = {beginPath() {}, moveTo: (x: number, y: number) => out.push('M', x, y), lineTo: (x: number, y: number) => out.push('L', x, y), closePath: () => out.push('Z'), arc: (x: number, y: number, r: number) => out.push('A', x, y, r)}
  if (geometry) geoPath(projection, context)(geometry)
  return out
}
const same = (a: readonly (string | number)[], b: readonly (string | number)[]) => a.length === b.length && a.every((value, i: number) => Object.is(value, b[i]))
const projections = [geoEqualEarth, geoMercator, geoNaturalEarth1, geoEquirectangular, geoConicEqualArea, geoOrthographic, geoStereographic]
/** A view of some place at some scale, under one of the projections. */
const someView = (random: () => number, which = Math.floor(random() * projections.length)) => {
  const width = Math.round(240 + random() * 1100), height = Math.round(240 + random() * 800)
  const eye = [random() * 360 - 180, (random() * 2 - 1) * 70]
  const projection = projections[which]().rotate([-eye[0], -eye[1], random() < 0.25 ? random() * 360 : 0])
    .scale(256 * 2 ** (1 + random() * 9) / (2 * Math.PI)).translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
  return {projection, eye, width, height}
}
/** Polygons wound for d3, somewhere between the middle of a view and well outside it, from a fraction of its size to many times it. */
const someShape = (random: () => number, eye: [number, number], view: number) => {
  const size = Math.min(60, view * Math.exp((random() - 0.3) * 4.5)), away = random() < 0.15 ? 0 : random() * (view * 2.2 + size * 1.1)
  const centre = offset(eye, random() * 360, Math.min(150, away)), n = Math.floor(6 + Math.exp(random() * 7))
  const few = 2 + Math.floor(random() * 6), from = random() * 360, sweep = 60 + random() * 290, width = size * (0.05 + random() * 0.5)
  switch (Math.floor(random() * 6)) {
    case 0: return [[blob(random, (centre as [number, number]), size, n)]]
    case 1: return [[band((centre as [number, number]), size, width, from, sweep, Math.max(3, n), few)]]
    case 2: return [[band((centre as [number, number]), size, width, from, sweep, few, Math.max(3, n))]]
    case 3: return [[blob(random, (centre as [number, number]), size, Math.max(12, n)), ...Array.from({length: 1 + Math.floor(random() * 3)}, () => blob(random, (offset(centre as [number, number], random() * 360, size * 0.4 * random()) as [number, number]), size * (0.05 + 0.2 * random()), Math.max(5, n >> 2)).reverse())]]
    case 4: return Array.from({length: 2 + Math.floor(random() * 20)}, () => [blob(random, (offset(centre as [number, number], random() * 360, size * 2 * random()) as [number, number]), size * (0.02 + 0.2 * random()), 5 + Math.floor(random() * Math.min(60, n)))])
    default: {
      // Round the view: a region that covers it, or one with the view in a hole.
      const outer = blob(random, eye, Math.min(75, view * (1.5 + random() * 3)), Math.max(16, n))
      return random() < 0.5 ? [[outer]] : [[outer, blob(random, eye, view * (0.3 + random() * 1.4), Math.max(8, n >> 1)).reverse()]]
    }
  }
}

/** The border of a rectangle of a map on the sphere, `each` points to a side from each corner on, in the order the library takes them; null when one of them is off the map. */
const borderOf = (projection: import('d3-geo').GeoProjection, x0: number, y0: number, x1: number, y1: number, each: number) => {
  const points = []
  for (let side = 0; side < 4; side++) for (let k = 0; k < each; k++) {
    const f = k / each
    const at = side === 0 ? [x0 + (x1 - x0) * f, y0] : side === 1 ? [x1, y0 + (y1 - y0) * f] : side === 2 ? [x1 - (x1 - x0) * f, y1] : [x0, y1 - (y1 - y0) * f]
    const point = projection.invert!(at as [number, number])
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null
    const back = projection(point)
    if (!back || Math.abs(back[0] - at[0]) > 1e-3 || Math.abs(back[1] - at[1]) > 1e-3) return null
    points.push(point)
  }
  return points
}
/**
 * What is to be told of the clip rectangle of a projection, worked out another way than the library does it: from
 * longitudes and latitudes, the distance between two points by the haversine and the turn at a point from two bearings.
 * `radius` is null where the border turns too much between the points for anything to be told.
 */
const told = (projection: import('d3-geo').GeoProjection) => {
  const [[x0, y0], [x1, y1]] = projection.clipExtent()!, wider = 2 * projection.precision()
  const points = borderOf(projection, x0 - wider, y0 - wider, x1 + wider, y1 + wider, 16)
  if (!points) return null
  const units = points.map(unit)
  const sum = units.reduce((total, u) => [total[0] + u[0], total[1] + u[1], total[2] + u[2]], [0, 0, 0]), length = Math.hypot(...sum), centre = sum.map(value => value / length)
  const apart = ([l1, p1]: number[], [l2, p2]: number[]) => 2 * Math.asin(Math.min(1, Math.sqrt(Math.sin((p2 - p1) * RAD / 2) ** 2 + Math.cos(p1 * RAD) * Math.cos(p2 * RAD) * Math.sin((l2 - l1) * RAD / 2) ** 2)))
  const bearing = ([l1, p1]: number[], [l2, p2]: number[]) => Math.atan2(Math.sin((l2 - l1) * RAD) * Math.cos(p2 * RAD), Math.cos(p1 * RAD) * Math.sin(p2 * RAD) - Math.sin(p1 * RAD) * Math.cos(p2 * RAD) * Math.cos((l2 - l1) * RAD))
  let far = 1, gap = 0, stray = 0, gapAt = -1, strayAt = -1, steps = null
  for (let i = 0; i < 64; i++) {
    far = Math.min(far, units[i][0] * centre[0] + units[i][1] * centre[1] + units[i][2] * centre[2])
    const next = points[(i + 1) % 64], step = apart(points[i], next)
    if (step > gap) {gap = step; gapAt = i}
    // A corner of the rectangle: the border may turn there as it likes.
    if (i % 16 === 0) continue
    let between = Math.abs(bearing(points[i], next) - bearing(points[i], points[i - 1]))
    if (between > Math.PI) between = 2 * Math.PI - between
    const before = apart(points[i - 1], points[i]), by = (Math.PI - between) * Math.max(before, step)
    if (by > stray) {stray = by; strayAt = i; steps = [before, step]}
  }
  const slack = Math.max(gap / 16, stray) + 1e-6, arc = Math.cos(gap / 2)
  const most = (m: ArrayLike<number>, k: number) => Math.max(...units.map(u => m[k * 3] * u[0] + m[k * 3 + 1] * u[1] + m[k * 3 + 2] * u[2]))
  return {
    centre, far, gap, stray, slack, arc,
    // Which of the 64 points the largest gap follows, at which of them the border strays most, and the steps to and from that one.
    gapAt, strayAt, steps,
    radius: stray > gap / 4 ? null : Math.acos(Math.max(-1, Math.min(1, far < 0 ? far / arc : far))) + slack,
    side: (m: ArrayLike<number>, k: number) => Math.max(1e-6, most(m, k) / arc + slack),
  }
}
/** How far beyond a cap or a side of a view the points reach: an angle in radians for the cap, a difference of cosines for a side; negative when all of them are held. */
const beyondView = (view: import('../../src/overlays/caps').SphereView, points: number[][]) => {
  let over = -Infinity
  for (const point of points) {
    const [x, y, z] = unit(point as [number, number])
    over = Math.max(over, Math.acos(Math.max(-1, Math.min(1, view.shown![0] * x + view.shown![1] * y + view.shown![2] * z))) - view.shown![3])
    if (view.sides) for (let k = 0; k < 8; k++) over = Math.max(over, view.sides.m[k * 3] * x + view.sides.m[k * 3 + 1] * y + view.sides.m[k * 3 + 2] * z - view.sides.t[k])
  }
  return over
}

describe('how far a view of a sphere reaches', () => {
  const framed = (projection: import('d3-geo').GeoProjection, width: number, height: number) => projection.clipExtent([[0, 0], [width, height]])

  test('a view is told from 64 points of the border of its rectangle: the farthest of them, the arcs between them, and what the border turns', () => {
    const views = {
      // Great circles are straight lines on a gnomonic map: the border of its rectangle does not turn.
      straight: framed(geoGnomonic().rotate([-30, -20, 15]).scale(1500).translate([400, 250]), 800, 500),
      // A parallel far north turns as it goes: 10° of longitude from one point to the next, at latitudes 39 to 70.
      turning: framed(geoMercator().rotate([-20, 0]).center([0, 58]).scale(210).translate([400, 250]), 800, 400),
      // The same farther north and from closer by: the border turns by more than half of what is let pass.
      sharp: framed(geoMercator().rotate([-20, 0]).center([0, 62]).scale(260).translate([400, 250]), 800, 300),
      // A globe whose edge is not far outside the corners: the border covers more ground a pixel, and turns more, the nearer the edge.
      uneven: framed(geoOrthographic().rotate([-10, -5]).scale(520).translate([400, 250]), 800, 500),
      // More than a quarter turn from the middle to the corners.
      wide: framed(geoAzimuthalEqualArea().rotate([-30, -40]).scale(330).translate([400, 250]), 800, 500),
      plain: framed(geoEqualEarth().rotate([-100, 0]).scale(2000).translate([400, 250]), 800, 500),
      // Coarser than d3 draws by itself.
      coarse: framed(geoEqualEarth().rotate([-100, 0]).scale(2000).translate([400, 250]).precision(2.5), 800, 500),
      // The middle of the map well off the middle of the rectangle.
      aside: framed(geoStereographic().rotate([60, 10, 40]).scale(900).translate([-150, 620]), 640, 480),
      // A globe whose edge is nearest the top left corner of the rectangle, where the 64 points begin: the step that
      // leaves the corner along the top is the longest of them, and the border turns most at the point it leads to.
      leaving: framed(geoOrthographic().rotate([-10, -5]).scale(700).translate([460, 420]), 800, 500),
      // The same of a tall rectangle whose left side runs out towards the edge of the globe: the longest step is the
      // last one, back up to that corner from the last of the 64 points, and the border turns most at that point.
      closing: framed(geoOrthographic().rotate([-10, -5]).scale(660).translate([300, 560]), 500, 800),
    }
    for (const projection of Object.values(views)) {
      const view = sphereView(projection), reference = told(projection)
      for (let k = 0; k < 3; k++) expect(view!.shown![k]).toBeCloseTo(reference!.centre[k], 12)
      expect(view!.shown![3]).toBeCloseTo(reference!.radius!, 12)
      // No side holds anything of a view that reaches a quarter turn from its middle.
      expect(view!.sides !== null).toBe(reference!.radius! < Math.PI / 2 - 0.05)
      if (view!.sides) for (let k = 0; k < 8; k++) expect(view!.sides.t[k]).toBeCloseTo(reference!.side(view!.sides.m, k), 12)
    }
    // Where the border does not turn, a sixteenth of the largest gap between two points is allowed.
    const straight = told(views.straight)
    expect(straight!.stray).toBeLessThan(1e-9)
    expect(straight!.gap / RAD).toBeGreaterThan(1.5)
    expect(sphereView(views.straight)!.shown![3] - Math.acos(straight!.far)).toBeCloseTo(straight!.gap / 16 + 1e-6, 12)
    // Where it turns, the turn at a point times the longer of the two steps there: more than a sixteenth of the largest
    // gap in these two, and less than the quarter of it at which nothing is told.
    for (const name of ['turning', 'sharp', 'uneven']) {
      const reference = told(views[name as keyof typeof views])
      expect(reference!.stray).toBeGreaterThan(reference!.gap / 16 * 1.3)
      expect(reference!.stray).toBeLessThan(reference!.gap / 4)
      expect(sphereView(views[name as keyof typeof views])!.shown![3] - Math.acos(reference!.far)).toBeCloseTo(reference!.stray + 1e-6, 12)
    }
    expect(told(views.sharp)!.stray).toBeGreaterThan(told(views.sharp)!.gap / 8 * 1.2)
    // The turn at a point counts with the longer of the steps to it and from it, whichever of the two that is: the one
    // to it where the border leaves the corner nearest the edge of the globe, and the one from it where it comes back there.
    const leaving = told(views.leaving), closing = told(views.closing)
    expect([leaving!.gapAt, leaving!.strayAt]).toEqual([0, 1])
    expect(leaving!.steps![0]).toBeGreaterThan(leaving!.steps![1] * 1.1)
    expect(leaving!.stray).toBeGreaterThan(leaving!.gap / 16 * 1.2)
    expect(sphereView(views.leaving)!.shown![3] - Math.acos(leaving!.far)).toBeCloseTo(leaving!.stray + 1e-6, 12)
    // The last of the 64 points counts like the others, with the step from it back to the first.
    expect([closing!.gapAt, closing!.strayAt]).toEqual([63, 63])
    expect(closing!.steps![1]).toBeGreaterThan(closing!.steps![0] * 1.1)
    expect(closing!.stray).toBeGreaterThan(closing!.gap / 16 * 1.2)
    expect(sphereView(views.closing)!.shown![3] - Math.acos(closing!.far)).toBeCloseTo(closing!.stray + 1e-6, 12)
    // Beyond a quarter turn from the middle an arc between two points reaches farther than both: by the cosine of half the arc.
    const wide = told(views.wide)
    expect(wide!.far).toBeLessThan(0)
    expect(wide!.radius! - (Math.acos(wide!.far) + wide!.slack)).toBeGreaterThan(1e-4)
    expect(sphereView(views.wide)!.sides).toBeNull()
    // Nearer than that it does not, and the farthest point is the farthest of those taken.
    expect(told(views.plain)!.far).toBeGreaterThan(0)
    // The plain view once more: what its sides are, to the hundredth of a degree. The rectangle shows 13.30° to the east
    // and 6.18° to the north of its middle, and its corners lie 14.68° from it.
    const plain = sphereView(views.plain)
    expect(Array.from(plain!.sides!.t, limit => Math.round(Math.asin(limit) / RAD * 100) / 100)).toEqual([13.46, 13.95, 6.32, 13.95, 13.46, 13.95, 6.32, 13.95])
    expect(Math.round(plain!.shown![3] / RAD * 100) / 100).toBe(14.84)
  })

  test('the rectangle is taken wider by twice the precision of the projection', () => {
    // Without what is known of a Mercator map by its formula, which needs no such room: as for a map that is not known.
    const at = (precision: number) => ({...sphereView(framed(geoMercator().rotate([-45, 0]).center([0, 10]).scale(256 * 2 ** 7 / (2 * Math.PI)).translate([400, 250]).precision(precision), 800, 500))!, frame: null})
    const fine = at(0.5), coarse = at(4)
    // How far east of its middle the view reaches, in pixels of a map that is 256 * 128 pixels round the equator. The
    // rectangle ends 400 pixels east of the middle and is taken a pixel wider at a precision of half a pixel; seen from
    // the middle of the view that is farthest east where the border is nearest the equator, at 7.285° north. To that
    // comes a sixteenth of the largest gap between two points, which is a sixteenth of the rectangle's width.
    const pixel = 360 / (256 * 2 ** 7), east = (view: import('../../src/overlays/caps').SphereView) => Math.asin(view.sides!.t[0]) / RAD / pixel
    const edge = Math.asin(Math.cos(7.285 * RAD) * Math.sin(401 * pixel * RAD)) / RAD / pixel
    expect(edge).toBeCloseTo(397.76, 1)
    expect(east(fine) - edge).toBeGreaterThan(802 / 16 / 16 - 0.1)
    expect(east(fine) - edge).toBeLessThan(802 / 16 / 16 + 0.1)
    // 3.5 pixels more of precision are 7 pixels more of the map.
    expect(east(coarse) - east(fine)).toBeGreaterThan(6.9)
    expect(east(coarse) - east(fine)).toBeLessThan(7.2)
    // A line of one pixel that passes 6 pixels east of the rectangle, where the border is nearest the equator: at a
    // precision of 4 pixels d3 may draw into the rectangle what passes 8 pixels from it, and at half a pixel it may not.
    const beside = (distance: number) => capOfLine([49.395 + distance * pixel, 7.3, 49.395 + distance * pixel, 7.3 + pixel])
    expect(stretchUnseen(coarse, beside(6)!, Math.cos(2 * pixel * RAD))).toBe(0)
    expect(stretchUnseen(fine, beside(6)!, Math.cos(2 * pixel * RAD))).toBe(1)
    expect(stretchUnseen(coarse, beside(30)!, Math.cos(2 * pixel * RAD))).toBe(1)
    expect(stretchUnseen(fine, beside(1)!, Math.cos(2 * pixel * RAD))).toBe(0)
  })

  test('nothing is told of a rectangle whose border turns too much between the points taken on it', () => {
    // The whole globe a few pixels across, and the rectangle passing close by its middle: between two of the 64 points
    // the border runs most of the way round the globe. These are views that 0.14.1 and 0.14.2 told too small a cap for.
    const small = [
      framed(geoStereographic().rotate([-93.82, 57.41, 0]).scale(8.82).translate([978.88, -2.59]).precision(3.98), 1485, 252),
      framed(geoStereographic().rotate([153.78, -45.25, 148.75]).scale(5.32).translate([40, -2.24]).precision(0.89), 1290, 1090),
      framed(geoConicConformal().parallels([30, 30]).rotate([-147.51, 47.1, 0]).scale(3.9).translate([1163, -1.24]).precision(2.98), 1405, 825),
    ]
    for (const projection of small) {
      const [[x0, y0], [x1, y1]] = projection.clipExtent()!, reference = told(projection)
      expect(reference!.radius).toBeNull()
      expect(reference!.stray).toBeGreaterThan(reference!.gap / 2)
      // A clip circle is still told of, where the projection has one.
      const view = sphereView(projection)
      if (projection.clipAngle()) expect(view!.outer).not.toBeNull()
      expect(view?.shown ?? null).toBeNull()
      expect(view?.sides ?? null).toBeNull()
      // What the 64 points alone would have told: the border reaches tens of degrees farther from their middle than any of them.
      const reach = (points: [number, number][] | null) => Math.max(...points!.map((point: [number, number]) => Math.acos(Math.max(-1, Math.min(1, unit(point as [number, number]).reduce((total, value, k) => total + value * reference!.centre[k], 0)))) / RAD))
      expect(reach(borderOf(projection, x0, y0, x1, y1, 16 * 64)) - reach(borderOf(projection, x0, y0, x1, y1, 16))).toBeGreaterThan(30)
    }
    // A strip along a parallel far north, from farther off than in the first test: the border turns by three tenths to a
    // third of the largest gap between two points, more than the quarter that is let pass, and nothing is told of it
    // although the points by themselves would tell a cap of 35° to 53°.
    for (const [latitude, scale] of [[62, 130], [66, 130], [70, 130], [70, 150]] as const) {
      const projection = framed(geoMercator().rotate([-20, 0]).center([0, latitude]).scale(scale).translate([400, 250]), 800, 300), reference = told(projection)
      expect(reference!.stray).toBeGreaterThan(reference!.gap / 4 * 1.15)
      expect(reference!.stray).toBeLessThan(reference!.gap / 2 * 0.7)
      expect(reference!.radius).toBeNull()
      // A map without a clip circle: there is nothing else to tell of it but what its formula tells.
      expect(sphereView(projection)).toMatchObject({shown: null, sides: null, outer: null})
      expect(sphereView(projection)!.frame!.cylindrical).toBe(true)
    }
    // The first of them from closer and closer by: told from where the border turns little enough, and then right.
    const outcomes = []
    for (let doubling = 0; doubling <= 8; doubling++) {
      const projection = framed(geoStereographic().rotate([-93.82, 57.41, 0]).scale(8.82 * 2 ** doubling).translate([978.88, -2.59]).precision(3.98), 1485, 252)
      const view = sphereView(projection), reference = told(projection)
      outcomes.push(view!.shown !== null)
      // Nothing is told either of a view that shows the point opposite its middle, which the other way does not look at.
      if (reference!.radius === null) expect(view!.shown).toBeNull()
      if (!view!.shown) continue
      expect(view!.shown[3]).toBeCloseTo(reference!.radius!, 12)
      expect(beyondView(view!, borderOf(projection, -6.3, -6.3, 1491.3, 258.3, 16 * 24)!)).toBeLessThanOrEqual(1e-9)
    }
    expect(outcomes).toEqual([false, false, false, false, false, true, true, true, true])
  })

  test('what is told holds the border of the rectangle, and what d3 may draw beside it', () => {
    const makers = [geoEqualEarth, geoMercator, geoOrthographic, geoEquirectangular, geoNaturalEarth1, geoStereographic, geoAzimuthalEqualArea, geoConicEqualArea, () => geoGnomonic().clipAngle(60), geoAzimuthalEquidistant, geoConicConformal, geoConicEquidistant]
    const random = seeded(23), scaleAt = (zoom: number) => 256 * 2 ** zoom / (2 * Math.PI)
    const counts = {told: 0, sided: 0, brink: 0, small: 0, aside: 0}
    for (let round = 0; round < 480; round++) {
      const how = round % 3, width = Math.round(40 + random() * 1500), height = Math.round(40 + random() * 1100)
      const projection = makers[Math.floor(round / 3) % makers.length]().rotate([random() * 360 - 180, (random() * 2 - 1) * 85, random() < 0.3 ? random() * 360 : 0])
      // The middle of the map anywhere in the rectangle or a little way out of it; for a globe of a few pixels, close to its border.
      const close = () => (random() < 0.5 ? -1 : 1) * Math.exp(random() * 6 - 2)
      projection.translate(how === 2 ? [random() * width, random() < 0.5 ? close() : height + close()] : random() < 0.4 ? [width / 2, height / 2] : [width * (random() * 1.6 - 0.3), height * (random() * 1.6 - 0.3)])
      if ('parallels' in projection && typeof projection.parallels === 'function' && random() < 0.6) projection.parallels([random() * 160 - 80, random() * 160 - 80])
      const precision = random() < 0.4 ? Math.SQRT1_2 : Math.min(4, Math.min(width, height) / 32) * (0.02 + 0.98 * random())
      framed(projection.precision(precision), width, height)
      let zoom = how === 2 ? -6 + random() * 9 : random() * 11
      const shows = (at: number) => sphereView(projection.scale(scaleAt(at)))?.shown != null
      if (how === 1) {
        // Out to where the rectangle is about to leave the map, or its border to turn too much: the largest view that is told.
        while (zoom < 14 && !shows(zoom)) zoom += 0.5
        let low = zoom
        while (low > -3 && shows(low)) low -= 0.5
        if (low > -3) for (let step = 0; step < 30; step++) {
          const middle = (low + zoom) / 2
          if (shows(middle)) zoom = middle
          else low = middle
        }
      }
      const view = sphereView(projection.scale(scaleAt(zoom)))
      if (!view?.shown) continue
      counts.told++
      if (view.sides) counts.sided++
      if (how === 1) counts.brink++
      if (how === 2) counts.small++
      const [cx, cy] = projection.translate()
      if (cx < 0 || cx > width || cy < 0 || cy > height) counts.aside++
      // The border itself, and the border of what d3 may draw into the rectangle: an arc as far beside it as its
      // precision, and half as much again where the arc bends between two of the points d3 takes on it.
      for (const beside of [0, precision, 1.56 * precision]) {
        const points = borderOf(projection, -beside, -beside, width + beside, height + beside, 16 * 12)
        if (points) expect(beyondView(view, points)).toBeLessThanOrEqual(1e-9)
      }
    }
    expect(counts.told).toBeGreaterThan(200)
    expect(counts.sided).toBeGreaterThan(120)
    expect(counts.brink).toBeGreaterThan(60)
    expect(counts.small).toBeGreaterThan(8)
    expect(counts.aside).toBeGreaterThan(40)
  })
})

describe('what a view of a sphere needs of a shape', () => {
  // Turned on the canvas by a hair: the formula of the map is not known (see `beyondFrame` for maps whose formula is).
  const make = (scale = 2000) => geoEqualEarth().rotate([-100, 0]).angle(1e-4).scale(scale).translate([400, 250]).clipExtent([[0, 0], [800, 500]])

  test('no side of a view holds a point the view shows', () => {
    const random = seeded(7)
    let sided = 0
    for (let round = 0; round < 140; round++) {
      const {projection, width, height} = someView(random, round % projections.length)
      const view = sphereView(projection)
      if (!view?.sides) continue
      sided++
      const {m, t, chord, centre} = view.sides
      expect(m.length).toBe(24)
      expect(t.length).toBe(8)
      // Each side looks away from the view at right angles to its centre.
      for (let k = 0; k < 8; k++) expect(Math.abs(m[k * 3] * centre[0] + m[k * 3 + 1] * centre[1] + m[k * 3 + 2] * centre[2])).toBeLessThan(1e-12)
      // A side is no wider than half the globe, and an arc that stands for a run no longer than 10°.
      for (const limit of t) expect(limit).toBeGreaterThanOrEqual(1e-6)
      expect(chord).toBeGreaterThanOrEqual(Math.cos(10 * RAD) - 1e-12)
      for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
        const point = projection.invert!([width * i / 24, height * j / 24])
        const [x, y, z] = unit(point!)
        expect(away(view.shown, point!)).toBeLessThanOrEqual(view.shown![3] / RAD + 1e-9)
        for (let k = 0; k < 8; k++) expect(m[k * 3] * x + m[k * 3 + 1] * y + m[k * 3 + 2] * z).toBeLessThanOrEqual(t[k])
      }
    }
    expect(sided).toBeGreaterThan(70)
    // A view that reaches a quarter turn from its middle may hold the centre of a side, and then its border does not tell
    // how far it reaches that way: it has no sides.
    const wide = sphereView(make(300))
    expect(wide!.shown![3] / RAD).toBeGreaterThan(90)
    expect(wide!.sides).toBeNull()
    expect(sphereView(make())!.sides).not.toBeNull()
  })

  test('what a view makes of a cap: nothing, all of it, or what is left after thinning', () => {
    const view = sphereView(make())
    expect(capState(view!, capOfPolygons([[ring(104, 3, 2)]])!)).toBe(2)
    expect(capState(view!, capOfPolygons([[ring(150, 3, 2)]])!)).toBe(0)
    expect(capState(view!, capOfLine([104, 3, 106, 5])!, false)).toBe(2)
    expect(capState(view!, capOfLine([150, 3, 152, 5])!, false)).toBe(0)
    // Without sides d3 is given all of what is drawn.
    expect(capState(sphereView(make(300))!, capOfPolygons([[ring(104, 3, 2)]])!)).toBe(1)
    // Within 10° of a pole of the turned sphere, where a map bends arcs most: a view of latitudes 56 to 78.
    const high = make()
    const at = high([100, 65])
    high.translate([400 + 400 - at![0], 250 + 250 - at![1]])
    const north = sphereView(high)
    expect(north!.sides).not.toBeNull()
    expect(capState(north!, capOfPolygons([[ring(100, 66, 2)]])!)).toBe(2)
    expect(capState(north!, capOfPolygons([[ring(100, 75, 2)]])!)).toBe(2)
    expect(capState(north!, capOfPolygons([[ring(100, 79, 2)]])!)).toBe(1)
    // Cut by a clip circle: all of it. Clear of the circle and of the cut behind the globe: thinned.
    const globe = sphereView(geoOrthographic().rotate([-10, -5]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(capState(globe!, capOfPolygons([[ring(12, 6, 2)]])!)).toBe(2)
    expect(capState(globe!, capOfPolygons([[ring(60, 20, 5)]])!)).toBe(0)
    const far = sphereView(geoOrthographic().rotate([-10, -5]).scale(3000).translate([400 - 2990, 250]).clipExtent([[0, 0], [800, 500]]))
    expect(capState(far!, capOfPolygons([[ring(98, 5, 4)]])!)).toBe(1)
    // On the cut of the map and beyond the view: the rings are asked. A line never is.
    expect(capState(view!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(3)
    expect(capState(view!, capOfLine([-82, 30, -78, 32])!, false)).toBe(0)
    // A line across the cut that a wider view shows a part of: all of it.
    const wider = sphereView(make(600))
    expect(wider!.sides).not.toBeNull()
    expect(capState(wider!, capOfLine([146, 0, 180, 0, -150, 0])!, false)).toBe(2)
    expect(capState(wider!, capOfLine([140, 0, 180, 0, -140, 0, -100, 0, -70, 0])!, false)).toBe(1)
    // On the cut and in view, as a cap round a pole that reaches the equator is: all of it.
    const wide = [[Array.from({length: 49}, (_, i) => offset([100, 50], (i % 48) * 7.5, 45))]]
    expect(capState(view!, capOfPolygons(wide)!)).toBe(1)
    // Under a clip circle wider than a quarter turn, on the cut of a map without a frame but wholly outside the circle:
    // asked of d3's start of the circle. An azimuthal map with a known formula has no cut there, and it is nothing, as d3
    // draws (0.15.9, #67; asked until 0.15.8).
    const behind = geoStereographic().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]), stereographic = unframed(behind)
    expect(capState(stereographic!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(3)
    expect(capState(sphereView(behind)!, capOfPolygons([[ring(-80, 30, 3)]])!)).toBe(0)
    expect(commands(behind, {type: 'Polygon', coordinates: [ring(-80, 30, 3)]})).toEqual([])
    // It lies on the meridian of that start, where the last digits might tell otherwise: all of it.
    expect(seamHeld(stereographic!, capOfPolygons([[ring(-80, 30, 3)]])!, unitsIn([[ring(-80, 30, 3)]]))).toBe(false)
    // Round a pole of the turned sphere, wholly outside the circle: nothing, as d3 draws.
    const tilted = geoStereographic().rotate([-100, -60]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]), southern = unframed(tilted)
    const cap = [[ring(10, -87, 4)]]
    expect(capState(southern!, capOfPolygons(cap)!)).toBe(3)
    expect(seamHeld(southern!, capOfPolygons(cap)!, unitsIn(cap))).toBe(true)
    expect(capState(sphereView(tilted)!, capOfPolygons(cap)!)).toBe(0)
    expect(commands(tilted, {type: 'Polygon', coordinates: cap[0]})).toEqual([])
    // Wound the other way, d3 reads it as the rest of the globe and draws the whole disc: all of it.
    const rest = [[ring(10, -87, 4, 24, false)]]
    expect(capOfPolygons(rest)).toBeNull()
    expect(commands(tilted, {type: 'Polygon', coordinates: rest[0]}).length).toBeGreaterThan(0)
  })

  test('at the cut of the map: nothing is drawn of rings that d3 joins inside their cap', () => {
    const projection = make(), view = sphereView(projection)
    const held = (polygons: readonly (readonly (readonly GeoJSON.Position[])[])[]) => {
      const cap = capOfPolygons(polygons)
      expect(cap).not.toBeNull()
      expect(capState(view!, cap!)).toBe(3)
      return seamHeld(view!, cap!, unitsIn(polygons))
    }
    const nothing = (polygons: GeoJSON.Position[][][]) => commands(projection, {type: 'MultiPolygon', coordinates: polygons}).length === 0
    // The cut runs along the meridian of 80° west, from pole to pole.
    const across = [[ring(-80, 30, 3)]]
    expect(held(across)).toBe(true)
    expect(nothing(across)).toBe(true)
    // Round the northern pole to the west, round the southern one to the east: as d3 expects of an outline.
    const northern = [[[[0, 85], [-90, 85], [180, 85], [90, 85], [0, 85]]]], southern = [[[[0, -85], [90, -85], [180, -85], [-90, -85], [0, -85]]]]
    for (const polygons of [northern, southern]) {
      expect(held(polygons)).toBe(true)
      expect(nothing(polygons)).toBe(true)
    }
    // With a hole round the pole the rings go round the axis as often one way as the other.
    const holed = [[northern[0][0], [[0, 88], [90, 88], [180, 88], [-90, 88], [0, 88]]]]
    expect(held(holed)).toBe(true)
    expect(nothing(holed)).toBe(true)
    // Points on the cut itself, as the two halves of a region cut at the antimeridian have them.
    for (const half of [[[-80, 20], [-80, 40], [-70, 30], [-80, 20]], [[-80, 40], [-80, 20], [-90, 30], [-80, 40]]]) {
      expect(held([[half]])).toBe(true)
      expect(nothing([[half]])).toBe(true)
    }
    // A ring wound as a hole round the pole, with an outline elsewhere that outweighs it: d3 fills the rest of the globe.
    const stray = [[ring(-60, 70, 8), [[0, 86], [90, 86], [180, 86], [-90, 86], [0, 86]]]]
    expect(held(stray)).toBe(false)
    expect(nothing(stray)).toBe(false)
    // Through a pole, with a point or with an edge: d3 has a rule of its own for that.
    expect(held([[[[-80, 80], [0, 90], [-70, 80], [-80, 80]]]])).toBe(false)
    expect(held([[[[10, 85], [-80, 80], [-170, 85], [10, 85]]]])).toBe(false)
    // A point at the pole between two points of the same quarter of the turned sphere.
    expect(held([[[[-20, 80], [-60, 80], [0, 90], [-20, 80]]]])).toBe(false)
    // An edge that passes the pole at a hundred-thousandth of a radian without crossing the plane of the cut there,
    // and the same edge a degree off.
    const beside = (shift: number) => [[[[100 + shift, 80], [-20, 70], [-80 - shift, 80], [100 + shift, 80]]]]
    expect(held(beside(0.0033))).toBe(false)
    expect(held(beside(1))).toBe(true)
    expect(nothing(beside(1))).toBe(true)
    // Twice round the axis.
    const twice = [[[...northern[0][0].slice(0, 4), ...northern[0][0].map(([lon]) => [lon, 84])]]]
    expect(capOfPolygons(twice)).not.toBeNull()
    expect(seamHeld(view!, capOfPolygons(twice)!, unitsIn(twice))).toBe(false)
  })

  test('at the cut of the map: what is told is what d3 draws, for whatever rings', () => {
    const random = seeded(11)
    let held = 0, left = 0, filled = 0
    for (let round = 0; round < 500; round++) {
      const {projection} = someView(random, round % 5)
      const view = sphereView(projection)
      if (!view) continue
      const turned = geoRotation(projection.rotate())
      for (let k = 0; k < 6; k++) {
        // On the cut, round a pole of the turned sphere, or anywhere on the far side.
        const pick = random(), pole = turned.invert([0, random() < 0.5 ? 90 : -90])
        const anchor = pick < 0.5 ? turned.invert([180, -88 + random() * 176]) : pick < 0.8 ? pole : turned.invert([180 + (random() - 0.5) * 120, (random() - 0.5) * 170])
        const size = 1 + Math.exp(random() * 4), n = Math.floor(5 + Math.exp(random() * 5)), centre = offset(anchor, random() * 360, random() < 0.3 ? 0 : random() * size * 1.3)
        const outline = blob(random, (centre as [number, number]), size, n), kind = Math.floor(random() * 5)
        const polygons = kind === 0 ? [[outline]]
          : kind === 1 ? [[outline, blob(random, (centre as [number, number]), size * (0.2 + 0.5 * random()), Math.max(5, n >> 1)).reverse()]]
          // A ring that is no hole of the outline, wound as one: round a pole, or beside the outline.
          : kind === 2 ? [[outline, blob(random, (random() < 0.5 ? pole : offset(centre as [number, number], random() * 360, size * (1.5 + random())) as [number, number]), size * (0.05 + 0.3 * random()), Math.max(6, n >> 1)).reverse()]]
          // Points anywhere inside a circle, joined in any order.
          : kind === 3 ? [[(points => [...points, points[0]])(Array.from({length: Math.min(30, n)}, () => offset(centre as [number, number], random() * 360, size * Math.sqrt(random()))))]]
          : [[band((centre as [number, number]), size, size * (0.05 + random() * 0.5), random() * 360, 60 + random() * 290, Math.max(3, n), 2 + Math.floor(random() * 6))]]
        const cap = capOfPolygons(polygons)
        if (!cap) continue
        const state = capState(view, cap)
        if (state !== 0 && state !== 3) continue
        const drawn = commands(projection, {type: 'MultiPolygon', coordinates: polygons}).length
        if (state === 3 && !seamHeld(view, cap, unitsIn(polygons))) {
          left++
          if (drawn) filled++
          continue
        }
        if (state === 3) held++
        if (drawn) throw new Error(`round ${round}, shape ${k}: d3 draws ${drawn} items of a polygon that is left out`)
      }
    }
    expect(held).toBeGreaterThan(600)
    // Some of what is left to d3, d3 draws: the view filled by a polygon that lies nowhere near it.
    expect(left).toBeGreaterThan(20)
    expect(filled).toBeGreaterThan(3)
  })

  test('a projection that turns the sphere otherwise than it reports is judged on the turn d3 applies (transverse Mercator, 0.15.5)', () => {
    const transverse = geoTransverseMercator().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    // With no frame registered: the poles it measures against are those of the sphere turned a quarter turn more.
    const view = withoutReading(() => sphereView(transverse)), turned = geoRotation([-100, 0, 90])
    expect(view!.frame).toBeNull()
    const pole = turned.invert([0, -90]), lon = pole[0] * Math.PI / 180, lat = pole[1] * Math.PI / 180
    for (const [i, v] of [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)].entries()) expect(view!.marks[i]).toBeCloseTo(v, 12)
    expect(sphereView(geoMercator().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))).not.toBeNull()
  })

  test('a clip rectangle is asked only of a projection that draws arcs where they lie', () => {
    // Without resampling d3 joins the points it projects with straight lines on the map, wherever the arcs between them
    // run. On a Mercator map the arc from 30° east, 20° south to 170° west, 60° south goes by way of the far south; the
    // straight line between the two crosses a view at 40° south that the arc, and the cap of the line, keep clear of.
    const mercator = (latitude: number, scale: number) => geoMercator().rotate([-100, 0]).center([0, latitude]).scale(scale).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const line = [[-50, 0], [30, -20], [-170, -60]]
    expect(capState(sphereView(mercator(-40, 3000))!, capOfLine(line.flat())!, false)).toBe(0)
    expect(commands(mercator(-40, 3000), {type: 'LineString', coordinates: line}).length).toBe(0)
    const straight = commands(mercator(-40, 3000).precision(0), {type: 'LineString', coordinates: line})
    expect(straight.length).toBe(6)
    expect([straight[1], straight[4]]).toEqual([0, 800])
    // Nothing is told of the rectangle by a cap then; what the formula of the map tells is told at any precision, and
    // it does not tell this line to lie beyond a side.
    const unsampled = sphereView(mercator(-40, 3000).precision(0))
    expect(unsampled).toMatchObject({shown: null, sides: null})
    expect(capState(unsampled!, capOfLine(line.flat())!, false)).toBe(1)
    // A ring round the south pole with one long edge, seen from the far side of the pole: the arc of that edge passes
    // south of the view and the straight line north of it, so that d3 fills the view.
    const round = [[[[-20, -60], [10, -60], [40, -65], [70, -78], [-130, -82], [-90, -74], [-55, -64], [-20, -60]]]]
    const polar = sphereView(mercator(-80, 20000)), cap = capOfPolygons(round)
    expect(capState(polar!, cap!)).toBe(3)
    expect(seamHeld(polar!, cap!, unitsIn(round))).toBe(true)
    expect(commands(mercator(-80, 20000), {type: 'MultiPolygon', coordinates: round}).length).toBe(0)
    expect(commands(mercator(-80, 20000).precision(0), {type: 'MultiPolygon', coordinates: round})).toEqual(['M', 0, 0, 'L', 800, 0, 'L', 800, 500, 'L', 0, 500, 'Z'])
    // The ring holds a pole of the turned sphere, so the formula of the map is not asked about it.
    expect(capState(sphereView(mercator(-80, 20000).precision(0))!, cap!)).toBe(1)
    // Resampling may be coarse: up to 4 pixels, and up to a thirty-second of the shorter side of the rectangle.
    expect(sphereView(make().precision(4))!.sides).not.toBeNull()
    expect(sphereView(make().precision(4.01))).toBeNull()
    const small = () => make().clipExtent([[300, 218], [500, 282]])
    expect(sphereView(small().precision(2))!.shown).not.toBeNull()
    expect(sphereView(small().precision(2.01))).toBeNull()
    // A projection that does not tell how it resamples is not asked either.
    const whole = make()
    const silent = Object.assign((point: [number, number]) => whole(point), {invert: (point: [number, number]) => whole.invert!(point), rotate: () => whole.rotate(), clipAngle: () => whole.clipAngle(), clipExtent: () => whole.clipExtent()})
    expect(sphereView(silent as import('d3-geo').GeoProjection)).toBeNull()
    expect(sphereView(Object.assign(silent, {precision: () => whole.precision()}) as import('d3-geo').GeoProjection)!.sides).not.toBeNull()
    // A clip circle cuts arcs on the sphere whatever the precision: what lies behind the globe is still left out, and
    // nothing more is told of what the rectangle shows of the near side.
    const globe = sphereView(geoOrthographic().rotate([-10, -5]).scale(3000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]).precision(0))
    expect(globe!.shown).toBeNull()
    expect(globe!.sides).toBeNull()
    expect(capState(globe!, capOfPolygons([[ring(-160, -10, 5)]])!)).toBe(0)
    // A ring on the near side, far off the canvas: the formula of the globe's map puts it beyond the right side, which
    // no cap tells at this precision.
    expect(capState({...globe!, frame: null}, capOfPolygons([[ring(60, 20, 5)]] )!)).toBe(1)
    expect(capState(globe!, capOfPolygons([[ring(60, 20, 5)]])!)).toBe(0)
    // In view: its ring points may be thinned against the formula, the circle holding all of it (0.15.9, #9; 1 until 0.15.8).
    expect(capState(globe!, capOfPolygons([[ring(10, 5, 2)]])!)).toBe(4)
    expect(capState(globe!, capOfPolygons([[ring(12, 6, 2)]])!)).toBe(4)
  })

  test('thinning beyond the view leaves every command of the path and the label point as they were', () => {
    const random = seeded(20261209)
    let thinned = 0, gone = 0, visible = 0, before = 0, after = 0, checked = 0
    for (let round = 0; round < 420; round++) {
      const {projection, eye} = someView(random)
      const view = sphereView(projection)
      if (!view?.sides) continue
      const radius = view.shown![3] / RAD, centroid = geoPath(projection).centroid
      for (let k = 0; k < 4; k++) {
        const polygons = someShape(random, (eye as [number, number]), radius), cap = capOfPolygons(polygons)
        if (!cap || capState(view, cap) !== 2) continue
        const copy = checked < 40 ? JSON.stringify(polygons) : null
        const left = thinPolygons(polygons, unitsIn(polygons), view.sides)
        if (left === polygons) continue
        const whole = {type: 'MultiPolygon' as const, coordinates: polygons}, part = left && {type: 'MultiPolygon' as const, coordinates: left as GeoJSON.Position[][][]}
        const all = commands(projection, whole)
        if (!same(all, commands(projection, part!))) throw new Error(`round ${round}, shape ${k}: the path of ${pointsIn(left ?? [])} points is not that of ${pointsIn(polygons)}`)
        const [x, y] = centroid(whole), [u, v] = part ? centroid(part) : [NaN, NaN]
        if (!Object.is(x, u) || !Object.is(y, v)) throw new Error(`round ${round}, shape ${k}: the label point moved`)
        if (left) thinned++; else gone++
        if (all.length) visible++
        before += pointsIn(polygons); after += pointsIn(left ?? [])
        // The polygons are left as they were, and what is given are their own points in their own order, with both ends of every ring.
        if (copy) {
          checked++
          expect(JSON.stringify(polygons)).toBe(copy)
          let at = 0
          for (const polygon of left ?? []) {
            while (polygons[at] !== polygon && polygons[at][0][0] !== polygon[0][0]) at++
            const source = polygons[at++]
            if (source === polygon) continue
            let hole = 0
            for (const outline of polygon) {
              while (source[hole][0] !== outline[0]) hole++
              const from = source[hole++]
              expect(outline[outline.length - 1]).toBe(from[from.length - 1])
              let i = 0
              for (const point of outline.slice(0, -1)) {
                while (from[i] !== point) if (++i >= from.length - 1) throw new Error('a point that the ring does not have, or not in this order')
              }
            }
          }
        }
      }
    }
    expect(thinned).toBeGreaterThan(250)
    expect(gone).toBeGreaterThan(30)
    expect(visible).toBeGreaterThan(200)
    expect(checked).toBe(40)
    // Most of the points were beyond the view.
    expect(after).toBeLessThan(before * 0.4)
  })

  test('a polygon that would lose its balance is given whole, and rings of a few points are left alone', () => {
    const projection = make(), view = sphereView(projection)
    // A band most of the way round a point at the eastern edge of the view, open towards the view: an outer wall of many
    // points and an inner wall of three edges. Beyond the view the outer wall would become one arc across the band, and
    // with the inner wall as it is, what is left would enclose its area the other way round.
    const turnedOver = [[band([115.8, 0], 3, 0.5, 290, 320, 400, 3)]]
    expect(capState(view!, capOfPolygons(turnedOver)!)).toBe(2)
    expect(thinPolygons(turnedOver, unitsIn(turnedOver), view!.sides!)).toBe(turnedOver)
    // With as many points on both walls, both become arcs: the band keeps its balance and most of its points go.
    const kept = [[band([115.8, 0], 3, 0.5, 290, 320, 400, 400)]]
    const left = thinPolygons(kept, unitsIn(kept), view!.sides!)
    expect(left).not.toBe(kept)
    expect(pointsIn(left ?? [])).toBeLessThan(pointsIn(kept) / 3)
    expect(same(commands(projection, {type: 'MultiPolygon', coordinates: kept}), commands(projection, left! && {type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]}))).toBe(true)
    // Nothing beyond the view: the list itself. All of it beyond one side: nothing.
    const inside = [[ring(101, 1, 2, 200)]], outside = [[ring(116, 1, 2, 200)]]
    expect(thinPolygons(inside, unitsIn(inside), view!.sides!)).toBe(inside)
    expect(capState(view!, capOfPolygons(outside)!)).toBe(2)
    expect(thinPolygons(outside, unitsIn(outside), view!.sides!)).toBeNull()
    // A hole beyond the view goes with its points, the outline stays; an outline beyond it takes its holes along.
    const outline = [[108, -9], [108, 9], [140, 9], [140, -9], [108, -9]], hole = ring(130, 0, 3, 60, false)
    const holed = [[outline, hole]], other = [[ring(101, 1, 2, 20)], [ring(128, 0, 6, 80), ring(128, 0, 2, 30, false)], [ring(99, -2, 1, 20)]]
    expect(capState(view!, capOfPolygons(holed)!)).toBe(2)
    const open = thinPolygons(holed, unitsIn(holed), view!.sides!)
    expect(open!.length).toBe(1)
    expect(open![0].length).toBe(1)
    expect(open![0][0]).toBe(outline)
    const others = thinPolygons(other, unitsIn(other), view!.sides!)
    expect(others!.length).toBe(2)
    expect(others![0]).toBe(other[0])
    expect(others![1]).toBe(other[2])
    // A ring in the view that is listed with an outline beyond it: d3 draws it, so the polygon stays, its outline thinned.
    const astray = [[ring(128, 0, 6, 80), ring(101, 1, 2, 30, false)]]
    expect(capState(view!, capOfPolygons(astray)!)).toBe(2)
    const both = thinPolygons(astray, unitsIn(astray), view!.sides!)
    expect(both!.length).toBe(1)
    expect(both![0].length).toBe(2)
    expect(both![0][0].length).toBeLessThan(20)
    expect(both![0][1]).toBe(astray[0][1])
    const drawn = commands(projection, {type: 'MultiPolygon', coordinates: astray})
    expect(drawn.length).toBeGreaterThan(80)
    expect(same(drawn, commands(projection, {type: 'MultiPolygon', coordinates: both as GeoJSON.Position[][][]}))).toBe(true)
    // Rings of one, two and three points, and none.
    for (const small of [[[[[130, 0], [130, 0]]]], [[[[130, 0], [131, 1], [130, 0]]]], [[[[130, 0], [131, 1], [131, 0], [130, 0]]]], [[[]]], [[]], []]) {
      const result = thinPolygons(small, unitsIn(small), view!.sides!)
      expect(result === small || result === null).toBe(true)
    }
  })

  test('a run is given up beyond one side only, and in arcs that d3 cannot draw into the view', () => {
    const projection = geoEqualEarth().rotate([-100, 0]).scale(2000).translate([300, 300]).clipExtent([[0, 0], [600, 600]])
    const view = sphereView(projection), {m, t, chord, centre} = view!.sides!
    const sidesOf = (point: [number, number]) => {
      const [x, y, z] = unit(point as [number, number])
      return [0, 1, 2, 3, 4, 5, 6, 7].filter(k => m[k * 3] * x + m[k * 3 + 1] * y + m[k * 3 + 2] * z > t[k])
    }
    const apart = (a: [number, number], b: [number, number]) => {
      const [x, y, z] = unit(a), [u, v, w] = unit(b)
      return Math.acos(Math.min(1, x * u + y * v + z * w)) / RAD
    }
    const longest = Math.acos(chord) / RAD
    const middle = [Math.atan2(centre[1], centre[0]) / RAD, Math.asin(centre[2]) / RAD]
    // No longer than the longest arc of the view; or no longer than 10° and four times as far from the middle of the view at both ends.
    const short = (from: number[], to: number[]) => {
      const length = apart((from as [number, number]), to as [number, number])
      return length <= longest + 1e-9 || (length <= 10 + 1e-9 && Math.min(apart((from as [number, number]), middle as [number, number]), apart((to as [number, number]), middle as [number, number])) >= 4 * length - 1e-6)
    }
    // Past the north-eastern corner of the view: from beyond its eastern side to beyond its northern side, by way of a
    // point beyond both. The two ends are near enough for one arc, and that arc would cross the corner of the view.
    const a = [110.3, 3], corner = [110.15, 7.7], b = [106.5, 7.7], far = [135, 30]
    expect(sidesOf((a as [number, number]))).toEqual([0])
    expect(sidesOf((b as [number, number]))).toEqual([2])
    expect(sidesOf((corner as [number, number]))).toEqual([1, 2])
    expect(apart((a as [number, number]), b as [number, number])).toBeLessThan(longest)
    const round = [[[a, corner, b, far, a]]], across = [[[a, b, far, a]]]
    expect(capState(view!, capOfPolygons(round)!)).toBe(2)
    expect(commands(projection, {type: 'MultiPolygon', coordinates: round}).length).toBe(0)
    expect(commands(projection, {type: 'MultiPolygon', coordinates: across}).length).toBeGreaterThan(0)
    expect(thinPolygons(round, unitsIn(round), view!.sides!)).toBe(round)
    // A line that leaves the view to the east, goes far, and comes back to it from the north.
    const line = [...Array.from({length: 701}, (_, i) => [100 + i / 10, 3]), ...Array.from({length: 371}, (_, i) => [170, 3 + i / 10]), ...Array.from({length: 701}, (_, i) => [170 - i / 10, 40]), ...Array.from({length: 401}, (_, i) => [100, 40 - i / 10])]
    const left = thinLine(line, unitsOf(line), view!.sides!)
    expect(left!.length).toBeLessThan(line.length / 4)
    expect(same(commands(projection, {type: 'LineString', coordinates: line}), commands(projection, {type: 'LineString', coordinates: left as GeoJSON.Position[]}))).toBe(true)
    let arcs = 0, at = 0
    for (let i = 1; i < left!.length; i++) {
      const from = at
      while (line[at] !== left![i]) at++
      if (at === from + 1) continue
      // An arc stands for the points between: all of them, and its two ends, beyond one side.
      arcs++
      const both = sidesOf(left![i - 1] as [number, number]).filter(k => sidesOf(left![i] as [number, number]).includes(k))
      expect(both.length).toBeGreaterThan(0)
      expect(short(left![i - 1], left![i])).toBe(true)
      // And each of them as near to the point the arc starts from: no long edge goes with them.
      for (let j = from + 1; j < at; j++) {
        expect(sidesOf((line[j] as [number, number])).some(k => both.includes(k))).toBe(true)
        expect(short(left![i - 1], line[j])).toBe(true)
      }
    }
    expect(arcs).toBeGreaterThan(12)
    // Each arc starts where the one before it ends: of a stretch of a thousand points few are left.
    expect(left!.length).toBeLessThan(arcs * 1.2 + 400)
    // Out beyond the eastern side, far away in one edge, and back next to where it left: all of it beyond that side, and
    // the two long edges stay, with the points they join.
    const jump = [...Array.from({length: 200}, (_, i) => [113.5 + i / 100, 3]), [160, 3], ...Array.from({length: 200}, (_, i) => [115.5 - i / 100, 3.01])]
    for (const point of jump) expect(sidesOf((point as [number, number]))).toContain(0)
    expect(short(jump[0], jump[199])).toBe(true)
    expect(short(jump[199], jump[201])).toBe(true)
    expect(short(jump[199], jump[200])).toBe(false)
    expect(thinLine(jump, unitsOf(jump), view!.sides!)).toEqual([jump[0], jump[199], jump[200], jump[201], jump[400]])
    expect(commands(projection, {type: 'LineString', coordinates: jump}).length).toBe(0)
  })

  test('an edge that d3 may draw off its course is given to it with both its ends', () => {
    // On a Mercator map an arc across the equator bends one way and then the other, and its middle falls on the straight
    // line between its ends: d3 draws that line. Here the line runs through a view that the arc stays well clear of.
    const a = [-10, -9.95], b = [10, 9.95], half = 0.004
    const projection = geoMercator().scale(300 / (half * RAD)).center([5.75, 5.7406]).translate([300, 300]).clipExtent([[0, 0], [600, 600]])
    const view = sphereView(projection), {m, t} = view!.sides!
    /** How far beyond the north-western side of the view a point lies. */
    const beyond = (point: [number, number]) => {
      const [x, y, z] = unit(point as [number, number])
      return m[9] * x + m[10] * y + m[11] * z - t[3]
    }
    const off = ([x, y]: [number, number]) => Math.hypot(Math.max(0, -x, x - 600), Math.max(0, -y, y - 600))
    const between = geoInterpolate(a as [number, number], (b as [number, number])), steps = 20000
    const course = Array.from({length: steps + 1}, (_, i) => i === 0 ? a : i === steps ? b : between(i / steps))
    for (let i = 0; i <= steps; i += 50) {
      expect(beyond((course[i] as [number, number]))).toBeGreaterThan(1e-4)
      expect(off(projection(course[i] as [number, number])!)).toBeGreaterThan(1000)
    }
    const line = commands(projection, {type: 'LineString', coordinates: [a, b]})
    expect(line.length).toBe(6)
    expect(Math.hypot(Number(line[1]), Number(line[2]) - 600)).toBeLessThan(5)
    expect(Math.hypot(Number(line[4]) - 600, Number(line[5]))).toBeLessThan(5)
    // The edge between points that lie next to each other beyond that side: all four stay.
    const there = [[a[0] + half / 32, a[1] + half / 32], a, b, [a[0] - half / 32, a[1] - half / 32]]
    for (const point of there) expect(beyond((point as [number, number]))).toBeGreaterThan(1e-4)
    expect(thinLine(there, unitsOf(there), view!.sides!)).toBe(there)
    expect(commands(projection, {type: 'LineString', coordinates: there}).length).toBe(12)
    // The same course in short edges is drawn where it lies, and goes.
    expect(commands(projection, {type: 'LineString', coordinates: course}).length).toBe(0)
    expect(thinLine(course, unitsOf(course), view!.sides!)).toBeNull()
    // As the edge that closes a ring: round the area between the arc and a bow farther from the view. d3 fills a corner of
    // the view, with the whole ring and with what is left of it.
    const bow = []
    for (let i = 5; i < steps; i += 5) bow.push(offset(course[i] as [number, number], 315, 0.5 * Math.sin(Math.PI * i / steps)))
    const lens = [[[a, ...bow, b, a]]]
    expect(capState(view!, capOfPolygons(lens)!)).toBe(2)
    const left = thinPolygons(lens, unitsIn(lens), view!.sides!)
    expect(pointsIn(left!)).toBeLessThan(pointsIn(lens) / 10)
    const filled = commands(projection, {type: 'MultiPolygon', coordinates: lens})
    expect(filled.length).toBeGreaterThan(6)
    expect(same(filled, commands(projection, {type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]}))).toBe(true)
    // Closed along the arc in short edges, the ring shows nothing and goes.
    const closed = [[[a, ...bow, b, ...course.slice(1, -1).reverse(), a]]]
    expect(capState(view!, capOfPolygons(closed)!)).toBe(2)
    expect(commands(projection, {type: 'MultiPolygon', coordinates: closed}).length).toBe(0)
    expect(thinPolygons(closed, unitsIn(closed), view!.sides!)).toBeNull()
  })

  test('a point that d3 may take for the one before it stays, with its neighbours', () => {
    // The clip circle of d3 leaves out a point within a millionth of a radian of the point before it, in both turned
    // coordinates, and measures the next point against the one it left out: of a chain of such points only the first is
    // drawn. Here 6,000 of them run east out of a view of a globe, 0.00003° apart, before the line turns north and comes
    // back into the view: d3 draws one straight line from the first of them to the point where the line turns.
    const globe = geoOrthographic().rotate([-10, -5]).scale(400000).translate([400, 250]).clipExtent([[0, 0], [800, 500]])
    const seen = sphereView(globe)
    const beyond = (view: import('../../src/overlays/caps').SphereView | null, point: [number, number]) => {
      const [x, y, z] = unit(point as [number, number]), {m, t} = view!.sides!
      return [0, 1, 2, 3, 4, 5, 6, 7].some(k => m[k * 3] * x + m[k * 3 + 1] * y + m[k * 3 + 2] * z > t[k])
    }
    const chain = Array.from({length: 6001}, (_, i) => [10 + i * 3e-5, 5])
    const north = Array.from({length: 20}, (_, i) => [10.18, 5 + (i + 1) / 1000]), back = Array.from({length: 180}, (_, i) => [10.18 - (i + 1) / 1000, 5.02])
    const dense = [...chain, ...north, ...back]
    expect(capState(seen!, capOfLine(dense.flat())!, false)).toBe(2)
    const drawn = commands(globe, {type: 'LineString', coordinates: dense})
    expect(same(drawn, commands(globe, {type: 'LineString', coordinates: [chain[0], ...north, ...back]}))).toBe(true)
    expect(drawn.slice(0, 5)).toEqual(['M', 400, 250, 'L', 800])
    // Were the run of points beyond the eastern side given up but for its two ends, the last of the chain would have the
    // first point beyond that side for its neighbour, far enough for d3 to draw it: another line through the view.
    const out = chain.findIndex(point => beyond(seen, (point as [number, number])))
    expect(out).toBeGreaterThan(1500)
    expect(out).toBeLessThan(3000)
    const ends = [...chain.slice(0, out + 1), chain[6000], ...north, ...back]
    const other = commands(globe, {type: 'LineString', coordinates: ends})
    expect(same(drawn, other)).toBe(false)
    expect(Math.abs(Number(other[5]) - Number(drawn[5]))).toBeGreaterThan(1)
    // So every point of the chain stays, and the points that are far enough apart go as they did.
    const left = thinLine(dense, unitsOf(dense), seen!.sides!)
    expect(left!.slice(0, 6001)).toEqual(chain)
    expect(left!.length).toBeLessThan(dense.length - 100)
    expect(same(drawn, commands(globe, {type: 'LineString', coordinates: left as GeoJSON.Position[]}))).toBe(true)
    // Two points that close together among points far apart, beyond the eastern side of a map: the two stay, and the
    // point after them, because d3 would measure it against the one it may have left out.
    const projection = make(), view = sphereView(projection)
    const east = Array.from({length: 81}, (_, i) => [100 + i / 4, 0]), west = Array.from({length: 81}, (_, i) => [120 - i / 4, 3])
    const plain = [...east, ...west], twin = [117.5 + 3e-5, 0]
    const paired = [...east.slice(0, 71), twin, ...east.slice(71), ...west]
    const kept = thinLine(plain, unitsOf(plain), view!.sides!), held = thinLine(paired, unitsOf(paired), view!.sides!)
    for (const point of [east[70], east[71]]) expect(kept!.includes(point)).toBe(false)
    expect(held!.length).toBe(kept!.length + 3)
    const at = held!.indexOf(twin)
    expect(held!.slice(at - 1, at + 2)).toEqual([east[70], twin, east[71]])
    expect(same(commands(projection, {type: 'LineString', coordinates: paired}), commands(projection, {type: 'LineString', coordinates: held as GeoJSON.Position[]}))).toBe(true)
    // A run that starts at such a point: d3 may leave that point out and draw the edge from the point before it, which
    // the view shows, to the point after it. That point stays, and the run is given up from there.
    let inside = 110, outside = 118
    for (let k = 0; k < 40; k++) {
      const middle = (inside + outside) / 2
      if (beyond(view, [middle, 0])) outside = middle; else inside = middle
    }
    const edge = [inside - 1e-5, 0], first = [outside + 1e-5, 0], far = Array.from({length: 40}, (_, i) => [outside + (i + 1) / 8, 0])
    expect(beyond(view, (edge as [number, number]))).toBe(false)
    expect(beyond(view, (first as [number, number]))).toBe(true)
    const leaving = [[101, 0], edge, first, ...far, [108, 3], [104, 3]]
    const stays = thinLine(leaving, unitsOf(leaving), view!.sides!)
    expect(stays!.slice(0, 5)).toEqual([[101, 0], edge, first, far[0], far[39]])
    expect(stays!.length).toBe(7)
    const apart = [[101, 0], edge, [outside + 1e-3, 0], ...far, [108, 3], [104, 3]]
    expect(thinLine(apart, unitsOf(apart), view!.sides!)!.slice(0, 4)).toEqual([[101, 0], edge, [outside + 1e-3, 0], far[39]])
    // A run that comes back to where it started: its last point would have its first for a neighbour, and d3 might
    // take the one for the other. The point before the last stays, so that d3 measures the last against that.
    const start = [118, 0], loop = [[118.5, 0.5], [119, 0], [118.5, -0.5]], end = [118 + 3e-5, 0]
    const round = [[101, 0], [105, 0], [110, 0], start, ...loop, end, [108, 3], [104, 3]]
    expect(beyond(view, [110, 0])).toBe(false)
    for (const point of [start, ...loop, end]) expect(beyond(view, (point as [number, number]))).toBe(true)
    expect(thinLine(round, unitsOf(round), view!.sides!)).toEqual([[101, 0], [105, 0], [110, 0], start, loop[2], end, [108, 3], [104, 3]])
    const open = [[101, 0], [105, 0], [110, 0], start, ...loop, [118.01, 0], [108, 3], [104, 3]]
    expect(thinLine(open, unitsOf(open), view!.sides!)).toEqual([[101, 0], [105, 0], [110, 0], start, [118.01, 0], [108, 3], [104, 3]])
  })

  test('a line is thinned as a ring is, and keeps both its ends', () => {
    const projection = make(), view = sphereView(projection)
    // Out of the view to the east along the equator and back along 5° north.
    const line = [...Array.from({length: 161}, (_, i) => [100 + i / 4, 0]), ...Array.from({length: 161}, (_, i) => [140 - i / 4, 5])]
    expect(capState(view!, capOfLine(line.flat())!, false)).toBe(2)
    const left = thinLine(line, unitsOf(line), view!.sides!)
    expect(left!.length).toBeLessThan(line.length / 2)
    expect(left![0]).toBe(line[0])
    expect(left![left!.length - 1]).toBe(line[line.length - 1])
    expect(same(commands(projection, {type: 'LineString', coordinates: line}), commands(projection, {type: 'LineString', coordinates: left as GeoJSON.Position[]}))).toBe(true)
    expect(commands(projection, {type: 'LineString', coordinates: line}).length).toBeGreaterThan(100)
    // Nothing beyond the view, all of it beyond one side, a point, nothing.
    const inside = [[98, 1], [100, 2], [102, 1]], outside = Array.from({length: 40}, (_, i) => [125 + i / 8, 2])
    expect(thinLine(inside, unitsOf(inside), view!.sides!)).toBe(inside)
    expect(thinLine(outside, unitsOf(outside), view!.sides!)).toBeNull()
    expect(thinLine([[125, 2]], unitsOf([[125, 2]]), view!.sides!)).toBeNull()
    expect(thinLine([[101, 2]], unitsOf([[101, 2]]), view!.sides!)!.length).toBe(1)
    expect(thinLine([], unitsOf([]), view!.sides!)).toEqual([])
    // As d3 reads a ring: without the point that closes it.
    expect(unitsOf([[0, 0], [90, 0], [0, 90], [0, 0]], true).length).toBe(9)
    expect(unitsOf([[0, 0], [90, 0], [0, 90], [0, 0]]).length).toBe(12)
    expect([...unitsOf([[90, 0], [0, 90]])].map(value => Math.round(value * 1e9) / 1e9)).toEqual([0, 1, 0, 0, 0, 1])
  })
})
