// Fixed-domain convergence measurements for cell-centred Cartesian grids.
import {sampleFieldAt} from './spacetimeConstraints'
import {computePhysicalRicciBssnAt, SpacetimeWork, SYM3} from './spacetimeBssn'
import {FIELD_AXX, FIELD_K, type SpacetimeGrid, type SpacetimeOrder} from './spacetimeTypes'

export interface ConvergenceGrid {
  readonly grid: SpacetimeGrid
  readonly values: Float64Array
}
export interface ExteriorDomain {
  /** Fixed coordinate distance from every box face, in geometric units. */
  readonly margin: number
  readonly punctures: readonly (readonly [number, number, number])[]
  /** Fixed coordinate radius, not a number of cells. */
  readonly exclusionRadius: number
}
export interface ConvergenceNorm { readonly l2: number; readonly linf: number }
export interface StrongFieldConvergenceReport {
  readonly samples: number
  readonly spacings: readonly number[]
  readonly errors: readonly ConvergenceNorm[]
  /** Null when a norm vanishes; negative orders indicate increasing error. */
  readonly orders: readonly (number | null)[]
  readonly comparison: 'analytic' | 'three-level'
}

/** Measure errors at identical coarse cell centres; finer cell-centred data are trilinearly interpolated. */
export function measureStrongFieldConvergence(
  levels: readonly ConvergenceGrid[], domain: ExteriorDomain,
  reference?: (x: number, y: number, z: number) => number,
): StrongFieldConvergenceReport {
  if (levels.length < (reference ? 2 : 3) || (!reference && levels.length !== 3)) throw new RangeError('Provide at least two analytic levels or exactly three self-convergence levels')
  if (!Number.isFinite(domain.margin) || domain.margin < 0 || !Number.isFinite(domain.exclusionRadius) || domain.exclusionRadius < 0 || domain.punctures.some(p => p.some(v => !Number.isFinite(v)))) throw new RangeError('Invalid exterior domain')
  const coarse = levels[0]!.grid
  const bounds = ['xMin', 'xMax', 'yMin', 'yMax', 'zMin', 'zMax'] as const
  for (const [i, level] of levels.entries()) {
    const g = level.grid
    if (level.values.length !== g.totalPoints || bounds.some(k => g[k] !== coarse[k])) throw new RangeError('Grid bounds and buffer lengths must match')
    const ratio = g.nx / coarse.nx
    if (!Number.isInteger(ratio) || ratio < 1 || g.ny !== coarse.ny * ratio || g.nz !== coarse.nz * ratio || (i > 0 && g.nx <= levels[i - 1]!.grid.nx)) throw new RangeError('Grids must be uniformly nested, coarse to fine')
  }
  if (!reference && levels[1]!.grid.nx / coarse.nx !== levels[2]!.grid.nx / levels[1]!.grid.nx) throw new RangeError('Three-level order requires equal refinement ratios')
  const sums = Array(reference ? levels.length : 2).fill(0) as number[]
  const maxes = sums.slice()
  let samples = 0
  for (let k = 0; k < coarse.nz; k++) for (let j = 0; j < coarse.ny; j++) for (let i = 0; i < coarse.nx; i++) {
    const x = coarse.xMin + (i + .5) * coarse.dx, y = coarse.yMin + (j + .5) * coarse.dy, z = coarse.zMin + (k + .5) * coarse.dz
    if (x < coarse.xMin + domain.margin || x > coarse.xMax - domain.margin || y < coarse.yMin + domain.margin || y > coarse.yMax - domain.margin || z < coarse.zMin + domain.margin || z > coarse.zMax - domain.margin || domain.punctures.some(p => Math.hypot(x-p[0], y-p[1], z-p[2]) < domain.exclusionRadius)) continue
    const values = levels.map((l, n) => n === 0 ? l.values[(k * coarse.ny + j) * coarse.nx + i]! : sampleFieldAt(l.grid, l.values, x, y, z))
    const exact = reference?.(x, y, z)
    const diffs = reference ? values.map(v => v - exact!) : [values[0]! - values[1]!, values[1]! - values[2]!]
    if (diffs.some(v => !Number.isFinite(v))) throw new RangeError('Non-finite value in measured domain')
    // Accumulate squares relative to the running maximum. A finite residual
    // can have an unrepresentable square at either end of the FP64 range.
    for (let n = 0; n < diffs.length; n++) {
      const value = Math.abs(diffs[n]!)
      if (value > maxes[n]!) {
        sums[n] = 1 + sums[n]! * (maxes[n]! / value) ** 2
        maxes[n] = value
      } else if (value > 0) sums[n]! += (value / maxes[n]!) ** 2
    }
    samples++
  }
  if (!samples) throw new RangeError('Exterior domain contains no coarse sample points')
  const errors = sums.map((s, i) => ({l2: maxes[i]! * Math.sqrt(s / samples), linf: maxes[i]!}))
  const spacings = levels.map(l => l.grid.dx)
  const orders = errors.slice(1).map((e, i) => errors[i]!.l2 > 0 && e.l2 > 0
    ? (Math.log(errors[i]!.l2) - Math.log(e.l2)) / Math.log(spacings[i]! / spacings[i + 1]!) : null)
  return {samples, spacings, errors, orders, comparison: reference ? 'analytic' : 'three-level'}
}

/** Vacuum Hamiltonian H = R + 2 K²/3 - A_ij A^ij, with NaN in the boundary stencil layer. */
export function vacuumHamiltonianGrid(grid: SpacetimeGrid, fields: readonly Float64Array[], order: SpacetimeOrder = 4): ConvergenceGrid {
  if ((order !== 2 && order !== 4) || fields.length < 24 || fields.some(f => f.length !== grid.totalPoints)) throw new RangeError('Invalid BSSN fields or order')
  const values = new Float64Array(grid.totalPoints).fill(NaN), work = new SpacetimeWork()
  const bw = order === 4 ? 3 : 2
  for (let k = bw; k < grid.nz - bw; k++) for (let j = bw; j < grid.ny - bw; j++) for (let i = bw; i < grid.nx - bw; i++) {
    const p = (k * grid.ny + j) * grid.nx + i
    const R = computePhysicalRicciBssnAt(grid, fields, i, j, k, order, 'sommerfeld', 1e-6, work).ricciScalar
    let a2 = 0
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) for (let d = 0; d < 3; d++) a2 += fields[FIELD_AXX + SYM3[a]![b]!]![p]! * work.gInv[SYM3[a]![c]!]! * work.gInv[SYM3[b]![d]!]! * fields[FIELD_AXX + SYM3[c]![d]!]![p]!
    values[p] = R + 2 / 3 * fields[FIELD_K]![p]! ** 2 - a2
  }
  return {grid, values}
}
