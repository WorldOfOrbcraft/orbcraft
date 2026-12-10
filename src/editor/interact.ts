// Pointer interaction for any d3 projection: pixels in, longitudes and latitudes out. Distances for snapping and
// picking are measured on the screen, in pixels; a point the projection does not show (the far side of a globe, a
// position clipped off the canvas) can be neither picked nor snapped to.
import {geoContains, type GeoProjection} from 'd3-geo'
import type {LonLat, Pixel, VectorFeature} from '../core/types'
import {visiblePointProjector} from '../core/projection'
import {ringsOf, type VertexRef} from './vector'
import {angleBetween, slerp} from './sphere'

/** How a new segment between two clicks runs. `great-circle` stores the two ends only, and d3 draws the shorter
 * great-circle arc between them (across the antimeridian when that is shorter). `map-straight` adds vertices so that
 * the segment follows the straight line between the two pixels on the current map, the long way across a flat map
 * when the ends lie either side of its antimeridian. */
export type SegmentMode = 'great-circle' | 'map-straight'

export interface SnapOptions {
  /** Screen distance within which a snap target wins, in CSS pixels. Default 10. */
  tolerancePx?: number
  vertices?: boolean
  edges?: boolean
  /** Spacing of the graticule to snap to, in degrees; 0 or absent for none. */
  graticuleDeg?: number
  /** A feature, or one of its vertices, that snapping should not see (e.g. the vertex being dragged). */
  exclude?: {featureId: string; vertex?: VertexRef}
}
export interface SnapResult {
  position: LonLat
  pixel: Pixel
  kind: 'vertex' | 'edge' | 'graticule' | 'free'
  featureId?: string
  /** The vertex snapped to, or for an edge the place a vertex inserted at the snap would take. */
  vertex?: VertexRef
}
export interface PickResult {featureId: string; vertex?: VertexRef; edge?: VertexRef; position: LonLat | null}

/** The position under a pixel, or null where the projection shows no position there. A pixel inverts to a position
 * only if that position projects back to within half a pixel of it, which rules out the far side of a globe. */
export function pointerToLonLat(projection: GeoProjection, pixel: Pixel, project = visiblePointProjector(projection)): LonLat | null {
  const point = projection.invert?.(pixel)
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || Math.abs(point[1]) > 90) return null
  const back = project(point as LonLat)
  if (!back || Math.hypot(back[0] - pixel[0], back[1] - pixel[1]) > .5) return null
  return [point[0], point[1]]
}

const distance = (a: Pixel, b: Pixel) => Math.hypot(a[0] - b[0], a[1] - b[1])
/** Samples of the great-circle arc from a to b, about one a degree, at least two. */
function arcSamples(a: LonLat, b: LonLat): number {return Math.min(512, Math.max(2, Math.ceil(angleBetween(a, b) * 180 / Math.PI) + 1))}

interface EdgeHit {t: number; d: number}
/** The closest place, on the screen, to `pixel` along the arc from a to b as the projection draws it. */
function nearestOnArc(a: LonLat, b: LonLat, pixel: Pixel, project: (p: LonLat) => Pixel | null): EdgeHit | null {
  const n = arcSamples(a, b)
  let best: EdgeHit | null = null, previous: Pixel | null = null
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1), here = project(k === 0 ? a : k === n - 1 ? b : slerp(a, b, t))
    if (here && previous) {
      const dx = here[0] - previous[0], dy = here[1] - previous[1], length = dx * dx + dy * dy
      const u = length ? Math.max(0, Math.min(1, ((pixel[0] - previous[0]) * dx + (pixel[1] - previous[1]) * dy) / length)) : 0
      const d = distance(pixel, [previous[0] + u * dx, previous[1] + u * dy])
      if (!best || d < best.d) best = {t: (k - 1 + u) / (n - 1), d}
    }
    previous = here
  }
  return best
}

function* edgesOf(feature: VectorFeature) {
  for (const {part, ring, positions, closed} of ringsOf(feature.geometry)) {
    const count = closed ? positions.length : positions.length - 1
    for (let i = 0; i < count; i++) yield {vertex: {part, ring, index: i + 1}, a: positions[i] as LonLat, b: positions[(i + 1) % positions.length] as LonLat}
  }
}
const sameVertex = (a?: VertexRef, b?: VertexRef) => !!a && !!b && a.part === b.part && a.ring === b.ring && a.index === b.index

/** Where a pointer lands once snapped: to a vertex, else an edge, else the graticule, else where it is. Null where
 * the projection shows no position under the pointer and no snap target is in reach. */
export function snapPointer(features: readonly VectorFeature[], projection: GeoProjection, pixel: Pixel, options: SnapOptions = {}): SnapResult | null {
  const tolerance = options.tolerancePx ?? 10, project = visiblePointProjector(projection), exclude = options.exclude
  if (options.vertices !== false) {
    let best: SnapResult | null = null, bestD = tolerance
    for (const feature of features) for (const {part, ring, positions} of ringsOf(feature.geometry)) positions.forEach((p, index) => {
      const vertex = {part, ring, index}
      if (exclude?.featureId === feature.id && (!exclude.vertex || sameVertex(exclude.vertex, vertex))) return
      const at = project(p as LonLat)
      if (!at) return
      const d = distance(at, pixel)
      if (d <= bestD) {bestD = d; best = {position: [p[0], p[1]], pixel: at, kind: 'vertex', featureId: feature.id, vertex}}
    })
    if (best) return best
  }
  if (options.edges !== false) {
    let best: SnapResult | null = null, bestD = tolerance
    for (const feature of features) {
      if (exclude?.featureId === feature.id && !exclude.vertex) continue
      for (const {vertex, a, b} of edgesOf(feature)) {
        // Edges next to the excluded vertex move with it.
        if (exclude?.featureId === feature.id && exclude.vertex && exclude.vertex.part === vertex.part && exclude.vertex.ring === vertex.ring) continue
        const hit = nearestOnArc(a, b, pixel, project)
        if (!hit || hit.d > bestD) continue
        const position = slerp(a, b, hit.t), at = project(position)
        if (!at || distance(at, pixel) > tolerance) continue
        bestD = hit.d; best = {position, pixel: at, kind: 'edge', featureId: feature.id, vertex}
      }
    }
    if (best) return best
  }
  const free = pointerToLonLat(projection, pixel, project)
  const step = options.graticuleDeg
  if (free && step && step > 0) {
    const round = (v: number) => Math.round(v / step) * step
    const candidates: LonLat[] = [[round(free[0]), round(free[1])], [round(free[0]), free[1]], [free[0], round(free[1])]]
    for (const c of candidates) {
      if (Math.abs(c[1]) > 90 || Math.abs(c[0]) > 180) continue
      const at = project(c)
      if (at && distance(at, pixel) <= tolerance) return {position: c, pixel: at, kind: 'graticule'}
    }
  }
  return free && {position: free, pixel, kind: 'free'}
}

/** The feature under a pixel: a vertex within tolerance first, then an edge, then a point or the inside of a polygon,
 * the last drawn (topmost) feature first. Vertices on the far side of a globe are not picked. */
export function pickFeature(features: readonly VectorFeature[], projection: GeoProjection, pixel: Pixel, tolerancePx = 10): PickResult | null {
  const project = visiblePointProjector(projection), position = pointerToLonLat(projection, pixel, project)
  const vertex = snapPointer(features, projection, pixel, {tolerancePx, edges: false})
  if (vertex?.kind === 'vertex') return {featureId: vertex.featureId!, vertex: vertex.vertex, position: vertex.position}
  const edge = snapPointer(features, projection, pixel, {tolerancePx, vertices: false})
  if (edge?.kind === 'edge') return {featureId: edge.featureId!, edge: edge.vertex, position: edge.position}
  if (!position) return null
  for (let i = features.length - 1; i >= 0; i--) {
    const geometry = features[i].geometry
    if ((geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') && geoContains(geometry, position)) return {featureId: features[i].id, position}
  }
  return null
}

/** The positions strictly between a and b along the straight line between their pixels on this map, one every
 * `stepPx` pixels. Throws where part of that line lies off the map, since no position stands for it. */
export function straightOnMap(a: LonLat, b: LonLat, projection: GeoProjection, stepPx = 4): LonLat[] {
  const project = visiblePointProjector(projection), pa = project(a), pb = project(b)
  if (!pa || !pb) throw Error('An end of the segment is not shown on the map')
  const n = Math.ceil(distance(pa as Pixel, pb as Pixel) / stepPx), out: LonLat[] = []
  for (let k = 1; k < n; k++) {
    const t = k / n, p = projection.invert?.([pa[0] + (pb[0] - pa[0]) * t, pa[1] + (pb[1] - pa[1]) * t])
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) throw Error('The straight segment leaves the map')
    out.push([p[0], p[1]])
  }
  return out
}
/** Positions of a drawn path with segments run as `mode` says (see SegmentMode). */
export function segmentPath(points: readonly LonLat[], mode: SegmentMode, projection?: GeoProjection, closed = false, stepPx = 4): LonLat[] {
  if (mode === 'great-circle' || points.length < 2) return points.map(p => [p[0], p[1]])
  if (!projection) throw Error('map-straight segments need the projection they are straight on')
  const out: LonLat[] = []
  const ends = closed ? [...points, points[0]] : points
  for (let i = 0; i < ends.length - 1; i++) out.push([points[i][0], points[i][1]], ...straightOnMap(ends[i], ends[i + 1], projection, stepPx))
  if (!closed) out.push([points.at(-1)![0], points.at(-1)![1]])
  return out
}
