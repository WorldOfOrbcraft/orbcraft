// Bounded, row-major grid over a nonempty set of finite screen coordinates.
// Stride 2 indexes centres, stride 3 additionally records the largest disc radius.
export function screenGrid(values: Float32Array | Float64Array, stride: 2 | 3, order: Uint32Array, cell: number) {
  let reach = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let j = 0; j < order.length; j++) {
    const i = order[j] * stride, x = values[i], y = values[i + 1]
    if (stride === 3) reach = Math.max(reach, values[i + 2])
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
    Math.floor((values[stride * i + 1] - y0) / step) * cols + Math.floor((values[stride * i] - x0) / step)
  for (let j = 0; j < order.length; j++) start[cellOf(order[j])]++
  for (let c = 1; c < start.length; c++) start[c] += start[c - 1]
  // Fill backwards so the prefix sums become the cell starts, without a second cursor array.
  for (let j = order.length - 1; j >= 0; j--) {
    const id = order[j]
    ids[--start[cellOf(id)]] = id
  }
  return {x0, y0, reach, step, cols, rows, start, ids}
}

// A one-cell axis may have an infinite step for extreme coordinates.
export function gridLow(value: number, origin: number, step: number, count: number) {
  return count === 1 ? 0 : Math.max(0, Math.floor((value - origin) / step))
}
export function gridHigh(value: number, origin: number, step: number, count: number) {
  return count === 1 ? 0 : Math.min(count - 1, Math.floor((value - origin) / step))
}
