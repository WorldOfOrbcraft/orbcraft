// Topology-keeping edits (0.18.0): features that share a vertex or an edge (two regions either side of a border, a
// river along it) keep sharing it. Shared means exactly the same coordinates, as a partition drawn with snapping has
// them (`snapPointer` puts a vertex on another exactly). Each function returns a `replace-features` command and
// changes nothing it is given; the editor (`VectorEditorOptions.topology`) and the tools (`./tools`) use them, and a
// host can execute them itself.
import {geoContains} from 'd3-geo'
import type {Geometry, Polygon, Position} from '../core/geojson'
import type {LonLat, VectorFeature} from '../core/types'
import {kindOf, partsOf, withParts, type VectorCommand, type VertexRef} from './vector'
import {fixWinding, selfIntersection} from './validate'
import {angleBetween} from './sphere'
import {ringsContain, type EditSurface} from './plane'
import {cross3, fromUnitVector, toUnitVector, vectorAngle} from '../core/sphereMath'
import {DEG} from '../core/angles'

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
  const u = toUnitVector(a), v = toUnitVector(b)
  return fromUnitVector([u[0] + v[0], u[1] + v[1], u[2] + v[2]])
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

/**
 * The nearest vertex of the lines and polygons within `tolerance` of `p` (degrees of arc on the sphere, the host's
 * units on a plane), else the nearest point within it on one of their edges (on the sphere, on the great-circle arc
 * the edge is), else `p` itself (0.49). A vertex is returned as the very coordinates it has, so a snapped position is
 * shared exactly. On a tie the feature listed first wins.
 */
export function snapPosition(features: readonly VectorFeature[], p: Position, tolerance: number, surface: EditSurface = 'plane'): {position: Position; to: 'vertex' | 'edge' | 'none'; featureId?: string} {
  if (!(tolerance > 0)) return {position: p, to: 'none'}
  const sphere = surface === 'sphere', u = sphere ? toUnitVector(p) : undefined
  const distance = (q: Position) => sphere ? vectorAngle(u!, toUnitVector(q)) * DEG : Math.hypot(q[0] - p[0], q[1] - p[1])
  let best: Position | undefined, bestD = tolerance, bestId: string | undefined
  const better = (d: number) => d < bestD || (best === undefined && d <= bestD)
  for (const {id, geometry} of features) for (const {positions, closed} of ringsOfFeature(geometry)) {
    for (let i = 0, n = closed ? positions.length - 1 : positions.length; i < n; i++) {
      const q = positions[i], d = distance(q)
      if (better(d)) {bestD = d; best = q; bestId = id}
    }
  }
  if (best) return {position: best, to: 'vertex', featureId: bestId}
  for (const {id, geometry} of features) for (const {positions} of ringsOfFeature(geometry)) {
    for (let i = 0; i + 1 < positions.length; i++) {
      const a = positions[i], b = positions[i + 1]
      let at: Position
      if (sphere) {
        // The foot of p on the great circle through a and b, kept when it lies between them.
        const va = toUnitVector(a), vb = toUnitVector(b), n = normalize(Array.from(cross3(va, vb)))
        if (!n) continue
        const k = u![0] * n[0] + u![1] * n[1] + u![2] * n[2], foot = normalize([u![0] - k * n[0], u![1] - k * n[1], u![2] - k * n[2]])
        if (!foot || vectorAngle(va, foot) + vectorAngle(foot, vb) > vectorAngle(va, vb) + 1e-12) continue
        at = fromUnitVector(foot)
      } else {
        const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy
        const t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0
        at = [a[0] + t * dx, a[1] + t * dy]
      }
      const d = distance(at)
      if (better(d)) {bestD = d; best = at; bestId = id}
    }
  }
  return best ? {position: best, to: 'edge', featureId: bestId} : {position: p, to: 'none'}
}
function normalize(v: number[]): number[] | null {
  const l = Math.hypot(v[0], v[1], v[2])
  return l > 1e-15 ? [v[0] / l, v[1] / l, v[2] / l] : null
}
function ringsOfFeature(geometry: Geometry): {positions: Position[]; closed: boolean}[] {
  if (geometry.type === 'LineString') return [{positions: geometry.coordinates, closed: false}]
  if (geometry.type === 'MultiLineString') return geometry.coordinates.map(positions => ({positions, closed: false}))
  if (geometry.type === 'Polygon') return geometry.coordinates.map(positions => ({positions, closed: true}))
  if (geometry.type === 'MultiPolygon') return geometry.coordinates.flatMap(rings => rings.map(positions => ({positions, closed: true})))
  return []
}

export interface ReshapeOptions {
  surface?: EditSurface
  /**
   * Snap distance (coordinate units): `from` and `to` go to the nearest vertex of the region within it (or onto its
   * boundary, where a shared vertex is added), and each vertex of `path` to the nearest vertex of any feature within it.
   * Default 0: `from` and `to` must be vertices of the region and the path is taken as it is.
   */
  snap?: number
  /** Which way round the ring the replaced stretch runs from `from`: `forward` (the ring's order), `backward`, or `shorter` (default: fewer vertices; forward on a tie). */
  direction?: 'forward' | 'backward' | 'shorter'
}

/**
 * Redraws a stretch of a region's boundary (0.49): the vertices of a ring of `featureId` from `from` to `to` give way
 * to `path` (its inner vertices; ends equal to `from` and `to` are dropped). Every other line or polygon that runs
 * along the whole stretch, either way, gets the same new course, so a border shared by two regions (and a river drawn
 * along it) stays shared. Throws when a neighbour shares only part of the stretch (it crosses a junction: reshape up
 * to the junction), when an inner vertex of the stretch is a vertex of anything else, or when a ring would cross
 * itself or keep too few vertices. Returns a `replace-features` command; nothing given is changed.
 */
export function reshapeBorder(features: readonly VectorFeature[], featureId: string, from: Position, to: Position, path: readonly Position[], options: ReshapeOptions = {}): VectorCommand {
  const surface = options.surface ?? 'sphere', snap = options.snap ?? 0
  let working = features
  const inserted: VectorCommand[] = []
  const regionOf = () => {
    const feature = working.find(f => f.id === featureId)
    if (!feature) throw Error(`No feature ${featureId}`)
    if (kindOf(feature.geometry) !== 'polygon') throw Error('reshapeBorder takes a Polygon or MultiPolygon')
    return feature
  }
  // Put both ends on vertices of the region: snapped to one, or added on an edge (shared with the region across it).
  const ends: Position[] = []
  for (const end of [from, to]) {
    const feature = regionOf()
    let at = end
    if (snap > 0) at = snapPosition([feature], end, snap, surface).position
    if (!sharedVertices([feature], at).length) {
      let placed = false
      partsOf(feature.geometry).forEach((rings, part) => rings.forEach((ring, r) => {
        if (placed) return
        const where = locate(ring.slice(0, -1), at, surface, snap > 0 ? snap : 0)
        if (where && 'edge' in where) {
          const command = insertSharedVertex(working, featureId, {part, ring: r, index: where.edge}, at)
          inserted.push(command)
          working = applyLocal(working, command)
          placed = true
        }
      }))
      if (!placed) throw Error('An end of the stretch is not on the boundary of the region')
    }
    ends.push(at)
  }
  const [a, b] = ends
  if (same(a, b)) throw Error('The stretch must end on another vertex than it starts')
  const region = regionOf()
  // The ring that has both ends.
  let found: {part: number; ring: number; i: number; j: number; n: number} | undefined
  partsOf(region.geometry).forEach((rings, part) => rings.forEach((ring, r) => {
    const open = ring.slice(0, -1), i = open.findIndex(p => same(p, a)), j = open.findIndex(p => same(p, b))
    if (!found && i >= 0 && j >= 0) found = {part, ring: r, i, j, n: open.length}
  }))
  if (!found) throw Error('The ends of the stretch are not on one ring of the region')
  const {i, j, n} = found
  const forwardCount = (j - i + n) % n, backwardCount = (i - j + n) % n
  const direction = options.direction ?? 'shorter'
  const forward = direction === 'forward' || (direction === 'shorter' && forwardCount <= backwardCount)
  // The stretch as positions, in the ring's order; the path runs the same way.
  let inner = path.map(p => [p[0], p[1]] as Position)
  if (inner.length && same(inner[0], a)) inner = inner.slice(1)
  if (inner.length && same(inner[inner.length - 1], b)) inner = inner.slice(0, -1)
  if (snap > 0) inner = inner.map(p => snapPosition(working, p, snap, surface).position)
  const ring = partsOf(region.geometry)[found.part][found.ring].slice(0, -1)
  const walk = (s: number, count: number) => Array.from({length: count + 1}, (_, k) => ring[(s + k) % n])
  const stretch = forward ? walk(i, forwardCount) : walk(j, backwardCount)
  const course = forward ? inner : inner.slice().reverse()
  // Inner vertices of the stretch must belong to the stretch alone.
  const innerKeys = new Set(stretch.slice(1, -1).map(key))
  const edgeKeys = new Set<string>()
  for (let k = 0; k + 1 < stretch.length; k++) {edgeKeys.add(key(stretch[k]) + '|' + key(stretch[k + 1])); edgeKeys.add(key(stretch[k + 1]) + '|' + key(stretch[k]))}
  const targets = new Set<string>([featureId])
  for (const other of working) {
    if (other.id === featureId) continue
    const kind = kindOf(other.geometry)
    if (kind === 'point') continue
    let shares = 0, runs = 0
    for (const rings of partsOf(other.geometry)) for (const each of rings) {
      const open = kind === 'polygon' ? each.slice(0, -1) : each, m = open.length
      for (let k = 0; k < (kind === 'polygon' ? m : m - 1); k++) if (edgeKeys.has(key(open[k]) + '|' + key(open[(k + 1) % m]))) shares++
      if (runOf(open, stretch, kind === 'polygon')) runs++
    }
    if (!shares) {
      for (const rings of partsOf(other.geometry)) for (const each of rings) for (const p of each) if (innerKeys.has(key(p))) throw Error(`A vertex of the stretch is also a vertex of ${other.id}`)
      continue
    }
    if (!runs || shares !== runs * (stretch.length - 1)) throw Error(`${other.id} shares only part of the stretch: reshape up to the junction`)
    targets.add(other.id)
  }
  const replace = editRings(working, targets, (feature, open, part, r) => {
    const closed = kindOf(feature.geometry) === 'polygon'
    const run = feature.id === featureId ? (part === found!.part && r === found!.ring ? runOf(open, stretch, true) : null) : runOf(open, stretch, closed)
    if (!run) return null
    const replacement = run.reversed ? course.slice().reverse() : course
    const out: Position[] = []
    // Keep the ring from the end of the run round to its start, then the new course.
    const m = open.length, len = stretch.length - 1
    if (closed) {
      for (let k = 0; k <= m - len; k++) out.push(open[(run.start + len + k) % m])
      out.push(...replacement)
    } else {
      out.push(...open.slice(0, run.start + 1), ...replacement, ...open.slice(run.start + len))
    }
    const minimum = closed ? 3 : 2
    if (out.length < minimum) throw Error(`A ${closed ? 'ring' : 'line'} would keep fewer than ${minimum} vertices`)
    if (closed && selfIntersection([[...out, out[0]]], surface)) throw Error(`The new course makes ${feature.id} cross itself`)
    return out
  })
  // Features changed by an inserted end but not by the reshape keep the inserted vertex.
  const changed = new Set(replace.map(f => f.id))
  const extra = inserted.length ? collect(working, features).filter(f => !changed.has(f.id)) : []
  return {type: 'replace-features', replace: [...extra, ...replace]}
}
/** Where `stretch` runs along a ring or line (as consecutive vertices, either way), or null. */
function runOf(open: readonly Position[], stretch: readonly Position[], closed: boolean): {start: number; reversed: boolean} | null {
  const m = open.length, len = stretch.length - 1
  for (let s = 0; s < m; s++) {
    for (const reversed of [false, true]) {
      let ok = true
      for (let k = 0; k <= len && ok; k++) {
        const at = s + k
        if (!closed && at >= m) {ok = false; break}
        ok = same(open[at % m], stretch[reversed ? len - k : k])
      }
      if (ok) return {start: s, reversed}
    }
  }
  return null
}
