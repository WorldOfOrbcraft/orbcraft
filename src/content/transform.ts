import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import type {Region, RegionLayer} from './types'

/**
 * Moving a partition into another frame (#82): a plane partition onto its globe, a map onto
 * another map. A long straight edge (a map's neat-line, a long border) would become one long
 * great-circle arc on the sphere, or one chord in another plane, and cross its neighbours there;
 * so every edge is first cut into steps no longer than `maxSegment` (frame units of the source),
 * then every point goes through `transform`. The points added on an edge are computed from its
 * ends in an order that does not depend on the edge's direction (from the lesser end by x, then
 * y), so the two regions that share an edge get the same points, and the same transform makes
 * the same vertices of them: the partition stays seamless vertex for vertex. Source vertices
 * keep their place in the rings; nothing else changes (ids, names, holes, ring order).
 * Inputs are never modified.
 *
 * `transform` is any function of a point (`p => frameToParent(child, parent, p)` of
 * `/content/frames`, a d3 projection's `invert`, a site's own formula); a point it cannot place
 * (null, or not finite) is refused with a RangeError. A result on the sphere that crosses the
 * antimeridian is cut with `splitLayerAtAntimeridian` (`/content/antimeridian`) afterwards.
 */
export interface TransformRegionOptions {
  /**
   * Longest step of an edge before the transform, in frame units of the source. Left out (0.20.0, #164) or Infinity:
   * no points are added, every vertex is only moved (a layer that is dense already).
   */
  maxSegment?: number
  /** Layer fields to set on the result (`frame` of the target, a new `id`). */
  layer?: Partial<Omit<RegionLayer, 'regions'>>
}

/** An edge from a to b cut into steps no longer than `maxSegment`: the points between its ends, from a to b. */
export function densifyEdge(a: Position, b: Position, maxSegment: number): Position[] {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / maxSegment)
  if (!(n > 1)) return []
  const flip = a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])
  const p = flip ? b : a, q = flip ? a : b, out: Position[] = []
  for (let k = 1; k < n; k++) out.push([p[0] + (q[0] - p[0]) * (k / n), p[1] + (q[1] - p[1]) * (k / n)])
  return flip ? out.reverse() : out
}

/** Every ring of a geometry with each edge densified (`densifyEdge`); the closing point stays the first. */
export function densifyGeometry<G extends Polygon | MultiPolygon>(geometry: G, maxSegment: number): G {
  if (!(maxSegment > 0)) throw new RangeError('densify: maxSegment must be positive')
  const ring = (points: Position[]): Position[] => {
    const out: Position[] = []
    for (let i = 0; i < points.length; i++) {
      out.push(points[i])
      if (i + 1 < points.length) out.push(...densifyEdge(points[i], points[i + 1], maxSegment))
    }
    return out
  }
  return (geometry.type === 'Polygon'
    ? {...geometry, coordinates: geometry.coordinates.map(ring)}
    : {...geometry, coordinates: (geometry as MultiPolygon).coordinates.map(polygon => polygon.map(ring))}) as G
}

/** The layer with every edge densified and every point transformed (see above). */
export function transformRegionLayer(layer: RegionLayer, transform: (point: Position) => Position | null | undefined, options: TransformRegionOptions = {}): RegionLayer {
  const step = options.maxSegment ?? Infinity
  if (!(step > 0)) throw new RangeError('transformRegionLayer: maxSegment must be positive')
  const move = (p: Position): Position => {
    const q = transform(p)
    if (!q || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) throw new RangeError(`transformRegionLayer: the transform has no place for [${p[0]}, ${p[1]}]`)
    return q
  }
  const regions = layer.regions.map((region): Region => {
    const dense = step === Infinity ? region.geometry : densifyGeometry(region.geometry, step)
    const ring = (points: Position[]) => points.map(move)
    return {...region, geometry: dense.type === 'Polygon'
      ? {type: 'Polygon', coordinates: dense.coordinates.map(ring)}
      : {type: 'MultiPolygon', coordinates: dense.coordinates.map(polygon => polygon.map(ring))}}
  })
  return {...layer, ...options.layer, regions}
}
