/**
 * Cell classification and scalar fields behind `reliefSvg`. The input is a grid of cell centres; here it is read
 * once into private, edge-padded copies (the input is never modified) and every layer is traced from a field made of
 * them, with `data/contours` (marching squares) as the tracer.
 *
 * - Missing cells (non-finite or `noData`) take the class and height of the nearest valid cell, so no layer leaves a
 *   gap under them; the `no-data` layer is drawn over the top.
 * - Water is the external mask (non-zero is water), else height below zero. Exposed seabed is dry, whatever the water
 *   mask says. Water cells that touch the region's edge, or are more than a fraction of the region, are sea; the other
 *   connected water bodies are lakes.
 * - The padding repeats the edge cells one ring out, half a cell beyond the region, so areas close along the region's
 *   outline and lines run out to it; the writer clamps the padded ring back onto the outline.
 */
export const LAND = 0, SEA = 1, LAKE = 2, EXPOSED = 3
export const bit = (...kinds: number[]) => kinds.reduce((m, k) => m | 1 << k, 0)

export interface ReliefCells {
  width: number
  height: number
  bounds: readonly [number, number, number, number]
  heights: ArrayLike<number>
  water?: ArrayLike<number>
  exposed?: ArrayLike<number>
  ice?: ArrayLike<number>
  noData?: number
}

export interface Prepared {
  /** Cells of the input, and nodes of the padded grid (cells + 2 in each direction). */
  cols: number
  rows: number
  pw: number
  ph: number
  height: Float64Array
  kind: Uint8Array
  missing: Uint8Array
  ice: Float64Array
  /** Padded grid bounds: the region, a half cell wider on every side. */
  bounds: [number, number, number, number]
  cellDeg: [number, number]
  counts: {valid: number; missing: number; sea: number; lake: number; land: number; exposed: number; ice: number}
  /** Lowest and highest valid height of each kind (±Infinity when none), and of the ice. */
  low: Float64Array
  high: Float64Array
  iceMax: number
}

export function prepare(cells: ReliefCells, lakeFraction: number): Prepared {
  const {width: cols, height: rows, heights} = cells
  const n = cols * rows
  const valid = new Uint8Array(n)
  let count = 0
  for (let i = 0; i < n; i++) {
    const v = heights[i]
    if (Number.isFinite(v) && v !== cells.noData) {valid[i] = 1; count++}
  }
  // Nearest valid cell of every cell, by breadth-first search (4-neighbours, row-major ties).
  const source = new Int32Array(n).fill(-1), queue = new Int32Array(n)
  let tail = 0
  for (let i = 0; i < n; i++) if (valid[i]) {source[i] = i; queue[tail++] = i}
  for (let head = 0; head < tail; head++) {
    const i = queue[head], x = i % cols
    const visit = (j: number) => {if (source[j] < 0) {source[j] = source[i]; queue[tail++] = j}}
    if (x > 0) visit(i - 1)
    if (x < cols - 1) visit(i + 1)
    if (i >= cols) visit(i - cols)
    if (i + cols < n) visit(i + cols)
  }
  const h = new Float64Array(n), kind = new Uint8Array(n), missing = new Uint8Array(n), ice = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const s = source[i]
    if (s < 0) {h[i] = 0; kind[i] = LAND; missing[i] = 1; continue}
    h[i] = heights[s]
    const dry = cells.exposed !== undefined && cells.exposed[s] !== 0 && !Number.isNaN(cells.exposed[s])
    const wet = dry ? false : cells.water !== undefined ? cells.water[s] !== 0 && !Number.isNaN(cells.water[s]) : h[i] < 0
    kind[i] = dry ? EXPOSED : wet ? SEA : LAND
    missing[i] = valid[i] ? 0 : 1
    const t = cells.ice?.[i]
    ice[i] = t !== undefined && t > 0 && Number.isFinite(t) ? t : 0
  }
  // Enclosed water bodies are lakes: not on the region's outline and no larger than a fraction of the region.
  const limit = Math.max(1, Math.floor(lakeFraction * n)), seen = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (kind[i] !== SEA || seen[i]) continue
    let head = 0, end = 0, touches = false
    queue[end++] = i; seen[i] = 1
    while (head < end) {
      const c = queue[head++], x = c % cols, y = (c - x) / cols
      if (x === 0 || y === 0 || x === cols - 1 || y === rows - 1) touches = true
      const visit = (j: number) => {if (kind[j] === SEA && !seen[j]) {seen[j] = 1; queue[end++] = j}}
      if (x > 0) visit(c - 1)
      if (x < cols - 1) visit(c + 1)
      if (y > 0) visit(c - cols)
      if (y < rows - 1) visit(c + cols)
    }
    if (!touches && end <= limit) for (let k = 0; k < end; k++) kind[queue[k]] = LAKE
  }
  const low = new Float64Array(4).fill(Infinity), high = new Float64Array(4).fill(-Infinity)
  const counts = {valid: count, missing: n - count, sea: 0, lake: 0, land: 0, exposed: 0, ice: 0}
  let iceMax = 0
  for (let i = 0; i < n; i++) {
    const k = kind[i]
    if (k === SEA) counts.sea++; else if (k === LAKE) counts.lake++; else if (k === EXPOSED) counts.exposed++; else counts.land++
    if (ice[i] >= 1) {counts.ice++; if (ice[i] > iceMax) iceMax = ice[i]}
    if (valid[i]) {
      if (h[i] < low[k]) low[k] = h[i]
      if (h[i] > high[k]) high[k] = h[i]
    }
  }
  const pw = cols + 2, ph = rows + 2
  const pad = <T extends Float64Array | Uint8Array>(from: T, make: (len: number) => T): T => {
    const out = make(pw * ph)
    for (let y = 0; y < ph; y++) {
      const row = Math.min(rows - 1, Math.max(0, y - 1)) * cols
      for (let x = 0; x < pw; x++) out[y * pw + x] = from[row + Math.min(cols - 1, Math.max(0, x - 1))]
    }
    return out
  }
  const [west, south, east, north] = cells.bounds
  const dx = (east - west) / cols, dy = (north - south) / rows
  return {
    cols, rows, pw, ph, counts, low, high, iceMax, cellDeg: [dx, dy],
    height: pad(h, len => new Float64Array(len)), kind: pad(kind, len => new Uint8Array(len)),
    missing: pad(missing, len => new Uint8Array(len)), ice: pad(ice, len => new Float64Array(len)),
    bounds: [west - dx / 2, south - dy / 2, east + dx / 2, north + dy / 2],
  }
}

/** Offset that keeps a field away from zero, so a node never sits on a threshold: one millimetre. */
const EPS = 1e-3

/**
 * Positive in the kinds of `set` (a `bit(...)` mask), negative elsewhere, with the height's magnitude: the zero of a
 * linear interpolation between a wet and a dry node falls where the height passes zero when the mask follows the sign
 * of the height, and in proportion to the two depths when it does not. The shared coastline of two layers is traced
 * from the same numbers, so they meet exactly.
 */
export function signedField(p: Prepared, set: number): Float64Array {
  const out = new Float64Array(p.height.length)
  for (let i = 0; i < out.length; i++) {
    const m = Math.abs(p.height[i]) + EPS
    out[i] = set >> p.kind[i] & 1 ? m : -m
  }
  return out
}

/** The intersection of a signed field with `height ≥ t`: positive where both hold. */
export function bandField(p: Prepared, set: number, t: number): Float64Array {
  const out = new Float64Array(p.height.length)
  for (let i = 0; i < out.length; i++) {
    const m = Math.abs(p.height[i]) + EPS, f = set >> p.kind[i] & 1 ? m : -m, g = p.height[i] - t
    out[i] = f < g ? f : g
  }
  return out
}

/** +1 on missing cells, -1 elsewhere: its zero runs half-way between cell centres, along the cell edges. */
export function missingField(p: Prepared): Float64Array {
  const out = new Float64Array(p.missing.length)
  for (let i = 0; i < out.length; i++) out[i] = p.missing[i] ? 1 : -1
  return out
}

/** Lowest and highest valid height over the kinds of `set`. */
export function rangeOf(p: Prepared, set: number): [number, number] {
  let lo = Infinity, hi = -Infinity
  for (let k = 0; k < 4; k++) if (set >> k & 1) {lo = Math.min(lo, p.low[k]); hi = Math.max(hi, p.high[k])}
  return [lo, hi]
}
