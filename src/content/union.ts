import type {MultiPolygon, Polygon, Position} from 'geojson'
import type {RegionLayer} from './types'
import type {TopologyOptions} from './regions'
import {buildRegionTopology, dissolveTopologyLayer, topologyGeometry, type RegionTopology} from './topology'

/**
 * One geometry for several regions of a partition (#98, `/content/union`): a gang's turf from
 * the districts it holds, a realm's extent at one date, an overlay drawn over a map. Unlike
 * `dissolveRegions`, which gives each region one group and returns a layer, the groups here may
 * share regions (turfs overlap), and each comes back as a geometry, not a region.
 *
 * The regions must form a clean partition of their own frame (`checkRegionTopology` finds no
 * overlap or T-junction; `repairRegionLayer` makes one): the union is made from the shared arcs,
 * so a border between two members disappears, every outline vertex is a source vertex, and two
 * unions that meet share their boundary exactly. Parts that only touch at a point stay separate
 * polygons, and ground enclosed by members but not in any becomes a hole. The topology is built
 * once for all groups. Inputs are never modified.
 */
export interface UnionOptions extends TopologyOptions {}

function unionIn(topology: RegionTopology, ids: readonly string[], name: string): Polygon | MultiPolygon | null {
  const source = topology.layers[0], wanted = new Set(ids)
  const found = new Set<string>()
  const members = source.regions.filter(region => {
    if (!wanted.has(region.id) || found.has(region.id)) return false
    found.add(region.id)
    return true
  })
  for (const id of wanted) if (!found.has(id)) throw new RangeError(`unionRegions: ${name}: no region ${id} in layer ${source.id}`)
  if (!members.length) return null
  const merged = dissolveTopologyLayer({...topology, layers: [{...source, regions: members}]}, 0, {group: () => name}).regions[0]
  return merged ? topologyGeometry(topology, merged) : null
}

/** The union of some regions of a layer as one Polygon or MultiPolygon (null for no regions). */
export function unionRegions(layer: RegionLayer, ids: readonly string[], options: UnionOptions = {}): Polygon | MultiPolygon | null {
  return unionIn(buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false}), ids, 'union')
}

/** The union of each group (groups may share regions), in the order of `groups`. */
export function unionRegionGroups(layer: RegionLayer, groups: Readonly<Record<string, readonly string[]>>, options: UnionOptions = {}): Map<string, Polygon | MultiPolygon | null> {
  const topology = buildRegionTopology(layer, {tolerance: options.tolerance, ringStarts: false})
  const out = new Map<string, Polygon | MultiPolygon | null>()
  for (const name in groups) out.set(name, unionIn(topology, groups[name], name))
  return out
}

/**
 * Rings regrouped into polygons by containment (#130): a ring inside an even number of the other rings is an
 * exterior, inside an odd number a hole of the smallest ring round it, at any depth (land, lake, island, pond,
 * islet…). The way rings run and how they were grouped are ignored; exteriors come back counter-clockwise and holes
 * clockwise, closed, with their vertices as given (new ring arrays that share the input's positions; the input is not
 * modified). Rings with fewer
 * than three distinct vertices are dropped. Rings must not cross one another (they may touch at points), as the
 * rings of a partition or of `unionRegions` do. Planar in the coordinates given, as the rest of `/content/union`.
 */
export function nestRings(geometry: Polygon | MultiPolygon | readonly (readonly Position[])[]): Polygon | MultiPolygon | null {
  const source: readonly (readonly Position[])[] = Array.isArray(geometry) ? geometry as readonly (readonly Position[])[]
    : (geometry as Polygon | MultiPolygon).type === 'Polygon' ? (geometry as Polygon).coordinates : (geometry as MultiPolygon).coordinates.flat()
  const rings: {ring: Position[]; area: number; x0: number; y0: number; x1: number; y1: number}[] = []
  for (const input of source) {
    let n = input.length
    while (n > 1 && input[n - 1][0] === input[0][0] && input[n - 1][1] === input[0][1]) n--
    if (n < 3) continue
    const ring: Position[] = new Array(n)
    let s = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < n; i++) {
      const p = input[i], q = input[i + 1 === n ? 0 : i + 1]
      ring[i] = p as Position
      s += p[0] * q[1] - q[0] * p[1]
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]
    }
    if (s === 0) continue
    if (s < 0) ring.reverse()
    rings.push({ring, area: Math.abs(s) / 2, x0, y0, x1, y1})
  }
  if (!rings.length) return null
  rings.sort((a, b) => b.area - a.area)
  const parent = new Int32Array(rings.length).fill(-1), depth = new Int32Array(rings.length), polygonOf = new Int32Array(rings.length).fill(-1)
  const polygons: Position[][][] = []
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i], p = probe(r.ring)
    // The smallest larger ring round a point inside this one: a smaller ring inside this one may hold the point too.
    for (let j = i - 1; j >= 0; j--) {
      const o = rings[j]
      if (!(o.area > r.area) || p[0] < o.x0 || p[0] > o.x1 || p[1] < o.y0 || p[1] > o.y1) continue
      if (within(o.ring, p[0], p[1])) {parent[i] = j; break}
    }
    depth[i] = parent[i] < 0 ? 0 : depth[parent[i]] + 1
    if (depth[i] % 2 === 0) {polygonOf[i] = polygons.length; polygons.push([closeRing(r.ring)])}
    else polygons[polygonOf[parent[i]]].push(closeRing(r.ring.reverse()))
  }
  return polygons.length === 1 ? {type: 'Polygon', coordinates: polygons[0]} : {type: 'MultiPolygon', coordinates: polygons}
}
const closeRing = (ring: Position[]): Position[] => {ring.push(ring[0]); return ring}
function within(ring: readonly Position[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
/** A point strictly inside an open ring: the middle of the widest span of a line between two vertex heights. */
function probe(ring: readonly Position[]): Position {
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
