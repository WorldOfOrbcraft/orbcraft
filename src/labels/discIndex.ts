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

function grid(xyr: Float64Array, order: Uint32Array, cell: number) {
  let reach = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let j = 0; j < order.length; j++) {
    const i = order[j] * 3, x = xyr[i], y = xyr[i + 1]
    reach = Math.max(reach, xyr[i + 2])
    x0 = Math.min(x0, x); x1 = Math.max(x1, x)
    y0 = Math.min(y0, y); y1 = Math.max(y1, y)
  }
  // Bound both the area and the longest axis, even for a single row spanning a world wrap.
  const w = x1 - x0, h = y1 - y0, limit = 4 * order.length
  const size = Math.max(cell, reach, Math.max(w, h) / limit, Math.sqrt(w * h / limit))
  const step = Number.isFinite(size) ? size : Infinity
  const cols = step === Infinity ? 1 : Math.floor(w / step) + 1
  const rows = step === Infinity ? 1 : Math.floor(h / step) + 1
  const start = new Uint32Array(cols * rows + 1), ids = new Uint32Array(order.length)
  const cellOf = (i: number) => step === Infinity ? 0 :
    Math.floor((xyr[3 * i + 1] - y0) / step) * cols + Math.floor((xyr[3 * i] - x0) / step)
  for (let j = 0; j < order.length; j++) start[cellOf(order[j])]++
  for (let c = 1; c < start.length; c++) start[c] += start[c - 1]
  // Fill backwards so the prefix sums become the cell starts, without a second cursor array.
  for (let j = order.length - 1; j >= 0; j--) {
    const id = order[j]
    ids[--start[cellOf(id)]] = id
  }
  return {x0, y0, reach, step, cols, rows, start, ids}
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
  const grids: ReturnType<typeof grid>[] = []
  if (small) grids.push(grid(xyr, order.subarray(0, small), cell))
  if (large < n) grids.push(grid(xyr, order.subarray(large), cell))
  let stamps: Uint32Array | undefined, tick = 0
  function visit(l: number, t: number, r: number, b: number, first: boolean, seen?: Uint32Array, result?: number[]) {
    let count = 0
    for (let g = 0; g < grids.length; g++) {
      const {x0, y0, reach, step, cols, rows, start, ids} = grids[g]
      const xMin = cols === 1 ? 0 : Math.max(0, Math.floor((l - reach - x0) / step))
      const xMax = cols === 1 ? 0 : Math.min(cols - 1, Math.floor((r + reach - x0) / step))
      const yMin = rows === 1 ? 0 : Math.max(0, Math.floor((t - reach - y0) / step))
      const yMax = rows === 1 ? 0 : Math.min(rows - 1, Math.floor((b + reach - y0) / step))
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
