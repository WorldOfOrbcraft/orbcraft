// Pointer interaction for any d3 projection: pixels in, longitudes and latitudes out. Distances for snapping and
// picking are measured on the screen, in pixels; a point the projection does not show (the far side of a globe, a
// position clipped off the canvas) can be neither picked nor snapped to. On a plane (`surface: 'plane'`) the view is a
// PlaneView, such as d3's geoIdentity, positions are [x, y] in the host's units and edges are straight.
import {geoContains, type GeoProjection} from 'd3-geo'
import type {Geometry} from '../core/geojson'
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
  /** A feature, or one of its vertices, that snapping should not see (e.g. the vertex being dragged). 0.18.0: or
   * several (the vertices shared with the one dragged, which move with it); the edges of a ring with an excluded
   * vertex are not seen either. */
  exclude?: SnapExclude | readonly SnapExclude[]
  /** The sphere (default) or a plane; on a plane `graticuleDeg` is the spacing of a square grid in the host's units. */
  surface?: EditSurface
  /**
   * 0.18.0: an index of the same features under the same projection (`createSnapIndex`): vertices and edges are then
   * looked up near the pixel rather than all tested; the answer is the same.
   */
  index?: SnapIndex
}
export interface SnapExclude {featureId: string; vertex?: VertexRef}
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
/** Whether exclusions hide a vertex of a feature (`edge` false), or the edges of its ring (`edge` true: they move with an
 * excluded vertex). A feature excluded without a vertex hides all of it. */
const hides = (list: readonly SnapExclude[], featureId: string, v: VertexRef, edge: boolean) =>
  list.some(e => e.featureId === featureId && (!e.vertex || (e.vertex.part === v.part && e.vertex.ring === v.ring && (edge || e.vertex.index === v.index))))

/**
 * 0.18.0: the vertices and edges of features as one projection shows them, in cells of the screen, so that snapping
 * and picking look only near the pointer. Made once for a set of features and a projection (a drag, the hover of a draw
 * tool) it answers `snapPointer` in microseconds where testing every vertex and edge takes milliseconds on 10,000
 * vertices; `VectorEditor` makes and keeps one. Build: one projection of every vertex and edge sample.
 */
export interface SnapIndex {
  readonly features: readonly VectorFeature[]
  readonly projection: EditorProjection
  readonly surface: EditSurface
}
interface Index extends SnapIndex {
  vertex(pixel: Pixel, tolerance: number, list: readonly SnapExclude[]): SnapResult | null
  edge(pixel: Pixel, tolerance: number, list: readonly SnapExclude[], project: (p: LonLat) => Pixel | null, space: Space): SnapResult | null
}
interface IndexData extends SnapIndex {
  cell: number
  /** Per vertex: feature, part, ring, index; and its pixel. */
  vertexRefs: Int32Array
  vertexAt: Float64Array
  vertexCells: Map<number, number[]>
  /** Per edge: feature, part, ring, index (of the vertex a snap there would insert); its samples' pixels from `edgeStart`, NaN where hidden. */
  edgeRefs: Int32Array
  edgeStart: Int32Array
  edgeAt: Float64Array
  edgeCells: Map<number, number[]>
  edgeEnds: LonLat[]
  stamp: Int32Array
  query: number
}
const cellKey = (x: number, y: number) => (x + 32768) * 65536 + (y + 32768)
function addCell(cells: Map<number, number[]>, key: number, id: number) {
  const list = cells.get(key)
  if (list) {if (list[list.length - 1] !== id) list.push(id)} else cells.set(key, [id])
}
/** Makes the index of `features` under `projection` (`cellPx`: the side of a cell, default 32 CSS pixels). */
export function createSnapIndex(features: readonly VectorFeature[], projection: EditorProjection, surface: EditSurface = 'sphere', cellPx = 32): SnapIndex {
  const project = visibleOf(projection), space = spaceOf(surface), refs: number[] = [], at: number[] = [], vertexCells = new Map<number, number[]>()
  const edgeRefs: number[] = [], edgeStart: number[] = [0], edgeAt: number[] = [], edgeCells = new Map<number, number[]>(), edgeEnds: LonLat[] = []
  const LIMIT = 32767 * cellPx
  features.forEach((feature, f) => {
    for (const {part, ring, positions, closed} of ringsOf(feature.geometry)) {
      positions.forEach((p, index) => {
        const pixel = project(p as LonLat)
        if (!pixel || Math.abs(pixel[0]) > LIMIT || Math.abs(pixel[1]) > LIMIT) return
        const id = refs.length / 4
        refs.push(f, part, ring, index); at.push(pixel[0], pixel[1])
        addCell(vertexCells, cellKey(Math.floor(pixel[0] / cellPx), Math.floor(pixel[1] / cellPx)), id)
      })
      const count = closed ? positions.length : positions.length - 1
      for (let i = 0; i < count; i++) {
        const a = positions[i] as LonLat, b = positions[(i + 1) % positions.length] as LonLat, n = space.samples(a, b), id = edgeRefs.length / 4
        edgeRefs.push(f, part, ring, i + 1); edgeEnds.push(a, b)
        let px = NaN, py = NaN
        for (let k = 0; k < n; k++) {
          const here = project(k === 0 ? a : k === n - 1 ? b : space.along(a, b, k / (n - 1)))
          const x = here ? here[0] : NaN, y = here ? here[1] : NaN
          edgeAt.push(x, y)
          if (x === x && px === px && Math.abs(x) <= LIMIT && Math.abs(y) <= LIMIT && Math.abs(px) <= LIMIT && Math.abs(py) <= LIMIT) {
            const x0 = Math.floor(Math.min(x, px) / cellPx), x1 = Math.floor(Math.max(x, px) / cellPx), y0 = Math.floor(Math.min(y, py) / cellPx), y1 = Math.floor(Math.max(y, py) / cellPx)
            for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) addCell(edgeCells, cellKey(cx, cy), id)
          }
          px = x; py = y
        }
        edgeStart.push(edgeAt.length / 2)
      }
    }
  })
  const data: IndexData = {features, projection, surface, cell: cellPx, vertexRefs: Int32Array.from(refs), vertexAt: Float64Array.from(at), vertexCells,
    edgeRefs: Int32Array.from(edgeRefs), edgeStart: Int32Array.from(edgeStart), edgeAt: Float64Array.from(edgeAt), edgeCells, edgeEnds, stamp: new Int32Array(edgeRefs.length / 4), query: 0}
  // The searches go with the index, so that snapPointer without one carries none of them.
  const index: Index = {features, projection, surface,
    vertex: (pixel, tolerance, list) => indexedVertex(data, pixel, tolerance, list),
    edge: (pixel, tolerance, list, project, space) => indexedEdge(data, pixel, tolerance, list, project, space)}
  return index
}
/** Ids in the cells within `reach` of a pixel, in ascending order, each once. */
function near(index: IndexData, cells: Map<number, number[]>, pixel: Pixel, reach: number, stamp: Int32Array | null): number[] {
  const c = index.cell, x0 = Math.floor((pixel[0] - reach) / c), x1 = Math.floor((pixel[0] + reach) / c), y0 = Math.floor((pixel[1] - reach) / c), y1 = Math.floor((pixel[1] + reach) / c)
  const out: number[] = [], mark = stamp ? ++index.query : 0
  for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
    const list = cells.get(cellKey(cx, cy))
    if (list) for (const id of list) {
      if (stamp) {if (stamp[id] === mark) continue; stamp[id] = mark}
      out.push(id)
    }
  }
  return out.sort((a, b) => a - b)
}
function indexedVertex(index: IndexData, pixel: Pixel, tolerance: number, list: readonly SnapExclude[]): SnapResult | null {
  let best: SnapResult | null = null, bestD = tolerance
  for (const id of near(index, index.vertexCells, pixel, tolerance, null)) {
    const r = index.vertexRefs, feature = index.features[r[id * 4]], vertex = {part: r[id * 4 + 1], ring: r[id * 4 + 2], index: r[id * 4 + 3]}
    if (list.length && hides(list, feature.id, vertex, false)) continue
    const at: Pixel = [index.vertexAt[id * 2], index.vertexAt[id * 2 + 1]], d = distance(at, pixel)
    if (d <= bestD) {
      const p = partsOf(feature.geometry)[vertex.part][vertex.ring][vertex.index]
      bestD = d; best = {position: [p[0], p[1]], pixel: at, kind: 'vertex', featureId: feature.id, vertex}
    }
  }
  return best
}
function indexedEdge(index: IndexData, pixel: Pixel, tolerance: number, list: readonly SnapExclude[], project: (p: LonLat) => Pixel | null, space: Space): SnapResult | null {
  let best: SnapResult | null = null, bestD = tolerance
  const r = index.edgeRefs, xy = index.edgeAt
  for (const id of near(index, index.edgeCells, pixel, tolerance, index.stamp)) {
    const feature = index.features[r[id * 4]], vertex = {part: r[id * 4 + 1], ring: r[id * 4 + 2], index: r[id * 4 + 3]}
    if (list.length && hides(list, feature.id, vertex, true)) continue
    // As nearestOnEdge, on the samples kept.
    const from = index.edgeStart[id], n = index.edgeStart[id + 1] - from
    let hit: EdgeHit | null = null
    for (let k = 1; k < n; k++) {
      const x = xy[(from + k) * 2], y = xy[(from + k) * 2 + 1], qx = xy[(from + k - 1) * 2], qy = xy[(from + k - 1) * 2 + 1]
      if (x !== x || qx !== qx) continue
      const dx = x - qx, dy = y - qy, length = dx * dx + dy * dy
      const u = length ? Math.max(0, Math.min(1, ((pixel[0] - qx) * dx + (pixel[1] - qy) * dy) / length)) : 0
      const d = distance(pixel, [qx + u * dx, qy + u * dy])
      if (!hit || d < hit.d) hit = {t: (k - 1 + u) / (n - 1), d}
    }
    if (!hit || hit.d > bestD) continue
    const position = space.along(index.edgeEnds[id * 2], index.edgeEnds[id * 2 + 1], hit.t), at = project(position)
    if (!at || distance(at, pixel) > tolerance) continue
    bestD = hit.d; best = {position, pixel: at, kind: 'edge', featureId: feature.id, vertex}
  }
  return best
}

/** Where a pointer lands once snapped: to a vertex, else an edge, else the graticule, else where it is. Null where
 * the projection shows no position under the pointer and no snap target is in reach. */
export function snapPointer(features: readonly VectorFeature[], projection: EditorProjection, pixel: Pixel, options: SnapOptions = {}): SnapResult | null {
  const tolerance = options.tolerancePx ?? 10, project = visibleOf(projection), list = ([] as SnapExclude[]).concat(options.exclude ?? []), space = spaceOf(options.surface)
  const index = options.index as Index | undefined
  if (index && (index.features !== features || index.projection !== projection || index.surface !== space.surface)) throw Error('Snap index of other features or view')
  if (options.vertices !== false) {
    if (index) {const best = index.vertex(pixel, tolerance, list); if (best) return best}
    else {
    let best: SnapResult | null = null, bestD = tolerance
    for (const feature of features) for (const {part, ring, positions} of ringsOf(feature.geometry)) positions.forEach((p, index) => {
      const vertex = {part, ring, index}
      if (list.length && hides(list, feature.id, vertex, false)) return
      const at = project(p as LonLat)
      if (!at) return
      const d = distance(at, pixel)
      if (d <= bestD) {bestD = d; best = {position: [p[0], p[1]], pixel: at, kind: 'vertex', featureId: feature.id, vertex}}
    })
    if (best) return best
    }
  }
  if (options.edges !== false) {
    if (index) {const best = index.edge(pixel, tolerance, list, project, space); if (best) return best}
    else {
    let best: SnapResult | null = null, bestD = tolerance
    for (const feature of features) {
      for (const {vertex, a, b} of edgesOf(feature)) {
        if (list.length && hides(list, feature.id, vertex, true)) continue
        const hit = nearestOnEdge(a, b, pixel, project, space)
        if (!hit || hit.d > bestD) continue
        const position = space.along(a, b, hit.t), at = project(position)
        if (!at || distance(at, pixel) > tolerance) continue
        bestD = hit.d; best = {position, pixel: at, kind: 'edge', featureId: feature.id, vertex}
      }
    }
    if (best) return best
    }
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
