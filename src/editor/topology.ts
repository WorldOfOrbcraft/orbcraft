// Topology-keeping edits (0.18.0): features that share a vertex or an edge (two regions either side of a border, a
// river along it) keep sharing it. Shared means exactly the same coordinates, as a partition drawn with snapping has
// them (`snapPointer` puts a vertex on another exactly). Each function returns a `replace-features` command and
// changes nothing it is given; the editor (`VectorEditorOptions.topology`) and the tools (`./tools`) use them, and a
// host can execute them itself.
import {geoContains} from 'd3-geo'
import type {Geometry, Polygon, Position} from 'geojson'
import type {LonLat, VectorFeature} from '../core/types'
import {kindOf, partsOf, withParts, type VectorCommand, type VertexRef} from './vector'
import {fixWinding, selfIntersection} from './validate'
import {angleBetween} from './sphere'
import {ringsContain, type EditSurface} from './plane'

/** A vertex of a feature. */
export interface FeatureVertex {featureId: string; vertex: VertexRef}

const MINIMUM = {point: 1, line: 2, polygon: 3} as const

/**
 * Every vertex of the lines and polygons at `position` (exactly, or within `tolerance` in each coordinate): the
 * vertices that move together when one of them is dragged. A polygon ring's closing repeat is not counted apart.
 * One pass over the coordinates, no allocation per vertex.
 */
export function sharedVertices(features: readonly VectorFeature[], position: Position, tolerance = 0): FeatureVertex[] {
  const out: FeatureVertex[] = [], x = position[0], y = position[1]
  const scan = (id: string, ring: Position[], closed: boolean, part: number, r: number) => {
    for (let i = 0, n = closed ? ring.length - 1 : ring.length; i < n; i++) {
      const p = ring[i]
      if (Math.abs(p[0] - x) <= tolerance && Math.abs(p[1] - y) <= tolerance) out.push({featureId: id, vertex: {part, ring: r, index: i}})
    }
  }
  // The coordinates as they are, without the copies partsOf makes.
  for (const {id, geometry: g} of features) {
    if (g.type === 'LineString') scan(id, g.coordinates, false, 0, 0)
    else if (g.type === 'MultiLineString') for (let p = 0; p < g.coordinates.length; p++) scan(id, g.coordinates[p], false, p, 0)
    else if (g.type === 'Polygon') for (let r = 0; r < g.coordinates.length; r++) scan(id, g.coordinates[r], true, 0, r)
    else if (g.type === 'MultiPolygon') for (let p = 0; p < g.coordinates.length; p++) for (let r = 0; r < g.coordinates[p].length; r++) scan(id, g.coordinates[p][r], true, p, r)
  }
  return out
}

/** Changes rings of the features named in `edits`, copying only the rings that change. */
function editRings(features: readonly VectorFeature[], ids: Iterable<string>, change: (feature: VectorFeature, ring: Position[], part: number, r: number) => Position[] | null): VectorFeature[] {
  const replace: VectorFeature[] = [], wanted = new Set(ids)
  for (const feature of features) {
    if (!wanted.has(feature.id)) continue
    const closed = kindOf(feature.geometry) === 'polygon'
    let changed = false
    const parts = partsOf(feature.geometry).map((rings, part) => rings.map((ring, r) => {
      const open = closed ? ring.slice(0, -1) : ring
      const next = change(feature, open, part, r)
      if (!next) return ring
      changed = true
      return closed ? [...next, next[0]] : next
    }))
    if (changed) replace.push({...feature, geometry: withParts(feature.geometry, parts)})
  }
  return replace
}

/**
 * Moves a vertex and every vertex shared with it (`sharedVertices` of its position) to `to`: both regions either side
 * of a border, and a line along it, follow. `vertices` is what `sharedVertices` gave (work it out once per drag).
 */
export function moveSharedVertex(features: readonly VectorFeature[], vertices: readonly FeatureVertex[], to: Position): VectorCommand {
  const at: LonLat = [to[0], to[1]]
  const replace = editRings(features, vertices.map(v => v.featureId), (feature, ring, part, r) => {
    let next: Position[] | null = null
    for (const {featureId, vertex} of vertices) if (featureId === feature.id && vertex.part === part && vertex.ring === r) {
      if (vertex.index >= ring.length) throw RangeError('No such vertex')
      ;(next ??= ring.slice())[vertex.index] = at
    }
    return next
  })
  return {type: 'replace-features', replace}
}

/**
 * Deletes a vertex and every vertex shared with it. Throws when a ring or line would be left with too few vertices.
 */
export function deleteSharedVertex(features: readonly VectorFeature[], vertices: readonly FeatureVertex[]): VectorCommand {
  const replace = editRings(features, vertices.map(v => v.featureId), (feature, ring, part, r) => {
    const gone = vertices.filter(v => v.featureId === feature.id && v.vertex.part === part && v.vertex.ring === r).map(v => v.vertex.index)
    if (!gone.length) return null
    const next = ring.filter((_, i) => !gone.includes(i)), kind = kindOf(feature.geometry)
    if (next.length < MINIMUM[kind]) throw Error(`A ${kind} needs at least ${MINIMUM[kind]} vertices`)
    return next
  })
  return {type: 'replace-features', replace}
}

const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
/**
 * Puts a vertex at `at` into the edge of `featureId` before `edge.index` (as `insert-vertex`), and into every edge of
 * the other lines and polygons that runs between the same two vertices, either way: a vertex added to a border is
 * added to the regions on both sides of it.
 */
export function insertSharedVertex(features: readonly VectorFeature[], featureId: string, edge: VertexRef, at: Position): VectorCommand {
  const feature = features.find(f => f.id === featureId)
  if (!feature) throw Error(`No feature ${featureId}`)
  const closed = kindOf(feature.geometry) === 'polygon', ring = partsOf(feature.geometry)[edge.part]?.[edge.ring]
  const count = ring ? (closed ? ring.length - 1 : ring.length) : 0
  if (!ring || edge.index < 1 || edge.index > (closed ? count : count - 1)) throw RangeError('No such edge')
  const a = ring[edge.index - 1], b = ring[edge.index % count], point: LonLat = [at[0], at[1]]
  // Only features with a vertex at one end can have the edge.
  const ids = new Set(sharedVertices(features, a).map(v => v.featureId))
  ids.add(featureId)
  const replace = editRings(features, ids, (f, open) => {
    const shut = kindOf(f.geometry) === 'polygon'
    let next: Position[] | null = null
    for (let i = (shut ? open.length : open.length - 1) - 1; i >= 0; i--) {
      const p = open[i], q = open[(i + 1) % open.length]
      if ((same(p, a) && same(q, b)) || (same(p, b) && same(q, a))) (next ??= open.slice()).splice(i + 1, 0, point)
    }
    return next
  })
  return {type: 'replace-features', replace}
}

export interface SplitOptions {
  surface?: EditSurface
  /** The part of a MultiPolygon to cut. Default 0. */
  part?: number
  /**
   * How far an end of the cut may lie from the boundary to be put on it: degrees of arc on the sphere (default 1e-6,
   * about 0.1 m on the Earth), the host's units on a plane (default a billionth of the size of the ring).
   */
  tolerance?: number
  /** Whether the region on the other side of a border the cut ends on gets the end vertex too. Default true. */
  shared?: boolean
}

/** Where a position lies on a ring: the vertex it is, or the edge it lies on, or null. */
function locate(ring: readonly Position[], p: Position, surface: EditSurface, tolerance: number): {vertex: number} | {edge: number} | null {
  for (let i = 0; i < ring.length; i++) if (same(ring[i], p)) return {vertex: i}
  let best = -1, bestD = tolerance
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    let d: number
    if (surface === 'plane') {
      const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy
      const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0
      d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy)
    } else {
      // How much longer the way through p is than the arc: about the distance from the arc times its sine's share.
      const ab = angleBetween(a, b), ap = angleBetween(a, p), pb = angleBetween(p, b)
      d = ap > ab || pb > ab ? Infinity : Math.sqrt(Math.max(0, 2 * (ap + pb - ab) * Math.min(ap, pb))) * 180 / Math.PI
    }
    if (d <= bestD) {bestD = d; best = i}
  }
  return best < 0 ? null : {edge: best + 1}
}

function contains(rings: Position[][], p: Position, surface: EditSurface) {
  return surface === 'plane' ? ringsContain(rings, p) : geoContains({type: 'Polygon', coordinates: rings} as Polygon, p as [number, number])
}

/**
 * Cuts a polygon in two along `cut`, a path whose two ends lie on the outer ring of the part (on a vertex, or on an edge,
 * where a vertex is added: to the region across the border too unless `shared: false`) and whose other vertices lie
 * inside. The feature keeps its id, properties and the piece that runs from the cut's first end along the boundary
 * (in the ring's order) to its last end; a feature `newId` with the same properties, placed after it, takes the other
 * piece (a Polygon). Holes go with the piece that holds them.
 * The two pieces share the cut's vertices exactly. Throws when the cut does not part the region cleanly (an end off
 * the boundary, both ends on one vertex, a vertex outside, or a piece whose edges cross).
 */
export function splitRegion(features: readonly VectorFeature[], featureId: string, cut: readonly Position[], newId: string, options: SplitOptions = {}): VectorCommand {
  const surface = options.surface ?? 'sphere', partIndex = options.part ?? 0
  if (cut.length < 2) throw Error('A cut needs two ends')
  if (features.some(f => f.id === newId)) throw Error(`Duplicate feature id ${newId}`)
  let working = features
  const commands: VectorCommand[] = []
  const ringOf = () => {
    const feature = working.find(f => f.id === featureId)
    if (!feature) throw Error(`No feature ${featureId}`)
    if (kindOf(feature.geometry) !== 'polygon') throw Error('splitRegion takes a Polygon or MultiPolygon')
    const rings = partsOf(feature.geometry)[partIndex]
    if (!rings) throw RangeError('No such part')
    return {feature, rings, outer: rings[0].slice(0, -1)}
  }
  const ends: number[] = []
  for (const end of [cut[0], cut.at(-1)!]) {
    let {outer} = ringOf()
    const size = surface === 'plane' ? Math.max(...outer.map(p => Math.abs(p[0])), ...outer.map(p => Math.abs(p[1])), 1) : 1
    const where = locate(outer, end, surface, options.tolerance ?? (surface === 'plane' ? 1e-9 * size : 1e-6))
    if (!where) throw Error('An end of the cut does not lie on the boundary of the region')
    if ('edge' in where) {
      const edge = {part: partIndex, ring: 0, index: where.edge}
      const insert: VectorCommand = options.shared === false ? {type: 'insert-vertex', featureId, vertex: edge, at: [end[0], end[1]]} : insertSharedVertex(working, featureId, edge, end)
      commands.push(insert)
      working = applyLocal(working, insert)
      // An end added before the one found already moves it up by one.
      if (ends.length && ends[0] >= where.edge) ends[0]++
      ends.push(where.edge)
      outer = ringOf().outer
    } else ends.push(where.vertex)
  }
  const {feature, rings, outer} = ringOf(), [i, j] = ends, n = outer.length
  if (i === j) throw Error('The cut must end on another vertex than it starts')
  const inner = cut.slice(1, -1).map(p => [p[0], p[1]] as Position)
  const walk = (from: number, to: number) => {const out: Position[] = []; for (let k = from; ; k = (k + 1) % n) {out.push(outer[k]); if (k === to) return out}}
  const left = [...walk(i, j), ...inner.slice().reverse()], right = [...walk(j, i), ...inner]
  // The cut must run inside: its vertices, and the middle of each of its segments.
  const whole = rings
  for (let k = 0; k + 1 < cut.length; k++) {
    const a = cut[k], b = cut[k + 1]
    const middle = surface === 'plane' ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : midArc(a, b)
    if (!contains(whole, middle, surface) || (k > 0 && !contains(whole, a, surface))) throw Error('The cut leaves the region')
  }
  const pieces = [left, right].map(ring => {
    const shell = (fixWinding({type: 'Polygon', coordinates: [[...ring, ring[0]]]}, surface) as Polygon).coordinates[0]
    return [shell] as Position[][]
  })
  for (const hole of rings.slice(1)) {
    const k = contains([pieces[0][0]], hole[0], surface) ? 0 : 1
    pieces[k].push(hole)
  }
  for (const piece of pieces) if (piece[0].length < 4 || selfIntersection(piece, surface)) throw Error('The cut does not part the region cleanly')
  const parts = partsOf(feature.geometry).slice()
  parts[partIndex] = pieces[0]
  const head: VectorFeature = {...feature, geometry: withParts(feature.geometry, parts)}
  const tail: VectorFeature = {...feature, id: newId, geometry: {type: 'Polygon', coordinates: pieces[1]}}
  const last = commands.length ? collect(working, features) : []
  return {type: 'replace-features', replace: [...last.filter(f => f.id !== featureId), head], add: [{feature: tail, after: featureId}]}
}
function midArc(a: Position, b: Position): Position {
  const RAD = Math.PI / 180, u = toUnit(a), v = toUnit(b), m = [u[0] + v[0], u[1] + v[1], u[2] + v[2]]
  return [Math.atan2(m[1], m[0]) / RAD, Math.atan2(m[2], Math.hypot(m[0], m[1])) / RAD]
}
function toUnit(p: Position) {
  const RAD = Math.PI / 180, c = Math.cos(p[1] * RAD)
  return [c * Math.cos(p[0] * RAD), c * Math.sin(p[0] * RAD), Math.sin(p[1] * RAD)]
}
/** The features of `after` that are not the same objects as in `before`. */
function collect(after: readonly VectorFeature[], before: readonly VectorFeature[]) {
  const old = new Set(before)
  return after.filter(f => !old.has(f))
}
/** Applies the two commands this module builds on, without the history. */
function applyLocal(features: readonly VectorFeature[], command: VectorCommand): readonly VectorFeature[] {
  if (command.type === 'replace-features') {
    const byId = new Map(command.replace?.map(f => [f.id, f]))
    return features.map(f => byId.get(f.id) ?? f)
  }
  if (command.type !== 'insert-vertex') throw Error('Unexpected command')
  return features.map(f => {
    if (f.id !== command.featureId) return f
    const closed = kindOf(f.geometry) === 'polygon', parts = partsOf(f.geometry).map(rings => rings.slice())
    const ring = parts[command.vertex.part][command.vertex.ring].slice(0, closed ? -1 : undefined)
    ring.splice(command.vertex.index, 0, command.at)
    parts[command.vertex.part][command.vertex.ring] = closed ? [...ring, ring[0]] : ring
    return {...f, geometry: withParts(f.geometry, parts)}
  })
}

const key = (p: Position) => p[0] + ',' + p[1]
/**
 * Joins two polygons that share a stretch of border into one: the shared edges go, `first` keeps its id and properties
 * and gets the joined geometry, `second` is removed. For MultiPolygons, the two parts that share the border join and
 * the other parts of `second` are added to `first`. Holes of both are kept. Unlike the `merge` command, which puts
 * the polygons side by side as a MultiPolygon, the border is dissolved (as `dissolveRegions` of `./content` does for a layer). Throws when they share no edge, or share more
 * than one stretch of border (that would leave a hole between them: join them in two steps, or `merge`).
 */
export function joinRegions(features: readonly VectorFeature[], first: string, second: string, surface: EditSurface = 'sphere'): VectorCommand {
  if (first === second) throw Error('A region cannot be joined with itself')
  const a = features.find(f => f.id === first), b = features.find(f => f.id === second)
  if (!a || !b) throw Error(`No feature ${a ? second : first}`)
  if (kindOf(a.geometry) !== 'polygon' || kindOf(b.geometry) !== 'polygon') throw Error('joinRegions takes polygons')
  const pa = partsOf(a.geometry), pb = partsOf(b.geometry)
  for (let i = 0; i < pa.length; i++) for (let j = 0; j < pb.length; j++) {
    const joined = joinRings(pa[i][0].slice(0, -1), pb[j][0].slice(0, -1))
    if (!joined) continue
    const rings = [[...joined, joined[0]], ...pa[i].slice(1), ...pb[j].slice(1)]
    if (selfIntersection(rings, surface)) throw Error('The joined region would cross itself')
    const parts = [...pa.slice(0, i), rings, ...pa.slice(i + 1), ...pb.filter((_, k) => k !== j)]
    const geometry: Geometry = parts.length === 1 ? {type: 'Polygon', coordinates: parts[0]} : {type: 'MultiPolygon', coordinates: parts}
    return {type: 'replace-features', replace: [{...a, geometry}], remove: [second]}
  }
  throw Error('The regions share no edge')
}
/** The outer ring of two rings joined along the one stretch of edges they share (run opposite ways), or null. */
function joinRings(x: Position[], y: Position[]): Position[] | null {
  const n = x.length, m = y.length, edges = new Map<string, number>()
  for (let k = 0; k < m; k++) edges.set(key(y[k]) + '|' + key(y[(k + 1) % m]), k)
  // shared[k]: x's edge from k to k + 1 is y's edge from k + 1 to k.
  const shared = Array.from({length: n}, (_, k) => edges.has(key(x[(k + 1) % n]) + '|' + key(x[k])))
  const count = shared.filter(Boolean).length
  if (!count) return null
  if (count === n) throw Error('The regions are the same ring')
  let start = -1, runs = 0
  for (let k = 0; k < n; k++) if (shared[k] && !shared[(k - 1 + n) % n]) {runs++; start = k}
  if (runs > 1) throw Error('The regions share more than one stretch of border')
  let end = start
  while (shared[end]) end = (end + 1) % n
  // x from the end of the shared stretch round to its start; then y between them, the shared edges left out.
  const out: Position[] = []
  for (let k = end; ; k = (k + 1) % n) {out.push(x[k]); if (k === start) break}
  const t = edges.get(key(x[(start + 1) % n]) + '|' + key(x[start]))! + 1, u = edges.get(key(x[end]) + '|' + key(x[(end - 1 + n) % n]))!
  for (let k = t % m; (k = (k + 1) % m) !== u;) out.push(y[k])
  return out.filter((p, k) => k === 0 || !same(p, out[k - 1]))
}
