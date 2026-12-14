import {geoArea, geoBounds, geoCentroid, geoCircle, geoContains, geoLength} from 'd3-geo'
import type {GeoPermissibleObjects} from 'd3-geo'
import type {LonLat} from '../core/types'
import {windPolygonForD3} from './sphereWinding'

// Geodesy on a sphere of an explicit radius. Positions are [longitude, latitude] in degrees, east and north positive;
// bearings are degrees clockwise from north in [0, 360); distances, radii and areas are metres and square metres.

const rad = Math.PI / 180, deg = 180 / Math.PI
type Vec = [number, number, number]
const vec = ([lon, lat]:LonLat):Vec => {
  const l = lon * rad, p = lat * rad, c = Math.cos(p)
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(p)]
}
const cross = (a:Vec, b:Vec):Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a:Vec, b:Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = (a:Vec) => Math.hypot(a[0], a[1], a[2])
const lonLatOf = (v:Vec):LonLat => [Math.atan2(v[1], v[0]) * deg, Math.atan2(v[2], Math.hypot(v[0], v[1])) * deg]
/** A longitude in [-180, 180). */
export const wrapLongitude = (lon:number) => {
  const x = ((lon + 180) % 360 + 360) % 360 - 180
  return x === -180 && lon > 0 ? 180 : x
}
const bearing360 = (b:number) => (b % 360 + 360) % 360
const checkRadius = (radius:number) => {
  if (!(radius > 0) || !Number.isFinite(radius)) throw new RangeError('The radius of the sphere must be a positive number of metres')
}

/**
 * The angle at the centre of the sphere between two positions, in radians: atan2 of the cross and dot products of
 * their unit vectors (the form Vincenty gives for the sphere), which keeps full precision for points a millimetre
 * apart and for points a millimetre from antipodal, where the haversine or the law of cosines lose it.
 */
export function centralAngle(a:LonLat, b:LonLat) {
  const p1 = a[1] * rad, p2 = b[1] * rad, dl = (b[0] - a[0]) * rad
  const s1 = Math.sin(p1), c1 = Math.cos(p1), s2 = Math.sin(p2), c2 = Math.cos(p2), sl = Math.sin(dl), cl = Math.cos(dl)
  return Math.atan2(Math.hypot(c2 * sl, c1 * s2 - s1 * c2 * cl), s1 * s2 + c1 * c2 * cl)
}
/** The great-circle distance in metres between two positions on a sphere of the given radius. */
export function sphereDistance(a:LonLat, b:LonLat, radius:number) {
  checkRadius(radius)
  return centralAngle(a, b) * radius
}
/** The initial bearing of the great circle from a to b. Undefined (0) for coincident points; from a pole, 0 means along the meridian of b's longitude measured as d3 and Snyder do (from the pole's own longitude). */
export function initialBearing(a:LonLat, b:LonLat) {
  const p1 = a[1] * rad, p2 = b[1] * rad, dl = (b[0] - a[0]) * rad
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return bearing360(Math.atan2(y, x) * deg)
}
/** The bearing in which the great circle from a arrives at b. */
export function finalBearing(a:LonLat, b:LonLat) {
  return bearing360(initialBearing(b, a) + 180)
}
/** The position reached from start along the great circle of the given initial bearing after the given distance. */
export function sphereDestination(start:LonLat, bearing:number, distance:number, radius:number):LonLat {
  checkRadius(radius)
  const d = distance / radius, t = bearing * rad, p1 = start[1] * rad
  const sp = Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(t)
  const p2 = Math.asin(Math.max(-1, Math.min(1, sp)))
  const l = Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * sp)
  return [wrapLongitude(start[0] + l * deg), p2 * deg]
}
/**
 * The position at fraction t (0 at a, 1 at b; values outside [0, 1] extend the arc) of the shorter great-circle arc
 * from a to b. Antipodal points have no single arc: the result is NaN there.
 */
export function interpolateGreatCircle(a:LonLat, b:LonLat, t:number):LonLat {
  const va = vec(a), vb = vec(b), omega = Math.atan2(norm(cross(va, vb)), dot(va, vb))
  if (omega === 0) return [a[0], a[1]]
  const s = Math.sin(omega)
  if (s < 1e-15) return [NaN, NaN]
  const ka = Math.sin((1 - t) * omega) / s, kb = Math.sin(t * omega) / s
  return lonLatOf([ka * va[0] + kb * vb[0], ka * va[1] + kb * vb[1], ka * va[2] + kb * vb[2]])
}
/**
 * The latitude at which the great circle through a and b crosses the meridian of the given longitude (on the half
 * of the meridian at that longitude, not its opposite). Null when the circle is that meridian or a and b coincide
 * or are antipodal (no single circle).
 */
export function greatCircleLatitudeAt(a:LonLat, b:LonLat, longitude:number):number|null {
  const n = cross(vec(a), vec(b)), l = longitude * rad
  const m:Vec = [-Math.sin(l), Math.cos(l), 0], d = cross(n, m), size = norm(d)
  if (size < 1e-12 * norm(n) || norm(n) < 1e-15) return null
  const toward = d[0] * Math.cos(l) + d[1] * Math.sin(l)
  const k = toward < 0 ? -1 : 1
  return Math.atan2(k * d[2], Math.abs(toward)) * deg
}
/**
 * The longitudes in [-180, 180) at which the great circle through a and b crosses the parallel of the given
 * latitude: none, one (where the circle touches the parallel) or two. Null when the circle is undefined.
 */
export function greatCircleLongitudesAt(a:LonLat, b:LonLat, latitude:number):number[]|null {
  const n = cross(vec(a), vec(b)), size = norm(n)
  if (size < 1e-15) return null
  const p = latitude * rad, h = Math.hypot(n[0], n[1]) * Math.cos(p)
  if (h < 1e-15 * size) return Math.abs(Math.sin(p) * n[2]) < 1e-15 * size ? null : []
  const c = -n[2] * Math.sin(p) / h
  if (c > 1 || c < -1) return []
  const theta = Math.atan2(n[1], n[0]), spread = Math.acos(c)
  if (spread === 0) return [wrapLongitude(theta * deg)]
  return [wrapLongitude((theta - spread) * deg), wrapLongitude((theta + spread) * deg)]
}

// Rhumb lines (loxodromes): constant bearing, a straight line on a Mercator map.
const isometric = (lat:number) => Math.log(Math.tan(Math.PI / 4 + lat * rad / 2))
/** The shorter way round in longitude, in degrees: within [-180, 180]. */
const lonDelta = (from:number, to:number) => {
  let d = (to - from) % 360
  if (d > 180) d -= 360
  else if (d < -180) d += 360
  return d
}
/** dφ/dψ, with the limit cos φ where the rhumb line runs along a parallel. */
const stretch = (p1:number, p2:number) => {
  const dpsi = isometric(p2 * deg) - isometric(p1 * deg)
  return Math.abs(dpsi) > 1e-12 ? (p2 - p1) / dpsi : Math.cos(p1)
}
/** The length in metres of the rhumb line from a to b that goes the shorter way round in longitude. */
export function rhumbDistance(a:LonLat, b:LonLat, radius:number) {
  checkRadius(radius)
  const p1 = a[1] * rad, p2 = b[1] * rad, dl = lonDelta(a[0], b[0]) * rad
  return Math.hypot(p2 - p1, stretch(p1, p2) * dl) * radius
}
/** The constant bearing of the rhumb line from a to b that goes the shorter way round in longitude. */
export function rhumbBearing(a:LonLat, b:LonLat) {
  const dl = lonDelta(a[0], b[0]) * rad, dpsi = isometric(b[1]) - isometric(a[1])
  return bearing360(Math.atan2(dl, dpsi) * deg)
}
/** The position reached along the rhumb line of the given bearing from start after the given distance. Latitudes beyond a pole are clamped to it. */
export function rhumbDestination(start:LonLat, bearing:number, distance:number, radius:number):LonLat {
  checkRadius(radius)
  const d = distance / radius, t = bearing * rad, p1 = start[1] * rad
  const p2 = p1 + d * Math.cos(t)
  if (Math.abs(p2) >= Math.PI / 2) return [start[0], Math.sign(p2) * 90]
  const dpsi = isometric(p2 * deg) - isometric(start[1])
  const dl = Math.abs(p2 - p1) > 1e-12 ? dpsi * Math.tan(t) : d * Math.sin(t) / Math.cos(p1)
  return [wrapLongitude(start[0] + dl * deg), p2 * deg]
}

// Measures of GeoJSON on the sphere. d3-geo's spherical conventions hold: a polygon's exterior ring runs clockwise
// as seen from outside the sphere (looking down on the map with north up), its holes anticlockwise; a ring that
// runs the other way encloses the rest of the sphere. Rings may cross the antimeridian and enclose a pole.

/**
 * The object with every polygon wound for d3 on the sphere by its figure on the longitude/latitude plane, whichever
 * way its rings run (#103): the first ring of a polygon is its outline and the others its holes. A ring that winds
 * round the pole axis bounds the cap round the nearer pole, and two such rings in one polygon the band between them.
 * This is how partitions, regions and RFC 7946 GeoJSON (outlines anticlockwise) are meant, so
 * `sphereArea(windForSphere(region.geometry), radius)` and `sphereCentroid(windForSphere(…))` measure them whichever
 * way they were written; a polygon meant to cover more than its planar figure (more than a hemisphere round a point)
 * must keep d3's orientation and not go through this. Features, collections and multi-polygons are walked; objects
 * that need no change are returned as they are, and the input is never changed.
 */
export function windForSphere<T extends GeoPermissibleObjects>(object:T):T {
  const o = object
  let next = o
  const list = <U>(items: U[], wind: (item: U) => U) => {
    const out = items.map(wind)
    return out.some((item, i) => item !== items[i]) ? out : items
  }
  switch (o?.type) {
    case 'FeatureCollection': {
      if (!('features' in o)) break
      const features = list(o.features, windForSphere); if (features !== o.features) next = {...o, features}; break}
    case 'Feature': {
      if (!('geometry' in o)) break
      const geometry = o.geometry && windForSphere(o.geometry); if (geometry !== o.geometry) next = {...o, geometry}; break}
    case 'GeometryCollection': {
      if (!('geometries' in o)) break
      const geometries = list(o.geometries, windForSphere); if (geometries !== o.geometries) next = {...o, geometries}; break}
    case 'Polygon': {
      if (!('coordinates' in o)) break
      const coordinates = windPolygonForD3(o.coordinates); if (coordinates !== o.coordinates) next = {...o, coordinates}; break}
    case 'MultiPolygon': {
      if (!('coordinates' in o)) break
      const coordinates = list(o.coordinates, p => windPolygonForD3(p)); if (coordinates !== o.coordinates) next = {...o, coordinates}}
  }
  return next
}
/** The area in square metres of polygons in the object (d3 orientation: an anticlockwise ring is everything but its inside; see `windForSphere`). */
export function sphereArea(object:GeoPermissibleObjects, radius:number) {
  checkRadius(radius)
  return geoArea(object) * radius * radius
}
/**
 * The length in metres of the lines in the object (the perimeters of polygons included), along great circles.
 * d3's geoLength leaves out the closing edge of every ring of a polygon (it streams a ring without its last
 * position); since 0.15.9 it is added back, so a polygon measures its whole perimeter, as a closed LineString does.
 */
export function sphereLength(object:GeoPermissibleObjects, radius:number) {
  checkRadius(radius)
  let closing = 0
  const ring = (r:GeoJSON.Position[]) => {closing += geoLength({type: 'LineString', coordinates: r.slice(-2)})}
  const visit = (o: GeoPermissibleObjects | null): void => {
    switch (o?.type) {
      case 'FeatureCollection': if ('features' in o) o.features.forEach(visit); break
      case 'Feature': if ('geometry' in o) visit(o.geometry); break
      case 'GeometryCollection': if ('geometries' in o) o.geometries.forEach(visit); break
      case 'Polygon': if ('coordinates' in o) o.coordinates.forEach(ring); break
      case 'MultiPolygon': if ('coordinates' in o) o.coordinates.forEach((rings:GeoJSON.Position[][]) => rings.forEach(ring))
    }
  }
  visit(object)
  return (geoLength(object) + closing) * radius
}
/** Whether the position lies in the polygons of the object, with d3's orientation. */
export function sphereContains(object:GeoPermissibleObjects, point:LonLat) {
  return geoContains(object, point)
}
/** The centroid on the sphere of the object (the direction of its mean position over its surface, length or points, as d3 weighs them). */
export function sphereCentroid(object:GeoPermissibleObjects):LonLat {
  return geoCentroid(object) as LonLat
}
/**
 * The latitude-longitude box of the object as [[west, south], [east, north]]. Where the box crosses the antimeridian
 * west is greater than east; a box that holds every longitude runs from -180 to 180.
 */
export function sphereBounds(object:GeoPermissibleObjects):[LonLat, LonLat] {
  return geoBounds(object) as [LonLat, LonLat]
}
/**
 * The circle of the given radius in metres round a centre, as a GeoJSON polygon in d3's orientation (radii past a
 * quarter of the circumference give the larger cap, still correct for d3). steps is the number of edges (default 64).
 */
export function geodesicCircle(center:LonLat, radiusMetres:number, radius:number, options:{steps?:number} = {}):GeoJSON.Polygon {
  checkRadius(radius)
  const angle = radiusMetres / radius * deg, steps = Math.max(3, Math.round(options.steps ?? 64))
  return geoCircle().center(center).radius(angle).precision(360 / steps)() as GeoJSON.Polygon
}
