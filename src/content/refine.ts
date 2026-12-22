import type {LineString, MultiLineString, MultiPolygon, Polygon, Position} from '../core/geojson'
import type {RegionLayer, RegionRefinement} from './types'
import {displace, EdgeTable, fnv1a, openLength, polygonsOf, SegmentGrid, vertexKey, VertexTable} from './kernel'

/**
 * Deterministic boundary refinement for region partitions and line features. Each distinct edge
 * (keyed by its quantized end points, independent of direction) is subdivided by seeded midpoint
 * displacement until no segment is longer than `maxSegment`. Shared boundaries therefore get the
 * same detail on both sides, in parent and child regions and in every layer (time slice) that
 * reuses the edge, so a refined partition stays seamless. Refined edges that would cross another
 * edge, or themselves, are retried with less roughness and finally left straight.
 *
 * The added vertices are illustrative detail, not traced evidence: the result records a
 * `refinement` block and keeps the source layer id. Inputs are never modified. The arithmetic
 * uses only exactly rounded operations, so every JavaScript engine produces the same vertices.
 */

export interface EdgeInfo {
  /** Direction-independent key of the edge (see `edgeKey`). */
  key: string
  /** End points in canonical order (the same for both sides). */
  a: Position
  b: Position
  length: number
  /**
   * Regions that use the edge; one region means a coast or outer boundary. When several layers
   * are refined together these are the regions of the first layer that contains the edge.
   */
  regions: string[]
}
export interface RefineOptions {
  /** Longest output segment, in frame units (degrees on spheres, plane units on planes). */
  maxSegment: number
  /** Perpendicular displacement as a fraction of segment length, 0–0.45. Default 0.22. */
  roughness?: number | ((edge: EdgeInfo) => number)
  /** Seed for the deterministic generator; the same seed reproduces the same detail. */
  seed?: string
  /** Vertices closer than this are the same vertex. Default 1e-9. */
  tolerance?: number
  /** Edges kept as they are (for example traced from a source). */
  lock?: (edge: EdgeInfo) => boolean
  /** Cap on added vertices per edge. Default 4096. */
  maxPointsPerEdge?: number
  /**
   * Largest displacement of one subdivision step, in frame units. Long edges keep their course
   * and gain fine detail instead of large bulges. Default 6 × maxSegment.
   */
  maxDeviation?: number
  /**
   * 0.35.0 (rune-world-atlas library need 9): the same cap as a multiple of `maxSegment`, so a recipe keeps its look in
   * a frame of other units (`maxDeviation = maxDeviationFraction × maxSegment`). Default 6. Give one of the two.
   */
  maxDeviationFraction?: number
  /**
   * Where the detail is made (#111). Default: the frame's plane, as before; on a sphere frame that is the plane of
   * longitude and latitude, where a step of longitude near a pole is short on the ground and detail is squeezed
   * east–west. `sphereSurface` (`/content/sphere-surface`) makes it along great circles on the sphere. Any
   * `RefineSurface` will do: a surface is a length and a displacement of one edge.
   */
  surface?: RefineSurface
}
/**
 * A surface refinement works on (`RefineOptions.surface`): how long an edge is and what points a displaced edge
 * gets. Both sides of a shared edge are asked with the same, canonical ends, so they get the same points.
 */
export interface RefineSurface {
  /** Written into the recipe (`RefinementRecipe.surface`), so that a replay can ask for the same surface. */
  name: string
  /** The length of the edge, in the units of `maxSegment` (`EdgeInfo.length`). */
  length(a: Position, b: Position): number
  /**
   * The interior points of the edge from a to b as x, y pairs, at most `limit` of them: subdivided until no step is
   * longer than `maxSegment` and displaced by up to `roughness` of a step, no step of the displacement larger than
   * `cap`, deterministic for `hash` (the plane does this with `displace`).
   */
  displace(a: Position, b: Position, maxSegment: number, roughness: number, hash: number, limit: number, cap: number): Float64Array
}
export interface RefineStats {
  edges: number
  refined: number
  locked: number
  /** Edges that crossed another edge at full roughness and were smoothed or left straight. */
  softened: number
  straight: number
  verticesBefore: number
  verticesAfter: number
}

export const REFINEMENT_RECIPE_FORMAT = 'orbcraft.refinement/v1'
/**
 * Everything needed to regenerate the detail of a refinement without shipping its vertices: the
 * generator settings and the edges that deviate from them. `createEdgeRefiner` replays it.
 */
export interface RefinementRecipe {
  format: typeof REFINEMENT_RECIPE_FORMAT
  seed: string
  maxSegment: number
  /** Roughness of every edge that has no override. */
  roughness: number
  maxDeviation: number
  maxPointsPerEdge: number
  tolerance: number
  /**
   * Edges that differ from the defaults, as `[key, attempt]` or `[key, attempt, roughness]`.
   * `attempt` halves the largest displacement that many times; -1 keeps the edge straight
   * (locked, or left straight because its detail crossed another edge).
   */
  overrides: ([string, number] | [string, number, number])[]
  /** The `name` of the surface the detail was made on (`RefineOptions.surface`); absent for the plane. */
  surface?: string
}
export interface RefinedLayer {
  layer: RegionLayer
  /** Added interior points per edge key, from canonical `a` to `b`; reuse them for lines. */
  edges: Map<string, Position[]>
  stats: RefineStats
  /** Replays this refinement; shared by every layer refined in the same call. */
  recipe: RefinementRecipe
}

function toPositions(xy: Float64Array): Position[] {
  const out: Position[] = new Array(xy.length / 2)
  for (let k = 0, i = 0; k < xy.length; k += 2) out[i++] = [xy[k], xy[k + 1]]
  return out
}

/**
 * Interior points of one refined segment from `a` to `b` (end points excluded). Deterministic for
 * the same seed, key and parameters.
 */
export function refineSegment(a: Position, b: Position, options: {maxSegment: number; roughness: number; seed?: string; key?: string; maxPoints?: number; maxDeviation?: number; maxDeviationFraction?: number}): Position[] {
  const rough = Math.min(0.45, Math.max(0, options.roughness))
  if (!(options.maxSegment > 0)) throw new RangeError('maxSegment must be positive')
  return toPositions(displace(a[0], a[1], b[0], b[1], options.maxSegment, rough, fnv1a(`${options.seed ?? ''}|${options.key ?? `${a}|${b}`}`),
    options.maxPoints ?? 4096, maxDeviationOf(options)))
}

/** The largest displacement of one step in frame units: `maxDeviation`, else `maxDeviationFraction` (default 6) × `maxSegment`. */
export function maxDeviationOf(options: {maxSegment: number; maxDeviation?: number; maxDeviationFraction?: number}): number {
  if (options.maxDeviation !== undefined && options.maxDeviationFraction !== undefined) throw new RangeError('give maxDeviation or maxDeviationFraction, not both')
  if (options.maxDeviationFraction !== undefined && !(options.maxDeviationFraction > 0)) throw new RangeError('maxDeviationFraction must be positive')
  return options.maxDeviation ?? options.maxSegment * (options.maxDeviationFraction ?? 6)
}

const NONE = new Float64Array(0)
const planeLength = (a: Position, b: Position) => {const dx = b[0] - a[0], dy = b[1] - a[1]; return Math.sqrt(dx * dx + dy * dy)}
interface EdgeState extends EdgeInfo {
  /** Vertex id of `a`. */
  from: number
  /** Index of the first layer that uses the edge. */
  layer: number
  hash: number
  locked: boolean
  roughness: number
  initial: number
  attempt: number
  xy: Float64Array
  points?: Position[]
}

// Scratch buffers of the conflict search, reused between rounds and layers.
let poolCoords = new Float64Array(0), poolLocal = new Int32Array(0)

/** Refines several layers with one edge table; the core of `refineRegionLayer(s)`. */
function refine(layers: readonly RegionLayer[], options: RefineOptions): RefinedLayer[] {
  if (!(options.maxSegment > 0)) throw new RangeError('maxSegment must be positive')
  const tolerance = options.tolerance ?? 1e-9
  const seed = options.seed ?? ''
  const roughnessOf = typeof options.roughness === 'function' ? options.roughness : () => (options.roughness as number | undefined) ?? 0.22
  const deviation = maxDeviationOf(options)
  const limit = options.maxPointsPerEdge ?? 4096
  const surface = options.surface
  const vertices = new VertexTable(tolerance), table = new EdgeTable()
  const edges: EdgeState[] = []
  const stamp: number[] = []

  // Pass 1: one edge per distinct vertex pair; each ring vertex remembers its edge and direction.
  const passes = layers.map((layer, layerIndex) => {
    const ids: number[] = [], occurrence: number[] = [], forward: number[] = []
    let verticesBefore = 0
    for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const raw of polygon) {
      const n = openLength(raw)
      verticesBefore += n
      if (!n) continue
      const first = vertices.add(raw[0][0], raw[0][1])
      let u = first
      for (let i = 0; i < n; i++) {
        const last = i + 1 === n
        const p = raw[i], q = raw[last ? 0 : i + 1]
        const v = last ? first : vertices.add(q[0], q[1])
        if (u === v) {occurrence.push(-1); forward.push(0); continue}
        const e = table.add(u, v)
        let edge = edges[e]
        if (!edge) {
          const ku = vertices.key(u), kv = vertices.key(v), ordered = ku < kv
          const a = ordered ? p : q, b = ordered ? q : p
          const key = ordered ? `${ku}|${kv}` : `${kv}|${ku}`
          edge = edges[e] = {key, a, b, length: surface ? surface.length(a, b) : planeLength(a, b), regions: [region.id], from: ordered ? u : v, layer: layerIndex,
            hash: fnv1a(`${seed}|${key}`), locked: false, roughness: 0, initial: 0, attempt: 0, xy: NONE}
        } else if (edge.layer === layerIndex && !edge.regions.includes(region.id)) edge.regions.push(region.id)
        if (stamp[e] !== layerIndex) {stamp[e] = layerIndex; ids.push(e)}
        occurrence.push(e); forward.push(edge.from === u ? 1 : 0)
        u = v
      }
    }
    return {ids: Int32Array.from(ids), occurrence: Int32Array.from(occurrence), forward: Uint8Array.from(forward), verticesBefore}
  })

  const count = edges.length
  // Bounding box of each edge with its detail, kept current so later rounds can stay local.
  const box = new Float64Array(count * 4)
  const generate = (e: number) => {
    const edge = edges[e]
    edge.points = undefined
    const xy = edge.xy = edge.locked || edge.roughness <= 0 ? NONE
      : surface ? surface.displace(edge.a, edge.b, options.maxSegment, edge.roughness, edge.hash, limit, deviation / 2 ** edge.attempt)
      : displace(edge.a[0], edge.a[1], edge.b[0], edge.b[1], options.maxSegment, edge.roughness, edge.hash, limit, deviation / 2 ** edge.attempt)
    let x0 = edge.a[0], x1 = edge.b[0], y0 = edge.a[1], y1 = edge.b[1]
    if (x0 > x1) {const t = x0; x0 = x1; x1 = t}
    if (y0 > y1) {const t = y0; y0 = y1; y1 = t}
    for (let k = 0; k < xy.length; k += 2) {
      const x = xy[k], y = xy[k + 1]
      if (x < x0) x0 = x; else if (x > x1) x1 = x
      if (y < y0) y0 = y; else if (y > y1) y1 = y
    }
    box[e * 4] = x0; box[e * 4 + 1] = y0; box[e * 4 + 2] = x1; box[e * 4 + 3] = y1
  }
  // 1 = the edge can still be regenerated with less roughness.
  const open = new Uint8Array(count)
  for (let e = 0; e < count; e++) {
    const edge = edges[e]
    const info: EdgeInfo = {key: edge.key, a: edge.a, b: edge.b, length: edge.length, regions: edge.regions}
    edge.locked = options.lock?.(info) ?? false
    edge.initial = edge.roughness = Math.min(0.45, Math.max(0, roughnessOf(info)))
    generate(e)
    open[e] = !edge.locked && edge.xy.length ? 1 : 0
  }

  // Pass 2: find edges whose detail crosses another edge of the same layer and soften them.
  // Only pairs with an edge that changed in the last round are tested again, and when few
  // edges changed only their surroundings are searched.
  const eps = tolerance * tolerance
  let dirty = new Uint8Array(count).fill(1), nextDirty = new Uint8Array(count)
  const bad = new Uint8Array(count), stuck = new Uint8Array(count), softened = new Uint8Array(count)
  const search = (ids: Int32Array) => {
    const m = ids.length
    let changed = 0
    for (let k = 0; k < m; k++) changed += dirty[ids[k]]
    if (!changed) return
    // Few changes: keep the changed edges and the edges whose box meets one of theirs.
    let take: Uint8Array | null = null
    if (changed * 3 < m) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let k = 0; k < m; k++) {
        const at = ids[k] * 4
        if (box[at] < x0) x0 = box[at]
        if (box[at + 1] < y0) y0 = box[at + 1]
        if (box[at + 2] > x1) x1 = box[at + 2]
        if (box[at + 3] > y1) y1 = box[at + 3]
      }
      const side = 128, fx = x1 > x0 ? side / (x1 - x0) : 0, fy = y1 > y0 ? side / (y1 - y0) : 0
      const column = (x: number) => {const c = Math.floor((x - x0) * fx); return c < 0 ? 0 : c >= side ? side - 1 : c}
      const row = (y: number) => {const r = Math.floor((y - y0) * fy); return r < 0 ? 0 : r >= side ? side - 1 : r}
      const mark = new Uint8Array(side * side)
      take = new Uint8Array(m)
      for (let k = 0; k < m; k++) {
        if (!dirty[ids[k]]) continue
        take[k] = 1
        const at = ids[k] * 4
        for (let c = column(box[at]), c1 = column(box[at + 2]); c <= c1; c++) for (let r = row(box[at + 1]), r1 = row(box[at + 3]); r <= r1; r++) mark[c * side + r] = 1
      }
      for (let k = 0; k < m; k++) {
        if (take[k]) continue
        const at = ids[k] * 4
        probe: for (let c = column(box[at]), c1 = column(box[at + 2]); c <= c1; c++) for (let r = row(box[at + 1]), r1 = row(box[at + 3]); r <= r1; r++) if (mark[c * side + r]) {take[k] = 1; break probe}
      }
    }
    let total = 0
    for (let k = 0; k < m; k++) if (!take || take[k]) total += edges[ids[k]].xy.length / 2 + 1
    if (poolCoords.length < total * 4) {poolCoords = new Float64Array(total * 5); poolLocal = new Int32Array(total * 5 >> 2)}
    const coords = poolCoords, local = poolLocal
    const first = new Int32Array(m + 1)
    let s = 0
    for (let k = 0; k < m; k++) {
      first[k] = s
      if (take && !take[k]) continue
      const edge = edges[ids[k]], xy = edge.xy
      let px = edge.a[0], py = edge.a[1]
      for (let i = 0; i <= xy.length; i += 2, s++) {
        const qx = i < xy.length ? xy[i] : edge.b[0], qy = i < xy.length ? xy[i + 1] : edge.b[1]
        const at = s * 4
        coords[at] = px; coords[at + 1] = py; coords[at + 2] = qx; coords[at + 3] = qy
        local[s] = k
        px = qx; py = qy
      }
    }
    first[m] = s
    const grid = new SegmentGrid(coords, total)
    const {start, items, range, ny} = grid
    // Tests segment `seg` of edge `e` against every other segment of a cell; a pair is visited from its later segment.
    let seg = 0, e = 0, ax = 0, ay = 0, bx = 0, by = 0, pairs = false
    const scan = (cell: number, from: number) => {
      for (let j = from, end = start[cell + 1]; j < end; j++) {
        const other = items[j]
        if (other === seg) continue
        const f = ids[local[other]]
        if (pairs) {
          if (f === e) {if (other - seg < 2) continue} else if (!dirty[e] && !dirty[f]) continue
        } else if (f === e) {
          if (other > seg || seg - other < 2) continue
        } else if (dirty[f] && other > seg) continue
        if (bad[e] && bad[f] && (open[e] || open[f] || (stuck[e] && stuck[f]))) continue
        const to = other * 4, cx = coords[to], cy = coords[to + 1], dx = coords[to + 2], dy = coords[to + 3]
        const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
        if (!((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps))) continue
        const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
        if (!((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) continue
        bad[e] = bad[f] = 1
        // Two edges that cannot change keep crossing: remembered, because clean pairs are not tested again.
        if (!open[e] && !open[f]) stuck[e] = stuck[f] = 1
      }
    }
    if (!take) {
      // Most edges changed: every pair of segments that shares a cell, cell by cell.
      pairs = true
      for (let cell = 0, cells = grid.nx * ny; cell < cells; cell++) for (let i = start[cell], end = start[cell + 1]; i + 1 < end; i++) {
        seg = items[i]; e = ids[local[seg]]
        const at = seg * 4
        ax = coords[at]; ay = coords[at + 1]; bx = coords[at + 2]; by = coords[at + 3]
        scan(cell, i + 1)
      }
      return
    }
    for (let k = 0; k < m; k++) {
      e = ids[k]
      if (!dirty[e]) continue
      for (seg = first[k]; seg < first[k + 1]; seg++) {
        const at = seg * 4
        ax = coords[at]; ay = coords[at + 1]; bx = coords[at + 2]; by = coords[at + 3]
        if (range[at] >= 0) {
          for (let c = range[at], c1 = range[at + 2]; c <= c1; c++) for (let r = range[at + 1], r1 = range[at + 3]; r <= r1; r++) scan(c * ny + r, start[c * ny + r])
        } else for (let c = 0, cells = grid.cells(ax, ay, bx, by), list = grid.scratch; c < cells; c++) scan(list[c], start[list[c]])
      }
    }
  }
  for (let round = 0; ; round++) {
    bad.set(stuck)
    for (const pass of passes) search(pass.ids)
    if (round === 8) break
    let changed = 0
    nextDirty.fill(0)
    for (let e = 0; e < count; e++) {
      if (!bad[e] || !open[e]) continue
      const edge = edges[e]
      softened[e] = 1
      edge.attempt++
      if (edge.attempt >= 5 || round === 7) edge.roughness = 0
      generate(e)
      open[e] = edge.xy.length ? 1 : 0
      nextDirty[e] = 1
      changed++
    }
    if (!changed) break
    const swap = dirty; dirty = nextDirty; nextDirty = swap
  }
  // Anything still crossing goes straight; the source partition was valid, so straight edges cannot cross.
  for (let e = 0; e < count; e++) if (bad[e] && !edges[e].locked) {edges[e].xy = NONE; edges[e].points = undefined; softened[e] = 1}

  // The most common roughness is the recipe default; every edge that would be generated differently is listed.
  const tally = new Map<number, number>()
  for (const edge of edges) if (!edge.locked && edge.length > options.maxSegment) tally.set(edge.initial, (tally.get(edge.initial) ?? 0) + 1)
  let common = typeof options.roughness === 'number' ? Math.min(0.45, Math.max(0, options.roughness)) : 0.22, most = 0
  for (const [value, n] of tally) if (n > most) {most = n; common = value}
  const overrides: RefinementRecipe['overrides'] = []
  for (const edge of edges) {
    if (!(edge.length > options.maxSegment)) continue
    if (!edge.xy.length) overrides.push([edge.key, -1])
    else if (edge.roughness !== common) overrides.push([edge.key, edge.attempt, edge.roughness])
    else if (edge.attempt) overrides.push([edge.key, edge.attempt])
  }
  const recipe: RefinementRecipe = {format: REFINEMENT_RECIPE_FORMAT, seed, maxSegment: options.maxSegment, roughness: common, maxDeviation: deviation, maxPointsPerEdge: limit, tolerance, overrides, ...(surface ? {surface: surface.name} : {})}

  const pointsOf = (edge: EdgeState) => edge.points ??= toPositions(edge.xy)
  return layers.map((layer, layerIndex) => {
    const {ids, occurrence, forward, verticesBefore} = passes[layerIndex]
    let verticesAfter = 0, at = 0
    const refineRing = (raw: Position[]): Position[] => {
      const n = openLength(raw)
      if (!n) return []
      let total = n
      for (let i = 0; i < n; i++) if (occurrence[at + i] >= 0) total += edges[occurrence[at + i]].xy.length / 2
      const out: Position[] = new Array(total + 1)
      let o = 0
      for (let i = 0; i < n; i++, at++) {
        const p = raw[i]
        out[o++] = [p[0], p[1]]
        const e = occurrence[at]
        if (e < 0) continue
        const xy = edges[e].xy
        if (forward[at]) for (let k = 0; k < xy.length; k += 2) out[o++] = [xy[k], xy[k + 1]]
        else for (let k = xy.length - 2; k >= 0; k -= 2) out[o++] = [xy[k], xy[k + 1]]
      }
      verticesAfter += total
      out[total] = [out[0][0], out[0][1]]
      return out
    }
    const regions = layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
      ? {type: 'Polygon' as const, coordinates: region.geometry.coordinates.map(refineRing)}
      : {type: 'MultiPolygon' as const, coordinates: region.geometry.coordinates.map(p => p.map(refineRing))}}))
    const refinement: RegionRefinement = {method: 'midpoint-displacement', seed, maxSegment: options.maxSegment, source: layer.refinement?.source ?? layer.id, nature: 'illustrative'}
    const stats: RefineStats = {edges: ids.length, refined: 0, locked: 0, softened: 0, straight: 0, verticesBefore, verticesAfter}
    for (let k = 0; k < ids.length; k++) {
      const edge = edges[ids[k]]
      if (edge.xy.length) stats.refined++
      else if (!edge.locked) stats.straight++
      if (edge.locked) stats.locked++
      if (softened[ids[k]]) stats.softened++
    }
    let map: Map<string, Position[]> | undefined
    return {
      layer: {...layer, regions, refinement}, stats, recipe,
      get edges() {
        if (!map) {map = new Map(); for (let k = 0; k < ids.length; k++) map.set(edges[ids[k]].key, pointsOf(edges[ids[k]]))}
        return map
      },
    }
  })
}

/**
 * Refines every region boundary of a layer. Pass the same `seed` to every layer of a world so
 * time slices that share edges start from identical detail; refine them in one
 * `refineRegionLayers` call to keep them identical where detail had to be softened.
 */
export function refineRegionLayer(layer: RegionLayer, options: RefineOptions): RefinedLayer {
  return refine([layer], options)[0]
}

/**
 * Refines several layers (time slices, hierarchy levels kept as separate layers) with one edge
 * table. A shared edge gets exactly the same points in every layer: crossings are looked for
 * inside each layer, and an edge softened for one layer is softened for all of them.
 */
export function refineRegionLayers(layers: readonly RegionLayer[], options: RefineOptions): RefinedLayer[] {
  return refine(layers, options)
}

/**
 * Refines a polyline (river, ridge, road). Segments whose key is in `edges` (from a refined
 * layer) reuse that detail exactly, so a river that runs along a boundary stays on it; other
 * segments are refined with the same seeded generator.
 */
export function refineLine(line: readonly Position[], options: RefineOptions & {edges?: ReadonlyMap<string, readonly Position[]>}): Position[] {
  const tolerance = options.tolerance ?? 1e-9
  const roughness = typeof options.roughness === 'function' ? undefined : options.roughness ?? 0.22
  const out: Position[] = line.length ? [[line[0][0], line[0][1]]] : []
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i]
    const kp = vertexKey(p, tolerance), kq = vertexKey(q, tolerance)
    if (kp !== kq) {
      const id = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`
      const [a, b] = kp < kq ? [p, q] : [q, p]
      const surface = options.surface
      const info: EdgeInfo = {key: id, a, b, length: surface ? surface.length(a, b) : planeLength(a, b), regions: []}
      const rough = roughness ?? (options.roughness as (e: EdgeInfo) => number)(info)
      const points = options.edges?.get(id) ?? (options.lock?.(info) ? [] : surface
        ? toPositions(surface.displace(a, b, options.maxSegment, Math.min(0.45, Math.max(0, rough)), fnv1a(`${options.seed ?? ''}|${id}`), options.maxPointsPerEdge ?? 4096, maxDeviationOf(options)))
        : refineSegment(a, b, {maxSegment: options.maxSegment, roughness: rough, seed: options.seed, key: id, maxPoints: options.maxPointsPerEdge, maxDeviation: maxDeviationOf(options)}))
      if (kp < kq) for (const m of points) out.push([m[0], m[1]])
      else for (let k = points.length - 1; k >= 0; k--) out.push([points[k][0], points[k][1]])
    }
    out.push([q[0], q[1]])
  }
  return out
}

type Refinable = Polygon | MultiPolygon | LineString | MultiLineString
export interface EdgeRefiner {
  readonly recipe: RefinementRecipe
  /** Added points of the edge between two vertices, ordered from `a` to `b` (end points excluded). */
  between(a: Position, b: Position): Position[]
  /** An open polyline with every segment refined. */
  line(line: readonly Position[]): Position[]
  /** A ring with every edge refined, closed. */
  ring(ring: readonly Position[]): Position[]
  /** Polygons and lines with every edge refined. */
  geometry<G extends Refinable>(geometry: G): G
  /** A layer refined exactly as the call that produced the recipe refined it. */
  layer(layer: RegionLayer): RegionLayer
}
/**
 * Replays a refinement from its recipe. A site can ship the unrefined layers and the recipe and
 * regenerate the detail where it is drawn: each edge is generated once and reused by both of its
 * sides and by every layer, and the result equals the vertices of the original call. Geometry
 * that was not part of that call is refined with the recipe defaults and is not checked for
 * crossings.
 */
export function createEdgeRefiner(recipe: RefinementRecipe, options: {surface?: RefineSurface} = {}): EdgeRefiner {
  if (recipe.format !== REFINEMENT_RECIPE_FORMAT) throw new TypeError(`expected a ${REFINEMENT_RECIPE_FORMAT} recipe`)
  const surface = options.surface
  if ((recipe.surface ?? '') !== (surface?.name ?? '')) throw new TypeError(`pass the surface ${recipe.surface ?? '(none)'} of the recipe`)
  const overrides = new Map(recipe.overrides.map(([key, attempt, roughness]) => [key, {attempt, roughness: roughness ?? recipe.roughness}]))
  const vertices = new VertexTable(recipe.tolerance), table = new EdgeTable()
  const cache: {xy: Float64Array; from: number}[] = []
  /** Points of the edge u→v in canonical order and whether u→v is that order. */
  const edge = (u: number, v: number, p: Position, q: Position) => {
    const e = table.add(u, v)
    let entry = cache[e]
    if (!entry) {
      const ku = vertices.key(u), kv = vertices.key(v), ordered = ku < kv
      const key = ordered ? `${ku}|${kv}` : `${kv}|${ku}`, a = ordered ? p : q, b = ordered ? q : p
      const override = overrides.get(key)
      const rough = override?.roughness ?? recipe.roughness, hash = fnv1a(`${recipe.seed}|${key}`), cap = recipe.maxDeviation / 2 ** (override?.attempt ?? 0)
      entry = cache[e] = {from: ordered ? u : v, xy: override?.attempt === -1 ? NONE
        : surface ? surface.displace(a, b, recipe.maxSegment, rough, hash, recipe.maxPointsPerEdge, cap)
        : displace(a[0], a[1], b[0], b[1], recipe.maxSegment, rough, hash, recipe.maxPointsPerEdge, cap)}
    }
    return entry
  }
  const path = (points: readonly Position[], n: number, closed: boolean): Position[] => {
    if (!n) return []
    const out: Position[] = []
    const first = vertices.add(points[0][0], points[0][1])
    let u = first
    for (let i = 0; i < n; i++) {
      const p = points[i]
      out.push([p[0], p[1]])
      if (i + 1 === n && !closed) break
      const q = points[i + 1 === n ? 0 : i + 1], v = i + 1 === n ? first : vertices.add(q[0], q[1])
      if (u === v) continue
      const {xy, from} = edge(u, v, p, q)
      if (from === u) for (let k = 0; k < xy.length; k += 2) out.push([xy[k], xy[k + 1]])
      else for (let k = xy.length - 2; k >= 0; k -= 2) out.push([xy[k], xy[k + 1]])
      u = v
    }
    if (closed) out.push([out[0][0], out[0][1]])
    return out
  }
  const ring = (points: readonly Position[]) => path(points, openLength(points as Position[]), true)
  const line = (points: readonly Position[]) => path(points, points.length, false)
  const geometry = <G extends Refinable>(g: G): G => {
    switch (g.type) {
      case 'Polygon': return {...g, coordinates: g.coordinates.map(ring)}
      case 'MultiPolygon': return {...g, coordinates: g.coordinates.map(polygon => polygon.map(ring))}
      case 'LineString': return {...g, coordinates: line(g.coordinates)}
      default: return {...g, coordinates: (g as MultiLineString).coordinates.map(line)}
    }
  }
  return {
    recipe, ring, line, geometry,
    between(a, b) {
      const u = vertices.add(a[0], a[1]), v = vertices.add(b[0], b[1])
      if (u === v) return []
      const {xy, from} = edge(u, v, a, b)
      const points = toPositions(xy)
      return from === u ? points : points.reverse()
    },
    layer(layer) {
      const refinement: RegionRefinement = {method: 'midpoint-displacement', seed: recipe.seed, maxSegment: recipe.maxSegment, source: layer.refinement?.source ?? layer.id, nature: 'illustrative'}
      return {...layer, regions: layer.regions.map(region => ({...region, geometry: geometry(region.geometry)})), refinement}
    },
  }
}
