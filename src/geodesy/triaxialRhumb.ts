import type {LonLat} from '../core/types'
import {rhumbBearing, rhumbDistance} from './sphere'
import {aim, along, check, frameAt, hit, type TriaxialBody, type Vec} from './triaxial'
import {RAD as rad} from '../core/angles'

// Rhumb lines (loxodromes) on a triaxial ellipsoid, in its coordinates. Since 0.15.9 (#44).
//
// Definition. A rhumb line crosses every meridian of the body's coordinates at the same angle: its direction is
// everywhere the azimuth α, measured clockwise from north (the direction in which latitude grows along the meridian)
// in the tangent plane, as `triaxialGeodesicDirect` measures azimuths. On an ellipsoid of revolution this is the
// ordinary loxodrome. On a triaxial body it is still well defined, but it is not what it is on a sphere: the parallels
// are not at right angles to the meridians in general, so the curve of azimuth 90° is not a parallel but the
// orthogonal trajectory of the meridians; no map draws every rhumb line straight (there is no conformal map with
// straight meridians and parallels); and the curve depends on the kind of latitude (planetocentric meridians are
// plane sections through the axis, planetographic ones are not). For a line drawn straight on a map of the body's
// coordinates, `rhumbRoute` of /guides on the longitudes and latitudes is the substitute; for the shortest path, the
// geodesic.
//
// Method. The direction field u(p) = cos α N(p) + sin α E(p) is integrated by classical fourth-order Runge-Kutta in
// steps of at most 1/1024 of the least radius, every stage put back on the surface along its ray; near a pole the
// steps shrink with the distance from the axis, since a rhumb line that is not along a parallel winds into the pole in
// a finite length, where it stops. The inverse problem is Newton's method on the azimuth and the length, from the
// sphere's rhumb line on the body's coordinates, as `triaxialGeodesicInverse` aims its geodesics.


/** The rhumb line from x0 at azimuth z (radians) for a length: its end and direction, and whether it reached a pole. */
function trace(body: TriaxialBody, x0: Vec, z: number, length: number): {x: Vec; v: Vec; pole: boolean} {
  const D: Vec = [1 / body.a ** 2, 1 / body.b ** 2, 1 / body.c ** 2], least = Math.min(body.a, body.b, body.c)
  const onSurface = (p: Vec): Vec => {const k = 1 / Math.sqrt(D[0] * p[0] * p[0] + D[1] * p[1] * p[1] + D[2] * p[2] * p[2]); return [p[0] * k, p[1] * k, p[2] * k]}
  const field = (p: Vec): Vec => along(frameAt(body, body.position(p)), z)
  const go = (p: Vec, w: Vec, k: number) => onSurface([p[0] + w[0] * k, p[1] + w[1] * k, p[2] + w[2] * k])
  const sign = Math.sign(length), total = Math.abs(length), most = least / 1024
  let x = x0, t = 0, v = field(x0)
  while (t < total) {
    // Within a quarter of the distance from the axis: the line winds round the pole once per such distance.
    const axis = Math.hypot(x[0], x[1])
    if (axis < 1e-9 * least) return {x: onSurface([0, 0, Math.sign(x[2])]), v, pole: true}
    const h = sign * Math.min(most, total - t, axis / 4)
    const k1 = field(x), k2 = field(go(x, k1, h / 2)), k3 = field(go(x, k2, h / 2)), k4 = field(go(x, k3, h))
    x = onSurface([0, 1, 2].map(i => x[i] + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])) as Vec)
    t += Math.abs(h)
    v = field(x)
  }
  // v is d x / d length, the length signed.
  return {x, v, pole: false}
}

/**
 * The position reached along the rhumb line of the given azimuth (degrees clockwise from north) from a start after a
 * distance in metres (negative runs backwards), on a triaxial ellipsoid from `triaxialEllipsoid`. A line that reaches
 * a pole first stops there, as `rhumbDestination` does on a sphere. The start must not be a pole.
 */
export function triaxialRhumbDestination(body: TriaxialBody, start: LonLat, azimuth: number, distance: number): LonLat {
  check(body, start, 'start')
  if (!Number.isFinite(azimuth) || !Number.isFinite(distance)) throw new RangeError('The azimuth and the distance must be finite numbers')
  const end = trace(body, body.surfacePoint(start), azimuth * rad, distance)
  return end.pole ? [start[0], end.x[2] > 0 ? 90 : -90] : body.position(end.x)
}

/** The rhumb line between two positions. */
export interface TriaxialRhumb {
  /** Its length in metres. */
  distance: number
  /** Its constant azimuth, degrees clockwise from north, in [0, 360). */
  azimuth: number
}
/**
 * The rhumb line from a to b on a triaxial ellipsoid from `triaxialEllipsoid`, the one that starts from the sphere's
 * rhumb line between the same coordinates (the shorter way round in longitude) and is carried to the body by Newton's
 * method: its length and its azimuth. Its end lies within a micrometre of b (1e-12 of the longest radius on a smaller
 * body). Null where Newton's method does not converge. Neither point may be a pole.
 */
export function triaxialRhumbInverse(body: TriaxialBody, a: LonLat, b: LonLat): TriaxialRhumb | null {
  check(body, a, 'a'); check(body, b, 'b')
  const pa = body.surfacePoint(a), pb = body.surfacePoint(b)
  if (pa[0] === pb[0] && pa[1] === pb[1] && pa[2] === pb[2]) return {distance: 0, azimuth: 0}
  const mean = Math.cbrt(body.a * body.b * body.c)
  const shot = aim((z, s) => {const e = trace(body, pa, z, s); return {x: e.x, v: e.v}}, pb, rhumbBearing(a, b) * rad, rhumbDistance(a, b, mean), hit(body))
  if (!shot) return null
  const azimuth = ((shot.z / rad) % 360 + 360) % 360
  return {distance: shot.distance, azimuth: azimuth === 360 ? 0 : azimuth}
}
