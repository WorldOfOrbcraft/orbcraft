import {batch} from '../native/compute'
import binary from '../native/contoursBinary'
const run=/* @__PURE__ */ batch(binary)
import type {MultiPolygon, Position} from 'geojson'
import type {ElevationGridView} from '../core/types'
import {linkDirectedEdges, nestRings, vertexIds} from '../geometry/nestRings'

/**
 * Contours of an elevation grid (#100, `/data/contours`), by marching squares with linear
 * interpolation along the cell edges: lines at given levels, areas at or above thresholds, and
 * bands between thresholds. The grid is the library's `ElevationGridView` (row-major nodes from
 * north to south, bounds on the outer nodes); output positions are [lon, lat] in its bounds, or
 * whatever units the bounds are in (a plane grid works the same way).
 *
 * - A node that is `noData` or not finite counts as below every threshold. Areas and bands are
 *   closed along the grid's edge (the outer nodes) and round missing nodes; lines stop there.
 * - A saddle cell (two diagonal corners above) is decided by the mean of its four corners.
 * - Areas come out as GeoJSON wants them: exteriors counter-clockwise, holes clockwise (in
 *   east-north axes). Bands `[t_i, t_{i+1})` reuse the very points of the areas at both
 *   thresholds, so neighbouring bands share their boundaries vertex for vertex: they make a
 *   partition that `checkRegionTopology` accepts, ready to be the regions of a layer.
 * - The grid is not modified. Nothing is smoothed or simplified.
 */
export interface ContourLines {level: number; lines: Position[][]}
export interface ContourArea {threshold: number; geometry: MultiPolygon}
export interface ContourBand {
  lower: number
  /** Null for the last band (everything at or above `lower`). */
  upper: number | null
  geometry: MultiPolygon
}

interface Grid {values:ArrayLike<number>; noData?:number; w: number; h: number; x: (i: number) => number; y: (j: number) => number; v: (i: number, j: number) => number}
function gridOf(grid: ElevationGridView): Grid {
  const {width: w, height: h, values, bounds, noData} = grid
  if (!Number.isInteger(w)||!Number.isInteger(h)||!(w >= 2 && h >= 2) || values.length < w * h) throw new RangeError('contours: the grid needs at least 2 × 2 nodes and width × height values')
  const [west, south, east, north] = bounds
  return {
    w, h, values, noData,
    x: i => i === w - 1 ? east : west + (east - west) * i / (w - 1),
    y: j => j === h - 1 ? south : north - (north - south) * j / (h - 1),
    v: (i, j) => {
      if (i < 0 || j < 0 || i >= w || j >= h) return -Infinity
      const value = values[j * w + i]
      return Number.isFinite(value) && value !== noData ? value : -Infinity
    },
  }
}

// Corners of a cell: 0 top-left (i, j), 1 top-right (i+1, j), 2 bottom-right (i+1, j+1), 3 bottom-left (i, j+1).
// Edges: 0 top (corners 0-1), 1 right (1-2), 2 bottom (2-3), 3 left (3-0). Edge e lies between corners e and (e+1)%4.
const CORNER_I = [0, 1, 1, 0], CORNER_J = [0, 0, 1, 1]
/**
 * Directed segments of the boundary of {v ≥ t} with the inside on the left (east-north axes),
 * as start and end points; `pad` closes the region along the grid's edge.
 */
function segments(g: Grid, t: number, pad: boolean, cache: Map<number, Position>): [Position, Position][] {
  const out: [Position, Position][] = []
  const W = g.w + 2
  // The crossing on an edge between two nodes, cached by edge so that every ring and band shares it.
  const point = (i: number, j: number, e: number): Position => {
    const ai = i + CORNER_I[e], aj = j + CORNER_J[e], bi = i + CORNER_I[(e + 1) % 4], bj = j + CORNER_J[(e + 1) % 4]
    const horizontal = aj === bj, li = Math.min(ai, bi), lj = Math.min(aj, bj)
    const key = ((lj + 1) * W + (li + 1)) * 2 + (horizontal ? 0 : 1)
    let p = cache.get(key)
    if (p) return p
    const pi = li, pj = lj, qi = horizontal ? li + 1 : li, qj = horizontal ? lj : lj + 1
    const vp = g.v(pi, pj), vq = g.v(qi, qj)
    let f: number
    if (vp === -Infinity) f = 1
    else if (vq === -Infinity) f = 0
    else f = Math.min(1, Math.max(0, (t - vp) / (vq - vp)))
    const xp = g.x(Math.max(0, Math.min(g.w - 1, pi))), yp = g.y(Math.max(0, Math.min(g.h - 1, pj)))
    const xq = g.x(Math.max(0, Math.min(g.w - 1, qi))), yq = g.y(Math.max(0, Math.min(g.h - 1, qj)))
    p = f === 0 ? [xp, yp] : f === 1 ? [xq, yq] : [xp + (xq - xp) * f, yp + (yq - yp) * f]
    cache.set(key, p)
    return p
  }
  const segments=run(0,5+g.values.length,data=>{
    data.set([g.w,g.h,t,+pad,g.noData??NaN])
    data.set(g.values,5)
  })
  for(let k=0;k<segments.length;k+=4){
    const i=segments[k],j=segments[k+1]
    const p=point(i,j,segments[k+2]),q=point(i,j,segments[k+3])
    if(p[0]!==q[0] || p[1]!==q[1]) out.push([p,q])
  }
  return out
}

/** Polygons of directed segments (inside on the left): rings walked by `linkDirectedEdges`, holes nested at any depth by `nestRings`. */
function polygons(list: readonly [Position, Position][]): MultiPolygon {
  const nested = nestRings(linkDirectedEdges(list), {trust: 'orientation', order: 'input'})
  return {type: 'MultiPolygon', coordinates: !nested ? [] : nested.type === 'Polygon' ? [nested.coordinates] : nested.coordinates}
}

/**
 * Segments of a lower area's boundary cut at the points of an upper one that lie on them. Where
 * both run along the grid's edge or beside a missing node (the only places their pieces can
 * overlap), the lower runs from node to node and the upper stops part way; cut there, the shared
 * part cancels exactly. Such pieces lie along grid lines, so only axis-aligned segments are cut.
 */
function splitAt(lower: readonly [Position, Position][], upper: readonly [Position, Position][]): [Position, Position][] {
  const byX = new Map<number, number[]>(), byY = new Map<number, number[]>()
  for (const [p] of upper) {
    const ys = byX.get(p[0]); if (ys) ys.push(p[1]); else byX.set(p[0], [p[1]])
    const xs = byY.get(p[1]); if (xs) xs.push(p[0]); else byY.set(p[1], [p[0]])
  }
  // Sorted once, so the cuts of a segment are a range found by bisection.
  for (const list of byX.values()) list.sort((u, v) => u - v)
  for (const list of byY.values()) list.sort((u, v) => u - v)
  const above = (list: number[], value: number) => {let lo = 0, hi = list.length; while (lo < hi) {const mid = (lo + hi) >> 1; if (list[mid] <= value) lo = mid + 1; else hi = mid} return lo}
  const out: [Position, Position][] = []
  for (const [p, q] of lower) {
    const vertical = p[0] === q[0], horizontal = p[1] === q[1]
    const along = vertical ? byX.get(p[0]) : horizontal ? byY.get(p[1]) : undefined
    const a = vertical ? p[1] : p[0], b = vertical ? q[1] : q[0], lo = a < b ? a : b, hi = a < b ? b : a
    if (!along) {out.push([p, q]); continue}
    // Strictly between the ends, from a towards b.
    const from = above(along, lo)
    let to = from
    while (to < along.length && along[to] < hi) to++
    if (to === from) {out.push([p, q]); continue}
    let at = p
    for (let k = 0; k < to - from; k++) {
      const c = along[a < b ? from + k : to - 1 - k], next: Position = vertical ? [p[0], c] : [c, p[1]]
      out.push([at, next]); at = next
    }
    out.push([at, q])
  }
  return out
}

/** Lines at each level: closed rings repeat their first point; lines that reach the grid's edge or missing nodes stay open. */
export function contourLines(grid: ElevationGridView, levels: readonly number[]): ContourLines[] {
  const g = gridOf(grid)
  return levels.map(level => {
    const list = segments(g, level, false, new Map()), m = list.length
    const ends: Position[] = new Array(2 * m)
    for (let i = 0; i < m; i++) {ends[2 * i] = list[i][0]; ends[2 * i + 1] = list[i][1]}
    const {ids, count} = vertexIds(ends)
    // The segment leaving each vertex (the last one, as before) and whether one arrives there.
    const next = new Int32Array(count).fill(-1), incoming = new Uint8Array(count)
    for (let i = 0; i < m; i++) {next[ids[2 * i]] = i; incoming[ids[2 * i + 1]] = 1}
    const used = new Uint8Array(m), lines: Position[][] = []
    const follow = (start: number) => {
      const line: Position[] = [list[start][0]]
      for (let at = start; at >= 0 && !used[at];) {
        used[at] = 1
        line.push(list[at][1])
        at = next[ids[2 * at + 1]]
      }
      lines.push(line)
    }
    // Open lines first, from their starts; then the closed rings.
    for (let i = 0; i < m; i++) if (!used[i] && !incoming[ids[2 * i]]) follow(i)
    for (let i = 0; i < m; i++) if (!used[i]) follow(i)
    return {level, lines}
  })
}

/** The ground at or above each threshold. */
export function contourAreas(grid: ElevationGridView, thresholds: readonly number[]): ContourArea[] {
  const g = gridOf(grid)
  return thresholds.map(threshold => ({threshold, geometry: polygons(segments(g, threshold, true, new Map()))}))
}

/** The ground in each band [t_i, t_{i+1}) of increasing thresholds; the last band has no upper bound. */
export function contourBands(grid: ElevationGridView, thresholds: readonly number[]): ContourBand[] {
  const g = gridOf(grid)
  for (let i = 1; i < thresholds.length; i++) if (!(thresholds[i] > thresholds[i - 1])) throw new RangeError('contourBands: thresholds must increase')
  const all = thresholds.map(t => segments(g, t, true, new Map()))
  return thresholds.map((lower, i) => {
    const upper = i + 1 < thresholds.length ? thresholds[i + 1] : null
    // The boundary of the lower area and, turned round, that of the upper one; a piece both share (along the
    // grid's edge) cancels.
    const list: [Position, Position][] = upper === null ? all[i].slice() : splitAt(all[i], all[i + 1])
    if (upper !== null) for (const [p, q] of all[i + 1]) list.push([q, p])
    const m = list.length, ends: Position[] = new Array(2 * m)
    for (let k = 0; k < m; k++) {ends[2 * k] = list[k][0]; ends[2 * k + 1] = list[k][1]}
    const {ids, count: n} = vertexIds(ends)
    // Directed edges by vertex ids; an edge cancels one of the opposite direction met before or after it.
    const count = new Map<number, number>()
    for (let k = 0; k < m; k++) {const key = ids[2 * k] * n + ids[2 * k + 1]; count.set(key, (count.get(key) ?? 0) + 1)}
    const kept = list.filter((_, k) => {
      const back = ids[2 * k + 1] * n + ids[2 * k], c = count.get(back) ?? 0
      if (!c) return true
      count.set(back, c - 1)
      return false
    })
    return {lower, upper, geometry: polygons(kept)}
  })
}
