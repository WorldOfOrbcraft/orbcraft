import type {Position} from '../core/geojson'
import type {PartitionCellPath, PartitionCells, PartitionSeed} from './seeds'
import {RAD} from '../core/angles'

/**
 * Seed partitions under any distance (0.19.0, #150, `/content/seed-distance`): weighted cells, borders that wander,
 * walls the cells do not reach across. `seedPartition({..., cells: distanceCells(distance)})` samples every mask on a
 * grid of `resolution` cells along its longer side (on the sphere: along 360° of longitude); each grid edge whose ends
 * go to different seeds gets a border point by bisection (to 1/16384 of a cell, kept at least 1/1000 of a cell from
 * the grid nodes), and grid squares are joined into borders (marching squares, several seeds meeting at the middle of
 * a square). Borders have about one vertex per grid cell they cross; masks, blocks and everything after the cells
 * work exactly as for Voronoi cells. Hooks chain: each ready one takes the distance it adjusts as `base`.
 */

/**
 * Distance from a point to a seed, for `distanceCells` (#150). `point` is [x, y] in frame units or
 * [lon, lat] in degrees (a scratch array: copy it to keep it); `base` is the plain distance (Euclidean in frame units,
 * or the great-circle angle in degrees). Each point goes to the seed of its mask at the least distance; where every
 * seed of the mask is at `Infinity` (or NaN) the ground is a gap. The hook must not depend on anything but its
 * arguments and must be continuous except where it means to jump (a barrier): borders are found by bisection.
 */
export type PartitionDistance = (point: Position, seed: PartitionSeed, index: number, base: number) => number

export interface DistanceCellsOptions {
  /** Grid cells along the longer side of each mask's box (on the sphere: along 360° of longitude). Default 256. */
  resolution?: number
}
/** Cells of the seeds of every mask by a distance function, through a grid (see above). */
export function distanceCells(distance: PartitionDistance, options: DistanceCellsOptions = {}): PartitionCells {
  const resolution = options.resolution ?? 256
  if (!(Number.isInteger(resolution) && resolution >= 2)) throw new RangeError('distanceCells: resolution must be an integer of at least 2')
  return {
    borders({surface, seeds, list, vectors, box, maskBox}) {
      const sphere = surface === 'sphere'
      let [gx0, gy0, gx1, gy1] = maskBox
      const pad = Math.max(gx1 - gx0, gy1 - gy0) / resolution
      gx0 = Math.max(box[0], gx0 - pad); gy0 = Math.max(box[1], gy0 - pad); gx1 = Math.min(box[2], gx1 + pad); gy1 = Math.min(box[3], gy1 + pad)
      return metricBorders(list, seeds, distance, sphere, vectors, gx0, gy0, gx1, gy1, sphere ? 360 / resolution : pad)
    },
  }
}

/** A border path of the grid partition with the seed (global index, or -1 for none) on each side. */
type MetricPath = PartitionCellPath
/**
 * Borders between the seeds of one mask under a distance hook: the seed of every node of a grid over [gx0, gx1] ×
 * [gy0, gy1], a border point on every grid edge whose ends differ (bisection on the two seeds' distances), joined
 * square by square, and the grid's outline (the seed inside on its left, none outside).
 */
function metricBorders(list: readonly number[], seeds: readonly PartitionSeed[], hook: PartitionDistance, sphere: boolean, vectors: readonly (readonly number[])[],
  gx0: number, gy0: number, gx1: number, gy1: number, cell: number): MetricPath[] {
  const nx = Math.max(1, Math.ceil((gx1 - gx0) / cell - 1e-9)), ny = Math.max(1, Math.ceil((gy1 - gy0) / cell - 1e-9))
  const xAt = (i: number) => i === nx ? gx1 : gx0 + (gx1 - gx0) * i / nx, yAt = (j: number) => j === ny ? gy1 : gy0 + (gy1 - gy0) * j / ny
  const point: Position = [0, 0]
  let px = 0, py = 0, vx = 0, vy = 0, vz = 0
  const at = (x: number, y: number) => {
    px = x; py = y
    if (sphere) {const l = x * RAD, f = y * RAD, c = Math.cos(f); vx = c * Math.cos(l); vy = c * Math.sin(l); vz = Math.sin(f)}
  }
  const distance = (i: number) => {
    let base: number
    if (sphere) {const v = vectors[i]; base = Math.acos(Math.max(-1, Math.min(1, v[0] * vx + v[1] * vy + v[2] * vz))) / RAD}
    else base = Math.hypot(px - seeds[i].point[0], py - seeds[i].point[1])
    point[0] = px; point[1] = py
    const d = hook(point, seeds[i], i, base)
    return d === d ? d : Infinity
  }
  // The seed of every node: the least distance, the first seed on a tie, -1 where every seed is out of reach.
  const W = nx + 1, label = new Int32Array(W * (ny + 1))
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    at(xAt(i), yAt(j))
    let best = -1, score = Infinity
    for (const s of list) {const d = distance(s); if (d < score) {score = d; best = s}}
    label[j * W + i] = best
  }
  /** Whether the point at (x, y) is on a's side of the border between seeds a and b. */
  const sideA = (a: number, b: number, x: number, y: number) => {
    at(x, y)
    if (a < 0) return !(distance(b) < Infinity)
    const da = distance(a)
    return b < 0 ? da < Infinity : da <= distance(b)
  }
  // Border points of grid edges, shared by the two squares of an edge: horizontal edge (i, j) → (i + 1, j) at
  // [h], vertical edge (i, j) → (i, j + 1) at [v].
  const hx = new Float64Array(nx * (ny + 1)).fill(NaN), hy = new Float64Array(nx * (ny + 1))
  const vxs = new Float64Array(W * ny).fill(NaN), vys = new Float64Array(W * ny)
  const crossing = (ax: number, ay: number, bx: number, by: number, a: number, b: number): [number, number] => {
    let lo = 0, hi = 1
    for (let k = 0; k < 14; k++) {
      const t = (lo + hi) / 2
      if (sideA(a, b, ax + (bx - ax) * t, ay + (by - ay) * t)) lo = t; else hi = t
    }
    const t = Math.min(0.999, Math.max(0.001, (lo + hi) / 2))
    return [ax + (bx - ax) * t, ay + (by - ay) * t]
  }
  const hPoint = (i: number, j: number): Position => {
    const k = j * nx + i
    if (hx[k] !== hx[k]) [hx[k], hy[k]] = crossing(xAt(i), yAt(j), xAt(i + 1), yAt(j), label[j * W + i], label[j * W + i + 1])
    return [hx[k], hy[k]]
  }
  const vPoint = (i: number, j: number): Position => {
    const k = j * W + i
    if (vxs[k] !== vxs[k]) [vxs[k], vys[k]] = crossing(xAt(i), yAt(j), xAt(i), yAt(j + 1), label[j * W + i], label[(j + 1) * W + i])
    return [vxs[k], vys[k]]
  }
  const out: MetricPath[] = []
  const xs: Position[] = [], before: number[] = [], after: number[] = []
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    // Corners counter-clockwise; a border point on each side whose ends differ, with the seeds before and after it.
    const c0 = label[j * W + i], c1 = label[j * W + i + 1], c2 = label[(j + 1) * W + i + 1], c3 = label[(j + 1) * W + i]
    if (c0 === c1 && c1 === c2 && c2 === c3) continue
    xs.length = before.length = after.length = 0
    if (c0 !== c1) {xs.push(hPoint(i, j)); before.push(c0); after.push(c1)}
    if (c1 !== c2) {xs.push(vPoint(i + 1, j)); before.push(c1); after.push(c2)}
    if (c2 !== c3) {xs.push(hPoint(i, j + 1)); before.push(c2); after.push(c3)}
    if (c3 !== c0) {xs.push(vPoint(i, j)); before.push(c3); after.push(c0)}
    if (xs.length === 2) {
      // The chord from the second point back to the first has the seed after the first on its left.
      out.push({points: [xs[1], xs[0]], left: after[0], right: after[1]})
      continue
    }
    // Several seeds (or a saddle of two): every border point joined to the middle, the seed after it on the left.
    let mx = 0, my = 0
    for (const p of xs) {mx += p[0]; my += p[1]}
    const middle: Position = [mx / xs.length, my / xs.length]
    for (let k = 0; k < xs.length; k++) out.push({points: [middle, xs[k]], left: after[k], right: before[k]})
  }
  // The grid's outline, counter-clockwise, cut where the seed changes: the seed inside on the left.
  const outline: {x: number; y: number; label: number}[] = []
  for (let i = 0; i < nx; i++) outline.push({x: xAt(i), y: gy0, label: label[i]})
  for (let j = 0; j < ny; j++) outline.push({x: gx1, y: yAt(j), label: label[j * W + nx]})
  for (let i = nx; i > 0; i--) outline.push({x: xAt(i), y: gy1, label: label[ny * W + i]})
  for (let j = ny; j > 0; j--) outline.push({x: gx0, y: yAt(j), label: label[j * W]})
  let run: Position[] = [], runLabel = outline[0].label
  const first = run
  for (let k = 0; k < outline.length; k++) {
    const p = outline[k], q = outline[k + 1 === outline.length ? 0 : k + 1]
    run.push([p.x, p.y])
    if (p.label !== q.label) {
      const x = p.y === q.y ? hPoint(p.x < q.x ? Math.round((p.x - gx0) / (gx1 - gx0) * nx) : Math.round((q.x - gx0) / (gx1 - gx0) * nx), p.y === gy0 ? 0 : ny)
        : vPoint(p.x === gx0 ? 0 : nx, p.y < q.y ? Math.round((p.y - gy0) / (gy1 - gy0) * ny) : Math.round((q.y - gy0) / (gy1 - gy0) * ny))
      run.push(x)
      if (run !== first) out.push({points: run, left: runLabel, right: -1})
      run = [x]; runLabel = q.label
    }
  }
  if (run === first) {run.push([outline[0].x, outline[0].y]); out.push({points: run, left: runLabel, right: -1})}
  else {
    // The last run goes on into the first.
    run.push(...first)
    out.push({points: run, left: runLabel, right: -1})
  }
  return out
}

/**
 * Seeds that reach further by their `weight` (#150): the distance divided by it (multiplicatively weighted cells,
 * whose borders are arcs), or with `additive` the weight taken from it (hyperbolic borders). `base` is the distance
 * to weight (default: the plain one), so hooks chain: `barrierDistance(walls, {base: weightedDistance()})`.
 */
export function weightedDistance(options: {additive?: boolean; base?: PartitionDistance} = {}): PartitionDistance {
  const {additive = false, base: inner} = options
  return (point, seed, index, base) => {
    const d = inner ? inner(point, seed, index, base) : base, w = seed.weight ?? 1
    return additive ? d - w : w > 0 ? d / w : Infinity
  }
}
/**
 * Borders that wander like drawn ones (#150): the distance measured from `warp(point)` (a noise-displaced point; it
 * must be continuous) instead of the point, on the plane or on the sphere ([lon, lat] in degrees, great-circle
 * angle). `base`, when given, is called with the warped point and its plain distance. The warp of the last point
 * asked about is kept, so it runs once per point however many seeds are measured from it.
 */
export function warpedDistance(warp: (point: Position) => Position, options: {surface?: 'plane' | 'sphere'; base?: PartitionDistance} = {}): PartitionDistance {
  const sphere = options.surface === 'sphere', inner = options.base
  // seedPartition asks for every seed at one point in a row: the warped point is kept for the next call.
  let lastX = NaN, lastY = NaN, q: Position = [NaN, NaN]
  return (point, seed, index) => {
    if (point[0] !== lastX || point[1] !== lastY) {lastX = point[0]; lastY = point[1]; q = warp(point)}
    let d: number
    if (sphere) {
      const f1 = q[1] * RAD, f2 = seed.point[1] * RAD, dl = (q[0] - seed.point[0]) * RAD
      const h = Math.sin((f2 - f1) / 2) ** 2 + Math.cos(f1) * Math.cos(f2) * Math.sin(dl / 2) ** 2
      d = 2 * Math.asin(Math.min(1, Math.sqrt(h))) / RAD
    } else d = Math.hypot(q[0] - seed.point[0], q[1] - seed.point[1])
    return inner ? inner(q, seed, index, d) : d
  }
}
/**
 * Barriers that cells do not reach across (#150): mountain walls, rivers, coasts given as polylines in frame
 * coordinates. A seed whose straight line to a point passes through a barrier (touching it at the line's ends does
 * not count; a barrier vertex on the line does) is `penalty` further away (default Infinity:
 * out of reach, so the point goes to a seed on its side, or is a gap when no seed is). The test is planar in the
 * frame's coordinates (on the sphere: in lon/lat, which is close for barriers far shorter than the globe).
 * Polylines are indexed once by their boxes.
 */
export function barrierDistance(barriers: readonly (readonly Position[])[], options: {penalty?: number; base?: PartitionDistance} = {}): PartitionDistance {
  const {penalty = Infinity, base: inner} = options
  const lines = barriers.filter(line => line.length > 1).map(line => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const xy = new Float64Array(line.length * 2)
    line.forEach((p, k) => {xy[k * 2] = p[0]; xy[k * 2 + 1] = p[1]; x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1])})
    return {xy, x0, y0, x1, y1}
  })
  const blocked = (ax: number, ay: number, bx: number, by: number) => {
    const lx = Math.min(ax, bx), hx = Math.max(ax, bx), ly = Math.min(ay, by), hy = Math.max(ay, by)
    for (const line of lines) {
      if (line.x1 < lx || line.x0 > hx || line.y1 < ly || line.y0 > hy) continue
      const xy = line.xy
      for (let k = 0; k + 3 < xy.length; k += 2) {
        const cx = xy[k], cy = xy[k + 1], dx = xy[k + 2], dy = xy[k + 3]
        if (Math.max(cx, dx) < lx || Math.min(cx, dx) > hx || Math.max(cy, dy) < ly || Math.min(cy, dy) > hy) continue
        const o1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), o2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
        // A point or seed on a barrier is on its side of it: only a line that passes through it is stopped.
        if (!((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0))) continue
        const o3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), o4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
        if ((o3 > 0 && o4 > 0) || (o3 < 0 && o4 < 0)) continue
        return true
      }
    }
    return false
  }
  return (point, seed, index, base) => {
    const d = inner ? inner(point, seed, index, base) : base
    return blocked(point[0], point[1], seed.point[0], seed.point[1]) ? d + penalty : d
  }
}
