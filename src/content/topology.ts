import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import type {Region, RegionLayer} from './types'
import {sharedRingIndex, polygonsOf, VertexTable} from './kernel'
import type {TopologyOptions} from './regions'
import {pointInRing, scanlinePoint} from '../geometry/planar'

/**
 * Arc topology of region partitions. Every boundary between two junctions is stored once as an
 * arc, and rings refer to arcs, so a border shared by two regions, by a parent and its children
 * or by many time slices exists once. Borders, merged regions, simplification and the compact
 * encoding all work on arcs, which keeps shared boundaries identical by construction.
 */

export const REGION_TOPOLOGY_FORMAT = 'orbcraft.topology/v1'
/** A region without its coordinates. */
export type RegionInfo = Omit<Region, 'geometry'>
/** A region whose rings are lists of arc references. */
export interface TopologyRegion extends RegionInfo {
  type: 'Polygon' | 'MultiPolygon'
  /** Polygons → rings → arcs. `i` is arc `i` from its first to its last point, `~i` the same arc reversed. */
  arcs: number[][][]
}
export type TopologyLayer = Omit<RegionLayer, 'regions'> & {regions: TopologyRegion[]}
export interface RegionTopology {
  format: typeof REGION_TOPOLOGY_FORMAT
  /** Vertices closer than this were treated as one vertex. */
  tolerance: number
  /** Each arc as x, y interleaved. A closed loop repeats its first point. */
  arcs: Float64Array[]
  layers: TopologyLayer[]
}
export interface BuildTopologyOptions extends TopologyOptions {
  /**
   * true: keep the first vertex of every ring as an arc end, so layers rebuilt from the topology have their rings
   * start where the source rings start (the default before 0.20.0). Default false (0.20.0, #161): arcs break only at
   * junctions (where the boundary network branches or ends), so the arcs, and the bytes of an encoding, do not depend
   * on where each ring starts; a rebuilt ring starts at one of its junctions (a ring without junctions, an island,
   * at its first-seen vertex) and keeps its vertices, their order and its direction.
   */
  ringStarts?: boolean
}

/**
 * Builds the shared arcs of one or more layers (time slices, hierarchy levels). Coordinates are
 * copied, never modified; where a vertex appears with coordinates that differ by less than the
 * tolerance, the first one seen is used. Consecutive duplicate vertices are dropped and every
 * ring is closed.
 */
export function buildRegionTopology(input: RegionLayer | readonly RegionLayer[], options: BuildTopologyOptions = {}): RegionTopology {
  const layers: readonly RegionLayer[] = Array.isArray(input) ? input : [input as RegionLayer]
  const tolerance = options.tolerance ?? 1e-9
  const {vertices, table, start, vertex, edge, rings} = sharedRingIndex(layers, tolerance)
  const vx = vertices.x, vy = vertices.y
  // A junction is a vertex where the boundary network branches or ends.
  const degree = new Uint8Array(vertices.count), junction = new Uint8Array(vertices.count)
  for (let e = 0; e < table.count; e++) {
    if (degree[table.lo[e]] < 3) degree[table.lo[e]]++
    if (degree[table.hi[e]] < 3) degree[table.hi[e]]++
  }
  for (let v = 0; v < vertices.count; v++) junction[v] = degree[v] === 2 ? 0 : 1
  if (options.ringStarts === true) for (let r = 0; r < rings; r++) if (start[r + 1] > start[r]) junction[vertex[start[r]]] = 1

  // Arc that starts with a directed edge: index + 1 when followed forwards, -(index + 1) backwards.
  const arcOf = new Int32Array(table.count * 2)
  const arcs: Float64Array[] = []
  const refsOf: number[][] = new Array(rings)
  let walk = new Int32Array(64)
  for (let r = 0; r < rings; r++) {
    const refs: number[] = refsOf[r] = []
    if (start[r + 1] - start[r] > walk.length) walk = new Int32Array((start[r + 1] - start[r]) * 2)
    let m = 0
    for (let o = start[r]; o < start[r + 1]; o++) if (edge[o] >= 0) walk[m++] = o
    if (!m) continue
    let origin = -1
    for (let i = 0; i < m && origin < 0; i++) if (junction[vertex[walk[i]]]) origin = i
    if (origin < 0) {
      // A free loop starts at its first-seen vertex, so every ring and layer that uses it agrees.
      origin = 0
      for (let i = 1; i < m; i++) if (vertex[walk[i]] < vertex[walk[origin]]) origin = i
    }
    let i = origin
    do {
      let j = i, length = 0
      do {j = j + 1 === m ? 0 : j + 1; length++} while (j !== origin && !junction[vertex[walk[j]]])
      const first = walk[i], last = walk[j === 0 ? m - 1 : j - 1], endVertex = vertex[walk[j]]
      const code = edge[first] * 2 + (vertex[first] === table.lo[edge[first]] ? 0 : 1)
      let ref = arcOf[code]
      if (ref) {
        // The same first edge means the same arc, unless an invalid ring turns back on itself.
        const xy = arcs[ref > 0 ? ref - 1 : -ref - 1]
        let same = xy.length === (length + 1) * 2
        for (let k = 0, w = i; same && k <= length; k++, w = w + 1 === m ? 0 : w + 1) {
          const v = vertex[walk[w]], at = (ref > 0 ? k : length - k) * 2
          same = xy[at] === vx[v] && xy[at + 1] === vy[v]
        }
        if (!same) ref = 0
      }
      if (!ref) {
        const xy = new Float64Array((length + 1) * 2)
        for (let k = 0, w = i; k <= length; k++, w = w + 1 === m ? 0 : w + 1) {
          const v = vertex[walk[w]]
          xy[k * 2] = vx[v]; xy[k * 2 + 1] = vy[v]
        }
        arcs.push(xy)
        ref = arcs.length
        if (!arcOf[code]) {
          arcOf[code] = ref
          const back = edge[last] * 2 + (endVertex === table.lo[edge[last]] ? 0 : 1)
          if (!arcOf[back]) arcOf[back] = -ref
        }
      }
      refs.push(ref > 0 ? ref - 1 : ~(-ref - 1))
      i = j
    } while (i !== origin)
  }
  let ring = 0
  return {format: REGION_TOPOLOGY_FORMAT, tolerance, arcs, layers: layers.map(layer => ({...layer, regions: layer.regions.map(region => {
    const {geometry, ...info} = region
    return {...info, type: geometry.type, arcs: polygonsOf(region).map(polygon => polygon.map(() => refsOf[ring++]))}
  })}))}
}

/** Coordinates of a chain of arcs; each arc starts where the one before it ends. */
export function arcCoordinates(arcs: readonly Float64Array[], refs: readonly number[]): Position[] {
  let total = refs.length ? 1 : 0
  for (const ref of refs) total += (arcs[ref < 0 ? ~ref : ref].length >> 1) - 1
  const out: Position[] = new Array(total)
  let at = 0
  for (const ref of refs) {
    const xy = arcs[ref < 0 ? ~ref : ref], n = xy.length >> 1
    if (ref >= 0) for (let k = at ? 1 : 0; k < n; k++) out[at++] = [xy[k * 2], xy[k * 2 + 1]]
    else for (let k = at ? n - 2 : n - 1; k >= 0; k--) out[at++] = [xy[k * 2], xy[k * 2 + 1]]
  }
  return out
}
/** Coordinates of one region of a topology. */
export function topologyGeometry(topology: Pick<RegionTopology, 'arcs'>, region: Pick<TopologyRegion, 'type' | 'arcs'>): Polygon | MultiPolygon {
  const polygons = region.arcs.map(polygon => polygon.map(refs => arcCoordinates(topology.arcs, refs)))
  return region.type === 'Polygon' ? {type: 'Polygon', coordinates: polygons[0] ?? []} : {type: 'MultiPolygon', coordinates: polygons}
}
/**
 * Layers with coordinates again. For a topology built with `ringStarts: true` from closed rings without repeated
 * vertices this is the source geometry, ring for ring and point for point; with the default it is the same rings,
 * each possibly starting at another of its vertices.
 * Regions that refer to one `arcs` array (a shape that several layers repeat, as a version 2
 * file decodes it) get one geometry object between them.
 */
export function topologyToLayers(topology: RegionTopology): RegionLayer[] {
  const built = new Map<number[][][], Polygon | MultiPolygon>()
  return topology.layers.map(layer => ({...layer, regions: layer.regions.map(region => {
    const {type, arcs, ...info} = region
    let geometry = built.get(arcs)
    if (!geometry || geometry.type !== type) built.set(arcs, geometry = topologyGeometry(topology, {type, arcs}))
    return {...info, geometry}
  })}))
}

export interface TopologyStats {layers: number; regions: number; rings: number; arcs: number; points: number; references: number; referencedPoints: number}
/** Size of a topology: `points` are stored once; `referencedPoints` is what plain polygons would hold. */
export function topologyStats(topology: RegionTopology): TopologyStats {
  const stats: TopologyStats = {layers: topology.layers.length, regions: 0, rings: 0, arcs: topology.arcs.length, points: 0, references: 0, referencedPoints: 0}
  for (const arc of topology.arcs) stats.points += arc.length >> 1
  for (const layer of topology.layers) for (const region of layer.regions) {
    stats.regions++
    for (const polygon of region.arcs) for (const refs of polygon) {
      stats.rings++; stats.references += refs.length
      for (const ref of refs) stats.referencedPoints += (topology.arcs[ref < 0 ? ~ref : ref].length >> 1) - 1
    }
  }
  return stats
}

/** minX, minY, maxX, maxY in frame units (`Box` of `regionBounds`). */
type TopologyBox = [number, number, number, number]
export interface TopologyBounds {
  /** Box of everything asked for, or null when it has no coordinates. */
  bounds: TopologyBox | null
  /** Per layer asked for (in the order asked), the box of each region (in layer order), null for a region without coordinates. */
  layers: (TopologyBox | null)[][]
}
/**
 * Bounds of a topology's regions (#165) without rebuilding their rings: each arc's box is found once and a region's
 * box is that of the arcs of its exteriors, the same box `regionBounds` gives the region `topologyToLayers` makes.
 * `layers`: one layer's index, several, or (default) every layer.
 */
export function topologyBounds(topology: RegionTopology, layers?: number | readonly number[]): TopologyBounds {
  const arcs = topology.arcs, box = new Float64Array(arcs.length * 4).fill(NaN)
  const which = layers === undefined ? topology.layers.map((_, i) => i) : typeof layers === 'number' ? [layers] : layers
  let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity
  const out = which.map(index => {
    const layer = topology.layers[index]
    if (!layer) throw new RangeError(`topology has no layer ${index}`)
    return layer.regions.map((region): TopologyBox | null => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (const polygon of region.arcs) if (polygon.length) for (const ref of polygon[0]) {
        const a = ref < 0 ? ~ref : ref, at = a * 4
        if (box[at] !== box[at]) {
          const xy = arcs[a]
          let p = Infinity, q = Infinity, r = -Infinity, t = -Infinity
          for (let k = 0; k < xy.length; k += 2) {
            const x = xy[k], y = xy[k + 1]
            if (x < p) p = x; if (x > r) r = x; if (y < q) q = y; if (y > t) t = y
          }
          box[at] = p; box[at + 1] = q; box[at + 2] = r; box[at + 3] = t
        }
        if (box[at] < x0) x0 = box[at]; if (box[at + 1] < y0) y0 = box[at + 1]
        if (box[at + 2] > x1) x1 = box[at + 2]; if (box[at + 3] > y1) y1 = box[at + 3]
      }
      if (!(x0 <= x1 && y0 <= y1)) return null
      if (x0 < ax) ax = x0; if (y0 < ay) ay = y0; if (x1 > bx) bx = x1; if (y1 > by) by = y1
      return [x0, y0, x1, y1]
    })
  })
  return {bounds: ax <= bx && ay <= by ? [ax, ay, bx, by] : null, layers: out}
}

/** Depth of every region in the parent hierarchy of its layer (0 = top level). */
export function regionDepths(regions: readonly Pick<Region, 'id' | 'parent'>[]): Int32Array {
  const byId = new Map<string, number>()
  for (let i = 0; i < regions.length; i++) if (!byId.has(regions[i].id)) byId.set(regions[i].id, i)
  const out = new Int32Array(regions.length).fill(-1)
  const chain: number[] = []
  for (let i = 0; i < regions.length; i++) {
    if (out[i] >= 0) continue
    chain.length = 0
    let at = i, base = 0
    // Walk up until a region with a known depth, a top-level region or a cycle.
    for (;;) {
      chain.push(at)
      out[at] = -2
      const parent = regions[at].parent === undefined ? undefined : byId.get(regions[at].parent!)
      if (parent === undefined || out[parent] === -2) break
      if (out[parent] >= 0) {base = out[parent] + 1; break}
      at = parent
    }
    for (let k = chain.length - 1; k >= 0; k--) out[chain[k]] = base++
  }
  return out
}
/** Regions that take part in borders: those at `depth`, or by default those without children. */
function participants(regions: readonly RegionInfo[], depth: number | undefined): Uint8Array {
  const out = new Uint8Array(regions.length)
  if (depth === undefined) {
    const parents = new Set<string>()
    for (const region of regions) if (region.parent !== undefined) parents.add(region.parent)
    for (let i = 0; i < regions.length; i++) out[i] = parents.has(regions[i].id) ? 0 : 1
  } else {
    const level = regionDepths(regions)
    for (let i = 0; i < regions.length; i++) out[i] = level[i] === depth ? 1 : 0
  }
  return out
}

export interface BorderOptions {
  /** Regions at this depth of the parent hierarchy take part. Default: the regions without children (the finest partition). */
  depth?: number
  /** Keep the border between two regions? `b` is null where a region meets no other region (coast, map edge). Default keeps every border. */
  filter?: (a: RegionInfo, b: RegionInfo | null) => boolean
}
/** Arcs that are borders of a layer, each once, in ascending order. */
export function topologyBorders(topology: RegionTopology, layer = 0, options: BorderOptions = {}): number[] {
  const regions = topology.layers[layer]?.regions ?? []
  const takes = participants(regions, options.depth)
  const first = new Int32Array(topology.arcs.length).fill(-1), second = new Int32Array(topology.arcs.length).fill(-1)
  for (let i = 0; i < regions.length; i++) if (takes[i]) for (const polygon of regions[i].arcs) for (const refs of polygon) for (const ref of refs) {
    const arc = ref < 0 ? ~ref : ref
    if (first[arc] < 0) first[arc] = i
    else if (first[arc] !== i && second[arc] < 0) second[arc] = i
  }
  const out: number[] = []
  for (let arc = 0; arc < first.length; arc++) {
    if (first[arc] < 0) continue
    if (!options.filter || options.filter(regions[first[arc]], second[arc] < 0 ? null : regions[second[arc]])) out.push(arc)
  }
  return out
}

/** Vertex id of both ends of every arc: arcs that meet share an id. */
function arcEnds(topology: RegionTopology): Int32Array {
  const table = new VertexTable(topology.tolerance, topology.arcs.length)
  const ends = new Int32Array(topology.arcs.length * 2)
  for (let a = 0; a < topology.arcs.length; a++) {
    const xy = topology.arcs[a]
    ends[a * 2] = table.add(xy[0], xy[1])
    ends[a * 2 + 1] = table.add(xy[xy.length - 2], xy[xy.length - 1])
  }
  return ends
}

/**
 * Joins arcs into lines as long as possible: two arcs are joined where they are the only chosen
 * arcs that meet. Closed lines repeat their first point.
 */
export function stitchArcs(topology: RegionTopology, arcs: readonly number[]): Position[][] {
  const ends = arcEnds(topology)
  const at = new Map<number, number[]>()
  for (const arc of arcs) for (let side = 0; side < 2; side++) {
    const list = at.get(ends[arc * 2 + side])
    if (list) list.push(arc); else at.set(ends[arc * 2 + side], [arc])
  }
  // A closed arc lists its vertex twice; only two different arcs continue a line.
  const joins = (v: number) => {const meeting = at.get(v)!; return meeting.length === 2 && meeting[0] !== meeting[1]}
  const used = new Set<number>(), lines: Position[][] = []
  const follow = (arc: number, from: number) => {
    const refs: number[] = []
    for (;;) {
      used.add(arc)
      const forward = ends[arc * 2] === from
      refs.push(forward ? arc : ~arc)
      const to = forward ? ends[arc * 2 + 1] : ends[arc * 2]
      if (!joins(to)) break
      const meeting = at.get(to)!, next = meeting[0] === arc ? meeting[1] : meeting[0]
      if (used.has(next)) break
      arc = next; from = to
    }
    lines.push(arcCoordinates(topology.arcs, refs))
  }
  // Lines first start where they must (an end or a branch), then the remaining closed loops.
  for (const arc of arcs) if (!used.has(arc)) {
    if (!joins(ends[arc * 2])) follow(arc, ends[arc * 2])
    else if (!joins(ends[arc * 2 + 1])) follow(arc, ends[arc * 2 + 1])
  }
  for (const arc of arcs) if (!used.has(arc)) follow(arc, ends[arc * 2])
  return lines
}

/**
 * Border lines of a partition, each drawn once: stroking them instead of every polygon outline
 * draws shared borders a single time. The filter chooses by the two regions a border separates.
 */
export function regionBorders(layer: RegionLayer, options: BorderOptions & TopologyOptions = {}): Position[][] {
  const topology = buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false})
  return stitchArcs(topology, topologyBorders(topology, 0, options))
}

/**
 * 0.44: generic in the group key, so that `describe` receives the type `group` returns (a site's union of group ids
 * reads its own `Map<GroupId, …>` without a cast). `K` is inferred from `group`; plain strings as before.
 */
export interface DissolveOptions<K extends string = string> {
  /** Group of a region; regions of one group are merged. Null or undefined leaves the region out. */
  group: (region: RegionInfo, index: number) => K | null | undefined
  /** Properties of a merged region. Default: the group as id and English name. */
  describe?: (group: K, members: readonly RegionInfo[]) => Partial<RegionInfo>
}
/**
 * Merges the regions of each group of one layer into a region bounded by the arcs that separate
 * the group from everything else. The result refers to the same arcs, so merged regions stay
 * seamless with each other and with the source regions. Parts that only touch at a point become
 * separate polygons, and a gap that touches the outline at a point becomes a hole.
 */
export function dissolveTopologyLayer<K extends string = string>(topology: RegionTopology, layer: number, options: DissolveOptions<K>): TopologyLayer {
  const source = topology.layers[layer]
  if (!source) throw new RangeError(`topology has no layer ${layer}`)
  const arcs = topology.arcs
  const ends = arcEnds(topology)
  // Twice the signed area swept by each arc; twice a ring's area is the sum over its arcs.
  const sweep = new Float64Array(arcs.length).fill(NaN)
  const sweepOf = (ref: number) => {
    const arc = ref < 0 ? ~ref : ref
    if (sweep[arc] !== sweep[arc]) {
      const xy = arcs[arc]
      let s = 0
      for (let k = 0; k + 3 < xy.length; k += 2) s += xy[k] * xy[k + 3] - xy[k + 2] * xy[k + 1]
      sweep[arc] = s
    }
    return ref < 0 ? -sweep[arc] : sweep[arc]
  }
  const startOf = (ref: number) => ref < 0 ? ends[~ref * 2 + 1] : ends[ref * 2]
  const endOf = (ref: number) => ref < 0 ? ends[~ref * 2] : ends[ref * 2 + 1]
  /** Angle of the first step of a directed arc, or with `back` of the step that returns from its end. */
  const heading = (ref: number, back: boolean) => {
    const xy = arcs[ref < 0 ? ~ref : ref], n = xy.length
    return (ref >= 0) !== back ? Math.atan2(xy[3] - xy[1], xy[2] - xy[0]) : Math.atan2(xy[n - 3] - xy[n - 1], xy[n - 4] - xy[n - 2])
  }
  /** Splits a closed walk into rings that pass no vertex twice. */
  const simpleRings = (walk: readonly number[]): number[][] => {
    const rings: number[][] = [], stack: number[] = [], position = new Map<number, number>()
    for (const ref of walk) {
      position.set(startOf(ref), stack.length)
      stack.push(ref)
      const from = position.get(endOf(ref))
      if (from !== undefined) {
        const ring = stack.splice(from)
        for (const part of ring) position.delete(startOf(part))
        rings.push(ring)
      }
    }
    return rings
  }

  const groups = new Map<K, number[]>()
  source.regions.forEach((region, index) => {
    const group = options.group(region, index)
    if (group === null || group === undefined) return
    const list = groups.get(group)
    if (list) list.push(index); else groups.set(group, [index])
  })
  const net = new Int32Array(arcs.length), seen = new Uint8Array(arcs.length), touched: number[] = []
  const regions: TopologyRegion[] = []
  for (const [group, members] of groups) {
    // Arcs used once in each direction are inside the group and cancel.
    touched.length = 0
    for (const member of members) for (const polygon of source.regions[member].arcs) for (let hole = 0; hole < polygon.length; hole++) {
      const refs = polygon[hole]
      let area = 0
      for (const ref of refs) area += sweepOf(ref)
      // Exteriors counter-clockwise and holes clockwise put the region on the left of every arc.
      const reverse = hole === 0 ? area < 0 : area > 0
      for (const ref of refs) {
        const arc = ref < 0 ? ~ref : ref
        if (!seen[arc]) {seen[arc] = 1; touched.push(arc)}
        net[arc] += (ref >= 0) !== reverse ? 1 : -1
      }
    }
    const kept: number[] = []
    for (const arc of touched) {
      if (net[arc] > 0) kept.push(arc); else if (net[arc] < 0) kept.push(~arc)
      net[arc] = 0; seen[arc] = 0
    }
    kept.sort((a, b) => (a < 0 ? ~a : a) - (b < 0 ? ~b : b))
    const leaving = new Map<number, number[]>()
    for (const ref of kept) {
      const list = leaving.get(startOf(ref))
      if (list) list.push(ref); else leaving.set(startOf(ref), [ref])
    }
    const used = new Set<number>()
    const outers: {refs: number[]; area: number; holes: number[][]; ring?: Position[]}[] = [], holes: {refs: number[]; area: number}[] = []
    for (const seed of kept) {
      if (used.has(seed)) continue
      const walk = [seed]
      used.add(seed)
      let closed = false
      for (let current = seed; ;) {
        const candidates = leaving.get(endOf(current))
        let next: number | undefined, open = 0
        if (candidates) for (const ref of candidates) if (ref === seed || !used.has(ref)) {open++; next = ref}
        if (open > 1) {
          // Where the outline touches itself the region continues with the first arc clockwise from the way back.
          const back = heading(current, true)
          let best = Infinity
          for (const ref of candidates!) if (ref === seed || !used.has(ref)) {
            let turn = back - heading(ref, false)
            while (turn <= 0) turn += 2 * Math.PI
            while (turn > 2 * Math.PI) turn -= 2 * Math.PI
            if (turn < best) {best = turn; next = ref}
          }
        }
        if (next === undefined) break
        if (next === seed) {closed = true; break}
        walk.push(next); used.add(next); current = next
      }
      if (!closed) continue
      for (const refs of simpleRings(walk)) {
        let area = 0
        for (const ref of refs) area += sweepOf(ref)
        if (area > 0) outers.push({refs, area, holes: []}); else if (area < 0) holes.push({refs, area: -area})
      }
    }
    if (!outers.length) continue
    for (const {refs, area} of holes) {
      let owner = outers.length === 1 ? outers[0] : undefined
      if (!owner) {
        // The smallest outline larger than the hole that contains a point of it (#130): an island of the group inside
        // the hole may hold that point too, and is smaller than the hole, so a lake in land with an island in the
        // lake stays a hole of the land, at any depth of nesting.
        const inside = scanlinePoint([arcCoordinates(arcs, refs)])
        if (inside) for (const outer of outers) {
          if (!(outer.area > area) || (owner && outer.area >= owner.area)) continue
          const ring = outer.ring ??= arcCoordinates(arcs, outer.refs)
          if (pointInRing(ring, inside[0], inside[1])) owner = outer
        }
      }
      owner?.holes.push(refs)
    }
    regions.push({id: group, name: {en: group}, ...options.describe?.(group, members.map(member => source.regions[member])),
      type: outers.length === 1 ? 'Polygon' : 'MultiPolygon', arcs: outers.map(outer => [outer.refs, ...outer.holes])})
  }
  const {adjacency: _adjacency, regions: _regions, ...rest} = source
  return {...rest, regions}
}

/**
 * Merges the regions of each group into one region: provinces into the realm that holds them,
 * cells into zones, zones into continents. Interior borders disappear, the outline keeps every
 * source vertex, and neighbouring merged regions still share their boundary exactly.
 */
export function dissolveRegions<K extends string = string>(layer: RegionLayer, options: DissolveOptions<K> & TopologyOptions): RegionLayer {
  const topology = buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false})
  return topologyToLayers({...topology, layers: [dissolveTopologyLayer(topology, 0, options)]})[0]
}
