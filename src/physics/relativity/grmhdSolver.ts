// 1D finite-volume ideal GRMHD on a fixed, stationary metric (see grmhd.ts for the equations).
//
// Scope, stated plainly: one spatial dimension x, but all three velocity and field components are evolved
// (planar symmetry in y, z, so transverse waves and shocks are present). The metric may curve in x: lapse, x-shift and a
// diagonal spatial metric. No dynamical spacetime, no 2D/3D, no constrained transport (not needed: ∇·B = 0 in 1D means
// √γ B^x = Φ is one constant, set once and never evolved), no resistivity, radiation, tabulated EOS or cooling.
// Radial spherical flow works as the equatorial slice of grmhdMetric.ts (γ_yy = γ_zz = r²).
//
// Method: cell-centred finite volume on a uniform x grid. Evolved Q = √γ (D, S_x, S_y, S_z, e, B^y, B^z) per unit
// coordinate length, so Σ Q Δx is conserved to roundoff up to boundary fluxes, momentum source and floors, and the
// solver tracks that budget. PLM on primitives (constant/minmod/MC), HLL or local Lax–Friedrichs fluxes with the isotropic
// fast-speed bound, SSP Runge–Kutta (1–3 stages), primitive recovery every stage. Not a well-balanced scheme: static
// equilibria in a gravitational field hold to truncation error, not exactly.

import {evaluateGrmhd, GrmhdError, GrmhdWork, packConserved, packFlux, recoverPrimitive, sourceFromWork, wavespeedsFromWork, primitiveToConserved} from './grmhd'
import type {GrmhdEos, GrmhdPrimitive, GrmhdConserved} from './grmhd'
import {createMetricSample, isValidMetricSample, sqrtGamma} from './grmhdMetric'
import type {GrmhdMetric, GrmhdMetricSample} from './grmhdMetric'

export type GrmhdPrimitiveInput = Omit<GrmhdPrimitive, 'bx'>
export type GrmhdBoundary =
  | {kind: 'outflow'}
  | {kind: 'periodic'}
  /** Ghost cells hold `state(x)` at their centres. B^x always follows from the flux Φ. */
  | {kind: 'fixed', state: (x: number) => GrmhdPrimitiveInput}

export interface Grmhd1DOptions {
  metric: GrmhdMetric
  eos: GrmhdEos
  xMin: number
  xMax: number
  cells: number
  /** Φ = √γ B^x, constant in x and t (the 1D divergence constraint). Default 0. */
  magneticFlux?: number
  boundary?: {left?: GrmhdBoundary, right?: GrmhdBoundary}
  riemann?: 'hll' | 'llf'
  reconstruction?: 'constant' | 'minmod' | 'mc'
  integrator?: 'euler' | 'rk2' | 'rk3'
  /** Courant number for `stableStep`, default 0.4. */
  cfl?: number
  /** Atmosphere. Without it a failed recovery throws; with it the cell is reset and counted. */
  floors?: {density: number, pressure: number}
}

export interface GrmhdDiagnostics {
  time: number
  steps: number
  lastDt: number
  /** ∫ Q dx over the interior: rest mass, S_x, S_y, S_z, Killing energy minus rest mass, B^y, B^z. */
  totals: {mass: number, momentumX: number, momentumY: number, momentumZ: number, energy: number, fluxBy: number, fluxBz: number}
  /** Σ Q Δx − (initial − ∫boundary flux + ∫source + floor changes), per variable, normalised by the largest term. */
  budgetResidual: number[]
  minDensity: number
  minPressure: number
  maxLorentz: number
  maxMagnetization: number
  /** Largest face signal speed × dt / dx in the last step. */
  courant: number
  /** max |Δ(√γ B^x)|/Δx between neighbouring cells: zero by construction, kept as a guard against a changed Φ. */
  divergenceB: number
  floorCells: number
  recoveryFailures: number
  maxRecoveryIterations: number
}

const NV = 7, NG = 2
export const GRMHD_VARIABLES = ['D', 'Sx', 'Sy', 'Sz', 'e', 'By', 'Bz'] as const
const PRIM = ['rho', 'p', 'vx', 'vy', 'vz', 'by', 'bz'] as const
export type GrmhdProfileName = typeof PRIM[number] | 'bx' | 'x'

const arrays = (n: number) => Array.from({length: NV}, () => new Float64Array(n))

export class Grmhd1D {
  readonly cells: number
  readonly dx: number
  readonly eos: GrmhdEos
  readonly xMin: number
  readonly xMax: number
  readonly magneticFlux: number
  readonly riemann: 'hll' | 'llf'
  readonly reconstruction: 'constant' | 'minmod' | 'mc'
  readonly integrator: 'euler' | 'rk2' | 'rk3'
  readonly cfl: number
  readonly floors?: {density: number, pressure: number}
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
  private Q: Float64Array[]
  private readonly P: Float64Array[]
  private readonly stage1: Float64Array[]
  private readonly stage2: Float64Array[]
  private readonly backup: Float64Array[]
  private readonly L: Float64Array[][]
  private readonly flux: Float64Array[]
  private readonly left: GrmhdBoundary
  private readonly right: GrmhdBoundary
  private readonly work = [new GrmhdWork(), new GrmhdWork()]
  private readonly pl: GrmhdPrimitive = {rho: 1, p: 1, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}
  private readonly pr: GrmhdPrimitive = {rho: 1, p: 1, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}
  private readonly pc: GrmhdPrimitive = {rho: 1, p: 1, vx: 0, vy: 0, vz: 0, bx: 0, by: 0, bz: 0}
  private readonly uL = new Float64Array(NV)
  private readonly uR = new Float64Array(NV)
  private readonly fL = new Float64Array(NV)
  private readonly fR = new Float64Array(NV)
  private faceSpeed = 0
  private stageBoundary = new Float64Array(NV)
  private stageSource = new Float64Array(NV)
  private initialTotals: Float64Array = new Float64Array(NV)
  private boundaryNet = new Float64Array(NV)
  private sourceIntegral = new Float64Array(NV)
  private floorChange: Float64Array = new Float64Array(NV)
  private floorCells = 0
  private recoveryFailures = 0
  private maxIterations = 0
  private lastDt = 0
  private courant = 0

  constructor(o: Grmhd1DOptions) {
    const {xMin, xMax, cells} = o
    if (!(Number.isFinite(xMin) && Number.isFinite(xMax) && xMax > xMin) || !(Number.isInteger(cells) && cells >= 4 && cells <= 1 << 22))
      throw new GrmhdError('invalid-input', 'Need finite xMin < xMax and an integer cell count in [4, 4194304]')
    this.eos = o.eos
    if (!(this.eos.gamma > 1 && this.eos.gamma <= 2)) throw new GrmhdError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2')
    this.cells = cells; this.xMin = xMin; this.xMax = xMax; this.dx = (xMax - xMin) / cells; this.N = cells + 2 * NG
    this.magneticFlux = o.magneticFlux ?? 0
    if (!Number.isFinite(this.magneticFlux)) throw new GrmhdError('invalid-input', 'magneticFlux must be finite')
    this.riemann = o.riemann ?? 'hll'; this.reconstruction = o.reconstruction ?? 'mc'; this.integrator = o.integrator ?? 'rk3'
    this.cfl = o.cfl ?? 0.4
    if (!(this.cfl > 0 && this.cfl <= 1) || !['hll', 'llf'].includes(this.riemann) || !['constant', 'minmod', 'mc'].includes(this.reconstruction)
      || !['euler', 'rk2', 'rk3'].includes(this.integrator)) throw new GrmhdError('invalid-input', 'Invalid cfl, Riemann solver, reconstruction or integrator')
    if (o.floors && !(o.floors.density > 0 && o.floors.pressure > 0)) throw new GrmhdError('invalid-input', 'Floors must be positive')
    this.floors = o.floors
    this.left = o.boundary?.left ?? {kind: 'outflow'}; this.right = o.boundary?.right ?? {kind: 'outflow'}
    if ((this.left.kind === 'periodic') !== (this.right.kind === 'periodic')) throw new GrmhdError('invalid-input', 'Periodic boundaries must be set on both sides')

    const N = this.N
    this.xc = new Float64Array(N); this.sgC = new Float64Array(N); this.bxC = new Float64Array(N)
    this.sgF = new Float64Array(cells + 1); this.bxF = new Float64Array(cells + 1)
    for (let i = 0; i < N; i++) {
      this.xc[i] = xMin + (i - NG + 0.5) * this.dx
      const g = o.metric.sample(this.xc[i]!, createMetricSample())
      if (!isValidMetricSample(g)) throw new GrmhdError('invalid-metric', `Metric invalid at x = ${this.xc[i]} (ghost cells included)`, {x: this.xc[i]!})
      this.gC.push(g); this.sgC[i] = sqrtGamma(g); this.bxC[i] = this.magneticFlux / this.sgC[i]!
    }
    for (let j = 0; j <= cells; j++) {
      const x = xMin + j * this.dx, g = o.metric.sample(x, createMetricSample())
      if (!isValidMetricSample(g)) throw new GrmhdError('invalid-metric', `Metric invalid at face x = ${x}`, {x})
      this.gF.push(g); this.sgF[j] = sqrtGamma(g); this.bxF[j] = this.magneticFlux / this.sgF[j]!
    }
    if (this.left.kind === 'periodic') this.checkPeriodicMetric(o.metric)
    this.Q = arrays(N); this.P = arrays(N); this.stage1 = arrays(N); this.stage2 = arrays(N); this.backup = arrays(N)
    this.L = [arrays(N), arrays(N), arrays(N)]; this.flux = arrays(cells + 1)
  }

  private checkPeriodicMetric(metric: GrmhdMetric): void {
    const period = this.xMax - this.xMin, a = createMetricSample(), b = createMetricSample()
    for (const i of [0, 1, this.N - 2, this.N - 1]) {
      const x = this.xc[i]!, wrapped = i < NG ? x + period : x - period
      metric.sample(x, a); metric.sample(wrapped, b)
      for (const key of Object.keys(a) as (keyof GrmhdMetricSample)[])
        if (Math.abs(a[key] - b[key]) > 1e-12 * (1 + Math.abs(b[key])))
          throw new GrmhdError('invalid-metric', 'Periodic boundaries require a metric that is periodic over the domain', {x, field: key})
    }
  }

  /** Cell-centre coordinates of the interior cells. */
  get x(): Float64Array { return this.xc.slice(NG, NG + this.cells) }

  /** Set interior primitives from a function of x. B^x comes from Φ; the callback has no B^x. Resets time and the budget. */
  initialize(fn: (x: number) => GrmhdPrimitiveInput): void {
    const w = this.work[0]!, u = new Float64Array(NV)
    for (let c = 0; c < this.cells; c++) {
      const i = c + NG, s = fn(this.xc[i]!)
      const p: GrmhdPrimitive = {...s, bx: this.bxC[i]!}
      if (!evaluateGrmhd(p, this.gC[i]!, this.eos, w))
        throw new GrmhdError('invalid-state', `Invalid initial state at x = ${this.xc[i]}`, {x: this.xc[i]!})
      packConserved(w, p, this.gC[i]!, u)
      for (let k = 0; k < NV; k++) { this.Q[k]![i] = this.sgC[i]! * u[k]!; this.P[k]![i] = (s as Record<string, number>)[PRIM[k]!]! }
    }
    this.time = 0; this.steps = 0; this.lastDt = 0; this.courant = 0
    this.boundaryNet.fill(0); this.sourceIntegral.fill(0); this.floorChange.fill(0)
    this.floorCells = 0; this.recoveryFailures = 0; this.maxIterations = 0
    this.initialTotals = this.totalsArray()
  }

  private totalsArray(): Float64Array {
    const t = new Float64Array(NV)
    for (let k = 0; k < NV; k++) { let s = 0; for (let i = NG; i < NG + this.cells; i++) s += this.Q[k]![i]!; t[k] = s * this.dx }
    return t
  }

  private cellPrimitive(i: number, out: GrmhdPrimitive): GrmhdPrimitive {
    const P = this.P
    out.rho = P[0]![i]!; out.p = P[1]![i]!; out.vx = P[2]![i]!; out.vy = P[3]![i]!; out.vz = P[4]![i]!
    out.bx = this.bxC[i]!; out.by = P[5]![i]!; out.bz = P[6]![i]!
    return out
  }

  /** Primitive state of interior cell `c`. */
  primitive(c: number): GrmhdPrimitive { return this.cellPrimitive(c + NG, {...this.pc}) }
  /** Evolved variables per unit proper volume of interior cell `c`. */
  conserved(c: number): GrmhdConserved {
    const i = c + NG, s = this.sgC[i]!, q = this.Q
    return {D: q[0]![i]! / s, sx: q[1]![i]! / s, sy: q[2]![i]! / s, sz: q[3]![i]! / s, e: q[4]![i]! / s, bx: this.bxC[i]!, by: q[5]![i]! / s, bz: q[6]![i]! / s}
  }
  metricAt(c: number): GrmhdMetricSample { return {...this.gC[c + NG]!} }
  profile(name: GrmhdProfileName): Float64Array {
    if (name === 'x') return this.x
    if (name === 'bx') return this.bxC.slice(NG, NG + this.cells)
    return this.P[PRIM.indexOf(name)]!.slice(NG, NG + this.cells)
  }

  /** Recover primitives of all interior cells from `q`. With `commit` the floors modify `q` and are budgeted. */
  private recoverAll(q: Float64Array[], commit: boolean): void {
    const u: GrmhdConserved = {D: 0, sx: 0, sy: 0, sz: 0, e: 0, bx: 0, by: 0, bz: 0}, pk = new Float64Array(NV)
    const w = this.work[0]!, f = this.floors
    for (let i = NG; i < NG + this.cells; i++) {
      const s = this.sgC[i]!, g = this.gC[i]!
      u.D = q[0]![i]! / s; u.sx = q[1]![i]! / s; u.sy = q[2]![i]! / s; u.sz = q[3]![i]! / s; u.e = q[4]![i]! / s
      u.bx = this.bxC[i]!; u.by = q[5]![i]! / s; u.bz = q[6]![i]! / s
      const r = recoverPrimitive(u, g, this.eos)
      let prim: GrmhdPrimitive, changed = false
      if (r.ok) {
        prim = r.primitive
        if (commit && r.iterations > this.maxIterations) this.maxIterations = r.iterations
        if (f && (prim.rho < f.density || prim.p < f.pressure)) { prim = {...prim, rho: Math.max(prim.rho, f.density), p: Math.max(prim.p, f.pressure)}; changed = true }
      } else if (f) {
        prim = {rho: f.density, p: f.pressure, vx: 0, vy: 0, vz: 0, bx: u.bx, by: u.by, bz: u.bz}; changed = true
        if (commit) this.recoveryFailures++
      } else throw new GrmhdError('recovery-failed', `Primitive recovery failed in cell ${i - NG} at x = ${this.xc[i]}: ${r.detail}`, {cell: i - NG, x: this.xc[i]!})
      this.P[0]![i] = prim.rho; this.P[1]![i] = prim.p; this.P[2]![i] = prim.vx; this.P[3]![i] = prim.vy; this.P[4]![i] = prim.vz
      this.P[5]![i] = prim.by; this.P[6]![i] = prim.bz
      if (changed && commit) {
        if (!evaluateGrmhd(prim, g, this.eos, w)) throw new GrmhdError('invalid-state', 'Floored state is invalid', {cell: i - NG})
        packConserved(w, prim, g, pk)
        for (let k = 0; k < NV; k++) { const nv = s * pk[k]!; this.floorChange[k]! += (nv - q[k]![i]!) * this.dx; q[k]![i] = nv }
        this.floorCells++
      }
    }
  }

  private fillGhosts(): void {
    const n = this.cells
    for (const side of [0, 1]) {
      const bc = side === 0 ? this.left : this.right
      for (let m = 0; m < NG; m++) {
        const i = side === 0 ? m : NG + n + m
        for (let k = 0; k < NV; k++) {
          const P = this.P[k]!
          if (bc.kind === 'periodic') P[i] = P[side === 0 ? i + n : i - n]!
          else if (bc.kind === 'outflow') P[i] = P[side === 0 ? NG : NG + n - 1]!
        }
        if (bc.kind === 'fixed') {
          const s = bc.state(this.xc[i]!) as Record<string, number>
          for (let k = 0; k < NV; k++) this.P[k]![i] = s[PRIM[k]!]!
        }
      }
    }
  }

  private slope(a: Float64Array, i: number): number {
    if (this.reconstruction === 'constant') return 0
    const dl = a[i]! - a[i - 1]!, dr = a[i + 1]! - a[i]!
    if (dl * dr <= 0) return 0
    if (this.reconstruction === 'minmod') return Math.abs(dl) < Math.abs(dr) ? dl : dr
    const m = Math.min(2 * Math.abs(dl), 2 * Math.abs(dr), 0.5 * Math.abs(dl + dr))
    return dl > 0 ? m : -m
  }

  /** x-direction signal speed bound over cell centres (before the CFL factor). */
  maxSignalSpeed(): number {
    this.recoverAllUncommitted()
    const w = this.work[0]!, p = this.pc
    let s = 0
    for (let i = NG; i < NG + this.cells; i++) {
      this.cellPrimitive(i, p)
      if (!evaluateGrmhd(p, this.gC[i]!, this.eos, w)) continue
      const v = wavespeedsFromWork(w, this.gC[i]!, this.eos, p.p)
      s = Math.max(s, Math.abs(v.minus), Math.abs(v.plus))
    }
    return s
  }

  private recoverAllUncommitted(): void { this.recoverAll(this.Q, false) }

  /** After a failed step the primitive arrays may hold stage values; rebuild them from the untouched state. */
  private refreshPrimitives(): void { try { this.recoverAll(this.Q, false) } catch { /* the committed state recovered before */ } }

  /** Largest stable step: cfl · Δx / (max signal speed). */
  stableStep(): number {
    const s = this.maxSignalSpeed()
    return s > 0 ? this.cfl * this.dx / s : Infinity
  }

  // Face fluxes from primitives in P (ghosts filled), multiplied by √γ at the face, and cell sources.
  private computeRhs(q: Float64Array[], out: Float64Array[]): void {
    this.recoverAll(q, false)
    this.fillGhosts()
    const n = this.cells, pl = this.pl, pr = this.pr, [wl, wr] = this.work as [GrmhdWork, GrmhdWork]
    const P = this.P, F = this.flux
    let maxSpeed = 0
    for (let j = 0; j <= n; j++) {
      const iL = NG + j - 1, iR = NG + j, g = this.gF[j]!, bx = this.bxF[j]!
      pl.bx = bx; pr.bx = bx
      const set = (p: GrmhdPrimitive, i: number, sign: number) => {
        for (let k = 0; k < NV; k++) {
          const a = P[k]!, v = a[i]! + sign * 0.5 * this.slope(a, i)
          switch (k) { case 0: p.rho = v; break; case 1: p.p = v; break; case 2: p.vx = v; break; case 3: p.vy = v; break; case 4: p.vz = v; break; case 5: p.by = v; break; default: p.bz = v }
        }
      }
      set(pl, iL, 1); set(pr, iR, -1)
      // A reconstructed state that is unphysical falls back to the (valid) cell value of that side.
      if (!evaluateGrmhd(pl, g, this.eos, wl)) { set(pl, iL, 0); pl.bx = bx; if (!evaluateGrmhd(pl, g, this.eos, wl)) this.badFace(j) }
      if (!evaluateGrmhd(pr, g, this.eos, wr)) { set(pr, iR, 0); pr.bx = bx; if (!evaluateGrmhd(pr, g, this.eos, wr)) this.badFace(j) }
      packConserved(wl, pl, g, this.uL); packConserved(wr, pr, g, this.uR)
      packFlux(wl, pl, g, this.fL); packFlux(wr, pr, g, this.fR)
      const vl = wavespeedsFromWork(wl, g, this.eos, pl.p), vr = wavespeedsFromWork(wr, g, this.eos, pr.p)
      const sL = Math.min(vl.minus, vr.minus), sR = Math.max(vl.plus, vr.plus)
      maxSpeed = Math.max(maxSpeed, Math.abs(sL), Math.abs(sR))
      const sg = this.sgF[j]!
      for (let k = 0; k < NV; k++) {
        let f: number
        if (this.riemann === 'llf') { const a = Math.max(Math.abs(sL), Math.abs(sR)); f = 0.5 * (this.fL[k]! + this.fR[k]!) - 0.5 * a * (this.uR[k]! - this.uL[k]!) }
        else if (sL >= 0) f = this.fL[k]!
        else if (sR <= 0) f = this.fR[k]!
        else f = (sR * this.fL[k]! - sL * this.fR[k]! + sL * sR * (this.uR[k]! - this.uL[k]!)) / (sR - sL)
        F[k]![j] = sg * f
      }
    }
    this.faceSpeed = maxSpeed
    const pc = this.pc
    for (let k = 0; k < NV; k++) { this.stageBoundary[k] = F[k]![n]! - F[k]![0]!; this.stageSource[k] = 0 }
    for (let c = 0; c < n; c++) {
      const i = NG + c
      for (let k = 0; k < NV; k++) out[k]![i] = -(F[k]![c + 1]! - F[k]![c]!) / this.dx
      this.cellPrimitive(i, pc)
      if (!evaluateGrmhd(pc, this.gC[i]!, this.eos, wl)) throw new GrmhdError('invalid-state', `Invalid cell state at x = ${this.xc[i]}`)
      const src = this.sgC[i]! * sourceFromWork(wl, this.gC[i]!)
      out[1]![i]! += src
      this.stageSource[1]! += src * this.dx
    }
  }

  private badFace(j: number): never {
    throw new GrmhdError('invalid-state', `Unphysical state at face ${j}, x = ${this.xMin + j * this.dx}`, {face: j})
  }

  /** One SSP Runge–Kutta step of size dt. Throws before changing anything if a stage is invalid or violates CFL ≤ 1. */
  step(dt = this.stableStep()): number {
    if (!(Number.isFinite(dt) && dt > 0)) throw new GrmhdError('invalid-input', 'dt must be positive and finite')
    const n = this.cells, Q0 = this.Q, [L0, L1, L2] = this.L as [Float64Array[], Float64Array[], Float64Array[]]
    const weights = this.integrator === 'euler' ? [1] : this.integrator === 'rk2' ? [0.5, 0.5] : [1 / 6, 1 / 6, 2 / 3]
    const bnd = new Float64Array(NV), src = new Float64Array(NV)
    const accumulate = (wgt: number) => {
      if (this.faceSpeed * dt > this.dx) throw new GrmhdError('cfl-violation', `Courant number ${this.faceSpeed * dt / this.dx} exceeds 1`, {courant: this.faceSpeed * dt / this.dx})
      this.courant = Math.max(this.courant, this.faceSpeed * dt / this.dx)
      for (let k = 0; k < NV; k++) { bnd[k]! += wgt * dt * this.stageBoundary[k]!; src[k]! += wgt * dt * this.stageSource[k]! }
    }
    const axpy = (dst: Float64Array[], terms: [number, Float64Array[]][]) => {
      for (let k = 0; k < NV; k++) for (let i = NG; i < NG + n; i++) {
        let v = Q0[k]![i]!
        for (const [c, a] of terms) v += c * dt * a[k]![i]!
        dst[k]![i] = v
      }
    }
    const savedCourant = this.courant
    this.courant = 0
    try {
      this.computeRhs(Q0, L0); accumulate(weights[0]!)
      if (weights.length > 1) {
        axpy(this.stage1, [[1, L0]])
        this.computeRhs(this.stage1, L1); accumulate(weights[1]!)
        if (weights.length > 2) {
          axpy(this.stage2, [[0.25, L0], [0.25, L1]])
          this.computeRhs(this.stage2, L2); accumulate(weights[2]!)
        }
      }
    } catch (error) { this.courant = savedCourant; this.refreshPrimitives(); throw error }
    const terms: [number, Float64Array[]][] = weights.length === 1 ? [[1, L0]] : weights.length === 2 ? [[0.5, L0], [0.5, L1]] : [[1 / 6, L0], [1 / 6, L1], [2 / 3, L2]]
    // Commit only now. A failed recovery of the new state restores the old one, so no failure leaves a half step.
    const floorSnapshot = {floorChange: this.floorChange.slice(), floorCells: this.floorCells, failures: this.recoveryFailures, iterations: this.maxIterations}
    for (let k = 0; k < NV; k++) this.backup[k]!.set(Q0[k]!)
    axpy(Q0, terms)
    try { this.recoverAll(this.Q, true) } catch (error) {
      for (let k = 0; k < NV; k++) Q0[k]!.set(this.backup[k]!)
      this.floorChange = floorSnapshot.floorChange; this.floorCells = floorSnapshot.floorCells
      this.recoveryFailures = floorSnapshot.failures; this.maxIterations = floorSnapshot.iterations
      this.courant = savedCourant
      this.refreshPrimitives()
      throw error
    }
    for (let k = 0; k < NV; k++) { this.boundaryNet[k]! += bnd[k]!; this.sourceIntegral[k]! += src[k]! }
    this.time += dt; this.steps++; this.lastDt = dt
    return dt
  }

  /** Advance to `time = tEnd` with CFL-limited steps, the last one shortened. */
  advanceTo(tEnd: number, options: {maxSteps?: number} = {}): void {
    const maxSteps = options.maxSteps ?? 1_000_000
    if (!Number.isFinite(tEnd) || tEnd < this.time) throw new GrmhdError('invalid-input', 'tEnd must be finite and not before the current time')
    let count = 0
    while (tEnd - this.time > 1e-13 * Math.max(1, Math.abs(tEnd))) {
      if (++count > maxSteps) throw new GrmhdError('step-budget', `More than ${maxSteps} steps before t = ${tEnd}`, {time: this.time})
      this.step(Math.min(this.stableStep(), tEnd - this.time))
    }
  }

  /** L1 norm ∫|Q_k| dx of the interior. */
  private l1Norm(k: number): number {
    let s = 0
    for (let i = NG; i < NG + this.cells; i++) s += Math.abs(this.Q[k]![i]!)
    return s * this.dx
  }

  diagnostics(): GrmhdDiagnostics {
    const t = this.totalsArray(), residual: number[] = []
    // Scale: the largest quantity in that variable's budget, but never below 1e-14 of the system size (D + e), so a
    // zero-mean variable such as S_y is judged against the energy flowing through the box, not against its own noise.
    const system = this.l1Norm(0) + this.l1Norm(4)
    for (let k = 0; k < NV; k++) {
      const expected = this.initialTotals[k]! - this.boundaryNet[k]! + this.sourceIntegral[k]! + this.floorChange[k]!
      const scale = Math.max(this.l1Norm(k), Math.abs(this.initialTotals[k]!), Math.abs(this.boundaryNet[k]!), Math.abs(this.sourceIntegral[k]!), 1e-14 * system, Number.MIN_VALUE)
      residual.push((t[k]! - expected) / scale)
    }
    const w = this.work[0]!, p = this.pc
    let minRho = Infinity, minP = Infinity, maxW = 1, maxSigma = 0, div = 0
    for (let i = NG; i < NG + this.cells; i++) {
      this.cellPrimitive(i, p)
      minRho = Math.min(minRho, p.rho); minP = Math.min(minP, p.p)
      if (evaluateGrmhd(p, this.gC[i]!, this.eos, w)) { maxW = Math.max(maxW, w.W); maxSigma = Math.max(maxSigma, w.b2 / w.rhoh) }
      if (i > NG) div = Math.max(div, Math.abs(this.sgC[i]! * this.bxC[i]! - this.sgC[i - 1]! * this.bxC[i - 1]!) / this.dx)
    }
    return {time: this.time, steps: this.steps, lastDt: this.lastDt,
      totals: {mass: t[0]!, momentumX: t[1]!, momentumY: t[2]!, momentumZ: t[3]!, energy: t[4]!, fluxBy: t[5]!, fluxBz: t[6]!},
      budgetResidual: residual, minDensity: minRho, minPressure: minP, maxLorentz: maxW, maxMagnetization: maxSigma,
      courant: this.courant, divergenceB: div, floorCells: this.floorCells, recoveryFailures: this.recoveryFailures, maxRecoveryIterations: this.maxIterations}
  }

  /** Conserved variables per unit proper volume of a primitive at interior cell centre `c`, useful to build exact references. */
  conservedOf(prim: GrmhdPrimitive, c: number): GrmhdConserved { return primitiveToConserved(prim, this.gC[c + NG]!, this.eos) }
}
