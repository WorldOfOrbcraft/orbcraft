// Area and perimeter of polygons with geodesic edges on an ellipsoid of revolution (0.49), on Karney's geodesics
// (`Ellipsoid`, C. F. F. Karney, "Algorithms for geodesics", J. Geodesy 87 (2013) 43-55, sect. 6): the area is the sum
// of the edges' S12 (`Ellipsoid.ringArea`, accurate to round-off) and the perimeter the sum of the edges' lengths, with
// both of GeographicLib's conventions for the sign of a ring.
import type {LonLat} from '../core/types'
import type {Ellipsoid} from './ellipsoid'

/** What `geodesicRingMeasure` gives. Square metres and metres. */
export interface GeodesicRingMeasure {
  /** Vertices taken (a closing vertex equal to the first is not counted). */
  vertices: number
  /** The length of the closed ring of geodesics. */
  perimeter: number
  /**
   * The area on the right of the ring, as d3 and `Ellipsoid.ringArea` take it: a small ring traversed clockwise (seen
   * from outside, north up) gives its inside; the same ring anticlockwise gives the rest of the ellipsoid. In [0, total).
   */
  rightArea: number
  /**
   * GeographicLib's signed area (`PolygonArea.Compute(reverse = false, sign = true)`): positive for a ring traversed
   * anticlockwise, negative clockwise, in (−total/2, total/2]. Its magnitude is the area of the smaller side.
   */
  signedArea: number
  /** The area of the smaller side, |signedArea|. */
  area: number
  /** The surface area of the ellipsoid, 4π c². */
  total: number
}

/** Positions of a ring without a closing vertex equal to the first. */
function open(ring: readonly LonLat[]): readonly LonLat[] {
  const n = ring.length
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, n - 1) : ring
}

/** The length in metres of the closed ring of geodesics through the positions (Neumaier's sum of the edges). */
export function geodesicRingPerimeter(ellipsoid: Ellipsoid, ring: readonly LonLat[]): number {
  const points = open(ring), n = points.length
  if (n < 2) return 0
  let sum = 0, c = 0
  for (let i = 0; i < n; i++) {
    const d = ellipsoid.inverse(points[i], points[(i + 1) % n]).distance, t = sum + d
    c += Math.abs(sum) >= Math.abs(d) ? (sum - t) + d : (d - t) + sum
    sum = t
  }
  return sum + c
}

/**
 * Area and perimeter of one ring of geodesics, accurate to round-off (Karney 2013): GeographicLib's Planimeter gives
 * the same numbers. Rings may cross the antimeridian and enclose a pole. The input is not changed.
 */
export function geodesicRingMeasure(ellipsoid: Ellipsoid, ring: readonly LonLat[]): GeodesicRingMeasure {
  const points = open(ring), total = 4 * Math.PI * ellipsoid.c2
  if (points.length < 3) return {vertices: points.length, perimeter: geodesicRingPerimeter(ellipsoid, points), rightArea: 0, signedArea: 0, area: 0, total}
  const rightArea = ellipsoid.ringArea(points)
  // The left of a ring is its anticlockwise side: GeographicLib's sign is the area on the left, reduced into (−A/2, A/2].
  let signed = rightArea === 0 ? 0 : total - rightArea
  if (signed > total / 2) signed -= total
  return {vertices: points.length, perimeter: geodesicRingPerimeter(ellipsoid, points), rightArea, signedArea: signed, area: Math.abs(signed), total}
}

/**
 * The perimeter in metres of polygons with geodesic edges: the lengths of all their rings, holes included (Polygon,
 * MultiPolygon or a Feature of one). Their area is `geodesicPolygonArea` of `./ellipsoid`.
 */
export function geodesicPolygonPerimeter(ellipsoid: Ellipsoid, object: GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>): number {
  const geometry = object.type === 'Feature' ? object.geometry : object
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let length = 0
  for (const rings of polygons) for (const ring of rings) length += geodesicRingPerimeter(ellipsoid, ring as LonLat[])
  return length
}
