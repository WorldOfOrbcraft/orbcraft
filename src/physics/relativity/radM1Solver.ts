// 1D finite-volume IMEX grey relativistic M1 radiation transport solver (`RadM11D`)
// and coupled 1D GRMHD + M1 radiation-hydrodynamics solver (`CoupledGrmhdRadM11D`) on any stationary GrmhdMetric.
//
// Method:
//   • Uniform x grid with cell-centred finite volumes Q = √γ U per unit coordinate length.
//   • PLM reconstruction (`constant` / `minmod` / `mc`) on realizable Eulerian orthonormal moments (Ê, F̂/Ê),
//     falling back to cell-centre values if a reconstructed face state loses realizability.
//   • HLL or LLF Riemann flux with exact Levermore M1 characteristic speeds, plus an optional asymptotic-preserving
//     (AP) optically thick diffusion + trapped-advection blend (a_AP = 1 / (1 + τ_f²), harmonic face opacity)
//     that preserves Tolman–Ehrenfest equilibrium (α⁴ Ê = const) and exact 2nd-order diffusion for τ_cell ≫ 1
//     while reducing identically to pure hyperbolic HLL/LLF in vacuum (τ_f = 0).
//   • Time integration:
//       - `'imex-euler'`: 1st-order L-stable, globally stiffly accurate (GSA), positivity-preserving IMEX-Euler.
//       - `'imex-ars2'`: 2nd-order L-stable, GSA ARS(2,2,2) with γ = 1 + 1/√2, δ = 1/√2 so the implicit stability
//         function satisfies 0 < R(−x) ≤ 1 for every x ≥ 0 (monotone, no negative-energy oscillation in stiff steps).
//   • Discrete conservation budgets track initial totals, boundary fluxes, geometric sources and coupling sources
//     to machine precision.

import {
  evaluateGrmhd, GrmhdWork, packConserved, packFlux, recoverPrimitive,
  sourceFromWork, wavespeedsFromWork,
} from './grmhd'
import type {GrmhdConserved, GrmhdEos, GrmhdPrimitive} from './grmhd'
import {createMetricSample, isValidMetricSample, sqrtGamma} from './grmhdMetric'
import type {GrmhdMetric, GrmhdMetricSample} from './grmhdMetric'
import type {GrmhdBoundary, GrmhdPrimitiveInput} from './grmhdSolver'
import {
  comovingToEulerianRadiation, eulerianToComovingRadiation, evaluateRadM1,
  grmhdConservedToOrthonormal, grmhdOrthonormalToConserved,
  isRealizableRadiation, packRadM1Conserved, packRadM1Flux, radConservedToOrthonormal,
  radM1CharacteristicSpeeds, radM1SourceFromWork, radOrthonormalToConserved, RadM1Work,
} from './radM1Closure'
import {solveCoupledSourceCore, solveFixedBackgroundCore} from './radM1Source'
import {RadM1Error} from './radM1Types'
import type {
  RadM1Closure, RadM1Conserved, RadM1Moments, RadM1Opacity, RadM1ThermalModel, RadM1Velocity,
} from './radM1Types'

const NG = 2
const NVR = 4 // radiation: eK, Fx, Fy, Fz
const NVM = 7 // GRMHD: D, Sx, Sy, Sz, e, By, Bz

// ARS(2,2,2) with γ = 1 + 1/√2: 2nd order, L-stable, GSA, and 0 < R(−x) ≤ 1 for all x ≥ 0.
const ARS_GAMMA = 1 + Math.SQRT1_2
const ARS_DELTA = Math.SQRT1_2 // 1 − 1/(2γ) = 1/√2

const makeArrays = (count: number, n: number) => Array.from({length: count}, () => new Float64Array(n))

function plmSlope(a: Float64Array, i: number, kind: 'constant' | 'minmod' | 'mc'): number {
  if (kind === 'constant') return 0
  const dl = a[i]! - a[i - 1]!, dr = a[i + 1]! - a[i]!
  if (dl * dr <= 0) return 0
  if (kind === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
  const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
  return dl > 0 ? m : -m
}

/** Compute asymptotic-preserving trapped-advection + Fick-diffusion radiation flux at a face (per unit proper volume). */
function computeApDiffusiveFlux(
  mL: RadM1Moments, mR: RadM1Moments,
  vL: RadM1Velocity, vR: RadM1Velocity,
  alphaL: number, alphaR: number,
  gF: GrmhdMetricSample,
  dx: number, kappaBar: number, closure: RadM1Closure,
  wL: RadM1Work, wR: RadM1Work,
  uL: Float64Array, uR: Float64Array, fL: Float64Array, fR: Float64Array,
  outFlux: Float64Array,
): void {
  const comL = eulerianToComovingRadiation(mL, vL, closure).moments
  const comR = eulerianToComovingRadiation(mR, vR, closure).moments
  const trapL = comovingToEulerianRadiation({E: comL.E, fx: 0, fy: 0, fz: 0}, vL, closure).moments
  const trapR = comovingToEulerianRadiation({E: comR.E, fx: 0, fy: 0, fz: 0}, vR, closure).moments

  evaluateRadM1(trapL, gF, wL, closure)
  evaluateRadM1(trapR, gF, wR, closure)
  packRadM1Conserved(wL, gF, uL); packRadM1Conserved(wR, gF, uR)
  packRadM1Flux(wL, gF, fL); packRadM1Flux(wR, gF, fR)

  const sqx = Math.sqrt(gF.gammaXX)
  const lamVL = (gF.alpha / sqx) * vL.vx - gF.betaX
  const lamVR = (gF.alpha / sqx) * vR.vx - gF.betaX
  const maxV = Math.max(Math.abs(lamVL), Math.abs(lamVR))

  for (let k = 0; k < NVR; k++)
    outFlux[k] = 0.5 * (fL[k]! + fR[k]!) - 0.5 * maxV * (uR[k]! - uL[k]!)

  // Fick diffusive correction in comoving frame, preserving Tolman–Ehrenfest α⁴ Ẽ = const
  const vxBar = 0.5 * (vL.vx + vR.vx), vyBar = 0.5 * (vL.vy + vR.vy), vzBar = 0.5 * (vL.vz + vR.vz)
  const v2Bar = Math.min(vxBar * vxBar + vyBar * vyBar + vzBar * vzBar, 1 - 1e-12)
  const Wbar = 1 / Math.sqrt(1 - v2Bar)
  const a4L = alphaL * alphaL * alphaL * alphaL
  const a4R = alphaR * alphaR * alphaR * alphaR
  const a4F = gF.alpha * gF.alpha * gF.alpha * gF.alpha
  const f1Tilde = -(a4R * comR.E - a4L * comL.E) / (3 * kappaBar * Wbar * a4F * sqx * dx)

  // Boost linear Fick tensor (R̃^{01} = R̃^{10} = f1Tilde) into Eulerian orthonormal frame
  const gFac = (Wbar * Wbar) / (Wbar + 1)
  const l11 = 1 + gFac * vxBar * vxBar
  const dE = 2 * Wbar * Wbar * vxBar * f1Tilde
  const dF1 = Wbar * (l11 + Wbar * vxBar * vxBar) * f1Tilde
  const dP11 = 2 * Wbar * vxBar * l11 * f1Tilde
  const dP12 = (Wbar * vyBar * l11 + Wbar * vxBar * gFac * vxBar * vyBar) * f1Tilde
  const dP13 = (Wbar * vzBar * l11 + Wbar * vxBar * gFac * vxBar * vzBar) * f1Tilde

  const dfFx = gF.alpha * dP11 - gF.betaX * sqx * dF1
  const dfEk = (gF.alpha * gF.alpha / sqx) * dF1 - gF.alpha * gF.betaX * dE - gF.betaX * dfFx
  const dfFy = gF.alpha * Math.sqrt(gF.gammaYY / gF.gammaXX) * dP12
  const dfFz = gF.alpha * Math.sqrt(gF.gammaZZ / gF.gammaXX) * dP13

  outFlux[0] = outFlux[0]! + dfEk
  outFlux[1] = outFlux[1]! + dfFx
  outFlux[2] = outFlux[2]! + dfFy
  outFlux[3] = outFlux[3]! + dfFz
}

// ---------------------------------------------------------------------------
// 1D Fixed-Background Relativistic M1 Radiation Transport Solver
// ---------------------------------------------------------------------------

export type RadM1Boundary =
  | {kind: 'outflow'}
  | {kind: 'periodic'}
  | {kind: 'reflecting'}
  | {kind: 'fixed', state: (x: number) => RadM1Moments}

export interface RadM1BackgroundState extends RadM1Velocity, RadM1Opacity {}

export interface RadM11DOptions {
  metric: GrmhdMetric
  xMin: number
  xMax: number
  cells: number
  /** Fixed matter background (or omit for vacuum transport). */
  background?: (x: number) => RadM1BackgroundState
  boundary?: {left?: RadM1Boundary, right?: RadM1Boundary}
  closure?: RadM1Closure
  riemann?: 'hll' | 'llf'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  integrator?: 'imex-euler' | 'imex-ars2'
  /** Asymptotic-preserving diffusion blend in optically thick cells. Default true. */
  asymptoticPreserving?: boolean
  /** Courant number for `stableStep`. Default 0.25 for `'imex-ars2'`, 0.4 for `'imex-euler'`. */
  cfl?: number
  /** Radiation energy floor (> 0). Without it a non-realizable update throws. */
  energyFloor?: number
}

export interface RadM1Diagnostics {
  time: number
  steps: number
  lastDt: number
  /** ∫ √γ (eK, F_x, F_y, F_z) dx over the interior. */
  totals: {energy: number, fluxX: number, fluxY: number, fluxZ: number}
  /** Discrete conservation residual per variable: (actual − expected) / scale. */
  budgetResidual: number[]
  minEnergy: number
  maxFluxFactor: number
  courant: number
  maxImplicitIterations: number
}

const RAD_PRIM = ['E', 'fx', 'fy', 'fz'] as const
export type RadM1ProfileName = typeof RAD_PRIM[number] | 'x' | 'fluxFactor'

export class RadM11D {
  readonly cells: number
  readonly dx: number
  readonly xMin: number
  readonly xMax: number
  readonly closure: RadM1Closure
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: 'constant' | 'minmod' | 'mc'
  readonly integrator: 'imex-euler' | 'imex-ars2'
  readonly asymptoticPreserving: boolean
  readonly cfl: number
  readonly energyFloor?: number
  time = 0
  steps = 0

  private readonly N: number
  private readonly xc: Float64Array
  private readonly gC: GrmhdMetricSample[] = []
  private readonly gF: GrmhdMetricSample[] = []
  private readonly sgC: Float64Array
  private readonly sgF: Float64Array
  private readonly bg: RadM1BackgroundState[] = []
  private readonly hasSource: boolean
  private readonly left: RadM1Boundary
  private readonly right: RadM1Boundary

  private Q: Float64Array[] // [eK, Fx, Fy, Fz] * sqrt(gamma)
  private readonly P: Float64Array[] // Eulerian orthonormal [E, fx/E, fy/E, fz/E]
  private readonly stage1: Float64Array[]
  private readonly pred: Float64Array[]
  private readonly backup: Float64Array[]
  private readonly L0: Float64Array[]
  private readonly L1: Float64Array[]
  private readonly flux: Float64Array[]

  private readonly work = [new RadM1Work(), new RadM1Work()]
  private readonly uL = new Float64Array(NVR)
  private readonly uR = new Float64Array(NVR)
  private readonly fL = new Float64Array(NVR)
  private readonly fR = new Float64Array(NVR)
  private readonly fDiff = new Float64Array(NVR)
  private faceSpeed = 0
  private stageBoundary: Float64Array = new Float64Array(NVR)
  private stageGeomSource: Float64Array = new Float64Array(NVR)
  private initialTotals: Float64Array = new Float64Array(NVR)
  private boundaryNet: Float64Array = new Float64Array(NVR)
  private geomIntegral: Float64Array = new Float64Array(NVR)
  private coupIntegral: Float64Array = new Float64Array(NVR)
  private lastDt = 0
  private courant = 0
  private maxImplicitIterations = 0

  constructor(o: RadM11DOptions) {
    const {xMin, xMax, cells} = o
    if (!(Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin) || !(Number.isInteger(cells) && cells >= 4 && cells <= 1 << 22))
      throw new RadM1Error('invalid-input', 'Need finite xMin < xMax and integer cells in [4, 4194304]')
    this.cells = cells; this.xMin = xMin; this.xMax = xMax; this.dx = (xMax - xMin) / cells; this.N = cells + 2 * NG
    this.closure = o.closure ?? 'levermore'
    this.riemann = o.riemann ?? 'hll'
    this.reconstruction = o.reconstruction ?? 'mc'
    this.integrator = o.integrator ?? 'imex-ars2'
    this.asymptoticPreserving = o.asymptoticPreserving ?? true
    this.cfl = o.cfl ?? (this.integrator === 'imex-ars2' ? 0.25 : 0.4)
    if (!(this.cfl > 0 && this.cfl <= 1)
      || !['levermore', 'minerbo', 'eddington'].includes(this.closure)
      || !['hll', 'llf'].includes(this.riemann)
      || !['constant', 'minmod', 'mc'].includes(this.reconstruction)
      || !['imex-euler', 'imex-ars2'].includes(this.integrator))
      throw new RadM1Error('invalid-input', 'Invalid closure, riemann, reconstruction, integrator or cfl')
    if (o.energyFloor !== undefined && !(Number.isFinite(o.energyFloor) && o.energyFloor > 0))
      throw new RadM1Error('invalid-input', 'energyFloor must be positive and finite')
    this.energyFloor = o.energyFloor

    this.left = o.boundary?.left ?? {kind: 'outflow'}
    this.right = o.boundary?.right ?? {kind: 'outflow'}
    if ((this.left.kind === 'periodic') !== (this.right.kind === 'periodic'))
      throw new RadM1Error('invalid-input', 'Periodic boundaries must be set on both sides')

    const N = this.N
    this.xc = new Float64Array(N); this.sgC = new Float64Array(N); this.sgF = new Float64Array(cells + 1)
    let anySource = false
    for (let i = 0; i < N; i++) {
      this.xc[i] = xMin + (i - NG + 0.5) * this.dx
      const g = o.metric.sample(this.xc[i]!, createMetricSample())
      if (!isValidMetricSample(g))
        throw new RadM1Error('invalid-metric', `Metric invalid at x = ${this.xc[i]}`, {x: this.xc[i]!})
      this.gC.push(g); this.sgC[i] = sqrtGamma(g)
      if (o.background) {
        const b = o.background(this.xc[i]!)
        const v2 = b.vx * b.vx + b.vy * b.vy + b.vz * b.vz
        if (!(v2 < 1 && Number.isFinite(v2 + b.kappaA + b.kappaS + b.equilibriumEnergy + (b.extraEmissivity ?? 0))
          && b.kappaA >= 0 && b.kappaS >= 0 && b.equilibriumEnergy >= 0 && (b.extraEmissivity ?? 0) >= 0))
          throw new RadM1Error('invalid-input', `Invalid background state at x = ${this.xc[i]}`, {x: this.xc[i]!})
        this.bg.push({...b, extraEmissivity: b.extraEmissivity ?? 0})
        if (b.kappaA > 0 || b.kappaS > 0 || (b.extraEmissivity ?? 0) > 0) anySource = true
      } else {
        this.bg.push({vx: 0, vy: 0, vz: 0, kappaA: 0, kappaS: 0, equilibriumEnergy: 0, extraEmissivity: 0})
      }
    }
    this.hasSource = anySource
    for (let j = 0; j <= cells; j++) {
      const x = xMin + j * this.dx, g = o.metric.sample(x, createMetricSample())
      if (!isValidMetricSample(g)) throw new RadM1Error('invalid-metric', `Metric invalid at face x = ${x}`, {x})
      this.gF.push(g); this.sgF[j] = sqrtGamma(g)
    }
    if (this.left.kind === 'periodic') this.checkPeriodicMetric(o.metric)

    this.Q = makeArrays(NVR, N); this.P = makeArrays(NVR, N)
    this.stage1 = makeArrays(NVR, N); this.pred = makeArrays(NVR, N); this.backup = makeArrays(NVR, N)
    this.L0 = makeArrays(NVR, N); this.L1 = makeArrays(NVR, N); this.flux = makeArrays(NVR, cells + 1)
  }

  private checkPeriodicMetric(metric: GrmhdMetric): void {
    const period = this.xMax - this.xMin, a = createMetricSample(), b = createMetricSample()
    for (const i of [0, 1, this.N - 2, this.N - 1]) {
      const x = this.xc[i]!, wrapped = i < NG ? x + period : x - period
      metric.sample(x, a); metric.sample(wrapped, b)
      for (const key of Object.keys(a) as (keyof GrmhdMetricSample)[])
        if (Math.abs(a[key] - b[key]) > 1e-12 * (1 + Math.abs(b[key])))
          throw new RadM1Error('invalid-metric', 'Periodic boundaries require a periodic metric', {x, field: key})
    }
  }

  get x(): Float64Array { return this.xc.slice(NG, NG + this.cells) }

  /** Initialize interior cells from Eulerian orthonormal moments (Ê, F̂^a). Resets time and conservation budget. */
  initialize(fn: (x: number) => RadM1Moments): void {
    for (let c = 0; c < this.cells; c++) {
      const i = c + NG, m = fn(this.xc[i]!)
      if (!isRealizableRadiation(m))
        throw new RadM1Error('non-realizable', `Non-realizable initial state at x = ${this.xc[i]}`, {x: this.xc[i]!})
      const cons = radOrthonormalToConserved(m, this.gC[i]!)
      const sg = this.sgC[i]!
      this.Q[0]![i] = sg * cons.eK; this.Q[1]![i] = sg * cons.fx; this.Q[2]![i] = sg * cons.fy; this.Q[3]![i] = sg * cons.fz
      this.P[0]![i] = m.E; this.P[1]![i] = m.fx / m.E; this.P[2]![i] = m.fy / m.E; this.P[3]![i] = m.fz / m.E
    }
    this.time = 0; this.steps = 0; this.lastDt = 0; this.courant = 0; this.maxImplicitIterations = 0
    this.boundaryNet.fill(0); this.geomIntegral.fill(0); this.coupIntegral.fill(0)
    this.initialTotals = this.totalsArray()
  }

  private totalsArray(): Float64Array {
    const t = new Float64Array(NVR)
    for (let k = 0; k < NVR; k++) {
      let s = 0
      for (let i = NG; i < NG + this.cells; i++) s += this.Q[k]![i]!
      t[k] = s * this.dx
    }
    return t
  }

  /** Eulerian orthonormal radiation moments (Ê, F̂^a) of interior cell `c`. */
  moments(c: number): RadM1Moments {
    const i = c + NG, E = this.P[0]![i]!
    return {E, fx: E * this.P[1]![i]!, fy: E * this.P[2]![i]!, fz: E * this.P[3]![i]!}
  }

  /** Coordinate evolved variables (eK, F_x, F_y, F_z) per unit proper volume of interior cell `c`. */
  conserved(c: number): RadM1Conserved {
    const i = c + NG, s = this.sgC[i]!
    return {eK: this.Q[0]![i]! / s, fx: this.Q[1]![i]! / s, fy: this.Q[2]![i]! / s, fz: this.Q[3]![i]! / s}
  }

  profile(name: RadM1ProfileName): Float64Array {
    if (name === 'x') return this.x
    const out = new Float64Array(this.cells)
    for (let c = 0; c < this.cells; c++) {
      const i = c + NG, E = this.P[0]![i]!
      if (name === 'E') out[c] = E
      else if (name === 'fx') out[c] = E * this.P[1]![i]!
      else if (name === 'fy') out[c] = E * this.P[2]![i]!
      else if (name === 'fz') out[c] = E * this.P[3]![i]!
      else out[c] = Math.hypot(this.P[1]![i]!, this.P[2]![i]!, this.P[3]![i]!)
    }
    return out
  }

  private unpackPrimitives(q: Float64Array[], allowClamp: boolean): void {
    for (let i = NG; i < NG + this.cells; i++) {
      const sg = this.sgC[i]!, g = this.gC[i]!
      const m = radConservedToOrthonormal(
        {eK: q[0]![i]! / sg, fx: q[1]![i]! / sg, fy: q[2]![i]! / sg, fz: q[3]![i]! / sg}, g,
      )
      let E = m.E, fx = m.fx, fy = m.fy, fz = m.fz
      if (!(E > 0 && Number.isFinite(E + fx + fy + fz))) {
        if (allowClamp && this.energyFloor) {
          E = this.energyFloor; fx = 0; fy = 0; fz = 0
          const c = radOrthonormalToConserved({E, fx, fy, fz}, g)
          q[0]![i] = sg * c.eK; q[1]![i] = sg * c.fx; q[2]![i] = sg * c.fy; q[3]![i] = sg * c.fz
        } else throw new RadM1Error('non-realizable', `Non-positive radiation energy at cell ${i - NG}`, {cell: i - NG, E})
      }
      const fMag = Math.hypot(fx, fy, fz)
      if (fMag > E) {
        if (fMag <= E * (1 + 1e-11) || (allowClamp && this.energyFloor)) {
          const s = (1 - 1e-13) * E / fMag
          fx *= s; fy *= s; fz *= s
          if (allowClamp) {
            const c = radOrthonormalToConserved({E, fx, fy, fz}, g)
            q[0]![i] = sg * c.eK; q[1]![i] = sg * c.fx; q[2]![i] = sg * c.fy; q[3]![i] = sg * c.fz
          }
        } else throw new RadM1Error('non-realizable', `Superluminal radiation flux |F|/E = ${fMag / E} at cell ${i - NG}`, {cell: i - NG, ratio: fMag / E})
      }
      this.P[0]![i] = E; this.P[1]![i] = fx / E; this.P[2]![i] = fy / E; this.P[3]![i] = fz / E
    }
  }

  private fillGhosts(): void {
    const n = this.cells
    for (const side of [0, 1]) {
      const bc = side === 0 ? this.left : this.right
      for (let m = 0; m < NG; m++) {
        const i = side === 0 ? m : NG + n + m
        if (bc.kind === 'periodic') {
          const src = side === 0 ? i + n : i - n
          for (let k = 0; k < NVR; k++) this.P[k]![i] = this.P[k]![src]!
        } else if (bc.kind === 'outflow') {
          const src = side === 0 ? NG : NG + n - 1
          for (let k = 0; k < NVR; k++) this.P[k]![i] = this.P[k]![src]!
        } else if (bc.kind === 'reflecting') {
          const src = side === 0 ? NG + (NG - 1 - m) : NG + n - 1 - m
          this.P[0]![i] = this.P[0]![src]!
          this.P[1]![i] = -this.P[1]![src]! // flip normal flux
          this.P[2]![i] = this.P[2]![src]!
          this.P[3]![i] = this.P[3]![src]!
        } else {
          const s = bc.state(this.xc[i]!)
          if (!isRealizableRadiation(s)) throw new RadM1Error('non-realizable', `Invalid fixed boundary state at x = ${this.xc[i]}`)
          this.P[0]![i] = s.E; this.P[1]![i] = s.fx / s.E; this.P[2]![i] = s.fy / s.E; this.P[3]![i] = s.fz / s.E
        }
      }
    }
  }

  maxSignalSpeed(): number {
    this.unpackPrimitives(this.Q, false)
    let s = 0
    for (let i = NG; i < NG + this.cells; i++) {
      const E = this.P[0]![i]!
      const m: RadM1Moments = {E, fx: E * this.P[1]![i]!, fy: E * this.P[2]![i]!, fz: E * this.P[3]![i]!}
      const sp = radM1CharacteristicSpeeds(m, this.gC[i]!, this.closure)
      s = Math.max(s, Math.abs(sp.minus), Math.abs(sp.plus))
    }
    return s
  }

  stableStep(): number {
    const s = this.maxSignalSpeed()
    return s > 0 ? this.cfl * this.dx / s : Infinity
  }

  private computeExplicitRhs(q: Float64Array[], out: Float64Array[]): void {
    this.unpackPrimitives(q, false)
    this.fillGhosts()
    const n = this.cells, P = this.P, F = this.flux
    const [wl, wr] = this.work as [RadM1Work, RadM1Work]
    let maxSpeed = 0

    const reconstruct = (i: number, sign: number): RadM1Moments => {
      const E = P[0]![i]! + sign * 0.5 * plmSlope(P[0]!, i, this.reconstruction)
      const g1 = P[1]![i]! + sign * 0.5 * plmSlope(P[1]!, i, this.reconstruction)
      const g2 = P[2]![i]! + sign * 0.5 * plmSlope(P[2]!, i, this.reconstruction)
      const g3 = P[3]![i]! + sign * 0.5 * plmSlope(P[3]!, i, this.reconstruction)
      const gMag = Math.hypot(g1, g2, g3)
      if (E > 0 && gMag <= 1 - 1e-13) return {E, fx: E * g1, fy: E * g2, fz: E * g3}
      // Fallback to valid cell-centre state
      const Ec = P[0]![i]!
      return {E: Ec, fx: Ec * P[1]![i]!, fy: Ec * P[2]![i]!, fz: Ec * P[3]![i]!}
    }

    for (let j = 0; j <= n; j++) {
      const iL = NG + j - 1, iR = NG + j, g = this.gF[j]!
      const mL = reconstruct(iL, 1), mR = reconstruct(iR, -1)
      evaluateRadM1(mL, g, wl, this.closure); evaluateRadM1(mR, g, wr, this.closure)
      packRadM1Conserved(wl, g, this.uL); packRadM1Conserved(wr, g, this.uR)
      packRadM1Flux(wl, g, this.fL); packRadM1Flux(wr, g, this.fR)

      const vl = radM1CharacteristicSpeeds(mL, g, this.closure)
      const vr = radM1CharacteristicSpeeds(mR, g, this.closure)
      const sL = Math.min(vl.minus, vr.minus), sR = Math.max(vl.plus, vr.plus)
      maxSpeed = Math.max(maxSpeed, Math.abs(sL), Math.abs(sR))

      // Harmonic mean opacity at face for AP blend
      let aAP = 1
      if (this.asymptoticPreserving && this.hasSource) {
        const bgL = this.bg[iL]!, bgR = this.bg[iR]!
        const kL = bgL.kappaA + bgL.kappaS, kR = bgR.kappaA + bgR.kappaS
        const kBar = (kL > 0 && kR > 0) ? (2 * kL * kR) / (kL + kR) : 0
        if (kBar > 0) {
          const tauF = kBar * Math.sqrt(g.gammaXX) * this.dx
          aAP = 1 / (1 + tauF * tauF)
          if (aAP < 1 - 1e-14) {
            const EcL = P[0]![iL]!, EcR = P[0]![iR]!
            const cL: RadM1Moments = {E: EcL, fx: EcL * P[1]![iL]!, fy: EcL * P[2]![iL]!, fz: EcL * P[3]![iL]!}
            const cR: RadM1Moments = {E: EcR, fx: EcR * P[1]![iR]!, fy: EcR * P[2]![iR]!, fz: EcR * P[3]![iR]!}
            computeApDiffusiveFlux(
              cL, cR, bgL, bgR, this.gC[iL]!.alpha, this.gC[iR]!.alpha, g,
              this.dx, kBar, this.closure, wl, wr,
              new Float64Array(NVR), new Float64Array(NVR), new Float64Array(NVR), new Float64Array(NVR),
              this.fDiff,
            )
          }
        }
      }

      const sg = this.sgF[j]!
      for (let k = 0; k < NVR; k++) {
        let fHyp: number
        if (this.riemann === 'llf') {
          const a = Math.max(Math.abs(sL), Math.abs(sR))
          fHyp = 0.5 * (this.fL[k]! + this.fR[k]!) - 0.5 * a * (this.uR[k]! - this.uL[k]!)
        } else if (sL >= 0) fHyp = this.fL[k]!
        else if (sR <= 0) fHyp = this.fR[k]!
        else fHyp = (sR * this.fL[k]! - sL * this.fR[k]! + sL * sR * (this.uR[k]! - this.uL[k]!)) / (sR - sL)
        const fTot = aAP < 1 - 1e-14 ? aAP * fHyp + (1 - aAP) * this.fDiff[k]! : fHyp
        F[k]![j] = sg * fTot
      }
    }

    this.faceSpeed = maxSpeed
    for (let k = 0; k < NVR; k++) {
      this.stageBoundary[k] = F[k]![n]! - F[k]![0]!
      this.stageGeomSource[k] = 0
    }
    for (let c = 0; c < n; c++) {
      const i = NG + c
      for (let k = 0; k < NVR; k++) out[k]![i] = -(F[k]![c + 1]! - F[k]![c]!) / this.dx
      const E = P[0]![i]!
      const mc: RadM1Moments = {E, fx: E * P[1]![i]!, fy: E * P[2]![i]!, fz: E * P[3]![i]!}
      evaluateRadM1(mc, this.gC[i]!, wl, this.closure)
      const src = this.sgC[i]! * radM1SourceFromWork(wl, this.gC[i]!)
      out[1]![i] = out[1]![i]! + src
      this.stageGeomSource[1] = this.stageGeomSource[1]! + src * this.dx
    }
  }

  /** Implicit local source solve over coordinate step `dtStage`: Q_out − Q_pred = dtStage · S(Q_out). */
  private applyImplicitSource(qPred: Float64Array[], qOut: Float64Array[], dtStage: number, coupDelta: Float64Array): void {
    coupDelta.fill(0)
    if (!this.hasSource || dtStage === 0) {
      for (let k = 0; k < NVR; k++) for (let i = NG; i < NG + this.cells; i++) qOut[k]![i] = qPred[k]![i]!
      return
    }
    for (let i = NG; i < NG + this.cells; i++) {
      const sg = this.sgC[i]!, g = this.gC[i]!, b = this.bg[i]!
      const cPred: RadM1Conserved = {eK: qPred[0]![i]! / sg, fx: qPred[1]![i]! / sg, fy: qPred[2]![i]! / sg, fz: qPred[3]![i]! / sg}
      if (b.kappaA === 0 && b.kappaS === 0 && (b.extraEmissivity ?? 0) === 0) {
        for (let k = 0; k < NVR; k++) qOut[k]![i] = qPred[k]![i]!
        continue
      }
      const mPred = radConservedToOrthonormal(cPred, g)
      const res = solveFixedBackgroundCore(
        mPred.E, mPred.fx, mPred.fy, mPred.fz,
        b.vx, b.vy, b.vz, b, g.alpha * dtStage, this.closure, 1e-13, 60,
      )
      if (res.iterations > this.maxImplicitIterations) this.maxImplicitIterations = res.iterations
      const cNew = radOrthonormalToConserved(res.moments, g)
      const qn = [sg * cNew.eK, sg * cNew.fx, sg * cNew.fy, sg * cNew.fz]
      for (let k = 0; k < NVR; k++) {
        coupDelta[k] = coupDelta[k]! + (qn[k]! - qPred[k]![i]!) * this.dx
        qOut[k]![i] = qn[k]!
      }
    }
  }

  /** Advance one IMEX step of size `dt`. Atomic: throws without modifying state on CFL violation or failure. */
  step(dt = this.stableStep()): number {
    if (!(Number.isFinite(dt) && dt > 0)) throw new RadM1Error('invalid-input', 'dt must be positive and finite')
    const n = this.cells, Q0 = this.Q
    for (let k = 0; k < NVR; k++) this.backup[k]!.set(Q0[k]!)
    const savedCourant = this.courant
    this.courant = 0

    try {
      const bnd = new Float64Array(NVR), geom = new Float64Array(NVR), coup = new Float64Array(NVR)
      if (this.integrator === 'imex-euler') {
        this.computeExplicitRhs(Q0, this.L0)
        const cflNum = this.faceSpeed * dt / this.dx
        if (cflNum > 1) throw new RadM1Error('cfl-violation', `Courant number ${cflNum} exceeds 1`, {courant: cflNum})
        this.courant = cflNum
        for (let k = 0; k < NVR; k++) {
          bnd[k] = dt * this.stageBoundary[k]!
          geom[k] = dt * this.stageGeomSource[k]!
          for (let i = NG; i < NG + n; i++) this.pred[k]![i] = Q0[k]![i]! + dt * this.L0[k]![i]!
        }
        this.applyImplicitSource(this.pred, Q0, dt, coup)
      } else {
        // ARS(2,2,2) with γ = 1 + 1/√2, δ = 1/√2 (2nd order, L-stable, GSA, monotone 0 < R(−x) ≤ 1)
        const g = ARS_GAMMA, d = ARS_DELTA
        // Stage 1: Q^(1) = Q^n + γ dt F(Q^n) + γ dt S(Q^(1))
        this.computeExplicitRhs(Q0, this.L0)
        const cfl0 = this.faceSpeed * dt / this.dx
        if (cfl0 > 1) throw new RadM1Error('cfl-violation', `Courant number ${cfl0} exceeds 1`, {courant: cfl0})
        this.courant = cfl0
        const bnd0 = this.stageBoundary.slice(), geom0 = this.stageGeomSource.slice()
        for (let k = 0; k < NVR; k++)
          for (let i = NG; i < NG + n; i++) this.pred[k]![i] = Q0[k]![i]! + g * dt * this.L0[k]![i]!
        const coup1 = new Float64Array(NVR)
        this.applyImplicitSource(this.pred, this.stage1, g * dt, coup1)

        // Stage 2: Q^* = Q^n + δ dt F^0 + (1−δ) dt F^1 + (1−γ)/γ (Q^(1) − Q_pred1)
        this.computeExplicitRhs(this.stage1, this.L1)
        const cfl1 = this.faceSpeed * dt / this.dx
        if (cfl1 > 1) throw new RadM1Error('cfl-violation', `Courant number ${cfl1} exceeds 1`, {courant: cfl1})
        this.courant = Math.max(this.courant, cfl1)
        const bnd1 = this.stageBoundary.slice(), geom1 = this.stageGeomSource.slice()

        const s1Weight = (1 - g) / g
        for (let k = 0; k < NVR; k++) {
          for (let i = NG; i < NG + n; i++) {
            const dtS1 = this.stage1[k]![i]! - this.pred[k]![i]!
            this.pred[k]![i] = Q0[k]![i]! + d * dt * this.L0[k]![i]! + (1 - d) * dt * this.L1[k]![i]! + s1Weight * dtS1
          }
        }
        const coup2 = new Float64Array(NVR)
        this.applyImplicitSource(this.pred, Q0, g * dt, coup2)

        for (let k = 0; k < NVR; k++) {
          bnd[k] = dt * (d * bnd0[k]! + (1 - d) * bnd1[k]!)
          geom[k] = dt * (d * geom0[k]! + (1 - d) * geom1[k]!)
          coup[k] = s1Weight * coup1[k]! + coup2[k]!
        }
      }

      this.unpackPrimitives(Q0, true)
      for (let k = 0; k < NVR; k++) {
        this.boundaryNet[k] = this.boundaryNet[k]! + bnd[k]!
        this.geomIntegral[k] = this.geomIntegral[k]! + geom[k]!
        this.coupIntegral[k] = this.coupIntegral[k]! + coup[k]!
      }
      this.time += dt; this.steps++; this.lastDt = dt
      return dt
    } catch (err) {
      for (let k = 0; k < NVR; k++) Q0[k]!.set(this.backup[k]!)
      this.courant = savedCourant
      try { this.unpackPrimitives(Q0, false) } catch { /* ignore */ }
      throw err
    }
  }

  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 1_000_000
    if (!Number.isFinite(tEnd) || tEnd < this.time)
      throw new RadM1Error('invalid-input', 'tEnd must be finite and not before current time')
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) throw new RadM1Error('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  diagnostics(): RadM1Diagnostics {
    const t = this.totalsArray(), residual: number[] = []
    let sysE = 0
    for (let i = NG; i < NG + this.cells; i++) sysE += Math.abs(this.Q[0]![i]!) * this.dx
    for (let k = 0; k < NVR; k++) {
      let l1 = 0
      for (let i = NG; i < NG + this.cells; i++) l1 += Math.abs(this.Q[k]![i]!) * this.dx
      const expected = this.initialTotals[k]! - this.boundaryNet[k]! + this.geomIntegral[k]! + this.coupIntegral[k]!
      const scale = Math.max(l1, Math.abs(this.initialTotals[k]!), Math.abs(this.boundaryNet[k]!),
        Math.abs(this.geomIntegral[k]!), Math.abs(this.coupIntegral[k]!), 1e-14 * sysE, Number.MIN_VALUE)
      residual.push((t[k]! - expected) / scale)
    }
    let minE = Infinity, maxF = 0
    for (let i = NG; i < NG + this.cells; i++) {
      minE = Math.min(minE, this.P[0]![i]!)
      maxF = Math.max(maxF, Math.hypot(this.P[1]![i]!, this.P[2]![i]!, this.P[3]![i]!))
    }
    return {
      time: this.time, steps: this.steps, lastDt: this.lastDt,
      totals: {energy: t[0]!, fluxX: t[1]!, fluxY: t[2]!, fluxZ: t[3]!},
      budgetResidual: residual, minEnergy: minE, maxFluxFactor: maxF,
      courant: this.courant, maxImplicitIterations: this.maxImplicitIterations,
    }
  }
}

// ---------------------------------------------------------------------------
// Coupled 1D GRMHD + Grey M1 Radiation-Hydrodynamics Solver
// ---------------------------------------------------------------------------

export interface CoupledGrmhdRadM1Options {
  metric: GrmhdMetric
  eos: GrmhdEos
  thermal: RadM1ThermalModel
  xMin: number
  xMax: number
  cells: number
  /** Φ = √γ B^x, constant in x and t. Default 0. */
  magneticFlux?: number
  boundary?: {
    left?: {matter: GrmhdBoundary, radiation: RadM1Boundary}
    right?: {matter: GrmhdBoundary, radiation: RadM1Boundary}
  }
  closure?: RadM1Closure
  riemann?: 'hll' | 'llf'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  integrator?: 'imex-euler' | 'imex-ars2'
  asymptoticPreserving?: boolean
  cfl?: number
}

export interface CoupledGrmhdRadM1Diagnostics {
  time: number
  steps: number
  lastDt: number
  matterTotals: {mass: number, momentumX: number, momentumY: number, momentumZ: number, energy: number}
  radiationTotals: {energy: number, fluxX: number, fluxY: number, fluxZ: number}
  /** Combined total conserved integrals: mass D, total Killing energy (e + eK), total momentum (S_j + F_j). */
  combinedTotals: {mass: number, totalEnergy: number, totalMomentumX: number, totalMomentumY: number, totalMomentumZ: number}
  /** Relative discrete conservation residuals for [D, S_x+F_x, S_y+F_y, S_z+F_z, e+eK]. Coupling cancels identically. */
  combinedBudgetResidual: number[]
  courant: number
  maxImplicitIterations: number
}

const MAT_PRIM = ['rho', 'p', 'vx', 'vy', 'vz', 'by', 'bz'] as const

export class CoupledGrmhdRadM11D {
  readonly cells: number
  readonly dx: number
  readonly eos: GrmhdEos
  readonly thermal: RadM1ThermalModel
  readonly xMin: number
  readonly xMax: number
  readonly magneticFlux: number
  readonly closure: RadM1Closure
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: 'constant' | 'minmod' | 'mc'
  readonly integrator: 'imex-euler' | 'imex-ars2'
  readonly asymptoticPreserving: boolean
  readonly cfl: number
  time = 0
  steps = 0

  private readonly N: number
  private readonly xc: Float64Array
  private readonly gC: GrmhdMetricSample[] = []
  private readonly gF: GrmhdMetricSample[] = []
  private readonly sgC: Float64Array
  private readonly sgF: Float64Array
  private readonly bxC: Float64Array
  private readonly bxF: Float64Array
  private readonly leftMat: GrmhdBoundary
  private readonly rightMat: GrmhdBoundary
  private readonly leftRad: RadM1Boundary
  private readonly rightRad: RadM1Boundary

  private QM: Float64Array[] // 7 GRMHD conserved * sqrt(gamma)
  private PM: Float64Array[] // 7 GRMHD primitives [rho, p, vx, vy, vz, by, bz]
  private QR: Float64Array[] // 4 Rad conserved * sqrt(gamma)
  private PR: Float64Array[] // 4 Rad orthonormal [E, fx/E, fy/E, fz/E]

  private readonly mStage1: Float64Array[]; private readonly mPred: Float64Array[]; private readonly mBack: Float64Array[]
  private readonly mL0: Float64Array[]; private readonly mL1: Float64Array[]; private readonly mFlux: Float64Array[]
  private readonly rStage1: Float64Array[]; private readonly rPred: Float64Array[]; private readonly rBack: Float64Array[]
  private readonly rL0: Float64Array[]; private readonly rL1: Float64Array[]; private readonly rFlux: Float64Array[]

  private readonly mWork = [new GrmhdWork(), new GrmhdWork()]
  private readonly rWork = [new RadM1Work(), new RadM1Work()]
  private readonly uML = new Float64Array(NVM); private readonly uMR = new Float64Array(NVM)
  private readonly fML = new Float64Array(NVM); private readonly fMR = new Float64Array(NVM)
  private readonly uRL = new Float64Array(NVR); private readonly uRR = new Float64Array(NVR)
  private readonly fRL = new Float64Array(NVR); private readonly fRR = new Float64Array(NVR)
  private readonly fDiff = new Float64Array(NVR)

  private faceSpeed = 0
  private stageBndComb: Float64Array = new Float64Array(5) // D, Sx+Fx, Sy+Fy, Sz+Fz, e+eK
  private stageGeomComb: Float64Array = new Float64Array(5)
  private initialComb: Float64Array = new Float64Array(5)
  private bndComb: Float64Array = new Float64Array(5)
  private geomComb: Float64Array = new Float64Array(5)
  private lastDt = 0
  private courant = 0
  private maxImplicitIterations = 0

  constructor(o: CoupledGrmhdRadM1Options) {
    const {xMin, xMax, cells} = o
    if (!(Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin) || !(Number.isInteger(cells) && cells >= 4 && cells <= 1 << 22))
      throw new RadM1Error('invalid-input', 'Need finite xMin < xMax and integer cells in [4, 4194304]')
    this.eos = o.eos; this.thermal = o.thermal
    this.cells = cells; this.xMin = xMin; this.xMax = xMax; this.dx = (xMax - xMin) / cells; this.N = cells + 2 * NG
    this.magneticFlux = o.magneticFlux ?? 0
    this.closure = o.closure ?? 'levermore'
    this.riemann = o.riemann ?? 'hll'
    this.reconstruction = o.reconstruction ?? 'mc'
    this.integrator = o.integrator ?? 'imex-ars2'
    this.asymptoticPreserving = o.asymptoticPreserving ?? true
    this.cfl = o.cfl ?? (this.integrator === 'imex-ars2' ? 0.25 : 0.4)
    this.leftMat = o.boundary?.left?.matter ?? {kind: 'outflow'}
    this.rightMat = o.boundary?.right?.matter ?? {kind: 'outflow'}
    this.leftRad = o.boundary?.left?.radiation ?? {kind: 'outflow'}
    this.rightRad = o.boundary?.right?.radiation ?? {kind: 'outflow'}
    if ((this.leftMat.kind === 'periodic') !== (this.rightMat.kind === 'periodic')
      || (this.leftRad.kind === 'periodic') !== (this.rightRad.kind === 'periodic'))
      throw new RadM1Error('invalid-input', 'Periodic boundaries must be set on both sides')

    const N = this.N
    this.xc = new Float64Array(N); this.sgC = new Float64Array(N); this.bxC = new Float64Array(N)
    this.sgF = new Float64Array(cells + 1); this.bxF = new Float64Array(cells + 1)
    for (let i = 0; i < N; i++) {
      this.xc[i] = xMin + (i - NG + 0.5) * this.dx
      const g = o.metric.sample(this.xc[i]!, createMetricSample())
      if (!isValidMetricSample(g)) throw new RadM1Error('invalid-metric', `Metric invalid at x = ${this.xc[i]}`)
      this.gC.push(g); this.sgC[i] = sqrtGamma(g); this.bxC[i] = this.magneticFlux / this.sgC[i]!
    }
    for (let j = 0; j <= cells; j++) {
      const x = xMin + j * this.dx, g = o.metric.sample(x, createMetricSample())
      if (!isValidMetricSample(g)) throw new RadM1Error('invalid-metric', `Metric invalid at face x = ${x}`)
      this.gF.push(g); this.sgF[j] = sqrtGamma(g); this.bxF[j] = this.magneticFlux / this.sgF[j]!
    }

    this.QM = makeArrays(NVM, N); this.PM = makeArrays(NVM, N)
    this.QR = makeArrays(NVR, N); this.PR = makeArrays(NVR, N)
    this.mStage1 = makeArrays(NVM, N); this.mPred = makeArrays(NVM, N); this.mBack = makeArrays(NVM, N)
    this.mL0 = makeArrays(NVM, N); this.mL1 = makeArrays(NVM, N); this.mFlux = makeArrays(NVM, cells + 1)
    this.rStage1 = makeArrays(NVR, N); this.rPred = makeArrays(NVR, N); this.rBack = makeArrays(NVR, N)
    this.rL0 = makeArrays(NVR, N); this.rL1 = makeArrays(NVR, N); this.rFlux = makeArrays(NVR, cells + 1)
  }

  get x(): Float64Array { return this.xc.slice(NG, NG + this.cells) }

  /** Initialize coupled matter (coordinate GRMHD primitives) and radiation (Eulerian orthonormal moments). */
  initialize(fn: (x: number) => {matter: GrmhdPrimitiveInput, radiation: RadM1Moments}): void {
    const uM = new Float64Array(NVM), w = this.mWork[0]!
    for (let c = 0; c < this.cells; c++) {
      const i = c + NG, {matter, radiation} = fn(this.xc[i]!)
      const mp: GrmhdPrimitive = {...matter, bx: this.bxC[i]!}
      if (!evaluateGrmhd(mp, this.gC[i]!, this.eos, w))
        throw new RadM1Error('invalid-state', `Invalid initial GRMHD state at x = ${this.xc[i]}`)
      if (!isRealizableRadiation(radiation))
        throw new RadM1Error('non-realizable', `Non-realizable initial radiation state at x = ${this.xc[i]}`)
      packConserved(w, mp, this.gC[i]!, uM)
      const sg = this.sgC[i]!
      for (let k = 0; k < NVM; k++) {
        this.QM[k]![i] = sg * uM[k]!
        this.PM[k]![i] = (matter as Record<string, number>)[MAT_PRIM[k]!]!
      }
      const rc = radOrthonormalToConserved(radiation, this.gC[i]!)
      this.QR[0]![i] = sg * rc.eK; this.QR[1]![i] = sg * rc.fx; this.QR[2]![i] = sg * rc.fy; this.QR[3]![i] = sg * rc.fz
      this.PR[0]![i] = radiation.E; this.PR[1]![i] = radiation.fx / radiation.E
      this.PR[2]![i] = radiation.fy / radiation.E; this.PR[3]![i] = radiation.fz / radiation.E
    }
    this.time = 0; this.steps = 0; this.lastDt = 0; this.courant = 0; this.maxImplicitIterations = 0
    this.bndComb.fill(0); this.geomComb.fill(0)
    this.initialComb = this.combinedTotalsArray()
  }

  private combinedTotalsArray(): Float64Array {
    const t = new Float64Array(5)
    for (let i = NG; i < NG + this.cells; i++) {
      t[0] = t[0]! + this.QM[0]![i]! * this.dx
      t[1] = t[1]! + (this.QM[1]![i]! + this.QR[1]![i]!) * this.dx
      t[2] = t[2]! + (this.QM[2]![i]! + this.QR[2]![i]!) * this.dx
      t[3] = t[3]! + (this.QM[3]![i]! + this.QR[3]![i]!) * this.dx
      t[4] = t[4]! + (this.QM[4]![i]! + this.QR[0]![i]!) * this.dx
    }
    return t
  }

  matterPrimitive(c: number): GrmhdPrimitive {
    const i = c + NG, P = this.PM
    return {rho: P[0]![i]!, p: P[1]![i]!, vx: P[2]![i]!, vy: P[3]![i]!, vz: P[4]![i]!, bx: this.bxC[i]!, by: P[5]![i]!, bz: P[6]![i]!}
  }

  radiationMoments(c: number): RadM1Moments {
    const i = c + NG, E = this.PR[0]![i]!
    return {E, fx: E * this.PR[1]![i]!, fy: E * this.PR[2]![i]!, fz: E * this.PR[3]![i]!}
  }

  temperature(c: number): number {
    const i = c + NG
    return this.thermal.temperatureScale * this.PM[1]![i]! / this.PM[0]![i]!
  }

  private recoverAll(qM: Float64Array[], qR: Float64Array[]): void {
    const u: GrmhdConserved = {D: 0, sx: 0, sy: 0, sz: 0, e: 0, bx: 0, by: 0, bz: 0}
    for (let i = NG; i < NG + this.cells; i++) {
      const sg = this.sgC[i]!, g = this.gC[i]!
      u.D = qM[0]![i]! / sg; u.sx = qM[1]![i]! / sg; u.sy = qM[2]![i]! / sg; u.sz = qM[3]![i]! / sg; u.e = qM[4]![i]! / sg
      u.bx = this.bxC[i]!; u.by = qM[5]![i]! / sg; u.bz = qM[6]![i]! / sg
      const r = recoverPrimitive(u, g, this.eos)
      if (!r.ok) throw new RadM1Error('invalid-state', `GRMHD recovery failed in cell ${i - NG}: ${r.detail}`)
      const p = r.primitive
      this.PM[0]![i] = p.rho; this.PM[1]![i] = p.p; this.PM[2]![i] = p.vx; this.PM[3]![i] = p.vy; this.PM[4]![i] = p.vz
      this.PM[5]![i] = p.by; this.PM[6]![i] = p.bz

      const m = radConservedToOrthonormal(
        {eK: qR[0]![i]! / sg, fx: qR[1]![i]! / sg, fy: qR[2]![i]! / sg, fz: qR[3]![i]! / sg}, g,
      )
      if (!isRealizableRadiation(m, 1 + 1e-11))
        throw new RadM1Error('non-realizable', `Radiation state non-realizable in cell ${i - NG}`, {E: m.E})
      const fMag = Math.hypot(m.fx, m.fy, m.fz)
      const clamp = fMag > m.E ? (1 - 1e-13) * m.E / fMag : 1
      this.PR[0]![i] = m.E; this.PR[1]![i] = m.fx * clamp / m.E; this.PR[2]![i] = m.fy * clamp / m.E; this.PR[3]![i] = m.fz * clamp / m.E
    }
  }

  private fillGhosts(): void {
    const n = this.cells
    for (const side of [0, 1]) {
      const mBc = side === 0 ? this.leftMat : this.rightMat
      const rBc = side === 0 ? this.leftRad : this.rightRad
      for (let m = 0; m < NG; m++) {
        const i = side === 0 ? m : NG + n + m
        for (let k = 0; k < NVM; k++) {
          if (mBc.kind === 'periodic') this.PM[k]![i] = this.PM[k]![side === 0 ? i + n : i - n]!
          else if (mBc.kind === 'outflow') this.PM[k]![i] = this.PM[k]![side === 0 ? NG : NG + n - 1]!
        }
        if (mBc.kind === 'fixed') {
          const s = mBc.state(this.xc[i]!) as Record<string, number>
          for (let k = 0; k < NVM; k++) this.PM[k]![i] = s[MAT_PRIM[k]!]!
        }

        if (rBc.kind === 'periodic') {
          const src = side === 0 ? i + n : i - n
          for (let k = 0; k < NVR; k++) this.PR[k]![i] = this.PR[k]![src]!
        } else if (rBc.kind === 'outflow') {
          const src = side === 0 ? NG : NG + n - 1
          for (let k = 0; k < NVR; k++) this.PR[k]![i] = this.PR[k]![src]!
        } else if (rBc.kind === 'reflecting') {
          const src = side === 0 ? NG + (NG - 1 - m) : NG + n - 1 - m
          this.PR[0]![i] = this.PR[0]![src]!; this.PR[1]![i] = -this.PR[1]![src]!
          this.PR[2]![i] = this.PR[2]![src]!; this.PR[3]![i] = this.PR[3]![src]!
        } else {
          const s = rBc.state(this.xc[i]!)
          this.PR[0]![i] = s.E; this.PR[1]![i] = s.fx / s.E; this.PR[2]![i] = s.fy / s.E; this.PR[3]![i] = s.fz / s.E
        }
      }
    }
  }

  maxSignalSpeed(): number {
    this.recoverAll(this.QM, this.QR)
    let s = 0
    const w = this.mWork[0]!
    for (let i = NG; i < NG + this.cells; i++) {
      const p: GrmhdPrimitive = {
        rho: this.PM[0]![i]!, p: this.PM[1]![i]!, vx: this.PM[2]![i]!, vy: this.PM[3]![i]!, vz: this.PM[4]![i]!,
        bx: this.bxC[i]!, by: this.PM[5]![i]!, bz: this.PM[6]![i]!,
      }
      if (evaluateGrmhd(p, this.gC[i]!, this.eos, w)) {
        const vm = wavespeedsFromWork(w, this.gC[i]!, this.eos, p.p)
        s = Math.max(s, Math.abs(vm.minus), Math.abs(vm.plus))
      }
      const E = this.PR[0]![i]!
      const vr = radM1CharacteristicSpeeds(
        {E, fx: E * this.PR[1]![i]!, fy: E * this.PR[2]![i]!, fz: E * this.PR[3]![i]!}, this.gC[i]!, this.closure,
      )
      s = Math.max(s, Math.abs(vr.minus), Math.abs(vr.plus))
    }
    return s
  }

  stableStep(): number {
    const s = this.maxSignalSpeed()
    return s > 0 ? this.cfl * this.dx / s : Infinity
  }

  private computeExplicitRhs(qM: Float64Array[], qR: Float64Array[], outM: Float64Array[], outR: Float64Array[]): void {
    this.recoverAll(qM, qR)
    this.fillGhosts()
    const n = this.cells
    const [mwl, mwr] = this.mWork as [GrmhdWork, GrmhdWork]
    const [rwl, rwr] = this.rWork as [RadM1Work, RadM1Work]
    let maxSpeed = 0

    const reconMat = (i: number, sign: number, bx: number): GrmhdPrimitive => {
      const vals = [0, 0, 0, 0, 0, 0, 0]
      for (let k = 0; k < NVM; k++) vals[k] = this.PM[k]![i]! + sign * 0.5 * plmSlope(this.PM[k]!, i, this.reconstruction)
      return {rho: vals[0]!, p: vals[1]!, vx: vals[2]!, vy: vals[3]!, vz: vals[4]!, bx, by: vals[5]!, bz: vals[6]!}
    }
    const reconRad = (i: number, sign: number): RadM1Moments => {
      const E = this.PR[0]![i]! + sign * 0.5 * plmSlope(this.PR[0]!, i, this.reconstruction)
      const g1 = this.PR[1]![i]! + sign * 0.5 * plmSlope(this.PR[1]!, i, this.reconstruction)
      const g2 = this.PR[2]![i]! + sign * 0.5 * plmSlope(this.PR[2]!, i, this.reconstruction)
      const g3 = this.PR[3]![i]! + sign * 0.5 * plmSlope(this.PR[3]!, i, this.reconstruction)
      if (E > 0 && Math.hypot(g1, g2, g3) <= 1 - 1e-13) return {E, fx: E * g1, fy: E * g2, fz: E * g3}
      const Ec = this.PR[0]![i]!
      return {E: Ec, fx: Ec * this.PR[1]![i]!, fy: Ec * this.PR[2]![i]!, fz: Ec * this.PR[3]![i]!}
    }

    for (let j = 0; j <= n; j++) {
      const iL = NG + j - 1, iR = NG + j, g = this.gF[j]!, bx = this.bxF[j]!, sg = this.sgF[j]!

      // --- GRMHD face flux ---
      let pl = reconMat(iL, 1, bx), pr = reconMat(iR, -1, bx)
      if (!evaluateGrmhd(pl, g, this.eos, mwl)) {
        pl = reconMat(iL, 0, bx)
        if (!evaluateGrmhd(pl, g, this.eos, mwl)) throw new RadM1Error('invalid-state', `Unphysical GRMHD face state at j=${j}`)
      }
      if (!evaluateGrmhd(pr, g, this.eos, mwr)) {
        pr = reconMat(iR, 0, bx)
        if (!evaluateGrmhd(pr, g, this.eos, mwr)) throw new RadM1Error('invalid-state', `Unphysical GRMHD face state at j=${j}`)
      }
      packConserved(mwl, pl, g, this.uML); packConserved(mwr, pr, g, this.uMR)
      packFlux(mwl, pl, g, this.fML); packFlux(mwr, pr, g, this.fMR)
      const vml = wavespeedsFromWork(mwl, g, this.eos, pl.p), vmr = wavespeedsFromWork(mwr, g, this.eos, pr.p)
      const sML = Math.min(vml.minus, vmr.minus), sMR = Math.max(vml.plus, vmr.plus)
      maxSpeed = Math.max(maxSpeed, Math.abs(sML), Math.abs(sMR))
      for (let k = 0; k < NVM; k++) {
        let f: number
        if (this.riemann === 'llf') {
          const a = Math.max(Math.abs(sML), Math.abs(sMR))
          f = 0.5 * (this.fML[k]! + this.fMR[k]!) - 0.5 * a * (this.uMR[k]! - this.uML[k]!)
        } else if (sML >= 0) f = this.fML[k]!
        else if (sMR <= 0) f = this.fMR[k]!
        else f = (sMR * this.fML[k]! - sML * this.fMR[k]! + sML * sMR * (this.uMR[k]! - this.uML[k]!)) / (sMR - sML)
        this.mFlux[k]![j] = sg * f
      }

      // --- Radiation M1 face flux (with AP optically thick diffusion blend) ---
      const mL = reconRad(iL, 1), mR = reconRad(iR, -1)
      evaluateRadM1(mL, g, rwl, this.closure); evaluateRadM1(mR, g, rwr, this.closure)
      packRadM1Conserved(rwl, g, this.uRL); packRadM1Conserved(rwr, g, this.uRR)
      packRadM1Flux(rwl, g, this.fRL); packRadM1Flux(rwr, g, this.fRR)
      const vrl = radM1CharacteristicSpeeds(mL, g, this.closure), vrr = radM1CharacteristicSpeeds(mR, g, this.closure)
      const sRL = Math.min(vrl.minus, vrr.minus), sRR = Math.max(vrl.plus, vrr.plus)
      maxSpeed = Math.max(maxSpeed, Math.abs(sRL), Math.abs(sRR))

      let aAP = 1
      if (this.asymptoticPreserving) {
        const rhoL = this.PM[0]![iL]!, TL = this.thermal.temperatureScale * this.PM[1]![iL]! / rhoL
        const rhoR = this.PM[0]![iR]!, TR = this.thermal.temperatureScale * this.PM[1]![iR]! / rhoR
        const opL = this.thermal.opacity(rhoL, TL), opR = this.thermal.opacity(rhoR, TR)
        const kL = opL.kappaA + opL.kappaS, kR = opR.kappaA + opR.kappaS
        const kBar = (kL > 0 && kR > 0) ? (2 * kL * kR) / (kL + kR) : 0
        if (kBar > 0) {
          const tauF = kBar * Math.sqrt(g.gammaXX) * this.dx
          aAP = 1 / (1 + tauF * tauF)
          if (aAP < 1 - 1e-14) {
            const gL = this.gC[iL]!, gR = this.gC[iR]!
            const vHatL: RadM1Velocity = {vx: this.PM[2]![iL]! * Math.sqrt(gL.gammaXX), vy: this.PM[3]![iL]! * Math.sqrt(gL.gammaYY), vz: this.PM[4]![iL]! * Math.sqrt(gL.gammaZZ)}
            const vHatR: RadM1Velocity = {vx: this.PM[2]![iR]! * Math.sqrt(gR.gammaXX), vy: this.PM[3]![iR]! * Math.sqrt(gR.gammaYY), vz: this.PM[4]![iR]! * Math.sqrt(gR.gammaZZ)}
            const EcL = this.PR[0]![iL]!, EcR = this.PR[0]![iR]!
            const cL: RadM1Moments = {E: EcL, fx: EcL * this.PR[1]![iL]!, fy: EcL * this.PR[2]![iL]!, fz: EcL * this.PR[3]![iL]!}
            const cR: RadM1Moments = {E: EcR, fx: EcR * this.PR[1]![iR]!, fy: EcR * this.PR[2]![iR]!, fz: EcR * this.PR[3]![iR]!}
            computeApDiffusiveFlux(
              cL, cR, vHatL, vHatR, gL.alpha, gR.alpha, g,
              this.dx, kBar, this.closure, rwl, rwr,
              new Float64Array(NVR), new Float64Array(NVR), new Float64Array(NVR), new Float64Array(NVR),
              this.fDiff,
            )
          }
        }
      }

      for (let k = 0; k < NVR; k++) {
        let fHyp: number
        if (this.riemann === 'llf') {
          const a = Math.max(Math.abs(sRL), Math.abs(sRR))
          fHyp = 0.5 * (this.fRL[k]! + this.fRR[k]!) - 0.5 * a * (this.uRR[k]! - this.uRL[k]!)
        } else if (sRL >= 0) fHyp = this.fRL[k]!
        else if (sRR <= 0) fHyp = this.fRR[k]!
        else fHyp = (sRR * this.fRL[k]! - sRL * this.fRR[k]! + sRL * sRR * (this.uRR[k]! - this.uRL[k]!)) / (sRR - sRL)
        this.rFlux[k]![j] = sg * (aAP < 1 - 1e-14 ? aAP * fHyp + (1 - aAP) * this.fDiff[k]! : fHyp)
      }
    }

    this.faceSpeed = maxSpeed
    this.stageBndComb[0] = this.mFlux[0]![n]! - this.mFlux[0]![0]!
    this.stageBndComb[1] = (this.mFlux[1]![n]! + this.rFlux[1]![n]!) - (this.mFlux[1]![0]! + this.rFlux[1]![0]!)
    this.stageBndComb[2] = (this.mFlux[2]![n]! + this.rFlux[2]![n]!) - (this.mFlux[2]![0]! + this.rFlux[2]![0]!)
    this.stageBndComb[3] = (this.mFlux[3]![n]! + this.rFlux[3]![n]!) - (this.mFlux[3]![0]! + this.rFlux[3]![0]!)
    this.stageBndComb[4] = (this.mFlux[4]![n]! + this.rFlux[0]![n]!) - (this.mFlux[4]![0]! + this.rFlux[0]![0]!)
    this.stageGeomComb.fill(0)

    for (let c = 0; c < n; c++) {
      const i = NG + c
      for (let k = 0; k < NVM; k++) outM[k]![i] = -(this.mFlux[k]![c + 1]! - this.mFlux[k]![c]!) / this.dx
      for (let k = 0; k < NVR; k++) outR[k]![i] = -(this.rFlux[k]![c + 1]! - this.rFlux[k]![c]!) / this.dx

      const pc: GrmhdPrimitive = {
        rho: this.PM[0]![i]!, p: this.PM[1]![i]!, vx: this.PM[2]![i]!, vy: this.PM[3]![i]!, vz: this.PM[4]![i]!,
        bx: this.bxC[i]!, by: this.PM[5]![i]!, bz: this.PM[6]![i]!,
      }
      evaluateGrmhd(pc, this.gC[i]!, this.eos, mwl)
      const sM = this.sgC[i]! * sourceFromWork(mwl, this.gC[i]!)
      outM[1]![i] = outM[1]![i]! + sM

      const E = this.PR[0]![i]!
      evaluateRadM1({E, fx: E * this.PR[1]![i]!, fy: E * this.PR[2]![i]!, fz: E * this.PR[3]![i]!}, this.gC[i]!, rwl, this.closure)
      const sR = this.sgC[i]! * radM1SourceFromWork(rwl, this.gC[i]!)
      outR[1]![i] = outR[1]![i]! + sR

      this.stageGeomComb[1] = this.stageGeomComb[1]! + (sM + sR) * this.dx
    }
  }

  /** Implicit local conservative matter-radiation source solve cell-by-cell in Eulerian orthonormal frame. */
  private applyImplicitCoupled(
    mPred: Float64Array[], rPred: Float64Array[],
    mOut: Float64Array[], rOut: Float64Array[],
    dtStage: number,
  ): void {
    for (let i = NG; i < NG + this.cells; i++) {
      const sg = this.sgC[i]!, g = this.gC[i]!
      const mcPred: GrmhdConserved = {
        D: mPred[0]![i]! / sg, sx: mPred[1]![i]! / sg, sy: mPred[2]![i]! / sg, sz: mPred[3]![i]! / sg,
        e: mPred[4]![i]! / sg, bx: this.bxC[i]!, by: mPred[5]![i]! / sg, bz: mPred[6]![i]! / sg,
      }
      const rcPred: RadM1Conserved = {
        eK: rPred[0]![i]! / sg, fx: rPred[1]![i]! / sg, fy: rPred[2]![i]! / sg, fz: rPred[3]![i]! / sg,
      }
      const mOrthoPred = grmhdConservedToOrthonormal(mcPred, g)
      const rOrthoPred = radConservedToOrthonormal(rcPred, g)
      // Use current cell primitive (from PM) as smooth physical initial guess
      const sqx = Math.sqrt(g.gammaXX), sqy = Math.sqrt(g.gammaYY), sqz = Math.sqrt(g.gammaZZ)
      const guess = {
        rho: this.PM[0]![i]!, p: this.PM[1]![i]!,
        vx: this.PM[2]![i]! * sqx, vy: this.PM[3]![i]! * sqy, vz: this.PM[4]![i]! * sqz,
        bx: this.bxC[i]! * sqx, by: this.PM[5]![i]! * sqy, bz: this.PM[6]![i]! * sqz,
      }
      const res = solveCoupledSourceCore(guess, mOrthoPred, rOrthoPred, this.eos, this.thermal, g.alpha * dtStage, {
        closure: this.closure, tolerance: 1e-14, maxIterations: 60,
      })
      if (res.iterations > this.maxImplicitIterations) this.maxImplicitIterations = res.iterations
      const mcNew = grmhdOrthonormalToConserved(res.matterConserved, g)
      const rcNew = radOrthonormalToConserved(res.radiation, g)
      // Absorb O(1e-15) Newton residual into matter conserved slots so total (matter + radiation) is exact to ULP.
      const deRes = (mcPred.e + rcPred.eK) - (mcNew.e + rcNew.eK)
      if (Math.abs(deRes) < 1e-10 * (Math.abs(mcNew.e) + mcNew.D)) {
        mcNew.e = (mcPred.e + rcPred.eK) - rcNew.eK
        mcNew.sx = (mcPred.sx + rcPred.fx) - rcNew.fx
        mcNew.sy = (mcPred.sy + rcPred.fy) - rcNew.fy
        mcNew.sz = (mcPred.sz + rcPred.fz) - rcNew.fz
      }
      mOut[0]![i] = sg * mcNew.D; mOut[1]![i] = sg * mcNew.sx; mOut[2]![i] = sg * mcNew.sy; mOut[3]![i] = sg * mcNew.sz
      mOut[4]![i] = sg * mcNew.e; mOut[5]![i] = sg * mcNew.by; mOut[6]![i] = sg * mcNew.bz
      rOut[0]![i] = sg * rcNew.eK; rOut[1]![i] = sg * rcNew.fx; rOut[2]![i] = sg * rcNew.fy; rOut[3]![i] = sg * rcNew.fz
    }
  }

  step(dt = this.stableStep()): number {
    if (!(Number.isFinite(dt) && dt > 0)) throw new RadM1Error('invalid-input', 'dt must be positive and finite')
    const n = this.cells
    for (let k = 0; k < NVM; k++) this.mBack[k]!.set(this.QM[k]!)
    for (let k = 0; k < NVR; k++) this.rBack[k]!.set(this.QR[k]!)
    const savedCourant = this.courant
    this.courant = 0

    try {
      const bnd = new Float64Array(5), geom = new Float64Array(5)
      if (this.integrator === 'imex-euler') {
        this.computeExplicitRhs(this.QM, this.QR, this.mL0, this.rL0)
        const cflNum = this.faceSpeed * dt / this.dx
        if (cflNum > 1) throw new RadM1Error('cfl-violation', `Courant number ${cflNum} exceeds 1`, {courant: cflNum})
        this.courant = cflNum
        for (let k = 0; k < 5; k++) { bnd[k] = dt * this.stageBndComb[k]!; geom[k] = dt * this.stageGeomComb[k]! }
        for (let k = 0; k < NVM; k++) for (let i = NG; i < NG + n; i++) this.mPred[k]![i] = this.QM[k]![i]! + dt * this.mL0[k]![i]!
        for (let k = 0; k < NVR; k++) for (let i = NG; i < NG + n; i++) this.rPred[k]![i] = this.QR[k]![i]! + dt * this.rL0[k]![i]!
        this.applyImplicitCoupled(this.mPred, this.rPred, this.QM, this.QR, dt)
      } else {
        const g = ARS_GAMMA, d = ARS_DELTA
        this.computeExplicitRhs(this.QM, this.QR, this.mL0, this.rL0)
        const cfl0 = this.faceSpeed * dt / this.dx
        if (cfl0 > 1) throw new RadM1Error('cfl-violation', `Courant number ${cfl0} exceeds 1`, {courant: cfl0})
        this.courant = cfl0
        const bnd0 = this.stageBndComb.slice(), geom0 = this.stageGeomComb.slice()
        for (let k = 0; k < NVM; k++) for (let i = NG; i < NG + n; i++) this.mPred[k]![i] = this.QM[k]![i]! + g * dt * this.mL0[k]![i]!
        for (let k = 0; k < NVR; k++) for (let i = NG; i < NG + n; i++) this.rPred[k]![i] = this.QR[k]![i]! + g * dt * this.rL0[k]![i]!
        this.applyImplicitCoupled(this.mPred, this.rPred, this.mStage1, this.rStage1, g * dt)

        this.computeExplicitRhs(this.mStage1, this.rStage1, this.mL1, this.rL1)
        const cfl1 = this.faceSpeed * dt / this.dx
        if (cfl1 > 1) throw new RadM1Error('cfl-violation', `Courant number ${cfl1} exceeds 1`, {courant: cfl1})
        this.courant = Math.max(this.courant, cfl1)
        const bnd1 = this.stageBndComb.slice(), geom1 = this.stageGeomComb.slice()

        const s1Weight = (1 - g) / g
        for (let k = 0; k < NVM; k++) {
          for (let i = NG; i < NG + n; i++) {
            const dtS1 = this.mStage1[k]![i]! - this.mPred[k]![i]!
            this.mPred[k]![i] = this.QM[k]![i]! + d * dt * this.mL0[k]![i]! + (1 - d) * dt * this.mL1[k]![i]! + s1Weight * dtS1
          }
        }
        for (let k = 0; k < NVR; k++) {
          for (let i = NG; i < NG + n; i++) {
            const dtS1 = this.rStage1[k]![i]! - this.rPred[k]![i]!
            this.rPred[k]![i] = this.QR[k]![i]! + d * dt * this.rL0[k]![i]! + (1 - d) * dt * this.rL1[k]![i]! + s1Weight * dtS1
          }
        }
        this.applyImplicitCoupled(this.mPred, this.rPred, this.QM, this.QR, g * dt)
        for (let k = 0; k < 5; k++) {
          bnd[k] = dt * (d * bnd0[k]! + (1 - d) * bnd1[k]!)
          geom[k] = dt * (d * geom0[k]! + (1 - d) * geom1[k]!)
        }
      }

      this.recoverAll(this.QM, this.QR)
      for (let k = 0; k < 5; k++) {
        this.bndComb[k] = this.bndComb[k]! + bnd[k]!
        this.geomComb[k] = this.geomComb[k]! + geom[k]!
      }
      this.time += dt; this.steps++; this.lastDt = dt
      return dt
    } catch (err) {
      for (let k = 0; k < NVM; k++) this.QM[k]!.set(this.mBack[k]!)
      for (let k = 0; k < NVR; k++) this.QR[k]!.set(this.rBack[k]!)
      this.courant = savedCourant
      try { this.recoverAll(this.QM, this.QR) } catch { /* ignore */ }
      throw err
    }
  }

  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 1_000_000
    if (!Number.isFinite(tEnd) || tEnd < this.time)
      throw new RadM1Error('invalid-input', 'tEnd must be finite and not before current time')
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) throw new RadM1Error('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`)
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  diagnostics(): CoupledGrmhdRadM1Diagnostics {
    const comb = this.combinedTotalsArray(), residual: number[] = []
    const l1Comb = new Float64Array(5)
    let mMass = 0, mSx = 0, mSy = 0, mSz = 0, mE = 0
    let rE = 0, rFx = 0, rFy = 0, rFz = 0
    for (let i = NG; i < NG + this.cells; i++) {
      mMass += this.QM[0]![i]! * this.dx; mSx += this.QM[1]![i]! * this.dx; mSy += this.QM[2]![i]! * this.dx
      mSz += this.QM[3]![i]! * this.dx; mE += this.QM[4]![i]! * this.dx
      rE += this.QR[0]![i]! * this.dx; rFx += this.QR[1]![i]! * this.dx; rFy += this.QR[2]![i]! * this.dx; rFz += this.QR[3]![i]! * this.dx
      l1Comb[0] = l1Comb[0]! + Math.abs(this.QM[0]![i]!) * this.dx
      l1Comb[1] = l1Comb[1]! + (Math.abs(this.QM[1]![i]!) + Math.abs(this.QR[1]![i]!)) * this.dx
      l1Comb[2] = l1Comb[2]! + (Math.abs(this.QM[2]![i]!) + Math.abs(this.QR[2]![i]!)) * this.dx
      l1Comb[3] = l1Comb[3]! + (Math.abs(this.QM[3]![i]!) + Math.abs(this.QR[3]![i]!)) * this.dx
      l1Comb[4] = l1Comb[4]! + (Math.abs(this.QM[4]![i]!) + Math.abs(this.QR[0]![i]!)) * this.dx
    }
    const sysScale = l1Comb[0]! + l1Comb[4]!
    for (let k = 0; k < 5; k++) {
      const expected = this.initialComb[k]! - this.bndComb[k]! + this.geomComb[k]!
      const scale = Math.max(l1Comb[k]!, Math.abs(comb[k]!), Math.abs(this.initialComb[k]!), Math.abs(this.bndComb[k]!),
        Math.abs(this.geomComb[k]!), 1e-14 * sysScale, Number.MIN_VALUE)
      residual.push((comb[k]! - expected) / scale)
    }
    return {
      time: this.time, steps: this.steps, lastDt: this.lastDt,
      matterTotals: {mass: mMass, momentumX: mSx, momentumY: mSy, momentumZ: mSz, energy: mE},
      radiationTotals: {energy: rE, fluxX: rFx, fluxY: rFy, fluxZ: rFz},
      combinedTotals: {mass: comb[0]!, totalEnergy: comb[4]!, totalMomentumX: comb[1]!, totalMomentumY: comb[2]!, totalMomentumZ: comb[3]!},
      combinedBudgetResidual: residual,
      courant: this.courant,
      maxImplicitIterations: this.maxImplicitIterations,
    }
  }
}
