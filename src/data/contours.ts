import type {MultiPolygon, Position} from 'geojson'
import type {ElevationGridView} from '../core/types'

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

interface Grid {w: number; h: number; x: (i: number) => number; y: (j: number) => number; v: (i: number, j: number) => number}
function gridOf(grid: ElevationGridView): Grid {
  const {width: w, height: h, values, bounds, noData} = grid
  if (!(w >= 2 && h >= 2) || values.length < w * h) throw new RangeError('contours: the grid needs at least 2 × 2 nodes and width × height values')
  const [west, south, east, north] = bounds
  return {
    w, h,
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
// The two edges at each corner.
const AROUND = [[3, 0], [0, 1], [1, 2], [2, 3]]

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
  const from = pad ? -1 : 0, toI = pad ? g.w - 1 : g.w - 2, toJ = pad ? g.h - 1 : g.h - 2
  const state = [false, false, false, false], value = [0, 0, 0, 0]
  for (let j = from; j <= toJ; j++) for (let i = from; i <= toI; i++) {
    let count = 0
    for (let c = 0; c < 4; c++) {value[c] = g.v(i + CORNER_I[c], j + CORNER_J[c]); state[c] = value[c] >= t; if (state[c]) count++}
    if (count === 0 || count === 4) continue
    if (!pad && value.some(v => v === -Infinity)) continue
    const crossed: number[] = []
    for (let e = 0; e < 4; e++) if (state[e] !== state[(e + 1) % 4]) crossed.push(e)
    const pairs: [number, number, number][] = [] // edge, edge, a corner on one side
    if (crossed.length === 2) {
      const [a, b] = crossed
      const corner = AROUND.findIndex(([p, q]) => (p === a && q === b) || (p === b && q === a))
      pairs.push([a, b, corner >= 0 ? corner : a])
    } else {
      // Saddle: the centre decides whether the corners above are joined (cut off the ones below) or not.
      const centre = (value[0] + value[1] + value[2] + value[3]) / 4 >= t
      for (let c = 0; c < 4; c++) if (state[c] !== centre) pairs.push([AROUND[c][0], AROUND[c][1], c])
    }
    for (const [a, b, corner] of pairs) {
      // Orientation from the edge midpoints in index space (east right, north up): the inside on the left.
      const mid = (e: number): [number, number] => [(CORNER_I[e] + CORNER_I[(e + 1) % 4]) / 2, -(CORNER_J[e] + CORNER_J[(e + 1) % 4]) / 2]
      const [ax, ay] = mid(a), [bx, by] = mid(b), kx = CORNER_I[corner], ky = -CORNER_J[corner]
      const left = (bx - ax) * (ky - ay) - (by - ay) * (kx - ax) > 0
      const forward = left === state[corner]
      const p = point(i, j, a), q = point(i, j, b)
      if (p[0] === q[0] && p[1] === q[1]) continue
      out.push(forward ? [p, q] : [q, p])
    }
  }
  return out
}

function area2(ring: Position[]): number {
  let s = 0
  for (let i = 0, n = ring.length, j = n - 1; i < n; j = i++) s += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]
  return s
}
function contains(ring: Position[], x: number, y: number): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1]
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
function innerPoint(ring: Position[]): Position {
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
const keyOf = (p: Position) => `${p[0]},${p[1]}`

/** Closed rings from directed segments (inside on the left); where the outline touches itself, the first segment clockwise from the way back. */
function rings(list: readonly [Position, Position][]): Position[][] {
  const leaving = new Map<string, number[]>()
  list.forEach(([p], i) => {const k = keyOf(p), l = leaving.get(k); if (l) l.push(i); else leaving.set(k, [i])})
  const used = new Uint8Array(list.length), out: Position[][] = []
  for (let seed = 0; seed < list.length; seed++) {
    if (used[seed]) continue
    used[seed] = 1
    const ring: Position[] = [list[seed][0]]
    for (let current = seed; ;) {
      const [p, q] = list[current]
      let next = -1, best = Infinity
      const back = Math.atan2(p[1] - q[1], p[0] - q[0])
      for (const c of leaving.get(keyOf(q)) ?? []) {
        if (used[c] && c !== seed) continue
        let turn = back - Math.atan2(list[c][1][1] - q[1], list[c][1][0] - q[0])
        while (turn <= 0) turn += 2 * Math.PI
        while (turn > 2 * Math.PI) turn -= 2 * Math.PI
        if (turn < best) {best = turn; next = c}
      }
      if (next < 0 || next === seed) break
      used[next] = 1
      ring.push(list[next][0])
      current = next
    }
    // A walk that passes a point twice (two outlines touching there) is cut into loops that do not.
    const stack: Position[] = [], at = new Map<string, number>()
    for (const p of ring) {
      const k = keyOf(p), j = at.get(k)
      if (j === undefined) {at.set(k, stack.length); stack.push(p); continue}
      const loop = stack.slice(j)
      for (let m = j + 1; m < stack.length; m++) at.delete(keyOf(stack[m]))
      stack.length = j + 1
      if (loop.length >= 3 && area2(loop) !== 0) out.push(loop)
    }
    if (stack.length >= 3 && area2(stack) !== 0) out.push(stack)
  }
  return out
}
function polygons(list: readonly [Position, Position][]): MultiPolygon {
  const outers: {ring: Position[]; area: number; holes: Position[][]}[] = [], holes: Position[][] = []
  for (const ring of rings(list)) {
    const a = area2(ring)
    if (a > 0) outers.push({ring, area: a, holes: []}); else holes.push(ring)
  }
  for (const hole of holes) {
    // The smallest exterior larger than the hole that contains a point of it (an island inside the hole may hold that point too).
    const [x, y] = innerPoint(hole), size = -area2(hole)
    let owner: (typeof outers)[number] | undefined
    for (const o of outers) if (o.area > size && (!owner || o.area < owner.area) && contains(o.ring, x, y)) owner = o
    owner?.holes.push(hole)
  }
  const close = (r: Position[]) => [...r, r[0]]
  return {type: 'MultiPolygon', coordinates: outers.map(o => [close(o.ring), ...o.holes.map(close)])}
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
  const out: [Position, Position][] = []
  for (const [p, q] of lower) {
    const vertical = p[0] === q[0], horizontal = p[1] === q[1]
    const along = vertical ? byX.get(p[0]) : horizontal ? byY.get(p[1]) : undefined
    const a = vertical ? p[1] : p[0], b = vertical ? q[1] : q[0]
    const cuts = along ? along.filter(c => (c - a) * (c - b) < 0).sort((u, v) => (u - v) * Math.sign(b - a)) : []
    if (!cuts.length) {out.push([p, q]); continue}
    let from = p
    for (const c of cuts) {const to: Position = vertical ? [p[0], c] : [c, p[1]]; out.push([from, to]); from = to}
    out.push([from, q])
  }
  return out
}

/** Lines at each level: closed rings repeat their first point; lines that reach the grid's edge or missing nodes stay open. */
export function contourLines(grid: ElevationGridView, levels: readonly number[]): ContourLines[] {
  const g = gridOf(grid)
  return levels.map(level => {
    const list = segments(g, level, false, new Map())
    const next = new Map<string, number>(), incoming = new Set<string>()
    list.forEach(([p, q], i) => {next.set(keyOf(p), i); incoming.add(keyOf(q))})
    const used = new Uint8Array(list.length), lines: Position[][] = []
    const follow = (start: number) => {
      const line: Position[] = [list[start][0]]
      for (let at = start; at >= 0 && !used[at];) {
        used[at] = 1
        line.push(list[at][1])
        at = next.get(keyOf(list[at][1])) ?? -1
      }
      lines.push(line)
    }
    // Open lines first, from their starts; then the closed rings.
    list.forEach(([p], i) => {if (!used[i] && !incoming.has(keyOf(p))) follow(i)})
    list.forEach((_, i) => {if (!used[i]) follow(i)})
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
    const count = new Map<string, number>()
    for (const [p, q] of list) {const k = `${keyOf(p)}>${keyOf(q)}`; count.set(k, (count.get(k) ?? 0) + 1)}
    const kept = list.filter(([p, q]) => {
      const back = `${keyOf(q)}>${keyOf(p)}`, n = count.get(back) ?? 0
      if (!n) return true
      count.set(back, n - 1)
      return false
    })
    return {lower, upper, geometry: polygons(kept)}
  })
}
