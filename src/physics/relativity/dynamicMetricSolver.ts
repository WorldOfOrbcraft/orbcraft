// 3D finite-volume conservative ideal GRMHD and coupled grey M1 radiation-GRMHD solvers
// on prescribed time-dependent 3+1 metrics and interpolated BSSN-W slices.
//
// Evolves densitized conserved variables √γ (D, S_1, S_2, S_3, e, B^1, B^2, B^3) with
// UCT/Flux-CT constrained transport, SSP-RK1/2/3 time integration, stage-time metric sampling,
// spatial geometric momentum sources (α/2) T^{μν} ∂_j g_{μν}, and time-dependent metric work
// −(α/2) T^{μν} ∂_t g_{μν}.

import {sqrtGamma3D} from './kerrFluidMetric'
import {
  covariantForceToEvolvedSource,
  evaluateKerrFluid,
  KerrFluidWork,
  packConserved3D,
  packFlux3D,
  primitiveToConserved3D,
  recoverPrimitive3DInto,
  sourceFromWork3D,
  wavespeedsFromWork3D,
  type KerrFluidConserved,
  type KerrFluidCovariantForce,
  type KerrFluidEos,
  type KerrFluidPrimitive,
} from './kerrFluidPhysics'
import type {
  KerrFluidAxisBoundary,
  KerrFluidBoundary,
  KerrFluidDiagnostics,
  KerrFluidDivergenceControl,
  KerrFluidFieldName,
  KerrFluidPrimitiveInput,
} from './kerrFluidSolver'
import {kerrRadiationConserved, kerrRadiationFrame} from './kerrRadiationFrame'
import {coupleKerrRadiationSource} from './kerrRadiationSource'
import type {RadM1Closure, RadM1Conserved, RadM1ImplicitOptions, RadM1Moments, RadM1ThermalModel} from './radM1Types'
import {projectKerrFluidRadiationMatter} from './spacetimeMatter'
import {evaluateDynamicKerrRadiation, fluidTimeMetricWork3D} from './dynamicMetricPhysics'
import {
  DynamicMetricError,
  createDynamicMetricSample,
  isValidDynamicMetricSample,
  type DynamicMetricProvider,
  type DynamicMetricSample,
} from './dynamicMetricTypes'

const NV = 8
const NQ = 5
const NG = 2
const METRIC_STRIDE = 11 // alpha, beta1..3, g11..g33, sqrtGamma
const DERIV_STRIDE = 40 // dAlpha(3) + dBeta(9) + dGamma(18) + dtAlpha(1) + dtBeta(3) + dtG(6)

const makeArrays = (count: number, len: number) => Array.from({length: count}, () => new Float64Array(len))

function slopeOf(mode: 'constant' | 'minmod' | 'mc', vm: number, v0: number, vp: number): number {
  if (mode === 'constant') return 0
  const dl = v0 - vm, dr = vp - v0
  if (dl * dr <= 0) return 0
  if (mode === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
  const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
  return dl > 0 ? m : -m
}

function writeMetric(dst: Float64Array, base: number, g: Readonly<DynamicMetricSample>, sg: number): void {
  dst[base] = g.alpha
  dst[base + 1] = g.beta1; dst[base + 2] = g.beta2; dst[base + 3] = g.beta3
  dst[base + 4] = g.g11; dst[base + 5] = g.g12; dst[base + 6] = g.g13
  dst[base + 7] = g.g22; dst[base + 8] = g.g23; dst[base + 9] = g.g33
  dst[base + 10] = sg
}

function readMetric(src: Float64Array, base: number, out: DynamicMetricSample): void {
  out.alpha = src[base]!
  out.beta1 = src[base + 1]!; out.beta2 = src[base + 2]!; out.beta3 = src[base + 3]!
  out.g11 = src[base + 4]!; out.g12 = src[base + 5]!; out.g13 = src[base + 6]!
  out.g22 = src[base + 7]!; out.g23 = src[base + 8]!; out.g33 = src[base + 9]!
}

function writeDerivs(dst: Float64Array, base: number, g: Readonly<DynamicMetricSample>): void {
  dst.set(g.dAlpha, base)
  dst.set(g.dBeta, base + 3)
  dst.set(g.dGamma, base + 12)
  dst[base + 30] = g.dtAlpha
  dst[base + 31] = g.dtBeta1; dst[base + 32] = g.dtBeta2; dst[base + 33] = g.dtBeta3
  dst[base + 34] = g.dtG11; dst[base + 35] = g.dtG12; dst[base + 36] = g.dtG13
  dst[base + 37] = g.dtG22; dst[base + 38] = g.dtG23; dst[base + 39] = g.dtG33
}

function readDerivs(src: Float64Array, base: number, out: DynamicMetricSample): void {
  for (let i = 0; i < 3; i++) out.dAlpha[i] = src[base + i]!
  for (let i = 0; i < 9; i++) out.dBeta[i] = src[base + 3 + i]!
  for (let i = 0; i < 18; i++) out.dGamma[i] = src[base + 12 + i]!
  out.dtAlpha = src[base + 30]!
  out.dtBeta1 = src[base + 31]!; out.dtBeta2 = src[base + 32]!; out.dtBeta3 = src[base + 33]!
  out.dtG11 = src[base + 34]!; out.dtG12 = src[base + 35]!; out.dtG13 = src[base + 36]!
  out.dtG22 = src[base + 37]!; out.dtG23 = src[base + 38]!; out.dtG33 = src[base + 39]!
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

export interface DynamicFluidExternalContext {
  readonly time: number
  readonly stageTime: number
  readonly dt: number
  readonly cell: readonly [number, number, number]
  readonly coordinates: readonly [number, number, number]
  readonly primitive: Readonly<KerrFluidPrimitive>
  readonly conserved: Readonly<KerrFluidConserved>
  readonly metric: Readonly<DynamicMetricSample>
}

export type DynamicFluidExternalSource = (
  ctx: DynamicFluidExternalContext,
  out: KerrFluidCovariantForce,
) => void

export interface DynamicMetricGrmhd3DOptions {
  metric: DynamicMetricProvider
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
  divergenceControl?: KerrFluidDivergenceControl
  cfl?: number
  floors?: {density: number; pressure: number}
  externalSource?: DynamicFluidExternalSource
  initialTime?: number
}

export interface DynamicMetricGrmhdDiagnostics extends KerrFluidDiagnostics {
  /** Integrated time-dependent metric work ∫ √γ (−α/2 T^{μν} ∂_t g_{μν}) dV dt added to Killing energy. */
  metricWorkEnergy: number
}

/**
 * Capability 8: Conservative 3D finite-volume ideal GRMHD solver on prescribed dynamic
 * 3+1 slices (`DynamicMetricProvider`). Samples metric values, spatial derivatives and
 * time derivatives at every RK stage, evolves densitized conserved variables with UCT/Flux-CT,
 * and integrates time-dependent metric work into Killing energy `e`.
 */
export class DynamicMetricGrmhd3D {
  readonly metric: DynamicMetricProvider
  readonly cells: readonly [number, number, number]
  readonly dx: readonly [number, number, number]
  readonly dV: number
  readonly eos: KerrFluidEos
  readonly domain: {x1: [number, number]; x2: [number, number]; x3: [number, number]}
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: 'constant' | 'minmod' | 'mc'
  readonly integrator: 'euler' | 'rk2' | 'rk3'
  readonly divergenceControl: KerrFluidDivergenceControl
  readonly cfl: number
  readonly floors?: {density: number; pressure: number}
  readonly initialTime: number
  externalSource?: DynamicFluidExternalSource
  time: number
  steps = 0

  private readonly n1: number
  private readonly n2: number
  private readonly n3: number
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
  private sampledTime = NaN

  private Q: Float64Array[]
  private readonly P: Float64Array[]
  private exchangeBackup?: Float64Array[]
  private Phi1: Float64Array
  private Phi2: Float64Array
  private Phi3: Float64Array

  private readonly vc1: Float64Array
  private readonly vc2: Float64Array
  private readonly vc3: Float64Array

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

  private readonly f1Flux: Float64Array
  private readonly f2Flux: Float64Array
  private readonly f3Flux: Float64Array
  private readonly f1SL: Float64Array
  private readonly f1SR: Float64Array
  private readonly f2SL: Float64Array
  private readonly f2SR: Float64Array
  private readonly f3SL: Float64Array
  private readonly f3SR: Float64Array

  private readonly emf1: Float64Array
  private readonly emf2: Float64Array
  private readonly emf3: Float64Array

  private readonly bcs: [
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
    {low: KerrFluidBoundary; high: KerrFluidBoundary},
  ]

  private readonly work = [new KerrFluidWork(), new KerrFluidWork()]
  private readonly gScratch = [createDynamicMetricSample(), createDynamicMetricSample()]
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
  private stageMetricWork = 0

  private initialTotals: Float64Array = new Float64Array(NV)
  private readonly boundaryNet = new Float64Array(NV)
  private readonly geomSourceIntegral = new Float64Array(NQ)
  private readonly extSourceIntegral = new Float64Array(NQ)
  private metricWorkIntegral = 0
  private floorChange: Float64Array = new Float64Array(NV)

  private floorCells = 0
  private recoveryFailures = 0
  private maxIterations = 0
  private lastDt = 0
  private courant = 0

  constructor(o: DynamicMetricGrmhd3DOptions) {
    const [n1, n2, n3] = o.cells
    if (
      !(Number.isInteger(n1) && Number.isInteger(n2) && Number.isInteger(n3)
        && n1 >= 4 && n2 >= 4 && n3 >= 4 && n1 * n2 * n3 <= (1 << 22))
    ) {
      throw new DynamicMetricError('invalid-input', 'Each axis needs an integer cell count ≥ 4 and total interior cells ≤ 4194304')
    }
    const {x1, x2, x3} = o.domain
    for (const [name, [lo, hi]] of [['x1', x1], ['x2', x2], ['x3', x3]] as const) {
      if (!(Number.isFinite(lo) && Number.isFinite(hi) && hi > lo)) {
        throw new DynamicMetricError('invalid-input', `Domain ${name} must satisfy finite min < max`, {min: lo, max: hi})
      }
    }
    this.metric = o.metric
    this.eos = o.eos
    if (!(this.eos.gamma > 1 && this.eos.gamma <= 2)) {
      throw new DynamicMetricError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2')
    }
    this.initialTime = o.initialTime ?? 0
    if (!Number.isFinite(this.initialTime)) {
      throw new DynamicMetricError('invalid-input', 'initialTime must be finite')
    }
    this.time = this.initialTime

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
      throw new DynamicMetricError('invalid-input', 'Invalid cfl, Riemann solver, reconstruction, integrator or divergenceControl')
    }
    if (o.floors && !(o.floors.density > 0 && o.floors.pressure > 0)) {
      throw new DynamicMetricError('invalid-input', 'Floors must be positive')
    }
    this.floors = o.floors
    this.externalSource = o.externalSource

    const normAxis = (b?: KerrFluidAxisBoundary) => {
      const low = b?.low ?? {kind: 'outflow' as const}
      const high = b?.high ?? {kind: 'outflow' as const}
      if ((low.kind === 'periodic') !== (high.kind === 'periodic')) {
        throw new DynamicMetricError('invalid-input', 'Periodic boundaries must be set on both ends of an axis')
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

    const f1Len = (this.nx1 + 1) * this.nx2 * this.nx3
    const f2Len = this.nx1 * (this.nx2 + 1) * this.nx3
    const f3Len = this.nx1 * this.nx2 * (this.nx3 + 1)

    this.cellMet = new Float64Array(this.totalCells * METRIC_STRIDE)
    this.cellDerivs = new Float64Array(this.totalCells * DERIV_STRIDE)
    this.f1Met = new Float64Array(f1Len * METRIC_STRIDE)
    this.f2Met = new Float64Array(f2Len * METRIC_STRIDE)
    this.f3Met = new Float64Array(f3Len * METRIC_STRIDE)

    this.sampleGridMetricAt(this.initialTime, true)
    this.checkPeriodicMetrics(this.initialTime)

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
  }

  private idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * this.nx3 + k }
  private f1Idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * this.nx3 + k }
  private f2Idx(i: number, j: number, k: number): number { return (i * (this.nx2 + 1) + j) * this.nx3 + k }
  private f3Idx(i: number, j: number, k: number): number { return (i * this.nx2 + j) * (this.nx3 + 1) + k }

  private sampleGridMetricAt(t: number, includeFaces: boolean): void {
    if (this.sampledTime === t && !includeFaces) return
    const g = this.gScratch[0]!
    const {n1, n2, n3, nx1, nx2, nx3} = this
    for (let i = 0; i < nx1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let k = 0; k < nx3; k++) {
          const c = this.idx(i, j, k)
          this.metric.sampleAt(t, this.x1c[i]!, this.x2c[j]!, this.x3c[k]!, g)
          if (!isValidDynamicMetricSample(g)) {
            throw new DynamicMetricError('invalid-metric', `Dynamic metric invalid at t=${t}, (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`, {
              t, x1: this.x1c[i]!, x2: this.x2c[j]!, x3: this.x3c[k]!,
            })
          }
          writeMetric(this.cellMet, c * METRIC_STRIDE, g, sqrtGamma3D(g))
          writeDerivs(this.cellDerivs, c * DERIV_STRIDE, g)
        }
      }
    }

    if (includeFaces) {
      const sampleFace = (dst: Float64Array, fIdx: number, px1: number, px2: number, px3: number) => {
        this.metric.sampleAt(t, px1, px2, px3, g)
        if (!isValidDynamicMetricSample(g)) {
          throw new DynamicMetricError('invalid-metric', `Dynamic metric invalid at face t=${t}, (${px1}, ${px2}, ${px3})`, {t, x1: px1, x2: px2, x3: px3})
        }
        writeMetric(dst, fIdx * METRIC_STRIDE, g, sqrtGamma3D(g))
      }
      for (let i = NG; i <= NG + n1; i++) {
        for (let j = 0; j < nx2; j++) {
          for (let k = 0; k < nx3; k++) {
            sampleFace(this.f1Met, this.f1Idx(i, j, k), this.x1f[i]!, this.x2c[j]!, this.x3c[k]!)
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let j = NG; j <= NG + n2; j++) {
          for (let k = 0; k < nx3; k++) {
            sampleFace(this.f2Met, this.f2Idx(i, j, k), this.x1c[i]!, this.x2f[j]!, this.x3c[k]!)
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let j = 0; j < nx2; j++) {
          for (let k = NG; k <= NG + n3; k++) {
            sampleFace(this.f3Met, this.f3Idx(i, j, k), this.x1c[i]!, this.x2c[j]!, this.x3f[k]!)
          }
        }
      }
    }
    this.sampledTime = t
  }

  private checkPeriodicMetrics(t: number): void {
    const [a, b] = [this.gScratch[0]!, this.gScratch[1]!]
    const keys = ['alpha', 'beta1', 'beta2', 'beta3', 'g11', 'g12', 'g13', 'g22', 'g23', 'g33'] as const
    const checkPair = (x1: number, x2: number, x3: number, y1: number, y2: number, y3: number) => {
      this.metric.sampleAt(t, x1, x2, x3, a)
      this.metric.sampleAt(t, y1, y2, y3, b)
      for (const key of keys) {
        if (Math.abs(a[key] - b[key]) > 1e-12 * (1 + Math.abs(b[key]))) {
          throw new DynamicMetricError('invalid-metric', 'Periodic boundaries require a periodic metric over the domain', {field: key})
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

  private assertInterior(i: number, j: number, k: number): void {
    if (
      !Number.isInteger(i) || !Number.isInteger(j) || !Number.isInteger(k)
      || i < 0 || i >= this.n1 || j < 0 || j >= this.n2 || k < 0 || k >= this.n3
    ) {
      throw new DynamicMetricError('invalid-input', `Cell (${i}, ${j}, ${k}) out of bounds`)
    }
  }

  coordinatesAt(i: number, j: number, k: number): [number, number, number] {
    this.assertInterior(i, j, k)
    return [this.x1c[i + NG]!, this.x2c[j + NG]!, this.x3c[k + NG]!]
  }

  /** Current-time dynamic metric sample at interior cell (i, j, k). */
  metricAt(i: number, j: number, k: number, out = createDynamicMetricSample()): DynamicMetricSample {
    this.assertInterior(i, j, k)
    this.sampleGridMetricAt(this.time, false)
    const c = this.idx(i + NG, j + NG, k + NG)
    readMetric(this.cellMet, c * METRIC_STRIDE, out)
    readDerivs(this.cellDerivs, c * DERIV_STRIDE, out)
    return out
  }

  sqrtGammaAt(i: number, j: number, k: number): number {
    this.assertInterior(i, j, k)
    this.sampleGridMetricAt(this.time, false)
    return this.cellMet[this.idx(i + NG, j + NG, k + NG) * METRIC_STRIDE + 10]!
  }

  /** Initialize fluid and magnetic fields at `initialTime` directly from `fn(x1, x2, x3)`. */
  initialize(fn: (x1: number, x2: number, x3: number) => KerrFluidPrimitiveInput): void {
    this.time = this.initialTime
    this.sampleGridMetricAt(this.time, true)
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
            throw new DynamicMetricError('invalid-state', `Invalid initial state at (${x1}, ${x2}, ${x3})`, {x1, x2, x3})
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
      this.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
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
            throw new DynamicMetricError('invalid-state', `Invalid initial state after face-averaged B at (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`)
          }
          packConserved3D(w, p, g, u)
          for (let m = 0; m < NQ; m++) this.Q[m]![c] = sg * u[m]!
          this.P[5]![c] = p.b1; this.P[6]![c] = p.b2; this.P[7]![c] = p.b3
        }
      }
    }
  }

  /** Initialize fluid + magnetic field from edge vector potential √γ B^i = ε^{ijk} ∂_j A_k. */
  initializeWithVectorPotential(
    fluidFn: (x1: number, x2: number, x3: number) => Omit<KerrFluidPrimitiveInput, 'b1' | 'b2' | 'b3'>,
    vectorPotentialFn: (x1: number, x2: number, x3: number) => readonly [number, number, number],
  ): void {
    this.time = this.initialTime
    this.sampleGridMetricAt(this.time, true)
    const {n1, n2, n3} = this
    const [dx1, dx2, dx3] = this.dx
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

    this.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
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
            throw new DynamicMetricError('invalid-state', `Invalid initial state at (${this.x1c[i]}, ${this.x2c[j]}, ${this.x3c[k]})`)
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
    this.time = this.initialTime; this.steps = 0; this.lastDt = 0; this.courant = 0
    this.boundaryNet.fill(0); this.geomSourceIntegral.fill(0); this.extSourceIntegral.fill(0)
    this.metricWorkIntegral = 0; this.floorChange.fill(0)
    this.floorCells = 0; this.recoveryFailures = 0; this.maxIterations = 0
    this.initialTotals = this.totalsArray()
  }

  private syncCellBFromFaces(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array, q: Float64Array[]): void {
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          const c = this.idx(i, j, k)
          q[5]![c] = 0.5 * (phi1[this.f1Idx(i, j, k)]! + phi1[this.f1Idx(i + 1, j, k)]!)
          q[6]![c] = 0.5 * (phi2[this.f2Idx(i, j, k)]! + phi2[this.f2Idx(i, j + 1, k)]!)
          q[7]![c] = 0.5 * (phi3[this.f3Idx(i, j, k)]! + phi3[this.f3Idx(i, j, k + 1)]!)
        }
      }
    }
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
    this.sampleGridMetricAt(this.time, false)
    const c = this.idx(i + NG, j + NG, k + NG), sg = this.cellMet[c * METRIC_STRIDE + 10]!, q = this.Q
    return {
      D: q[0]![c]! / sg, s1: q[1]![c]! / sg, s2: q[2]![c]! / sg, s3: q[3]![c]! / sg,
      e: q[4]![c]! / sg, b1: q[5]![c]! / sg, b2: q[6]![c]! / sg, b3: q[7]![c]! / sg,
    }
  }

  /** Copy of one interior scalar field in row-major order `(i * n2 + j) * n3 + k`. */
  field(name: KerrFluidFieldName): Float64Array {
    const names: KerrFluidFieldName[] = ['rho', 'p', 'v1', 'v2', 'v3', 'b1', 'b2', 'b3']
    const src = this.P[names.indexOf(name)]!
    const out = new Float64Array(this.n1 * this.n2 * this.n3)
    let p = 0
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          out[p++] = src[this.idx(i, j, k)]!
        }
      }
    }
    return out
  }

  private totalsArray(): Float64Array {
    const t = new Float64Array(NV)
    for (let m = 0; m < NV; m++) {
      const qm = this.Q[m]!
      let sum = 0
      for (let i = NG; i < NG + this.n1; i++) {
        for (let j = NG; j < NG + this.n2; j++) {
          for (let k = NG; k < NG + this.n3; k++) {
            sum += qm[this.idx(i, j, k)]!
          }
        }
      }
      t[m] = sum * this.dV
    }
    return t
  }

  private l1Norm(m: number): number {
    const qm = this.Q[m]!
    let sum = 0
    for (let i = NG; i < NG + this.n1; i++) {
      for (let j = NG; j < NG + this.n2; j++) {
        for (let k = NG; k < NG + this.n3; k++) {
          sum += Math.abs(qm[this.idx(i, j, k)]!)
        }
      }
    }
    return sum * this.dV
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
            prim.rho = f.density; prim.p = f.pressure
            prim.v1 = 0; prim.v2 = 0; prim.v3 = 0
            prim.b1 = u.b1; prim.b2 = u.b2; prim.b3 = u.b3
            changed = true
            if (commit) this.recoveryFailures++
          } else {
            throw new DynamicMetricError(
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
              throw new DynamicMetricError('invalid-state', 'Floored state is invalid', {i: i - NG, j: j - NG, k: k - NG})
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

  private fillGhostFaces(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {n1, n2, n3, nx1, nx2, nx3} = this
    const [b1, b2, b3] = this.bcs

    for (let j = NG; j < NG + n2; j++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + 1 + m
          if (b1.low.kind === 'periodic') {
            phi1[this.f1Idx(iLo, j, k)] = phi1[this.f1Idx(iLo + n1, j, k)]!
            phi1[this.f1Idx(iHi, j, k)] = phi1[this.f1Idx(iHi - n1, j, k)]!
          } else {
            if (b1.low.kind === 'fixed') {
              const s = b1.low.state(this.x1f[iLo]!, this.x2c[j]!, this.x3c[k]!)
              phi1[this.f1Idx(iLo, j, k)] = s.b1 !== undefined ? this.f1Met[this.f1Idx(NG, j, k) * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(NG, j, k)]!
            } else {
              phi1[this.f1Idx(iLo, j, k)] = b1.low.kind === 'reflecting' ? -phi1[this.f1Idx(2 * NG - iLo, j, k)]! : phi1[this.f1Idx(NG, j, k)]!
            }
            if (b1.high.kind === 'fixed') {
              const s = b1.high.state(this.x1f[iHi]!, this.x2c[j]!, this.x3c[k]!)
              phi1[this.f1Idx(iHi, j, k)] = s.b1 !== undefined ? this.f1Met[this.f1Idx(NG + n1, j, k) * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(NG + n1, j, k)]!
            } else {
              phi1[this.f1Idx(iHi, j, k)] = b1.high.kind === 'reflecting' ? -phi1[this.f1Idx(2 * (NG + n1) - iHi, j, k)]! : phi1[this.f1Idx(NG + n1, j, k)]!
            }
          }
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + 1 + m
          if (b2.low.kind === 'periodic') {
            phi2[this.f2Idx(i, jLo, k)] = phi2[this.f2Idx(i, jLo + n2, k)]!
            phi2[this.f2Idx(i, jHi, k)] = phi2[this.f2Idx(i, jHi - n2, k)]!
          } else {
            if (b2.low.kind === 'fixed') {
              const s = b2.low.state(this.x1c[i]!, this.x2f[jLo]!, this.x3c[k]!)
              phi2[this.f2Idx(i, jLo, k)] = s.b2 !== undefined ? this.f2Met[this.f2Idx(i, NG, k) * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(i, NG, k)]!
            } else {
              phi2[this.f2Idx(i, jLo, k)] = b2.low.kind === 'reflecting' ? -phi2[this.f2Idx(i, 2 * NG - jLo, k)]! : phi2[this.f2Idx(i, NG, k)]!
            }
            if (b2.high.kind === 'fixed') {
              const s = b2.high.state(this.x1c[i]!, this.x2f[jHi]!, this.x3c[k]!)
              phi2[this.f2Idx(i, jHi, k)] = s.b2 !== undefined ? this.f2Met[this.f2Idx(i, NG + n2, k) * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(i, NG + n2, k)]!
            } else {
              phi2[this.f2Idx(i, jHi, k)] = b2.high.kind === 'reflecting' ? -phi2[this.f2Idx(i, 2 * (NG + n2) - jHi, k)]! : phi2[this.f2Idx(i, NG + n2, k)]!
            }
          }
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + 1 + m
          if (b3.low.kind === 'periodic') {
            phi3[this.f3Idx(i, j, kLo)] = phi3[this.f3Idx(i, j, kLo + n3)]!
            phi3[this.f3Idx(i, j, kHi)] = phi3[this.f3Idx(i, j, kHi - n3)]!
          } else {
            if (b3.low.kind === 'fixed') {
              const s = b3.low.state(this.x1c[i]!, this.x2c[j]!, this.x3f[kLo]!)
              phi3[this.f3Idx(i, j, kLo)] = s.b3 !== undefined ? this.f3Met[this.f3Idx(i, j, NG) * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(i, j, NG)]!
            } else {
              phi3[this.f3Idx(i, j, kLo)] = b3.low.kind === 'reflecting' ? -phi3[this.f3Idx(i, j, 2 * NG - kLo)]! : phi3[this.f3Idx(i, j, NG)]!
            }
            if (b3.high.kind === 'fixed') {
              const s = b3.high.state(this.x1c[i]!, this.x2c[j]!, this.x3f[kHi]!)
              phi3[this.f3Idx(i, j, kHi)] = s.b3 !== undefined ? this.f3Met[this.f3Idx(i, j, NG + n3) * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(i, j, NG + n3)]!
            } else {
              phi3[this.f3Idx(i, j, kHi)] = b3.high.kind === 'reflecting' ? -phi3[this.f3Idx(i, j, 2 * (NG + n3) - kHi)]! : phi3[this.f3Idx(i, j, NG + n3)]!
            }
          }
        }
      }
    }

    for (let i = 0; i <= nx1; i++) {
      const in1 = i >= NG && i <= NG + n1
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          if (b2.low.kind === 'periodic') {
            phi1[this.f1Idx(i, jLo, k)] = phi1[this.f1Idx(i, jLo + n2, k)]!
            phi1[this.f1Idx(i, jHi, k)] = phi1[this.f1Idx(i, jHi - n2, k)]!
          } else {
            if (in1 && b2.low.kind === 'fixed') {
              const s = b2.low.state(this.x1f[i]!, this.x2c[jLo]!, this.x3c[k]!)
              const f = this.f1Idx(i, jLo, k)
              phi1[f] = s.b1 !== undefined ? this.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(i, NG, k)]!
            } else {
              phi1[this.f1Idx(i, jLo, k)] = phi1[this.f1Idx(i, NG, k)]!
            }
            if (in1 && b2.high.kind === 'fixed') {
              const s = b2.high.state(this.x1f[i]!, this.x2c[jHi]!, this.x3c[k]!)
              const f = this.f1Idx(i, jHi, k)
              phi1[f] = s.b1 !== undefined ? this.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(i, NG + n2 - 1, k)]!
            } else {
              phi1[this.f1Idx(i, jHi, k)] = phi1[this.f1Idx(i, NG + n2 - 1, k)]!
            }
          }
        }
      }
      for (let j = 0; j < nx2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          if (b3.low.kind === 'periodic') {
            phi1[this.f1Idx(i, j, kLo)] = phi1[this.f1Idx(i, j, kLo + n3)]!
            phi1[this.f1Idx(i, j, kHi)] = phi1[this.f1Idx(i, j, kHi - n3)]!
          } else {
            if (in1 && b3.low.kind === 'fixed') {
              const s = b3.low.state(this.x1f[i]!, this.x2c[j]!, this.x3c[kLo]!)
              const f = this.f1Idx(i, j, kLo)
              phi1[f] = s.b1 !== undefined ? this.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(i, j, NG)]!
            } else {
              phi1[this.f1Idx(i, j, kLo)] = phi1[this.f1Idx(i, j, NG)]!
            }
            if (in1 && b3.high.kind === 'fixed') {
              const s = b3.high.state(this.x1f[i]!, this.x2c[j]!, this.x3c[kHi]!)
              const f = this.f1Idx(i, j, kHi)
              phi1[f] = s.b1 !== undefined ? this.f1Met[f * METRIC_STRIDE + 10]! * s.b1 : phi1[this.f1Idx(i, j, NG + n3 - 1)]!
            } else {
              phi1[this.f1Idx(i, j, kHi)] = phi1[this.f1Idx(i, j, NG + n3 - 1)]!
            }
          }
        }
      }
    }

    for (let j = 0; j <= nx2; j++) {
      const in2 = j >= NG && j <= NG + n2
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          if (b1.low.kind === 'periodic') {
            phi2[this.f2Idx(iLo, j, k)] = phi2[this.f2Idx(iLo + n1, j, k)]!
            phi2[this.f2Idx(iHi, j, k)] = phi2[this.f2Idx(iHi - n1, j, k)]!
          } else {
            if (in2 && b1.low.kind === 'fixed') {
              const s = b1.low.state(this.x1c[iLo]!, this.x2f[j]!, this.x3c[k]!)
              const f = this.f2Idx(iLo, j, k)
              phi2[f] = s.b2 !== undefined ? this.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(NG, j, k)]!
            } else {
              phi2[this.f2Idx(iLo, j, k)] = phi2[this.f2Idx(NG, j, k)]!
            }
            if (in2 && b1.high.kind === 'fixed') {
              const s = b1.high.state(this.x1c[iHi]!, this.x2f[j]!, this.x3c[k]!)
              const f = this.f2Idx(iHi, j, k)
              phi2[f] = s.b2 !== undefined ? this.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(NG + n1 - 1, j, k)]!
            } else {
              phi2[this.f2Idx(iHi, j, k)] = phi2[this.f2Idx(NG + n1 - 1, j, k)]!
            }
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          if (b3.low.kind === 'periodic') {
            phi2[this.f2Idx(i, j, kLo)] = phi2[this.f2Idx(i, j, kLo + n3)]!
            phi2[this.f2Idx(i, j, kHi)] = phi2[this.f2Idx(i, j, kHi - n3)]!
          } else {
            if (in2 && b3.low.kind === 'fixed') {
              const s = b3.low.state(this.x1c[i]!, this.x2f[j]!, this.x3c[kLo]!)
              const f = this.f2Idx(i, j, kLo)
              phi2[f] = s.b2 !== undefined ? this.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(i, j, NG)]!
            } else {
              phi2[this.f2Idx(i, j, kLo)] = phi2[this.f2Idx(i, j, NG)]!
            }
            if (in2 && b3.high.kind === 'fixed') {
              const s = b3.high.state(this.x1c[i]!, this.x2f[j]!, this.x3c[kHi]!)
              const f = this.f2Idx(i, j, kHi)
              phi2[f] = s.b2 !== undefined ? this.f2Met[f * METRIC_STRIDE + 10]! * s.b2 : phi2[this.f2Idx(i, j, NG + n3 - 1)]!
            } else {
              phi2[this.f2Idx(i, j, kHi)] = phi2[this.f2Idx(i, j, NG + n3 - 1)]!
            }
          }
        }
      }
    }

    for (let k = 0; k <= nx3; k++) {
      const in3 = k >= NG && k <= NG + n3
      for (let j = NG; j < NG + n2; j++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          if (b1.low.kind === 'periodic') {
            phi3[this.f3Idx(iLo, j, k)] = phi3[this.f3Idx(iLo + n1, j, k)]!
            phi3[this.f3Idx(iHi, j, k)] = phi3[this.f3Idx(iHi - n1, j, k)]!
          } else {
            if (in3 && b1.low.kind === 'fixed') {
              const s = b1.low.state(this.x1c[iLo]!, this.x2c[j]!, this.x3f[k]!)
              const f = this.f3Idx(iLo, j, k)
              phi3[f] = s.b3 !== undefined ? this.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(NG, j, k)]!
            } else {
              phi3[this.f3Idx(iLo, j, k)] = phi3[this.f3Idx(NG, j, k)]!
            }
            if (in3 && b1.high.kind === 'fixed') {
              const s = b1.high.state(this.x1c[iHi]!, this.x2c[j]!, this.x3f[k]!)
              const f = this.f3Idx(iHi, j, k)
              phi3[f] = s.b3 !== undefined ? this.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(NG + n1 - 1, j, k)]!
            } else {
              phi3[this.f3Idx(iHi, j, k)] = phi3[this.f3Idx(NG + n1 - 1, j, k)]!
            }
          }
        }
      }
      for (let i = 0; i < nx1; i++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          if (b2.low.kind === 'periodic') {
            phi3[this.f3Idx(i, jLo, k)] = phi3[this.f3Idx(i, jLo + n2, k)]!
            phi3[this.f3Idx(i, jHi, k)] = phi3[this.f3Idx(i, jHi - n2, k)]!
          } else {
            if (in3 && b2.low.kind === 'fixed') {
              const s = b2.low.state(this.x1c[i]!, this.x2c[jLo]!, this.x3f[k]!)
              const f = this.f3Idx(i, jLo, k)
              phi3[f] = s.b3 !== undefined ? this.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(i, NG, k)]!
            } else {
              phi3[this.f3Idx(i, jLo, k)] = phi3[this.f3Idx(i, NG, k)]!
            }
            if (in3 && b2.high.kind === 'fixed') {
              const s = b2.high.state(this.x1c[i]!, this.x2c[jHi]!, this.x3f[k]!)
              const f = this.f3Idx(i, jHi, k)
              phi3[f] = s.b3 !== undefined ? this.f3Met[f * METRIC_STRIDE + 10]! * s.b3 : phi3[this.f3Idx(i, NG + n2 - 1, k)]!
            } else {
              phi3[this.f3Idx(i, jHi, k)] = phi3[this.f3Idx(i, NG + n2 - 1, k)]!
            }
          }
        }
      }
    }
  }

  private fillGhostPrimitives(): void {
    const {n1, n2, n3, nx1, nx2, nx3, P} = this
    const [b1, b2, b3] = this.bcs
    const applyFixed = (c: number, i: number, j: number, k: number, bc: Extract<KerrFluidBoundary, {kind: 'fixed'}>, srcCell: number) => {
      const s = bc.state(this.x1c[i]!, this.x2c[j]!, this.x3c[k]!)
      P[0]![c] = s.rho; P[1]![c] = s.p; P[2]![c] = s.v1; P[3]![c] = s.v2; P[4]![c] = s.v3
      P[5]![c] = s.b1 ?? P[5]![srcCell]!
      P[6]![c] = s.b2 ?? P[6]![srcCell]!
      P[7]![c] = s.b3 ?? P[7]![srcCell]!
    }

    for (let j = NG; j < NG + n2; j++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const iLo = m, iHi = NG + n1 + m
          const cLo = this.idx(iLo, j, k), cHi = this.idx(iHi, j, k)
          if (b1.low.kind === 'periodic') {
            const sLo = this.idx(iLo + n1, j, k), sHi = this.idx(iHi - n1, j, k)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = this.idx(NG, j, k), sHi = this.idx(NG + n1 - 1, j, k)
            if (b1.low.kind === 'fixed') applyFixed(cLo, iLo, j, k, b1.low, sLo)
            else if (b1.low.kind === 'reflecting') {
              const mir = this.idx(2 * NG - 1 - iLo, j, k)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b1.high.kind === 'fixed') applyFixed(cHi, iHi, j, k, b1.high, sHi)
            else if (b1.high.kind === 'reflecting') {
              const mir = this.idx(2 * (NG + n1) - 1 - iHi, j, k)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 2 || v === 5) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    for (let i = 0; i < nx1; i++) {
      for (let k = NG; k < NG + n3; k++) {
        for (let m = 0; m < NG; m++) {
          const jLo = m, jHi = NG + n2 + m
          const cLo = this.idx(i, jLo, k), cHi = this.idx(i, jHi, k)
          if (b2.low.kind === 'periodic') {
            const sLo = this.idx(i, jLo + n2, k), sHi = this.idx(i, jHi - n2, k)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = this.idx(i, NG, k), sHi = this.idx(i, NG + n2 - 1, k)
            if (b2.low.kind === 'fixed') applyFixed(cLo, i, jLo, k, b2.low, sLo)
            else if (b2.low.kind === 'reflecting') {
              const mir = this.idx(i, 2 * NG - 1 - jLo, k)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b2.high.kind === 'fixed') applyFixed(cHi, i, jHi, k, b2.high, sHi)
            else if (b2.high.kind === 'reflecting') {
              const mir = this.idx(i, 2 * (NG + n2) - 1 - jHi, k)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 3 || v === 6) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    for (let i = 0; i < nx1; i++) {
      for (let j = 0; j < nx2; j++) {
        for (let m = 0; m < NG; m++) {
          const kLo = m, kHi = NG + n3 + m
          const cLo = this.idx(i, j, kLo), cHi = this.idx(i, j, kHi)
          if (b3.low.kind === 'periodic') {
            const sLo = this.idx(i, j, kLo + n3), sHi = this.idx(i, j, kHi - n3)
            for (let v = 0; v < NV; v++) { P[v]![cLo] = P[v]![sLo]!; P[v]![cHi] = P[v]![sHi]! }
          } else {
            const sLo = this.idx(i, j, NG), sHi = this.idx(i, j, NG + n3 - 1)
            if (b3.low.kind === 'fixed') applyFixed(cLo, i, j, kLo, b3.low, sLo)
            else if (b3.low.kind === 'reflecting') {
              const mir = this.idx(i, j, 2 * NG - 1 - kLo)
              for (let v = 0; v < NV; v++) P[v]![cLo] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cLo] = P[v]![sLo]!
            }
            if (b3.high.kind === 'fixed') applyFixed(cHi, i, j, kHi, b3.high, sHi)
            else if (b3.high.kind === 'reflecting') {
              const mir = this.idx(i, j, 2 * (NG + n3) - 1 - kHi)
              for (let v = 0; v < NV; v++) P[v]![cHi] = (v === 4 || v === 7) ? -P[v]![mir]! : P[v]![mir]!
            } else {
              for (let v = 0; v < NV; v++) P[v]![cHi] = P[v]![sHi]!
            }
          }
        }
      }
    }

    for (let c = 0; c < this.totalCells; c++) {
      const m = c * METRIC_STRIDE, a = this.cellMet[m]!
      this.vc1[c] = a * P[2]![c]! - this.cellMet[m + 1]!
      this.vc2[c] = a * P[3]![c]! - this.cellMet[m + 2]!
      this.vc3[c] = a * P[4]![c]! - this.cellMet[m + 3]!
    }
  }

  private fillPrimitiveStruct(i: number, j: number, k: number, step: number, sign: number, out: KerrFluidPrimitive): void {
    const c = this.idx(i, j, k), P = this.P, mode = this.reconstruction
    const rec = (arr: Float64Array) =>
      sign === 0 ? arr[c]! : arr[c]! + sign * 0.5 * slopeOf(mode, arr[c - step]!, arr[c]!, arr[c + step]!)
    out.rho = rec(P[0]!); out.p = rec(P[1]!)
    out.v1 = rec(P[2]!); out.v2 = rec(P[3]!); out.v3 = rec(P[4]!)
    out.b1 = rec(P[5]!); out.b2 = rec(P[6]!); out.b3 = rec(P[7]!)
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

    this.fillPrimitiveStruct(iL, jL, kL, step, 1, pl)
    this.fillPrimitiveStruct(iR, jR, kR, step, -1, pr)
    if (this.divergenceControl !== 'none') {
      const bn = normalPhi / sg
      if (dir === 0) { pl.b1 = bn; pr.b1 = bn }
      else if (dir === 1) { pl.b2 = bn; pr.b2 = bn }
      else { pl.b3 = bn; pr.b3 = bn }
    }

    if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
      this.fillPrimitiveStruct(iL, jL, kL, step, 0, pl)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pl.b1 = bn; else if (dir === 1) pl.b2 = bn; else pl.b3 = bn
      }
      if (!evaluateKerrFluid(pl, g, this.eos, wl)) {
        throw new DynamicMetricError('invalid-state', `Unphysical left state at face dir=${dir}`)
      }
    }
    if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
      this.fillPrimitiveStruct(iR, jR, kR, step, 0, pr)
      if (this.divergenceControl !== 'none') {
        const bn = normalPhi / sg
        if (dir === 0) pr.b1 = bn; else if (dir === 1) pr.b2 = bn; else pr.b3 = bn
      }
      if (!evaluateKerrFluid(pr, g, this.eos, wr)) {
        throw new DynamicMetricError('invalid-state', `Unphysical right state at face dir=${dir}`)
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

    // Resample dynamic metric on all cells & active faces at exact stageTime
    this.sampleGridMetricAt(stageTime, true)

    if (this.divergenceControl !== 'none') {
      this.fillGhostFaces(phi1, phi2, phi3)
      this.syncCellBFromFaces(phi1, phi2, phi3, q)
    }
    this.recoverAll(q, false)
    this.fillGhostPrimitives()

    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = this.f1Idx(i, j, k)
          this.computeFaceFlux(0, i - 1, j, k, i, j, k, s1, this.f1Met, fIdx, phi1[fIdx]!, this.f1Flux, this.f1SL, this.f1SR)
        }
      }
    }
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG - 1; k <= NG + n3; k++) {
          const fIdx = this.f2Idx(i, j, k)
          this.computeFaceFlux(1, i, j - 1, k, i, j, k, s2, this.f2Met, fIdx, phi2[fIdx]!, this.f2Flux, this.f2SL, this.f2SR)
        }
      }
    }
    for (let i = NG - 1; i <= NG + n1; i++) {
      for (let j = NG - 1; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const fIdx = this.f3Idx(i, j, k)
          this.computeFaceFlux(2, i, j, k - 1, i, j, k, s3, this.f3Met, fIdx, phi3[fIdx]!, this.f3Flux, this.f3SL, this.f3SR)
        }
      }
    }

    if (this.divergenceControl === 'uct') {
      this.computeUctEmfs(phi1, phi2, phi3)
    } else if (this.divergenceControl === 'flux-ct') {
      this.computeFluxCtEmfs()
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

    this.stageBoundary.fill(0)
    this.stageGeomSource.fill(0)
    this.stageExtSource.fill(0)
    this.stageMetricWork = 0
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
            throw new DynamicMetricError('invalid-state', `Invalid cell state at (${i - NG}, ${j - NG}, ${k - NG})`)
          }
          // Spatial geometric momentum sources (α/2) T^{μν} ∂_j g_{μν}
          sourceFromWork3D(w, g, this.src3)
          for (let a = 0; a < 3; a++) {
            const sgSrc = sg * this.src3[a]!
            outQ[1 + a]![c]! += sgSrc
            this.stageGeomSource[1 + a]! += sgSrc * dV
          }
          // Time-dependent metric work −(α/2) T^{μν} ∂_t g_{μν}
          const sgWork = sg * fluidTimeMetricWork3D(w, g)
          outQ[4]![c]! += sgWork
          this.stageMetricWork += sgWork * dV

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
              throw new DynamicMetricError('invalid-input', 'External radiation source returned a non-finite 4-force')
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

    if (this.divergenceControl !== 'none') {
      this.accumulateMagneticBoundaryBudget()
    }
    this.stageMaxCourantRate = maxRate
  }

  private computeFluxCtEmfs(): void {
    const {n1, n2, n3} = this
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          this.emf3[this.idx(i, j, k)] = 0.25 * (
            -this.f1Flux[this.f1Idx(i, j - 1, k) * NV + 6]! - this.f1Flux[this.f1Idx(i, j, k) * NV + 6]!
            + this.f2Flux[this.f2Idx(i - 1, j, k) * NV + 5]! + this.f2Flux[this.f2Idx(i, j, k) * NV + 5]!
          )
        }
      }
    }
    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          this.emf2[this.idx(i, j, k)] = 0.25 * (
            this.f1Flux[this.f1Idx(i, j, k - 1) * NV + 7]! + this.f1Flux[this.f1Idx(i, j, k) * NV + 7]!
            - this.f3Flux[this.f3Idx(i - 1, j, k) * NV + 5]! - this.f3Flux[this.f3Idx(i, j, k) * NV + 5]!
          )
        }
      }
    }
    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          this.emf1[this.idx(i, j, k)] = 0.25 * (
            -this.f2Flux[this.f2Idx(i, j, k - 1) * NV + 7]! - this.f2Flux[this.f2Idx(i, j, k) * NV + 7]!
            + this.f3Flux[this.f3Idx(i, j - 1, k) * NV + 6]! + this.f3Flux[this.f3Idx(i, j, k) * NV + 6]!
          )
        }
      }
    }
  }

  private computeUctEmfs(phi1: Float64Array, phi2: Float64Array, phi3: Float64Array): void {
    const {n1, n2, n3, nx2, nx3, riemann, reconstruction: mode, vc1, vc2, vc3} = this
    const s1 = nx2 * nx3, s2 = nx3, s3 = 1
    const f1s2 = nx3, f1s3 = 1
    const f2s1 = (nx2 + 1) * nx3, f2s3 = 1
    const f3s1 = nx2 * (nx3 + 1), f3s2 = nx3 + 1

    const uct = (
      ap: number, am: number, bp: number, bm: number,
      baD: number, baU: number, bbL: number, bbR: number,
      vaSW: number, vbSW: number, vaSE: number, vbSE: number,
      vaNW: number, vbNW: number, vaNE: number, vbNE: number,
    ) => {
      const da = ap + am, db = bp + bm
      if (!(da > 0 && db > 0)) return 0
      const eSW = baD * vbSW - bbL * vaSW
      const eSE = baD * vbSE - bbR * vaSE
      const eNW = baU * vbNW - bbL * vaNW
      const eNE = baU * vbNE - bbR * vaNE
      return (ap * bp * eSW + am * bp * eSE + ap * bm * eNW + am * bm * eNE) / (da * db)
        + (ap * am / da) * (bbR - bbL)
        - (bp * bm / db) * (baU - baD)
    }

    const speeds = (sL0: number, sR0: number, sL1: number, sR1: number): [number, number] => {
      if (riemann === 'llf') {
        const a = Math.max(Math.abs(sL0), Math.abs(sR0), Math.abs(sL1), Math.abs(sR1))
        return [a, a]
      }
      return [Math.max(0, sR0, sR1), Math.max(0, -sL0, -sL1)]
    }

    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k < NG + n3; k++) {
          const f1D = this.f1Idx(i, j - 1, k), f1U = this.f1Idx(i, j, k)
          const f2L = this.f2Idx(i - 1, j, k), f2R = this.f2Idx(i, j, k)
          const [ap, am] = speeds(this.f1SL[f1D]!, this.f1SR[f1D]!, this.f1SL[f1U]!, this.f1SR[f1U]!)
          const [bp, bm] = speeds(this.f2SL[f2L]!, this.f2SR[f2L]!, this.f2SL[f2R]!, this.f2SR[f2R]!)

          const b1D = phi1[f1D]! + 0.5 * slopeOf(mode, phi1[f1D - f1s2]!, phi1[f1D]!, phi1[f1U]!)
          const b1U = phi1[f1U]! - 0.5 * slopeOf(mode, phi1[f1D]!, phi1[f1U]!, phi1[f1U + f1s2]!)
          const b2L = phi2[f2L]! + 0.5 * slopeOf(mode, phi2[f2L - f2s1]!, phi2[f2L]!, phi2[f2R]!)
          const b2R = phi2[f2R]! - 0.5 * slopeOf(mode, phi2[f2L]!, phi2[f2R]!, phi2[f2R + f2s1]!)

          const cSW = this.idx(i - 1, j - 1, k), cSE = this.idx(i, j - 1, k)
          const cNW = this.idx(i - 1, j, k), cNE = this.idx(i, j, k)
          const v1SW = vc1[cSW]! + 0.5 * slopeOf(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * slopeOf(mode, vc1[cSW - s2]!, vc1[cSW]!, vc1[cNW]!)
          const v2SW = vc2[cSW]! + 0.5 * slopeOf(mode, vc2[cSW - s1]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * slopeOf(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cNW]!)
          const v1SE = vc1[cSE]! - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s1]!) + 0.5 * slopeOf(mode, vc1[cSE - s2]!, vc1[cSE]!, vc1[cNE]!)
          const v2SE = vc2[cSE]! - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s1]!) + 0.5 * slopeOf(mode, vc2[cSE - s2]!, vc2[cSE]!, vc2[cNE]!)
          const v1NW = vc1[cNW]! + 0.5 * slopeOf(mode, vc1[cNW - s1]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s2]!)
          const v2NW = vc2[cNW]! + 0.5 * slopeOf(mode, vc2[cNW - s1]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s2]!)
          const v1NE = vc1[cNE]! - 0.5 * slopeOf(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s1]!) - 0.5 * slopeOf(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s2]!)
          const v2NE = vc2[cNE]! - 0.5 * slopeOf(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s1]!) - 0.5 * slopeOf(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s2]!)

          this.emf3[this.idx(i, j, k)] = uct(ap, am, bp, bm, b1D, b1U, b2L, b2R, v1SW, v2SW, v1SE, v2SE, v1NW, v2NW, v1NE, v2NE)
        }
      }
    }

    for (let i = NG; i < NG + n1; i++) {
      for (let j = NG; j <= NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f2D = this.f2Idx(i, j, k - 1), f2U = this.f2Idx(i, j, k)
          const f3L = this.f3Idx(i, j - 1, k), f3R = this.f3Idx(i, j, k)
          const [ap, am] = speeds(this.f2SL[f2D]!, this.f2SR[f2D]!, this.f2SL[f2U]!, this.f2SR[f2U]!)
          const [bp, bm] = speeds(this.f3SL[f3L]!, this.f3SR[f3L]!, this.f3SL[f3R]!, this.f3SR[f3R]!)

          const b2D = phi2[f2D]! + 0.5 * slopeOf(mode, phi2[f2D - f2s3]!, phi2[f2D]!, phi2[f2U]!)
          const b2U = phi2[f2U]! - 0.5 * slopeOf(mode, phi2[f2D]!, phi2[f2U]!, phi2[f2U + f2s3]!)
          const b3L = phi3[f3L]! + 0.5 * slopeOf(mode, phi3[f3L - f3s2]!, phi3[f3L]!, phi3[f3R]!)
          const b3R = phi3[f3R]! - 0.5 * slopeOf(mode, phi3[f3L]!, phi3[f3R]!, phi3[f3R + f3s2]!)

          const cSW = this.idx(i, j - 1, k - 1), cSE = this.idx(i, j, k - 1)
          const cNW = this.idx(i, j - 1, k), cNE = this.idx(i, j, k)
          const v2SW = vc2[cSW]! + 0.5 * slopeOf(mode, vc2[cSW - s2]!, vc2[cSW]!, vc2[cSE]!) + 0.5 * slopeOf(mode, vc2[cSW - s3]!, vc2[cSW]!, vc2[cNW]!)
          const v3SW = vc3[cSW]! + 0.5 * slopeOf(mode, vc3[cSW - s2]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * slopeOf(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cNW]!)
          const v2SE = vc2[cSE]! - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cSE]!, vc2[cSE + s2]!) + 0.5 * slopeOf(mode, vc2[cSE - s3]!, vc2[cSE]!, vc2[cNE]!)
          const v3SE = vc3[cSE]! - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s2]!) + 0.5 * slopeOf(mode, vc3[cSE - s3]!, vc3[cSE]!, vc3[cNE]!)
          const v2NW = vc2[cNW]! + 0.5 * slopeOf(mode, vc2[cNW - s2]!, vc2[cNW]!, vc2[cNE]!) - 0.5 * slopeOf(mode, vc2[cSW]!, vc2[cNW]!, vc2[cNW + s3]!)
          const v3NW = vc3[cNW]! + 0.5 * slopeOf(mode, vc3[cNW - s2]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s3]!)
          const v2NE = vc2[cNE]! - 0.5 * slopeOf(mode, vc2[cNW]!, vc2[cNE]!, vc2[cNE + s2]!) - 0.5 * slopeOf(mode, vc2[cSE]!, vc2[cNE]!, vc2[cNE + s3]!)
          const v3NE = vc3[cNE]! - 0.5 * slopeOf(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s2]!) - 0.5 * slopeOf(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s3]!)

          this.emf1[this.idx(i, j, k)] = uct(ap, am, bp, bm, b2D, b2U, b3L, b3R, v2SW, v3SW, v2SE, v3SE, v2NW, v3NW, v2NE, v3NE)
        }
      }
    }

    for (let i = NG; i <= NG + n1; i++) {
      for (let j = NG; j < NG + n2; j++) {
        for (let k = NG; k <= NG + n3; k++) {
          const f3D = this.f3Idx(i - 1, j, k), f3U = this.f3Idx(i, j, k)
          const f1L = this.f1Idx(i, j, k - 1), f1R = this.f1Idx(i, j, k)
          const [ap, am] = speeds(this.f3SL[f3D]!, this.f3SR[f3D]!, this.f3SL[f3U]!, this.f3SR[f3U]!)
          const [bp, bm] = speeds(this.f1SL[f1L]!, this.f1SR[f1L]!, this.f1SL[f1R]!, this.f1SR[f1R]!)

          const b3D = phi3[f3D]! + 0.5 * slopeOf(mode, phi3[f3D - f3s1]!, phi3[f3D]!, phi3[f3U]!)
          const b3U = phi3[f3U]! - 0.5 * slopeOf(mode, phi3[f3D]!, phi3[f3U]!, phi3[f3U + f3s1]!)
          const b1L = phi1[f1L]! + 0.5 * slopeOf(mode, phi1[f1L - f1s3]!, phi1[f1L]!, phi1[f1R]!)
          const b1R = phi1[f1R]! - 0.5 * slopeOf(mode, phi1[f1L]!, phi1[f1R]!, phi1[f1R + f1s3]!)

          const cSW = this.idx(i - 1, j, k - 1), cSE = this.idx(i - 1, j, k)
          const cNW = this.idx(i, j, k - 1), cNE = this.idx(i, j, k)
          const v3SW = vc3[cSW]! + 0.5 * slopeOf(mode, vc3[cSW - s3]!, vc3[cSW]!, vc3[cSE]!) + 0.5 * slopeOf(mode, vc3[cSW - s1]!, vc3[cSW]!, vc3[cNW]!)
          const v1SW = vc1[cSW]! + 0.5 * slopeOf(mode, vc1[cSW - s3]!, vc1[cSW]!, vc1[cSE]!) + 0.5 * slopeOf(mode, vc1[cSW - s1]!, vc1[cSW]!, vc1[cNW]!)
          const v3SE = vc3[cSE]! - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cSE]!, vc3[cSE + s3]!) + 0.5 * slopeOf(mode, vc3[cSE - s1]!, vc3[cSE]!, vc3[cNE]!)
          const v1SE = vc1[cSE]! - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cSE]!, vc1[cSE + s3]!) + 0.5 * slopeOf(mode, vc1[cSE - s1]!, vc1[cSE]!, vc1[cNE]!)
          const v3NW = vc3[cNW]! + 0.5 * slopeOf(mode, vc3[cNW - s3]!, vc3[cNW]!, vc3[cNE]!) - 0.5 * slopeOf(mode, vc3[cSW]!, vc3[cNW]!, vc3[cNW + s1]!)
          const v1NW = vc1[cNW]! + 0.5 * slopeOf(mode, vc1[cNW - s3]!, vc1[cNW]!, vc1[cNE]!) - 0.5 * slopeOf(mode, vc1[cSW]!, vc1[cNW]!, vc1[cNW + s1]!)
          const v3NE = vc3[cNE]! - 0.5 * slopeOf(mode, vc3[cNW]!, vc3[cNE]!, vc3[cNE + s3]!) - 0.5 * slopeOf(mode, vc3[cSE]!, vc3[cNE]!, vc3[cNE + s1]!)
          const v1NE = vc1[cNE]! - 0.5 * slopeOf(mode, vc1[cNW]!, vc1[cNE]!, vc1[cNE + s3]!) - 0.5 * slopeOf(mode, vc1[cSE]!, vc1[cNE]!, vc1[cNE + s1]!)

          this.emf2[this.idx(i, j, k)] = uct(ap, am, bp, bm, b3D, b3U, b1L, b1R, v3SW, v1SW, v3SE, v1SE, v3NW, v1NW, v3NE, v1NE)
        }
      }
    }
  }

  private accumulateMagneticBoundaryBudget(): void {
    const {n1, n2, n3} = this
    const [dx1, dx2, dx3] = this.dx
    let b5 = 0
    for (let i = NG; i <= NG + n1; i++) {
      const w = (i === NG || i === NG + n1) ? 0.5 : 1
      let s = 0
      for (let k = NG; k < NG + n3; k++) s += (this.emf3[this.idx(i, NG + n2, k)]! - this.emf3[this.idx(i, NG, k)]!) * dx3
      for (let j = NG; j < NG + n2; j++) s -= (this.emf2[this.idx(i, j, NG + n3)]! - this.emf2[this.idx(i, j, NG)]!) * dx2
      b5 += w * dx1 * s
    }
    let b6 = 0
    for (let j = NG; j <= NG + n2; j++) {
      const w = (j === NG || j === NG + n2) ? 0.5 : 1
      let s = 0
      for (let k = NG; k < NG + n3; k++) s -= (this.emf3[this.idx(NG + n1, j, k)]! - this.emf3[this.idx(NG, j, k)]!) * dx3
      for (let i = NG; i < NG + n1; i++) s += (this.emf1[this.idx(i, j, NG + n3)]! - this.emf1[this.idx(i, j, NG)]!) * dx1
      b6 += w * dx2 * s
    }
    let b7 = 0
    for (let k = NG; k <= NG + n3; k++) {
      const w = (k === NG || k === NG + n3) ? 0.5 : 1
      let s = 0
      for (let j = NG; j < NG + n2; j++) s += (this.emf2[this.idx(NG + n1, j, k)]! - this.emf2[this.idx(NG, j, k)]!) * dx2
      for (let i = NG; i < NG + n1; i++) s -= (this.emf1[this.idx(i, NG + n2, k)]! - this.emf1[this.idx(i, NG, k)]!) * dx1
      b7 += w * dx3 * s
    }
    this.stageBoundary[5] = b5
    this.stageBoundary[6] = b6
    this.stageBoundary[7] = b7
  }

  maxSignalSpeed(): number {
    this.sampleGridMetricAt(this.time, false)
    if (this.divergenceControl !== 'none') this.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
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

  stableStep(): number {
    const rate = this.maxSignalSpeed()
    return rate > 0 ? this.cfl / rate : Infinity
  }

  private refreshPrimitives(): void {
    try {
      this.sampleGridMetricAt(this.time, false)
      if (this.divergenceControl !== 'none') this.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)
      this.recoverAll(this.Q, false)
    } catch { /* committed state recovered previously */ }
  }

  /** Advance one SSP-RK step of size `dt` on the prescribed dynamic metric. Atomic rollback on failure. */
  step(
    dt = this.stableStep(),
    exchange?: (
      state: KerrFluidConserved,
      i: number,
      j: number,
      k: number,
      metric: Readonly<DynamicMetricSample>,
      sqrtGamma: number,
    ) => Pick<KerrFluidConserved, 's1' | 's2' | 's3' | 'e'>,
  ): number {
    if (!(Number.isFinite(dt) && dt > 0)) {
      throw new DynamicMetricError('invalid-input', 'dt must be positive and finite')
    }
    const {n1, n2, n3} = this
    const weights = this.integrator === 'euler' ? [1] : this.integrator === 'rk2' ? [0.5, 0.5] : [1 / 6, 1 / 6, 2 / 3]
    const bnd = new Float64Array(NV), gSrc = new Float64Array(NQ), eSrc = new Float64Array(NQ)
    let mWork = 0
    const nUpdate = this.divergenceControl === 'none' ? NV : NQ

    const accumulate = (wgt: number) => {
      const cNum = this.stageMaxCourantRate * dt
      if (cNum > 1) {
        throw new DynamicMetricError('cfl-violation', `Multi-dimensional Courant number ${cNum} exceeds 1`, {courant: cNum})
      }
      this.courant = Math.max(this.courant, cNum)
      for (let m = 0; m < NV; m++) bnd[m]! += wgt * dt * this.stageBoundary[m]!
      for (let m = 0; m < NQ; m++) {
        gSrc[m]! += wgt * dt * this.stageGeomSource[m]!
        eSrc[m]! += wgt * dt * this.stageExtSource[m]!
      }
      mWork += wgt * dt * this.stageMetricWork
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

    const axpyPhi = (dst1: Float64Array, dst2: Float64Array, dst3: Float64Array, terms: [number, number][]) => {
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
    if (exchange) {
      this.exchangeBackup ??= this.P.map(field => new Float64Array(field.length))
      this.P.forEach((field, m) => this.exchangeBackup![m]!.set(field))
    }
    const restore = () => {
      this.sampleGridMetricAt(this.time, false)
      if (exchange) this.P.forEach((field, m) => field.set(this.exchangeBackup![m]!))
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

    const tNext = this.time + dt
    axpyQ(this.Q, qTerms)
    axpyPhi(this.Phi1, this.Phi2, this.Phi3, pTerms)
    if (this.divergenceControl !== 'none') this.syncCellBFromFaces(this.Phi1, this.Phi2, this.Phi3, this.Q)

    try {
      this.sampleGridMetricAt(tNext, false)
      this.recoverAll(this.Q, true)
      if (exchange) {
        const gCell = this.gScratch[1]!
        for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) for (let k = 0; k < n3; k++) {
          const c = this.idx(i + NG, j + NG, k + NG)
          const sg = this.cellMet[c * METRIC_STRIDE + 10]!
          readMetric(this.cellMet, c * METRIC_STRIDE, gCell)
          readDerivs(this.cellDerivs, c * DERIV_STRIDE, gCell)
          const q = this.Q
          const cur: KerrFluidConserved = {
            D: q[0]![c]! / sg, s1: q[1]![c]! / sg, s2: q[2]![c]! / sg, s3: q[3]![c]! / sg,
            e: q[4]![c]! / sg, b1: q[5]![c]! / sg, b2: q[6]![c]! / sg, b3: q[7]![c]! / sg,
          }
          const next = exchange(cur, i, j, k, gCell, sg)
          const values = [next.s1, next.s2, next.s3, next.e]
          for (let m = 1; m < NQ; m++) {
            const updated = sg * values[m - 1]!
            if (!Number.isFinite(updated)) throw new DynamicMetricError('invalid-input', 'Non-finite exchange')
            eSrc[m]! += (updated - q[m]![c]!) * this.dV
            q[m]![c] = updated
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
    this.metricWorkIntegral += mWork
    this.time = tNext
    this.steps++
    this.lastDt = dt
    return dt
  }

  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 100_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) {
      throw new DynamicMetricError('invalid-input', 'tEnd must be finite and not before the current time')
    }
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) {
        throw new DynamicMetricError('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      }
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  cellDivergenceB(i: number, j: number, k: number): number {
    this.assertInterior(i, j, k)
    const ii = i + NG, jj = j + NG, kk = k + NG
    const [dx1, dx2, dx3] = this.dx
    if (this.divergenceControl !== 'none') {
      return (
        (this.Phi1[this.f1Idx(ii + 1, jj, kk)]! - this.Phi1[this.f1Idx(ii, jj, kk)]!) / dx1
        + (this.Phi2[this.f2Idx(ii, jj + 1, kk)]! - this.Phi2[this.f2Idx(ii, jj, kk)]!) / dx2
        + (this.Phi3[this.f3Idx(ii, jj, kk + 1)]! - this.Phi3[this.f3Idx(ii, jj, kk)]!) / dx3
      )
    }
    const q5 = this.Q[5]!, q6 = this.Q[6]!, q7 = this.Q[7]!
    const d1 = ii === NG
      ? (q5[this.idx(ii + 1, jj, kk)]! - q5[this.idx(ii, jj, kk)]!) / dx1
      : ii === NG + this.n1 - 1
        ? (q5[this.idx(ii, jj, kk)]! - q5[this.idx(ii - 1, jj, kk)]!) / dx1
        : 0.5 * (q5[this.idx(ii + 1, jj, kk)]! - q5[this.idx(ii - 1, jj, kk)]!) / dx1
    const d2 = jj === NG
      ? (q6[this.idx(ii, jj + 1, kk)]! - q6[this.idx(ii, jj, kk)]!) / dx2
      : jj === NG + this.n2 - 1
        ? (q6[this.idx(ii, jj, kk)]! - q6[this.idx(ii, jj - 1, kk)]!) / dx2
        : 0.5 * (q6[this.idx(ii, jj + 1, kk)]! - q6[this.idx(ii, jj - 1, kk)]!) / dx2
    const d3 = kk === NG
      ? (q7[this.idx(ii, jj, kk + 1)]! - q7[this.idx(ii, jj, kk)]!) / dx3
      : kk === NG + this.n3 - 1
        ? (q7[this.idx(ii, jj, kk)]! - q7[this.idx(ii, jj, kk - 1)]!) / dx3
        : 0.5 * (q7[this.idx(ii, jj, kk + 1)]! - q7[this.idx(ii, jj, kk - 1)]!) / dx3
    return d1 + d2 + d3
  }

  diagnostics(): DynamicMetricGrmhdDiagnostics {
    this.sampleGridMetricAt(this.time, false)
    const t = this.totalsArray(), residual: number[] = []
    const system = this.l1Norm(0) + this.l1Norm(4)
    for (let m = 0; m < NV; m++) {
      const gSrc = m < NQ ? this.geomSourceIntegral[m]! : 0
      const eSrc = m < NQ ? this.extSourceIntegral[m]! : 0
      const mWork = m === 4 ? this.metricWorkIntegral : 0
      const expected = this.initialTotals[m]! - this.boundaryNet[m]! + gSrc + mWork + eSrc + this.floorChange[m]!
      const sysFloor = (m >= 1 && m <= 3 ? 1e-3 : 1e-13) * system
      const scale = Math.max(
        this.l1Norm(m),
        Math.abs(this.initialTotals[m]!),
        Math.abs(this.boundaryNet[m]!),
        Math.abs(gSrc),
        Math.abs(mWork),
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
      metricWorkEnergy: this.metricWorkIntegral,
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

  conservedOf(prim: Readonly<KerrFluidPrimitive>, i: number, j: number, k: number): KerrFluidConserved {
    this.assertInterior(i, j, k)
    this.sampleGridMetricAt(this.time, false)
    const c = this.idx(i + NG, j + NG, k + NG), g = this.gScratch[0]!
    readMetric(this.cellMet, c * METRIC_STRIDE, g)
    return primitiveToConserved3D(prim, g, this.eos)
  }
}

// ---------------------------------------------------------------------------
// Capability 9: Coupled 3D grey M1 radiation + GRMHD on prescribed dynamic slices
// ---------------------------------------------------------------------------

const RAD_KEYS = ['eK', 'fx', 'fy', 'fz'] as const

export interface DynamicMetricRadGrmhdOptions {
  readonly integrator?: 'euler' | 'rk2' | 'rk3'
  readonly closure?: RadM1Closure
}

/**
 * Capability 9: Coupled 3D grey M1 radiation + ideal GRMHD solver on prescribed dynamic
 * 3+1 slices. Evolves densitized radiation conserved moments √γ(eK, F_1, F_2, F_3) with
 * SSP-RK Rusanov transport, spatial geometric sources, and time-dependent metric work
 * −(α/2) R^{μν} ∂_t g_{μν}, followed by stiff implicit matter-radiation exchange at t_{n+1}.
 */
export class DynamicMetricRadGrmhd3D {
  private readonly strides: [number, number, number]
  private readonly nCells: number
  private readonly integrator: 'euler' | 'rk2' | 'rk3'
  private readonly closure: RadM1Closure
  private radQ: Float64Array[]
  private time: number
  private steps: number
  private escaped = 0
  private exchanged = 0
  private metricWork = 0
  private readonly initialEnergy: number
  private readonly metricScratch = createDynamicMetricSample()

  constructor(
    readonly fluid: DynamicMetricGrmhd3D,
    private readonly thermal: RadM1ThermalModel,
    initial: (x: number, y: number, z: number) => RadM1Moments,
    private readonly periodic: readonly [boolean, boolean, boolean] = [false, false, false],
    private readonly implicit: RadM1ImplicitOptions = {},
    options: DynamicMetricRadGrmhdOptions = {},
  ) {
    this.time = fluid.time
    this.steps = fluid.steps
    this.integrator = options.integrator ?? fluid.integrator
    this.closure = options.closure ?? implicit.closure ?? 'levermore'
    const [nx, ny, nz] = fluid.cells
    this.strides = [ny * nz, nz, 1]
    this.nCells = nx * ny * nz
    this.radQ = makeArrays(4, this.nCells)

    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          const p = i * this.strides[0] + j * this.strides[1] + k
          const [x, y, z] = fluid.coordinatesAt(i, j, k)
          const g = fluid.metricAt(i, j, k, this.metricScratch)
          const sg = sqrtGamma3D(g)
          const r = kerrRadiationConserved(initial(x, y, z), g)
          this.radQ[0]![p] = sg * r.eK
          this.radQ[1]![p] = sg * r.fx
          this.radQ[2]![p] = sg * r.fy
          this.radQ[3]![p] = sg * r.fz
        }
      }
    }
    this.initialEnergy = this.radiationEnergy()
  }

  private sampleCellMetricsAt(t: number): {metrics: DynamicMetricSample[]; volumes: Float64Array} {
    const [nx, ny, nz] = this.fluid.cells
    const metrics: DynamicMetricSample[] = new Array(this.nCells)
    const volumes = new Float64Array(this.nCells)
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          const p = i * this.strides[0] + j * this.strides[1] + k
          const [x, y, z] = this.fluid.coordinatesAt(i, j, k)
          const g = createDynamicMetricSample()
          this.fluid.metric.sampleAt(t, x, y, z, g)
          if (!isValidDynamicMetricSample(g)) {
            throw new DynamicMetricError('invalid-metric', `Invalid radiation metric at t=${t}, (${x}, ${y}, ${z})`)
          }
          metrics[p] = g
          volumes[p] = sqrtGamma3D(g)
        }
      }
    }
    return {metrics, volumes}
  }

  stableStep(): number {
    const [nx, ny, nz] = this.fluid.cells
    const {metrics, volumes} = this.sampleCellMetricsAt(this.fluid.time)
    const bounds = [0, 0, 0]
    for (let p = 0; p < this.nCells; p++) {
      const sg = volumes[p]!
      const r: RadM1Conserved = {
        eK: this.radQ[0]![p]! / sg,
        fx: this.radQ[1]![p]! / sg,
        fy: this.radQ[2]![p]! / sg,
        fz: this.radQ[3]![p]! / sg,
      }
      const {speeds} = evaluateDynamicKerrRadiation(r, metrics[p]!, this.closure)
      for (let d = 0; d < 3; d++) bounds[d] = Math.max(bounds[d]!, speeds[d]!)
    }
    void nx; void ny; void nz
    const rate = bounds.reduce((sum, v, d) => sum + v / this.fluid.dx[d]!, 0)
    const radDt = rate > 0 ? this.fluid.cfl / rate : Infinity
    return Math.min(radDt, this.fluid.stableStep())
  }

  radiation(i: number, j: number, k: number): RadM1Conserved {
    this.fluid.coordinatesAt(i, j, k)
    const p = i * this.strides[0] + j * this.strides[1] + k
    const sg = this.fluid.sqrtGammaAt(i, j, k)
    return {
      eK: this.radQ[0]![p]! / sg,
      fx: this.radQ[1]![p]! / sg,
      fy: this.radQ[2]![p]! / sg,
      fz: this.radQ[3]![p]! / sg,
    }
  }

  radiationEnergy(): number {
    let sum = 0
    const q0 = this.radQ[0]!
    for (let p = 0; p < this.nCells; p++) sum += q0[p]!
    return sum * this.fluid.dV
  }

  radiationStress(i: number, j: number, k: number) {
    const r = this.radiation(i, j, k)
    const g = this.fluid.metricAt(i, j, k, this.metricScratch)
    const [fx, fy, fz] = kerrRadiationFrame(g).toLocalCovector(r.fx, r.fy, r.fz)
    const E = (r.eK + g.beta1 * r.fx + g.beta2 * r.fy + g.beta3 * r.fz) / g.alpha
    return projectKerrFluidRadiationMatter({metric: g, radiation: {E, fx, fy, fz}, closure: this.closure})
  }

  energyBudget() {
    const energy = this.radiationEnergy()
    return {
      energy,
      initial: this.initialEnergy,
      netOutward: this.escaped,
      metricWork: this.metricWork,
      toMatter: this.exchanged,
      residual: energy - this.initialEnergy + this.escaped - this.metricWork + this.exchanged,
    }
  }

  jointEnergyBudget() {
    const fluidDiag = this.fluid.diagnostics()
    const rad = this.energyBudget()
    const fluidEnergy = fluidDiag.totals.energy
    const totalEnergy = fluidEnergy + rad.energy
    const totalMetricWork = fluidDiag.metricWorkEnergy + rad.metricWork
    const exchangeMismatch = fluidDiag.radiationTotals.energy - rad.toMatter
    return {
      fluidEnergy,
      radiationEnergy: rad.energy,
      totalEnergy,
      fluidMetricWork: fluidDiag.metricWorkEnergy,
      radiationMetricWork: rad.metricWork,
      totalMetricWork,
      exchangeMismatch,
      fluidResidual: fluidDiag.budgetResidual[4]!,
      radiationResidual: rad.residual,
    }
  }

  private computeRadRhs(
    qState: Float64Array[],
    stageTime: number,
  ): {rhs: Float64Array[]; escaped: number; metricWork: number; maxCourantRate: number} {
    const rhs = makeArrays(4, this.nCells)
    const {metrics, volumes} = this.sampleCellMetricsAt(stageTime)
    const data = new Array<ReturnType<typeof evaluateDynamicKerrRadiation>>(this.nCells)
    let maxRate = 0
    let metricWork = 0
    const dV = this.fluid.dV

    for (let p = 0; p < this.nCells; p++) {
      const sg = volumes[p]!
      const r: RadM1Conserved = {
        eK: qState[0]![p]! / sg,
        fx: qState[1]![p]! / sg,
        fy: qState[2]![p]! / sg,
        fz: qState[3]![p]! / sg,
      }
      const ev = evaluateDynamicKerrRadiation(r, metrics[p]!, this.closure)
      data[p] = ev
      const rate = ev.speeds[0] / this.fluid.dx[0]! + ev.speeds[1] / this.fluid.dx[1]! + ev.speeds[2] / this.fluid.dx[2]!
      if (rate > maxRate) maxRate = rate

      const sgWork = sg * ev.source.eK
      rhs[0]![p] = sgWork
      rhs[1]![p] = sg * ev.source.fx
      rhs[2]![p] = sg * ev.source.fy
      rhs[3]![p] = sg * ev.source.fz
      metricWork += sgWork * dV
    }

    let escaped = 0
    for (let d = 0; d < 3; d++) {
      const stride = this.strides[d]!
      const n = this.fluid.cells[d]!
      const invDx = 1 / this.fluid.dx[d]!
      const area = dV * invDx
      for (let p = 0; p < this.nCells; p++) {
        const index = Math.floor(p / stride) % n
        const left = data[p]!, vl = volumes[p]!
        if (!index && !this.periodic[d]) {
          escaped -= vl * left.fluxes[d]!.eK * area
          for (let m = 0; m < 4; m++) rhs[m]![p]! += invDx * vl * left.fluxes[d]![RAD_KEYS[m]!]
        }
        if (index === n - 1 && !this.periodic[d]) {
          escaped += vl * left.fluxes[d]!.eK * area
          for (let m = 0; m < 4; m++) rhs[m]![p]! -= invDx * vl * left.fluxes[d]![RAD_KEYS[m]!]
          continue
        }
        const q = index === n - 1 ? p - (n - 1) * stride : p + stride
        const right = data[q]!, vr = volumes[q]!
        const a = Math.max(left.speeds[d]!, right.speeds[d]!)
        for (let m = 0; m < 4; m++) {
          const key = RAD_KEYS[m]!
          const transfer = 0.5 * (vl * left.fluxes[d]![key] + vr * right.fluxes[d]![key] - a * (qState[m]![q]! - qState[m]![p]!))
          rhs[m]![p]! -= transfer * invDx
          rhs[m]![q]! += transfer * invDx
        }
      }
    }

    return {rhs, escaped, metricWork, maxCourantRate: maxRate}
  }

  step(dt = this.stableStep()): number {
    if (this.fluid.steps !== this.steps || this.fluid.time !== this.time) {
      throw new DynamicMetricError('invalid-state', 'Fluid advanced independently of DynamicMetricRadGrmhd3D')
    }
    if (!(Number.isFinite(dt) && dt > 0)) {
      throw new DynamicMetricError('invalid-input', 'dt must be positive and finite')
    }

    const weights = this.integrator === 'euler' ? [1] : this.integrator === 'rk2' ? [0.5, 0.5] : [1 / 6, 1 / 6, 2 / 3]
    const rhsList: Float64Array[][] = []
    let escaped = 0
    let metricWork = 0

    const s0 = this.computeRadRhs(this.radQ, this.time)
    if (s0.maxCourantRate * dt > 1) {
      throw new DynamicMetricError('cfl-violation', `Radiation Courant number ${s0.maxCourantRate * dt} exceeds 1`)
    }
    rhsList.push(s0.rhs)
    escaped += weights[0]! * dt * s0.escaped
    metricWork += weights[0]! * dt * s0.metricWork

    if (weights.length > 1) {
      const q1 = makeArrays(4, this.nCells)
      for (let m = 0; m < 4; m++) {
        for (let p = 0; p < this.nCells; p++) q1[m]![p] = this.radQ[m]![p]! + dt * s0.rhs[m]![p]!
      }
      const s1 = this.computeRadRhs(q1, this.time + dt)
      if (s1.maxCourantRate * dt > 1) {
        throw new DynamicMetricError('cfl-violation', `Radiation stage 2 Courant number ${s1.maxCourantRate * dt} exceeds 1`)
      }
      rhsList.push(s1.rhs)
      escaped += weights[1]! * dt * s1.escaped
      metricWork += weights[1]! * dt * s1.metricWork

      if (weights.length > 2) {
        const q2 = makeArrays(4, this.nCells)
        for (let m = 0; m < 4; m++) {
          for (let p = 0; p < this.nCells; p++) {
            q2[m]![p] = this.radQ[m]![p]! + 0.25 * dt * (s0.rhs[m]![p]! + s1.rhs[m]![p]!)
          }
        }
        const s2 = this.computeRadRhs(q2, this.time + 0.5 * dt)
        if (s2.maxCourantRate * dt > 1) {
          throw new DynamicMetricError('cfl-violation', `Radiation stage 3 Courant number ${s2.maxCourantRate * dt} exceeds 1`)
        }
        rhsList.push(s2.rhs)
        escaped += weights[2]! * dt * s2.escaped
        metricWork += weights[2]! * dt * s2.metricWork
      }
    }

    const nextRadQ = makeArrays(4, this.nCells)
    for (let m = 0; m < 4; m++) {
      for (let p = 0; p < this.nCells; p++) {
        let v = this.radQ[m]![p]!
        for (let wIdx = 0; wIdx < weights.length; wIdx++) {
          v += weights[wIdx]! * dt * rhsList[wIdx]![m]![p]!
        }
        nextRadQ[m]![p] = v
      }
    }

    let exchanged = 0
    this.fluid.step(dt, (matter, i, j, k, gCell, sg) => {
      const p = i * this.strides[0] + j * this.strides[1] + k
      const preRad: RadM1Conserved = {
        eK: nextRadQ[0]![p]! / sg,
        fx: nextRadQ[1]![p]! / sg,
        fy: nextRadQ[2]![p]! / sg,
        fz: nextRadQ[3]![p]! / sg,
      }
      const result = coupleKerrRadiationSource(matter, preRad, gCell, this.fluid.eos, this.thermal, dt, {
        ...this.implicit,
        closure: this.closure,
      })
      exchanged += sg * (preRad.eK - result.radiation.eK)
      nextRadQ[0]![p] = sg * result.radiation.eK
      nextRadQ[1]![p] = sg * result.radiation.fx
      nextRadQ[2]![p] = sg * result.radiation.fy
      nextRadQ[3]![p] = sg * result.radiation.fz
      return result.matter
    })

    this.radQ = nextRadQ
    this.escaped += escaped
    this.metricWork += metricWork
    this.exchanged += exchanged * this.fluid.dV
    this.time = this.fluid.time
    this.steps = this.fluid.steps
    return dt
  }

  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 100_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) {
      throw new DynamicMetricError('invalid-input', 'tEnd must be finite and not before the current time')
    }
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) {
        throw new DynamicMetricError('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      }
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }
}
