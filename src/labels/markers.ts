// Markers as obstacles of the label layout (0.25.0, lovecraft): discs that labels keep off or pay to cover, looked up
// in a dense grid of cells over their centres. Kept out of `layoutLabels` itself, so a layout without markers carries
// none of this.
import type {LabelMarkers} from './layout'

/**
 * Markers for `LabelLayoutOptions.markers`: discs in pixels, flat in threes `[x0, y0, radius0, x1, ...]` (a plain
 * array or a Float64Array, read when made). A disc counts when it meets a box with area (one that only touches it
 * does not). `cost` per marker covered (default `Infinity`: never cover one); `cell` the least size of the grid's cells
 * in pixels (default 32). A point label's own marker is left
  * alone as long as its radius is smaller than the label's offset (`pointLabelCandidates`' `offset`, default 6).
 */
export function labelMarkers(discs: ArrayLike<number>, options: {cost?: number; cell?: number} = {}): LabelMarkers {
  const n = Math.floor(discs.length / 3), cell = options.cell ?? 32
  if (!(cell > 0)) throw new RangeError('labelMarkers: cell must be positive')
  // Valid discs, and the box of their centres: a dense grid of cells over it (centres by cell, in flat lists).
  const xyr = new Float64Array(3 * n)
  let m = 0, reach = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < n; i++) {
    const x = discs[3 * i], y = discs[3 * i + 1], r = discs[3 * i + 2]
    if (!(Number.isFinite(x) && Number.isFinite(y) && r >= 0 && r < Infinity)) continue
    xyr[3 * m] = x; xyr[3 * m + 1] = y; xyr[3 * m + 2] = r; m++
    if (r > reach) reach = r
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  // At most about 4 cells per marker, so a few far-flung markers do not make a huge grid.
  const size = m ? Math.max(cell, Math.sqrt((x1 - x0 + 1) * (y1 - y0 + 1) / (4 * m))) : cell
  const cols = m ? Math.floor((x1 - x0) / size) + 1 : 0, rows = m ? Math.floor((y1 - y0) / size) + 1 : 0
  const start = new Uint32Array(cols * rows + 1), order = new Uint32Array(m)
  const cellOf = (i: number) => Math.floor((xyr[3 * i + 1] - y0) / size) * cols + Math.floor((xyr[3 * i] - x0) / size)
  for (let i = 0; i < m; i++) start[cellOf(i) + 1]++
  for (let c = 0; c < cols * rows; c++) start[c + 1] += start[c]
  const fill = start.slice(0, cols * rows)
  for (let i = 0; i < m; i++) order[fill[cellOf(i)]++] = i
  const stamp = new Uint32Array(m)
  let tick = 0
  const visit = (l: number, t: number, r: number, b: number): number => {
    if (!m) return 0
    const cx0 = Math.max(0, Math.floor((l - reach - x0) / size)), cx1 = Math.min(cols - 1, Math.floor((r + reach - x0) / size))
    const cy0 = Math.max(0, Math.floor((t - reach - y0) / size)), cy1 = Math.min(rows - 1, Math.floor((b + reach - y0) / size))
    let count = 0
    for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
      const c = cy * cols + cx
      for (let k = start[c]; k < start[c + 1]; k++) {
        const i = order[k]
        if (stamp[i] === tick) continue
        // The nearest point of the box to the centre is nearer than the radius (a disc of radius 0: strictly inside).
        const x = xyr[3 * i], y = xyr[3 * i + 1], radius = xyr[3 * i + 2]
        const dx = x < l ? l - x : x > r ? x - r : 0, dy = y < t ? t - y : y > b ? y - b : 0
        if (dx * dx + dy * dy < radius * radius || (radius === 0 && x > l && x < r && y > t && y < b)) {stamp[i] = tick; count++}
      }
    }
    return count
  }
  return {
    cost: options.cost ?? Infinity,
    count(l, t, r, b) {tick++; return visit(l, t, r, b)},
    countParts(boxes) {
      tick++
      let total = 0
      for (let o = 0; o + 3 < boxes.length; o += 4) total += visit(boxes[o], boxes[o + 1], boxes[o + 2], boxes[o + 3])
      return total
    },
  }
}
