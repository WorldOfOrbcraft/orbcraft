import {gridHigh, gridLow, screenGrid} from '../core/screenGrid'

/** Screen-space circles, independent of text, label priorities and the rendering backend. */
export interface DiscIndex {
  /** Number of valid input triples, including zero-radius points. */
  readonly size: number
  count(left: number, top: number, right: number, bottom: number): number
  hits(left: number, top: number, right: number, bottom: number): boolean
  /** Original triple indices in input order. Invalid triples leave gaps in the numbering. */
  select(left: number, top: number, right: number, bottom: number): number[]
  /** Flat rectangles [left, top, right, bottom, ...]. Each disc counts at most once. */
  countParts(boxes: ArrayLike<number>): number
  hitsParts(boxes: ArrayLike<number>): boolean
}

/**
 * Snapshot flat [x, y, radius, ...] triples in CSS pixels. Ignore incomplete, non-finite and
 * negative-radius entries. Tangencies are excluded. Points count strictly inside the box.
 * Discs larger than a cell get their own grid so a selection halo cannot widen every query.
 */
export function createDiscIndex(discs: ArrayLike<number>, cell = 32): DiscIndex {
  if (!(cell > 0)) throw new RangeError('createDiscIndex: cell must be positive')
  const n = Math.floor(discs.length / 3), xyr = new Float64Array(n * 3), order = new Uint32Array(n)
  let small = 0, large = n
  for (let i = 0; i < n; i++) {
    const x = discs[3 * i], y = discs[3 * i + 1], r = discs[3 * i + 2]
    if (!(Number.isFinite(x) && Number.isFinite(y) && r >= 0 && r < Infinity)) continue
    xyr[3 * i] = x; xyr[3 * i + 1] = y; xyr[3 * i + 2] = r
    order[r <= cell ? small++ : --large] = i
  }
  const grids: ReturnType<typeof screenGrid>[] = []
  if (small) grids.push(screenGrid(xyr, 3, order.subarray(0, small), cell))
  if (large < n) grids.push(screenGrid(xyr, 3, order.subarray(large), cell))
  let stamps: Uint32Array | undefined, tick = 0
  function visit(l: number, t: number, r: number, b: number, first: boolean, seen?: Uint32Array, result?: number[]) {
    let count = 0
    for (let g = 0; g < grids.length; g++) {
      const {x0, y0, reach, step, cols, rows, start, ids} = grids[g]
      const xMin = gridLow(l - reach, x0, step, cols)
      const xMax = gridHigh(r + reach, x0, step, cols)
      const yMin = gridLow(t - reach, y0, step, rows)
      const yMax = gridHigh(b + reach, y0, step, rows)
      if (xMin > xMax) continue
      for (let cy = yMin; cy <= yMax; cy++) {
        const end = start[cy * cols + xMax + 1]
        for (let j = start[cy * cols + xMin]; j < end; j++) {
          const i = ids[j]
          if (seen && seen[i] === tick) continue
          const x = xyr[i * 3], y = xyr[i * 3 + 1], radius = xyr[i * 3 + 2]
          const dx = Math.max(l - x, x - r, 0), dy = Math.max(t - y, y - b, 0)
          if (radius === 0 ? x > l && x < r && y > t && y < b : dx * dx + dy * dy < radius * radius) {
            if (first) return 1
            if (seen) seen[i] = tick
            if (result) result.push(i)
            count++
          }
        }
      }
    }
    return count
  }
  return {
    size: small + n - large,
    count: (l, t, r, b) => visit(l, t, r, b, false),
    hits: (l, t, r, b) => visit(l, t, r, b, true) !== 0,
    select(l, t, r, b) {
      const result: number[] = []
      visit(l, t, r, b, false, undefined, result)
      return result.sort((a, b) => a - b)
    },
    countParts(boxes) {
      stamps ??= new Uint32Array(n)
      if (++tick > 0xffffffff) {stamps.fill(0); tick = 1}
      let total = 0
      for (let o = 0; o + 3 < boxes.length; o += 4) total += visit(boxes[o], boxes[o + 1], boxes[o + 2], boxes[o + 3], false, stamps)
      return total
    },
    hitsParts(boxes) {
      for (let o = 0; o + 3 < boxes.length; o += 4) if (visit(boxes[o], boxes[o + 1], boxes[o + 2], boxes[o + 3], true)) return true
      return false
    },
  }
}
