// RTIN mesh (Mapbox Martini's traversal) as native/compute/mesh.rs computes it, ported to TypeScript (0.43) so
// `./terrain/martini` no longer carries the 13 kB gzip kernel. The heights are read as the kernel reads them (f64 of
// the Float32 samples), each midpoint error is rounded to f32 as the kernel stores it, and the comparisons and the
// traversal order are the kernel's, so the vertices and triangles are its output; tests/unit/perf-0430.spec.ts compares
// them with the crate, which stays the reference.

/** RTIN error is measured in the same units as the supplied height samples. */
export function adaptiveTerrainMesh(values: Float32Array, gridSize: number, maxErrorM: number) {
  if (!Number.isInteger(gridSize) || values.length !== gridSize * gridSize || gridSize < 3 || ((gridSize - 1) & (gridSize - 2)) !== 0) throw Error('RTIN requires a square (2^n + 1) grid')
  const w = gridSize, n = w - 1, z = values, limit = maxErrorM ?? 0
  const errors = new Float32Array(w * w)
  // Edge midpoints and then square centres at each resolution, a whole level before its parents.
  for (let step = 1; step < n; step *= 2) {
    for (const diagonal of [false, true]) {
      const update = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => {
        const m = ((ay + by) >> 1) * w + ((ax + bx) >> 1)
        const e = Math.fround(Math.abs((z[ay * w + ax] + z[by * w + bx]) / 2 - z[m]))
        let err = errors[m]
        if (e !== e || e > err) err = e
        if (diagonal || step > 1) {
          let v = errors[((ay + cy) >> 1) * w + ((ax + cx) >> 1)]
          if (v !== v || v > err) err = v
          v = errors[((by + cy) >> 1) * w + ((bx + cx) >> 1)]
          if (v !== v || v > err) err = v
        }
        errors[m] = err
      }
      for (let y = step; y < n; y += 2 * step) for (let x = step; x < n; x += 2 * step) {
        const x0 = x - step, x1 = x + step, y0 = y - step, y1 = y + step
        // a = (x0, y0), b = (x1, y1), c = (x1, y0), d = (x0, y1)
        if (!diagonal) {
          update(x0, y0, x1, y0, x, y); update(x1, y0, x1, y1, x, y)
          update(x1, y1, x0, y1, x, y); update(x0, y1, x0, y0, x, y)
        } else if ((x / step + y / step) % 4 === 2) {
          update(x0, y0, x1, y1, x1, y0); update(x0, y0, x1, y1, x0, y1)
        } else {
          update(x1, y0, x0, y1, x0, y0); update(x1, y0, x0, y1, x1, y1)
        }
      }
    }
  }
  // Depth-first from the two root triangles; a triangle is split while its hypotenuse midpoint errs above the limit.
  const ids = new Int32Array(w * w).fill(-1), vertices: number[] = [], triangles: number[] = []
  const stack: number[] = [n, n, 0, 0, 0, n, 0, 0, n, n, n, 0]
  while (stack.length) {
    const cy = stack.pop()!, cx = stack.pop()!, by = stack.pop()!, bx = stack.pop()!, ay = stack.pop()!, ax = stack.pop()!
    const mx = (ax + bx) >> 1, my = (ay + by) >> 1
    if (Math.abs(ax - cx) + Math.abs(ay - cy) > 1 && errors[my * w + mx] > limit) {
      // split: left [c, a, m], right [b, c, m]; the right one is pushed first so the left one comes off next.
      stack.push(bx, by, cx, cy, mx, my, cx, cy, ax, ay, mx, my)
    } else for (const [px, py] of [[ax, ay], [bx, by], [cx, cy]]) {
      const k = py * w + px
      if (ids[k] < 0) {ids[k] = vertices.length >> 1; vertices.push(px, py)}
      triangles.push(ids[k])
    }
  }
  return {vertices: Uint16Array.from(vertices), triangles: Uint32Array.from(triangles)}
}
