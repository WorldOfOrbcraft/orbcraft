import type {LonLat} from '../core/types'
import {greatCircleInterpolator} from '../core/sphereMath'
import {centralAngle, greatCircleLatitudeAt} from '../geodesy/sphere'
import {nearestLongitude, RAD as rad, wrapLongitude} from '../core/angles'


/** Options of a route: the greatest spacing of its positions in degrees of arc (default 1). */
export interface RouteOptions {precision?:number}

/**
 * Cut a line given with unwrapped longitudes (consecutive ones less than 180 apart) where it crosses the
 * antimeridian, putting the crossing in both parts (at 180 on one side and -180 on the other). `latitudeAt`
 * gives the latitude of the crossing at an unwrapped longitude between two positions.
 */
function splitAtAntimeridian(points:LonLat[], latitudeAt:(p:LonLat, q:LonLat, lon:number) => number):GeoJSON.MultiLineString {
  const parts:LonLat[][] = []
  let part:LonLat[] = []
  const shift = (lon:number) => Math.round(lon / 360) * 360
  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (i > 0) {
      const q = points[i - 1], kq = shift(q[0]), kp = shift(p[0])
      if (kq !== kp) {
        const edge = p[0] > q[0] ? kq + 180 : kq - 180, lat = latitudeAt(q, p, edge)
        part.push([edge - kq, lat])
        parts.push(part)
        part = [[edge - kp, lat]]
      }
    }
    part.push([p[0] - shift(p[0]), p[1]])
  }
  parts.push(part)
  return {type: 'MultiLineString', coordinates: parts.filter(line => line.length > 1 && !(line.length === 2 && line[0][0] === line[1][0] && line[0][1] === line[1][1]))}
}
function unwrap(points:LonLat[]) {
  for (let i = 1; i < points.length; i++) {
    points[i] = [nearestLongitude(points[i][0], points[i - 1][0]), points[i][1]]
  }
  return points
}

const antipodalAngle = (degrees: number) => 180 - degrees < 1e-9

/** Whether this route needs an intermediate point to choose between half circles. */
export function isAntipodalRoute(a: readonly number[], b: readonly number[]): boolean {
  return antipodalAngle(centralAngle(a, b) / rad)
}

function sampleGreatCircle(a: LonLat, b: LonLat, segments: number): LonLat[] {
  const points: LonLat[] = [[a[0], a[1]]]
  if (segments > 1) {
    const at = greatCircleInterpolator(a, b)
    for (let i = 1; i < segments; i++) points.push(at(i / segments))
  }
  points.push([b[0], b[1]])
  return points
}

/**
 * The shorter great-circle arc from a to b as GeoJSON, split where it crosses the antimeridian so that it draws
 * right as plain lon/lat (d3 joins positions along great circles itself and needs no split; MapLibre and canvas
 * code in equirectangular coordinates do). Antipodal ends have no single arc: the result is empty.
 */
export function greatCircleRoute(a:LonLat, b:LonLat, options:RouteOptions = {}):GeoJSON.MultiLineString {
  const angle = centralAngle(a, b) / rad, n = Math.max(1, Math.ceil(angle / (options.precision ?? 1)))
  if (antipodalAngle(angle)) return {type: 'MultiLineString', coordinates: []}
  const points = sampleGreatCircle(a, b, n)
  return splitAtAntimeridian(unwrap(points), (_p, _q, lon) => greatCircleLatitudeAt(a, b, lon) ?? _p[1])
}

const maxLinePositions = 1_000_000
const samePosition = (a: LonLat, b: LonLat) => a[0] === b[0] && a[1] === b[1]

/** Split a short leg before sampling, where longitude is discontinuous at a seam or pole. */
function greatCircleLegs(a: LonLat, b: LonLat): readonly (readonly [LonLat, LonLat])[] {
  if (Math.abs(a[1]) === 90) return [[[b[0], a[1]], b]]
  if (Math.abs(b[1]) === 90) return [[a, [a[0], b[1]]]]
  if (Math.abs(b[0] - a[0]) === 180) {
    const pole = a[1] + b[1] > 0 ? 90 : -90
    return [[a, [a[0], pole]], [[b[0], pole], b]]
  }
  // At a listed seam endpoint, use the sign of the side occupied by the rest of the leg.
  if (Math.abs(a[0]) === 180 && Math.abs(b[0]) === 180) return [[a, [a[0], b[1]]]]
  if (Math.abs(a[0]) === 180) return [[[b[0] < 0 ? -180 : 180, a[1]], b]]
  if (Math.abs(b[0]) === 180) return [[a, [a[0] < 0 ? -180 : 180, b[1]]]]
  if (Math.abs(b[0] - a[0]) < 180) return [[a, b]]
  const edge = a[0] < 0 ? -180 : 180
  const latitude = greatCircleLatitudeAt(a, b, edge)
  if (latitude === null) throw new RangeError('Cannot locate the antimeridian crossing; add an intermediate point')
  return [[a, [edge, latitude]], [[-edge, latitude], b]]
}

/**
 * Short great-circle arcs through a sequence of source positions, with at most `precision` degrees between
 * samples (default 1). Split at the antimeridian and at poles where a leg changes meridian. An antipodal
 * pair needs an intermediate point. An entirely stationary route keeps two coincident positions.
 */
export function greatCircleLine(points: readonly LonLat[], options: RouteOptions = {}): GeoJSON.LineString | GeoJSON.MultiLineString {
  const precision = options.precision === undefined ? 1 : options.precision
  if (!Number.isFinite(precision) || precision <= 0) throw new RangeError('greatCircleLine precision must be positive and finite')
  if (points.length < 2) throw new RangeError('greatCircleLine requires at least two positions')

  function position(point: LonLat): LonLat {
    if (!Array.isArray(point) || point.length !== 2) throw new RangeError('greatCircleLine positions must be [longitude, latitude] pairs')
    const [lon, lat] = point
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) {
      throw new RangeError('greatCircleLine requires finite longitudes and latitudes from -90 to 90')
    }
    return [Math.abs(lon) > 180 ? wrapLongitude(lon, 'east') : lon, lat]
  }

  const parts: LonLat[][] = []
  let count = 0
  function append(a: LonLat, b: LonLat) {
    const angle = centralAngle(a, b)
    const steps = angle < 1e-15 ? 1 : Math.max(1, Math.ceil(angle / rad / precision))
    const last = parts.at(-1), connects = last !== undefined && samePosition(last[last.length - 1], a)
    count += steps + (connects ? 0 : 1)
    if (count > maxLinePositions) throw new RangeError(`greatCircleLine is limited to ${maxLinePositions} output positions; increase precision`)
    const sampled = sampleGreatCircle(a, b, steps)
    const lo = Math.min(a[0], b[0]), hi = Math.max(a[0], b[0]), middle = (lo + hi) / 2
    // Round-off at ±180 can wrap an interior point to the other side of this already-cut leg.
    for (let i = 1; i < sampled.length - 1; i++) {
      sampled[i][0] = Math.min(hi, Math.max(lo, nearestLongitude(sampled[i][0], middle)))
    }
    if (connects) for (let i = 1; i < sampled.length; i++) last.push(sampled[i])
    else parts.push(sampled)
  }

  const first = position(points[0])
  let a = first
  for (let i = 1; i < points.length; i++) {
    const b = position(points[i]), angle = centralAngle(a, b)
    if (antipodalAngle(angle / rad)) throw new RangeError(`Antipodal route positions ${i - 1} and ${i}; add an intermediate point`)
    // A pole or a seam may have more than one equivalent longitude in the source.
    if (angle >= 1e-15) for (const [start, end] of greatCircleLegs(a, b)) append(start, end)
    a = b
  }
  if (!parts.length) return {type: 'LineString', coordinates: [first, [...first]]}
  return parts.length === 1 ? {type: 'LineString', coordinates: parts[0]} : {type: 'MultiLineString', coordinates: parts}
}

const psi = (lat:number) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))
const latOf = (psiValue:number) => (2 * Math.atan(Math.exp(psiValue)) - Math.PI / 2) / rad
/**
 * The rhumb line (constant bearing) from a to b the shorter way round in longitude, split at the antimeridian like
 * greatCircleRoute. Positions are exact: longitude is linear in the isometric latitude along a rhumb line.
 */
export function rhumbRoute(a:LonLat, b:LonLat, options:RouteOptions = {}):GeoJSON.MultiLineString {
  let dl = (b[0] - a[0]) % 360
  if (dl > 180) dl -= 360
  else if (dl < -180) dl += 360
  const pole = Math.abs(a[1]) === 90 || Math.abs(b[1]) === 90
  const psi1 = psi(a[1]), psi2 = psi(b[1]), flat = Math.abs(b[1] - a[1]) < 1e-12
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(dl), Math.abs(b[1] - a[1])) / (options.precision ?? 1)))
  const at = (t:number):LonLat => pole ? [t < 1 ? a[0] : b[0], a[1] + (b[1] - a[1]) * t] : [a[0] + dl * t, flat ? a[1] : latOf(psi1 + (psi2 - psi1) * t)]
  const points:LonLat[] = []
  for (let i = 0; i <= n; i++) points.push(at(i / n))
  return splitAtAntimeridian(points, (_p, _q, lon) => at((lon - a[0]) / dl)[1])
}
