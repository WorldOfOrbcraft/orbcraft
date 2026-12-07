import type {Position} from 'geojson'
import type {Region, RegionLayer, RegionRefinement} from './types'

/**
 * Deterministic boundary refinement for region partitions and line features. Each distinct edge
 * (keyed by its quantized end points, independent of direction) is subdivided by seeded midpoint
 * displacement until no segment is longer than `maxSegment`. Shared boundaries therefore get the
 * same detail on both sides, in parent and child regions and in every layer (time slice) that
 * reuses the edge, so a refined partition stays seamless. Refined edges that would cross another
 * edge, or themselves, are retried with less roughness and finally left straight.
 *
 * The added vertices are illustrative detail, not traced evidence: the result records a
 * `refinement` block and keeps the source layer id. Inputs are never modified.
 */

export interface EdgeInfo {
  /** Direction-independent key of the edge. */
  key: string
  /** End points in canonical order (the same for both sides). */
  a: Position
  b: Position
  length: number
  /** Regions that use the edge; one region means a coast or outer boundary. */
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
export interface RefinedLayer {
  layer: RegionLayer
  /** Added interior points per edge key, from canonical `a` to `b`; reuse them for lines. */
  edges: Map<string, Position[]>
  stats: RefineStats
}

const keyer = (tolerance: number) => (p: Position) => `${Math.round(p[0] / tolerance)},${Math.round(p[1] / tolerance)}`
function fnv1a(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193)}
  return h >>> 0
}
function mulberry32(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const round = (v: number) => Number(v.toPrecision(12))

/**
 * Interior points of one refined segment from `a` to `b` (end points excluded). Deterministic for
 * the same seed, key and parameters.
 */
export function refineSegment(a: Position, b: Position, options: {maxSegment: number; roughness: number; seed?: string; key?: string; maxPoints?: number; maxDeviation?: number}): Position[] {
  const rough = Math.min(0.45, Math.max(0, options.roughness))
  if (!(options.maxSegment > 0)) throw new RangeError('maxSegment must be positive')
  const random = mulberry32(fnv1a(`${options.seed ?? ''}|${options.key ?? `${a}|${b}`}`))
  const limit = options.maxPoints ?? 4096
  const cap = options.maxDeviation ?? options.maxSegment * 6
  const out: Position[] = []
  const split = (p: Position, q: Position, depth: number) => {
    const dx = q[0] - p[0], dy = q[1] - p[1], length = Math.hypot(dx, dy)
    if (length <= options.maxSegment || out.length >= limit || depth > 24) return
    const offset = (random() * 2 - 1) * rough * Math.min(1, cap / length)
    const m: Position = [round(p[0] + dx / 2 - dy * offset), round(p[1] + dy / 2 + dx * offset)]
    split(p, m, depth + 1)
    out.push(m)
    split(m, q, depth + 1)
  }
  split(a, b, 0)
  return out
}

function cross(o: Position, a: Position, b: Position) {return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])}
function properCross(a: Position, b: Position, c: Position, d: Position, eps: number): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))
}
function polygonsOf(region: Region): Position[][][] {
  return region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
}
function open(ring: Position[]): Position[] {
  const n = ring.length
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, -1) : ring
}

interface EdgeState extends EdgeInfo {locked: boolean; roughness: number; attempt: number; points: Position[]}

/** Edges that cross another edge or themselves, using a uniform grid. */
function conflictingEdges(edges: EdgeState[], eps: number): Set<number> {
  type Seg = {edge: number; index: number; a: Position; b: Position}
  const segs: Seg[] = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  edges.forEach((edge, e) => {
    const line = [edge.a, ...edge.points, edge.b]
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i], b = line[i + 1]
      segs.push({edge: e, index: i, a, b})
      minX = Math.min(minX, a[0], b[0]); maxX = Math.max(maxX, a[0], b[0]); minY = Math.min(minY, a[1], b[1]); maxY = Math.max(maxY, a[1], b[1])
    }
  })
  const cells = Math.max(1, Math.ceil(Math.sqrt(segs.length / 4)))
  const cw = (maxX - minX) / cells || 1, ch = (maxY - minY) / cells || 1
  const grid = new Map<number, number[]>()
  segs.forEach((s, k) => {
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - minX) / cw), x1 = Math.floor((Math.max(s.a[0], s.b[0]) - minX) / cw)
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - minY) / ch), y1 = Math.floor((Math.max(s.a[1], s.b[1]) - minY) / ch)
    for (let x = x0; x <= Math.min(x1, cells); x++) for (let y = y0; y <= Math.min(y1, cells); y++) {
      const cell = x * (cells + 1) + y
      const list = grid.get(cell)
      if (list) list.push(k); else grid.set(cell, [k])
    }
  })
  const bad = new Set<number>()
  for (const list of grid.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const s = segs[list[i]], t = segs[list[j]]
    if (s.edge === t.edge && Math.abs(s.index - t.index) < 2) continue
    if (bad.has(s.edge) && bad.has(t.edge)) continue
    if (properCross(s.a, s.b, t.a, t.b, eps)) {bad.add(s.edge); bad.add(t.edge)}
  }
  return bad
}

/**
 * Refines every region boundary of a layer. Pass the same `seed` to every layer of a world so
 * time slices that share edges keep identical detail.
 */
export function refineRegionLayer(layer: RegionLayer, options: RefineOptions): RefinedLayer {
  const tolerance = options.tolerance ?? 1e-9
  const key = keyer(tolerance)
  const roughnessOf = typeof options.roughness === 'function' ? options.roughness : () => (options.roughness as number | undefined) ?? 0.22
  const deviation = options.maxDeviation ?? options.maxSegment * 6
  const byKey = new Map<string, EdgeState>()
  let verticesBefore = 0
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const raw of polygon) {
    const ring = open(raw)
    verticesBefore += ring.length
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length]
      const kp = key(p), kq = key(q)
      if (kp === kq) continue
      const id = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`
      const existing = byKey.get(id)
      if (existing) {if (!existing.regions.includes(region.id)) existing.regions.push(region.id); continue}
      const [a, b] = kp < kq ? [p, q] : [q, p]
      byKey.set(id, {key: id, a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]), regions: [region.id], locked: false, roughness: 0, attempt: 0, points: []})
    }
  }
  const edges = [...byKey.values()]
  const generate = (edge: EdgeState) => {
    edge.points = edge.locked || edge.roughness <= 0 ? [] : refineSegment(edge.a, edge.b, {maxSegment: options.maxSegment, roughness: edge.roughness, seed: options.seed, key: edge.key, maxPoints: options.maxPointsPerEdge, maxDeviation: deviation / 2 ** edge.attempt})
  }
  for (const edge of edges) {
    edge.locked = options.lock?.(edge) ?? false
    edge.roughness = Math.min(0.45, Math.max(0, roughnessOf(edge)))
    generate(edge)
  }
  const eps = tolerance * tolerance
  const softened = new Set<number>()
  for (let round = 0; round < 8; round++) {
    const bad = conflictingEdges(edges, eps)
    if (!bad.size) break
    for (const e of bad) {
      const edge = edges[e]
      if (edge.locked || !edge.points.length) continue
      softened.add(e)
      edge.attempt++
      if (edge.attempt >= 5 || round === 7) edge.roughness = 0
      generate(edge)
    }
  }
  // Anything still crossing goes straight; the source partition was valid, so straight edges cannot cross.
  for (const e of conflictingEdges(edges, eps)) if (!edges[e].locked) {edges[e].points = []; softened.add(e)}

  let verticesAfter = 0
  const refineRing = (raw: Position[]): Position[] => {
    const ring = open(raw)
    const out: Position[] = []
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i], q = ring[(i + 1) % ring.length]
      out.push([p[0], p[1]])
      const kp = key(p), kq = key(q)
      if (kp === kq) continue
      const points = byKey.get(kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`)!.points
      if (kp < kq) for (const m of points) out.push([m[0], m[1]])
      else for (let k = points.length - 1; k >= 0; k--) out.push([points[k][0], points[k][1]])
    }
    verticesAfter += out.length
    out.push([out[0][0], out[0][1]])
    return out
  }
  const regions = layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon' as const, coordinates: region.geometry.coordinates.map(refineRing)}
    : {type: 'MultiPolygon' as const, coordinates: region.geometry.coordinates.map(p => p.map(refineRing))}}))
  const refinement: RegionRefinement = {method: 'midpoint-displacement', seed: options.seed ?? '', maxSegment: options.maxSegment, source: layer.refinement?.source ?? layer.id, nature: 'illustrative'}
  const straight = edges.filter(e => !e.locked && !e.points.length).length
  return {
    layer: {...layer, regions, refinement},
    edges: new Map(edges.map(e => [e.key, e.points])),
    stats: {edges: edges.length, refined: edges.filter(e => e.points.length).length, locked: edges.filter(e => e.locked).length, softened: softened.size, straight, verticesBefore, verticesAfter},
  }
}

/** Refines several layers with one seed; shared edges get identical detail in every layer. */
export function refineRegionLayers(layers: readonly RegionLayer[], options: RefineOptions): RefinedLayer[] {
  return layers.map(layer => refineRegionLayer(layer, options))
}

/**
 * Refines a polyline (river, ridge, road). Segments whose key is in `edges` (from a refined
 * layer) reuse that detail exactly, so a river that runs along a boundary stays on it; other
 * segments are refined with the same seeded generator.
 */
export function refineLine(line: readonly Position[], options: RefineOptions & {edges?: ReadonlyMap<string, readonly Position[]>}): Position[] {
  const tolerance = options.tolerance ?? 1e-9
  const key = keyer(tolerance)
  const roughness = typeof options.roughness === 'function' ? undefined : options.roughness ?? 0.22
  const out: Position[] = line.length ? [[line[0][0], line[0][1]]] : []
  for (let i = 1; i < line.length; i++) {
    const p = line[i - 1], q = line[i]
    const kp = key(p), kq = key(q)
    if (kp !== kq) {
      const id = kp < kq ? `${kp}|${kq}` : `${kq}|${kp}`
      const [a, b] = kp < kq ? [p, q] : [q, p]
      const info: EdgeInfo = {key: id, a, b, length: Math.hypot(b[0] - a[0], b[1] - a[1]), regions: []}
      const points = options.edges?.get(id) ?? (options.lock?.(info) ? [] : refineSegment(a, b, {maxSegment: options.maxSegment, roughness: roughness ?? (options.roughness as (e: EdgeInfo) => number)(info), seed: options.seed, key: id, maxPoints: options.maxPointsPerEdge, maxDeviation: options.maxDeviation}))
      if (kp < kq) for (const m of points) out.push([m[0], m[1]])
      else for (let k = points.length - 1; k >= 0; k--) out.push([points[k][0], points[k][1]])
    }
    out.push([q[0], q[1]])
  }
  return out
}
