// Extracted from evo/src/utils/projectionGeometry.ts; provenance in docs/extraction.json.
import { windPolygonForD3 } from '../geodesy/sphereWinding'
import type { FeatureCollection, Geometry, Position } from '../core/geojson'

const cache = new WeakMap<FeatureCollection, FeatureCollection>()

// Coincident pole vertices on exactly opposite meridians are ambiguous to D3's spherical clipper (epsilon = 1e-6
// radians). Offset only exact seam/pole coordinates in this display copy by 0.0001 degrees, below display resolution.
const nudge = (point: Position): Position => Math.abs(point[0]) === 180 || Math.abs(point[1]) === 90
  ? [Math.max(-179.9999, Math.min(179.9999, point[0])), Math.max(-89.9999, Math.min(89.9999, point[1])), ...point.slice(2)]
  : point

// The bundled planar polygons have mixed winding; d3 reads the opposite winding as the spherical complement, which can
// fill an entire ocean. Since 0.23.0 rings are wound by the library's one rule (`windPolygonForD3`: the planar figure,
// a ring round a pole bounding the nearer cap), measured on the source ring before the nudge; until then each ring was
// turned to enclose less than a hemisphere by d3's `geoArea`, which read a hole by itself and a polar ring by chance.
function orientPolygon(polygon: Position[][]): Position[][] {
  return windPolygonForD3(polygon).map(ring => ring.map(nudge))
}

function orient(geometry: Geometry): Geometry {
  if (geometry.type === 'Polygon') return { ...geometry, coordinates: orientPolygon(geometry.coordinates) }
  if (geometry.type === 'MultiPolygon') return { ...geometry, coordinates: geometry.coordinates.map(orientPolygon) }
  return geometry
}

/** Display-only ring orientation. No source coordinates, records or bytes change. */
export function sphericalMapCollection(source: FeatureCollection): FeatureCollection {
  const existing = cache.get(source)
  if (existing) return existing
  const result: FeatureCollection = {
    type: 'FeatureCollection',
    features: source.features.map((feature) => ({ ...feature, geometry: orient(feature.geometry as Geometry) })),
  }
  cache.set(source, result)
  return result
}
