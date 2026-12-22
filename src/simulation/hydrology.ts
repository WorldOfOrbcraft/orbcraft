import {accumulateD8, accumulateDInfinityInPlace, flowDirectionsDInfinity, flowReceiversD8, priorityFlood, receiverOrder} from '../native/grid'
import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import type {ElevationGrid, ElevationGridView, LonLat, VectorFeature, VectorLayer} from '../core/types'
import {nestRings} from '../geometry/nestRings'
import {pointInRing, ringArea2} from '../geometry/planar'
import {fillAliasColumn, sphereGridGeometry, type SphereGridGeometry} from '../core/sphereGrid'

/** Illustrative drainage of an authored elevation grid: depression filling, flow routing,
 * accumulation, rivers, basins and lakes. The algorithms are standard (Barnes et al. 2014
 * priority-flood, O'Callaghan & Mark 1984 D8, Tarboton 1997 D-infinity, Strahler 1957 order)
 * but the result is a model of the authored surface, never a measured hydrography. */
export interface HydrologyOptions {
  /** Explicit planet radius in metres; cell areas and slopes are spherical. */
  radiusM: number
  /** Nodes at or below this elevation (and noData/NaN nodes) are ocean outlets. Default 0. Use -Infinity for a world without sea. */
  seaLevelM?: number
  /** Nonzero nodes are terminal sinks (authored endorheic lakes or basins): they are not filled and receive no outflow. */
  sinks?: ArrayLike<number>
  /** Nodes on the edge of a non-wrapping grid drain out of the grid. Default true. */
  openEdges?: boolean
  /** Rise added across a flat or filled depression so every land node drains. Default 1e-5 m. Only the routing surface carries it. */
  flatIncrementM?: number
}

/** Why a node has no downstream neighbour. */
export const OUTLET = {none: 0, ocean: 1, sink: 2, edge: 3, lowest: 4} as const
export type OutletKind = typeof OUTLET[keyof typeof OUTLET]

export interface FilledSurface {
  illustrative: true
  geometry: SphereGridGeometry
  /** Depression-filled water surface in metres: lake level over lakes, the input elsewhere. */
  waterLevel: ElevationGrid
  /** Water depth over the input where a depression fills, metres; 0 elsewhere. */
  lakeDepthM: Float32Array
  /** Strictly draining surface used for routing (water level plus flat increments). */
  routing: Float64Array
  /** Outlet kind per node (`OUTLET`); `none` for nodes that drain to a neighbour. */
  outlet: Uint8Array
}

/** Priority-flood depression filling (Barnes, Lehman & Mulla 2014, Computers & Geosciences 62,
 * Algorithms 2 and 3). The input grid is not modified. */
export function fillDepressions(grid: ElevationGridView, options: HydrologyOptions): FilledSurface {
  const g = sphereGridGeometry(grid, options.radiusM)
  const {width, height, columns} = g, n = width * height
  const seaLevel = options.seaLevelM ?? 0, increment = options.flatIncrementM ?? 1e-5, openEdges = options.openEdges ?? true
  if (!(increment > 0)) throw RangeError('flatIncrementM must be positive')
  if (grid.values.length !== n) throw RangeError('Grid values do not match its dimensions')
  if (options.sinks && options.sinks.length !== n) throw RangeError('sinks must have one value per node')
  const source = grid.values, noData = grid.noData, sinks = options.sinks, edges = openEdges && !g.wrap
  const seededValues = Float64Array.from(source), outlet = new Uint8Array(n)
  // 0.44: the seeding of 0.43 without its closures, in its order (ocean, then sinks, then the open edges).
  let seeded = 0
  for (let y = 0; y < height; y++) {
    const poleRow = g.latitude[y] === 90 || g.latitude[y] === -90, edgeRow = openEdges && !poleRow && (y === 0 || y === height - 1)
    for (let x = 0, i = y * width; x < columns; x++, i++) {
      const v = source[i]
      let kind: OutletKind
      if (!Number.isFinite(v) || v === noData || v <= seaLevel) kind = OUTLET.ocean
      else if (sinks?.[i]) kind = OUTLET.sink
      else if (edges && (x === 0 || x === width - 1) || edgeRow) kind = OUTLET.edge
      else continue
      seeded++; outlet[i] = kind
      seededValues[i] = Number.isFinite(v) && v !== noData ? v : seaLevel
    }
  }
  if (!seeded) {
    // A closed world without sea drains to its lowest node.
    let lowest = 0
    for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {const i = y * width + x; if (source[i] < source[lowest]) lowest = i}
    outlet[lowest] = OUTLET.lowest
    const v = source[lowest]
    seededValues[lowest] = Number.isFinite(v) && v !== noData ? v : seaLevel
  }
  // 0.42: filled in place, the copy of the input becoming the routing surface.
  const routing=seededValues, level=seededValues.slice()
  priorityFlood(level,routing,routing,outlet,increment,width,columns,height,g.wrap)
  const values = new Float32Array(n), lakeDepthM = new Float32Array(n)
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {
    const i = y * width + x
    values[i] = outlet[i] === OUTLET.ocean ? source[i] : level[i]
    const depth = outlet[i] === OUTLET.ocean ? 0 : level[i] - source[i]
    lakeDepthM[i] = depth > 0 ? depth : 0
  }
  for (const array of [values, lakeDepthM, routing, outlet]) fillAliasColumn(g, array)
  return {illustrative: true, geometry: g, waterLevel: {width, height, bounds: [...grid.bounds], values, noData: grid.noData}, lakeDepthM, routing, outlet}
}

/** D8 steepest descent on the routing surface (O'Callaghan & Mark 1984) with spherical
 * distances. -1 marks outlets; every other distinct node has a strictly lower receiver. */
export function flowDirectionsD8(surface: FilledSurface): Int32Array {
  const g = surface.geometry
  const receiver=flowReceiversD8(g,surface.routing,surface.outlet)
  fillAliasColumn(g, receiver)
  return receiver
}

/** D-infinity flow (Tarboton 1997, Water Resources Research 33(2)): each node sends
 * `fraction` of its flow to `receiverA` (a cardinal neighbour) and the rest to `receiverB`
 * (the adjacent diagonal), splitting by angle within the steepest of eight facets. Facet
 * sides use the spherical east and north spacings. */
export interface DInfinityDirections {receiverA: Int32Array; receiverB: Int32Array; fraction: Float32Array; /** Flow azimuth in degrees clockwise from north; NaN at outlets. */ azimuthDeg: Float32Array}

export function flowDirectionsDInf(surface: FilledSurface): DInfinityDirections {
  const g = surface.geometry, n = g.width * g.height
  const result=flowDirectionsDInfinity(g,surface.routing,surface.outlet)
  const receiverA=Int32Array.from(result.subarray(0,n)), receiverB=Int32Array.from(result.subarray(n,2*n))
  const fraction=Float32Array.from(result.subarray(2*n,3*n)), azimuthDeg=Float32Array.from(result.subarray(3*n))
  for (const array of [receiverA, receiverB, fraction, azimuthDeg]) fillAliasColumn(g, array)
  return {receiverA, receiverB, fraction, azimuthDeg}
}

function weights(g: SphereGridGeometry, runoff?: ArrayLike<number>) {
  const w = Float64Array.from(g.areaM2)
  if (runoff) {
    if (runoff.length !== w.length) throw RangeError('runoff must have one value per node')
    for (let i = 0; i < w.length; i++) w[i] *= runoff[i]
  }
  return w
}

/** Upstream-first order of the distinct nodes for D8 receivers (Kahn's algorithm). */
function topologicalOrder(g: SphereGridGeometry, receiver: Int32Array) {
  return receiverOrder(g, receiver)
}

/** Flow accumulation in square metres of upstream area (optionally weighted per node by
 * `runoff`, e.g. a runoff ratio). Each node counts its own cell; the outlet values sum to the
 * total weighted area. */
export function flowAccumulationD8(surface: FilledSurface, receiver: Int32Array, runoff?: ArrayLike<number>): Float64Array {
  return accumulationD8(surface, receiver, runoff, topologicalOrder(surface.geometry, receiver))
}
function accumulationD8(surface: FilledSurface, receiver: Int32Array, runoff: ArrayLike<number> | undefined, order: Int32Array) {
  const g = surface.geometry, acc = accumulateD8(order, receiver, weights(g, runoff))
  fillAliasColumn(g, acc)
  return acc
}

export function flowAccumulationDInf(surface: FilledSurface, directions: DInfinityDirections, runoff?: ArrayLike<number>): Float64Array {
  // 0.44: the weights are this call's own copy, so the accumulation runs in place on them.
  const g=surface.geometry, acc=accumulateDInfinityInPlace(g,directions.receiverA,directions.receiverB,directions.fraction,weights(g,runoff))
  fillAliasColumn(g, acc)
  return acc
}

export interface RiverSegment {
  id: string
  /** Node positions from upstream to downstream; consecutive points are neighbouring nodes. */
  coordinates: LonLat[]
  /** Strahler (1957) stream order of the segment. */
  strahler: number
  /** Accumulated (weighted) upstream area at the last river node, square metres. */
  upstreamAreaM2: number
  /** What the segment ends in. */
  mouth: 'confluence' | 'ocean' | 'sink' | 'edge' | 'lowest'
}

/** Vector rivers along D8 paths whose accumulation reaches `minAreaM2`. Segments break at
 * confluences so each carries one Strahler order. */
export function extractRivers(surface: FilledSurface, receiver: Int32Array, accumulation: Float64Array, minAreaM2: number): RiverSegment[] {
  return rivers(surface, receiver, accumulation, minAreaM2, topologicalOrder(surface.geometry, receiver))
}
function rivers(surface: FilledSurface, receiver: Int32Array, accumulation: Float64Array, minAreaM2: number, sequence: Int32Array): RiverSegment[] {
  const g = surface.geometry, {width, height, columns} = g, n = width * height
  const river = new Uint8Array(n), children = new Int32Array(n), strahler = new Int32Array(n), maxCount = new Int32Array(n)
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {const i = y * width + x; if (!surface.outlet[i] && accumulation[i] >= minAreaM2) river[i] = 1}
  for (let k = 0; k < sequence.length; k++) {
    const i = sequence[k]
    if (!river[i]) continue
    const order = strahler[i] === 0 ? 1 : maxCount[i] >= 2 ? strahler[i] + 1 : strahler[i]
    strahler[i] = order
    const j = receiver[i]
    if (j >= 0 && river[j]) {
      children[j]++
      if (order > strahler[j]) {strahler[j] = order; maxCount[j] = 1}
      else if (order === strahler[j]) maxCount[j]++
    }
  }
  const kinds = ['confluence', 'ocean', 'sink', 'edge', 'lowest'] as const
  const position = (i: number): LonLat => {const x = i % width; return [(g.west + x * g.lonStepDeg), g.latitude[(i - x) / width]]}
  const segments: RiverSegment[] = []
  for (let y = 0; y < height; y++) for (let x = 0; x < columns; x++) {
    const start = y * width + x
    if (!river[start] || children[start] === 1) continue
    const coordinates = [position(start)]
    let i = start, mouth: RiverSegment['mouth'] = 'confluence'
    for (;;) {
      const j = receiver[i]
      if (j < 0) {mouth = kinds[surface.outlet[i]] ?? 'edge'; break}
      coordinates.push(position(j))
      if (!river[j]) {mouth = kinds[surface.outlet[j]] ?? 'edge'; break}
      if (children[j] !== 1) break
      i = j
    }
    segments.push({id: `river-${start}`, coordinates, strahler: strahler[start], upstreamAreaM2: accumulation[i], mouth})
  }
  return segments
}

/** Rivers as a vector layer; stroke width grows with Strahler order. */
export function riverLayer(segments: readonly RiverSegment[], style: {id?: string; stroke?: string; widthPerOrder?: number} = {}): VectorLayer {
  const {id = 'rivers', stroke = '#3a78c2', widthPerOrder = .6} = style
  return {id, visible: true, features: segments.map((s): VectorFeature => ({id: s.id, geometry: {type: 'LineString', coordinates: s.coordinates.map(p => [...p])}, stroke, width: widthPerOrder * s.strahler}))}
}

export interface DrainageBasin {id: number; outlet: number; outletPosition: LonLat; kind: Exclude<RiverSegment['mouth'], 'confluence'>; areaM2: number}

/** Basin label per node (-1 for ocean) and one record per outlet that drains land. */
export function drainageBasins(surface: FilledSurface, receiver: Int32Array): {labels: Int32Array; basins: DrainageBasin[]} {
  return basinsAlong(surface, receiver, topologicalOrder(surface.geometry, receiver))
}
function basinsAlong(surface: FilledSurface, receiver: Int32Array, order: Int32Array): {labels: Int32Array; basins: DrainageBasin[]} {
  const g = surface.geometry, {width} = g, n = width * g.height, labels = new Int32Array(n).fill(-1), outlet = surface.outlet, cellArea = g.areaM2
  // 0.43: basin ids by outlet node in a typed array (id + 1) and the areas summed in a typed array, in the same order.
  const basins: DrainageBasin[] = [], byOutlet = new Int32Array(n)
  let area = new Float64Array(64)
  const kinds = ['edge', 'ocean', 'sink', 'edge', 'lowest'] as const
  for (let k = order.length - 1; k >= 0; k--) {
    const i = order[k]
    if (outlet[i] === OUTLET.ocean) continue
    const j = receiver[i], root = j < 0 ? i : outlet[j] === OUTLET.ocean ? j : -2
    if (root === -2) {const id = labels[j]; labels[i] = id; area[id] += cellArea[i]; continue}
    let id = byOutlet[root] - 1
    if (id < 0) {
      const x = root % width
      id = basins.length
      basins.push({id, outlet: root, outletPosition: [(g.west + x * g.lonStepDeg), g.latitude[(root - x) / width]], kind: kinds[outlet[root]], areaM2: 0})
      byOutlet[root] = id + 1
      if (id === area.length) {const grown = new Float64Array(area.length * 2); grown.set(area); area = grown}
    }
    area[id] += cellArea[i]
    labels[i] = id
  }
  for (const basin of basins) basin.areaM2 = area[basin.id]
  fillAliasColumn(g, labels)
  return {labels, basins}
}

export interface Lake {
  id: number
  levelM: number
  areaM2: number
  maxDepthM: number
  volumeM3: number
  /** Node through which the lake overflows (the first node downstream outside it), or -1 for a lake ending in an outlet. */
  spill: number
  spillPosition?: LonLat
  /** Outline of the lake's cells in RFC 7946 winding (exteriors counterclockwise); use `rewindForD3` before drawing with d3. */
  geometry: Polygon | MultiPolygon
}

/** Lakes are 4-connected nodes covered by at least `minDepthM` of filled water. */
export function extractLakes(surface: FilledSurface, receiver: Int32Array, minDepthM = 0): Lake[] {
  const g = surface.geometry, {width, height, columns} = g, n = width * height, depth = surface.lakeDepthM
  const label = new Int32Array(n).fill(-1), stack: number[] = [], lakes: Lake[] = []
  const wet = (i: number) => depth[i] > minDepthM && !surface.outlet[i]
  const side = (x: number, y: number, d: number) => {
    // d: 0 east, 1 north, 2 west, 3 south.
    const ny = y + (d === 1 ? -1 : d === 3 ? 1 : 0)
    let nx = x + (d === 0 ? 1 : d === 2 ? -1 : 0)
    if (ny < 0 || ny >= height) return -1
    if (g.wrap) nx = (nx + columns) % columns
    else if (nx < 0 || nx >= width) return -1
    return ny * width + nx
  }
  for (let y0 = 0; y0 < height; y0++) for (let x0 = 0; x0 < columns; x0++) {
    const s = y0 * width + x0
    if (label[s] >= 0 || !wet(s)) continue
    const id = lakes.length, cells: number[] = []
    label[s] = id; stack.push(s)
    while (stack.length) {
      const i = stack.pop()!
      cells.push(i)
      const x = i % width, y = (i - x) / width
      for (let d = 0; d < 4; d++) {const j = side(x, y, d); if (j >= 0 && label[j] < 0 && wet(j)) {label[j] = id; stack.push(j)}}
    }
    let areaM2 = 0, maxDepthM = 0, volumeM3 = 0, spill = -1
    for (const i of cells) {
      areaM2 += g.areaM2[i]; volumeM3 += g.areaM2[i] * depth[i]; maxDepthM = Math.max(maxDepthM, depth[i])
    }
    // Follow the routing from any lake node until it leaves the lake.
    for (let i = cells[0]; ; ) {const j = receiver[i]; if (j < 0) break; if (label[j] !== id) {spill = j; break} i = j}
    const lake: Lake = {id, levelM: surface.waterLevel.values[s], areaM2, maxDepthM, volumeM3, spill, geometry: outline(g, cells, i => label[i] === id, side)}
    if (spill >= 0) {const x = spill % width; lake.spillPosition = [(g.west + x * g.lonStepDeg), g.latitude[(spill - x) / width]]}
    lakes.push(lake)
  }
  return lakes
}

/** Trace the boundary between member cells and the rest along cell edges (midway between nodes). */
function outline(g: SphereGridGeometry, cells: readonly number[], member: (i: number) => boolean, side: (x: number, y: number, d: number) => number): Polygon | MultiPolygon {
  const {width, columns, height} = g, [south, north] = [g.latitude[height - 1], g.latitude[0]]
  const dLon = g.lonStepDeg, dLat = height > 1 ? g.latitude[0] - g.latitude[1] : 0
  const cornerColumns = g.wrap ? columns : columns + 1
  const key = (cx: number, cy: number) => cy * cornerColumns + (g.wrap ? (cx + columns) % columns : cx)
  // Directed edges with the lake on the left, in corner coordinates (cy grows southward).
  const next = new Map<number, number[]>()
  const add = (ax: number, ay: number, bx: number, by: number) => {
    const from = key(ax, ay), list = next.get(from)
    const edge = [bx, by, ax, ay]
    if (list) list.push(...edge); else next.set(from, edge)
  }
  for (const i of cells) {
    const x = i % width, y = (i - x) / width
    if (!(side(x, y, 3) >= 0 && member(side(x, y, 3)))) add(x, y + 1, x + 1, y + 1)
    if (!(side(x, y, 0) >= 0 && member(side(x, y, 0)))) add(x + 1, y + 1, x + 1, y)
    if (!(side(x, y, 1) >= 0 && member(side(x, y, 1)))) add(x + 1, y, x, y)
    if (!(side(x, y, 2) >= 0 && member(side(x, y, 2)))) add(x, y, x, y + 1)
  }
  const cornerLon = (cx: number) => g.west + (cx - .5) * dLon
  const cornerLat = (cy: number) => Math.min(north, Math.max(south, north - (cy - .5) * dLat))
  const rings: Position[][] = []
  for (const [start, list] of next) {
    while (list.length) {
      const ring: Position[] = []
      let bx = list[0], by = list[1], ax = list[2], ay = list[3]
      list.splice(0, 4)
      let lon = cornerLon(ax)
      ring.push([lon, cornerLat(ay)])
      for (;;) {
        // Unwrap longitude so consecutive vertices stay adjacent across the antimeridian.
        let step = bx - ax
        if (g.wrap) step = ((step % columns) + columns + columns / 2) % columns - columns / 2
        lon += step * dLon
        ring.push([lon, cornerLat(by)])
        const k = key(bx, by), out = next.get(k)
        if (k === start || !out || !out.length) break
        // At a saddle corner take the tightest left turn (lake on the left) so cells touching
        // only diagonally stay in separate rings, as 4-connected lakes require.
        let pick = 0
        if (out.length > 4) {
          const inX = step, inY = by - ay
          let best = Infinity
          for (let e = 0; e < out.length; e += 4) {
            let ox = out[e] - out[e + 2]
            if (g.wrap) ox = ((ox % columns) + columns + columns / 2) % columns - columns / 2
            const oy = out[e + 1] - out[e + 3], turn = inX * oy - inY * ox
            if (turn < best) {best = turn; pick = e}
          }
        }
        ax = out[pick + 2]; ay = out[pick + 3]; bx = out[pick]; by = out[pick + 1]
        out.splice(pick, 4)
      }
      ring[ring.length - 1] = [...ring[0]]
      if (ring.length >= 4) rings.push(ring)
    }
  }
  // In lon/lat with north up the traced exteriors are counterclockwise (cy grows southward flips the sense).
  const exteriors = rings.filter(r => ringArea2(r) > 0), holes = rings.filter(r => ringArea2(r) <= 0)
  if (!holes.length) return exteriors.length === 1 ? {type: 'Polygon', coordinates: [exteriors[0]]} : {type: 'MultiPolygon', coordinates: exteriors.map(r => [r])}
  // Holes go to the smallest ring round them, at any depth (#181, as #130): a pond on an island in a lake is a hole of
  // the island, not of the land round the lake. On a wrapping grid a hole is first moved by a turn (±360°) into the
  // unwrapped longitudes of an outline that holds it, so the hole lies inside its polygon in the plane too.
  const aligned = g.wrap ? holes.map(hole => {
    const [hx, hy] = hole[0]
    for (const shift of [0, 360, -360]) if (exteriors.some(outer => pointInRing(outer, hx + shift, hy))) return shift ? hole.map(([x, y]) => [x + shift, y]) : hole
    return hole
  }) : holes
  return nestRings([...exteriors, ...aligned]) ?? {type: 'MultiPolygon', coordinates: []}
}

export interface DrainageAnalysis {
  illustrative: true
  surface: FilledSurface
  receiver: Int32Array
  accumulationM2: Float64Array
  rivers: RiverSegment[]
  basins: DrainageBasin[]
  basinLabels: Int32Array
  lakes: Lake[]
}

export type DrainageOptions = HydrologyOptions & {minRiverAreaM2: number; runoff?: ArrayLike<number>; minLakeDepthM?: number}

/**
 * The whole D8 chain: fill, route, accumulate, rivers above `minRiverAreaM2`, basins and lakes. 0.43: one pass of the
 * receivers' topological order serves accumulation, basins and rivers (each of the three functions alone takes its own;
 * 0.42 took it three times here). The result is that of calling the functions one after another.
 */
export function analyzeDrainage(grid: ElevationGridView, options: DrainageOptions): DrainageAnalysis {
  const surface = fillDepressions(grid, options), receiver = flowDirectionsD8(surface)
  const order = topologicalOrder(surface.geometry, receiver)
  const accumulationM2 = accumulationD8(surface, receiver, options.runoff, order)
  const {labels, basins} = basinsAlong(surface, receiver, order)
  return {illustrative: true, surface, receiver, accumulationM2, rivers: rivers(surface, receiver, accumulationM2, options.minRiverAreaM2, order), basins, basinLabels: labels, lakes: extractLakes(surface, receiver, options.minLakeDepthM)}
}
