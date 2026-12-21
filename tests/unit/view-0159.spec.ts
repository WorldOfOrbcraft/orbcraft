import {describe, expect, test} from 'bun:test'
import {geoIdentity, geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoEquirectangular, geoOrthographic, geoRotation, geoStereographic} from 'd3-geo'
import {geoHammerRetroazimuthal} from 'd3-geo-projection'
import {sphereView} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {projectionFrames, registerProjectionFrame} from '../../src/core/frames.ts'
import {AZIMUTHAL, CONIC, MONOTONE, OUTSIDE, PSEUDOCYLINDRICAL, TRANSVERSE, drawn, pointsOf, same} from './frame-corpus.ts'
import {pointInView} from '../../src/overlays/pointInView.ts'
import {lcg as generator} from '../fixtures/random'

// 0.15.9 (docs/view-0159.md): the clip circle a map without a frame is culled under is asked of d3 with the clip
// rectangle taken off and at a hundred-millionth of a radian (#46: Hammer retroazimuthal, whose clip circle lies about
// another point than rotate() says, was drawn wrong on views that showed a short stretch of the assumed circle).

const RAD = Math.PI / 180
/** The probes of `circleHolds`, as distance from the assumed middle and bearing (radians) and whether d3 is to draw them. */
function probes(r: number) {
  const d = Math.min(1e-8, r / 4, (Math.PI - r) / 4), out: [number, number, boolean][] = []
  for (let k = 0; k < 32; k++) out.push([r + (k & 1 ? d : -d), ((k >> 1) + 0.5) / 16 * 2 * Math.PI, !(k & 1)])
  return {d, out}
}
const unframed = <T>(run: () => T) => {
  const saved = (projectionFrames as Array<(typeof projectionFrames)[number]>).splice(0)
  try {return run()} finally {registerProjectionFrame(...saved)}
}

describe('the clip circle of a map without a frame (#46)', () => {
  test('the probes tell every circle whose middle lies more than 1.02 d from the assumed one, d the probes\' distance from it', () => {
    // A circle of radius r about a middle ε from the assumed one, at bearing b0, draws a point at distance a and bearing
    // b from the assumed middle when cos a cos ε + sin a sin ε cos(b - b0) > cos r (d3's clipCircle: cos λ cos φ > cos r).
    const radii = [1e-7, 1e-6, 1e-4, 0.01, 0.1, 0.5, 1, Math.PI / 2, 2, 2.5, 3, Math.PI - 0.01, Math.PI - 1e-4, Math.PI - 1.7453e-5, Math.PI - 1e-6, Math.PI - 1e-7]
    let worst = 0, cases = 0
    for (const r of radii) {
      const {d, out} = probes(r), cosR = Math.cos(r)
      for (let e = d / 2; e < Math.PI; e *= 1.07) {
        const ce = Math.cos(e), se = Math.sin(e)
        for (let b = 0; b < 240; b++) {
          const b0 = b / 240 * 2 * Math.PI
          cases++
          if (out.some(([a, beta, inside]) => (Math.cos(a) * ce + Math.sin(a) * se * Math.cos(beta - b0) > cosR) !== inside)) continue
          if (e / d > worst) worst = e / d
        }
      }
    }
    expect(cases).toBeGreaterThan(500000)
    // 1 / cos(π/16) = 1.0196: a probe lies within π/16 of every bearing.
    expect(worst).toBeLessThan(1.0196)
  })

  test('d3 maps that report another rotation than they clip by get no view, from an offset of 1.03e-8 rad up; their own rotation does', () => {
    unframed(() => {
      let told = 0
      for (const make of [geoOrthographic, geoStereographic, geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoEquirectangular]) {
        for (const angle of [5, 60, 90, 120, 150, 179.999]) {
          for (const gamma of [0, 37, 90, 211, 300]) {
            const real: [number, number, number] = [-40, -30, 0]
            const at = (rotation: [number, number] | [number, number, number]) => {
              const projection = make().rotate(rotation).scale(300).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7).clipAngle(make === geoStereographic ? Math.min(angle, 170) : angle)
              return projection
            }
            expect(sphereView(at(real))).not.toBeNull()
            for (let e = 1.03e-8; e < Math.PI; e *= 3) {
              // The map clips about the middle of `real`; it says it is turned so that its middle lies e farther south,
              // and turned by gamma about that middle.
              const projection = at(real), reported = [real[0], real[1] + e / RAD, gamma]
              const told2 = new Proxy(projection, {get: (target, key) => key === 'rotate' ? (...args: unknown[]) => args.length ? Reflect.apply(target.rotate, target, args) : reported : Reflect.get(target, key)})
              if (sphereView(told2) === null) told++
              else throw Error(`${make.name} ${angle} ${gamma} ${e}: a view`)
            }
          }
        }
      }
      expect(told).toBeGreaterThan(1000)
    })
  })

  test('a host counting what its stream is given counts 32 points for a view of a map without a frame under a clip circle (#49: 58 until 0.15.8)', () => {
    unframed(() => {
      const projection = geoOrthographic().rotate([-40, -30, 10]).scale(250).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7).clipAngle(80)
      const original = projection.stream, made = new WeakMap(), tally = {n: 0}
      projection.stream = out => {
        if (made.has(out)) return made.get(out)
        const inner = original.call(projection, out)
        const counting = {point(x: number, y: number, z: number | undefined) {tally.n++; inner.point(x, y, z)}, lineStart: () => inner.lineStart(), lineEnd: () => inner.lineEnd(), polygonStart: () => inner.polygonStart(), polygonEnd: () => inner.polygonEnd(), sphere: () => inner.sphere!()}
        made.set(out, counting)
        return counting
      }
      expect(sphereView(projection)).not.toBeNull()
      expect(tally.n).toBe(32)
    })
  })

  test('a map whose stream draws a point elsewhere than its call puts it gets no view', () => {
    // An orthographic map whose own call is turned 30° from what its stream draws, as Gilbert's turned map is, with
    // d3's postclip and the rest of the projection.
    const inner = geoOrthographic().rotate([-40, -30, 10]).scale(250).translate([400, 300]).clipExtent([[0, 0], [800, 600]]).precision(0.7).clipAngle(80)
    const shifted = new Proxy(inner, {apply: (target, self, [point]) => target([point[0] + 30, point[1]]), get: (target, key) => key === 'invert' ? (pixel: [number, number]) => {const point = target.invert!(pixel); return point && [point[0] - 30, point[1]]} : Reflect.get(target, key)})
    expect(sphereView(inner)).not.toBeNull()
    expect(sphereView(shifted)).toBeNull()
    unframed(() => {
      expect(sphereView(inner)).not.toBeNull()
      expect(sphereView(shifted)).toBeNull()
    })
  })

  test('the clip rectangle, or a clipping of the host\'s own, is put back after the circle is asked', () => {
    unframed(() => {
      const projection = geoOrthographic().rotate([10, -20, 5]).scale(400).translate([300, 200]).clipExtent([[10, 20], [590, 380]]).clipAngle(80)
      const line = {type: 'LineString' as const, coordinates: [[-30, 10], [40, 30], [100, 20]]}, before = drawn(projection, line)
      expect(sphereView(projection)).not.toBeNull()
      expect(projection.clipExtent()).toEqual([[10, 20], [590, 380]])
      expect(same(drawn(projection, line), before)).toBe(true)
      const own = (stream: import("d3-geo").GeoStream) => stream
      projection.postclip(own)
      expect(sphereView(projection)).not.toBeNull()
      expect(projection.postclip()).toBe(own)
      expect(projection.clipExtent()).toBeNull()
    })
  })

  test('Hammer retroazimuthal: no view under any parallel but 0, and views zoomed onto the circle with parallel 0 draw the same', () => {
    unframed(() => {
      const random = generator(46)
      let views = 0, viewed = 0, wrong = 0, geometries = 0
      for (const parallel of [45, 1, 0.01, 1e-4, -30, 0]) {
        for (const angle of [10, 45, 90, 100, 135, 170, 179.999]) {
          for (let v = 0; v < 12; v++) {
            const projection = geoHammerRetroazimuthal().parallel(parallel).rotate([random() * 360 - 180, random() * 180 - 90, v % 3 ? 0 : random() * 360]).clipAngle(angle)
            const w = 300 + Math.floor(random() * 700), h = 300 + Math.floor(random() * 500)
            // A view onto a point of the circle rotate() and clipAngle() say, a little inside or outside it.
            const turned = geoRotation(projection.rotate()), b = random() * 2 * Math.PI, r = angle * RAD + (random() - 0.5) * 0.02
            const x = Math.cos(r), y = Math.sin(r) * Math.cos(b), z = Math.sin(r) * Math.sin(b)
            const on = turned.invert([Math.atan2(y, x) / RAD, Math.atan2(z, Math.hypot(x, y)) / RAD])
            projection.scale(100 * 2 ** (random() * 9)).translate([w / 2, h / 2])
            const pixel = projection(on), [tx, ty] = projection.translate()
            if (pixel && Number.isFinite(pixel[0]) && Number.isFinite(pixel[1])) projection.translate([tx + w / 2 - pixel[0], ty + h / 2 - pixel[1]])
            projection.clipExtent([[0, 0], [w, h]]).precision([0, 0.7, 2][v % 3])
            views++
            const view = sphereView(projection)
            if (parallel !== 0) {expect(view).toBeNull(); continue}
            if (!view) continue
            viewed++
            const inView = viewGeometry(projection)
            for (let k = 0; k < 12; k++) {
              const centre = random() < 0.7 ? on : [random() * 360 - 180, random() * 180 - 90], size = 10 ** (random() * 3 - 2.5), count = 4 + Math.floor(random() * 150), points = []
              for (let i = 0; i < count; i++) {
                const a = i / count * 2 * Math.PI, reach = size * (0.7 + 0.3 * random())
                points.push([((centre[0] + reach * Math.cos(a) / Math.max(0.2, Math.cos(centre[1] * RAD)) + 540) % 360) - 180, Math.max(-90, Math.min(90, centre[1] + reach * Math.sin(a)))])
              }
              const geometry = k % 2 ? {type: 'LineString' as const, coordinates: points} : {type: 'Polygon' as const, coordinates: [[...points, points[0]]]}
              let whole
              try {whole = drawn(projection, geometry)} catch {continue}
              geometries++
              // Twice: the second view of a line judges its runs.
              for (let t = 0; t < 2; t++) if (!same(whole, drawn(projection, inView(geometry)))) wrong++
            }
          }
        }
      }
      expect(views).toBe(504)
      expect(viewed).toBeGreaterThan(40)
      expect(geometries).toBeGreaterThan(500)
      expect(wrong).toBe(0)
    })
  })
})

// #67: an azimuthal map has no cut at the turned antimeridian, and a ring whose start d3 never asks about the circle is
// not given to d3 for that alone. Regions beyond the circle of a zoomed stereographic, azimuthal equal-area or
// equidistant view are culled as on Equal Earth.
describe('regions beyond a zoomed azimuthal view (#67)', () => {
  const MAPS = {geoStereographic, geoAzimuthalEqualArea, geoAzimuthalEquidistant}
  test('an azimuthal map with a frame has no seam under a circle wider than a quarter turn; the same circle without one does', () => {
    for (const make of Object.values(MAPS)) {
      const projection = make().rotate([-20, -30]).clipAngle(150).scale(800).translate([200, 260]).clipExtent([[0, 0], [390, 520]])
      const view = sphereView(projection)
      expect(view?.frame).toBeTruthy()
      expect(view!.seam).toBeNull()
      const bare = unframed(() => sphereView(projection))
      if (bare) expect(bare.seam).not.toBeNull()
    }
  })
  test('rings beyond the view are culled, everywhere on the far side, and every view draws the same', () => {
    const random = generator(67)
    let rings = 0, unseen = 0, culled = 0, given = 0, wrong = 0
    for (const [name, make] of Object.entries(MAPS)) {
      for (let v = 0; v < 24; v++) {
        const centre = [random() * 360 - 180, random() * 160 - 80], w = 390, h = 520
        const projection = make().rotate([-centre[0], -centre[1], random() * 40 - 20]).scale(200 * 2 ** (random() * 5)).translate([w / 2, h / 2]).clipExtent([[0, 0], [w, h]])
        if (name === 'geoStereographic' && v % 2) projection.clipAngle(100 + random() * 70)
        const inView = viewGeometry(projection)
        for (let k = 0; k < 20; k++) {
          // Half the rings about the far side, the turned antipode within 60°; half beside the view, within the circle
          // but outside the clip rectangle, where d3 never asks of their start whether the circle holds it.
          const far = k % 2 === 0, reach = 260 / projection.scale() / RAD * (1 + 3 * random()), bearing = random() * 2 * Math.PI
          const lon = far ? centre[0] + 180 + (random() - 0.5) * 120 : centre[0] + reach * Math.cos(bearing) / Math.max(0.2, Math.cos(centre[1] * RAD))
          const lat = far ? -centre[1] + (random() - 0.5) * 120 : centre[1] + reach * Math.sin(bearing)
          const size = far ? 0.5 + random() * 8 : reach * (0.05 + 0.2 * random())
          const c = [((lon + 540) % 360) - 180, Math.max(-85, Math.min(85, lat))], count = 8 + Math.floor(random() * 120), points = []
          for (let i = 0; i < count; i++) {
            const a = -i / count * 2 * Math.PI
            const point = [c[0] + size * Math.cos(a) / Math.max(0.2, Math.cos(c[1] * RAD)), Math.max(-89, Math.min(89, c[1] + size * Math.sin(a)))]
            points.push(point)
            // Edges of a ten-thousandth of a degree, as densified coastlines have, which d3 may look along.
            if (!far && random() < 0.2) points.push([point[0] + 1e-4 * Math.cos(a + 2), point[1] + 1e-4 * Math.sin(a + 2)])
          }
          const ring = {type: 'Polygon' as const, coordinates: [[...points, points[0]]]}
          const whole = drawn(projection, ring), seen = inView(ring)
          rings++
          if (!same(whole, drawn(projection, seen))) wrong++
          if (whole.length === 0) {unseen++; if (!seen) culled++; else given += pointsOf(seen)}
        }
      }
    }
    expect(rings).toBe(1440)
    expect(wrong).toBe(0)
    expect(unseen).toBe(1202)
    // Of 1202 rings d3 draws nothing of, 1134 are culled and the rest give d3 4933 points. 0.15.8 culled 1101 and gave
    // 7425: a ring reaching the turned antimeridian went whole (6009 with that alone undone), as did one with an edge
    // along a turned meridian wherever it lay (1128 culled and 5338 given with that alone undone).
    expect(culled).toBeGreaterThanOrEqual(1130)
    expect(given).toBeLessThan(5100)
  })
})

// #9: a Point d3 draws nothing of, told without d3 (pointInView, an export of its own: viewGeometry returns points as
// they are and does not grow).
describe('points beyond the view (#9)', () => {
  const MAKERS = {...PSEUDOCYLINDRICAL, ...AZIMUTHAL, ...MONOTONE, ...CONIC, ...TRANSVERSE, ...OUTSIDE}
  const run = (framed: boolean) => {
    const random = generator(framed ? 9 : 90)
    let points = 0, unseen = 0, told = 0, wrong = 0
    for (const [name, make] of Object.entries(MAKERS)) {
      for (let v = 0; v < 16; v++) {
        const w = 200 + Math.floor(random() * 800), h = 200 + Math.floor(random() * 600)
        const projection = make().rotate([random() * 360 - 180, random() * 160 - 80, v % 4 ? 0 : random() * 60 - 30])
        if (name in AZIMUTHAL && v % 3 === 0) projection.clipAngle(20 + random() * 150)
        projection.scale(80 * 2 ** (random() * 7)).translate([w * random(), h * random()]).clipExtent([[0, 0], [w, h]]).precision([0, 0.7, 2][v % 3])
        const inView = framed ? pointInView(projection) : unframed(() => pointInView(projection))
        for (let k = 0; k < 300; k++) {
          let at
          if (k % 2) at = [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD]
          else {
            // Near the view: a pixel up to half the view beyond it.
            at = projection.invert?.([w * (random() * 2 - 0.5), h * (random() * 2 - 0.5)])
            if (!at || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) continue
          }
          points++
          const shown = inView(at), marks = drawn(projection, {type: 'Point', coordinates: at})
          if (!shown && marks.length) wrong++
          if (!marks.length) {unseen++; if (!shown) told++}
        }
      }
    }
    return {points, unseen, told, wrong}
  }
  test('of points on 21 maps with their frames, none that d3 draws is told unseen, and four in five it does not draw are', () => {
    const {points, unseen, told, wrong} = run(true)
    expect(wrong).toBe(0)
    expect(points).toBeGreaterThan(9000)
    // 100800 points, 78008 that d3 draws nothing of, 63946 told (62243 without the sides of the view).
    expect(unseen).toBe(process.platform === 'linux' ? 78054 : 78008)
    expect(told).toBeGreaterThanOrEqual(63900)
  })
  test('without frames: none wrong either, and more than half told', () => {
    const {unseen, told, wrong} = run(false)
    expect(wrong).toBe(0)
    // 78824 that d3 draws nothing of, 44206 told (38830 without the sides of the view).
    expect(unseen).toBe(process.platform === 'linux' ? 78812 : 78824)
    expect(told).toBeGreaterThanOrEqual(44100)
  })
  test('a plane, a view that cannot be told and a position that is not finite: true', () => {
    const plane = geoIdentity()
    expect(pointInView(plane as import('d3-geo').GeoProjection)([500, 500])).toBe(true)
    const own = geoEquirectangular().clipExtent([[0, 0], [10, 10]])
    own.preclip(own.preclip())
    expect(pointInView(own)([150, 0])).toBe(true)
    const globe = geoOrthographic().rotate([0, 0]).clipExtent([[0, 0], [500, 500]])
    for (const make of Object.values(MAKERS)) for (const scale of [100, 1000, 10000]) {
      const inView = pointInView(make().rotate([30, 20]).scale(scale).translate([300, 200]).clipExtent([[0, 0], [600, 400]]))
      for (const at of [[NaN, 0], [0, NaN], [Infinity, 0], [0, -Infinity], [NaN, NaN]]) expect(inView(at)).toBe(true)
    }
    expect(pointInView(globe)([180, 0])).toBe(false)
    expect(pointInView(globe)([0, 0])).toBe(true)
  })
})
