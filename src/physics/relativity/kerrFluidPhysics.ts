// Pointwise 3D ideal GRMHD physics on a fixed stationary metric (3+1 Valencia + Killing energy formulation).
//
// Formulation (Antón et al. 2006, ApJ 637, 296; Gammie, McKinney & Tóth 2003, ApJ 589, 444):
//   ds² = −α² dt² + γ_ij (dx^i + β^i dt)(dx^j + β^j dt),   W = (1 − γ_ij v^i v^j)^(−1/2),
//   u^μ = W (1/α, v^i − β^i/α),
//   b^t = W (γ_ij B^i v^j) / α,   b^i = (B^i + α b^t u^i) / W,   b² = (B² + α² (b^t)²) / W².
// Heaviside–Lorentz units (c = 1, magnetic pressure b²/2, no 4π). Ideal gas p = (Γ−1) ρ ε, h = 1 + Γ/(Γ−1) p/ρ.
// T^{μν} = (ρh + b²) u^μ u^ν + (p + b²/2) g^{μν} − b^μ b^ν.
//
// Evolved variables per unit proper volume √γ d³x:
//   D = ρ W,   S_j = α T^t_j,   e = −α T^t_t − D,   B^i
// Satisfying (for stationary metric ∂_t g_μν = 0 and external covariant 4-force density G_μ on the fluid):
//   ∂_t(√γ D)   + ∂_d(√γ f_D^d)   = 0,
//   ∂_t(√γ S_j) + ∂_d(√γ f_{S_j}^d) = √γ [ (α/2) T^{μν} ∂_j g_{μν} + α G_j ],
//   ∂_t(√γ e)   + ∂_d(√γ f_e^d)   = √γ ( −α G_t ),
//   ∂_t(√γ B^k) + ∂_d(√γ f_{B^k}^d) = 0,   f_{B^k}^d = α (b^k u^d − b^d u^k).

import {cholesky3x3, spatialInverse} from './kerrFluidMetric'
import type {KerrFluidMetricSample} from './kerrFluidMetric'

export type KerrFluidErrorCode =
  | 'invalid-input'
  | 'invalid-state'
  | 'recovery-failed'
  | 'invalid-metric'
  | 'cfl-violation'
  | 'step-budget'

export class KerrFluidError extends Error {
  constructor(
    readonly code: KerrFluidErrorCode,
    message: string,
    readonly detail?: Record<string, number | string>,
  ) {
    super(message)
    this.name = 'KerrFluidError'
  }
}

export interface KerrFluidEos {
  readonly gamma: number
}

/** Ideal-gas equation of state p = (Γ−1) ρ ε with 1 < Γ ≤ 2 (causal sound speed < c everywhere). */
export function idealGasEos3D(gamma: number): KerrFluidEos {
  if (!(Number.isFinite(gamma) && gamma > 1 && gamma <= 2))
    throw new KerrFluidError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2', {gamma})
  return {gamma}
}

/** Primitive variables: rest-mass density, gas pressure, Eulerian coordinate-basis 3-velocity and magnetic field. */
export interface KerrFluidPrimitive {
  rho: number
  p: number
  v1: number
  v2: number
  v3: number
  b1: number
  b2: number
  b3: number
}

/** Evolved variables per unit proper volume: D, covariant S_1..S_3, Killing energy density e, Eulerian B^1..B^3. */
export interface KerrFluidConserved {
  D: number
  s1: number
  s2: number
  s3: number
  e: number
  b1: number
  b2: number
  b3: number
}

/** Covariant external 4-force density G_μ exerted on the fluid (∇_μ T^μ_ν = G_ν) per unit 4-volume. */
export interface KerrFluidCovariantForce {
  /** Time component G_t (energy loss / cooling has G_t > 0 in signature −+++, so −α G_t < 0). */
  gt: number
  gx1: number
  gx2: number
  gx3: number
}

/** Reusable pointwise scratch workspace to avoid inner-loop allocations. */
export class KerrFluidWork {
  W = 1
  b2 = 0
  vDotB = 0
  B2 = 0
  rhoh = 1
  pTotal = 0
  enthalpy = 1
  /** Contravariant 4-velocity [u^t, u^1, u^2, u^3]. */
  readonly u = new Float64Array(4)
  /** Comoving magnetic 4-vector [b^t, b^1, b^2, b^3]. */
  readonly bc = new Float64Array(4)
  /** Symmetric 3×3 spatial inverse γ^ij packed as [11, 12, 13, 22, 23, 33]. */
  readonly invGamma = new Float64Array(6)
  /** Lower-triangular Cholesky factor L of γ = L L^T packed as [L11, L21, L22, L31, L32, L33]. */
  readonly chol = new Float64Array(6)
  /** Contravariant stress-energy tensor T^{μν}, row-major 4×4. */
  readonly T = new Float64Array(16)
  /** Mixed components T^μ_ν: T0[μ]=T^μ_t, T1[μ]=T^μ_1, T2[μ]=T^μ_2, T3[μ]=T^μ_3. */
  readonly T0 = new Float64Array(4)
  readonly T1 = new Float64Array(4)
  readonly T2 = new Float64Array(4)
  readonly T3 = new Float64Array(4)
}

const shared = new KerrFluidWork()

/** Evaluate u^μ, b^μ, T^{μν} and mixed T^μ_ν. Returns false if the state is unphysical or the metric is singular. */
export function evaluateKerrFluid(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  w: KerrFluidWork,
): boolean {
  const {rho, p: press, v1, v2, v3, b1, b2, b3} = p
  const {alpha, beta1, beta2, beta3, g11, g12, g13, g22, g23, g33} = g
  if (!(rho > 0 && press > 0 && alpha > 0)) return false
  if (!Number.isFinite(rho + press + v1 + v2 + v3 + b1 + b2 + b3)) return false

  const v1c = g11 * v1 + g12 * v2 + g13 * v3
  const v2c = g12 * v1 + g22 * v2 + g23 * v3
  const v3c = g13 * v1 + g23 * v2 + g33 * v3
  const v2norm = v1 * v1c + v2 * v2c + v3 * v3c
  if (!(v2norm >= 0 && v2norm < 1 && Number.isFinite(v2norm))) return false
  if (!spatialInverse(g, w.invGamma)) return false

  const W = 1 / Math.sqrt(1 - v2norm)
  const ut = W / alpha
  const u1 = W * (v1 - beta1 / alpha)
  const u2 = W * (v2 - beta2 / alpha)
  const u3 = W * (v3 - beta3 / alpha)

  const vDotB = v1c * b1 + v2c * b2 + v3c * b3
  const b1c = g11 * b1 + g12 * b2 + g13 * b3
  const b2c = g12 * b1 + g22 * b2 + g23 * b3
  const b3c = g13 * b1 + g23 * b2 + g33 * b3
  const B2 = b1 * b1c + b2 * b2c + b3 * b3c

  const bt = W * vDotB / alpha
  const bx1 = (b1 + alpha * bt * u1) / W
  const bx2 = (b2 + alpha * bt * u2) / W
  const bx3 = (b3 + alpha * bt * u3) / W
  const b2norm = (B2 + alpha * alpha * bt * bt) / (W * W)

  const k = eos.gamma / (eos.gamma - 1)
  const rhoh = rho + k * press
  const tot = rhoh + b2norm
  const pT = press + 0.5 * b2norm

  w.u[0] = ut; w.u[1] = u1; w.u[2] = u2; w.u[3] = u3
  w.bc[0] = bt; w.bc[1] = bx1; w.bc[2] = bx2; w.bc[3] = bx3

  const a2 = alpha * alpha
  const ig = w.invGamma
  const itt = -1 / a2
  const it1 = beta1 / a2, it2 = beta2 / a2, it3 = beta3 / a2
  const i11 = ig[0]! - beta1 * beta1 / a2
  const i12 = ig[1]! - beta1 * beta2 / a2
  const i13 = ig[2]! - beta1 * beta3 / a2
  const i22 = ig[3]! - beta2 * beta2 / a2
  const i23 = ig[4]! - beta2 * beta3 / a2
  const i33 = ig[5]! - beta3 * beta3 / a2

  const T = w.T
  T[0] = tot * ut * ut + pT * itt - bt * bt
  T[1] = tot * ut * u1 + pT * it1 - bt * bx1
  T[2] = tot * ut * u2 + pT * it2 - bt * bx2
  T[3] = tot * ut * u3 + pT * it3 - bt * bx3
  T[4] = T[1]!
  T[5] = tot * u1 * u1 + pT * i11 - bx1 * bx1
  T[6] = tot * u1 * u2 + pT * i12 - bx1 * bx2
  T[7] = tot * u1 * u3 + pT * i13 - bx1 * bx3
  T[8] = T[2]!
  T[9] = T[6]!
  T[10] = tot * u2 * u2 + pT * i22 - bx2 * bx2
  T[11] = tot * u2 * u3 + pT * i23 - bx2 * bx3
  T[12] = T[3]!
  T[13] = T[7]!
  T[14] = T[11]!
  T[15] = tot * u3 * u3 + pT * i33 - bx3 * bx3

  const g01 = g11 * beta1 + g12 * beta2 + g13 * beta3
  const g02 = g12 * beta1 + g22 * beta2 + g23 * beta3
  const g03 = g13 * beta1 + g23 * beta2 + g33 * beta3
  const g00 = -a2 + beta1 * g01 + beta2 * g02 + beta3 * g03
  for (let m = 0; m < 4; m++) {
    const row = m * 4
    const t0 = T[row]!, t1 = T[row + 1]!, t2 = T[row + 2]!, t3 = T[row + 3]!
    w.T0[m] = t0 * g00 + t1 * g01 + t2 * g02 + t3 * g03
    w.T1[m] = t0 * g01 + t1 * g11 + t2 * g12 + t3 * g13
    w.T2[m] = t0 * g02 + t1 * g12 + t2 * g22 + t3 * g23
    w.T3[m] = t0 * g03 + t1 * g13 + t2 * g23 + t3 * g33
  }

  w.W = W
  w.b2 = b2norm
  w.vDotB = vDotB
  w.B2 = B2
  w.rhoh = rhoh
  w.pTotal = pT
  w.enthalpy = rhoh / rho
  return true
}

function check(ok: boolean, p: Readonly<KerrFluidPrimitive>): void {
  if (!ok) {
    throw new KerrFluidError(
      'invalid-state',
      'Primitive state has non-positive ρ or p, a superluminal velocity or a non-finite field',
      {rho: p.rho, p: p.p},
    )
  }
}

/** Write the 8 conserved variables [D, S_1, S_2, S_3, e, B^1, B^2, B^3] per unit proper volume. */
export function packConserved3D(
  w: Readonly<KerrFluidWork>,
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  out: Float64Array,
): void {
  const D = p.rho * w.W, a = g.alpha
  out[0] = D
  out[1] = a * w.T1[0]!
  out[2] = a * w.T2[0]!
  out[3] = a * w.T3[0]!
  out[4] = -a * w.T0[0]! - D
  out[5] = p.b1
  out[6] = p.b2
  out[7] = p.b3
}

/** Write the directional fluxes along coordinate axis `dir` ∈ {0, 1, 2} in the order of `packConserved3D`. */
export function packFlux3D(
  w: Readonly<KerrFluidWork>,
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  dir: 0 | 1 | 2,
  out: Float64Array,
): void {
  const a = g.alpha
  const m = dir + 1
  const ud = w.u[m]!, bd = w.bc[m]!
  const fD = a * p.rho * ud
  out[0] = fD
  out[1] = a * w.T1[m]!
  out[2] = a * w.T2[m]!
  out[3] = a * w.T3[m]!
  out[4] = -a * w.T0[m]! - fD
  out[5] = dir === 0 ? 0 : a * (w.bc[1]! * ud - bd * w.u[1]!)
  out[6] = dir === 1 ? 0 : a * (w.bc[2]! * ud - bd * w.u[2]!)
  out[7] = dir === 2 ? 0 : a * (w.bc[3]! * ud - bd * w.u[3]!)
}

const pack8 = new Float64Array(8)

/** Primitive → evolved variables per unit proper volume. */
export function primitiveToConserved3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
): KerrFluidConserved {
  check(evaluateKerrFluid(p, g, eos, shared), p)
  packConserved3D(shared, p, g, pack8)
  return {
    D: pack8[0]!, s1: pack8[1]!, s2: pack8[2]!, s3: pack8[3]!,
    e: pack8[4]!, b1: pack8[5]!, b2: pack8[6]!, b3: pack8[7]!,
  }
}

/** Directional flux f^d such that ∂_t(√γ U) + ∂_d(√γ f^d) = √γ s. */
export function primitiveToFlux3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  dir: 0 | 1 | 2,
): KerrFluidConserved {
  check(evaluateKerrFluid(p, g, eos, shared), p)
  packFlux3D(shared, p, g, dir, pack8)
  return {
    D: pack8[0]!, s1: pack8[1]!, s2: pack8[2]!, s3: pack8[3]!,
    e: pack8[4]!, b1: pack8[5]!, b2: pack8[6]!, b3: pack8[7]!,
  }
}

/** Geometric momentum sources [s_{S_1}, s_{S_2}, s_{S_3}] = (α/2) T^{μν} ∂_k g_{μν} into `out3`. */
export function sourceFromWork3D(
  w: Readonly<KerrFluidWork>,
  g: Readonly<KerrFluidMetricSample>,
  out3: Float64Array,
): void {
  const {alpha, beta1, beta2, beta3, g11, g12, g13, g22, g23, g33, dAlpha, dBeta, dGamma} = g
  const T = w.T
  const T00 = T[0]!
  const T01 = T[1]!, T02 = T[2]!, T03 = T[3]!
  const T11 = T[5]!, T12 = T[6]!, T13 = T[7]!
  const T22 = T[10]!, T23 = T[11]!, T33 = T[15]!

  for (let k = 0; k < 3; k++) {
    const db = k * 3
    const db1 = dBeta[db]!, db2 = dBeta[db + 1]!, db3 = dBeta[db + 2]!
    const dg = k * 6
    const dg11 = dGamma[dg]!, dg12 = dGamma[dg + 1]!, dg13 = dGamma[dg + 2]!
    const dg22 = dGamma[dg + 3]!, dg23 = dGamma[dg + 4]!, dg33 = dGamma[dg + 5]!

    const dg01 = dg11 * beta1 + dg12 * beta2 + dg13 * beta3 + g11 * db1 + g12 * db2 + g13 * db3
    const dg02 = dg12 * beta1 + dg22 * beta2 + dg23 * beta3 + g12 * db1 + g22 * db2 + g23 * db3
    const dg03 = dg13 * beta1 + dg23 * beta2 + dg33 * beta3 + g13 * db1 + g23 * db2 + g33 * db3

    const dggbb =
      dg11 * beta1 * beta1 + dg22 * beta2 * beta2 + dg33 * beta3 * beta3
      + 2 * (dg12 * beta1 * beta2 + dg13 * beta1 * beta3 + dg23 * beta2 * beta3)
    const gbdB =
      (g11 * beta1 + g12 * beta2 + g13 * beta3) * db1
      + (g12 * beta1 + g22 * beta2 + g23 * beta3) * db2
      + (g13 * beta1 + g23 * beta2 + g33 * beta3) * db3
    const dg00 = -2 * alpha * dAlpha[k]! + dggbb + 2 * gbdB

    const spatial =
      T11 * dg11 + T22 * dg22 + T33 * dg33
      + 2 * (T12 * dg12 + T13 * dg13 + T23 * dg23)
    const timeMixed = 2 * (T01 * dg01 + T02 * dg02 + T03 * dg03)

    out3[k] = 0.5 * alpha * (T00 * dg00 + timeMixed + spatial)
  }
}

const src3 = new Float64Array(3)

/** Geometric momentum source [s_{S_1}, s_{S_2}, s_{S_3}] per unit proper volume. */
export function momentumSource3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
): [number, number, number] {
  check(evaluateKerrFluid(p, g, eos, shared), p)
  sourceFromWork3D(shared, g, src3)
  return [src3[0]!, src3[1]!, src3[2]!]
}

export function primitiveToSource3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
): KerrFluidConserved {
  const [s1, s2, s3] = momentumSource3D(p, g, eos)
  return {D: 0, s1, s2, s3, e: 0, b1: 0, b2: 0, b3: 0}
}

export interface KerrFluidSpeeds {
  minus: number
  plus: number
  fast: number
  sound: number
  alfven: number
}

/**
 * Characteristic-speed bounds along axis `dir` ∈ {0, 1, 2} using the isotropic comoving fast-speed bound
 * c² = v_A² + c_s² (1 − v_A²) (Gammie, McKinney & Tóth 2003, eqs. 63–66).
 */
export function wavespeedsFromWork3D(
  w: Readonly<KerrFluidWork>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  press: number,
  dir: 0 | 1 | 2,
): KerrFluidSpeeds {
  const a2 = g.alpha * g.alpha
  const sound2 = eos.gamma * press / w.rhoh
  const alfven2 = w.b2 / (w.rhoh + w.b2)
  const c2 = alfven2 + sound2 * (1 - alfven2)

  const betaD = dir === 0 ? g.beta1 : dir === 1 ? g.beta2 : g.beta3
  const gammaDD = dir === 0 ? w.invGamma[0]! : dir === 1 ? w.invGamma[3]! : w.invGamma[5]!
  const itt = -1 / a2
  const itd = betaD / a2
  const idd = gammaDD - betaD * betaD / a2

  const ut = w.u[0]!, ud = w.u[dir + 1]!
  const A = (1 - c2) * ut * ut - c2 * itt
  const B = (1 - c2) * ut * ud - c2 * itd
  const C = (1 - c2) * ud * ud - c2 * idd
  const root = Math.sqrt(Math.max(B * B - A * C, 0))
  return {
    minus: (B - root) / A,
    plus: (B + root) / A,
    fast: Math.sqrt(c2),
    sound: Math.sqrt(sound2),
    alfven: Math.sqrt(alfven2),
  }
}

export function characteristicSpeeds3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  dir: 0 | 1 | 2,
): KerrFluidSpeeds {
  check(evaluateKerrFluid(p, g, eos, shared), p)
  return wavespeedsFromWork3D(shared, g, eos, p.p, dir)
}

export interface KerrFluidDerived {
  lorentz: number
  b2: number
  sigma: number
  plasmaBeta: number
  specificEnthalpy: number
}

export function derivedQuantities3D(
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
): KerrFluidDerived {
  check(evaluateKerrFluid(p, g, eos, shared), p)
  return {
    lorentz: shared.W,
    b2: shared.b2,
    sigma: shared.b2 / (p.rho * shared.enthalpy),
    plasmaBeta: shared.b2 > 0 ? 2 * p.p / shared.b2 : Infinity,
    specificEnthalpy: shared.enthalpy,
  }
}

/** Valencia τ = E − D from Killing energy e: E = (e + D + β^i S_i) / α. */
export function eulerianTau3D(c: Readonly<KerrFluidConserved>, g: Readonly<KerrFluidMetricSample>): number {
  const bDotS = g.beta1 * c.s1 + g.beta2 * c.s2 + g.beta3 * c.s3
  return (c.e + bDotS + (1 - g.alpha) * c.D) / g.alpha
}

export interface KerrFluidRecoveryOptions {
  /** Relative tolerance on ξ = ρhW². Default 1e-14. */
  tolerance?: number
  maxIterations?: number
}

export type KerrFluidRecovery =
  | {ok: true, primitive: KerrFluidPrimitive, iterations: number, xi: number}
  | {ok: false, reason: 'invalid-input' | 'no-subluminal-root' | 'no-bracket' | 'not-converged', detail: string}

export type KerrFluidRecoveryStatus =
  | {ok: true, iterations: number, xi: number}
  | {ok: false, reason: 'invalid-input' | 'no-subluminal-root' | 'no-bracket' | 'not-converged', detail: string}

const cholScratch = new Float64Array(6)

/**
 * Allocation-free conserved → primitive into `outPrim` for an arbitrary symmetric positive-definite 3×3 spatial metric γ_ij.
 * Uses Cholesky factorization γ = L L^T to rotate (S_i, B^i) into the local Eulerian orthonormal frame,
 * then solves the Mignone & Bodo (2006) scalar equation for ξ = ρhW² via Brent's method.
 */
export function recoverPrimitive3DInto(
  c: Readonly<KerrFluidConserved>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  outPrim: KerrFluidPrimitive,
  options: KerrFluidRecoveryOptions = {},
): KerrFluidRecoveryStatus {
  const tol = options.tolerance ?? 1e-14
  const maxIt = options.maxIterations ?? 200
  const {D} = c
  const tau = eulerianTau3D(c, g)
  if (!(D > 0 && g.alpha > 0 && Number.isFinite(tau + c.s1 + c.s2 + c.s3 + c.b1 + c.b2 + c.b3 + D))) {
    return {ok: false, reason: 'invalid-input', detail: 'D and α must be positive and all variables finite'}
  }
  if (!cholesky3x3(g, cholScratch)) {
    return {ok: false, reason: 'invalid-input', detail: 'Spatial metric is not positive definite'}
  }
  const l11 = cholScratch[0]!, l21 = cholScratch[1]!, l22 = cholScratch[2]!
  const l31 = cholScratch[3]!, l32 = cholScratch[4]!, l33 = cholScratch[5]!

  // Orthonormal covector S̃ = L^{-1} S and vector B̃ = L^T B.
  const sx = c.s1 / l11
  const sy = (c.s2 - l21 * sx) / l22
  const sz = (c.s3 - l31 * sx - l32 * sy) / l33

  const Bx = l11 * c.b1 + l21 * c.b2 + l31 * c.b3
  const By = l22 * c.b2 + l32 * c.b3
  const Bz = l33 * c.b3

  const S2 = sx * sx + sy * sy + sz * sz
  const B2 = Bx * Bx + By * By + Bz * Bz
  const SB = sx * Bx + sy * By + sz * Bz
  const SB2 = SB * SB
  const gm = eos.gamma, gf = (gm - 1) / gm

  // ξ_min where v²(ξ) = 1.
  let lo = 0, hi = Math.sqrt(S2)
  const hAtHi = hi * hi * ((hi + B2) * (hi + B2) - S2) - (2 * hi + B2) * SB2
  if (hAtHi < 0) hi *= 1 + 1e-12
  for (let i = 0; i < 200 && hi - lo > 4e-16 * hi; i++) {
    const mid = 0.5 * (lo + hi)
    const hm = mid * mid * ((mid + B2) * (mid + B2) - S2) - (2 * mid + B2) * SB2
    if (hm > 0) hi = mid; else lo = mid
  }
  const xiMin = hi

  const evalRes = (xi: number) => {
    const xb = xi + B2
    const v2Raw = (xi * xi * S2 + (2 * xi + B2) * SB2) / (xi * xi * xb * xb)
    const v2 = v2Raw < 1 - 2.2e-16 ? v2Raw : 1 - 2.2e-16
    const oneMinus = 1 - v2, vB = SB / xi
    const X = 0.5 * (B2 * (1 + v2) - vB * vB)
    return gf * (xi * oneMinus - D * Math.sqrt(oneMinus)) - ((xi - D) - tau + X)
  }

  let a = Math.max(xiMin, D * (1 - 1e-12))
  let b = gm * (tau + D) * (1 + 1e-12) + 1e-300
  let fa = evalRes(a), fb = evalRes(b)
  if (!(fa > 0)) {
    return {ok: false, reason: 'no-subluminal-root', detail: `energy ${tau + D} too small for momentum and field (f(ξmin) = ${fa})`}
  }
  for (let k = 0; fb > 0 && k < 60; k++) {
    a = b; fa = fb; b *= 2; fb = evalRes(b)
  }
  if (!(fb <= 0)) return {ok: false, reason: 'no-bracket', detail: 'residual does not change sign'}

  let cc = a, fc = fa, d = b - a, e = d, iterations = 0
  for (; iterations < maxIt; iterations++) {
    if (fb * fc > 0) { cc = a; fc = fa; d = b - a; e = d }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = cc; cc = a; fa = fb; fb = fc; fc = fa }
    const tol1 = 2 * 2.2e-16 * Math.abs(b) + 0.5 * tol * Math.abs(b), xm = 0.5 * (cc - b)
    if (Math.abs(xm) <= tol1 || fb === 0) break
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa
      let p: number, q: number
      if (a === cc) {
        p = 2 * xm * s; q = 1 - s
      } else {
        const qq = fa / fc, r = fb / fc
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1))
        q = (qq - 1) * (r - 1) * (s - 1)
      }
      if (p > 0) q = -q
      p = Math.abs(p)
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d; d = p / q
      } else {
        d = xm; e = d
      }
    } else {
      d = xm; e = d
    }
    a = b; fa = fb
    b += Math.abs(d) > tol1 ? d : (xm >= 0 ? tol1 : -tol1)
    fb = evalRes(b)
  }
  if (iterations >= maxIt) return {ok: false, reason: 'not-converged', detail: `ξ = ${b}`}

  const xi = b
  const xb = xi + B2
  const v2Raw = (xi * xi * S2 + (2 * xi + B2) * SB2) / (xi * xi * xb * xb)
  const v2 = v2Raw < 1 - 2.2e-16 ? v2Raw : 1 - 2.2e-16
  const W = 1 / Math.sqrt(1 - v2)
  const vB = SB / xi
  const vxT = (sx + vB * Bx) / xb
  const vyT = (sy + vB * By) / xb
  const vzT = (sz + vB * Bz) / xb

  const v3 = vzT / l33
  const v2c = (vyT - l32 * v3) / l22
  const v1c = (vxT - l21 * v2c - l31 * v3) / l11

  const rho = D / W
  const press = gf * (xi / (W * W) - rho)
  if (!(rho > 0 && press > 0 && Number.isFinite(v1c + v2c + v3 + rho + press))) {
    return {ok: false, reason: 'no-subluminal-root', detail: `recovered ρ = ${rho}, p = ${press}`}
  }
  outPrim.rho = rho; outPrim.p = press
  outPrim.v1 = v1c; outPrim.v2 = v2c; outPrim.v3 = v3
  outPrim.b1 = c.b1; outPrim.b2 = c.b2; outPrim.b3 = c.b3
  return {ok: true, iterations, xi}
}

/** Conserved → primitive for an arbitrary symmetric positive-definite 3×3 spatial metric γ_ij. */
export function recoverPrimitive3D(
  c: Readonly<KerrFluidConserved>,
  g: Readonly<KerrFluidMetricSample>,
  eos: KerrFluidEos,
  options: KerrFluidRecoveryOptions = {},
): KerrFluidRecovery {
  const prim: KerrFluidPrimitive = {rho: 0, p: 0, v1: 0, v2: 0, v3: 0, b1: 0, b2: 0, b3: 0}
  const r = recoverPrimitive3DInto(c, g, eos, prim, options)
  if (!r.ok) return r
  return {ok: true, primitive: prim, iterations: r.iterations, xi: r.xi}
}

/**
 * Convert a comoving fluid-rest-frame radiation 4-force density (netHeatingRate = G^0_co, comovingForce = [G^1_co, G^2_co, G^3_co])
 * into the coordinate covariant 4-force density G_μ on the fluid.
 * For isotropic cooling at rate Λ > 0 per unit proper volume per unit proper time, pass netHeatingRate = −Λ and comovingForce = [0, 0, 0];
 * this yields G_μ = −Λ u_μ (both redshifted energy loss and relativistic radiative drag).
 */
export function comovingRadiationForce(
  netHeatingRate: number,
  comovingForce: readonly [number, number, number],
  p: Readonly<KerrFluidPrimitive>,
  g: Readonly<KerrFluidMetricSample>,
  out: KerrFluidCovariantForce = {gt: 0, gx1: 0, gx2: 0, gx3: 0},
): KerrFluidCovariantForce {
  if (!cholesky3x3(g, cholScratch)) {
    throw new KerrFluidError('invalid-metric', 'Spatial metric is not positive definite')
  }
  const l11 = cholScratch[0]!, l21 = cholScratch[1]!, l22 = cholScratch[2]!
  const l31 = cholScratch[3]!, l32 = cholScratch[4]!, l33 = cholScratch[5]!
  // Contravariant orthonormal velocity ṽ = L^T v.
  const vt1 = l11 * p.v1 + l21 * p.v2 + l31 * p.v3
  const vt2 = l22 * p.v2 + l32 * p.v3
  const vt3 = l33 * p.v3
  const v2 = vt1 * vt1 + vt2 * vt2 + vt3 * vt3
  if (!(v2 >= 0 && v2 < 1 && Number.isFinite(v2))) {
    throw new KerrFluidError('invalid-state', 'Velocity must be subluminal to boost comoving radiation force')
  }
  const W = 1 / Math.sqrt(1 - v2)
  const [f1, f2, f3] = comovingForce
  const vDotF = vt1 * f1 + vt2 * f2 + vt3 * f3
  const g0Eul = W * (netHeatingRate + vDotF)
  const boostFac = ((W * W) / (W + 1)) * vDotF + W * netHeatingRate
  const g1Eul = f1 + boostFac * vt1
  const g2Eul = f2 + boostFac * vt2
  const g3Eul = f3 + boostFac * vt3

  // Coordinate covariant G_i = (L G̃)_i and G_t = −α G̃^0 + β^i G_i.
  const gx1 = l11 * g1Eul
  const gx2 = l21 * g1Eul + l22 * g2Eul
  const gx3 = l31 * g1Eul + l32 * g2Eul + l33 * g3Eul
  const gt = -g.alpha * g0Eul + g.beta1 * gx1 + g.beta2 * gx2 + g.beta3 * gx3

  out.gt = gt; out.gx1 = gx1; out.gx2 = gx2; out.gx3 = gx3
  return out
}

/** Convert covariant 4-force density G_μ into evolved-variable rates per unit proper volume: (q_e = −α G_t, q_{S_i} = α G_i). */
export function covariantForceToEvolvedSource(
  force: Readonly<KerrFluidCovariantForce>,
  g: Readonly<KerrFluidMetricSample>,
): {energy: number, s1: number, s2: number, s3: number} {
  const a = g.alpha
  return {energy: -a * force.gt, s1: a * force.gx1, s2: a * force.gx2, s3: a * force.gx3}
}
