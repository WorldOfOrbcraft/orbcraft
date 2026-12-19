/**
 * Squared Douglas–Peucker significance of every point of each arc, capped by each ancestor split: the `significance`
 * of the regions kernel (native/compute/regions.rs, op 0), written out in TypeScript (0.38) so that a painter ranking
 * its levels of detail on first use does not load the 13 kB (gzip) kernel. The same operations in the same order on
 * IEEE doubles (WebAssembly fuses no multiply-add, `powi(2)` is one multiplication, and `min` meets no NaN here: `far`
 * starts at 0 and only grows by `>`), so the values are those of the kernel, bit for bit; tests/unit/modularity-0380
 * compares them. Arcs are flat x, y arrays; the result holds each arc's values in turn. Ends are Infinity, and a closed
 * arc (first point equal to the last) also keeps its two most significant points at Infinity.
 */
export function arcSignificance(arcs: readonly Float64Array[]): Float64Array {
  let total = 0
  for (const arc of arcs) total += arc.length >> 1
  const out = new Float64Array(total)
  let start = 0, stack = new Int32Array(0), caps = new Float64Array(0)
  for (const xy of arcs) {
    const n = xy.length >> 1
    if (n === 0) continue
    const sig = out.subarray(start, start += n)
    sig[0] = Infinity; sig[n - 1] = Infinity
    if (n < 3) continue
    // Each pending range splits one point off, so the stack holds at most n ranges.
    if (caps.length < n) {stack = new Int32Array(2 * n); caps = new Float64Array(n)}
    let top = 0
    stack[0] = 0; stack[1] = n - 1; caps[0] = Infinity; top = 1
    while (top) {
      top--
      const i = stack[2 * top], j = stack[2 * top + 1], cap = caps[top]
      const ax = xy[2 * i], ay = xy[2 * i + 1], dx = xy[2 * j] - ax, dy = xy[2 * j + 1] - ay
      const l = dx * dx + dy * dy
      let best = i + 1, far = 0
      for (let k = i + 1; k < j; k++) {
        const px = xy[2 * k] - ax, py = xy[2 * k + 1] - ay, along = px * dx + py * dy
        let d: number
        if (along <= 0) d = px * px + py * py
        else if (along >= l) {const ex = px - dx, ey = py - dy; d = ex * ex + ey * ey}
        else {const c = px * dy - py * dx; d = c * c / l}
        if (d > far) {far = d; best = k}
      }
      if (far <= 0) continue
      const v = far < cap ? far : cap
      sig[best] = v
      if (best - i > 1) {stack[2 * top] = i; stack[2 * top + 1] = best; caps[top++] = v}
      if (j - best > 1) {stack[2 * top] = best; stack[2 * top + 1] = j; caps[top++] = v}
    }
    if (xy[0] === xy[2 * n - 2] && xy[1] === xy[2 * n - 1]) {
      let a = 0, b = 0
      for (let k = 1; k < n - 1; k++) {
        if (a === 0 || sig[k] > sig[a]) {b = a; a = k}
        else if (b === 0 || sig[k] > sig[b]) b = k
      }
      sig[a] = Infinity; sig[b] = Infinity
    }
  }
  return out
}
