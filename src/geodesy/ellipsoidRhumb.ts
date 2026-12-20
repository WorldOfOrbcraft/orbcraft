// Rhumb lines (loxodromes) on an ellipsoid of revolution (0.49): the line of constant bearing, straight on Mercator's
// map. Along it the isometric latitude ψ and the longitude λ are proportional (tan α = Δλ / Δψ) and the meridian distance
// is the length times cos α, so a rhumb line is the ratio ΔM / Δψ of two auxiliary latitudes (C. F. F. Karney, "The
// accuracy of rhumb lines", 2010/2014, arXiv:1102.1215; GeographicLib's Rhumb). M is the meridian arc of `./auxiliary`
// (Helmert's series to n⁶ with Newton's method for its inverse; within 10⁻⁶ m of Karney's geodesic meridian on WGS 84,
// tests/unit/geodesy-0490.spec.ts). Where the latitudes differ by less than 0.01 rad the ratio is taken by an 8-point
// Gauss–Legendre quadrature of ρ and ρ / (N cos φ) instead of a difference, which would lose the digits that cancel.
// Bearings are degrees clockwise from north in [0, 360), as `rhumbBearing` of `./sphere`; the sphere's functions are
// the case f = 0.
import {RAD, DEG, wrapLongitude} from '../core/angles'
import type {LonLat} from '../core/types'
import type {EllipsoidShape} from './ellipsoid'
import {auxiliary, isometricLatitude, meridianArc, meridianLatitude, meridianRadius, primeVerticalRadius, type Auxiliary} from './auxiliary'

/** The rhumb line between two positions: its length in metres and its constant bearing in degrees. */
export interface RhumbSolution {distance: number; bearing: number}

// Gauss–Legendre nodes and weights on [−1, 1], 8 points.
const GL_X = [-0.9602898564975363, -0.7966664774136267, -0.525532409916329, -0.1834346424956498, 0.1834346424956498, 0.525532409916329, 0.7966664774136267, 0.9602898564975363]
const GL_W = [0.1012285362903763, 0.2223810344533745, 0.3137066458778873, 0.362683783378362, 0.362683783378362, 0.3137066458778873, 0.2223810344533745, 0.1012285362903763]

/** The shorter way round in longitude, degrees in [-180, 180]. */
function lonDelta(from: number, to: number) {
  let d = (to - from) % 360
  if (d > 180) d -= 360
  else if (d < -180) d += 360
  return d
}

/** Rhumb lines on one ellipsoid. Construct once per body; the methods are pure. */
export class EllipsoidRhumb {
  readonly aux: Auxiliary
  /** The distance from the equator to a pole along a meridian, metres. */
  readonly quarterMeridian: number
  constructor(shape: EllipsoidShape) {
    this.aux = auxiliary(shape)
    this.quarterMeridian = this.aux.A * Math.PI / 2
  }
  /** ΔM / Δψ between two latitudes (radians), metres: the radius of the parallel where they are equal. */
  private ratio(p1: number, p2: number): number {
    const aux = this.aux
    if (p1 === p2) return primeVerticalRadius(aux, p1) * Math.cos(p1)
    if (Math.abs(p2 - p1) < 0.01 && Math.max(Math.abs(p1), Math.abs(p2)) < 1.55) {
      const mid = (p1 + p2) / 2, half = (p2 - p1) / 2
      let dm = 0, dpsi = 0
      for (let i = 0; i < 8; i++) {
        const phi = mid + half * GL_X[i], rho = meridianRadius(aux, phi)
        dm += GL_W[i] * rho; dpsi += GL_W[i] * rho / (primeVerticalRadius(aux, phi) * Math.cos(phi))
      }
      return dm / dpsi
    }
    return (meridianArc(aux, p2) - meridianArc(aux, p1)) / (isometricLatitude(aux, p2) - isometricLatitude(aux, p1))
  }
  /** The rhumb line from a to b that goes the shorter way round in longitude. */
  inverse(a: LonLat, b: LonLat): RhumbSolution {
    const aux = this.aux, p1 = a[1] * RAD, p2 = b[1] * RAD, dl = lonDelta(a[0], b[0]) * RAD
    const dpsi = isometricLatitude(aux, p2) - isometricLatitude(aux, p1)
    let bearing = Math.atan2(dl, dpsi) * DEG
    if (bearing < 0) bearing += 360
    // A pole at either end: the line runs along the meridian (its longitude is undefined at the pole).
    if (!Number.isFinite(dpsi)) return {distance: Math.abs(meridianArc(aux, p2) - meridianArc(aux, p1)), bearing: p2 > p1 ? 0 : 180}
    return {distance: this.ratio(p1, p2) * Math.hypot(dl, dpsi), bearing}
  }
  /** The length in metres of the rhumb line from a to b. */
  distance(a: LonLat, b: LonLat): number {return this.inverse(a, b).distance}
  /** The constant bearing in degrees of the rhumb line from a to b. */
  bearing(a: LonLat, b: LonLat): number {return this.inverse(a, b).bearing}
  /**
   * The position reached along the rhumb line of the given bearing (degrees) from start after the given distance
   * (metres). A line that would pass a pole stops at it, at the start's longitude, as `rhumbDestination` of `./sphere`.
   */
  direct(start: LonLat, bearing: number, distance: number): LonLat {
    const aux = this.aux, t = bearing * RAD, p1 = start[1] * RAD, m2 = meridianArc(aux, p1) + distance * Math.cos(t)
    if (Math.abs(m2) >= this.quarterMeridian) return [start[0], Math.sign(m2) * 90]
    const p2 = Math.abs(Math.cos(t)) < 1e-15 ? p1 : meridianLatitude(aux, m2)
    const dl = distance * Math.sin(t) / this.ratio(p1, p2)
    return [wrapLongitude(start[0] + dl * DEG, 'east'), p2 * DEG]
  }
  /**
   * The rhumb line from a to b as a LineString of `segments` equal steps (default: one per 100 km, at least 1), each
   * point on the line itself. The inputs are not changed.
   */
  line(a: LonLat, b: LonLat, segments?: number): GeoJSON.LineString {
    const {distance, bearing} = this.inverse(a, b), n = Math.max(1, Math.round(segments ?? Math.ceil(distance / 1e5)))
    const coordinates: LonLat[] = [[a[0], a[1]]]
    for (let i = 1; i < n; i++) coordinates.push(this.direct(a, bearing, distance * i / n))
    coordinates.push([b[0], b[1]])
    return {type: 'LineString', coordinates}
  }
}
