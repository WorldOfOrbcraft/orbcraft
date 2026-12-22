// Checks for edited geometries. On the sphere edges are great-circle arcs, as d3-geo draws them; on a plane they are
// straight segments and positions have no range.
import {windPolygonForD3} from '../geodesy/sphereWinding'
import type {Geometry, Position} from '../core/geojson'
import type {LonLat, VectorFeature} from '../core/types'
import {arcsMeet} from './sphere'
import {RAD} from '../core/angles'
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

/** Every problem of a feature's geometry; an empty list for a valid one. Self-intersection tests only the edge pairs
 * whose boxes overlap (about n log n for a valid shape). */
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
/**
 * Boxes of the edges of a polygon's rings: on a plane the box of the segment (2 axes), on the sphere the box of the
 * ball with the chord as its diameter (3 axes), which holds the whole minor arc. Two edges can meet only where their
 * boxes do. Padded so that edges that touch at a vertex always overlap.
 */
function edgeBoxes(rings: readonly Position[][], surface: EditSurface, ring: Int32Array, index: Int32Array): {box: Float64Array; axes: number} {
  const axes = surface === 'plane' ? 2 : 3, box = new Float64Array(ring.length * 2 * axes)
  let e = 0
  for (let r = 0; r < rings.length; r++) {
    const a = rings[r]
    for (let i = 0; i + 1 < a.length; i++, e++) {
      ring[e] = r; index[e] = i
      const o = e * 2 * axes, p = a[i], q = a[i + 1]
      if (axes === 2) {
        const pad = 1e-12 * (1 + Math.abs(p[0]) + Math.abs(p[1]) + Math.abs(q[0]) + Math.abs(q[1]))
        box[o] = Math.min(p[0], q[0]) - pad; box[o + 1] = Math.max(p[0], q[0]) + pad
        box[o + 2] = Math.min(p[1], q[1]) - pad; box[o + 3] = Math.max(p[1], q[1]) + pad
        continue
      }
      const cp = Math.cos(p[1] * RAD), cq = Math.cos(q[1] * RAD)
      const px = cp * Math.cos(p[0] * RAD), py = cp * Math.sin(p[0] * RAD), pz = Math.sin(p[1] * RAD)
      const qx = cq * Math.cos(q[0] * RAD), qy = cq * Math.sin(q[0] * RAD), qz = Math.sin(q[1] * RAD)
      const dx = qx - px, dy = qy - py, dz = qz - pz, chord = Math.sqrt(dx * dx + dy * dy + dz * dz)
      // An arc of half a turn or more (or not a number) is not bounded by its chord's ball: it meets every box.
      const radius = chord < 1.99 ? chord / 2 + 1e-9 : chord === chord ? 2 : Infinity
      const cx = (px + qx) / 2, cy = (py + qy) / 2, cz = (pz + qz) / 2
      box[o] = cx - radius; box[o + 1] = cx + radius; box[o + 2] = cy - radius; box[o + 3] = cy + radius; box[o + 4] = cz - radius; box[o + 5] = cz + radius
    }
  }
  return {box, axes}
}

/**
 * The first pair of edges of one polygon's rings that meet where they should not (adjacent edges of a ring share
 * only their common vertex), first in the order (ring, other ring, edge, other edge). Only pairs whose boxes overlap
 * are tested (a sweep along the first axis), so a valid shape costs about n log n, not n² arc tests.
 */
export function selfIntersection(rings: readonly Position[][], surface: EditSurface = 'sphere'): [[number, number], [number, number]] | null {
  const meet = surface === 'plane' ? segmentsMeet : arcsMeet
  let total = 0
  for (const a of rings) if (a.length > 1) total += a.length - 1
  if (total < 2) return null
  const ring = new Int32Array(total), index = new Int32Array(total)
  const {box, axes} = edgeBoxes(rings, surface, ring, index), stride = 2 * axes
  // Sweep along the axis where the boxes spread most (a ring round the prime meridian has all its x near 1).
  let axis = 0, spread = -1
  for (let a = 0; a < axes; a++) {
    let lo = Infinity, hi = -Infinity
    for (let e = 0; e < total; e++) {const v = box[e * stride + 2 * a]; if (v < lo) lo = v; if (v > hi) hi = v}
    if (hi - lo > spread) {spread = hi - lo; axis = a}
  }
  const order = new Int32Array(total)
  for (let e = 0; e < total; e++) order[e] = e
  order.sort((a, b) => box[a * stride + 2 * axis] - box[b * stride + 2 * axis] || a - b)
  const active = new Int32Array(total)
  // The first meeting pair so far in the order of the full scan (ring, other ring, edge, other edge).
  let count = 0, br = -1, bs = -1, bi = -1, bj = -1
  for (let k = 0; k < total; k++) {
    const e = order[k], o = e * stride, x0 = box[o + 2 * axis]
    let kept = 0
    for (let t = 0; t < count; t++) {
      const f = active[t], u = f * stride
      if (box[u + 2 * axis + 1] < x0) continue
      active[kept++] = f
      let overlap = true
      for (let a = 0; a < axes && overlap; a++) overlap = a === axis || (box[u + 2 * a] <= box[o + 2 * a + 1] && box[o + 2 * a] <= box[u + 2 * a + 1])
      if (!overlap) continue
      // The pair in the order of the full scan: lower ring first, and in one ring the lower edge first.
      const first = ring[e] < ring[f] || (ring[e] === ring[f] && index[e] < index[f])
      const r = first ? ring[e] : ring[f], i = first ? index[e] : index[f], s = first ? ring[f] : ring[e], j = first ? index[f] : index[e]
      if (br >= 0 && (r > br || (r === br && (s > bs || (s === bs && (i > bi || (i === bi && j > bj))))))) continue
      const a = rings[r], b = rings[s], n = a.length - 1
      let hit: boolean
      if (r === s && (j === i + 1 || (i === 0 && j === n - 1))) {
        // Adjacent edges: they cross only if one doubles back over the other.
        const p = j === i + 1 ? a[i] : a[j], q = j === i + 1 ? a[i + 1] : a[0], w = j === i + 1 ? a[j + 1] : a[1]
        hit = meet(p, p, q, w) || meet(w, w, p, q)
      } else hit = meet(a[i], a[i + 1], b[j], b[j + 1])
      if (hit) {br = r; bs = s; bi = i; bj = j}
    }
    count = kept
    active[count++] = e
  }
  return br < 0 ? null : [[br, bi], [bs, bj]]
}
