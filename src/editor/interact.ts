// Pointer interaction for any d3 projection: pixels in, longitudes and latitudes out. Distances for snapping and
// picking are measured on the screen, in pixels; a point the projection does not show (the far side of a globe, a
// position clipped off the canvas) can be neither picked nor snapped to. On a plane (`surface: 'plane'`) the view is a
// PlaneView, such as d3's geoIdentity, positions are [x, y] in the host's units and edges are straight.
import {geoContains, type GeoProjection} from 'd3-geo'
import type {Geometry} from 'geojson'
import type {LonLat, Pixel, VectorFeature} from '../core/types'
import {visiblePointProjector} from '../core/projection'
import {partsOf, ringsOf, type VertexRef} from './vector'
import {angleBetween, slerp} from './sphere'
import {lerp, ringsContain, type EditSurface} from './plane'

/** How a plane is shown: [x, y] in the host's units to a pixel and back. It should be affine (a scale, a translation
 * and perhaps a reflection), so that a straight edge is straight on the screen; d3's geoIdentity is one. A `stream`
 * (geoIdentity has one) lets its clip extent hide what lies outside. */
export interface PlaneView {
  (point: [number, number]): [number, number] | null
  invert?(pixel: [number, number]): [number, number] | null
  stream?: GeoProjection['stream']
}
/** What the pointer functions take: a d3 projection on the sphere, a PlaneView on a plane. */
export type EditorProjection = GeoProjection | PlaneView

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
  /** The sphere (default) or a plane; on a plane `graticuleDeg` is the spacing of a square grid in the host's units. */
  surface?: EditSurface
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
export function pointerToLonLat(projection: EditorProjection, pixel: Pixel, project = visibleOf(projection), surface: EditSurface = 'sphere'): LonLat | null {
  const point = projection.invert?.(pixel)
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || (surface === 'sphere' && Math.abs(point[1]) > 90)) return null
  const back = project(point as LonLat)
  if (!back || Math.hypot(back[0] - pixel[0], back[1] - pixel[1]) > .5) return null
  return [point[0], point[1]]
}
/** The position on a plane under a pixel ([x, y] in the host's units), or null where the view shows none. */
export const pointerToPlane = (view: PlaneView, pixel: Pixel): LonLat | null => pointerToLonLat(view, pixel, visibleOf(view), 'plane')

/** Where a position is shown, through the clipping of the view's stream when it has one; null where it is hidden. */
function visibleOf(projection: EditorProjection): (p: LonLat) => Pixel | null {
  if (projection.stream) return visiblePointProjector(projection as GeoProjection)
  return p => {const at = projection(p); return at && Number.isFinite(at[0]) && Number.isFinite(at[1]) ? [at[0], at[1]] : null}
}
/** The geometry of a surface: how edges run between positions and what lies inside a polygon. */
interface Space {
  surface: EditSurface
  along(a: LonLat, b: LonLat, t: number): LonLat
  /** Samples of an edge that find the nearest place on it: about one a degree of arc on the sphere, the two ends of a
   * straight edge on an affine view. */
  samples(a: LonLat, b: LonLat): number
  contains(geometry: Geometry, p: LonLat): boolean
  /** Whether a grid position is a position at all. */
  valid(p: LonLat): boolean
}
const sphere: Space = {
  surface: 'sphere', along: slerp, samples: (a, b) => Math.min(512, Math.max(2, Math.ceil(angleBetween(a, b) * 180 / Math.PI) + 1)),
  contains: (geometry, p) => geoContains(geometry, p), valid: p => Math.abs(p[1]) <= 90 && Math.abs(p[0]) <= 180,
}
const plane: Space = {
  surface: 'plane', along: lerp, samples: () => 2,
  contains: (geometry, p) => partsOf(geometry).some(rings => ringsContain(rings, p)), valid: () => true,
}
const spaceOf = (surface: EditSurface = 'sphere') => surface === 'plane' ? plane : sphere

const distance = (a: Pixel, b: Pixel) => Math.hypot(a[0] - b[0], a[1] - b[1])

interface EdgeHit {t: number; d: number}
/** The closest place, on the screen, to `pixel` along the edge from a to b as the view draws it. */
function nearestOnEdge(a: LonLat, b: LonLat, pixel: Pixel, project: (p: LonLat) => Pixel | null, space: Space): EdgeHit | null {
  const n = space.samples(a, b)
  let best: EdgeHit | null = null, previous: Pixel | null = null
  for (let k = 0; k < n; k++) {
    const t = k / (n - 1), here = project(k === 0 ? a : k === n - 1 ? b : space.along(a, b, t))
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
export function snapPointer(features: readonly VectorFeature[], projection: EditorProjection, pixel: Pixel, options: SnapOptions = {}): SnapResult | null {
  const tolerance = options.tolerancePx ?? 10, project = visibleOf(projection), exclude = options.exclude, space = spaceOf(options.surface)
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
        const hit = nearestOnEdge(a, b, pixel, project, space)
        if (!hit || hit.d > bestD) continue
        const position = space.along(a, b, hit.t), at = project(position)
        if (!at || distance(at, pixel) > tolerance) continue
        bestD = hit.d; best = {position, pixel: at, kind: 'edge', featureId: feature.id, vertex}
      }
    }
    if (best) return best
  }
  const free = pointerToLonLat(projection, pixel, project, space.surface)
  const step = options.graticuleDeg
  if (free && step && step > 0) {
    const round = (v: number) => Math.round(v / step) * step
    const candidates: LonLat[] = [[round(free[0]), round(free[1])], [round(free[0]), free[1]], [free[0], round(free[1])]]
    for (const c of candidates) {
      if (!space.valid(c)) continue
      const at = project(c)
      if (at && distance(at, pixel) <= tolerance) return {position: c, pixel: at, kind: 'graticule'}
    }
  }
  return free && {position: free, pixel, kind: 'free'}
}

/** The feature under a pixel: a vertex within tolerance first, then an edge, then a point or the inside of a polygon,
 * the last drawn (topmost) feature first. Vertices on the far side of a globe are not picked. */
export function pickFeature(features: readonly VectorFeature[], projection: EditorProjection, pixel: Pixel, tolerancePx = 10, surface: EditSurface = 'sphere'): PickResult | null {
  const space = spaceOf(surface), project = visibleOf(projection), position = pointerToLonLat(projection, pixel, project, surface)
  const vertex = snapPointer(features, projection, pixel, {tolerancePx, edges: false, surface})
  if (vertex?.kind === 'vertex') return {featureId: vertex.featureId!, vertex: vertex.vertex, position: vertex.position}
  const edge = snapPointer(features, projection, pixel, {tolerancePx, vertices: false, surface})
  if (edge?.kind === 'edge') return {featureId: edge.featureId!, edge: edge.vertex, position: edge.position}
  if (!position) return null
  for (let i = features.length - 1; i >= 0; i--) {
    const geometry = features[i].geometry
    if ((geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') && space.contains(geometry, position)) return {featureId: features[i].id, position}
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
