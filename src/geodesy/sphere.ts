import {geoArea, geoBounds, geoCentroid, geoCircle, geoContains, geoLength} from 'd3-geo'
import type {GeoPermissibleObjects} from 'd3-geo'
import type {LonLat} from '../core/types'
import {DEG, RAD, wrapLongitude as wrapLongitudeCore} from '../core/angles'
import {centralAngle, cross3, destinationByAngle, initialBearing, interpolateGreatCircle, length3, toUnitVector, type Vec3} from '../core/sphereMath'
import {windPolygonForD3, type PolarCap} from './sphereWinding'

// Geodesy on a sphere of an explicit radius. Positions are [longitude, latitude] in degrees, east and north positive;
// bearings are degrees clockwise from north in [0, 360); distances, radii and areas are metres and square metres.

const rad = RAD, deg = DEG
const vec = (p:LonLat):Vec3 => toUnitVector(p)
const cross = cross3, norm = length3
/**
 * A longitude in [-180, 180] that keeps its sign on the antimeridian (180 stays 180, -180 stays -180): an alias of
 * `wrapLongitude(lon, 'east')` from the main entry, kept under this name for `./geodesy` importers. Deprecated in
 * 0.23.0 (the main entry's `wrapLongitude` without the second argument wraps 180 to -180); removal planned for 0.25.0.
 * @deprecated Use `wrapLongitude(lon, 'east')` from `@dajiaohuang/orbcraft`.
 */
export const wrapLongitude = (lon:number) => wrapLongitudeCore(lon, 'east')
const bearing360 = (b:number) => (b % 360 + 360) % 360
const checkRadius = (radius:number) => {
  if (!(radius > 0) || !Number.isFinite(radius)) throw new RangeError('The radius of the sphere must be a positive number of metres')
}

// The angle-only great-circle functions live in core/sphereMath since 0.23.0 and stay exported from here.
export {centralAngle, initialBearing, interpolateGreatCircle}
/** The great-circle distance in metres between two positions on a sphere of the given radius. */
export function sphereDistance(a:LonLat, b:LonLat, radius:number) {
  checkRadius(radius)
  return centralAngle(a, b) * radius
}
/** The bearing in which the great circle from a arrives at b. */
export function finalBearing(a:LonLat, b:LonLat) {
  return bearing360(initialBearing(b, a) + 180)
}
/** The position reached from start along the great circle of the given initial bearing after the given distance. */
export function sphereDestination(start:LonLat, bearing:number, distance:number, radius:number):LonLat {
  checkRadius(radius)
  return destinationByAngle(start, bearing, distance / radius, 'east')
}
/**
 * The latitude at which the great circle through a and b crosses the meridian of the given longitude (on the half
 * of the meridian at that longitude, not its opposite). Null when the circle is that meridian or a and b coincide
 * or are antipodal (no single circle).
 */
export function greatCircleLatitudeAt(a:LonLat, b:LonLat, longitude:number):number|null {
  const n = cross(vec(a), vec(b)), l = longitude * rad
  const m:Vec3 = [-Math.sin(l), Math.cos(l), 0], d = cross(n, m), size = norm(d)
  if (size < 1e-12 * norm(n) || norm(n) < 1e-15) return null
  const toward = d[0] * Math.cos(l) + d[1] * Math.sin(l)
  const k = toward < 0 ? -1 : 1
  return Math.atan2(k * d[2], Math.abs(toward)) * deg
}
/**
 * The longitudes in [-180, 180] at which the great circle through a and b crosses the parallel of the given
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

/** Options of `windForSphere` (0.24.0). */
export interface WindForSphereOptions {
  /**
   * How a lone ring round the pole axis is read (two such rings in one polygon always bound the band between them):
   * `'nearer'` (default) the cap round the nearer pole, `'north'` or `'south'` the cap round that pole whichever way
   * the ring runs and however far it reaches (serina: "the region round the south pole, out to this edge").
   */
  polar?: PolarCap
}
/**
 * The object with every polygon wound for d3 on the sphere by its figure on the longitude/latitude plane, whichever
 * way its rings run (#103): the first ring of a polygon is its outline and the others its holes. A ring that winds
 * round the pole axis bounds the cap round the nearer pole (or the pole `options.polar` names), and two such rings in
 * one polygon the band between them.
 * This is how partitions, regions and RFC 7946 GeoJSON (outlines anticlockwise) are meant, so
 * `sphereArea(windForSphere(region.geometry), radius)` and `sphereCentroid(windForSphere(…))` measure them whichever
 * way they were written; a polygon meant to cover more than its planar figure (more than a hemisphere round a point)
 * must keep d3's orientation and not go through this. Features, collections and multi-polygons are walked; objects
 * that need no change are returned as they are, and the input is never changed.
 */
export function windForSphere<T extends GeoPermissibleObjects>(object:T, options:WindForSphereOptions = {}):T {
  const polar = options.polar ?? 'nearer'
  const wind = <U extends GeoPermissibleObjects>(item: U): U => windForSphere(item, options)
  const o = object
  let next = o
  const list = <U>(items: U[], each: (item: U) => U) => {
    const out = items.map(each)
    return out.some((item, i) => item !== items[i]) ? out : items
  }
  switch (o?.type) {
    case 'FeatureCollection': {
      if (!('features' in o)) break
      const features = list(o.features, wind); if (features !== o.features) next = {...o, features}; break}
    case 'Feature': {
      if (!('geometry' in o)) break
      const geometry = o.geometry && wind(o.geometry); if (geometry !== o.geometry) next = {...o, geometry}; break}
    case 'GeometryCollection': {
      if (!('geometries' in o)) break
      const geometries = list(o.geometries, wind); if (geometries !== o.geometries) next = {...o, geometries}; break}
    case 'Polygon': {
      if (!('coordinates' in o)) break
      const coordinates = windPolygonForD3(o.coordinates, false, polar); if (coordinates !== o.coordinates) next = {...o, coordinates}; break}
    case 'MultiPolygon': {
      if (!('coordinates' in o)) break
      const coordinates = list(o.coordinates, p => windPolygonForD3(p, false, polar)); if (coordinates !== o.coordinates) next = {...o, coordinates}}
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
