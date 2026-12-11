import type {MultiPolygon, Polygon, Position} from 'geojson'
import type {Region, RegionLayer} from './types'
import {decodeRegionTopology, EncodingCheckError, type EncodingCheck, type EncodingProblem} from './encode'
import {rankRegionTopology, topologyAtLevel, type DetailLevels} from './simplify'
import {buildRegionTopology, topologyToLayers, type RegionTopology} from './topology'
import {checkRegionTopology, snapRegionLayer, type TopologyProblem} from './regions'
import {groupBy, indexRings, openLength, polygonsOf, SegmentGrid, type Ring} from './kernel'

/**
 * Topology repair of a region layer (#94, `/content/repair`). Rounding coordinates to a few
 * digits (to make files smaller) moves every vertex up to half a step, and neighbouring
 * boundaries that met exactly can then cross, a narrow neck can twist into a figure eight, a
 * vertex can end up beside the edge it lay on, and a sliver can collapse. `repairRegionLayer`
 * rounds (when asked), then repeats until `checkRegionTopology` finds none of these or a pass
 * limit is reached:
 *
 * 1. snap: vertices within `tolerance` of one another become one, and a vertex within
 *    `tolerance` of another region's edge is added to that edge (`snapRegionLayer`);
 * 2. node: where two edges cross, the crossing (rounded like the rest) is added to both;
 * 3. untwist: a ring that now passes a vertex twice is cut there into loops; a loop that turns
 *    the other way than the ring is removed where it lies outside the ring (the twist of a
 *    figure eight) and kept as a hole where it lies inside (the ground was not the region's:
 *    its winding is 0), loops without area (spikes) are removed, the rest stay (an exterior
 *    that splits becomes several polygons);
 * 4. overlaps: where two regions of the same depth still cover the same ground, one of them
 *    gives it up (`overlap`): it is cut along the other's boundary.
 *
 * The report says what was done to which region and how much area moved (in frame units
 * squared: square degrees on a sphere frame), and lists what `checkRegionTopology` still finds
 * (`remaining`; problems that are not geometry, such as an unknown parent, are never touched).
 * Coordinates are only rounded, merged or added; with `digits` every output coordinate is on
 * the grid. The input layer is never modified; regions that needed nothing keep their rounded
 * geometry. Work is planar in the frame's coordinates, as `checkRegionTopology`.
 */
export interface RepairOptions {
  /** Round every coordinate to this many decimals first (`Math.round(v * 10^d) / 10^d`), and every added point too. */
  digits?: number
  /** Distance (frame units) within which vertices merge and a vertex joins an edge. Default half a rounding step with `digits`, else 1e-9. */
  tolerance?: number
  /** Tolerance of the checks (`checkRegionTopology`). Default 1e-9. */
  checkTolerance?: number
  /**
   * Which of two overlapping regions keeps the shared ground: `larger` (default, the one with the
   * larger area keeps it), `smaller`, `first` (the one listed first), or a function that returns
   * the id of the one that keeps it.
   */
  overlap?: 'larger' | 'smaller' | 'first' | ((a: Region, b: Region) => string)
  /** Most rounds of the four steps. Default 4. */
  passes?: number
}
export interface RepairAction {
  region: string
  /**
   * `crossing`: a crossing point added to the region's boundary; `twist`: a loop that turned the
   * wrong way outside its ring removed; `hole`: a loop that turned the wrong way inside its ring
   * kept as a hole (or, in a hole, as an island): the ground it enclosed was not the region's
   * before either; `spike`: a loop or ring without area removed; `overlap`: ground given up to
   * `other`; `emptied`: nothing of the region was left.
   */
  kind: 'crossing' | 'twist' | 'hole' | 'spike' | 'overlap' | 'emptied'
  other?: string
  /** Area (frame units squared) of the loop for `twist` and `hole`, given up for `overlap`. */
  area?: number
}
export interface RepairReport {
  /** What `checkRegionTopology` found after rounding, before any repair. */
  before: TopologyProblem[]
  /** What it finds in the result. */
  remaining: TopologyProblem[]
  actions: RepairAction[]
  /** Vertices that rounding moved, and consecutive duplicates it made (removed). */
  rounded: {moved: number; merged: number}
  /** Vertices added (to edges: by snapping, and at crossings) less those merged. */
  addedVertices: number
  /** Ids of the regions whose geometry the repair changed (after rounding). */
  changed: string[]
  passes: number
}

const REPAIRABLE = new Set<TopologyProblem['kind']>(['degenerate', 'self-intersection', 'overlap', 't-junction'])
type Geometry = Polygon | MultiPolygon

function area2(ring: Ring): number {
  let s = 0
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return s
}
const closed = (ring: Ring): Ring => ring.length ? [...ring, [ring[0][0], ring[0][1]]] : ring
const open = (ring: Ring): Ring => ring.slice(0, openLength(ring))
function contains(ring: Ring, x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point strictly inside an open ring (middle of the widest span between two vertex heights). */
function innerPoint(ring: Ring): Position {
  let lo = Infinity, hi = -Infinity
  for (const p of ring) {if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]}
  const mid = (lo + hi) / 2
  let below = -Infinity, above = Infinity
  for (const p of ring) if (p[1] <= mid) {if (p[1] > below) below = p[1]} else if (p[1] < above) above = p[1]
  const y = (below + above) / 2, xs: number[] = []
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const yi = ring[i][1], yj = ring[j][1]
    if ((yi > y) !== (yj > y)) xs.push((ring[j][0] - ring[i][0]) * (y - yi) / (yj - yi) + ring[i][0])
  }
  xs.sort((a, b) => a - b)
  let best = -1, width = -1
  for (let k = 0; k + 1 < xs.length; k += 2) if (xs[k + 1] - xs[k] > width) {width = xs[k + 1] - xs[k]; best = k}
  return best < 0 ? ring[0] : [(xs[best] + xs[best + 1]) / 2, y]
}
/** Exteriors (positive area) with the holes (negative area) each smallest exterior contains; holes no exterior contains are dropped. */
function assemble(outers: Ring[], holes: Ring[]): Ring[][] {
  const polys = outers.map(ring => ({rings: [ring], area: area2(ring)}))
  for (const hole of holes) {
    // The smallest exterior larger than the hole that contains a point of it (an island inside the hole may hold that point too).
    const [x, y] = innerPoint(hole), size = Math.abs(area2(hole))
    let owner: (typeof polys)[number] | undefined
    for (const poly of polys) if (poly.area > size && (!owner || poly.area < owner.area) && contains(poly.rings[0], x, y)) owner = poly
    owner?.rings.push(hole)
  }
  return polys.map(p => p.rings)
}
const geometryOf = (polygons: Ring[][]): Geometry => polygons.length === 1
  ? {type: 'Polygon', coordinates: polygons[0].map(closed)}
  : {type: 'MultiPolygon', coordinates: polygons.map(p => p.map(closed))}
function geometryArea(geometry: Geometry): number {
  let s = 0
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) for (const ring of polygon) s += Math.abs(area2(open(ring))) * (ring === polygon[0] ? 1 : -1)
  return s / 2
}
function sameGeometry(a: Geometry, b: Geometry): boolean {
  if (a === b) return true
  if (a.type !== b.type) return false
  const pa = a.type === 'Polygon' ? [a.coordinates] : a.coordinates, pb = b.type === 'Polygon' ? [b.coordinates] : (b as MultiPolygon).coordinates
  if (pa.length !== pb.length) return false
  for (let p = 0; p < pa.length; p++) {
    if (pa[p].length !== pb[p].length) return false
    for (let r = 0; r < pa[p].length; r++) {
      const ra = pa[p][r], rb = pb[p][r]
      if (ra.length !== rb.length) return false
      for (let i = 0; i < ra.length; i++) if (ra[i][0] !== rb[i][0] || ra[i][1] !== rb[i][1]) return false
    }
  }
  return true
}

function roundLayer(layer: RegionLayer, digits: number, counts: RepairReport['rounded']): RegionLayer {
  const k = 10 ** digits, round = (v: number) => Math.round(v * k) / k
  const ring = (r: Ring): Ring => {
    const out: Ring = []
    const n = openLength(r)
    for (let i = 0; i < n; i++) {
      const x = round(r[i][0]), y = round(r[i][1])
      if (x !== r[i][0] || y !== r[i][1]) counts.moved++
      const last = out[out.length - 1]
      if (last && last[0] === x && last[1] === y) {counts.merged++; continue}
      out.push([x, y])
    }
    while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) {out.pop(); counts.merged++}
    return closed(out)
  }
  return {...layer, regions: layer.regions.map(region => ({...region, geometry: region.geometry.type === 'Polygon'
    ? {type: 'Polygon', coordinates: region.geometry.coordinates.map(ring)}
    : {type: 'MultiPolygon', coordinates: region.geometry.coordinates.map(p => p.map(ring))}}))}
}

/**
 * Adds every proper crossing of two edges to both edges, and returns the pairs of regions of the
 * same depth whose boundaries crossed: once noded, their common ground no longer shows as a
 * crossing, so it is resolved from these pairs.
 */
function nodeLayer(layer: RegionLayer, tolerance: number, round: (v: number) => number, depth: Int32Array, actions: RepairAction[]): {layer: RegionLayer; pairs: [number, number][]} {
  const index = indexRings([layer], tolerance)
  const {vertices, table, start, vertex, edge, ringRegion, rings} = index
  const edges = table.count
  const pairs: [number, number][] = []
  if (!edges) return {layer, pairs}
  let users: ReturnType<typeof groupBy> | undefined, ringOf: Int32Array | undefined
  const paired = new Set<number>(), regionCount = layer.regions.length
  const pair = (s: number, t: number) => {
    const use = users ??= groupBy(edge, vertex.length, edges)
    if (!ringOf) {ringOf = new Int32Array(vertex.length); for (let q = 0; q < rings; q++) ringOf.fill(q, start[q], start[q + 1])}
    const ringAt: Int32Array = ringOf
    for (let i = use.start[s]; i < use.start[s + 1]; i++) for (let j: number = use.start[t]; j < use.start[t + 1]; j++) {
      const a = ringRegion[ringAt[use.items[i]]], b = ringRegion[ringAt[use.items[j]]]
      if (a === b || depth[a] !== depth[b]) continue
      const code = a < b ? a * regionCount + b : b * regionCount + a
      if (!paired.has(code)) {paired.add(code); pairs.push(a < b ? [a, b] : [b, a])}
    }
  }
  const coords = new Float64Array(edges * 4)
  for (let e = 0, at = 0; e < edges; e++, at += 4) {
    coords[at] = vertices.x[table.lo[e]]; coords[at + 1] = vertices.y[table.lo[e]]; coords[at + 2] = vertices.x[table.hi[e]]; coords[at + 3] = vertices.y[table.hi[e]]
  }
  const grid = new SegmentGrid(coords, edges, tolerance)
  const eps = tolerance * tolerance
  const seen = new Set<number>()
  const splits = new Map<number, {t: number; x: number; y: number}[]>()
  const add = (e: number, t: number, x: number, y: number) => {
    const at = e * 4
    if ((x === coords[at] && y === coords[at + 1]) || (x === coords[at + 2] && y === coords[at + 3])) return
    const list = splits.get(e)
    if (list) list.push({t, x, y}); else splits.set(e, [{t, x, y}])
  }
  for (let c = 0, cells = grid.nx * grid.ny; c < cells; c++) {
    for (let i = grid.start[c], to = grid.start[c + 1]; i < to; i++) {
      const s = grid.items[i], sa = s * 4, ax = coords[sa], ay = coords[sa + 1], bx = coords[sa + 2], by = coords[sa + 3]
      const su = table.lo[s], sv = table.hi[s]
      for (let j = i + 1; j < to; j++) {
        const t = grid.items[j]
        if (table.lo[t] === su || table.lo[t] === sv || table.hi[t] === su || table.hi[t] === sv) continue
        const ta = t * 4, cx = coords[ta], cy = coords[ta + 1], dx = coords[ta + 2], dy = coords[ta + 3]
        const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
        if (!((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps))) continue
        const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
        if (!((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) continue
        const code = s < t ? s * edges + t : t * edges + s
        if (seen.has(code)) continue
        seen.add(code)
        const u = d1 / (d1 - d2), v = d3 / (d3 - d4)
        const x = round(ax + (bx - ax) * u), y = round(ay + (by - ay) * u)
        add(s, u, x, y); add(t, v, x, y)
        pair(s, t)
      }
    }
  }
  if (!splits.size) return {layer, pairs}
  let r = 0
  const noted = new Set<string>()
  const regions = layer.regions.map(region => {
    let touched = false
    const ring = (raw: Ring): Ring => {
      const n = openLength(raw), at = start[r], out: Ring = []
      for (let i = 0; i < n; i++) {
        out.push([raw[i][0], raw[i][1]])
        const e = edge[at + i], list = e < 0 ? undefined : splits.get(e)
        if (!list) continue
        const forward = vertex[at + i] === table.lo[e]
        const sorted = list.slice().sort((p, q) => forward ? p.t - q.t : q.t - p.t)
        for (const p of sorted) {
          const last = out[out.length - 1]
          if (last[0] === p.x && last[1] === p.y) continue
          out.push([p.x, p.y]); touched = true
        }
      }
      r++
      return closed(out)
    }
    const geometry: Geometry = region.geometry.type === 'Polygon'
      ? {type: 'Polygon', coordinates: region.geometry.coordinates.map(ring)}
      : {type: 'MultiPolygon', coordinates: region.geometry.coordinates.map(p => p.map(ring))}
    if (touched && !noted.has(region.id)) {noted.add(region.id); actions.push({region: region.id, kind: 'crossing'})}
    return touched ? {...region, geometry} : region
  })
  return {layer: {...layer, regions}, pairs}
}

/** An open ring cut at every vertex it passes twice: open loops, each passing no vertex twice. */
function loopsOf(ring: Ring): Ring[] {
  const loops: Ring[] = [], stack: Ring = [], at = new Map<string, number>()
  for (const p of ring) {
    const last = stack[stack.length - 1]
    if (last && last[0] === p[0] && last[1] === p[1]) continue
    const key = `${p[0]},${p[1]}`, j = at.get(key)
    if (j !== undefined) {
      loops.push(stack.slice(j))
      for (let k = j + 1; k < stack.length; k++) at.delete(`${stack[k][0]},${stack[k][1]}`)
      stack.length = j + 1
    } else {at.set(key, stack.length); stack.push(p)}
  }
  if (stack.length > 1 && stack[0][0] === stack[stack.length - 1][0] && stack[0][1] === stack[stack.length - 1][1]) stack.pop()
  loops.push(stack)
  return loops
}

/** Removes twisted loops and loops without area; returns the new geometry (null when nothing is left) or the same one. */
function untwist(region: Region, actions: RepairAction[]): Region | null {
  let changed = false
  const polygons: Ring[][] = []
  for (const polygon of polygonsOf(region)) {
    const outers: Ring[] = [], holes: Ring[] = []
    let twisted = false
    polygon.forEach((raw, k) => {
      const ring = open(raw)
      const loops = loopsOf(ring)
      const areas = loops.map(area2)
      let main = 0
      for (let i = 1; i < loops.length; i++) if (Math.abs(areas[i]) > Math.abs(areas[main])) main = i
      const sign = Math.sign(areas[main])
      const simple = loops.length === 1 && loops[0].length === ring.length
      if (simple && sign !== 0 && loops[0].length >= 3) {(k === 0 ? outers : holes).push(ring); return}
      changed = twisted = true
      const kept: Ring[] = []
      for (let i = 0; i < loops.length; i++) if (loops[i].length >= 3 && sign !== 0 && Math.sign(areas[i]) === sign) {
        kept.push(loops[i])
        // Exteriors counter-clockwise and holes clockwise from here on.
        ;(k === 0 ? outers : holes).push((k === 0) === (sign > 0) ? loops[i] : loops[i].slice().reverse())
      }
      for (let i = 0; i < loops.length; i++) {
        if (loops[i].length >= 3 && sign !== 0 && Math.sign(areas[i]) === sign) continue
        if (loops[i].length < 3 || areas[i] === 0 || sign === 0) {actions.push({region: region.id, kind: 'spike', area: 0}); continue}
        // A loop that turns the other way inside the ring takes nothing away from it but encloses ground it lacks
        // (winding 0): a hole of an exterior, an island in a hole. Outside the ring it is a twist, and goes.
        const [x, y] = innerPoint(loops[i])
        if (kept.some(loop => contains(loop, x, y))) {
          actions.push({region: region.id, kind: 'hole', area: Math.abs(areas[i]) / 2})
          if (k === 0) holes.push(areas[i] > 0 ? loops[i].slice().reverse() : loops[i])
          else outers.push(areas[i] < 0 ? loops[i].slice().reverse() : loops[i])
        } else actions.push({region: region.id, kind: 'twist', area: Math.abs(areas[i]) / 2})
      }
    })
    if (!outers.length) {changed = true; continue}
    if (!twisted) polygons.push([outers[0], ...holes])
    else polygons.push(...assemble(outers.map(o => area2(o) < 0 ? o.slice().reverse() : o), holes.map(h => area2(h) > 0 ? h.slice().reverse() : h)))
  }
  if (!changed) return region
  if (!polygons.length) return null
  return {...region, geometry: geometryOf(polygons)}
}

/** Directed edges of a geometry with its interior on the left. */
function directedEdges(geometry: Geometry): [Position, Position][] {
  const out: [Position, Position][] = []
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) polygon.forEach((raw, k) => {
    let ring = open(raw)
    if ((area2(ring) > 0) !== (k === 0)) ring = ring.slice().reverse()
    for (let i = 0; i < ring.length; i++) out.push([ring[i], ring[(i + 1) % ring.length]])
  })
  return out
}
function insideGeometry(geometry: Geometry, x: number, y: number): boolean {
  let inside = false
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) for (const ring of polygon) if (contains(ring, x, y)) inside = !inside
  return inside
}
const edgeId = (p: Position, q: Position) => `${p[0]},${p[1]}>${q[0]},${q[1]}`

/**
 * `a` without the ground it shares with `b`, for boundaries that meet at shared vertices (snapped
 * and noded): the edges of `a` outside `b`, and the edges of `b` inside `a` turned round.
 */
function subtract(a: Geometry, b: Geometry): Geometry | null {
  const ea = directedEdges(a), eb = directedEdges(b)
  const ida = new Set(ea.map(([p, q]) => edgeId(p, q))), idb = new Set(eb.map(([p, q]) => edgeId(p, q)))
  const kept: [Position, Position][] = []
  for (const [p, q] of ea) {
    if (idb.has(edgeId(p, q))) continue
    if (idb.has(edgeId(q, p)) || !insideGeometry(b, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) kept.push([p, q])
  }
  for (const [p, q] of eb) {
    if (ida.has(edgeId(p, q)) || ida.has(edgeId(q, p))) continue
    if (insideGeometry(a, (p[0] + q[0]) / 2, (p[1] + q[1]) / 2)) kept.push([q, p])
  }
  return linkEdges(kept)
}

/** Rings from directed edges (interior on the left), where the outline touches itself taking the first edge clockwise from the way back. */
export function linkEdges(edges: readonly (readonly [Position, Position])[]): Geometry | null {
  const leaving = new Map<string, number[]>()
  edges.forEach(([p], i) => {
    const key = `${p[0]},${p[1]}`, list = leaving.get(key)
    if (list) list.push(i); else leaving.set(key, [i])
  })
  const used = new Uint8Array(edges.length)
  const outers: Ring[] = [], holes: Ring[] = []
  for (let seed = 0; seed < edges.length; seed++) {
    if (used[seed]) continue
    used[seed] = 1
    const walk: Ring = [edges[seed][0]]
    let current = seed, ok = false
    for (;;) {
      const [p, q] = edges[current]
      const candidates = leaving.get(`${q[0]},${q[1]}`) ?? []
      let next = -1, best = Infinity
      const back = Math.atan2(p[1] - q[1], p[0] - q[0])
      for (const c of candidates) {
        if (used[c] && c !== seed) continue
        const r = edges[c][1]
        let turn = back - Math.atan2(r[1] - q[1], r[0] - q[0])
        while (turn <= 0) turn += 2 * Math.PI
        while (turn > 2 * Math.PI) turn -= 2 * Math.PI
        if (turn < best) {best = turn; next = c}
      }
      if (next < 0) break
      if (next === seed) {ok = true; break}
      used[next] = 1
      walk.push(edges[next][0])
      current = next
    }
    if (!ok) continue
    for (const loop of loopsOf(walk)) {
      if (loop.length < 3) continue
      const s = area2(loop)
      if (s > 0) outers.push(loop); else if (s < 0) holes.push(loop)
    }
  }
  if (!outers.length) return null
  return geometryOf(assemble(outers, holes))
}

/** Repairs the topology that rounding (or sloppy data) broke; see above. */
export function repairRegionLayer(layer: RegionLayer, options: RepairOptions = {}): {layer: RegionLayer; report: RepairReport} {
  const digits = options.digits
  const step = digits === undefined ? undefined : 10 ** -digits
  const tolerance = options.tolerance ?? (step === undefined ? 1e-9 : step / 2)
  const checkTolerance = options.checkTolerance ?? 1e-9
  const k = digits === undefined ? 1 : 10 ** digits
  const round = digits === undefined ? (v: number) => v : (v: number) => Math.round(v * k) / k
  const rounded = {moved: 0, merged: 0}
  const start = digits === undefined ? layer : roundLayer(layer, digits, rounded)
  const check = (l: RegionLayer) => checkRegionTopology(l, {tolerance: checkTolerance})
  const before = check(start)
  const actions: RepairAction[] = []
  let current = start, problems = before, passes = 0, added = 0
  const count = (l: RegionLayer) => {let n = 0; for (const r of l.regions) for (const p of polygonsOf(r)) for (const ring of p) n += openLength(ring); return n}
  const startCount = count(start)
  const limit = options.passes ?? 4
  const policy = options.overlap ?? 'larger'
  const order = new Map(layer.regions.map((r, i) => [r.id, i]))
  // Depth of every region: a parent and its children overlap by design.
  const byId = new Map(layer.regions.map((r, i) => [r.id, r]))
  const depth = new Int32Array(layer.regions.length)
  layer.regions.forEach((region, i) => {let d = 0; for (let at = region; at.parent && d < 64; d++) at = byId.get(at.parent) ?? at; depth[i] = d})
  while (passes < limit && problems.some(p => REPAIRABLE.has(p.kind))) {
    passes++
    current = snapRegionLayer(current, tolerance)
    const noded = nodeLayer(current, checkTolerance, round, depth, actions)
    current = noded.layer
    const regions: Region[] = []
    for (const region of current.regions) {
      const out = untwist(region, actions)
      if (out) regions.push(out); else {actions.push({region: region.id, kind: 'emptied'}); regions.push({...region, geometry: {type: 'MultiPolygon', coordinates: []}})}
    }
    current = {...current, regions}
    problems = check(current)
    // Pairs that crossed before noding, and pairs the check still finds overlapping (one region inside another, or on the same side of an edge).
    const index = new Map(current.regions.map((r, i) => [r.id, i]))
    const pairs: [number, number, boolean][] = noded.pairs.map(([a, b]) => [a, b, false]), known = new Map(pairs.map((p, i) => [p[0] * current.regions.length + p[1], i]))
    for (const p of problems) if (p.kind === 'overlap' && p.other !== undefined) {
      const a = index.get(p.region)!, b = index.get(p.other)!, lo = Math.min(a, b), hi = Math.max(a, b), code = lo * current.regions.length + hi
      const at = known.get(code)
      if (at === undefined) {known.set(code, pairs.length); pairs.push([lo, hi, true])} else pairs[at][2] = true
    }
    if (pairs.length) {
      const next = current.regions.slice()
      for (const [ia, ib, found] of pairs) {
        const a = next[ia], b = next[ib]
        const sizeA = geometryArea(a.geometry), sizeB = geometryArea(b.geometry)
        if (!(sizeA > 0) || !(sizeB > 0)) continue
        const keeper = typeof policy === 'function' ? policy(a, b)
          : policy === 'first' ? (order.get(a.id)! <= order.get(b.id)! ? a.id : b.id)
          : (policy === 'larger') === (sizeA >= sizeB) ? a.id : b.id
        const [loser, winner, li] = keeper === a.id ? [b, a, ib] : [a, b, ia]
        const cut = subtract(loser.geometry, winner.geometry)
        const lost = geometryArea(loser.geometry) - (cut ? geometryArea(cut) : 0)
        // Boundaries that crossed without enclosing common ground leave nothing to give up; a pair the check
        // still finds (an edge both run along on the same side, even without area) is cut all the same.
        if (cut && !found && !(lost > 1e-12 * geometryArea(loser.geometry))) continue
        actions.push({region: loser.id, kind: 'overlap', other: winner.id, area: lost})
        if (cut) next[li] = {...loser, geometry: cut}
        else {actions.push({region: loser.id, kind: 'emptied'}); next[li] = {...loser, geometry: {type: 'MultiPolygon', coordinates: []}}}
      }
      current = {...current, regions: next}
      problems = check(current)
    }
  }
  added = count(current) - startCount
  const changed: string[] = []
  for (let i = 0; i < current.regions.length; i++) if (!sameGeometry(current.regions[i].geometry, start.regions[i].geometry)) changed.push(current.regions[i].id)
  return {layer: current, report: {before, remaining: problems, actions, rounded, addedVertices: added, changed, passes}}
}

/**
 * The guard of `encodeRegionTopology(topology, {digits, verify: roundingGuard})` and `encodeRegionLayers` (#110): the
 * layers the bytes decode to (at every level of detail, with `detail`) are checked with `checkRegionTopology`; when it
 * finds anything, every layer of the source is repaired with `repairRegionLayer(layer, {digits})` (which rounds it
 * itself), the layers are encoded again from a topology rebuilt from them (ranked again at the same tolerances), and
 * checked once more. What is still found throws an `EncodingCheckError` (`/content`, a `RangeError`) whose `found`
 * says the layer and level of each problem (#175). When nothing is found the bytes are those of the plain encoding.
 * A region whose `parent` is a region of another layer of the topology (towns under the counties of the next layer)
 * is not reported as having an unknown parent (#155).
 */
export const roundingGuard: EncodingCheck = /* @__PURE__ */ roundingGuardWith()
export interface RoundingGuardOptions extends Omit<RepairOptions, 'digits'> {
  /** The check of each decoded layer. Default `checkRegionTopology` at `checkTolerance`. */
  check?: (layer: RegionLayer) => readonly unknown[]
  /** false: throw on what the check finds without trying a repair. Default true. */
  repair?: boolean
  /**
   * Where a region's `parent` is looked for (#155): `topology` (default) in every layer of the topology, so a
   * `parent` problem (`kind: 'parent'`, unknown parent) about a parent in another layer is dropped; `layer` reports
   * it as the check does (before 0.20.0).
   */
  parents?: 'topology' | 'layer'
  /**
   * true: fail only on what rounding introduced (#155). The source topology (exact, at every level of `detail`) is
   * checked the same way first, and a problem found there (same layer, level, kind, region and other region) is not
   * counted in the encoding, as many times as the source has it. Default false: every problem counts.
   */
  baseline?: boolean
}
type Found = EncodingProblem<unknown>
/** Key of a problem for the baseline: its layer, level and, for a `TopologyProblem`, kind and regions. */
function problemKey(entry: Found): string {
  const p = entry.problem as Partial<TopologyProblem> | null
  const what = p && typeof p === 'object' && typeof p.kind === 'string' ? `${p.kind}|${p.region}|${p.other ?? ''}` : JSON.stringify(entry.problem)
  return `${entry.layer}|${entry.level}|${what}`
}
/** A `roundingGuard` with another check, other repair options, no repair, parents per layer, or a baseline. */
export function roundingGuardWith(options: RoundingGuardOptions = {}): EncodingCheck {
  const check = options.check ?? ((layer: RegionLayer) => checkRegionTopology(layer, {tolerance: options.checkTolerance}))
  const across = options.parents !== 'layer'
  /** Problems of a topology's layers at every level. */
  const problemsIn = (topology: RegionTopology, detail: DetailLevels | undefined): Found[] => {
    const levels = detail?.tolerances.length ?? 1, found: Found[] = []
    let ids: Set<string> | undefined
    for (let k = 0; k < levels; k++) topologyToLayers(k ? topologyAtLevel(topology, detail!, k) : topology).forEach((layer, l) => {
      const parentOf = across ? new Map<string, string | undefined>() : undefined
      if (parentOf) for (const region of layer.regions) parentOf.set(region.id, region.parent)
      for (const problem of check(layer)) {
        const p = problem as Partial<TopologyProblem> | null
        if (parentOf && p && typeof p === 'object' && p.kind === 'parent' && p.message?.startsWith('unknown parent') && p.region !== undefined) {
          ids ??= new Set(topology.layers.flatMap(other => other.regions.map(region => region.id)))
          const parent = parentOf.get(p.region)
          if (parent !== undefined && ids.has(parent)) continue
        }
        found.push({problem, layer: l, level: k})
      }
    })
    return found
  }
  return (bytes, {topology, digits, detail, encode}) => {
    let base: Map<string, number> | undefined
    const problemsOf = (encoded: Uint8Array) => {
      const decoded = decodeRegionTopology(encoded)
      const found = problemsIn(decoded.topology, decoded.detail)
      if (!options.baseline) return found
      if (!base) {
        base = new Map()
        for (const entry of problemsIn(topology, detail)) {const key = problemKey(entry); base.set(key, (base.get(key) ?? 0) + 1)}
      }
      const left = new Map(base)
      return found.filter(entry => {
        const key = problemKey(entry), n = left.get(key) ?? 0
        if (n > 0) {left.set(key, n - 1); return false}
        return true
      })
    }
    let problems = problemsOf(bytes)
    if (!problems.length) return bytes
    const repair = options.repair !== false
    if (repair) {
      const next = buildRegionTopology(topologyToLayers(topology).map(layer => repairRegionLayer(layer, {...options, digits}).layer), {tolerance: topology.tolerance})
      const again = encode(next, detail && rankRegionTopology(next, detail.tolerances.slice(1)))
      problems = problemsOf(again)
      if (!problems.length) return again
    }
    throw new EncodingCheckError(`rounding to ${digits} digits leaves ${problems.length} topology problem${problems.length === 1 ? '' : 's'}${repair ? ' after repair' : ''}`, problems, digits, repair)
  }
}
