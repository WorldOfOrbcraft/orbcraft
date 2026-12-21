import {SpacetimeEvolution3D} from './spacetimeSolver'
import {measureStrongFieldConvergence, vacuumHamiltonianGrid, type StrongFieldConvergenceReport} from './strongFieldConvergence'
import type {SpacetimeGaugeOptions, SpacetimeOrder, SpacetimePuncture} from './spacetimeTypes'

/** A fixed-coordinate exterior study of short Brill–Lindquist evolutions, in G=c=1 units. */
export interface BinaryConvergenceOptions {
  readonly resolutions: readonly [number, number, number]
  readonly halfExtent: number
  readonly punctures: readonly [SpacetimePuncture, SpacetimePuncture]
  readonly endTime: number
  readonly margin: number
  readonly exclusionRadius: number
  readonly order?: SpacetimeOrder
  readonly cfl?: number
  readonly gauge?: SpacetimeGaugeOptions
  readonly maxSteps?: number
}

export interface BinaryConvergenceResult {
  readonly endTime: number
  readonly levels: readonly {readonly nx: number; readonly time: number; readonly steps: number}[]
  /** Norms of H against the vacuum value zero, at common coarse-cell centres. */
  readonly hamiltonian: StrongFieldConvergenceReport
  /** Differences of H between consecutive levels, with the same samples. */
  readonly selfConvergence: StrongFieldConvergenceReport
}

export function runBinaryConvergence(options: BinaryConvergenceOptions): BinaryConvergenceResult {
  const {resolutions, halfExtent, punctures, endTime, margin, exclusionRadius} = options
  const order = options.order ?? 2
  if (resolutions.length !== 3 || resolutions.some(n => !Number.isInteger(n) || n < (order === 4 ? 8 : 6)) ||
      resolutions[1] / resolutions[0] !== resolutions[2] / resolutions[1] ||
      !Number.isInteger(resolutions[1] / resolutions[0]) || resolutions[1] <= resolutions[0] ||
      !Number.isFinite(halfExtent) || halfExtent <= 0 || !Number.isFinite(endTime) || endTime <= 1e-13 ||
      !Number.isFinite(margin) || margin < (order === 4 ? 3 : 2) * 2 * halfExtent / resolutions[0] ||
      !Number.isFinite(exclusionRadius) || exclusionRadius <= 0 || punctures.length !== 2 ||
      (options.maxSteps !== undefined && (!Number.isInteger(options.maxSteps) || options.maxSteps < 1))) {
    throw new RangeError('Invalid binary convergence options or insufficient fixed stencil margin')
  }
  const domain = {margin, exclusionRadius, punctures: punctures.map(p => p.position)}
  const levels: {nx: number; time: number; steps: number}[] = []
  const grids = resolutions.map(nx => {
    const sim = new SpacetimeEvolution3D({grid: {nx, halfExtent}, initialData: {kind: 'brill-lindquist', punctures},
      order, ...(options.cfl === undefined ? {} : {cfl: options.cfl}),
      ...(options.gauge === undefined ? {} : {gauge: options.gauge})})
    sim.advanceTo(endTime, options.maxSteps === undefined ? {} : {maxSteps: options.maxSteps})
    if (sim.steps === 0 || Math.abs(sim.time - endTime) > 1e-13 * Math.max(1, endTime)) throw new RangeError('Evolution did not reach the requested time')
    levels.push({nx, time: sim.time, steps: sim.steps})
    return vacuumHamiltonianGrid(sim.grid, sim.snapshotFields(), order)
  })
  return {endTime, levels, hamiltonian: measureStrongFieldConvergence(grids, domain, () => 0),
    selfConvergence: measureStrongFieldConvergence(grids, domain)}
}
