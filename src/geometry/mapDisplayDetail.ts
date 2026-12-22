// Extracted from evo/src/utils/mapDisplayDetail.ts; provenance in docs/extraction.json.
import type { GeoPermissibleObjects } from 'd3-geo'
import { geoArea } from 'd3-geo'
import type { GeoJsonObject, FeatureCollection, Feature, Geometry, Position } from '../core/geojson'
import { keptPoints, maskOfWeights, sphericalDouglasPeuckerWeights } from './simplify'

const cache = new WeakMap<GeoPermissibleObjects, Map<number, GeoPermissibleObjects>>()

const isSmall = (ring: Position[]) => geoArea({ type: 'Polygon', coordinates: [ring] }) <= 2 * Math.PI
const ringWeights = new WeakMap<Position[], Float64Array>()
// A source ring's spherical area is the same at every zoom level.
const smallRings = new WeakMap<Position[], boolean>()
function smallRing(ring: Position[]): boolean {
  let small = smallRings.get(ring)
  if (small === undefined) smallRings.set(ring, small = isSmall(ring))
  return small
}

// Douglas–Peucker in geographic degrees, conservatively weighted at the equator. Since 0.28 a point is measured from
// the great-circle arc d3 draws in its place (`sphericalDouglasPeuckerWeights`), not from the planar chord in degrees:
// a parallel no longer collapses to a great circle bowing to the pole, nor a line of more than 180° of longitude to its
// two ends, which d3 joins the short way round across the antimeridian (docs/geometry-028.md).
// Keep seam vertices: simplifying across an antimeridian split changes topology.
function line(points: Position[], tolerance: number): Position[] {
  if (points.length <= 4) return points
  // The Douglas–Peucker weights of a source ring serve every zoom level: each level only thresholds them.
  let weights = ringWeights.get(points)
  if (!weights) ringWeights.set(points, weights = sphericalDouglasPeuckerWeights(points, {keep: i => Math.abs(points[i][0]) >= 179.999}))
  const result = keptPoints(points, maskOfWeights(weights, tolerance))
  if (result === points) return points
  const closed = points[0][0] === points.at(-1)![0] && points[0][1] === points.at(-1)![1]
  if (result.length < (closed ? 4 : 2)) return points
  if (closed) {
    // Planar simplification can flip a narrow spherical ring. D3 then fills
    // the rest of the globe, covering every continent during the drag.
    // Keep the source ring in that case, including the opposite winding of holes.
    if (smallRing(points) !== isSmall(result)) return points
  }
  return result
}

function geometry(source: Geometry, tolerance: number): Geometry {
  function polygon(rings: Position[][]): Position[][] {
    if (!rings.length) return rings
    let west = Infinity; let east = -Infinity; let south = Infinity; let north = -Infinity
    const outer = rings[0]
    for (let i = 0; i < outer.length; i++) { const lon = outer[i][0], lat = outer[i][1]; west = Math.min(west, lon); east = Math.max(east, lon); south = Math.min(south, lat); north = Math.max(north, lat) }
    // Subpixel islands reappear at rest or on zoom; never remove individual holes.
    if (east - west < tolerance && north - south < tolerance) return []
    return rings.map((ring) => line(ring, tolerance))
  }
  switch (source.type) {
    case 'LineString': return { ...source, coordinates: line(source.coordinates, tolerance) }
    case 'MultiLineString': return { ...source, coordinates: source.coordinates.map((ring) => line(ring, tolerance)) }
    case 'Polygon': return { ...source, coordinates: polygon(source.coordinates) }
    case 'MultiPolygon': return { ...source, coordinates: source.coordinates.map(polygon).filter((rings) => rings.length) }
    case 'GeometryCollection': return { ...source, geometries: source.geometries.map((item) => geometry(item, tolerance)) }
    default: return source
  }
}

/** Cached display geometry only; full source detail returns when interaction ends. */
export function mapDisplayDetail(source: Geometry, zoom: number): Geometry
export function mapDisplayDetail(source: GeoPermissibleObjects, zoom: number): GeoPermissibleObjects
export function mapDisplayDetail(source: GeoPermissibleObjects, zoom: number): GeoPermissibleObjects {
  const level = Math.ceil(zoom)
  const entries = cache.get(source) ?? new Map<number, GeoPermissibleObjects>()
  const existing = entries.get(level)
  if (existing) return existing
  const tolerance = 360 / (256 * 2 ** level)
  function simplify(item: GeoJsonObject): GeoPermissibleObjects {
    if (item.type === 'FeatureCollection') {
      const collection = item as FeatureCollection
      return { ...collection, features: collection.features.map((feature) => ({ ...feature, geometry: feature.geometry && geometry(feature.geometry, tolerance) })) }
    }
    if (item.type === 'Feature') {
      const feature = item as Feature
      return { ...feature, geometry: feature.geometry && geometry(feature.geometry, tolerance) }
    }
    return geometry(item as Geometry, tolerance)
  }
  const result = source.type === 'Sphere' ? source : simplify(source as GeoJsonObject)
  entries.set(level, result)
  cache.set(source, entries)
  return result
}
