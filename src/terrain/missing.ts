import {defineElevationGrid, type ElevationGrid} from '../core/elevationGrid'

/**
 * Missing elevation data: masks of absent samples, and void filling that labels every value it invents.
 *
 * A filled value is an estimate, not a measurement. Both fills return a new array and a `filled` mask (1 where a
 * value was interpolated) with a plain-language `label`, so a map can hatch or fade those cells and an export can
 * say how many were invented. The input array is never written.
 */

export interface MissingMaskOptions {
  /** Value that marks a missing sample, besides non-finite values. Compared both as given and rounded to float32. */
  readonly nodata?: number | null
  /** Values outside this inclusive range are missing too. */
  readonly validRange?: readonly [min: number, max: number]
}

/** One byte per sample: 1 where the sample is missing (non-finite, nodata or outside the valid range), else 0. */
export function missingMask(values: ArrayLike<number>, options: MissingMaskOptions = {}): Uint8Array {
  const mask = new Uint8Array(values.length)
  const nodata = options.nodata ?? null, nodata32 = nodata === null ? null : Math.fround(nodata)
  const [min, max] = options.validRange ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]
  for (let i = 0; i < values.length; i++) {
    const value = values[i]
    if (!Number.isFinite(value) || value === nodata || value === nodata32 || value < min || value > max) mask[i] = 1
  }
  return mask
}

/** Count of set cells in a byte mask. */
export function countMask(mask: ArrayLike<number>): number {
  let count = 0
  for (let i = 0; i < mask.length; i++) if (mask[i]) count++
  return count
}

export type VoidFillMethod = 'idw' | 'laplacian'

export interface VoidFillOptions extends MissingMaskOptions {
  /**
   * `idw` (default): inverse-distance weighting of the nearest valid samples at the edge of the void (Shepard 1968).
   * `laplacian`: the harmonic surface through the edge of the void, solved by successive over-relaxation and started
   * from the IDW estimate; smooth, with no bull's-eyes, and flat inside large voids.
   */
  readonly method?: VoidFillMethod
  /** Missing cells, 1 = missing. Default `missingMask(values, options)`. */
  readonly mask?: ArrayLike<number>
  /** A missing cell more than this many cells (8-connected steps) from any valid sample stays missing. Default unlimited. */
  readonly maxDistance?: number
  /** IDW exponent (default 2). */
  readonly power?: number
  /** IDW: how many of the nearest edge samples are weighted (default 12). */
  readonly neighbours?: number
  /** Laplacian: stop when no cell moves more than this, in the units of the values (default 0.001). */
  readonly tolerance?: number
  /** Laplacian: iteration cap (default 5000). */
  readonly maxIterations?: number
}

export interface VoidFillProvenance {
  readonly kind: 'interpolated'
  readonly method: VoidFillMethod
  readonly parameters: Readonly<Record<string, number>>
}

export interface VoidFillResult {
  /** Input values with filled cells replaced; cells that were not fillable stay NaN. A new array. */
  readonly values: Float32Array
  /** 1 where a value was interpolated. */
  readonly filled: Uint8Array
  readonly missingCount: number
  readonly filledCount: number
  /** Missing cells left missing (too far from data, or in a grid with no data at all). */
  readonly unfilledCount: number
  readonly method: VoidFillMethod
  /** Plain-language note for a legend or an export, e.g. "37 of 40 missing cells are estimated by ...". */
  readonly label: string
  readonly provenance: VoidFillProvenance
  /** Laplacian only. */
  readonly iterations?: number
  /** Laplacian only: largest change of the last iteration. */
  readonly residual?: number
}

/** Chebyshev (8-connected) step distance of every cell to the nearest valid cell; Infinity when there is none. */
function distanceToData(mask: ArrayLike<number>, width: number, height: number, limit: number): Float32Array {
  const distance = new Float32Array(width * height).fill(Number.POSITIVE_INFINITY)
  let frontier: number[] = []
  for (let i = 0; i < distance.length; i++) if (!mask[i]) {distance[i] = 0; frontier.push(i)}
  for (let step = 1; frontier.length && step <= limit; step++) {
    const next: number[] = []
    for (const index of frontier) {
      const x = index % width, y = (index - x) / width
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          const j = yy * width + xx
          if (distance[j] > step) {distance[j] = step; next.push(j)}
        }
      }
    }
    frontier = next
  }
  return distance
}

/** Valid cells that touch a missing cell (8-neighbourhood), bucketed for ring searches. */
class EdgeIndex {
  readonly bucket: number
  readonly columns: number
  readonly rows: number
  readonly starts: Int32Array
  readonly cells: Int32Array
  readonly count: number

  constructor(mask: ArrayLike<number>, readonly width: number, readonly height: number, bucket = 8) {
    this.bucket = bucket
    this.columns = Math.ceil(width / bucket)
    this.rows = Math.ceil(height / bucket)
    const edges: number[] = []
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (mask[i]) continue
      let edge = false
      for (let dy = -1; dy <= 1 && !edge; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx
          if (xx >= 0 && xx < width && mask[yy * width + xx]) {edge = true; break}
        }
      }
      if (edge) edges.push(i)
    }
    this.count = edges.length
    const counts = new Int32Array(this.columns * this.rows + 1)
    const bucketOf = (i: number) => {const x = i % width; return Math.floor((i - x) / width / bucket) * this.columns + Math.floor(x / bucket)}
    for (const i of edges) counts[bucketOf(i) + 1]++
    for (let b = 1; b < counts.length; b++) counts[b] += counts[b - 1]
    this.starts = counts
    this.cells = new Int32Array(edges.length)
    const fill = counts.slice(0, -1)
    for (const i of edges) this.cells[fill[bucketOf(i)]++] = i
  }

  /** The `k` nearest edge cells of (x, y) by Euclidean distance: writes indices and squared distances, returns how many. */
  nearest(x: number, y: number, k: number, indices: Int32Array, distances: Float64Array): number {
    let found = 0
    const bx = Math.floor(x / this.bucket), by = Math.floor(y / this.bucket)
    const maxRing = Math.max(this.columns, this.rows)
    for (let ring = 0; ring <= maxRing; ring++) {
      for (let row = by - ring; row <= by + ring; row++) {
        if (row < 0 || row >= this.rows) continue
        const step = row === by - ring || row === by + ring ? 1 : 2 * ring || 1
        for (let column = bx - ring; column <= bx + ring; column += step) {
          if (column < 0 || column >= this.columns) continue
          const b = row * this.columns + column
          for (let c = this.starts[b]; c < this.starts[b + 1]; c++) {
            const cell = this.cells[c], cx = cell % this.width, cy = (cell - cx) / this.width
            const d = (cx - x) * (cx - x) + (cy - y) * (cy - y)
            if (found < k) {
              let j = found++
              while (j > 0 && distances[j - 1] > d) {distances[j] = distances[j - 1]; indices[j] = indices[j - 1]; j--}
              distances[j] = d; indices[j] = cell
            } else if (d < distances[k - 1]) {
              let j = k - 1
              while (j > 0 && distances[j - 1] > d) {distances[j] = distances[j - 1]; indices[j] = indices[j - 1]; j--}
              distances[j] = d; indices[j] = cell
            }
          }
        }
      }
      // Every cell outside this ring is at least `ring · bucket` cells away.
      if (found >= k && distances[k - 1] <= (ring * this.bucket) ** 2) break
    }
    return found
  }
}

function validate(values: ArrayLike<number>, width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || values.length !== width * height) {
    throw new RangeError('Values do not match the grid dimensions')
  }
}

function plural(count: number, one: string, many: string) {return `${count} ${count === 1 ? one : many}`}

/** Fill missing cells of a row-major grid. See `VoidFillOptions`; the input is not modified. */
export function fillVoids(values: ArrayLike<number>, width: number, height: number, options: VoidFillOptions = {}): VoidFillResult {
  validate(values, width, height)
  const method = options.method ?? 'idw'
  if (method !== 'idw' && method !== 'laplacian') throw new TypeError(`Unknown void fill method ${String(method)}`)
  const power = options.power ?? 2, neighbours = options.neighbours ?? 12
  const maxDistance = options.maxDistance ?? Number.POSITIVE_INFINITY
  const tolerance = options.tolerance ?? 1e-3, maxIterations = options.maxIterations ?? 5000
  if (!(power > 0) || !Number.isSafeInteger(neighbours) || neighbours < 1 || !(maxDistance >= 1) || !(tolerance > 0) || !Number.isSafeInteger(maxIterations) || maxIterations < 0) {
    throw new RangeError('Invalid void fill options')
  }
  const mask = options.mask ?? missingMask(values, options)
  if (mask.length !== values.length) throw new RangeError('Mask length differs from the values')
  const out = Float32Array.from(values as ArrayLike<number>)
  const filled = new Uint8Array(values.length)
  const missing: number[] = []
  for (let i = 0; i < mask.length; i++) if (mask[i]) {missing.push(i); out[i] = Number.NaN}
  const distance = missing.length ? distanceToData(mask, width, height, maxDistance) : new Float32Array(0)
  const targets = missing.filter(i => distance[i] <= maxDistance)

  const edges = targets.length ? new EdgeIndex(mask, width, height) : undefined
  if (edges && edges.count) {
    // IDW: also the starting estimate of the Laplacian solve.
    const k = method === 'idw' ? neighbours : Math.min(neighbours, 8)
    const indices = new Int32Array(k), distances = new Float64Array(k)
    for (const i of targets) {
      const x = i % width, y = (i - x) / width
      const found = edges.nearest(x, y, k, indices, distances)
      let sum = 0, weights = 0
      for (let n = 0; n < found; n++) {
        const w = 1 / distances[n] ** (power / 2)
        sum += w * values[indices[n]]
        weights += w
      }
      out[i] = sum / weights
      filled[i] = 1
    }
  }
  let iterations: number | undefined, residual: number | undefined
  if (method === 'laplacian' && edges?.count) {
    const work = Float64Array.from(out)
    const cells = Int32Array.from(targets)
    const neighbourCells = new Int32Array(cells.length * 4).fill(-1)
    for (let c = 0; c < cells.length; c++) {
      const i = cells[c], x = i % width, y = (i - x) / width
      const around = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1]
      // A neighbour left missing (beyond maxDistance) is absent from the stencil, like the edge of the grid.
      for (let n = 0; n < 4; n++) neighbourCells[c * 4 + n] = around[n] >= 0 && Number.isFinite(work[around[n]]) ? around[n] : -1
    }
    // Optimal SOR factor for a square of side L is 2 / (1 + sin(π/L)); L from the number of cells solved.
    const side = Math.max(2, Math.sqrt(cells.length))
    const omega = Math.min(1.95, 2 / (1 + Math.sin(Math.PI / side)))
    iterations = 0
    residual = 0
    for (; iterations < maxIterations; iterations++) {
      residual = 0
      for (let c = 0; c < cells.length; c++) {
        let sum = 0, count = 0
        for (let n = 0; n < 4; n++) {
          const j = neighbourCells[c * 4 + n]
          if (j >= 0) {sum += work[j]; count++}
        }
        if (!count) continue
        const i = cells[c], next = work[i] + omega * (sum / count - work[i])
        const change = Math.abs(next - work[i])
        if (change > residual) residual = change
        work[i] = next
      }
      if (residual < tolerance) {iterations++; break}
    }
    for (const i of cells) out[i] = work[i]
  }

  const filledCount = countMask(filled), missingCount = missing.length, unfilledCount = missingCount - filledCount
  const parameters: Record<string, number> = method === 'idw' ? {power, neighbours} : {tolerance, maxIterations}
  if (Number.isFinite(maxDistance)) parameters.maxDistance = maxDistance
  const how = method === 'idw'
    ? `inverse-distance weighting (power ${power}, ${plural(neighbours, 'nearest edge sample', 'nearest edge samples')}`
    : `a Laplacian (harmonic) surface through the void edges (tolerance ${tolerance}`
  const reach = Number.isFinite(maxDistance) ? `, within ${plural(maxDistance, 'cell', 'cells')} of data)` : ')'
  const label = missingCount === 0 ? 'No missing cells; nothing was interpolated.'
    : `${filledCount} of ${plural(missingCount, 'missing cell', 'missing cells')} estimated by ${how}${reach}; these values are interpolated, not measured.` +
      (unfilledCount ? ` ${unfilledCount} remain missing.` : '')
  return {
    values: out, filled, missingCount, filledCount, unfilledCount, method, label,
    provenance: {kind: 'interpolated', method, parameters},
    ...(iterations === undefined ? {} : {iterations, residual}),
  }
}

/** `fillVoids` on an elevation grid; returns a new grid with the same bounds. The grid's `noData` marks missing cells. */
export function fillGridVoids(grid: ElevationGrid, options: VoidFillOptions = {}): VoidFillResult & {grid: ElevationGrid} {
  const result = fillVoids(grid.values, grid.width, grid.height, {nodata: grid.noData ?? null, ...options})
  const filledGrid = defineElevationGrid({bounds: grid.bounds, width: grid.width, height: grid.height, values: result.values})
  return {...result, grid: filledGrid}
}
