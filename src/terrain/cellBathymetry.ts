// Sub-grid bathymetry of coarse cells (0.29, docs/terrain-perf-0290.md).
//
// A force grid of 256 × 128 cells is 1.4° wide; a continental shelf (50–200 km) is one cell or none, so a solver on
// that grid never shoals a long wave and reads low at the coast (docs/sim-realism-0280.md, finding 4). These
// statistics describe, per cell, the depths of a finer source that the cell hides: how much of it is wet and how
// much is shelf, the shelf's representative depth, its distance and slope to the coast. A fluid layer can then carry
// its resolved amplitude from the last resolved depth to a shelf isobath by Green's law, and estimate run-up.
//
// Pure functions of the source: nothing here reads or writes simulation state, and the source is never modified.
import type {Bounds} from '../core/types'
import {RAD} from '../core/angles'
import {cellOverlap, type CellLayout, type CellOverlap, type SampleGrid} from '../data/cellOverlap'

export interface CellBathymetryOptions {
  /** Planet radius, metres (explicit: distances and slopes depend on it). */
  readonly radiusM: number
  /** Still-water level, metres on the source's datum. Default 0. */
  readonly seaLevelM?: number
  /** Depth of the shelf break, metres: wet ground shallower than this is shelf. Default 200 (the conventional
   * outer edge of continental shelves). */
  readonly shelfBreakM?: number
  /** Optional water mask in the source's layout (non-zero: open water), for example a connected ocean from
   * `connectedOcean`, to leave enclosed depressions out. Ground at or above `seaLevelM` is never wet. */
  readonly wet?: ArrayLike<number>
  /** Overlap weights computed earlier for the same two layouts (`cellOverlap`). */
  readonly overlap?: CellOverlap
}

/** Per-cell statistics, row-major like the target cells. Fractions are shares of the cell's known area; depths are
 * positive metres below `seaLevelM`; NaN where the cell holds no sample of that kind. */
export interface CellBathymetry {
  readonly width: number
  readonly height: number
  readonly bounds: Bounds
  readonly radiusM: number
  readonly seaLevelM: number
  readonly shelfBreakM: number
  /** Share of the cell's area that the source covers with known samples (0..1). */
  readonly knownFraction: Float32Array
  /** Share of the known area below sea level (and in the water mask). */
  readonly wetFraction: Float32Array
  /** Share of the known area that is shelf: wet and no deeper than `shelfBreakM`. */
  readonly shelfFraction: Float32Array
  /** Area-weighted mean depth of the wet part. */
  readonly meanDepthM: Float32Array
  /** Area-weighted mean depth of the shelf part: the shelf's representative depth. */
  readonly shelfDepthM: Float32Array
  /** Shallowest wet sample. Depends on the source's resolution (finer sources reach shallower). */
  readonly shallowestDepthM: Float32Array
  /** Area-weighted mean distance of the shelf part from the nearest dry sample, metres. */
  readonly shelfCoastDistanceM: Float32Array
  /** Farthest shelf sample of the cell from the coast, metres: the shelf width where the cell holds the whole shelf
   * (coarse cells), the reach of its part of the shelf otherwise. */
  readonly shelfWidthM: Float32Array
  /** Mean bed slope from the shelf to the coast (rise over run, Σ depth / Σ distance over the shelf part): exact for a
   * plane beach, the tan β of run-up laws. */
  readonly slopeToCoast: Float32Array
}

/** A bathymetry source: elevation samples in metres, north to south, with their registration. */
export type BathymetrySource = SampleGrid


function wraps(source: SampleGrid): number {
  const [west, , east] = source.bounds
  if (east - west < 360 - 1e-9) return 0
  return (source.registration ?? 'node') === 'node' ? source.width - 1 : source.width
}

/**
 * Distance from every wet sample to the nearest dry sample, metres (0 on dry ground, NaN where unknown, Infinity
 * where no dry sample exists). An exact Euclidean distance transform (Felzenszwalb and Huttenlocher 2012) in the
 * local plane of each dry sample: east-west steps measured at the dry sample's latitude, north-south steps at the
 * meridian spacing. Half the smaller spacing is subtracted, so the distance runs to the edge of the dry sample (the
 * coastline) rather than its centre. Longitudes wrap on a global source. Memory: one Float32Array per sample.
 */
export function coastDistance(source: BathymetrySource, options: Pick<CellBathymetryOptions, 'radiusM' | 'seaLevelM' | 'wet'>): Float32Array {
  const {width: w, height: h, values} = source, R = options.radiusM, sea = options.seaLevelM ?? 0
  if (!(R > 0)) throw RangeError('radiusM must be a positive number of metres')
  if (values.length !== w * h || (options.wet && options.wet.length !== w * h)) throw RangeError('values do not match the sample grid')
  const node = (source.registration ?? 'node') === 'node', [west, south, east, north] = source.bounds
  const dl = (east - west) / (node ? w - 1 : w), dp = (north - south) / (node ? h - 1 : h)
  const dy = R * dp * RAD
  const dx = new Float64Array(h)
  for (let j = 0; j < h; j++) dx[j] = R * dl * RAD * Math.max(0, Math.cos((node ? north - j * dp : north - (j + .5) * dp) * RAD))
  const noData = source.noData, mask = options.wet
  const known = (k: number) => {const v = values[k]; return v !== noData && Number.isFinite(v)}
  const dry = (k: number) => known(k) && (values[k] >= sea || (mask !== undefined && !mask[k]))
  const out = new Float32Array(w * h)
  // Pass 1, along each row: columns to the nearest dry sample of the row.
  const period = wraps(source), cols = period || w
  for (let j = 0; j < h; j++) {
    const base = j * w
    let last = -Infinity
    for (let n = period ? -cols : 0; n < cols; n++) {
      const i = n < 0 ? n + cols : n
      if (dry(base + i)) last = n
      if (n >= 0) out[base + i] = n - last
    }
    last = Infinity
    for (let n = period ? 2 * cols - 1 : cols - 1; n >= 0; n--) {
      const i = n >= cols ? n - cols : n
      if (dry(base + i)) last = n
      if (n < cols && last - n < out[base + i]) out[base + i] = last - n
    }
    if (period && period < w) out[base + w - 1] = out[base]
  }
  // Pass 2, along each column: the lower envelope of the parabolas (q − j)² dy² + f(q), f(q) = (columns · dx_q)².
  const f = new Float64Array(h), v = new Int32Array(h), z = new Float64Array(h + 1)
  for (let i = 0; i < w; i++) {
    let finite = 0
    for (let j = 0; j < h; j++) {
      const g = out[j * w + i]
      f[j] = Number.isFinite(g) ? (g * dx[j] / dy) ** 2 : Infinity
      if (f[j] < Infinity) finite++
    }
    if (!finite) { for (let j = 0; j < h; j++) out[j * w + i] = Infinity; continue }
    let k = -1
    for (let q = 0; q < h; q++) {
      if (f[q] === Infinity) continue
      if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; continue }
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]) }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity
    }
    k = 0
    for (let j = 0; j < h; j++) {
      while (z[k + 1] < j) k++
      const q = v[k], d2 = ((j - q) * (j - q) + f[q]) * dy * dy, at = j * w + i
      out[at] = !known(at) ? NaN : dry(at) ? 0 : Math.max(0, Math.sqrt(d2) - .5 * Math.min(dx[j] || dy, dy))
    }
  }
  return out
}

/** Per-cell statistics of the depths a finer source holds inside each cell of `target`. Area weights are exact
 * overlaps on the sphere (`cellOverlap`), so the shelf area summed over the cells is the same at every resolution. */
export function cellBathymetry(source: BathymetrySource, target: CellLayout, options: CellBathymetryOptions): CellBathymetry {
  const R = options.radiusM, sea = options.seaLevelM ?? 0, shelf = options.shelfBreakM ?? 200
  if (!(R > 0)) throw RangeError('radiusM must be a positive number of metres')
  if (!(shelf > 0)) throw RangeError('shelfBreakM must be a positive depth in metres')
  const overlap = options.overlap ?? cellOverlap(source, target)
  const distance = coastDistance(source, options)
  const {width: W, height: H} = overlap.target, n = W * H
  const known = new Float64Array(n), wet = new Float64Array(n), wetDepth = new Float64Array(n), shelfArea = new Float64Array(n)
  const shelfDepth = new Float64Array(n), shelfDistance = new Float64Array(n)
  const shallowest = new Float32Array(n).fill(Infinity), farthest = new Float32Array(n).fill(-Infinity)
  const {columns: cs, rows: rs} = overlap, values = source.values, noData = source.noData, mask = options.wet, w = source.width
  for (let j = 0; j < source.height; j++) for (let q = rs.start[j]; q < rs.start[j + 1]; q++) {
    const row = rs.index[q] * W, wy = rs.weight[q], base = j * w
    for (let i = 0; i < w; i++) {
      const at = base + i, value = values[at]
      if (value === noData || !Number.isFinite(value) || cs.start[i] === cs.start[i + 1]) continue
      const depth = sea - value, isWet = depth > 0 && (mask === undefined || mask[at] !== 0)
      const isShelf = isWet && depth <= shelf, d = distance[at]
      for (let p = cs.start[i]; p < cs.start[i + 1]; p++) {
        const weight = cs.weight[p] * wy, t = row + cs.index[p]
        known[t] += weight
        if (!isWet) continue
        wet[t] += weight; wetDepth[t] += weight * depth
        if (depth < shallowest[t]) shallowest[t] = depth
        if (!isShelf) continue
        shelfArea[t] += weight; shelfDepth[t] += weight * depth
        if (Number.isFinite(d)) { shelfDistance[t] += weight * d; if (d > farthest[t]) farthest[t] = d }
      }
    }
  }
  const out = {
    knownFraction: new Float32Array(n), wetFraction: new Float32Array(n), shelfFraction: new Float32Array(n),
    meanDepthM: new Float32Array(n), shelfDepthM: new Float32Array(n), shallowestDepthM: new Float32Array(n),
    shelfCoastDistanceM: new Float32Array(n), shelfWidthM: new Float32Array(n), slopeToCoast: new Float32Array(n),
  }
  for (let t = 0; t < n; t++) {
    const area = overlap.cellArea[(t / W) | 0], k = known[t]
    out.knownFraction[t] = Math.min(1, k / area)
    out.wetFraction[t] = k > 0 ? wet[t] / k : NaN
    out.shelfFraction[t] = k > 0 ? shelfArea[t] / k : NaN
    out.meanDepthM[t] = wet[t] > 0 ? wetDepth[t] / wet[t] : NaN
    out.shallowestDepthM[t] = wet[t] > 0 ? shallowest[t] : NaN
    const s = shelfArea[t]
    out.shelfDepthM[t] = s > 0 ? shelfDepth[t] / s : NaN
    out.shelfCoastDistanceM[t] = s > 0 && farthest[t] >= 0 ? shelfDistance[t] / s : NaN
    out.shelfWidthM[t] = s > 0 && farthest[t] >= 0 ? farthest[t] : NaN
    out.slopeToCoast[t] = s > 0 && shelfDistance[t] > 0 ? shelfDepth[t] / shelfDistance[t] : NaN
  }
  return {width: W, height: H, bounds: [...overlap.target.bounds] as Bounds, radiusM: R, seaLevelM: sea, shelfBreakM: shelf, ...out}
}

/** Green's law: the amplitude of a long wave carried without loss or reflection from depth `fromDepthM` to
 * `toDepthM`, A₂ = A₁ (h₁ / h₂)^¼. Valid while the wave stays linear and the depth changes slowly over a wavelength. */
export function greenLawAmplitude(amplitudeM: number, fromDepthM: number, toDepthM: number): number {
  if (!(fromDepthM > 0) || !(toDepthM > 0)) return NaN
  return amplitudeM * Math.sqrt(Math.sqrt(fromDepthM / toDepthM))
}

/** Run-up of a solitary wave of height `heightM` at depth `depthM` on a plane beach of slope `slope` (tan β), by
 * Synolakis (1987): R = 2.831 d √(cot β) (H/d)^(5/4). `breaking` is true where H/d exceeds 0.818 (cot β)^(−10/9), the
 * limit beyond which the wave breaks and the law overestimates the run-up. */
export function solitaryRunup(heightM: number, depthM: number, slope: number): {runupM: number; breaking: boolean} {
  if (!(depthM > 0) || !(slope > 0) || !(heightM >= 0)) return {runupM: NaN, breaking: false}
  const cot = 1 / slope, ratio = heightM / depthM
  return {runupM: 2.831 * depthM * Math.sqrt(cot) * ratio ** 1.25, breaking: ratio > .818 * cot ** (-10 / 9)}
}
