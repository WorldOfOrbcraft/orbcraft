/** The nodes `cellSegments` reads: row-major from north to south, `noData` and non-finite values below every level. */
export interface CellGrid {
  values: ArrayLike<number>; w: number; h: number; noData?: number
  /** Set by the first `cellSegments` on this grid and kept for the next levels: the framed nodes. */
  nodes?: Float64Array
}

/**
 * The marching-squares pass (0.40: TypeScript; before, native/compute/contours.rs, whose prebuilt binary every import
 * of `contourLines` carried, 11.5 kB gzip of 13.4). For each cell, row by row from `-pad` and column by column, the
 * crossings of {v ≥ t} on its four edges in clockwise order; two make one segment, four (a saddle) two, decided by the
 * mean of the corners. Writes [x, y, start edge, end edge] per segment, inside on the left, in the kernel's order and
 * with its arithmetic (the mean as ((v₀ + v₁) + v₂) + v₃, over 4), so the output is the kernel's to the bit
 * (tests/unit/contours-0400.spec.ts compares both on 2,000 grids). Internal to /data/contours.
 */
export function cellSegments(g: CellGrid, t: number, pad: boolean): number[] {
  const {w, h} = g, W = w + 2, nodes = g.nodes ??= framed(g), p = pad ? 1 : 0, start = pad ? -1 : 0, out: number[] = []
  const inside = [false, false, false, false], edges = [0, 0, 0, 0]
  for (let y = start; y < h - 1 + p; y++) for (let x = start, k = (y + 1) * W + x + 1; x < w - 1 + p; x++, k++) {
    const v0 = nodes[k], v1 = nodes[k + 1], v2 = nodes[k + W + 1], v3 = nodes[k + W]
    if (!p && (v0 === -Infinity || v1 === -Infinity || v2 === -Infinity || v3 === -Infinity)) continue
    const i0 = v0 >= t, i1 = v1 >= t, i2 = v2 >= t, i3 = v3 >= t
    // All four on one side: no crossing.
    if (i0 === i1 && i1 === i2 && i2 === i3) continue
    inside[0] = i0; inside[1] = i1; inside[2] = i2; inside[3] = i3
    let n = 0
    for (let i = 0; i < 4; i++) if (inside[i] !== inside[(i + 1) % 4]) edges[n++] = i
    if (n === 2) {
      const a = edges[0], b = edges[1]
      if (inside[a]) out.push(x, y, b, a); else out.push(x, y, a, b)
    } else {
      const center = (v0 + v1 + v2 + v3) / 4 >= t
      for (let i = 0; i < 4; i++) if (inside[i] !== center) {
        const a = (i + 3) % 4
        if (inside[a]) out.push(x, y, i, a); else out.push(x, y, a, i)
      }
    }
  }
  return out
}

/** The nodes as doubles inside a frame one node wide, missing ones and the frame −∞ (`get` of the kernel). */
function framed(g: CellGrid): Float64Array {
  const {w, h, values} = g, noData = g.noData ?? NaN, W = w + 2, nodes = new Float64Array(W * (h + 2)).fill(-Infinity)
  for (let y = 0; y < h; y++) for (let x = 0, k = (y + 1) * W + 1, i = y * w; x < w; x++, k++, i++) {
    const value = values[i]
    if (Number.isFinite(value) && value !== noData) nodes[k] = value
  }
  return nodes
}
