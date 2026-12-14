// Checks for edited geometries. On the sphere edges are great-circle arcs, as d3-geo draws them; on a plane they are
// straight segments and positions have no range.
import {windPolygonForD3} from '../geodesy/sphereWinding'
import type {Geometry, Position} from 'geojson'
import type {LonLat, VectorFeature} from '../core/types'
import {arcsMeet} from './sphere'
import {ringArea2, segmentsMeet, type EditSurface} from './plane'

export type ValidationCode = 'out-of-range' | 'too-few-points' | 'unclosed-ring' | 'self-intersection' | 'unsupported'
export interface ValidationIssue {
  code: ValidationCode
  featureId?: string
  part?: number
  ring?: number
  /** For `self-intersection`: the two edges, as [ring, index of the edge's first vertex]. */
  edges?: [[number, number], [number, number]]
  message: string
}

/** Throws a RangeError for a position that is not finite or, on the sphere, lies outside [-180, 180] by [-90, 90]. */
// Overloads keep each of these a one-argument function where it is passed to forEach or map, as before.
export function checkPosition(p: Position | LonLat): void
export function checkPosition(p: Position | LonLat, surface: EditSurface): void
export function checkPosition(p: Position | LonLat, surface: EditSurface = 'sphere'): void {
  if (!positionInRange(p, surface)) throw RangeError(`Position out of range: ${JSON.stringify(p)}`)
}
const positionInRange = (p: Position, surface: EditSurface = 'sphere') => p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
  (surface === 'plane' || (Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90))

/** Polygon rings wound as d3-geo reads them: an outer ring encloses less than a hemisphere, a hole is wound the other
 * way. Returns the geometry unchanged (the same object) when nothing needs turning; never changes the input. A polygon
 * meant to cover more than a hemisphere is turned too: this editor does not draw such polygons. On a plane the same
 * sense: an outer ring turns clockwise with y pointing up (a negative shoelace sum), a hole anticlockwise, which is what
 * the sphere gives a small ring read as longitude and latitude. */
export function fixWinding(geometry: Geometry): Geometry
export function fixWinding(geometry: Geometry, surface: EditSurface): Geometry
export function fixWinding(geometry: Geometry, surface: EditSurface = 'sphere'): Geometry {
  if (geometry.type === 'Polygon') {
    const rings = fixRings(geometry.coordinates, surface)
    return rings === geometry.coordinates ? geometry : {...geometry, coordinates: rings}
  }
  if (geometry.type === 'MultiPolygon') {
    let changed = false
    const parts = geometry.coordinates.map(rings => {const next = fixRings(rings, surface); changed ||= next !== rings; return next})
    return changed ? {...geometry, coordinates: parts} : geometry
  }
  return geometry
}
function fixRings(rings: Position[][], surface: EditSurface): Position[][] {
  // On the sphere: the library's one winding (`windPolygonForD3`, 0.23.0). The planar figure decides, and a ring
  // round a pole bounds the nearer cap; `geoArea > 2π` flipped polar caps and bands it could not tell.
  if (surface !== 'plane') return windPolygonForD3(rings)
  let changed = false
  const next = rings.map((ring, i) => {
    if (ring.length < 4) return ring
    // On the plane a ring the wrong way round turns the other way.
    const reversed = ringArea2(ring) > 0
    if (reversed === (i > 0)) return ring
    changed = true
    return ring.slice().reverse()
  })
  return changed ? next : rings
}

/** Every problem of a feature's geometry; an empty list for a valid one. Self-intersection is checked in O(n²) edge
 * pairs of each polygon, which suits hand-edited shapes, not whole datasets. */
export function validateFeature(feature: VectorFeature): ValidationIssue[]
export function validateFeature(feature: VectorFeature, surface: EditSurface): ValidationIssue[]
export function validateFeature(feature: VectorFeature, surface: EditSurface = 'sphere'): ValidationIssue[] {
  return validateGeometry(feature.geometry, surface).map(issue => ({...issue, featureId: feature.id}))
}
/** On a plane, `out-of-range` means a coordinate that is not finite; edges are straight segments. */
export function validateGeometry(geometry: Geometry): ValidationIssue[]
export function validateGeometry(geometry: Geometry, surface: EditSurface): ValidationIssue[]
export function validateGeometry(geometry: Geometry, surface: EditSurface = 'sphere'): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const minimum = {Point: 1, MultiPoint: 1, LineString: 2, MultiLineString: 2, Polygon: 4, MultiPolygon: 4} as Record<string, number>
  let parts: Position[][][]
  switch (geometry.type) {
    case 'Point': parts = [[[geometry.coordinates]]]; break
    case 'MultiPoint': parts = geometry.coordinates.map(p => [[p]]); break
    case 'LineString': parts = [[geometry.coordinates]]; break
    case 'MultiLineString': parts = geometry.coordinates.map(l => [l]); break
    case 'Polygon': parts = [geometry.coordinates]; break
    case 'MultiPolygon': parts = geometry.coordinates; break
    default: return [{code: 'unsupported', message: `Cannot edit a ${geometry.type}`}]
  }
  const polygon = geometry.type.endsWith('Polygon')
  parts.forEach((rings, part) => rings.forEach((ring, r) => {
    if (ring.some(p => !positionInRange(p, surface))) issues.push({code: 'out-of-range', part, ring: r, message: surface === 'plane' ? 'A position is not finite' : 'A position is not finite or lies outside [-180, 180] by [-90, 90]'})
    if (ring.length < minimum[geometry.type]) issues.push({code: 'too-few-points', part, ring: r, message: polygon ? 'A ring needs at least three distinct vertices' : `Needs at least ${minimum[geometry.type]} positions`})
    else if (polygon && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1])) issues.push({code: 'unclosed-ring', part, ring: r, message: 'A ring must end where it starts'})
  }))
  if (!polygon || issues.length) return issues
  parts.forEach((rings, part) => {
    const crossing = selfIntersection(rings, surface)
    if (crossing) issues.push({code: 'self-intersection', part, edges: crossing, message: 'Edges of the polygon cross or touch'})
  })
  return issues
}
/** The first pair of edges of one polygon's rings that meet where they should not (adjacent edges of a ring share
 * only their common vertex). */
export function selfIntersection(rings: readonly Position[][], surface: EditSurface = 'sphere'): [[number, number], [number, number]] | null {
  const meet = surface === 'plane' ? segmentsMeet : arcsMeet
  for (let r = 0; r < rings.length; r++) for (let s = r; s < rings.length; s++) {
    const a = rings[r], b = rings[s], n = a.length - 1, m = b.length - 1
    for (let i = 0; i < n; i++) for (let j = r === s ? i + 1 : 0; j < m; j++) {
      if (r === s && (j === i + 1 || (i === 0 && j === n - 1))) {
        // Adjacent edges: they cross only if one doubles back over the other.
        const [p, q, t] = j === i + 1 ? [a[i], a[i + 1], a[j + 1]] : [a[j], a[0], a[1]]
        if (meet(p, p, q, t) || meet(t, t, p, q)) return [[r, i], [s, j]]
        continue
      }
      if (meet(a[i], a[i + 1], b[j], b[j + 1])) return [[r, i], [s, j]]
    }
  }
  return null
}
