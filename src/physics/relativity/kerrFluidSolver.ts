// 3D finite-volume ideal GRMHD solver on a fixed stationary 3D metric (Cartesian/spherical Kerr–Schild,
// Boyer–Lindquist, Minkowski or custom 3D metric) with staggered Constrained Transport (UCT / Flux-CT)
// divergence control, multi-dimensional unsplit CFL, SSP-RK1/2/3, primitive recovery and external
// local energy/momentum radiation source interface.

import {bindFluidGrid, NV, NG, METRIC_STRIDE} from './fluidGrid3D'
import {
  covariantForceToEvolvedSource,
  evaluateKerrFluid,
  KerrFluidError,
  KerrFluidWork,
  packConserved3D,
  packFlux3D,
  primitiveToConserved3D,
  recoverPrimitive3DInto,
  sourceFromWork3D,
  wavespeedsFromWork3D,
} from './kerrFluidPhysics'
import type {
  KerrFluidConserved,
  KerrFluidCovariantForce,
  KerrFluidEos,
  KerrFluidPrimitive,
} from './kerrFluidPhysics'
import {
  copyKerrFluidMetricSample,
  createKerrFluidMetricSample,
  isValidKerrFluidMetricSample,
  sqrtGamma3D,
} from './kerrFluidMetric'
import type {KerrFluidMetric, KerrFluidMetricSample} from './kerrFluidMetric'

export type KerrFluidPrimitiveInput = Omit<KerrFluidPrimitive, 'b1' | 'b2' | 'b3'> & {
  b1?: number
  b2?: number
  b3?: number
}

export type KerrFluidBoundary =
  | {kind: 'outflow'}
  | {kind: 'periodic'}
  | {kind: 'reflecting'}
  | {kind: 'fixed', state: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput}

export interface KerrFluidAxisBoundary {
  low?: KerrFluidBoundary
  high?: KerrFluidBoundary
}

export interface KerrFluidRadiationContext {
  readonly time: number
  readonly stageTime: number
  readonly dt: number
  readonly cell: readonly [number, number, number]
  readonly coordinates: readonly [number, number, number]
  readonly primitive: Readonly<KerrFluidPrimitive>
  readonly conserved: Readonly<KerrFluidConserved>
  readonly metric: Readonly<KerrFluidMetricSample>
}

/**
 * External local energy/momentum source callback (for radiative cooling, Compton drag or M1 coupling).
 * Receives cell context and writes covariant 4-force density G_μ on the fluid into `out` (∇_μ T^μ_ν = G_ν).
 * Must not retain `ctx` or `out`.
 */
export type KerrFluidExternalSource = (
  ctx: KerrFluidRadiationContext,
  out: KerrFluidCovariantForce,
) => void

export type KerrFluidDivergenceControl = 'uct' | 'flux-ct' | 'none'

export interface KerrFluid3DOptions {
  metric: KerrFluidMetric
  eos: KerrFluidEos
  domain: {
    x1: [number, number]
    x2: [number, number]
    x3: [number, number]
  }
  cells: [number, number, number]
  boundary?: {
    x1?: KerrFluidAxisBoundary
    x2?: KerrFluidAxisBoundary
    x3?: KerrFluidAxisBoundary
  }
  riemann?: 'hll' | 'llf'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  integrator?: 'euler' | 'rk2' | 'rk3'
  /** Divergence control: 'uct' (Londrillo–Del Zanna upwind CT, default), 'flux-ct' (Tóth), or 'none'. */
  divergenceControl?: KerrFluidDivergenceControl
  /** Multi-dimensional unsplit CFL target for `stableStep`, default 0.4. */
  cfl?: number
  /** Optional atmosphere floors. Without floors, failed recovery throws `recovery-failed`. */
  floors?: {density: number, pressure: number}
  /** Optional external local energy/momentum source for radiation coupling. */
  externalSource?: KerrFluidExternalSource
}

export interface KerrFluidDiagnostics {
  time: number
  steps: number
  lastDt: number
  totals: {
    mass: number
    momentum1: number
    momentum2: number
    momentum3: number
    energy: number
    fluxB1: number
    fluxB2: number
    fluxB3: number
  }
  /** Normalized conservation budget residual for each of the 8 evolved variables. */
  budgetResidual: number[]
  /** Integrated external radiation energy/momentum injected into the fluid (negative = radiated away). */
  radiationTotals: {
    energy: number
    momentum1: number
    momentum2: number
    momentum3: number
  }
  minDensity: number
  minPressure: number
  maxLorentz: number
  maxMagnetization: number
  /** Largest multi-dimensional Courant number Δt max_cell (Σ_d s_d / Δx^d) in the last step. */
  courant: number
  /** max |∇·(√γ B)| over interior cells. */
  maxDivergenceB: number
  /** L2 norm of discrete ∇·(√γ B) over interior cells. */
  l2DivergenceB: number
  floorCells: number
  recoveryFailures: number
  maxRecoveryIterations: number
}

export const KERR_FLUID_VARIABLES = ['D', 'S1', 'S2', 'S3', 'e', 'B1', 'B2', 'B3'] as const
export type KerrFluidFieldName = 'rho' | 'p' | 'v1' | 'v2' | 'v3' | 'b1' | 'b2' | 'b3'

const NQ = 5
const DERIV_STRIDE = 30 // dAlpha(3) + dBeta(9) + dGamma(18)

const makeArrays = (count: number, len: number) => Array.from({length: count}, () => new Float64Array(len))

function writeMetric(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>, sg: number): void {
  dst[base] = g.alpha
  dst[base + 1] = g.beta1; dst[base + 2] = g.beta2; dst[base + 3] = g.beta3
  dst[base + 4] = g.g11; dst[base + 5] = g.g12; dst[base + 6] = g.g13
  dst[base + 7] = g.g22; dst[base + 8] = g.g23; dst[base + 9] = g.g33
  dst[base + 10] = sg
}

function readMetric(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  out.alpha = src[base]!
  out.beta1 = src[base + 1]!; out.beta2 = src[base + 2]!; out.beta3 = src[base + 3]!
  out.g11 = src[base + 4]!; out.g12 = src[base + 5]!; out.g13 = src[base + 6]!
  out.g22 = src[base + 7]!; out.g23 = src[base + 8]!; out.g33 = src[base + 9]!
}

function writeDerivs(dst: Float64Array, base: number, g: Readonly<KerrFluidMetricSample>): void {
  dst.set(g.dAlpha, base)
  dst.set(g.dBeta, base + 3)
  dst.set(g.dGamma, base + 12)
}

function readDerivs(src: Float64Array, base: number, out: KerrFluidMetricSample): void {
  for (let i = 0; i < 3; i++) out.dAlpha[i] = src[base + i]!
  for (let i = 0; i < 9; i++) out.dBeta[i] = src[base + 3 + i]!
  for (let i = 0; i < 18; i++) out.dGamma[i] = src[base + 12 + i]!
}

function hllFlux(
  riemann: 'hll' | 'llf',
  sL: number,
  sR: number,
  uL: Float64Array,
  uR: Float64Array,
  fL: Float64Array,
  fR: Float64Array,
  sg: number,
  out: Float64Array,
  outBase: number,
): void {
  if (riemann === 'llf') {
    const a = Math.max(Math.abs(sL), Math.abs(sR))
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (0.5 * (fL[k]! + fR[k]!) - 0.5 * a * (uR[k]! - uL[k]!))
    }
    return
  }
  if (sL >= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fL[k]!
  } else if (sR <= 0) {
    for (let k = 0; k < NV; k++) out[outBase + k] = sg * fR[k]!
  } else {
    const inv = 1 / (sR - sL), srsl = sL * sR
    for (let k = 0; k < NV; k++) {
      out[outBase + k] = sg * (sR * fL[k]! - sL * fR[k]! + srsl * (uR[k]! - uL[k]!)) * inv
    }
  }
}

export class KerrFluid3D {
  readonly cells: readonly [number, number, number]
  readonly dx: readonly [number, number, number]
  readonly dV: number
  readonly eos: KerrFluidEos
  readonly domain: {x1: [number, number], x2: [number, number], x3: [number, number]}
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: 'constant' | 'minmod' | 'mc'
  readonly integrator: 'euler' | 'rk2' | 'rk3'
  readonly divergenceControl: KerrFluidDivergenceControl
  readonly cfl: number
  readonly floors?: {density: number, pressure: number}
  externalSource?: KerrFluidExternalSource
  time = 0
  steps = 0

  private readonly n1: number
  private readonly n2: number
  private readonly n3: number
  private readonly gridOps: ReturnType<typeof bindFluidGrid>
  private readonly nx1: number
  private readonly nx2: number
  private readonly nx3: number
  private readonly totalCells: number

  private readonly x1c: Float64Array
  private readonly x2c: Float64Array
  private readonly x3c: Float64Array
  private readonly x1f: Float64Array
  private readonly x2f: Float64Array
  private readonly x3f: Float64Array

  private readonly cellMet: Float64Array
  private readonly cellDerivs: Float64Array
  private readonly f1Met: Float64Array
  private readonly f2Met: Float64Array
  private readonly f3Met: Float64Array

  // Cell-centered conserved Q: 8 arrays (in CT mode, Q[5..7] hold cell-averaged √γ B^d for diagnostics/budget).
  private Q: Float64Array[]
  private readonly P: Float64Array[]
  private exchangeBackup?: Float64Array[]
  // Staggered face magnetic fluxes Φ^d = √γ B^d.
  private Phi1: Float64Array
  private Phi2: Float64Array
  private Phi3: Float64Array

  // Coordinate transport velocity v_c^d = α v^d − β^d at cells (for UCT).
  private readonly vc1: Float64Array
  private readonly vc2: Float64Array
  private readonly vc3: Float64Array

  // RK stage buffers.
  private readonly stage1Q: Float64Array[]
  private readonly stage2Q: Float64Array[]
  private readonly backupQ: Float64Array[]
  private readonly rhsQ: Float64Array[][]
  private readonly stage1P1: Float64Array
  private readonly stage1P2: Float64Array
  private readonly stage1P3: Float64Array
  private readonly stage2P1: Float64Array
  private readonly stage2P2: Float64Array
  private readonly stage2P3: Float64Array
  private readonly backupP1: Float64Array
  private readonly backupP2: Float64Array
  private readonly backupP3: Float64Array
  private readonly rhsP1: Float64Array[]
  private readonly rhsP2: Float64Array[]
  private readonly rhsP3: Float64Array[]

  // Face Riemann fluxes and characteristic speed bounds.
  private readonly f1Flux: Float64Array
  private readonly f2Flux: Float64Array
  private readonly f3Flux: Float64Array
  private readonly f1SL: Float64Array
  private readonly f1SR: Float64Array
  private readonly f2SL: Float64Array
  private readonly f2SR: Float64Array
  private readonly f3SL: Float64Array
  private readonly f3SR: Float64Array

  // Edge EMFs E_1, E_2, E_3.
  private readonly emf1: Float64Array
  private readonly emf2: Float64Array
  private readonly emf3: Float64Array

  private readonly bcs: [
    {low: KerrFluidBoundary, high: KerrFluidBoundary},
    {low: KerrFluidBoundary, high: KerrFluidBoundary},
    {low: KerrFluidBoundary, high: KerrFluidBoundary},
  ]

  private readonly work = [new KerrFluidWork(), new KerrFluidWork()]
  private readonly gScratch = [createKerrFluidMetricSample(), createKerrFluidMetricSample()]
  private readonly pl: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly pr: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly pc: KerrFluidPrimitive = {rho: 1, p: 1, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  private readonly cc: KerrFluidConserved = {D: 0, s1: 0, s2: 0, s3: 0, e: 0, b1: 0, b2: 0, b3: 0}
  private readonly uL = new Float64Array(NV)
  private readonly uR = new Float64Array(NV)
  private readonly fL = new Float64Array(NV)
  private readonly fR = new Float64Array(NV)
  private readonly src3 = new Float64Array(3)
  private readonly pk = new Float64Array(NV)
  private readonly radForce: KerrFluidCovariantForce = {gt: 0, gx1: 0, gx2: 0, gx3: 0}
  private readonly radCoord: [number, number, number] = [0, 0, 0]
  private readonly radCell: [number, number, number] = [0, 0, 0]

  private stageMaxCourantRate = 0
  private readonly stageBoundary = new Float64Array(NV)
  private readonly stageGeomSource = new Float64Array(NQ)
  private readonly stageExtSource = new Float64Array(NQ)

  private initialTotals: Float64Array = new Float64Array(NV)
  private readonly boundaryNet = new Float64Array(NV)
  private readonly geomSourceIntegral = new Float64Array(NQ)
  private readonly extSourceIntegral = new Float64Array(NQ)
  private floorChange: Float64Array = new Float64Array(NV)

  private floorCells = 0
  private recoveryFailures = 0
  private maxIterations = 0
  private lastDt = 0
  private courant = 0

  constructor(o: KerrFluid3DOptions) {
    const [n1, n2, n3] = o.cells
    if (
      !(Number.isInteger(n1) && Number.isInteger(n2) && Number.isInteger(n3)
        && n1 >= 4 && n2 >= 4 && n3 >= 4 && n1 * n2 * n3 <= (1 << 22))
    ) {
      throw new KerrFluidError('invalid-input', 'Each axis needs an integer cell count ≥ 4 and total interior cells ≤ 4194304')
    }
    const {x1, x2, x3} = o.domain
    for (const [name, [lo, hi]] of [['x1', x1], ['x2', x2], ['x3', x3]] as const) {
      if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo)) {
        throw new KerrFluidError('invalid-input', `Domain ${name} must satisfy finite min < max`, {min: lo, max: hi})
      }
    }
    this.eos = o.eos
    if (!(this.eos.gamma > 1 && this.eos.gamma <= 2)) {
      throw new KerrFluidError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2')
    }
    this.cells = [n1, n2, n3]
    this.n1 = n1; this.n2 = n2; this.n3 = n3
    this.nx1 = n1 + 2 * NG; this.nx2 = n2 + 2 * NG; this.nx3 = n3 + 2 * NG
    this.totalCells = this.nx1 * this.nx2 * this.nx3
    this.domain = {x1: [x1[0], x1[1]], x2: [x2[0], x2[1]], x3: [x3[0], x3[1]]}
    const dx1 = (x1[1] - x1[0]) / n1, dx2 = (x2[1] - x2[0]) / n2, dx3 = (x3[1] - x3[0]) / n3
    this.dx = [dx1, dx2, dx3]
    this.dV = dx1 * dx2 * dx3

    this.riemann = o.riemann ?? 'hll'
    this.reconstruction = o.reconstruction ?? 'mc'
    this.integrator = o.integrator ?? 'rk3'
    this.divergenceControl = o.divergenceControl ?? 'uct'
    this.cfl = o.cfl ?? 0.4
    if (
      !(this.cfl > 0 && this.cfl <= 1)
      || !['hll', 'llf'].includes(this.riemann)
      || !['constant', 'minmod', 'mc'].includes(this.reconstruction)
      || !['euler', 'rk2', 'rk3'].includes(this.integrator)
      || !['uct', 'flux-ct', 'none'].includes(this.divergenceControl)
    ) {
      throw new KerrFluidError('invalid-input', 'Invalid cfl, Riemann solver, reconstruction, integrator or divergenceControl')
    }
    if (o.floors && !(o.floors.density > 0 && o.floors.pressure > 0)) {
      throw new KerrFluidError('invalid-input', 'Floors must be positive')
    }
    this.floors = o.floors
    this.externalSource = o.externalSource

    const normAxis = (b?: KerrFluidAxisBoundary) => {
      const low = b?.low ?? {kind: 'outflow' as const}
      const high = b?.high ?? {kind: 'outflow' as const}
      if ((low.kind === 'periodic') !== (high.kind === 'periodic')) {
        throw new KerrFluidError('invalid-input', 'Periodic boundaries must be set on both ends of an axis')
      }
      return {low, high}
    }
    this.bcs = [normAxis(o.boundary?.x1), normAxis(o.boundary?.x2), normAxis(o.boundary?.x3)]

    this.x1c = new Float64Array(this.nx1)
    this.x2c = new Float64Array(this.nx2)
    this.x3c = new Float64Array(this.nx3)
    for (let i = 0; i < this.nx1; i++) this.x1c[i] = x1[0] + (i - NG + 0.5) * dx1
    for (let j = 0; j < this.nx2; j++) this.x2c[j] = x2[0] + (j - NG + 0.5) * dx2
    for (let k = 0; k < this.nx3; k++) this.x3c[k] = x3[0] + (k - NG + 0.5) * dx3

    this.x1f = new Float64Array(this.nx1 + 1)
    this.x2f = new Float64Array(this.nx2 + 1)
    this.x3f = new Float64Array(this.nx3 + 1)
    for (let i = 0; i <= this.nx1; i++) this.x1f[i] = x1[0] + (i - NG) * dx1
    for (let j = 0; j <= this.nx2; j++) this.x2f[j] = x2[0] + (j - NG) * dx2
    for (let k = 0; k <= this.nx3; k++) this.x3f[k] = x3[0] + (k - NG) * dx3

    // Sample and validate metric on all cells (including ghosts) and active faces.
    const g = this.gScratch[0]!
    this.cellMet = new Float64Array(this.totalCells * METRIC_STRIDE)
    this.cellDerivs = new Float64Array(this.totalCells * DERIV_STRIDE)
    for (let i = 0; i < this.nx1; i++) {
      for (let j = 0; j < this.nx2; j++) {
        for (let k = 0; k < this.nx3; k++) {
          const c = this.idx(i, j, k)
          o.metric.sample(this.x1c[i]!, this.x2c[j]!, this.x3c[k]!, g)
          if (!isValidKerrFluidMetricSample(g)) {
            throw new KerrFluidError('invalid-metric', `Metric invalid at (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`, {
              x1: this.x1c[i]!, x2: this.x2c[j]!, x3: this.x3c[k]!,
            })
          }
          writeMetric(this.cellMet, c * METRIC_STRIDE, g, sqrtGamma3D(g))
          writeDerivs(this.cellDerivs, c * DERIV_STRIDE, g)
        }
      }
    }

    const f1Len = (this.nx1 + 1) * this.nx2 * this.nx3
    const f2Len = this.nx1 * (this.nx2 + 1) * this.nx3
    const f3Len = this.nx1 * this.nx2 * (this.nx3 + 1)
    this.f1Met = new Float64Array(f1Len * METRIC_STRIDE)
    this.f2Met = new Float64Array(f2Len * METRIC_STRIDE)
    this.f3Met = new Float64Array(f3Len * METRIC_STRIDE)

    const sampleFace = (dst: Float64Array, fIdx: number, px1: number, px2: number, px3: number) => {
      o.metric.sample(px1, px2, px3, g)
      if (!isValidKerrFluidMetricSample(g)) {
        throw new KerrFluidError('invalid-metric', `Metric invalid at face (${px1}, ${px2}, ${px3})`, {x1: px1, x2: px2, x3: px3})
      }
      writeMetric(dst, fIdx * METRIC_STRIDE, g, sqrtGamma3D(g))
    }
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = 0; j < this.nx2; j++) {
        for (let k = 0; k < this.nx3; k++) {
          sampleFace(this.f1Met, this.f1Idx(i, j, k), this.x1f[i]!, this.x2c[j]!, this.x3c[k]!)
        }
      }
    }
    for (let i = 0; i < this.nx1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = 0; k < this.nx3; k++) {
          sampleFace(this.f2Met, this.f2Idx(i, j, k), this.x1c[i]!, this.x2f[j]!, this.x3c[k]!)
        }
      }
    }
    for (let i = 0; i < this.nx1; i++) {
      for (let j = 0; j < this.nx2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          sampleFace(this.f3Met, this.f3Idx(i, j, k), this.x1c[i]!, this.x2c[j]!, this.x3f[k]!)
        }
      }
    }

    this.checkPeriodicMetrics(o.metric)

    this.Q = makeArrays(NV, this.totalCells)
    this.P = makeArrays(NV, this.totalCells)
    this.stage1Q = makeArrays(NV, this.totalCells)
    this.stage2Q = makeArrays(NV, this.totalCells)
    this.backupQ = makeArrays(NV, this.totalCells)
    this.rhsQ = [makeArrays(NV, this.totalCells), makeArrays(NV, this.totalCells), makeArrays(NV, this.totalCells)]

    this.Phi1 = new Float64Array(f1Len)
    this.Phi2 = new Float64Array(f2Len)
    this.Phi3 = new Float64Array(f3Len)
    this.stage1P1 = new Float64Array(f1Len); this.stage1P2 = new Float64Array(f2Len); this.stage1P3 = new Float64Array(f3Len)
    this.stage2P1 = new Float64Array(f1Len); this.stage2P2 = new Float64Array(f2Len); this.stage2P3 = new Float64Array(f3Len)
    this.backupP1 = new Float64Array(f1Len); this.backupP2 = new Float64Array(f2Len); this.backupP3 = new Float64Array(f3Len)
    this.rhsP1 = makeArrays(3, f1Len)
    this.rhsP2 = makeArrays(3, f2Len)
    this.rhsP3 = makeArrays(3, f3Len)

    this.vc1 = new Float64Array(this.totalCells)
    this.vc2 = new Float64Array(this.totalCells)
    this.vc3 = new Float64Array(this.totalCells)

    this.f1Flux = new Float64Array(f1Len * NV)
    this.f2Flux = new Float64Array(f2Len * NV)
    this.f3Flux = new Float64Array(f3Len * NV)
    this.f1SL = new Float64Array(f1Len); this.f1SR = new Float64Array(f1Len)
    this.f2SL = new Float64Array(f2Len); this.f2SR = new Float64Array(f2Len)
    this.f3SL = new Float64Array(f3Len); this.f3SR = new Float64Array(f3Len)

    this.emf1 = new Float64Array(this.totalCells)
    this.emf2 = new Float64Array(this.totalCells)
    this.emf3 = new Float64Array(this.totalCells)
    this.gridOps = bindFluidGrid({
      Q: this.Q, dV: this.dV, divergenceControl: this.divergenceControl,
      Phi1: this.Phi1, Phi2: this.Phi2, Phi3: this.Phi3,
      n1: this.n1, n2: this.n2, n3: this.n3,
      nx1: this.nx1, nx2: this.nx2, nx3: this.nx3,
      totalCells: this.totalCells, P: this.P, bcs: this.bcs,
      reconstruction: this.reconstruction, riemann: this.riemann, dx: this.dx,
      cellMet: this.cellMet, f1Met: this.f1Met, f2Met: this.f2Met,
      f3Met: this.f3Met, x1c: this.x1c, x2c: this.x2c,
      x3c: this.x3c, x1f: this.x1f, x2f: this.x2f,
      x3f: this.x3f, vc1: this.vc1, vc2: this.vc2,
      vc3: this.vc3, f1Flux: this.f1Flux, f2Flux: this.f2Flux,
      f3Flux: this.f3Flux, f1SL: this.f1SL, f2SL: this.f2SL,
      f3SL: this.f3SL, f1SR: this.f1SR, f2SR: this.f2SR,
      f3SR: this.f3SR, emf1: this.emf1, emf2: this.emf2,
      emf3: this.emf3, stageBoundary: this.stageBoundary,
    })
  }

  private idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * this.nx3 + k }
  private f1Idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * this.nx3 + k }
  private f2Idx(i: number, j: number, k: number): number { return (i * (this.nx2 + 1) + j) * this.nx3 + k }
  private f3Idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * (this.nx3 + 1) + k }

  private checkPeriodicMetrics(metric: KerrFluidMetric): void {
    const [a, b] = [this.gScratch[0]!, this.gScratch[1]!]
    const keys = ['alpha', 'beta1', 'beta2', 'beta3', 'g11', 'g12', 'g13', 'g22', 'g23', 'g33'] as const
    const checkPair = (x1: number, x2: number, x3: number, y1: number, y2: number, y3: number) => {
      metric.sample(x1, x2, x3, a); metric.sample(y1, y2, y3, b)
      for (const key of keys) {
        if (Math.abs(a[key] - b[key]) > 1e-12 * (1 + Math.abs(b[key]))) {
          throw new KerrFluidError('invalid-metric', 'Periodic boundaries require a periodic metric over the domain', {field: key})
        }
      }
    }
    if (this.bcs[0].low.kind === 'periodic') {
      const p1 = this.domain.x1[1] - this.domain.x1[0]
      for (const j of [NG, NG + this.n2 - 1]) for (const k of [NG, NG + this.n3 - 1]) {
        checkPair(this.x1c[NG]!, this.x2c[j]!, this.x3c[k]!, this.x1c[NG]! + p1, this.x2c[j]!, this.x3c[k]!)
      }
    }
    if (this.bcs[1].low.kind === 'periodic') {
      const p2 = this.domain.x2[1] - this.domain.x2[0]
      for (const i of [NG, NG + this.n1 - 1]) for (const k of [NG, NG + this.n3 - 1]) {
        checkPair(this.x1c[i]!, this.x2c[NG]!, this.x3c[k]!, this.x1c[i]!, this.x2c[NG]! + p2, this.x3c[k]!)
      }
    }
    if (this.bcs[2].low.kind === 'periodic') {
      const p3 = this.domain.x3[1] - this.domain.x3[0]
      for (const i of [NG, NG + this.n1 - 1]) for (const j of [NG, NG + this.n2 - 1]) {
        checkPair(this.x1c[i]!, this.x2c[j]!, this.x3c[NG]!, this.x1c[i]!, this.x2c[j]!, this.x3c[NG]! + p3)
      }
    }
  }

  /** Coordinate triplet of interior cell (i, j, k). */
  coordinatesAt(i: number, j: number, k: number): [number, number, number] {
    this.assertInterior(i, j, k)
    return [this.x1c[i + NG]!, this.x2c[j + NG]!, this.x3c[k + NG]!]
  }

  metricAt(i: number, j: number, k: number): KerrFluidMetricSample {
    this.assertInterior(i, j, k)
    const c = this.idx(i + NG, j + NG, k + NG), g = createKerrFluidMetricSample()
    readMetric(this.cellMet, c * METRIC_STRIDE, g)
    readDerivs(this.cellDerivs, c * DERIV_STRIDE, g)
    return copyKerrFluidMetricSample(g)
  }

  private assertInterior(i: number, j: number, k: number): void {
    if (
      !Number.isInteger(i) || !Number.isInteger(j) || !Number.isInteger(k)
      || i < 0 || i >= this.n1 || j < 0 || j >= this.n2 || k < 0 || k >= this.n3
    ) {
      throw new KerrFluidError('invalid-input', `Cell (${i}, ${j}, ${k}) out of bounds`)
    }
  }

  /** Initialize fluid + cell-sampled magnetic field directly from `fn(x1, x2, x3)`. */
  initialize(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    const w = this.work[0]!, g = this.gScratch[0]!, u = this.pk
    const {n1, n2, n3} = this
    for (let c1 = 0; c1 < n1; c1++) {
      const i = c1 + NG, x1 = this.x1c[i]!
      for (let c2 = 0; c2 < n2; c2++) {
        const j = c2 + NG, x2 = this.x2c[j]!
        for (let c3 = 0; c3 < n3; c3++) {
          const k = c3 + NG, x3 = this.x3c[k]!
          const c = this.idx(i, j, k)
          const s = fn(x1, x2, x3)
          const b1 = s.b1 ?? 0, b2 = s.b2 ?? 0, b3 = s.b3 ?? 0
          const p: KerrFluidPrimitive = {rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3, b1, b2, b3}
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, this.eos, w)) {
            throw new KerrFluidError('invalid-state', `Invalid initial state at (${x1}, ${x2}, ${x3})`, {x1, x2, x3})
          }
          const sg = this.cellMet[c * METRIC_STRIDE + 10]!
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NV; m++) this.Q[m]![c] = sg * u[m]!
          this.P[0]![c] = p.rho; this.P[1]![c] = p.p
          this.P[2]![c] = p.v1; this.P[3]![c] = p.v2; this.P[4]![c] = p.v3
          this.P[5]![c] = b1; this.P[6]![c] = b2; this.P[7]![c] = b3
        }
      }
    }

    // Populate staggered face fluxes from midpoint evaluation of `fn` when CT is enabled.
    if (this.divergenceControl !== 'none') {
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f1Idx(i, j, k), sg = this.f1Met[f * METRIC_STRIDE + 10]!
            const s = fn(this.x1f[i]!, this.x2c[j]!, this.x3c[k]!)
            this.Phi1[f] = sg * (s.b1 ?? 0)
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f2Idx(i, j, k), sg = this.f2Met[f * METRIC_STRIDE + 10]!
            const s = fn(this.x1c[i]!, this.x2f[j]!, this.x3c[k]!)
            this.Phi2[f] = sg * (s.b2 ?? 0)
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            const f = this.f3Idx(i, j, k), sg = this.f3Met[f * METRIC_STRIDE + 10]!
            const s = fn(this.x1c[i]!, this.x2c[j]!, this.x3f[k]!)
            this.Phi3[f] = sg * (s.b3 ?? 0)
          }
        }
      }
      this.gridOps.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
      // Re-pack Q[0..4] consistently with face-averaged cell B so conserved/primitive match.
      this.repackFluidFromPrimitives(fn)
    }

    this.resetCounters()
  }

  private repackFluidFromPrimitives(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    const w = this.work[0]!, g = this.gScratch[0]!, u = this.pk
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          const c = this.idx(i, j, k), sg = this.cellMet[c * METRIC_STRIDE + 10]!
          const s = fn(this.x1c[i]!, this.x2c[j]!, this.x3c[k]!)
          const p: KerrFluidPrimitive = {
            rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
            b1: this.Q[5]![c]! / sg, b2: this.Q[6]![c]! / sg, b3: this.Q[7]![c]! / sg,
          }
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, this.eos, w)) {
            throw new KerrFluidError('invalid-state', `Invalid initial state after face-averaged B at (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`)
          }
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NQ; m++) this.Q[m]![c] = sg * u[m]!
          this.P[5]![c] = p.b1; this.P[6]![c] = p.b2; this.P[7]![c] = p.b3
        }
      }
    }
  }

  /**
   * Initialize fluid from `fluidFn` and magnetic field from a covariant vector potential A_i(x1, x2, x3) on cell edges:
   * √γ B^i = ε^{ijk} ∂_j A_k. Guarantees discrete ∇·(√γ B) = 0 to machine precision on any curved 3D metric.
   */
  initializeWithVectorPotential(
    fluidFn: (x1: number, x2: number, x3: number) => Omit<KerrFluidPrimitiveInput, 'b1' | 'b2' | 'b3'>,
    vectorPotentialFn: (x1: number, x2: number, x3: number) => readonly [number, number, number],
  ): void {
    const {n1, n2, n3} = this
    const [dx1, dx2, dx3] = this.dx
    // Sample edge potentials A1(i, jf, kf), A2(if, j, kf), A3(if, jf, k) over interior + 1 face layer.
    const a1 = new Float64Array(this.totalCells)
    const a2 = new Float64Array(this.totalCells)
    const a3 = new Float64Array(this.totalCells)
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const c = this.idx(i, j, k)
          if (i < NG + n1) a1[c] = vectorPotentialFn(this.x1c[i]!, this.x2f[j]!, this.x3f[k]!)[0]
          if (j < NG + n2) a2[c] = vectorPotentialFn(this.x1f[i]!, this.x2c[j]!, this.x3f[k]!)[1]
          if (k < NG + n3) a3[c] = vectorPotentialFn(this.x1f[i]!, this.x2f[j]!, this.x3c[k]!)[2]
        }
      }
    }

    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f = this.f1Idx(i, j, k)
          const d2A3 = (a3[this.idx(i, j + 1, k)]! - a3[this.idx(i, j, k)]!) / dx2
          const d3A2 = (a2[this.idx(i, j, k + 1)]! - a2[this.idx(i, j, k)]!) / dx3
          this.Phi1[f] = d2A3 - d3A2
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f = this.f2Idx(i, j, k)
          const d3A1 = (a1[this.idx(i, j, k + 1)]! - a1[this.idx(i, j, k)]!) / dx3
          const d1A3 = (a3[this.idx(i + 1, j, k)]! - a3[this.idx(i, j, k)]!) / dx1
          this.Phi2[f] = d3A1 - d1A3
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f = this.f3Idx(i, j, k)
          const d1A2 = (a2[this.idx(i + 1, j, k)]! - a2[this.idx(i, j, k)]!) / dx1
          const d2A1 = (a1[this.idx(i, j + 1, k)]! - a1[this.idx(i, j, k)]!) / dx2
          this.Phi3[f] = d1A2 - d2A1
        }
      }
    }

    this.gridOps.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
    const w = this.work[0]!, g = this.gScratch[0]!, u = this.pk
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = this.idx(i, j, k), sg = this.cellMet[c * METRIC_STRIDE + 10]!
          const s = fluidFn(this.x1c[i]!, this.x2c[j]!, this.x3c[k]!)
          const p: KerrFluidPrimitive = {
            rho: s.rho, p: s.p, v1: s.v1, v2: s.v2, v3: s.v3,
            b1: this.Q[5]![c]! / sg, b2: this.Q[6]![c]! / sg, b3: this.Q[7]![c]! / sg,
          }
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          if (!evaluateKerrFluid(p, g, this.eos, w)) {
            throw new KerrFluidError('invalid-state', `Invalid initial state at (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`)
          }
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NQ; m++) this.Q[m]![c] = sg * u[m]!
          this.P[0]![c] = p.rho; this.P[1]![c] = p.p
          this.P[2]![c] = p.v1; this.P[3]![c] = p.v2; this.P[4]![c] = p.v3
          this.P[5]![c] = p.b1; this.P[6]![c] = p.b2; this.P[7]![c] = p.b3
        }
      }
    }
    this.resetCounters()
  }

  private resetCounters(): void {
    this.time = 0; this.steps = 0; this.lastDt = 0; this.courant = 0
    this.boundaryNet.fill(0); this.geomSourceIntegral.fill(0); this.extSourceIntegral.fill(0); this.floorChange.fill(0)
    this.floorCells = 0; this.recoveryFailures = 0; this.maxIterations = 0
    this.initialTotals = this.gridOps.totalsArray()
  }

  primitive(i: number, j: number, k: number): KerrFluidPrimitive {
    this.assertInterior(i, j, k)
    const c = this.idx(i + NG, j + NG, k + NG), P = this.P
    return {
      rho: P[0]![c]!, p: P[1]![c]!, v1: P[2]![c]!, v2: P[3]![c]!, v3: P[4]![c]!,
      b1: P[5]![c]!, b2: P[6]![c]!, b3: P[7]![c]!,
    }
  }

  conserved(i: number, j: number, k: number): KerrFluidConserved {
    this.assertInterior(i, j, k)
    const c = this.idx(i + NG, j + NG, k + NG), sg = this.cellMet[c * METRIC_STRIDE + 10]!, q = this.Q
    return {
      D: q[0]![c]! / sg, s1: q[1]![c]! / sg, s2: q[2]![c]! / sg, s3: q[3]![c]! / sg,
      e: q[4]![c]! / sg, b1: q[5]![c]! / sg, b2: q[6]![c]! / sg, b3: q[7]![c]! / sg,
    }
  }

  /** Copy of one interior scalar field in row-major order `(i * n2 + j) * n3 + k`. */
  field(name: KerrFluidFieldName): Float64Array {
    return this.gridOps.field(name)
  }

  private recoverAll(q: Float64Array[], commit: boolean): void {
    const u = this.cc, pk = this.pk, w = this.work[0]!, g = this.gScratch[0]!, f = this.floors, prim = this.pc
    const P = this.P
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          const c = this.idx(i, j, k), sg = this.cellMet[c * METRIC_STRIDE + 10]!
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          u.D = q[0]![c]! / sg; u.s1 = q[1]![c]! / sg; u.s2 = q[2]![c]! / sg; u.s3 = q[3]![c]! / sg
          u.e = q[4]![c]! / sg; u.b1 = q[5]![c]! / sg; u.b2 = q[6]![c]! / sg; u.b3 = q[7]![c]! / sg

          const r = recoverPrimitive3DInto(u, g, this.eos, prim)
          let changed = false
          if (r.ok) {
            if (commit && r.iterations > this.maxIterations) this.maxIterations = r.iterations
            if (f && (prim.rho < f.density || prim.p < f.pressure)) {
              if (prim.rho < f.density) prim.rho = f.density
              if (prim.p < f.pressure) prim.p = f.pressure
              changed = true
            }
          } else if (f) {
            // Keep B unchanged when flooring so ∇·(√γ B) = 0 is never violated by floors.
            prim.rho = f.density; prim.p = f.pressure
            prim.v1 = 0; prim.v2 = 0; prim.v3 = 0
            prim.b1 = u.b1; prim.b2 = u.b2; prim.b3 = u.b3
            changed = true
            if (commit) this.recoveryFailures++
          } else {
            throw new KerrFluidError(
              'recovery-failed',
              `Primitive recovery failed in cell (${i - NG}, ${j - NG}, ${k - NG}): ${r.detail}`,
              {i: i - NG, j: j - NG, k: k - NG},
            )
          }

          P[0]![c] = prim.rho; P[1]![c] = prim.p
          P[2]![c] = prim.v1; P[3]![c] = prim.v2; P[4]![c] = prim.v3
          P[5]![c] = prim.b1; P[6]![c] = prim.b2; P[7]![c] = prim.b3

          if (changed && commit) {
            if (!evaluateKerrFluid(prim, g, this.eos, w)) {
              throw new KerrFluidError('invalid-state', 'Floored state is invalid', {i: i - NG, j: j - NG, k: k - NG})
            }
            packConserved3D(w, prim, g, pk)
            for (let m = 0; m < NQ; m++) {
              const nv = sg * pk[m]!
              this.floorChange[m]! += (nv - q[m]![c]!) * this.dV
              q[m]![c] = nv
            }
            this.floorCells++
          }
        }
      }
    }
  }

  private computeFaceFlux(
    dir: 0 | 1 | 2,
    iL: number, jL: number, kL: number,
    iR: number, jR: number, kR: number,
    step: number,
    fMet: Float64Array,
    fIdx: number,
    normalPhi: number,
    outFlux: Float64Array,
    outSL: Float64Array,
    outSR: Float64Array,
  ): void {
    const g = this.gScratch[0]!, [wl, wr] = this.work as [KerrFluidWork, KerrFluidWork]
    readMetric(fMet, fIdx * METRIC_STRIDE, g)
    const sg = fMet[fIdx * METRIC_STRIDE + 10]!
    const pl = this.pl, pr = this.pr

    this.gridOps.fillPrimitiveStruct(iL, jL, kL, step, 1, pl)
    this.gridOps.fillPrimitiveStruct(iR, jR, kR, step, -1, pr)
    if (this.divergenceControl !== 'none') {
      const bn = normalPhi / sg
      if (dir === 0) { pl.b1 = bn; pr.b1 = bn }
      else if (dir === 1) { pl.b2 = bn; pr.b2 = bn }
      else { pl.b3 = bn; pr.b3 = bn }
    }

    if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
      this.gridOps.fillPrimitiveStruct(iL, jL, kL, step, 0, pl)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pl.b1 = bn; else if (dir === 1) pl.b2 = bn; else pl.b3 = bn
      }
      if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
        throw new KerrFluidError('invalid-state', `Unphysical left state at face dir=${dir}`)
      }
    }
    if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
      this.gridOps.fillPrimitiveStruct(iR, jR, kR, step, 0, pr)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pr.b1 = bn; else if (dir === 1) pr.b2 = bn; else pr.b3 = bn
      }
      if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
        throw new KerrFluidError('invalid-state', `Unphysical right state at face dir=${dir}`)
      }
    }

    packConserved3D(wl, pl, g, this.uL)
    packConserved3D(wr, pr, g, this.uR)
    packFlux3D(wl, pl, g, dir, this.fL)
    packFlux3D(wr, pr, g, dir, this.fR)

    const vl = wavespeedsFromWork3D(wl, g, this.eos, pl.p, dir)
    const vr = wavespeedsFromWork3D(wr, g, this.eos, pr.p, dir)
    const sL = Math.min(vl.minus, vr.minus), sR = Math.max(vl.plus, vr.plus)
    outSL[fIdx] = sL; outSR[fIdx] = sR
    hllFlux(this.riemann, sL, sR, this.uL, this.uR, this.fL, this.fR, sg, outFlux, fIdx * NV)
  }

  private computeRhs(
    q: Float64Array[],
    phi1: Float64Array,
    phi2: Float64Array,
    phi3: Float64Array,
    outQ: Float64Array[],
    outP1: Float64Array,
    outP2: Float64Array,
    outP3: Float64Array,
    stageTime: number,
    dt: number,
  ): void {
    const {n1, n2, n3, nx2, nx3} = this
    const [dx1, dx2, dx3] = this.dx
    if (this.divergenceControl !== 'none') {
      this.gridOps.fillGhostFaces(phi1, phi2, phi3)
      this.gridOps.syncCellBFromFaces(phi1, phi2, phi3, q)
    }
    this.recoverAll(q, false)
    this.gridOps.fillGhostPrimitives()

    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    // 1. x1-face fluxes
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = this.f1Idx(i, j, k)
          this.computeFaceFlux(0, i - 1, j, k, i, j, k, s1, this.f1Met, fIdx, phi1[fIdx]!, this.f1Flux, this.f1SL, this.f1SR)
        }
      }
    }
    // 2. x2-face fluxes
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = this.f2Idx(i, j, k)
          this.computeFaceFlux(1, i, j - 1, k, i, j, k, s2, this.f2Met, fIdx, phi2[fIdx]!, this.f2Flux, this.f2SL, this.f2SR)
        }
      }
    }
    // 3. x3-face fluxes
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const fIdx = this.f3Idx(i, j, k)
          this.computeFaceFlux(2, i, j, k - 1, i, j, k, s3, this.f3Met, fIdx, phi3[fIdx]!, this.f3Flux, this.f3SL, this.f3SR)
        }
      }
    }

    // 4. Constrained transport edge EMFs
    if (this.divergenceControl === 'uct') {
      this.gridOps.computeUctEmfs(phi1, phi2, phi3)
    } else if (this.divergenceControl === 'flux-ct') {
      this.gridOps.computeFluxCtEmfs()
    }

    if (this.divergenceControl !== 'none') {
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f1Idx(i, j, k)
            outP1[f] =
              -(this.emf3[this.idx(i, j + 1, k)]! - this.emf3[this.idx(i, j, k)]!) / dx2
              + (this.emf2[this.idx(i, j, k + 1)]! - this.emf2[this.idx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f2Idx(i, j, k)
            outP2[f] =
              (this.emf3[this.idx(i + 1, j, k)]! - this.emf3[this.idx(i, j, k)]!) / dx1
              - (this.emf1[this.idx(i, j, k + 1)]! - this.emf1[this.idx(i, j, k)]!) / dx3
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            const f = this.f3Idx(i, j, k)
            outP3[f] =
              -(this.emf2[this.idx(i + 1, j, k)]! - this.emf2[this.idx(i, j, k)]!) / dx1
              + (this.emf1[this.idx(i, j + 1, k)]! - this.emf1[this.idx(i, j, k)]!) / dx2
          }
        }
      }
    }

    // 5. Interior cell updates, multi-D CFL rate, geometric + external sources, and exact boundary budget.
    this.stageBoundary.fill(0)
    this.stageGeomSource.fill(0)
    this.stageExtSource.fill(0)
    let maxRate = 0

    const nUpdate = this.divergenceControl === 'none' ? NV : NQ
    const g = this.gScratch[0]!, w = this.work[0]!, pc = this.pc, cc = this.cc
    const ext = this.externalSource, dV = this.dV, area1 = dx2 * dx3, area2 = dx1 * dx3, area3 = dx1 * dx2

    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const c = this.idx(i, j, k)
          const f1L = this.f1Idx(i, j, k), f1R = this.f1Idx(i + 1, j, k)
          const f2L = this.f2Idx(i, j, k), f2R = this.f2Idx(i, j + 1, k)
          const f3L = this.f3Idx(i, j, k), f3R = this.f3Idx(i, j, k + 1)

          const sp1 = Math.max(Math.abs(this.f1SL[f1L]!), Math.abs(this.f1SR[f1L]!), Math.abs(this.f1SL[f1R]!), Math.abs(this.f1SR[f1R]!))
          const sp2 = Math.max(Math.abs(this.f2SL[f2L]!), Math.abs(this.f2SR[f2L]!), Math.abs(this.f2SL[f2R]!), Math.abs(this.f2SR[f2R]!))
          const sp3 = Math.max(Math.abs(this.f3SL[f3L]!), Math.abs(this.f3SR[f3L]!), Math.abs(this.f3SL[f3R]!), Math.abs(this.f3SR[f3R]!))
          maxRate = Math.max(maxRate, sp1 / dx1 + sp2 / dx2 + sp3 / dx3)

          const b1L = f1L * NV, b1R = f1R * NV, b2L = f2L * NV, b2R = f2R * NV, b3L = f3L * NV, b3R = f3R * NV
          for (let m = 0; m < nUpdate; m++) {
            outQ[m]![c] =
              -(this.f1Flux[b1R + m]! - this.f1Flux[b1L + m]!) / dx1
              - (this.f2Flux[b2R + m]! - this.f2Flux[b2L + m]!) / dx2
              - (this.f3Flux[b3R + m]! - this.f3Flux[b3L + m]!) / dx3
          }

          if (i === NG) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! -= this.f1Flux[b1L + m]! * area1
          if (i === NG + n1 - 1) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! += this.f1Flux[b1R + m]! * area1
          if (j === NG) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! -= this.f2Flux[b2L + m]! * area2
          if (j === NG + n2 - 1) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! += this.f2Flux[b2R + m]! * area2
          if (k === NG) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! -= this.f3Flux[b3L + m]! * area3
          if (k === NG + n3 - 1) for (let m = 0; m < nUpdate; m++) this.stageBoundary[m]! += this.f3Flux[b3R + m]! * area3

          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          readDerivs(this.cellDerivs, c * DERIV_STRIDE, g)
          const sg = this.cellMet[c * METRIC_STRIDE + 10]!
          pc.rho = this.P[0]![c]!; pc.p = this.P[1]![c]!
          pc.v1 = this.P[2]![c]!; pc.v2 = this.P[3]![c]!; pc.v3 = this.P[4]![c]!
          pc.b1 = this.P[5]![c]!; pc.b2 = this.P[6]![c]!; pc.b3 = this.P[7]![c]!
          if (!evaluateKerrFluid(pc, g, this.eos, w)) {
            throw new KerrFluidError('invalid-state', `Invalid cell state at (${i - NG}, ${j - NG}, ${k - NG})`)
          }
          sourceFromWork3D(w, g, this.src3)
          for (let a = 0; a < 3; a++) {
            const sgSrc = sg * this.src3[a]!
            outQ[1 + a]![c]! += sgSrc
            this.stageGeomSource[1 + a]! += sgSrc * dV
          }

          if (ext) {
            cc.D = q[0]![c]! / sg; cc.s1 = q[1]![c]! / sg; cc.s2 = q[2]![c]! / sg; cc.s3 = q[3]![c]! / sg
            cc.e = q[4]![c]! / sg; cc.b1 = q[5]![c]! / sg; cc.b2 = q[6]![c]! / sg; cc.b3 = q[7]![c]! / sg
            this.radCell[0] = i - NG; this.radCell[1] = j - NG; this.radCell[2] = k - NG
            this.radCoord[0] = this.x1c[i]!; this.radCoord[1] = this.x2c[j]!; this.radCoord[2] = this.x3c[k]!
            this.radForce.gt = 0; this.radForce.gx1 = 0; this.radForce.gx2 = 0; this.radForce.gx3 = 0
            ext({
              time: this.time,
              stageTime,
              dt,
              cell: this.radCell,
              coordinates: this.radCoord,
              primitive: pc,
              conserved: cc,
              metric: g,
            }, this.radForce)
            if (
              !Number.isFinite(this.radForce.gt)
              || !Number.isFinite(this.radForce.gx1)
              || !Number.isFinite(this.radForce.gx2)
              || !Number.isFinite(this.radForce.gx3)
            ) {
              throw new KerrFluidError('invalid-input', 'External radiation source returned a non-finite 4-force')
            }
            const ev = covariantForceToEvolvedSource(this.radForce, g)
            const r1 = sg * ev.s1, r2 = sg * ev.s2, r3 = sg * ev.s3, re = sg * ev.energy
            outQ[1]![c]! += r1; outQ[2]![c]! += r2; outQ[3]![c]! += r3; outQ[4]![c]! += re
            this.stageExtSource[1]! += r1 * dV
            this.stageExtSource[2]! += r2 * dV
            this.stageExtSource[3]! += r3 * dV
            this.stageExtSource[4]! += re * dV
          }
        }
      }
    }

    // Boundary flux of staggered cell-averaged √γ B^d from edge EMFs.
    if (this.divergenceControl !== 'none') {
      this.gridOps.accumulateMagneticBoundaryBudget()
    }
    this.stageMaxCourantRate = maxRate
  }

  /** Maximum multi-dimensional inverse timestep rate max_cell (Σ_d s_d / Δx^d) at cell centres. */
  maxSignalSpeed(): number {
    if (this.divergenceControl !== 'none') this.gridOps.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
    this.recoverAll(this.Q, false)
    const w = this.work[0]!, g = this.gScratch[0]!, p = this.pc
    const [dx1, dx2, dx3] = this.dx
    let maxRate = 0
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          const c = this.idx(i, j, k)
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          p.rho = this.P[0]![c]!; p.p = this.P[1]![c]!
          p.v1 = this.P[2]![c]!; p.v2 = this.P[3]![c]!; p.v3 = this.P[4]![c]!
          p.b1 = this.P[5]![c]!; p.b2 = this.P[6]![c]!; p.b3 = this.P[7]![c]!
          if (!evaluateKerrFluid(p, g, this.eos, w)) continue
          const v1 = wavespeedsFromWork3D(w, g, this.eos, p.p, 0)
          const v2 = wavespeedsFromWork3D(w, g, this.eos, p.p, 1)
          const v3 = wavespeedsFromWork3D(w, g, this.eos, p.p, 2)
          const rate =
            Math.max(Math.abs(v1.minus), Math.abs(v1.plus)) / dx1
            + Math.max(Math.abs(v2.minus), Math.abs(v2.plus)) / dx2
            + Math.max(Math.abs(v3.minus), Math.abs(v3.plus)) / dx3
          if (rate > maxRate) maxRate = rate
        }
      }
    }
    return maxRate
  }

  /** Largest stable step under the multi-dimensional unsplit CFL bound: cfl / max_cell(Σ_d s_d / Δx^d). */
  stableStep(): number {
    const rate = this.maxSignalSpeed()
    return rate > 0 ? this.cfl / rate : Infinity
  }

  private refreshPrimitives(): void {
    try {
      if (this.divergenceControl !== 'none') this.gridOps.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
      this.recoverAll(this.Q, false)
    } catch { /* committed state recovered previously */ }
  }

  /** Advance one SSP-RK step of size `dt`. Throws before mutating committed state on CFL violation or recovery failure. */
  step(dt = this.stableStep(), exchange?: (
    state: KerrFluidConserved, i: number, j: number, k: number,
  ) => Pick<KerrFluidConserved, 's1' | 's2' | 's3' | 'e'>): number {
    if (!(Number.isFinite(dt) && dt > 0)) {
      throw new KerrFluidError('invalid-input', 'dt must be positive and finite')
    }
    const {n1, n2, n3} = this
    const weights = this.integrator === 'euler' ? [1] : this.integrator === 'rk2' ? [0.5, 0.5] : [1 / 6, 1 / 6, 2 / 3]
    const bnd = new Float64Array(NV), gSrc = new Float64Array(NQ), eSrc = new Float64Array(NQ)
    const nUpdate = this.divergenceControl === 'none' ? NV : NQ

    const accumulate = (wgt: number) => {
      const cNum = this.stageMaxCourantRate * dt
      if (cNum > 1) {
        throw new KerrFluidError('cfl-violation', `Multi-dimensional Courant number ${cNum} exceeds 1`, {courant: cNum})
      }
      this.courant = Math.max(this.courant, cNum)
      for (let m = 0; m < NV; m++) bnd[m]! += wgt * dt * this.stageBoundary[m]!
      for (let m = 0; m < NQ; m++) {
        gSrc[m]! += wgt * dt * this.stageGeomSource[m]!
        eSrc[m]! += wgt * dt * this.stageExtSource[m]!
      }
    }

    const axpyQ = (dst: Float64Array[], terms: [number, Float64Array[]][]) => {
      for (let m = 0; m < nUpdate; m++) {
        const d = dst[m]!, q0 = this.Q[m]!
        for (let i = NG; i < NG + n1; i++) {
          for (let j = NG; j < NG + n2; j++) {
            for (let k = NG; k < NG + n3; k++) {
              const c = this.idx(i, j, k)
              let v = q0[c]!
              for (const [coef, arr] of terms) v += coef * dt * arr[m]![c]!
              d[c] = v
            }
          }
        }
      }
    }

    const axpyPhi = (
      dst1: Float64Array, dst2: Float64Array, dst3: Float64Array,
      terms: [number, number][],
    ) => {
      if (this.divergenceControl === 'none') return
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f1Idx(i, j, k)
            let v = this.Phi1[f]!
            for (const [coef, rIdx] of terms) v += coef * dt * this.rhsP1[rIdx]![f]!
            dst1[f] = v
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = NG; k < NG + n3; k++) {
            const f = this.f2Idx(i, j, k)
            let v = this.Phi2[f]!
            for (const [coef, rIdx] of terms) v += coef * dt * this.rhsP2[rIdx]![f]!
            dst2[f] = v
          }
        }
      }
      for (let i = NG; i < NG + n1; i++) {
        for (let j = NG; j < NG + n2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            const f = this.f3Idx(i, j, k)
            let v = this.Phi3[f]!
            for (const [coef, rIdx] of terms) v += coef * dt * this.rhsP3[rIdx]![f]!
            dst3[f] = v
          }
        }
      }
    }

    const savedCourant = this.courant
    // Inverting conserved variables again can round the initial pressure
    // differently. Preserve exact primitives for rejected coupled sweeps.
    if (exchange) {
      this.exchangeBackup ??= this.P.map(field => new Float64Array(field.length))
      this.P.forEach((field,m) => this.exchangeBackup![m]!.set(field))
    }
    const restore = () => {
      if (exchange) this.P.forEach((field,m) => field.set(this.exchangeBackup![m]!))
      else this.refreshPrimitives()
    }
    this.courant = 0
    try {
      this.computeRhs(
        this.Q, this.Phi1, this.Phi2, this.Phi3,
        this.rhsQ[0]!, this.rhsP1[0]!, this.rhsP2[0]!, this.rhsP3[0]!,
        this.time, dt,
      )
      accumulate(weights[0]!)
      if (weights.length > 1) {
        axpyQ(this.stage1Q, [[1, this.rhsQ[0]!]])
        axpyPhi(this.stage1P1, this.stage1P2, this.stage1P3, [[1, 0]])
        this.computeRhs(
          this.stage1Q, this.stage1P1, this.stage1P2, this.stage1P3,
          this.rhsQ[1]!, this.rhsP1[1]!, this.rhsP2[1]!, this.rhsP3[1]!,
          this.time + dt, dt,
        )
        accumulate(weights[1]!)
        if (weights.length > 2) {
          axpyQ(this.stage2Q, [[0.25, this.rhsQ[0]!], [0.25, this.rhsQ[1]!]])
          axpyPhi(this.stage2P1, this.stage2P2, this.stage2P3, [[0.25, 0], [0.25, 1]])
          this.computeRhs(
            this.stage2Q, this.stage2P1, this.stage2P2, this.stage2P3,
            this.rhsQ[2]!, this.rhsP1[2]!, this.rhsP2[2]!, this.rhsP3[2]!,
            this.time + 0.5 * dt, dt,
          )
          accumulate(weights[2]!)
        }
      }
    } catch (error) {
      this.courant = savedCourant
      restore()
      throw error
    }

    const qTerms: [number, Float64Array[]][] = weights.length === 1
      ? [[1, this.rhsQ[0]!]]
      : weights.length === 2
        ? [[0.5, this.rhsQ[0]!], [0.5, this.rhsQ[1]!]]
        : [[1 / 6, this.rhsQ[0]!], [1 / 6, this.rhsQ[1]!], [2 / 3, this.rhsQ[2]!]]
    const pTerms: [number, number][] = weights.length === 1
      ? [[1, 0]]
      : weights.length === 2
        ? [[0.5, 0], [0.5, 1]]
        : [[1 / 6, 0], [1 / 6, 1], [2 / 3, 2]]

    const floorSnapshot = {
      floorChange: this.floorChange.slice(),
      floorCells: this.floorCells,
      failures: this.recoveryFailures,
      iterations: this.maxIterations,
    }
    for (let m = 0; m < NV; m++) this.backupQ[m]!.set(this.Q[m]!)
    if (this.divergenceControl !== 'none') {
      this.backupP1.set(this.Phi1); this.backupP2.set(this.Phi2); this.backupP3.set(this.Phi3)
    }

    axpyQ(this.Q, qTerms)
    axpyPhi(this.Phi1, this.Phi2, this.Phi3, pTerms)
    if (this.divergenceControl !== 'none') this.gridOps.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)

    try {
      this.recoverAll(this.Q, true)
      // Split source updates participate in the same rollback as the transport
      // step. Never overwrite the baryon density or constrained magnetic flux.
      if (exchange) {
        for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) for (let k = 0; k < n3; k++) {
          const c = this.idx(i + NG, j + NG, k + NG)
          const sg = this.cellMet[c * METRIC_STRIDE + 10]!
          const next = exchange(this.conserved(i,j,k), i,j,k)
          const values = [next.s1, next.s2, next.s3, next.e]
          for (let m = 1; m < NQ; m++) {
            const updated = sg * values[m-1]!
            if (!Number.isFinite(updated)) throw new KerrFluidError('invalid-input', 'Non-finite exchange')
            eSrc[m]! += (updated - this.Q[m]![c]!) * this.dV
            this.Q[m]![c] = updated
          }
        }
        this.recoverAll(this.Q, true)
      }
    } catch (error) {
      for (let m = 0; m < NV; m++) this.Q[m]!.set(this.backupQ[m]!)
      if (this.divergenceControl !== 'none') {
        this.Phi1.set(this.backupP1); this.Phi2.set(this.backupP2); this.Phi3.set(this.backupP3)
      }
      this.floorChange = floorSnapshot.floorChange
      this.floorCells = floorSnapshot.floorCells
      this.recoveryFailures = floorSnapshot.failures
      this.maxIterations = floorSnapshot.iterations
      this.courant = savedCourant
      restore()
      throw error
    }

    for (let m = 0; m < NV; m++) this.boundaryNet[m]! += bnd[m]!
    for (let m = 0; m < NQ; m++) {
      this.geomSourceIntegral[m]! += gSrc[m]!
      this.extSourceIntegral[m]! += eSrc[m]!
    }
    this.time += dt
    this.steps++
    this.lastDt = dt
    return dt
  }

  /** Advance to `tEnd` using CFL-limited steps. */
  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 100_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) {
      throw new KerrFluidError('invalid-input', 'tEnd must be finite and not before the current time')
    }
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) {
        throw new KerrFluidError('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      }
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  /** Discrete divergence ∇·(√γ B) at interior cell (i, j, k). */
  cellDivergenceB(i: number, j: number, k: number): number {
    this.assertInterior(i, j, k)
    return this.gridOps.cellDivergenceB(i, j, k)
  }

  diagnostics(): KerrFluidDiagnostics {
    const t = this.gridOps.totalsArray(true), residual: number[] = []
    const system = this.gridOps.norms[0]! + this.gridOps.norms[4]!
    for (let m = 0; m < NV; m++) {
      const gSrc = m < NQ ? this.geomSourceIntegral[m]! : 0
      const eSrc = m < NQ ? this.extSourceIntegral[m]! : 0
      const expected = this.initialTotals[m]! - this.boundaryNet[m]! + gSrc + eSrc + this.floorChange[m]!
      // Momentum equations carry O(p) ~ O(system) pressure fluxes along every 3D axis even when net momentum is near zero.
      const sysFloor = (m >= 1 && m <= 3 ? 1e-3 : 1e-13) * system
      const scale = Math.max(
        this.gridOps.norms[m]!,
        Math.abs(this.initialTotals[m]!),
        Math.abs(this.boundaryNet[m]!),
        Math.abs(gSrc),
        Math.abs(eSrc),
        sysFloor,
        Number.MIN_VALUE,
      )
      residual.push((t[m]! - expected) / scale)
    }

    const w = this.work[0]!, g = this.gScratch[0]!, p = this.pc
    let minRho = Infinity, minP = Infinity, maxW = 1, maxSigma = 0, maxDiv = 0, sumDiv2 = 0
    const count = this.n1 * this.n2 * this.n3
    for (let i = 0; i < this.n1; i++) {
      for (let j = 0; j < this.n2; j++) {
        for (let k = 0; k < this.n3; k++) {
          const c = this.idx(i + NG, j + NG, k + NG)
          readMetric(this.cellMet, c * METRIC_STRIDE, g)
          p.rho = this.P[0]![c]!; p.p = this.P[1]![c]!
          p.v1 = this.P[2]![c]!; p.v2 = this.P[3]![c]!; p.v3 = this.P[4]![c]!
          p.b1 = this.P[5]![c]!; p.b2 = this.P[6]![c]!; p.b3 = this.P[7]![c]!
          minRho = Math.min(minRho, p.rho)
          minP = Math.min(minP, p.p)
          if (evaluateKerrFluid(p, g, this.eos, w)) {
            maxW = Math.max(maxW, w.W)
            maxSigma = Math.max(maxSigma, w.b2 / w.rhoh)
          }
          const div = this.cellDivergenceB(i, j, k)
          const absDiv = Math.abs(div)
          if (absDiv > maxDiv) maxDiv = absDiv
          sumDiv2 += div * div
        }
      }
    }

    return {
      time: this.time,
      steps: this.steps,
      lastDt: this.lastDt,
      totals: {
        mass: t[0]!,
        momentum1: t[1]!,
        momentum2: t[2]!,
        momentum3: t[3]!,
        energy: t[4]!,
        fluxB1: t[5]!,
        fluxB2: t[6]!,
        fluxB3: t[7]!,
      },
      budgetResidual: residual,
      radiationTotals: {
        energy: this.extSourceIntegral[4]!,
        momentum1: this.extSourceIntegral[1]!,
        momentum2: this.extSourceIntegral[2]!,
        momentum3: this.extSourceIntegral[3]!,
      },
      minDensity: minRho,
      minPressure: minP,
      maxLorentz: maxW,
      maxMagnetization: maxSigma,
      courant: this.courant,
      maxDivergenceB: maxDiv,
      l2DivergenceB: Math.sqrt(sumDiv2 / count),
      floorCells: this.floorCells,
      recoveryFailures: this.recoveryFailures,
      maxRecoveryIterations: this.maxIterations,
    }
  }

  /** Conserved variables per unit proper volume of a primitive at interior cell (i, j, k). */
  conservedOf(prim: Readonly<KerrFluidPrimitive>, i: number, j: number, k: number): KerrFluidConserved {
    this.assertInterior(i, j, k)
    const c = this.idx(i + NG, j + NG, k + NG), g = this.gScratch[0]!
    readMetric(this.cellMet, c * METRIC_STRIDE, g)
    return primitiveToConserved3D(prim, g, this.eos)
  }
}
