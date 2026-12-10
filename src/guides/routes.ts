import type {LonLat} from '../core/types'
import {centralAngle, greatCircleLatitudeAt, interpolateGreatCircle} from '../geodesy/sphere'

const rad = Math.PI / 180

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
    let lon = points[i][0]
    while (lon - points[i - 1][0] > 180) lon -= 360
    while (lon - points[i - 1][0] < -180) lon += 360
    points[i] = [lon, points[i][1]]
  }
  return points
}

/**
 * The shorter great-circle arc from a to b as GeoJSON, split where it crosses the antimeridian so that it draws
 * right as plain lon/lat (d3 joins positions along great circles itself and needs no split; MapLibre and canvas
 * code in equirectangular coordinates do). Antipodal ends have no single arc: the result is empty.
 */
export function greatCircleRoute(a:LonLat, b:LonLat, options:RouteOptions = {}):GeoJSON.MultiLineString {
  const angle = centralAngle(a, b) / rad, n = Math.max(1, Math.ceil(angle / (options.precision ?? 1)))
  if (180 - angle < 1e-9) return {type: 'MultiLineString', coordinates: []}
  const points:LonLat[] = [[a[0], a[1]]]
  for (let i = 1; i < n; i++) points.push(interpolateGreatCircle(a, b, i / n))
  points.push([b[0], b[1]])
  return splitAtAntimeridian(unwrap(points), (_p, _q, lon) => greatCircleLatitudeAt(a, b, lon) ?? _p[1])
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
