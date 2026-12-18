// Silhouette coverage and chamfer distances of a rock sprite, split into row bands so a bake job can spread them
// over frames. Private to impactRock/pixels.ts. Every routine reproduces the original whole-grid loops bit for bit:
// the same float64 expressions, the same float32 stores in the same order, only fewer wasted visits
// (docs/impact-silhouette.md).

const SUB = 4

/**
 * Crossings of a closed outline with the sprite's sub-rows (four per pixel row), bucketed per sub-row in the
 * original edge order. Building it is O(edges + crossings) instead of testing every edge on every sub-row.
 */
export interface CoverageTable {
  readonly side: number
  /** Start of each sub-row's crossings in `xs`; length side·4 + 1. */
  readonly start: Int32Array
  readonly xs: Float64Array
}

export function coverageTable(outline: ArrayLike<number>, side: number, k: number, c0: number): CoverageTable {
  const n = outline.length / 2, rowsN = side * SUB
  const count = new Int32Array(rowsN + 1)
  // Same edge order as the reference: (n-1, 0), (0, 1), ...; a crossing is (yi > py) !== (yj > py).
  const pass = (fill: Float64Array | null, at: Int32Array) => {
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = outline[i * 2 + 1] * k + c0, yj = outline[j * 2 + 1] * k + c0
      const lo = yi < yj ? yi : yj, hi = yi < yj ? yj : yi
      if (!(hi > lo)) continue
      // py = y + (s + .5) / 4 = (r + .5) / 4 for sub-row r; widen by one and keep only exact crossings.
      let r0 = Math.floor(lo * SUB - .5) - 1, r1 = Math.ceil(hi * SUB - .5) + 1
      if (r0 < 0) r0 = 0
      if (r1 > rowsN - 1) r1 = rowsN - 1
      for (let r = r0; r <= r1; r++) {
        const y = (r / SUB) | 0, py = y + (r - y * SUB + .5) / SUB
        if ((yi > py) === (yj > py)) continue
        if (fill) {
          const xi = outline[i * 2] * k + c0, xj = outline[j * 2] * k + c0
          fill[at[r]++] = xi + (py - yi) / (yj - yi) * (xj - xi)
        } else at[r + 1]++
      }
    }
  }
  pass(null, count)
  for (let r = 0; r < rowsN; r++) count[r + 1] += count[r]
  const xs = new Float64Array(count[rowsN]), at = count.slice(0, rowsN)
  pass(xs, at)
  // Stable insertion sort per sub-row: the same ascending sequence as Array.prototype.sort((a, b) => a - b).
  for (let r = 0; r < rowsN; r++) {
    const a = count[r], b = count[r + 1]
    for (let p = a + 1; p < b; p++) {
      const v = xs[p]
      let q = p - 1
      while (q >= a && xs[q] - v > 0) { xs[q + 1] = xs[q]; q-- }
      xs[q + 1] = v
    }
  }
  return {side, start: count, xs}
}

/** Rasterises pixel rows [y0, y1) of the coverage into `cov` (zeroed), clamped to 1. */
export function coverageRows(t: CoverageTable, cov: Float32Array, y0: number, y1: number) {
  const {side, start, xs} = t
  for (let y = y0; y < y1; y++) {
    const row = y * side
    for (let s = 0; s < SUB; s++) {
      const r = y * SUB + s, e = start[r + 1]
      for (let q = start[r]; q + 1 < e; q += 2) {
        const a = Math.max(0, xs[q]), b = Math.min(side, xs[q + 1])
        if (b <= a) continue
        const ia = Math.floor(a), ib = Math.min(side - 1, Math.floor(b))
        if (ia === ib) { cov[row + ia] += (b - a) / SUB; continue }
        cov[row + ia] += (ia + 1 - a) / SUB
        for (let x = ia + 1; x < ib; x++) cov[row + x] += 1 / SUB
        cov[row + ib] += (b - ib) / SUB
      }
    }
    for (let i = row, e = row + side; i < e; i++) if (cov[i] > 1) cov[i] = 1
  }
}

const INF = 1e9, DIAG = 1.4142

/**
 * Per-row spans [lo[y], hi[y]] outside which every pixel is a seed (distance 0), so the chamfer sweeps can skip
 * them; rows with no unseeded pixel get lo > hi. Reading a skipped pixel still sees its true value, 0.
 */
export interface Spans { readonly lo: Int32Array, readonly hi: Int32Array }
export const fullSpans = (side: number): Spans => ({lo: new Int32Array(side), hi: new Int32Array(side).fill(side - 1)})

/** Forward 3-4 chamfer sweep over rows [y0, y1); `d` holds 0 at seeds and INF elsewhere. */
export function chamferDown(d: Float32Array, side: number, sp: Spans, y0: number, y1: number) {
  const last = side - 1
  for (let y = y0; y < y1; y++) {
    const lo = sp.lo[y], hi = sp.hi[y], row = y * side
    for (let x = lo; x <= hi; x++) {
      const i = row + x
      let v = d[i], c: number
      if (x > 0 && (c = d[i - 1] + 1) < v) v = c
      if (y > 0) {
        if ((c = d[i - side] + 1) < v) v = c
        if (x > 0 && (c = d[i - side - 1] + DIAG) < v) v = c
        if (x < last && (c = d[i - side + 1] + DIAG) < v) v = c
      }
      d[i] = v
    }
  }
}

/** Backward sweep over rows (y1, y0] in descending order, i.e. it visits y1 - 1 down to y0. */
export function chamferUp(d: Float32Array, side: number, sp: Spans, y0: number, y1: number) {
  const last = side - 1
  for (let y = y1 - 1; y >= y0; y--) {
    const lo = sp.lo[y], hi = sp.hi[y], row = y * side
    for (let x = hi; x >= lo; x--) {
      const i = row + x
      let v = d[i], c: number
      if (x < last && (c = d[i + 1] + 1) < v) v = c
      if (y < last) {
        if ((c = d[i + side] + 1) < v) v = c
        if (x < last && (c = d[i + side + 1] + DIAG) < v) v = c
        if (x > 0 && (c = d[i + side - 1] + DIAG) < v) v = c
      }
      d[i] = v
    }
  }
}

export const blankSpans = (side: number): Spans => ({lo: new Int32Array(side), hi: new Int32Array(side)})

/**
 * Seeds rows [y0, y1): every pixel with coverage below one half (the outside) gets 0, the rest INF; records each
 * row's span of unseeded pixels in `sp` and returns how many pixels of those rows have any coverage.
 */
export function outsideSeeds(cov: Float32Array, side: number, d: Float32Array, sp: Spans, y0: number, y1: number): number {
  let covered = 0
  for (let y = y0; y < y1; y++) {
    const row = y * side
    let a = side, b = -1
    for (let x = 0; x < side; x++) {
      const c = cov[row + x]
      if (c > 0) covered++
      if (c < .5) d[row + x] = 0
      else { d[row + x] = INF; if (a === side) a = x; b = x }
    }
    sp.lo[y] = a; sp.hi[y] = b
  }
  return covered
}

/** Whole-grid reference: the original two-pass 3-4 chamfer. Kept for tests and the perf comparison. */
export function chamferReference(seed: Uint8Array, side: number): Float32Array {
  const d = new Float32Array(side * side)
  for (let i = 0; i < d.length; i++) d[i] = seed[i] ? 0 : INF
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const i = y * side + x
    let v = d[i]
    if (x > 0) v = Math.min(v, d[i - 1] + 1)
    if (y > 0) {
      v = Math.min(v, d[i - side] + 1)
      if (x > 0) v = Math.min(v, d[i - side - 1] + DIAG)
      if (x < side - 1) v = Math.min(v, d[i - side + 1] + DIAG)
    }
    d[i] = v
  }
  for (let y = side - 1; y >= 0; y--) for (let x = side - 1; x >= 0; x--) {
    const i = y * side + x
    let v = d[i]
    if (x < side - 1) v = Math.min(v, d[i + 1] + 1)
    if (y < side - 1) {
      v = Math.min(v, d[i + side] + 1)
      if (x < side - 1) v = Math.min(v, d[i + side + 1] + DIAG)
      if (x > 0) v = Math.min(v, d[i + side - 1] + DIAG)
    }
    d[i] = v
  }
  return d
}

/**
 * The separable running-mean box blur with clamped edges, split so a job can spread it: `blurRows` writes rows
 * [y0, y1) of the horizontal pass into `tmp`, `blurColumns` columns [x0, x1) of the vertical pass into `out`.
 * Running both over the whole grid gives the same values as the former single-call boxBlur.
 */
export function blurRows(src: Float32Array, side: number, r: number, tmp: Float32Array, y0: number, y1: number) {
  const w = 1 / (2 * r + 1), last = side - 1
  for (let y = y0; y < y1; y++) {
    const row = y * side
    let acc = 0
    for (let x = -r; x <= r; x++) acc += src[row + (x < 0 ? 0 : x > last ? last : x)]
    for (let x = 0; x < side; x++) {
      tmp[row + x] = acc * w
      const a = x + r + 1, b = x - r
      acc += src[row + (a > last ? last : a)] - src[row + (b < 0 ? 0 : b)]
    }
  }
}

export function blurColumns(tmp: Float32Array, side: number, r: number, out: Float32Array, x0: number, x1: number) {
  const w = 1 / (2 * r + 1), last = side - 1
  for (let x = x0; x < x1; x++) {
    let acc = 0
    for (let y = -r; y <= r; y++) acc += tmp[(y < 0 ? 0 : y > last ? last : y) * side + x]
    for (let y = 0; y < side; y++) {
      out[y * side + x] = acc * w
      const a = y + r + 1, b = y - r
      acc += tmp[(a > last ? last : a) * side + x] - tmp[(b < 0 ? 0 : b) * side + x]
    }
  }
}
