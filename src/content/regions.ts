import earcut from 'earcut'
import type {Position} from 'geojson'
import type {ContentRef, Region, RegionAssignment, RegionLayer} from './types'

/**
 * Region partitions: seamless polygons with shared edges. Topology is checked in the frame's
 * own coordinates (lon/lat or plane units) as a planar graph, so regions must not cross the
 * antimeridian; split them there. Inputs are never modified.
 */

type Ring = Position[]
function polygonsOf(region: Region): Ring[][] {
  return region.geometry.type === 'Polygon' ? [region.geometry.coordinates] : region.geometry.coordinates
}
function signedArea(ring: Ring): number {
  let a = 0
  for (let i = 0, n = ring.length - 1; i < n; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  return a / 2
}
/** Ring without the closing duplicate. */
function open(ring: Ring): Ring {
  const n = ring.length
  return n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1] ? ring.slice(0, -1) : ring
}

export interface TopologyOptions {
  /** Vertices closer than this (frame units) are the same vertex. Default 1e-9. */
  tolerance?: number
}
const keyer = (tolerance: number) => (p: Position) => `${Math.round(p[0] / tolerance)},${Math.round(p[1] / tolerance)}`

interface Edge {region: string; a: Position; b: Position; forward: boolean}
/** Edges of every region, oriented so exteriors run counter-clockwise and holes clockwise. */
function regionEdges(layer: RegionLayer, key: (p: Position) => string) {
  const edges = new Map<string, Edge[]>()
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) polygon.forEach((raw, ringIndex) => {
    const ring = open(raw)
    if (ring.length < 3) return
    const ccw = signedArea([...ring, ring[0]]) > 0
    const flip = ringIndex === 0 ? !ccw : ccw
    for (let i = 0; i < ring.length; i++) {
      let a = ring[i], b = ring[(i + 1) % ring.length]
      if (flip) [a, b] = [b, a]
      const ka = key(a), kb = key(b)
      if (ka === kb) continue
      const forward = ka < kb
      const id = forward ? `${ka}|${kb}` : `${kb}|${ka}`
      let list = edges.get(id)
      if (!list) edges.set(id, list = [])
      list.push({region: region.id, a, b, forward})
    }
  })
  return edges
}

/** Neighbours from shared edges (at least one common segment, not just a point). */
export function regionAdjacency(layer: RegionLayer, options: TopologyOptions = {}): Map<string, string[]> {
  const out = new Map<string, Set<string>>(layer.regions.map(r => [r.id, new Set<string>()]))
  for (const list of regionEdges(layer, keyer(options.tolerance ?? 1e-9)).values()) {
    for (const a of list) for (const b of list) if (a.region !== b.region) out.get(a.region)!.add(b.region)
  }
  return new Map([...out].map(([id, set]) => [id, [...set].sort()]))
}

function cross(o: Position, a: Position, b: Position) {return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])}
/** Proper crossing or collinear overlap of two segments (touching at shared endpoints is allowed). */
function segmentsConflict(a: Position, b: Position, c: Position, d: Position, eps: number): boolean {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d)
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true
  return false
}
function onSegmentInterior(p: Position, a: Position, b: Position, eps: number): boolean {
  if (Math.abs(cross(a, b, p)) > eps * Math.hypot(b[0] - a[0], b[1] - a[1])) return false
  const t = ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)
  return t > 1e-9 && t < 1 - 1e-9
}
function pointInRings(p: Position, rings: Ring[]): boolean {
  let inside = false
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point strictly inside a polygon: centroid of its largest triangle. */
export function interiorPoint(polygon: Ring[]): Position | null {
  const flat: number[] = [], holes: number[] = []
  for (const raw of polygon) {
    const ring = open(raw)
    if (flat.length) holes.push(flat.length / 2)
    for (const p of ring) flat.push(p[0], p[1])
  }
  const tris = earcut(flat, holes)
  let best: Position | null = null, area = 0
  for (let i = 0; i < tris.length; i += 3) {
    const [a, b, c] = [tris[i], tris[i + 1], tris[i + 2]].map(k => [flat[2 * k], flat[2 * k + 1]])
    const s = Math.abs(cross(a, b, c))
    if (s > area) {area = s; best = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3]}
  }
  return best
}

export interface TopologyProblem {region: string; other?: string; kind: 'degenerate' | 'self-intersection' | 'overlap' | 't-junction' | 'adjacency' | 'parent' | 'duplicate'; message: string}
/**
 * Checks a partition: rings with at least three distinct vertices, no self-intersections,
 * no crossings or overlaps between regions, shared boundaries that use the same vertices on
 * both sides (no T-junctions), known parents without cycles, and declared adjacency that
 * matches the shared edges. Gaps (sea, unclaimed land) are allowed.
 */
export function checkRegionTopology(layer: RegionLayer, options: TopologyOptions = {}): TopologyProblem[] {
  const tolerance = options.tolerance ?? 1e-9
  const key = keyer(tolerance)
  const problems: TopologyProblem[] = []
  const ids = new Set<string>()
  for (const region of layer.regions) {
    if (ids.has(region.id)) problems.push({region: region.id, kind: 'duplicate', message: 'duplicate region id'})
    ids.add(region.id)
  }
  const byId = new Map(layer.regions.map(r => [r.id, r]))
  for (const region of layer.regions) {
    if (region.parent !== undefined && !ids.has(region.parent)) problems.push({region: region.id, kind: 'parent', message: `unknown parent ${region.parent}`})
    const seen = new Set<string>()
    for (let at: Region | undefined = region; at?.parent; at = byId.get(at.parent)) {
      if (seen.has(at.id)) {problems.push({region: region.id, kind: 'parent', message: 'parent cycle'}); break}
      seen.add(at.id)
    }
    for (const polygon of polygonsOf(region)) for (const ring of polygon) {
      if (new Set(open(ring).map(key)).size < 3 || Math.abs(signedArea(ring.length && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1]) ? [...ring, ring[0]] : ring)) <= tolerance * tolerance)
        problems.push({region: region.id, kind: 'degenerate', message: 'ring has fewer than three distinct vertices or no area'})
    }
  }

  // Segments in a uniform grid for pairwise tests.
  type Segment = {region: string; level: number; a: Position; b: Position}
  const segments: Segment[] = []
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  // Sub-regions are compared only with regions of the same depth: a parent and its children overlap by design.
  const depth = (region: Region) => {let d = 0; for (let at = region; at.parent && d < 64; d++) at = byId.get(at.parent) ?? at; return d}
  for (const region of layer.regions) {
    const level = depth(region)
    for (const polygon of polygonsOf(region)) for (const raw of polygon) {
      const ring = open(raw)
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length]
        if (key(a) === key(b)) continue
        segments.push({region: region.id, level, a, b})
        minX = Math.min(minX, a[0], b[0]); maxX = Math.max(maxX, a[0], b[0]); minY = Math.min(minY, a[1], b[1]); maxY = Math.max(maxY, a[1], b[1])
      }
    }
  }
  const cells = Math.max(1, Math.ceil(Math.sqrt(segments.length / 4)))
  const cw = (maxX - minX) / cells || 1, ch = (maxY - minY) / cells || 1
  const grid = new Map<number, number[]>()
  segments.forEach((s, index) => {
    const x0 = Math.floor((Math.min(s.a[0], s.b[0]) - minX) / cw), x1 = Math.floor((Math.max(s.a[0], s.b[0]) - minX) / cw)
    const y0 = Math.floor((Math.min(s.a[1], s.b[1]) - minY) / ch), y1 = Math.floor((Math.max(s.a[1], s.b[1]) - minY) / ch)
    for (let x = x0; x <= Math.min(x1, cells); x++) for (let y = y0; y <= Math.min(y1, cells); y++) {
      const k = x * (cells + 1) + y
      const list = grid.get(k)
      if (list) list.push(index); else grid.set(k, [index])
    }
  })
  const eps = tolerance * tolerance
  const reported = new Set<string>()
  const report = (p: TopologyProblem) => {
    const k = `${p.kind}|${[p.region, p.other ?? ''].sort().join('|')}`
    if (!reported.has(k)) {reported.add(k); problems.push(p)}
  }
  for (const list of grid.values()) for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const s = segments[list[i]], t = segments[list[j]]
    if (s.level !== t.level && s.region !== t.region) continue
    if (segmentsConflict(s.a, s.b, t.a, t.b, eps)) {
      report(s.region === t.region ? {region: s.region, kind: 'self-intersection', message: 'edges cross'} : {region: s.region, other: t.region, kind: 'overlap', message: 'boundaries cross'})
      continue
    }
    if (s.region === t.region) continue
    for (const [p, a, b, owner, other] of [[s.a, t.a, t.b, s.region, t.region], [t.a, s.a, s.b, t.region, s.region]] as const)
      if (onSegmentInterior(p, a, b, tolerance)) report({region: owner, other, kind: 't-junction', message: `vertex lies on a boundary edge of ${other} without a matching vertex`})
  }

  // Shared edges traversed in the same direction mean the regions lie on the same side: overlap.
  const levels = new Map(layer.regions.map(r => [r.id, depth(r)]))
  for (const list of regionEdges(layer, key).values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j]
      if (a.region !== b.region && a.forward === b.forward && levels.get(a.region) === levels.get(b.region)) report({region: a.region, other: b.region, kind: 'overlap', message: 'regions lie on the same side of a shared edge'})
    }
  }
  // Containment without crossing edges (bounding boxes first).
  const bbox = (region: Region) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const polygon of polygonsOf(region)) for (const p of polygon[0] ?? []) {x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1])}
    return [x0, y0, x1, y1]
  }
  const interiors = layer.regions.map(region => ({region, level: depth(region), box: bbox(region), points: polygonsOf(region).map(interiorPoint).filter((p): p is Position => !!p)}))
  const sorted = [...interiors].sort((a, b) => a.box[0] - b.box[0])
  for (const a of interiors) for (const p of a.points) {
    for (const b of sorted) {
      if (b.box[0] > p[0]) break
      if (b.region.id === a.region.id || b.level !== a.level || p[0] > b.box[2] || p[1] < b.box[1] || p[1] > b.box[3]) continue
      if (polygonsOf(b.region).some(polygon => pointInRings(p, polygon))) report({region: a.region.id, other: b.region.id, kind: 'overlap', message: `lies inside ${b.region.id}`})
    }
  }

  if (layer.adjacency) {
    const actual = regionAdjacency(layer, options)
    for (const [region, declared] of Object.entries(layer.adjacency)) {
      const found = new Set(actual.get(region) ?? [])
      for (const n of declared) if (!found.has(n) && levels.get(n) === levels.get(region)) problems.push({region, other: n, kind: 'adjacency', message: `declared neighbour ${n} shares no edge`})
      for (const n of found) if (!declared.includes(n) && !(layer.adjacency[n] ?? []).includes(region)) problems.push({region, other: n, kind: 'adjacency', message: `shares an edge with ${n} but is not declared adjacent`})
    }
  }
  return problems
}

/**
 * Returns a copy whose vertices within `tolerance` of a vertex of another region are moved onto
 * it, and whose edges gain a vertex wherever another region's vertex lies on them, so shared
 * boundaries match exactly. The input layer is not modified.
 */
export function snapRegionLayer(layer: RegionLayer, tolerance: number): RegionLayer {
  const anchors: Position[] = []
  for (const region of layer.regions) for (const polygon of polygonsOf(region)) for (const ring of polygon) for (const p of open(ring)) anchors.push(p)
  const cell = tolerance * 4
  const grid = new Map<string, Position[]>()
  const cellKey = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`
  const snapped: Position[] = []
  const snap = (p: Position): Position => {
    const cx = Math.floor(p[0] / cell), cy = Math.floor(p[1] / cell)
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const q of grid.get(`${cx + dx},${cy + dy}`) ?? [])
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= tolerance) return q
    const copy: Position = [p[0], p[1]]
    const k = cellKey(p[0], p[1])
    const list = grid.get(k)
    if (list) list.push(copy); else grid.set(k, [copy])
    snapped.push(copy)
    return copy
  }
  anchors.forEach(snap)
  const splitRing = (ring: Ring): Ring => {
    const pts = open(ring).map(snap)
    const out: Ring = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length]
      out.push([a[0], a[1]])
      const inner = snapped.filter(p => p !== a && p !== b && onSegmentInterior(p, a, b, tolerance))
        .map(p => ({p, t: ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)}))
        .sort((x, y) => x.t - y.t)
      for (const {p} of inner) out.push([p[0], p[1]])
    }
    out.push([out[0][0], out[0][1]])
    return out
  }
  return {...layer, regions: layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon', coordinates: region.geometry.coordinates.map(splitRing)}
    : {type: 'MultiPolygon', coordinates: region.geometry.coordinates.map(p => p.map(splitRing))}}))}
}

/** Assignments in force at an age, grouped by region (several holders can share a region). */
export function regionHoldersAt(assignments: readonly RegionAssignment[], bp: number, layer?: string): Map<string, RegionAssignment[]> {
  const out = new Map<string, RegionAssignment[]>()
  for (const a of assignments) {
    if (layer && a.layer !== layer) continue
    if (!(bp <= a.time.older && bp >= a.time.younger)) continue
    const list = out.get(a.region)
    if (list) list.push(a); else out.set(a.region, [a])
  }
  return out
}
/** Regions held by one holder at an age. */
export function holdingsAt(assignments: readonly RegionAssignment[], holder: ContentRef, bp: number): string[] {
  return assignments.filter(a => a.holder === holder && bp <= a.time.older && bp >= a.time.younger).map(a => a.region)
}
/** The partition in force at an age, when a world keeps one layer per period. */
export function layerAt(layers: readonly RegionLayer[], bp: number): RegionLayer | undefined {
  const timed = layers.filter(l => l.time && bp <= l.time.older && bp >= l.time.younger)
  return timed.sort((a, b) => (a.time!.older - a.time!.younger) - (b.time!.older - b.time!.younger))[0] ?? layers.find(l => !l.time)
}
/** Child regions of a parent (for drill-down from continent to zone). */
export function regionChildren(layer: RegionLayer, parent: string | null): Region[] {
  return layer.regions.filter(r => (r.parent ?? null) === parent)
}
