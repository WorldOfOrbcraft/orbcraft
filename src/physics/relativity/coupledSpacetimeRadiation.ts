import {evaluateDynamicKerrRadiation} from './dynamicMetricPhysics'
import {DynamicMetricError, type DynamicMetricSample} from './dynamicMetricTypes'
import {kerrRadiationConserved, kerrRadiationFrame} from './kerrRadiationFrame'
import {isRealizableRadiation} from './radM1Closure'
import type {RadM1Closure, RadM1Conserved, RadM1ImplicitOptions, RadM1Moments, RadM1ThermalModel} from './radM1Types'
import type {SpacetimeGrid} from './spacetimeTypes'

export interface CoupledSpacetimeRadiationOptions {
  /** Positive Eulerian energy and local orthonormal flux at each cell centre. */
  readonly initialize: (x: number, y: number, z: number) => RadM1Moments
  readonly closure?: RadM1Closure
  /** Optional backward-Euler matter exchange at the final metric. */
  readonly exchange?: {
    readonly thermal: RadM1ThermalModel
    readonly implicit?: Omit<RadM1ImplicitOptions, 'closure'>
  }
}

const keys = ['eK', 'fx', 'fy', 'fz'] as const
const axes = [0, 1, 2] as const

export function scaleRadiation(q: Readonly<RadM1Conserved>, scale: number): RadM1Conserved {
  return {eK: q.eK * scale, fx: q.fx * scale, fy: q.fy * scale, fz: q.fz * scale}
}

export function readRadiationCell(q: Readonly<RadM1Conserved>, metric: DynamicMetricSample) {
  const frame = kerrRadiationFrame(metric)
  const conserved = scaleRadiation(q, 1 / frame.sqrtGamma)
  const E = (conserved.eK + metric.beta1 * conserved.fx + metric.beta2 * conserved.fy + metric.beta3 * conserved.fz) / metric.alpha
  const [fx, fy, fz] = frame.toLocalCovector(conserved.fx, conserved.fy, conserved.fz)
  const moments = {E, fx, fy, fz}
  if (!isRealizableRadiation(moments)) {
    throw new DynamicMetricError('non-realizable', 'Coupled radiation requires finite E > 0 and |F| <= E', {E, fx, fy, fz})
  }
  return {conserved, moments, volume: frame.sqrtGamma}
}

export function initializeRadiationCell(moments: RadM1Moments, metric: DynamicMetricSample): RadM1Conserved {
  if (!isRealizableRadiation(moments)) {
    throw new DynamicMetricError('non-realizable', 'Coupled radiation initializer requires finite E > 0 and |F| <= E')
  }
  const q = scaleRadiation(kerrRadiationConserved(moments, metric), kerrRadiationFrame(metric).sqrtGamma)
  readRadiationCell(q, metric)
  return q
}

export class CoupledRadiationStage {
  readonly rhs: RadM1Conserved[]
  readonly #cells: {volume: number; evaluation: ReturnType<typeof evaluateDynamicKerrRadiation>}[]
  readonly #maxSpeed = [0, 0, 0]
  #work = 0

  constructor(readonly grid: SpacetimeGrid, readonly closure: RadM1Closure) {
    this.rhs = new Array(grid.totalPoints)
    this.#cells = new Array(grid.totalPoints)
  }

  sample(index: number, q: Readonly<RadM1Conserved>, metric: DynamicMetricSample): RadM1Moments {
    const {conserved, moments, volume} = readRadiationCell(q, metric)
    const evaluation = evaluateDynamicKerrRadiation(conserved, metric, this.closure)
    this.#cells[index] = {volume, evaluation}
    const source = scaleRadiation(evaluation.source, volume)
    this.rhs[index] = source
    this.#work += source.eK
    for (const d of axes) this.#maxSpeed[d] = Math.max(this.#maxSpeed[d]!, evaluation.speeds[d])
    return moments
  }

  get courantRate(): number {
    const {dx, dy, dz} = this.grid
    return this.#maxSpeed[0]! / dx + this.#maxSpeed[1]! / dy + this.#maxSpeed[2]! / dz
  }

  get metricWork(): number {
    return this.#work * this.grid.dx * this.grid.dy * this.grid.dz
  }

  addPeriodicFluxes(q: readonly RadM1Conserved[]): void {
    const {nx, ny, nz, dx, dy, dz} = this.grid
    const counts = [nx, ny, nz]
    const strides = [1, nx, nx * ny]
    const widths = [dx, dy, dz]
    for (const d of axes) {
      const stride = strides[d]!, count = counts[d]!, invDx = 1 / widths[d]!
      for (let p = 0; p < q.length; p++) {
        const neighbor = Math.floor(p / stride) % count === count - 1 ? p - (count - 1) * stride : p + stride
        const left = this.#cells[p]!, right = this.#cells[neighbor]!
        const speed = Math.max(left.evaluation.speeds[d], right.evaluation.speeds[d])
        const leftFlux = left.evaluation.fluxes[d], rightFlux = right.evaluation.fluxes[d]
        for (const key of keys) {
          const flux = 0.5 * (left.volume * leftFlux[key] + right.volume * rightFlux[key] - speed * (q[neighbor]![key] - q[p]![key]))
          const transfer = flux * invDx
          this.rhs[p]![key] -= transfer
          this.rhs[neighbor]![key] += transfer
        }
      }
    }
  }
}

export function combineRadiationStages(
  base: readonly RadM1Conserved[], stages: readonly CoupledRadiationStage[], weights: readonly number[], dt: number,
): RadM1Conserved[] {
  return base.map((q, p) => {
    const next = {...q}
    for (let s = 0; s < weights.length; s++) {
      const rhs = stages[s]!.rhs[p]!, scale = weights[s]! * dt
      for (const key of keys) next[key] += scale * rhs[key]
    }
    return next
  })
}
