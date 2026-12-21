import {createBssnSliceInterpolator} from './dynamicMetricBssn'
import {
  DynamicMetricGrmhd3D,
  type DynamicMetricGrmhd3DOptions,
} from './dynamicMetricSolver'
import type {DynamicMetricProvider} from './dynamicMetricTypes'
import {KerrFluidWork} from './kerrFluidPhysics'
import type {KerrFluidPrimitiveInput} from './kerrFluidSolver'
import {SpacetimeWork, computeBssnRhs, enforceAlgebraicAndFloors} from './spacetimeBssn'
import {computeSpacetimeDiagnostics, type DiagnosticOptions} from './spacetimeConstraints'
import {allocateSpacetimeFields} from './spacetimeInitialData'
import {projectKerrFluidRadiationMatter} from './spacetimeMatter'
import {SpacetimeEvolution3D} from './spacetimeSolver'
import {
  SPACETIME_FIELD_NAMES,
  SpacetimeError,
  type SpacetimeEvolutionOptions,
  type SpacetimeFieldName,
  type SpacetimeMatterProjections,
} from './spacetimeTypes'

type FluidInitializer = (x: number, y: number, z: number) => KerrFluidPrimitiveInput

export interface CoupledSpacetimeOptions {
  readonly spacetime: Omit<SpacetimeEvolutionOptions, 'matterSource' | 'boundary'>
  readonly fluid: Pick<DynamicMetricGrmhd3DOptions, 'eos' | 'riemann' | 'reconstruction' | 'divergenceControl' | 'cfl'> & {
    readonly initialize: FluidInitializer
    readonly vectorPotential?: (x: number, y: number, z: number) => readonly [number, number, number]
  }
}

interface GeometryState {
  readonly fields: Float64Array[]
  readonly metric: DynamicMetricProvider
}

type GravityConfig = Pick<SpacetimeEvolution3D,
  'grid' | 'boundary' | 'order' | 'gauge' | 'guards' | 'cfl' | 'koEpsilon' | 'diagnosticMargin' | 'enforceAlgebraicConstraints'>
type GravityStep = Pick<DiagnosticOptions, 'lastDt' | 'courant' | 'maxWaveSpeed' | 'rawMinW' | 'floorClamps'>

// These weights and stage times match the DynamicMetricGrmhd3D RK3 tableau.
const stageWeights = [[1], [1 / 4, 1 / 4], [1 / 6, 1 / 6, 2 / 3]] as const

/** Live, co-located BSSN-W and ideal GRMHD evolution on a periodic Cartesian grid. */
export class CoupledSpacetime3D {
  readonly grid: GravityConfig['grid']
  readonly #config: GravityConfig
  readonly #fluid: DynamicMetricGrmhd3D
  readonly #gravityWork = new SpacetimeWork()
  readonly #matterWork = new KerrFluidWork()
  readonly #rhs: Float64Array[][]
  readonly #stageMatter: SpacetimeMatterProjections[]
  #geometry: GeometryState
  #pendingMetric: DynamicMetricProvider | undefined
  #lastGravityStep: GravityStep

  constructor({spacetime, fluid}: CoupledSpacetimeOptions) {
    if ('punctures' in spacetime.initialData) {
      throw new SpacetimeError('invalid-input', 'Coupled evolution requires regular initial data without punctures')
    }
    const seed = new SpacetimeEvolution3D({...spacetime, boundary: 'periodic'})
    const {grid, boundary, order, gauge, guards, cfl, koEpsilon, diagnosticMargin, enforceAlgebraicConstraints} = seed
    this.grid = grid
    this.#config = {grid, boundary, order, gauge, guards, cfl, koEpsilon, diagnosticMargin, enforceAlgebraicConstraints}
    this.#geometry = this.#makeGeometry(seed.snapshotFields(), 0)
    const start = seed.diagnostics()
    this.#lastGravityStep = {
      lastDt: 0, courant: 0, maxWaveSpeed: start.maxWaveSpeed, rawMinW: start.rawMinW, floorClamps: 0,
    }
    this.#rhs = Array.from({length: 3}, () => allocateSpacetimeFields(grid.totalPoints))
    this.#stageMatter = new Array<SpacetimeMatterProjections>(grid.totalPoints)

    const ends = {low: {kind: 'periodic' as const}, high: {kind: 'periodic' as const}}
    const {initialize, vectorPotential, ...fluidOptions} = fluid
    this.#fluid = new DynamicMetricGrmhd3D({
      ...fluidOptions,
      eos: {...fluid.eos},
      metric: {
        name: 'live-coupled-bssn',
        sampleAt: (time, x, y, z, out) => {
          // The fluid restores its original metric if any stage or the final recovery fails.
          const metric = time === this.time || !this.#pendingMetric ? this.#geometry.metric : this.#pendingMetric
          return metric.sampleAt(time, x, y, z, out)
        },
      },
      cells: [grid.nx, grid.ny, grid.nz],
      domain: {x1: [grid.xMin, grid.xMax], x2: [grid.yMin, grid.yMax], x3: [grid.zMin, grid.zMax]},
      boundary: {x1: ends, x2: ends, x3: ends},
      integrator: 'rk3',
    })
    if (vectorPotential) this.#fluid.initializeWithVectorPotential(initialize, vectorPotential)
    else this.#fluid.initialize(initialize)
    // Validate recovery before exposing a committed state and normalize its primitive cache.
    this.#fluid.stableStep()
  }

  get time(): number { return this.#fluid?.time ?? 0 }
  get steps(): number { return this.#fluid.steps }

  #makeGeometry(fields: Float64Array[], time: number): GeometryState {
    const {order, boundary, gauge, guards} = this.#config
    return {
      fields,
      metric: createBssnSliceInterpolator(this.grid, [{fields, time}], {
        order, boundary, gauge, conformalFloor: guards.conformalFloor,
      }),
    }
  }

  #index(i: number, j: number, k: number): number {
    return (k * this.grid.ny + j) * this.grid.nx + i
  }

  stableStep(): number {
    const speed = this.#lastGravityStep.maxWaveSpeed
    const gravity = speed > 0 ? this.#config.cfl * this.grid.dxMin / speed : Infinity
    return Math.min(gravity, this.#fluid.stableStep())
  }

  step(dt = this.stableStep()): number {
    const startTime = this.time
    const nextTime = startTime + dt
    const halfTime = startTime + dt / 2
    if (!(Number.isFinite(nextTime) && startTime < halfTime && halfTime < nextTime)) {
      throw new SpacetimeError('invalid-input', 'dt must be finite and resolve all three SSP-RK3 stage times')
    }
    const times = [startTime, nextTime, halfTime, nextTime] as const
    const {grid, guards, enforceAlgebraicConstraints} = this.#config
    const stageMatter = this.#stageMatter
    const matterSource = ({index}: {index: number}) => stageMatter[index]!
    const fields = allocateSpacetimeFields(grid.totalPoints)
    let stage = 0
    let samples = 0
    let maxWaveSpeed = 0
    let nextGeometry!: GeometryState
    let nextGravityStep = this.#lastGravityStep

    this.#fluid.externalSource = ({stageTime, cell: [i, j, k], primitive, metric}) => {
      if (stage >= stageWeights.length || stageTime !== times[stage]) {
        throw new SpacetimeError('invalid-input', 'Unexpected GRMHD stage during coupled SSP-RK3')
      }
      stageMatter[this.#index(i, j, k)] = projectKerrFluidRadiationMatter(
        {metric, fluid: primitive, eos: this.#fluid.eos}, this.#matterWork,
      )
      if (++samples < grid.totalPoints) return

      // The source hook supplies the recovered fluid of this stage without applying a force.
      // At its last cell the full matter grid is available for the matching gravity RHS.
      const rhs = computeBssnRhs(grid, stage === 0 ? this.#geometry.fields : fields, this.#rhs[stage]!, {
        ...this.#config, matterSource, time: stageTime,
      }, this.#gravityWork)
      maxWaveSpeed = Math.max(maxWaveSpeed, rhs.maxWaveSpeed)
      const courant = maxWaveSpeed * dt / grid.dxMin
      if (courant > guards.cflMax) {
        throw new SpacetimeError('cfl-violation', 'Coupled BSSN Courant number exceeded cflMax', {courant})
      }
      const weights = stageWeights[stage]!
      for (let f = 0; f < fields.length; f++) {
        const base = this.#geometry.fields[f]!, dst = fields[f]!
        for (let p = 0; p < grid.totalPoints; p++) {
          let value = base[p]!
          for (let s = 0; s < weights.length; s++) value += weights[s]! * dt * this.#rhs[s]![f]![p]!
          if (!Number.isFinite(value)) {
            throw new SpacetimeError('non-finite', 'Coupled BSSN field update overflowed', {field: f, index: p})
          }
          dst[p] = value
        }
      }
      samples = 0
      stage++
      if (stage === stageWeights.length) {
        const {rawMinW, floorClamps} = enforceAlgebraicAndFloors(grid, fields, guards, enforceAlgebraicConstraints)
        nextGravityStep = {
          lastDt: dt, courant, maxWaveSpeed, rawMinW,
          floorClamps: this.#lastGravityStep.floorClamps + floorClamps,
        }
      }
      nextGeometry = this.#makeGeometry(fields, times[stage]!)
      this.#pendingMetric = nextGeometry.metric
    }

    try {
      this.#fluid.step(dt, Number.isFinite(guards.maxConstraintL2) ? (state, i, j, k, metric) => {
        // The exchange hook runs after final primitive recovery, inside fluid rollback.
        stageMatter[this.#index(i, j, k)] = projectKerrFluidRadiationMatter(
          {metric, fluid: this.#fluid.primitive(i, j, k), eos: this.#fluid.eos}, this.#matterWork,
        )
        if (i === grid.nx - 1 && j === grid.ny - 1 && k === grid.nz - 1) {
          const diag = this.#gravityDiagnostics(fields, nextTime, this.steps + 1, nextGravityStep, matterSource)
          if (diag.hamiltonianMaskedL2 > guards.maxConstraintL2) {
            throw new SpacetimeError('constraint-blowup', 'Coupled Hamiltonian L2 exceeded maxConstraintL2', {
              hamiltonianMaskedL2: diag.hamiltonianMaskedL2,
            })
          }
        }
        return state
      } : undefined)
      this.#geometry = nextGeometry
      this.#lastGravityStep = nextGravityStep
      return dt
    } finally {
      this.#fluid.externalSource = undefined
      this.#pendingMetric = undefined
    }
  }

  advanceTo(endTime: number, {maxSteps = 100_000}: {maxSteps?: number} = {}): void {
    if (!Number.isFinite(endTime) || endTime < this.time || !Number.isSafeInteger(maxSteps) || maxSteps < 0) {
      throw new SpacetimeError('invalid-input', 'Expected finite endTime >= time and a non-negative integer maxSteps')
    }
    for (let step = 0; endTime - this.time > 1e-13 * Math.max(1, Math.abs(endTime)); step++) {
      if (step >= maxSteps) throw new SpacetimeError('step-budget', 'Coupled advance exceeded maxSteps', {time: this.time})
      this.step(Math.min(this.stableStep(), endTime - this.time))
    }
  }

  field(name: SpacetimeFieldName): Float64Array {
    const index = SPACETIME_FIELD_NAMES.indexOf(name)
    if (index < 0) throw new SpacetimeError('invalid-input', `Unknown spacetime field: ${name}`)
    return this.#geometry.fields[index]!.slice()
  }

  snapshotFields(): Float64Array[] { return this.#geometry.fields.map(field => field.slice()) }

  primitive(i: number, j: number, k: number) { return this.#fluid.primitive(i, j, k) }
  conserved(i: number, j: number, k: number) { return this.#fluid.conserved(i, j, k) }
  metricAt(i: number, j: number, k: number) { return this.#fluid.metricAt(i, j, k) }

  matterAt(i: number, j: number, k: number): SpacetimeMatterProjections {
    return projectKerrFluidRadiationMatter({
      metric: this.metricAt(i, j, k), fluid: this.primitive(i, j, k), eos: this.#fluid.eos,
    }, this.#matterWork)
  }

  #gravityDiagnostics(
    fields: Float64Array[],
    time: number,
    steps: number,
    stats: GravityStep,
    matterSource: NonNullable<DiagnosticOptions['matterSource']>,
  ) {
    const {order, boundary, guards, diagnosticMargin} = this.#config
    return computeSpacetimeDiagnostics(this.grid, fields, {
      ...stats, time, steps, matterSource, order, boundary, diagnosticMargin, conformalFloor: guards.conformalFloor,
      punctures: [], trackedPositions: [], punctureMaskRadius: 0,
    }, this.#gravityWork)
  }

  diagnostics() {
    const {nx, ny} = this.grid
    const matter: NonNullable<DiagnosticOptions['matterSource']> = ({index}) =>
      this.matterAt(index % nx, Math.floor(index / nx) % ny, Math.floor(index / (nx * ny)))
    return {
      spacetime: this.#gravityDiagnostics(this.#geometry.fields, this.time, this.steps, this.#lastGravityStep, matter),
      fluid: this.#fluid.diagnostics(),
    }
  }
}

export function createCoupledSpacetime(options: CoupledSpacetimeOptions): CoupledSpacetime3D {
  return new CoupledSpacetime3D(options)
}
