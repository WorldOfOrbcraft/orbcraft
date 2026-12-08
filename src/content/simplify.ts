import type {RegionLayer} from './types'
import {SegmentGrid, VertexTable} from './kernel'
import type {TopologyOptions} from './regions'
import {buildRegionTopology, topologyToLayers, type RegionTopology} from './topology'

/**
 * Display simplification of region partitions with levels of detail. Each arc is thinned by
 * Douglas–Peucker, so a boundary shared by regions, hierarchy levels or time slices is thinned
 * once and stays shared. Points are only removed, never moved, and no boundary ends up farther
 * than the tolerance from its source. Where thinning would make boundaries cross, touch or pass
 * on the wrong side of another vertex, the points that prevent it are kept, so every level is a
 * valid partition with the same neighbours as the source. Distances are planar, in frame units.
 */

export interface DetailLevels {
  /** Tolerance of each level in frame units, ascending. Level 0 is the source, with tolerance 0. */
  tolerances: number[]
  /** For each arc and point, the coarsest level that still keeps the point. Levels nest: a point kept at a level is kept at every finer one. */
  ranks: Uint8Array[]
  /** Points kept at each level, and the chords that were given points back to keep the partition valid. */
  stats: {level: number; tolerance: number; points: number; repairs: number}[]
}

let stackI = new Int32Array(1024), stackJ = new Int32Array(1024), stackCap = new Float64Array(1024)
/**
 * Squared Douglas–Peucker significance of every point of an arc: the point is kept at a
 * tolerance below the square root of its value. Values never exceed those of the points that
 * are split off before them, so every threshold gives the Douglas–Peucker result. End points
 * are infinite; a closed loop also keeps two more points, so that it stays a ring.
 */
function significance(xy: Float64Array): Float64Array {
  const n = xy.length >> 1
  const sig = new Float64Array(n)
  if (!n) return sig
  sig[0] = sig[n - 1] = Infinity
  if (n < 3) return sig
  if (n > stackI.length) {stackI = new Int32Array(n); stackJ = new Int32Array(n); stackCap = new Float64Array(n)}
  stackI[0] = 0; stackJ[0] = n - 1; stackCap[0] = Infinity
  let top = 1
  while (top) {
    top--
    const i = stackI[top], j = stackJ[top], cap = stackCap[top]
    const ax = xy[i * 2], ay = xy[i * 2 + 1], dx = xy[j * 2] - ax, dy = xy[j * 2 + 1] - ay, len2 = dx * dx + dy * dy
    let best = i + 1, far = -1
    for (let k = i + 1; k < j; k++) {
      const px = xy[k * 2] - ax, py = xy[k * 2 + 1] - ay, along = px * dx + py * dy
      let d2: number
      if (along <= 0) d2 = px * px + py * py
      else if (along >= len2) {const qx = px - dx, qy = py - dy; d2 = qx * qx + qy * qy}
      else {const c = px * dy - py * dx; d2 = c * c / len2}
      if (d2 > far) {far = d2; best = k}
    }
    // Points on the chord itself carry no detail.
    if (far <= 0) continue
    const value = far < cap ? far : cap
    sig[best] = value
    if (best - i > 1) {stackI[top] = i; stackJ[top] = best; stackCap[top] = value; top++}
    if (j - best > 1) {stackI[top] = best; stackJ[top] = j; stackCap[top] = value; top++}
  }
  if (xy[0] === xy[n * 2 - 2] && xy[1] === xy[n * 2 - 1]) {
    let first = -1, second = -1
    for (let k = 1; k < n - 1; k++) {
      if (first < 0 || sig[k] > sig[first]) {second = first; first = k}
      else if (second < 0 || sig[k] > sig[second]) second = k
    }
    if (first >= 0) sig[first] = Infinity
    if (second >= 0) sig[second] = Infinity
  }
  return sig
}

// Segment buffers of one detection pass, reused between passes.
let coords = new Float64Array(0), segArc = new Int32Array(0), segI = new Int32Array(0), segJ = new Int32Array(0)
let segU = new Int32Array(0), segV = new Int32Array(0), stamp = new Int32Array(0), hit = new Uint8Array(0), segTop = new Float64Array(0)
function reserve(count: number) {
  if (count <= segArc.length) return
  const size = Math.max(count, segArc.length * 2, 1024)
  coords = new Float64Array(size * 4); segArc = new Int32Array(size); segI = new Int32Array(size); segJ = new Int32Array(size)
  segU = new Int32Array(size); segV = new Int32Array(size); stamp = new Int32Array(size); hit = new Uint8Array(size); segTop = new Float64Array(size)
}
function near2(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, rx = px - ax, ry = py - ay, along = rx * dx + ry * dy
  if (along <= 0) return rx * rx + ry * ry
  const len2 = dx * dx + dy * dy
  if (along >= len2) {const qx = px - bx, qy = py - by; return qx * qx + qy * qy}
  const c = rx * dy - ry * dx
  return c * c / len2
}
/** Do two segments of the pass cross, touch or overlap? Segments that share a vertex may only meet there. */
function clash(s: number, t: number, touch2: number): boolean {
  const ax = coords[s * 4], ay = coords[s * 4 + 1], bx = coords[s * 4 + 2], by = coords[s * 4 + 3]
  const cx = coords[t * 4], cy = coords[t * 4 + 1], dx = coords[t * 4 + 2], dy = coords[t * 4 + 3]
  const us = segU[s], vs = segV[s], ut = segU[t], vt = segV[t]
  const startShared = us === ut || us === vt, endShared = vs === ut || vs === vt
  if (startShared && endShared) return true
  if (startShared || endShared) {
    // The shared point, then the other end of each segment: a clash is one lying along the other.
    const ox = startShared ? ax : bx, oy = startShared ? ay : by
    const px = (startShared ? bx : ax) - ox, py = (startShared ? by : ay) - oy
    const far = (startShared ? us : vs) === ut
    const qx = (far ? dx : cx) - ox, qy = (far ? dy : cy) - oy
    if (px * qx + py * qy <= 0) return false
    const cross = px * qy - py * qx, lp = px * px + py * py, lq = qx * qx + qy * qy
    return cross * cross <= touch2 * (lp > lq ? lp : lq)
  }
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx), d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  return near2(ax, ay, cx, cy, dx, dy) <= touch2 || near2(bx, by, cx, cy, dx, dy) <= touch2
    || near2(cx, cy, ax, ay, bx, by) <= touch2 || near2(dx, dy, ax, ay, bx, by) <= touch2
}
/** Is a point inside the area between points i..j of an arc and the chord from i to j? */
function inPocket(xy: Float64Array, i: number, j: number, px: number, py: number): boolean {
  let inside = false, x0 = xy[j * 2], y0 = xy[j * 2 + 1]
  for (let k = i; k <= j; k++) {
    const x1 = xy[k * 2], y1 = xy[k * 2 + 1]
    if ((y0 > py) !== (y1 > py) && px < (x1 - x0) * (py - y0) / (y1 - y0) + x0) inside = !inside
    x0 = x1; y0 = y1
  }
  return inside
}

/**
 * Ranks every point of a topology for levels of detail at the given tolerances (frame units,
 * ascending). Level `k` keeps the points with a rank of at least `k`; `topologyAtLevel` builds
 * it. Arcs that never appear in the same layer may cross each other; arcs that do stay apart.
 */
export function rankRegionTopology(topology: RegionTopology, tolerances: readonly number[]): DetailLevels {
  const levels = tolerances.length
  if (levels > 254) throw new RangeError('at most 254 detail levels')
  for (let k = 0; k < levels; k++) {
    if (!(tolerances[k] > 0) || !Number.isFinite(tolerances[k]) || (k > 0 && tolerances[k] <= tolerances[k - 1])) throw new RangeError('tolerances must be positive and ascending')
  }
  const arcs = topology.arcs, count = arcs.length
  const sig = arcs.map(significance)
  const ranks = arcs.map(xy => {
    const rank = new Uint8Array(xy.length >> 1)
    if (rank.length) rank[0] = rank[rank.length - 1] = levels
    return rank
  })
  // Vertex ids: arc ends that meet share an id, every other point has its own.
  const table = new VertexTable(topology.tolerance, count)
  const ends = new Int32Array(count * 2), offset = new Int32Array(count + 1)
  for (let a = 0; a < count; a++) {
    const xy = arcs[a]
    ends[a * 2] = table.add(xy[0], xy[1])
    ends[a * 2 + 1] = table.add(xy[xy.length - 2], xy[xy.length - 1])
    offset[a + 1] = offset[a] + (xy.length >> 1)
  }
  const own = table.count
  // Layers that use each arc, as bits.
  const words = topology.layers.length > 1 ? Math.ceil(topology.layers.length / 32) : 0
  const member = new Uint32Array(count * words)
  if (words) topology.layers.forEach((layer, l) => {
    for (const region of layer.regions) for (const polygon of region.arcs) for (const refs of polygon) for (const ref of refs) member[(ref < 0 ? ~ref : ref) * words + (l >> 5)] |= 1 << (l & 31)
  })
  const together = (a: number, b: number) => {
    if (a === b || !words) return true
    for (let w = 0; w < words; w++) if (member[a * words + w] & member[b * words + w]) return true
    return false
  }
  const touch = topology.tolerance * 2, touch2 = touch * touch
  /** How often each arc was given points back at the current level, and whether it was in this round. */
  const attempts = new Uint8Array(count), repaired = new Uint8Array(count)

  /**
   * Gives a chord back its most significant points: those within half the distance of the
   * largest one, then within a quarter and so on each time the arc needs more, finally all.
   */
  const restore = (a: number, i: number, j: number, level: number, all: boolean): boolean => {
    const s = sig[a], rank = ranks[a]
    let top = 0
    for (let k = i + 1; k < j; k++) if (s[k] > top) top = s[k]
    if (top <= 0) return false
    const threshold = all || attempts[a] >= 4 ? -1 : top / 4 ** (attempts[a] + 1)
    for (let k = i + 1; k < j; k++) if (s[k] > threshold) rank[k] = level
    return true
  }
  /** Largest significance among the points a chord of the pass replaces: how much detail it can get back. */
  const topOf = (a: number): number => {
    let top = segTop[a]
    if (top < 0) {
      top = 0
      const s = sig[segArc[a]]
      for (let k = segI[a] + 1, j = segJ[a]; k < j; k++) if (s[k] > top) top = s[k]
      segTop[a] = top
    }
    return top
  }
  let cellStart: Int32Array = new Int32Array(0), cellItems: Int32Array = new Int32Array(0)
  /** Does a cell hold a vertex that lies between chord `a` and the points it replaces? */
  const pocketed = (cell: number, a: number, t2: number): boolean => {
    const arc = segArc[a], ax = coords[a * 4], ay = coords[a * 4 + 1], bx = coords[a * 4 + 2], by = coords[a * 4 + 3]
    for (let p = cellStart[cell], to = cellStart[cell + 1]; p < to; p++) {
      const b = cellItems[p]
      if (b === a || stamp[b] === a + 1) continue
      stamp[b] = a + 1
      // Every kept vertex starts one segment; the end of an arc is also the end of its last one.
      const sides = segJ[b] === ranks[segArc[b]].length - 1 ? 2 : 1
      for (let side = 0; side < sides; side++) {
        const id = side ? segV[b] : segU[b]
        if (id === segU[a] || id === segV[a]) continue
        const px = coords[b * 4 + side * 2], py = coords[b * 4 + side * 2 + 1]
        if (near2(px, py, ax, ay, bx, by) > t2 || !together(arc, segArc[b])) continue
        if (inPocket(arcs[arc], segI[a], segJ[a], px, py)) return true
      }
    }
    return false
  }
  /** Finds chords in conflict at a level and gives them points back until none is left. */
  const settle = (level: number, tolerance: number): number => {
    const t2 = tolerance * tolerance
    let repairs = 0
    attempts.fill(0)
    for (let round = 0; ; round++) {
      let total = 0
      for (let a = 0; a < count; a++) {
        const rank = ranks[a]
        for (let k = 1; k < rank.length; k++) if (rank[k] >= level) total++
      }
      reserve(total)
      let s = 0
      for (let a = 0; a < count; a++) {
        const xy = arcs[a], rank = ranks[a], n = rank.length, base = own + offset[a]
        for (let k = 1, prev = 0; k < n; k++) if (rank[k] >= level) {
          coords[s * 4] = xy[prev * 2]; coords[s * 4 + 1] = xy[prev * 2 + 1]; coords[s * 4 + 2] = xy[k * 2]; coords[s * 4 + 3] = xy[k * 2 + 1]
          segArc[s] = a; segI[s] = prev; segJ[s] = k
          segU[s] = prev === 0 ? ends[a * 2] : base + prev
          segV[s] = k === n - 1 ? ends[a * 2 + 1] : base + k
          s++; prev = k
        }
      }
      hit.fill(0, 0, total)
      stamp.fill(0, 0, total)
      segTop.fill(-1, 0, total)
      // Segments that cross or touch share a cell, and the cell of a vertex lists its segments. The
      // grid is no wider than that: at a coarse level the tolerance spans many cells, and a grid
      // padded by it would compare every segment with all the others near it.
      const grid = new SegmentGrid(coords, total, touch)
      const {start, items, ny} = grid
      cellStart = start; cellItems = items
      for (let c = 0, cells = start.length - 1; c < cells; c++) {
        const from = start[c], to = start[c + 1]
        for (let p = from; p < to; p++) {
          const a = items[p]
          for (let q = p + 1; q < to; q++) {
            const b = items[q]
            if (hit[a] || hit[b] || !together(segArc[a], segArc[b]) || !clash(a, b, touch2)) continue
            // The chord that left out more detail gets points back first; the other one may not need any.
            const ta = topOf(a), tb = topOf(b)
            if (ta >= tb) hit[a] = 1
            if (tb >= ta) hit[b] = 1
          }
        }
      }
      // A vertex between a chord and the points it replaces would end up on the wrong side. Such
      // a vertex lies within the box of those points, so the cells of that box hold it.
      for (let a = 0; a < total; a++) {
        if (hit[a] || segJ[a] - segI[a] < 2) continue
        const xy = arcs[segArc[a]]
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
        for (let k = segI[a] * 2, end = segJ[a] * 2; k <= end; k += 2) {
          const x = xy[k], y = xy[k + 1]
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
        }
        search: for (let c = grid.column(x0), c1 = grid.column(x1), r0 = grid.row(y0), r1 = grid.row(y1); c <= c1; c++) for (let r = r0; r <= r1; r++) {
          if (pocketed(c * ny + r, a, t2)) {hit[a] = 1; break search}
        }
      }
      let fixed = 0
      for (let a = 0; a < total; a++) if (hit[a] && restore(segArc[a], segI[a], segJ[a], level, round >= 32)) {fixed++; repaired[segArc[a]] = 1}
      if (!fixed) break
      repairs += fixed
      for (let a = 0; a < count; a++) if (repaired[a]) {repaired[a] = 0; if (attempts[a] < 255) attempts[a]++}
    }
    return repairs
  }

  const stats: DetailLevels['stats'] = []
  for (let level = levels; level >= 1; level--) {
    const tolerance = tolerances[level - 1], t2 = tolerance * tolerance
    for (let a = 0; a < count; a++) {
      const s = sig[a], rank = ranks[a]
      for (let k = 1; k < rank.length - 1; k++) if (!rank[k] && s[k] > t2) rank[k] = level
    }
    const repairs = settle(level, tolerance)
    let points = 0
    for (let a = 0; a < count; a++) {
      const rank = ranks[a]
      for (let k = 0; k < rank.length; k++) if (rank[k] >= level) points++
    }
    stats.push({level, tolerance, points, repairs})
  }
  return {tolerances: [0, ...tolerances], ranks, stats: stats.reverse()}
}

/** The coarsest level whose tolerance does not exceed `tolerance` (frame units); 0 is the source. */
export function detailLevelFor(detail: Pick<DetailLevels, 'tolerances'>, tolerance: number): number {
  let level = 0
  while (level + 1 < detail.tolerances.length && detail.tolerances[level + 1] <= tolerance) level++
  return level
}

/**
 * The topology at one level of detail. Regions and arc references are those of the source; the
 * arcs hold fewer points. Layers are marked as simplified for display.
 */
export function topologyAtLevel(topology: RegionTopology, detail: DetailLevels, level: number): RegionTopology {
  if (!Number.isInteger(level) || level < 0 || level >= detail.tolerances.length) throw new RangeError(`no detail level ${level}`)
  if (level === 0) return topology
  const tolerance = detail.tolerances[level]
  const arcs = topology.arcs.map((xy, a) => {
    const rank = detail.ranks[a]
    let kept = 0
    for (let k = 0; k < rank.length; k++) if (rank[k] >= level) kept++
    const out = new Float64Array(kept * 2)
    for (let k = 0, at = 0; k < rank.length; k++) if (rank[k] >= level) {out[at++] = xy[k * 2]; out[at++] = xy[k * 2 + 1]}
    return out
  })
  return {...topology, arcs, layers: topology.layers.map(layer => ({...layer, simplification: {method: 'douglas-peucker', tolerance, source: layer.simplification?.source ?? layer.id, nature: 'display' as const}}))}
}

/** A topology simplified to one tolerance (frame units). */
export function simplifyRegionTopology(topology: RegionTopology, tolerance: number): RegionTopology {
  return topologyAtLevel(topology, rankRegionTopology(topology, [tolerance]), 1)
}

/**
 * Layers simplified together for display: boundaries shared between regions, hierarchy levels
 * and time slices are thinned once and stay identical, and each result is a valid partition
 * with the neighbours of its source. `tolerance` is the largest distance a boundary may move,
 * in frame units; `options.tolerance` is the distance below which vertices are the same vertex.
 * Rings may start at a different vertex than in the source.
 */
export function simplifyRegionLayers(layers: readonly RegionLayer[], tolerance: number, options: TopologyOptions = {}): RegionLayer[] {
  return topologyToLayers(simplifyRegionTopology(buildRegionTopology(layers, {tolerance: options.tolerance, ringStarts: false}), tolerance))
}
export function simplifyRegionLayer(layer: RegionLayer, tolerance: number, options: TopologyOptions = {}): RegionLayer {
  return simplifyRegionLayers([layer], tolerance, options)[0]
}
/** The layers at several tolerances (ascending), finest first: `result[k]` holds every layer simplified to `tolerances[k]`. */
export function regionLayerLevels(layers: readonly RegionLayer[], tolerances: readonly number[], options: TopologyOptions = {}): RegionLayer[][] {
  const topology = buildRegionTopology(layers, {tolerance: options.tolerance, ringStarts: false})
  const detail = rankRegionTopology(topology, tolerances)
  return tolerances.map((_, k) => topologyToLayers(topologyAtLevel(topology, detail, k + 1)))
}
