// Ideal GRMHD on a fixed metric: pointwise physics (state conversion, fluxes, sources, wave speeds, primitive recovery).
// The finite-volume evolution lives in grmhdSolver.ts. Geometry is in grmhdMetric.ts.
//
// Formulation (Valencia / Anton et al. 2006, with the Killing-energy form of Gammie et al. 2003): 3+1 split
// ds² = −α²dt² + γ_ij(dx^i + β^i dt)(dx^j + β^j dt), Eulerian velocity v^i, W = (1 − v_i v^i)^(-1/2),
// u^μ = W(1/α, v^i − β^i/α), Eulerian field B^i, comoving field b^μ with
//   b^t = W B^i v_i / α,   b^i = (B^i + α b^t u^i)/W,   b² = (B² + α²(b^t)²)/W².
// Heaviside–Lorentz-like units (c = 1, magnetic pressure b²/2, no 4π). Ideal gas p = (Γ−1) ρ ε, h = 1 + Γ/(Γ−1) p/ρ.
// T^{μν} = (ρh + b²) u^μ u^ν + (p + b²/2) g^{μν} − b^μ b^ν.
//
// Evolved variables per unit proper volume (the metric is stationary, so ∂_t is Killing):
//   D = ρW = α ρ u^t,   S_j = α T^t_j,   e = −α T^t_t − D,   B^i
// where e is the Killing energy density minus rest mass (e = α(τ+D) − β^i S_i − D with the Valencia τ = E − D).
// With √-g = α√γ the system is
//   ∂_t(√γ U) + ∂_x(√γ f) = √γ s,
//   f_D = α ρ u^x,  f_{S_j} = α T^x_j,  f_e = −α T^x_t − α ρ u^x,  f_{B^k} = α (b^k u^x − b^x u^k),
//   s_{S_x} = (α/2) T^{μν} ∂_x g_{μν},  all other sources zero (∂_t g = ∂_y g = ∂_z g = 0).
// The ∇·B = 0 constraint in 1D forces √γ B^x = const; the solver enforces it by never evolving B^x.

import type {GrmhdMetricSample} from './grmhdMetric'

export type GrmhdErrorCode = 'invalid-input' | 'invalid-state' | 'recovery-failed' | 'invalid-metric' | 'cfl-violation' | 'step-budget'

export class GrmhdError extends Error {
  constructor(readonly code: GrmhdErrorCode, message: string, readonly detail?: Record<string, number | string>) {
    super(message)
    this.name = 'GrmhdError'
  }
}

/** Ideal-gas equation of state with adiabatic index Γ. Γ ≤ 2 keeps the sound speed below c for every state. */
export interface GrmhdEos { readonly gamma: number }

export function idealGasEos(gamma: number): GrmhdEos {
  if (!(Number.isFinite(gamma) && gamma > 1 && gamma <= 2)) throw new GrmhdError('invalid-input', 'Adiabatic index must satisfy 1 < Γ ≤ 2', {gamma})
  return {gamma}
}

/** Primitive variables: rest-mass density, gas pressure, Eulerian coordinate-basis velocity and field components. */
export interface GrmhdPrimitive { rho: number, p: number, vx: number, vy: number, vz: number, bx: number, by: number, bz: number }
/** Evolved variables per unit proper volume (see header). `sx..sz` are covariant S_j. */
export interface GrmhdConserved { D: number, sx: number, sy: number, sz: number, e: number, bx: number, by: number, bz: number }

/** Scratch holding one evaluated state. Reused to avoid allocation in the solver's inner loops. */
export class GrmhdWork {
  W = 1; ut = 1; ux = 0; uy = 0; uz = 0
  bt = 0; bxc = 0; byc = 0; bzc = 0
  b2 = 0; vDotB = 0; B2 = 0
  rhoh = 1; pTotal = 0; enthalpy = 1
  // T^{μν}, 0 = t, 1 = x, 2 = y, 3 = z
  T = new Float64Array(16)
  // lowered second index: Tt[μ] = T^μ_t, Tx[μ] = T^μ_x, Ty[μ] = T^μ_y, Tz[μ] = T^μ_z
  Tt = new Float64Array(4); Tx = new Float64Array(4); Ty = new Float64Array(4); Tz = new Float64Array(4)
}

const shared = new GrmhdWork()

/** Evaluate u, b, T^{μν} and mixed components. Returns false when the velocity is not subluminal or the state is invalid. */
export function evaluateGrmhd(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos, w: GrmhdWork): boolean {
  const {rho, p: press, vx, vy, vz, bx, by, bz} = p
  const {alpha, betaX, gammaXX, gammaYY, gammaZZ} = g
  const v2 = gammaXX * vx * vx + gammaYY * vy * vy + gammaZZ * vz * vz
  if (!(rho > 0 && press > 0 && v2 < 1 && Number.isFinite(v2 + bx + by + bz + rho + press))) return false
  const W = 1 / Math.sqrt(1 - v2)
  const ut = W / alpha, ux = W * (vx - betaX / alpha), uy = W * vy, uz = W * vz
  const vDotB = gammaXX * vx * bx + gammaYY * vy * by + gammaZZ * vz * bz
  const B2 = gammaXX * bx * bx + gammaYY * by * by + gammaZZ * bz * bz
  const bt = W * vDotB / alpha
  const bX = (bx + alpha * bt * ux) / W, bY = (by + alpha * bt * uy) / W, bZ = (bz + alpha * bt * uz) / W
  const b2 = (B2 + alpha * alpha * bt * bt) / (W * W)
  const k = eos.gamma / (eos.gamma - 1)
  const rhoh = rho + k * press, tot = rhoh + b2, pT = press + b2 / 2
  const a2 = alpha * alpha
  // inverse metric: g^tt, g^tx, g^xx, g^yy, g^zz
  const itt = -1 / a2, itx = betaX / a2, ixx = 1 / gammaXX - betaX * betaX / a2, iyy = 1 / gammaYY, izz = 1 / gammaZZ
  const u = [ut, ux, uy, uz], b = [bt, bX, bY, bZ], T = w.T
  const inv = [itt, itx, 0, 0, itx, ixx, 0, 0, 0, 0, iyy, 0, 0, 0, 0, izz]
  for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++)
    T[m * 4 + n] = tot * u[m]! * u[n]! + pT * inv[m * 4 + n]! - b[m]! * b[n]!
  const gtt = -a2 + gammaXX * betaX * betaX, gtx = gammaXX * betaX
  for (let m = 0; m < 4; m++) {
    w.Tt[m] = T[m * 4]! * gtt + T[m * 4 + 1]! * gtx
    w.Tx[m] = T[m * 4]! * gtx + T[m * 4 + 1]! * gammaXX
    w.Ty[m] = T[m * 4 + 2]! * gammaYY
    w.Tz[m] = T[m * 4 + 3]! * gammaZZ
  }
  w.W = W; w.ut = ut; w.ux = ux; w.uy = uy; w.uz = uz
  w.bt = bt; w.bxc = bX; w.byc = bY; w.bzc = bZ
  w.b2 = b2; w.vDotB = vDotB; w.B2 = B2
  w.rhoh = rhoh; w.pTotal = pT; w.enthalpy = rhoh / rho
  return true
}

function check(ok: boolean, p: GrmhdPrimitive): void {
  if (!ok) throw new GrmhdError('invalid-state', 'Primitive state has non-positive ρ or p, a superluminal velocity or a non-finite field', {rho: p.rho, p: p.p})
}

/** Write the seven evolved variables (D, S_x, S_y, S_z, e, B^y, B^z) of an evaluated state. B^x is never evolved. */
export function packConserved(w: GrmhdWork, p: GrmhdPrimitive, g: GrmhdMetricSample, out: Float64Array): void {
  const D = p.rho * w.W, a = g.alpha
  out[0] = D; out[1] = a * w.Tx[0]!; out[2] = a * w.Ty[0]!; out[3] = a * w.Tz[0]!; out[4] = -a * w.Tt[0]! - D; out[5] = p.by; out[6] = p.bz
}

/** Write the x-fluxes f (per unit proper volume) in the order of `packConserved`. */
export function packFlux(w: GrmhdWork, p: GrmhdPrimitive, g: GrmhdMetricSample, out: Float64Array): void {
  const a = g.alpha, fD = a * p.rho * w.ux
  out[0] = fD; out[1] = a * w.Tx[1]!; out[2] = a * w.Ty[1]!; out[3] = a * w.Tz[1]!; out[4] = -a * w.Tt[1]! - fD
  out[5] = a * (w.byc * w.ux - w.bxc * w.uy); out[6] = a * (w.bzc * w.ux - w.bxc * w.uz)
}

const pack = new Float64Array(7)

/** Primitive → evolved variables per unit proper volume. */
export function primitiveToConserved(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdConserved {
  check(evaluateGrmhd(p, g, eos, shared), p)
  packConserved(shared, p, g, pack)
  return {D: pack[0]!, sx: pack[1]!, sy: pack[2]!, sz: pack[3]!, e: pack[4]!, bx: p.bx, by: pack[5]!, bz: pack[6]!}
}

/** x-flux f such that ∂_t(√γ U) + ∂_x(√γ f) = √γ s. B^x flux is identically zero in 1D. */
export function primitiveToFlux(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdConserved {
  check(evaluateGrmhd(p, g, eos, shared), p)
  packFlux(shared, p, g, pack)
  return {D: pack[0]!, sx: pack[1]!, sy: pack[2]!, sz: pack[3]!, e: pack[4]!, bx: 0, by: pack[5]!, bz: pack[6]!}
}

/** Source of S_x per unit proper volume: (α/2) T^{μν} ∂_x g_{μν}. Zero for every other variable. */
export function momentumSource(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): number {
  check(evaluateGrmhd(p, g, eos, shared), p)
  return sourceFromWork(shared, g)
}

export function sourceFromWork(w: GrmhdWork, g: GrmhdMetricSample): number {
  const {alpha, betaX, gammaXX, dAlpha, dBetaX, dGammaXX, dGammaYY, dGammaZZ} = g
  const dgtt = -2 * alpha * dAlpha + dGammaXX * betaX * betaX + 2 * gammaXX * betaX * dBetaX
  const dgtx = dGammaXX * betaX + gammaXX * dBetaX
  const T = w.T
  return 0.5 * alpha * (T[0]! * dgtt + 2 * T[1]! * dgtx + T[5]! * dGammaXX + T[10]! * dGammaYY + T[15]! * dGammaZZ)
}

export function primitiveToSource(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdConserved {
  return {D: 0, sx: momentumSource(p, g, eos), sy: 0, sz: 0, e: 0, bx: 0, by: 0, bz: 0}
}

export interface GrmhdSpeeds {
  /** Coordinate velocities dx/dt of the slowest and fastest fast-mode bound in the x direction. */
  minus: number
  plus: number
  /** Isotropic comoving fast-speed bound c_ms, c² = v_A² + c_s²(1 − v_A²). Exact for propagation ⟂ B, an upper bound otherwise. */
  fast: number
  sound: number
  alfven: number
}

/** Characteristic-speed bounds along x (Gammie, McKinney & Tóth 2003, eqs. 63–66; their isotropic fast speed).
 * Solves (1−c²)(u^x − λu^t)² = c²(g^tt λ² − 2 g^tx λ + g^xx). Not the exact fast eigenvalues except for ⟂ B. */
export function wavespeedsFromWork(w: GrmhdWork, g: GrmhdMetricSample, eos: GrmhdEos, press: number): GrmhdSpeeds {
  const a2 = g.alpha * g.alpha
  const sound2 = eos.gamma * press / w.rhoh
  const alfven2 = w.b2 / (w.rhoh + w.b2)
  const c2 = alfven2 + sound2 * (1 - alfven2)
  const itt = -1 / a2, itx = g.betaX / a2, ixx = 1 / g.gammaXX - g.betaX * g.betaX / a2
  const A = (1 - c2) * w.ut * w.ut - c2 * itt
  const B = (1 - c2) * w.ut * w.ux - c2 * itx
  const C = (1 - c2) * w.ux * w.ux - c2 * ixx
  const root = Math.sqrt(Math.max(B * B - A * C, 0))
  return {minus: (B - root) / A, plus: (B + root) / A, fast: Math.sqrt(c2), sound: Math.sqrt(sound2), alfven: Math.sqrt(alfven2)}
}

export function characteristicSpeeds(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdSpeeds {
  check(evaluateGrmhd(p, g, eos, shared), p)
  return wavespeedsFromWork(shared, g, eos, p.p)
}

export interface GrmhdDerived {
  lorentz: number
  /** Comoving field energy b² and the magnetisation σ = b²/(ρh) and plasma β = 2p/b² (Infinity when b = 0). */
  b2: number
  sigma: number
  plasmaBeta: number
  specificEnthalpy: number
}

export function derivedQuantities(p: GrmhdPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdDerived {
  check(evaluateGrmhd(p, g, eos, shared), p)
  const w = shared
  return {lorentz: w.W, b2: w.b2, sigma: w.b2 / (p.rho * w.enthalpy), plasmaBeta: w.b2 > 0 ? 2 * p.p / w.b2 : Infinity, specificEnthalpy: w.enthalpy}
}

export interface GrmhdRecoveryOptions {
  /** Relative tolerance on the unknown ξ = ρhW². Default 1e-14. */
  tolerance?: number
  maxIterations?: number
}

export type GrmhdRecovery =
  | {ok: true, primitive: GrmhdPrimitive, iterations: number, xi: number}
  | {ok: false, reason: 'invalid-input' | 'no-subluminal-root' | 'no-bracket' | 'not-converged', detail: string}

/** Valencia τ = E − D from the evolved Killing-energy variable: E = (e + D + β^x S_x)/α. */
export function eulerianTau(c: GrmhdConserved, g: GrmhdMetricSample): number {
  return (c.e + g.betaX * c.sx + (1 - g.alpha) * c.D) / g.alpha
}

/** Conserved → primitive. The state is rotated to the orthonormal frame of the spatial metric, where it is special-
 * relativistic RMHD, and the scalar equation of Mignone & Bodo (2006) is solved for ξ = ρhW²:
 *   v = (S + (S·B/ξ)B)/(ξ + B²),  E = ξ − p + ½[B²(1+v²) − (v·B)²],  p = (Γ−1)/Γ (ξ/W² − D/W).
 * ξ is bracketed between the v = 1 root and ΓE, so a root exists for every physical state and Brent's method
 * converges. Cold, strongly magnetised states lose digits: p carries absolute error of order ε·E, so p/ρ below about
 * 1e-8 is not recoverable in binary64. */
export function recoverPrimitive(c: GrmhdConserved, g: GrmhdMetricSample, eos: GrmhdEos, options: GrmhdRecoveryOptions = {}): GrmhdRecovery {
  const tol = options.tolerance ?? 1e-14, maxIt = options.maxIterations ?? 200
  const {D} = c, tau = eulerianTau(c, g)
  if (!(D > 0 && Number.isFinite(tau + c.sx + c.sy + c.sz + c.bx + c.by + c.bz + D))) return {ok: false, reason: 'invalid-input', detail: 'D must be positive and all variables finite'}
  const sqx = Math.sqrt(g.gammaXX), sqy = Math.sqrt(g.gammaYY), sqz = Math.sqrt(g.gammaZZ)
  const sx = c.sx / sqx, sy = c.sy / sqy, sz = c.sz / sqz
  const Bx = c.bx * sqx, By = c.by * sqy, Bz = c.bz * sqz
  const S2 = sx * sx + sy * sy + sz * sz, B2 = Bx * Bx + By * By + Bz * Bz, SB = sx * Bx + sy * By + sz * Bz, SB2 = SB * SB
  const gm = eos.gamma, gf = (gm - 1) / gm
  const v2of = (xi: number) => (xi * xi * S2 + (2 * xi + B2) * SB2) / (xi * xi * (xi + B2) * (xi + B2))
  // ξ_min: v² = 1. h(ξ) = ξ²(ξ+B²)² − ξ²S² − (2ξ+B²)(S·B)² is ≤ 0 at 0 and ≥ 0 at |S| by Cauchy–Schwarz.
  const hmin = (xi: number) => xi * xi * ((xi + B2) * (xi + B2) - S2) - (2 * xi + B2) * SB2
  let lo = 0, hi = Math.sqrt(S2)
  if (hmin(hi) < 0) hi *= 1 + 1e-12
  for (let i = 0; i < 200 && hi - lo > 4e-16 * hi; i++) { const mid = 0.5 * (lo + hi); if (hmin(mid) > 0) hi = mid; else lo = mid }
  const xiMin = hi
  const residual = (xi: number) => {
    const v2 = Math.min(v2of(xi), 1 - 2.2e-16), oneMinus = 1 - v2, vB = SB / xi
    const X = 0.5 * (B2 * (1 + v2) - vB * vB)
    return gf * (xi * oneMinus - D * Math.sqrt(oneMinus)) - ((xi - D) - tau + X)
  }
  // Physical states have ξ = ρhW² ≥ ρW = D, so D is also a valid lower bound (it avoids 0/0 for S = 0).
  let a = Math.max(xiMin, D * (1 - 1e-12)), b = gm * (tau + D) * (1 + 1e-12) + 1e-300
  let fa = residual(a), fb = residual(b)
  if (!(fa > 0)) return {ok: false, reason: 'no-subluminal-root', detail: `energy ${tau + D} too small for momentum and field (f(ξmin) = ${fa})`}
  for (let k = 0; fb > 0 && k < 60; k++) { a = b; fa = fb; b *= 2; fb = residual(b) }
  if (!(fb <= 0)) return {ok: false, reason: 'no-bracket', detail: 'residual does not change sign'}
  // Brent
  let cc = a, fc = fa, d = b - a, e = d, iterations = 0
  for (; iterations < maxIt; iterations++) {
    if (fb * fc > 0) { cc = a; fc = fa; d = b - a; e = d }
    if (Math.abs(fc) < Math.abs(fb)) { a = b; b = cc; cc = a; fa = fb; fb = fc; fc = fa }
    const tol1 = 2 * 2.2e-16 * Math.abs(b) + 0.5 * tol * Math.abs(b), xm = 0.5 * (cc - b)
    if (Math.abs(xm) <= tol1 || fb === 0) break
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      const s = fb / fa
      let p: number, q: number
      if (a === cc) { p = 2 * xm * s; q = 1 - s } else {
        const qq = fa / fc, r = fb / fc
        p = s * (2 * xm * qq * (qq - r) - (b - a) * (r - 1)); q = (qq - 1) * (r - 1) * (s - 1)
      }
      if (p > 0) q = -q
      p = Math.abs(p)
      if (2 * p < Math.min(3 * xm * q - Math.abs(tol1 * q), Math.abs(e * q))) { e = d; d = p / q } else { d = xm; e = d }
    } else { d = xm; e = d }
    a = b; fa = fb
    b += Math.abs(d) > tol1 ? d : (xm >= 0 ? tol1 : -tol1)
    fb = residual(b)
  }
  if (iterations >= maxIt) return {ok: false, reason: 'not-converged', detail: `ξ = ${b}`}
  const xi = b, v2 = Math.min(v2of(xi), 1 - 2.2e-16), W = 1 / Math.sqrt(1 - v2)
  const vB = SB / xi, den = xi + B2
  const vx = (sx + vB * Bx) / den / sqx, vy = (sy + vB * By) / den / sqy, vz = (sz + vB * Bz) / den / sqz
  const rho = D / W, press = gf * (xi / (W * W) - rho)
  if (!(rho > 0 && press > 0)) return {ok: false, reason: 'no-subluminal-root', detail: `recovered ρ = ${rho}, p = ${press}`}
  return {ok: true, iterations, xi, primitive: {rho, p: press, vx, vy, vz, bx: c.bx, by: c.by, bz: c.bz}}
}
