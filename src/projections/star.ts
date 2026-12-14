// Star maps: the whole northern hemisphere about the middle of the map, the southern one cut along meridians into
// points (Berghaus's star) or into the corners of a square (Peirce's and Gringorten's quincuncial maps). Each is d3-
// geo-projection's map with its turn of the sphere built in, so that the turned sphere is the frame of the cut: the
// north pole in the middle, the seams on meridians of the southern hemisphere (`lobeClip`), and the point or corner a
// southern point goes to picked by `lobeOf` rather than by the signs d3 computes (the same away from the seams, and
// the same as the clip on them). Camera `longitude`: the camera turns the globe about the pole and moves the middle
// along the meridian; the pole is in the middle of the viewport at latitude 90.
//
// Since 0.18.0 (docs/proj-0180.md).
import type {GeoRawProjection} from 'd3-geo'
import {RAD} from '../core/angles'

const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, TAU = 6.283185307179586, SQRT1_2 = Math.SQRT1_2

/**
 * `lobeOf` of `./lobes`, written again so that this module imports nothing of the package: a bundle can then copy it
 * into each star map loaded on demand (`copySharedChunks`), and a unit test holds the two equal.
 */
function lobeOf(seams: ArrayLike<number>, lambda: number): number {
  for (let i = 0; i < seams.length; i++) if (lambda <= seams[i]) return i
  return 0
}

/** d3-geo's turn of the sphere (rotateRadians: about the axis, then about y and x), in radians, with its inverse. */
function turn(dl: number, dp: number, dg: number) {
  const cp = Math.cos(dp), sp = Math.sin(dp), cg = Math.cos(dg), sg = Math.sin(dg)
  return {
    forward(lambda: number, phi: number): [number, number] {
      lambda += dl
      if (Math.abs(lambda) > PI) lambda -= Math.round(lambda / TAU) * TAU
      const c = Math.cos(phi), x = Math.cos(lambda) * c, y = Math.sin(lambda) * c, z = Math.sin(phi), k = z * cp + x * sp
      return [Math.atan2(y * cg - k * sg, x * cp - z * sp), Math.asin(Math.max(-1, Math.min(1, k * cg + y * sg)))]
    },
    invert(lambda: number, phi: number): [number, number] {
      const c = Math.cos(phi), x = Math.cos(lambda) * c, y = Math.sin(lambda) * c, z = Math.sin(phi), k = z * cg - y * sg
      let l = Math.atan2(y * cg + z * sg, x * cp + k * sp) - dl
      if (Math.abs(l) > PI) l -= Math.round(l / TAU) * TAU
      return [l, Math.asin(Math.max(-1, Math.min(1, k * cp - x * sp)))]
    },
  }
}

/**
 * The seams of the quincuncial maps, on the sphere before d3's turn `rotate([-45, -90, 45])`: radians, none on the
 * camera's meridian. A new array at each call: the module holds no value a bundle could not copy.
 */
export function quincuncialSeams(): number[] {return [-3 * PI / 4, -PI / 4, PI / 4, 3 * PI / 4]}

/**
 * d3-geo-projection 4.0's quincuncial map of a raw projection of a hemisphere (quincuncial/index.js) on the sphere
 * turned by its `rotate([-45, -90, 45])`, the southern corner picked by `lobeOf(quincuncialSeams())`; the inverse is d3's.
 */
export function quincuncialStar(project: GeoRawProjection): GeoRawProjection {
  const seams = quincuncialSeams(), t = turn(-45 * RAD, -90 * RAD, 45 * RAD), dx = project(HALF_PI, 0)[0] - project(-HALF_PI, 0)[0], d = dx * SQRT1_2
  // The signs of x and y, before the corner is folded out, of each southern lobe: d3's at its middle.
  let signs: Int8Array | null = null
  const raw = (lambda: number, phi: number): [number, number] => {
    const [l, p] = t.forward(lambda, phi), front = phi >= 0
    // The equator turns to |l| = π/2 up to rounding; a northern point is kept on the projected hemisphere.
    const q = project(front ? Math.max(-HALF_PI, Math.min(HALF_PI, l)) : l > 0 ? l - PI : l + PI, p), x = (q[0] - q[1]) * SQRT1_2, y = (q[0] + q[1]) * SQRT1_2
    if (front) return [x, y]
    if (!signs) {
      signs = new Int8Array(8)
      for (let i = 0; i < 4; i++) {
        const a = seams[(i + 3) % 4], b = seams[i], [cl, cp] = t.forward(a + ((b - a + TAU) % TAU) / 2, -PI / 4)
        const r = project(cl > 0 ? cl - PI : cl + PI, cp), rx = (r[0] - r[1]) * SQRT1_2, ry = (r[0] + r[1]) * SQRT1_2
        signs[2 * i] = rx > 0 ? 1 : -1; signs[2 * i + 1] = ry > 0 ? 1 : -1
      }
    }
    const cell = lobeOf(seams, lambda), sx = signs[2 * cell], sy = signs[2 * cell + 1], s = sx > 0 !== sy > 0 ? -1 : 1
    return [s * x - sy * d, s * y - sx * d]
  }
  const invert = project.invert
  if (invert) raw.invert = (x0: number, y0: number): [number, number] => {
    let x = (x0 + y0) * SQRT1_2, y = (y0 - x0) * SQRT1_2
    const inner = Math.abs(x) < 0.5 * dx && Math.abs(y) < 0.5 * dx
    if (!inner) {
      const s = x > 0 !== y > 0 ? -1 : 1, x1 = -s * x0 + (y > 0 ? 1 : -1) * d, y1 = -s * y0 + (x > 0 ? 1 : -1) * d
      x = (-x1 - y1) * SQRT1_2; y = (x1 - y1) * SQRT1_2
    }
    const p = invert(x, y)
    if (!inner) p[0] += x > 0 ? PI : -PI
    return t.invert(p[0], p[1])
  }
  return raw as GeoRawProjection
}

/**
 * The seams of Berghaus's star of five points, on the sphere before the turn `rotate([36, -90])`: radians, none on the
 * camera's meridian. A new array at each call.
 */
export function berghausSeams(): number[] {return [-108 * RAD, -36 * RAD, 36 * RAD, 108 * RAD, PI]}

/**
 * d3-geo-projection 4.0's Berghaus star of five points (berghaus.js) on the sphere turned by `rotate([36, -90])`: the
 * azimuthal equidistant map of the northern hemisphere, and each southern lobe folded into its point, picked by
 * `lobeOf(berghausSeams())`. `project` is d3-geo's azimuthal equidistant raw projection, `star` d3-geo-projection's
 * `geoBerghausRaw(5)`, whose inverse is taken.
 */
export function berghausStar(project: GeoRawProjection, star: GeoRawProjection): GeoRawProjection {
  const seams = berghausSeams(), t = turn(36 * RAD, -90 * RAD, 0), k = TAU / 5
  let centres: Float64Array | null = null
  const raw = (lambda: number, phi: number): [number, number] => {
    const [l, p] = t.forward(lambda, phi)
    if (phi >= 0) return project(l, p)
    // South of the equator the distance from the middle is π/2 − φ, the azimuth that of the turned point: d3's azimuthal
    // equidistant map, which loses its digits within 10⁻⁶° of the south pole (d3's star throws such points 10⁷ away).
    const r = HALF_PI - phi
    // The middle of each point: d3's, at the middle of the lobe.
    if (!centres) {
      centres = new Float64Array(5)
      for (let i = 0; i < 5; i++) {
        const a = seams[(i + 4) % 5], b = seams[i], [cl, cp] = t.forward(a + ((b - a + TAU) % TAU) / 2, -PI / 4), r = project(cl, cp)
        centres[i] = k * Math.round((Math.atan2(r[1], r[0]) - HALF_PI) / k) + HALF_PI
      }
    }
    const theta0 = centres[lobeOf(seams, lambda)]
    let theta = Math.atan2(Math.sin(p), Math.cos(p) * Math.sin(l))
    const alpha = Math.atan2(Math.sin(theta -= theta0), 2 - Math.cos(theta))
    theta = theta0 + Math.asin(PI / r * Math.sin(alpha)) - alpha
    return [r * Math.cos(theta), r * Math.sin(theta)]
  }
  const invert = star.invert
  if (invert) raw.invert = (x: number, y: number): [number, number] => {
    const p = invert(x, y)
    return t.invert(p[0], p[1])
  }
  return raw as GeoRawProjection
}

