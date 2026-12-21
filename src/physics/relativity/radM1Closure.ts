// Pointwise grey relativistic M1 closure, Lorentz transformations, orthonormal-frame GRMHD tetrad adapters,
// covariant stress-energy tensor R^{μν}, 3+1 fluxes, geometric source, characteristic speeds and radiation four-force.
//
// Formulation (Levermore 1984; Shibata et al. 2011; Sądowski et al. 2013; McKinney et al. 2014):
//   3+1 stationary metric matching grmhdMetric.ts:
//     ds² = −α² dt² + γ_xx (dx + β^x dt)² + γ_yy dy² + γ_zz dz²
//   Eulerian orthonormal tetrad e^μ_(a) with normal observer e^μ_(0) = n^μ = (1/α, −β^x/α, 0, 0) and spatial triad
//     e^μ_(1) = (0, 1/√γ_xx, 0, 0),  e^μ_(2) = (0, 0, 1/√γ_yy, 0),  e^μ_(3) = (0, 0, 0, 1/√γ_zz).
//   In the Eulerian orthonormal frame, R^(a)(b) has components (Ê, F̂^a, P̂^{ab}) with tr(P̂) = Ê and |F̂| < Ê.
//   Levermore M1 assumes isotropy in a radiation rest frame u_R^μ, so R^{μν} = (4/3) E_R u_R^μ u_R^ν + (1/3) E_R g^{μν},
//   which is manifestly Lorentz-invariant and strictly causal. Singularity-free form for all f = |F̂|/Ê ∈ [0, 1]:
//     P̂^{ij} = ((1 − f²) / (1 + √(4 − 3f²))) Ê δ^{ij} + (3 / (2 + √(4 − 3f²))) F̂^i F̂^j / Ê.
//   Evolved coordinate variables per unit proper volume (matching grmhd.ts Killing/Valencia variables):
//     eK = −α R^t_t = α Ê − β^x F_x,   F_j = α R^t_j = √γ_jj F̂^j,
//     ∂_t(√γ U_rad) + ∂_x(√γ f_rad) = √γ (s_geom + s_coup),
//     f_{eK} = −α R^x_t,  f_{F_j} = α R^x_j,  s_{geom,F_x} = (α/2) R^{μν} ∂_x g_{μν},  s_coup = (−α G_t, α G_j).

import {recoverPrimitive} from './grmhd'
import type {GrmhdConserved, GrmhdEos, GrmhdPrimitive, GrmhdRecovery, GrmhdRecoveryOptions} from './grmhd'
import {createMetricSample, isValidMetricSample} from './grmhdMetric'
import type {GrmhdMetricSample} from './grmhdMetric'
import {RadM1Error} from './radM1Types'
import type {
  GrmhdOrthonormalPrimitive, GrmhdOrthonormalState, RadM1Closure, RadM1Conserved, RadM1Moments, RadM1Opacity,
  RadM1PressureTensor, RadM1Speeds, RadM1Velocity,
} from './radM1Types'

const MINKOWSKI: GrmhdMetricSample = createMetricSample()

/** True when E > 0, all components are finite, and |F| ≤ maxFluxFactor · E (default 1 − 1e-15). */
export function isRealizableRadiation(m: RadM1Moments, maxFluxFactor = 1): boolean {
  if (!(m.E > 0 && Number.isFinite(m.E + m.fx + m.fy + m.fz) && Number.isFinite(maxFluxFactor) && maxFluxFactor > 0)) return false
  const fMag = Math.hypot(m.fx, m.fy, m.fz)
  return fMag <= maxFluxFactor * m.E
}

function assertRealizable(m: RadM1Moments, label = 'Radiation moments'): void {
  if (!isRealizableRadiation(m))
    throw new RadM1Error('non-realizable', `${label} must satisfy E > 0 and |F| ≤ E`, {E: m.E, fx: m.fx, fy: m.fy, fz: m.fz})
}

function assertSubluminal(v: RadM1Velocity): number {
  const v2 = v.vx * v.vx + v.vy * v.vy + v.vz * v.vz
  if (!(Number.isFinite(v2) && v2 < 1))
    throw new RadM1Error('invalid-state', 'Orthonormal 3-velocity must be finite and strictly subluminal (|v| < 1)', {v2})
  return v2
}

function assertMetric(g: GrmhdMetricSample): void {
  if (!isValidMetricSample(g))
    throw new RadM1Error('invalid-metric', 'Metric sample must have finite entries and positive α, γ_xx, γ_yy, γ_zz')
}

function assertOpacity(op: RadM1Opacity): void {
  const extra = op.extraEmissivity ?? 0
  if (!(Number.isFinite(op.kappaA + op.kappaS + op.equilibriumEnergy + extra)
    && op.kappaA >= 0 && op.kappaS >= 0 && op.equilibriumEnergy >= 0 && extra >= 0))
    throw new RadM1Error('invalid-input', 'Opacities, equilibriumEnergy and extraEmissivity must be finite and non-negative',
      {kappaA: op.kappaA, kappaS: op.kappaS, equilibriumEnergy: op.equilibriumEnergy})
}

/** Eddington factor χ(f) ∈ [1/3, 1] for reduced flux f = |F|/E ∈ [0, 1].
 *  Only `'levermore'` is strictly Lorentz-invariant (exact isotropic radiation rest frame). */
export function m1EddingtonFactor(fluxFactor: number, closure: RadM1Closure = 'levermore'): number {
  if (!(Number.isFinite(fluxFactor) && fluxFactor >= 0 && fluxFactor <= 1))
    throw new RadM1Error('invalid-input', 'Reduced flux factor f must lie in [0, 1]', {fluxFactor})
  if (closure === 'eddington') return 1 / 3
  const f2 = fluxFactor * fluxFactor
  if (closure === 'minerbo') return 1 / 3 + (2 / 15) * (3 * f2 - f2 * fluxFactor + 3 * f2 * f2)
  if (closure === 'levermore') {
    const s = Math.sqrt(Math.max(4 - 3 * f2, 1))
    return (3 + 4 * f2) / (5 + 2 * s)
  }
  throw new RadM1Error('invalid-input', `Unknown M1 closure: ${String(closure)}`)
}

/** Radiation rest-frame 3-velocity β_R, Lorentz factor γ_R and isotropic rest-frame energy density E_R under Levermore M1.
 *  Satisfies R^{μν} = (4/3) E_R u_R^μ u_R^ν + (1/3) E_R g^{μν} for |F| < E. At |F| = E, speed = 1, lorentz = ∞, restEnergy = 0. */
export function m1RadiationRestVelocity(m: RadM1Moments): {bx: number, by: number, bz: number, speed: number, lorentz: number, restEnergy: number} {
  assertRealizable(m)
  const E = m.E, fMag = Math.hypot(m.fx, m.fy, m.fz), f = Math.min(fMag / E, 1)
  const oneMinusF2 = reducedFluxGap(E,fMag)
  const s = Math.sqrt(1 + 3 * oneMinusF2) // exact √(4 − 3f²) without cancellation near f = 1
  const scale = 3 / (2 + s)
  const bx = scale * (m.fx / E), by = scale * (m.fy / E), bz = scale * (m.fz / E)
  const speed = scale * f
  const oneMinusB2 = (12 * oneMinusF2) / ((s + 1) * (s + 2))
  const lorentz = oneMinusB2 > 0 ? 1 / Math.sqrt(oneMinusB2) : Infinity
  // E = E_R (3 + β²)/(3(1 − β²)) = E_R (4γ² − 1)/3 ⇒ E_R = 3 E (1 − β²) / (3 + β²) = E (2s − 2) / ... = E (s − 1) / ... wait:
  // Check: A = (1 − χ)/2 = (s − 1)/3, and in rest frame P_⊥ = E_R / 3 = A E ⇒ E_R = 3 A E = (s − 1) E = 3(1 − f²) E / (1 + s)!
  const restEnergy = (3 * oneMinusF2 / (1 + s)) * E
  return {bx, by, bz, speed, lorentz, restEnergy}
}

/** Singularity-free coefficients A(f), B(f) such that P^{ij} = A E δ^{ij} + B F^i F^j / E. */
export function m1PressureCoefficients(E: number, fx: number, fy: number, fz: number, closure: RadM1Closure = 'levermore'): [number, number] {
  const fMag = Math.hypot(fx, fy, fz)
  const f = Math.min(fMag / E, 1)
  if (closure === 'eddington') return [1 / 3, 0]
  if (closure === 'minerbo') {
    const f2 = f * f
    const B = 0.2 * (3 - f + 3 * f2)
    const A = (1 - B * f2) / 3
    return [A, B]
  }
  const oneMinusF2 = reducedFluxGap(E,fMag)
  const s = Math.sqrt(1 + 3 * oneMinusF2)
  return [oneMinusF2 / (1 + s), 3 / (2 + s)]
}

// Preserve the cancellation-resistant subtraction near streaming without
// squaring a dimensional energy that can underflow or overflow.
function reducedFluxGap(E:number, magnitude:number) {
  return Math.max(0, ((E-magnitude)/E)*(1+magnitude/E))
}

/** Orthonormal-frame symmetric M1 pressure tensor P^{ab}. Trace equals E identically for all closures. */
export function m1PressureTensor(m: RadM1Moments, closure: RadM1Closure = 'levermore'): RadM1PressureTensor {
  assertRealizable(m)
  const [A, B] = m1PressureCoefficients(m.E, m.fx, m.fy, m.fz, closure)
  const iso = A * m.E, k = B / m.E
  return {
    pxx: iso + k * m.fx * m.fx, pxy: k * m.fx * m.fy, pxz: k * m.fx * m.fz,
    pyy: iso + k * m.fy * m.fy, pyz: k * m.fy * m.fz, pzz: iso + k * m.fz * m.fz,
  }
}

/** Rotation-free Lorentz boost of a contravariant 4-vector (t, x, y, z) by 3-velocity v:
 *  maps from frame S' (moving at +v relative to S) into S. Pass −v for the inverse boost S → S'. */
export function lorentzBoost4Vector(t: number, x: number, y: number, z: number, v: RadM1Velocity): [number, number, number, number] {
  const v2 = assertSubluminal(v)
  const W = 1 / Math.sqrt(1 - v2)
  const vDot = v.vx * x + v.vy * y + v.vz * z
  const factor = (W * W / (W + 1)) * vDot + W * t
  return [W * (t + vDot), x + factor * v.vx, y + factor * v.vy, z + factor * v.vz]
}

/** Boost a full orthonormal symmetric radiation tensor (E, F, P) by velocity v (S' → S when S' moves at +v in S). */
function boostRadiationTensor(m: RadM1Moments, P: RadM1PressureTensor, vx: number, vy: number, vz: number): {moments: RadM1Moments, pressure: RadM1PressureTensor} {
  const v2 = vx * vx + vy * vy + vz * vz
  if (v2 === 0) return {moments: {...m}, pressure: {...P}}
  const W = 1 / Math.sqrt(1 - v2)
  const g = W * W / (W + 1)
  // Λ^a_b for boost by +v
  const L = [
    W, W * vx, W * vy, W * vz,
    W * vx, 1 + g * vx * vx, g * vx * vy, g * vx * vz,
    W * vy, g * vy * vx, 1 + g * vy * vy, g * vy * vz,
    W * vz, g * vz * vx, g * vz * vy, 1 + g * vz * vz,
  ]
  const R = [
    m.E, m.fx, m.fy, m.fz,
    m.fx, P.pxx, P.pxy, P.pxz,
    m.fy, P.pxy, P.pyy, P.pyz,
    m.fz, P.pxz, P.pyz, P.pzz,
  ]
  // Compute T = L * R * L^T (symmetric)
  const tmp = new Float64Array(16)
  for (let a = 0; a < 4; a++) {
    for (let c = 0; c < 4; c++) {
      let s = 0
      for (let b = 0; b < 4; b++) s += L[a * 4 + b]! * R[b * 4 + c]!
      tmp[a * 4 + c] = s
    }
  }
  const out = new Float64Array(16)
  for (let a = 0; a < 4; a++) {
    for (let d = a; d < 4; d++) {
      let s = 0
      for (let c = 0; c < 4; c++) s += tmp[a * 4 + c]! * L[d * 4 + c]!
      out[a * 4 + d] = s
      out[d * 4 + a] = s
    }
  }
  return {
    moments: {E: out[0]!, fx: out[1]!, fy: out[2]!, fz: out[3]!},
    pressure: {pxx: out[5]!, pxy: out[6]!, pxz: out[7]!, pyy: out[10]!, pyz: out[11]!, pzz: out[15]!},
  }
}

/** Transform Eulerian orthonormal radiation moments to the comoving fluid rest frame moving at orthonormal velocity v. */
export function eulerianToComovingRadiation(m: RadM1Moments, v: RadM1Velocity, closure: RadM1Closure = 'levermore'): {moments: RadM1Moments, pressure: RadM1PressureTensor} {
  assertRealizable(m)
  assertSubluminal(v)
  const P = m1PressureTensor(m, closure)
  return boostRadiationTensor(m, P, -v.vx, -v.vy, -v.vz)
}

/** Transform comoving fluid-frame radiation moments to the Eulerian orthonormal frame (fluid moves at +v in Eulerian frame). */
export function comovingToEulerianRadiation(comoving: RadM1Moments, v: RadM1Velocity, closure: RadM1Closure = 'levermore'): {moments: RadM1Moments, pressure: RadM1PressureTensor} {
  assertRealizable(comoving, 'Comoving radiation moments')
  assertSubluminal(v)
  const P = m1PressureTensor(comoving, closure)
  return boostRadiationTensor(comoving, P, v.vx, v.vy, v.vz)
}

// ---------------------------------------------------------------------------
// Orthonormal-frame tetrad interface for GRMHD & M1 radiation on GrmhdMetricSample
// ---------------------------------------------------------------------------

/** Map Eulerian orthonormal radiation moments (Ê, F̂^a) to coordinate evolved variables (eK, F_j). */
export function radOrthonormalToConserved(m: RadM1Moments, g: GrmhdMetricSample): RadM1Conserved {
  assertMetric(g)
  assertRealizable(m)
  const fx = Math.sqrt(g.gammaXX) * m.fx
  const fy = Math.sqrt(g.gammaYY) * m.fy
  const fz = Math.sqrt(g.gammaZZ) * m.fz
  return {eK: g.alpha * m.E - g.betaX * fx, fx, fy, fz}
}

/** Map coordinate evolved radiation variables (eK, F_j) to Eulerian orthonormal moments (Ê, F̂^a). */
export function radConservedToOrthonormal(c: RadM1Conserved, g: GrmhdMetricSample): RadM1Moments {
  assertMetric(g)
  if (!Number.isFinite(c.eK + c.fx + c.fy + c.fz))
    throw new RadM1Error('invalid-state', 'Conserved radiation state must be finite')
  return {
    E: (c.eK + g.betaX * c.fx) / g.alpha,
    fx: c.fx / Math.sqrt(g.gammaXX),
    fy: c.fy / Math.sqrt(g.gammaYY),
    fz: c.fz / Math.sqrt(g.gammaZZ),
  }
}

/** Rotate a coordinate-basis GRMHD primitive state to the local Eulerian orthonormal tetrad. */
export function grmhdPrimitiveToOrthonormal(p: GrmhdPrimitive, g: GrmhdMetricSample): GrmhdOrthonormalPrimitive {
  assertMetric(g)
  const sx = Math.sqrt(g.gammaXX), sy = Math.sqrt(g.gammaYY), sz = Math.sqrt(g.gammaZZ)
  return {rho: p.rho, p: p.p, vx: p.vx * sx, vy: p.vy * sy, vz: p.vz * sz, bx: p.bx * sx, by: p.by * sy, bz: p.bz * sz}
}

/** Rotate an Eulerian orthonormal GRMHD primitive state back to coordinate basis. */
export function grmhdOrthonormalToPrimitive(p: GrmhdOrthonormalPrimitive, g: GrmhdMetricSample): GrmhdPrimitive {
  assertMetric(g)
  const sx = Math.sqrt(g.gammaXX), sy = Math.sqrt(g.gammaYY), sz = Math.sqrt(g.gammaZZ)
  return {rho: p.rho, p: p.p, vx: p.vx / sx, vy: p.vy / sy, vz: p.vz / sz, bx: p.bx / sx, by: p.by / sy, bz: p.bz / sz}
}

/** Map coordinate-basis GRMHD conserved variables (grmhd.ts Killing/Valencia form) to Eulerian orthonormal conserved variables. */
export function grmhdConservedToOrthonormal(c: GrmhdConserved, g: GrmhdMetricSample): GrmhdOrthonormalState {
  assertMetric(g)
  const sx = Math.sqrt(g.gammaXX), sy = Math.sqrt(g.gammaYY), sz = Math.sqrt(g.gammaZZ)
  const tau = (c.e + g.betaX * c.sx + (1 - g.alpha) * c.D) / g.alpha
  return {D: c.D, tau, sx: c.sx / sx, sy: c.sy / sy, sz: c.sz / sz, bx: c.bx * sx, by: c.by * sy, bz: c.bz * sz}
}

/** Map Eulerian orthonormal GRMHD conserved variables back to coordinate-basis GRMHD conserved variables. */
export function grmhdOrthonormalToConserved(s: GrmhdOrthonormalState, g: GrmhdMetricSample): GrmhdConserved {
  assertMetric(g)
  const sqx = Math.sqrt(g.gammaXX), sqy = Math.sqrt(g.gammaYY), sqz = Math.sqrt(g.gammaZZ)
  const sx = s.sx * sqx, sy = s.sy * sqy, sz = s.sz * sqz
  // e = α(τ + D) − β^x S_x − D = α τ + (α − 1) D − β^x S_x (avoids D cancellation when α ≈ 1)
  const e = g.alpha * s.tau + (g.alpha - 1) * s.D - g.betaX * sx
  return {D: s.D, sx, sy, sz, e, bx: s.bx / sqx, by: s.by / sqy, bz: s.bz / sqz}
}

/** Compute Eulerian orthonormal GRMHD conserved variables (D, τ, Ŝ, B̂) from orthonormal primitives without rest-mass cancellation. */
export function grmhdOrthonormalFromPrimitive(p: GrmhdOrthonormalPrimitive, eos: GrmhdEos): GrmhdOrthonormalState {
  const v2 = p.vx * p.vx + p.vy * p.vy + p.vz * p.vz
  if (!(p.rho > 0 && p.p > 0 && v2 < 1 && Number.isFinite(v2 + p.rho + p.p + p.bx + p.by + p.bz)))
    throw new RadM1Error('invalid-state', 'Orthonormal GRMHD primitive state is non-physical', {rho: p.rho, p: p.p, v2})
  const W = 1 / Math.sqrt(1 - v2)
  const D = p.rho * W
  const ux = W * p.vx, uy = W * p.vy, uz = W * p.vz, u2 = ux * ux + uy * uy + uz * uz
  const vDotB = p.vx * p.bx + p.vy * p.by + p.vz * p.bz
  const B2 = p.bx * p.bx + p.by * p.by + p.bz * p.bz
  const k = eos.gamma / (eos.gamma - 1)
  const rhohW2 = D * W + k * p.p * W * W
  // τ = D (W − 1) + p (Γ/(Γ−1) W² − 1) + ½ (B²(1 + v²) − (v·B)²), zero D cancellation as v → 0
  const tau = D * (u2 / (W + 1)) + p.p * (k * W * W - 1) + 0.5 * (B2 * (1 + v2) - vDotB * vDotB)
  const fac = rhohW2 + B2
  return {
    D, tau,
    sx: fac * p.vx - vDotB * p.bx,
    sy: fac * p.vy - vDotB * p.by,
    sz: fac * p.vz - vDotB * p.bz,
    bx: p.bx, by: p.by, bz: p.bz,
  }
}

/** Recover Eulerian orthonormal GRMHD primitives from Eulerian orthonormal conserved state via grmhd.ts recovery. */
export function grmhdPrimitiveFromOrthonormal(s: GrmhdOrthonormalState, eos: GrmhdEos, options?: GrmhdRecoveryOptions): GrmhdRecovery {
  return recoverPrimitive({D: s.D, sx: s.sx, sy: s.sy, sz: s.sz, e: s.tau, bx: s.bx, by: s.by, bz: s.bz}, MINKOWSKI, eos, options)
}

// ---------------------------------------------------------------------------
// Pointwise 3+1 M1 tensor, fluxes, geometric source and characteristic speeds
// ---------------------------------------------------------------------------

/** Scratch buffer holding one evaluated radiation state (reused by RadM11D inner loops). */
export class RadM1Work {
  E = 0; fx = 0; fy = 0; fz = 0
  pxx = 0; pxy = 0; pxz = 0; pyy = 0; pyz = 0; pzz = 0
  /** Contravariant R^{μν} in coordinate basis (0=t, 1=x, 2=y, 3=z). */
  R = new Float64Array(16)
  /** Mixed components R^μ_ν: Rt[μ]=R^μ_t, Rx[μ]=R^μ_x, Ry[μ]=R^μ_y, Rz[μ]=R^μ_z. */
  Rt = new Float64Array(4); Rx = new Float64Array(4); Ry = new Float64Array(4); Rz = new Float64Array(4)
}

const sharedWork = new RadM1Work()
const sharedPack = new Float64Array(4)

/** Evaluate orthonormal P^{ab}, contravariant coordinate R^{μν}, and mixed R^μ_ν. Returns false if non-realizable. */
export function evaluateRadM1(m: RadM1Moments, g: GrmhdMetricSample, w: RadM1Work, closure: RadM1Closure = 'levermore'): boolean {
  if (!isRealizableRadiation(m)) return false
  const [A, B] = m1PressureCoefficients(m.E, m.fx, m.fy, m.fz, closure)
  const iso = A * m.E, k = B / m.E
  const pxx = iso + k * m.fx * m.fx, pxy = k * m.fx * m.fy, pxz = k * m.fx * m.fz
  const pyy = iso + k * m.fy * m.fy, pyz = k * m.fy * m.fz, pzz = iso + k * m.fz * m.fz

  const {alpha, betaX, gammaXX, gammaYY, gammaZZ} = g
  const ia = 1 / alpha, ia2 = ia * ia, ba = betaX * ia
  const isx = 1 / Math.sqrt(gammaXX), isy = 1 / Math.sqrt(gammaYY), isz = 1 / Math.sqrt(gammaZZ)

  const R = w.R
  R[0] = m.E * ia2
  const rtx = -ba * ia * m.E + ia * isx * m.fx
  const rty = ia * isy * m.fy
  const rtz = ia * isz * m.fz
  R[1] = rtx; R[4] = rtx
  R[2] = rty; R[8] = rty
  R[3] = rtz; R[12] = rtz
  R[5] = ba * ba * m.E - 2 * ba * isx * m.fx + pxx / gammaXX
  const rxy = -ba * isy * m.fy + isx * isy * pxy
  const rxz = -ba * isz * m.fz + isx * isz * pxz
  R[6] = rxy; R[9] = rxy
  R[7] = rxz; R[13] = rxz
  R[10] = pyy / gammaYY
  const ryz = isy * isz * pyz
  R[11] = ryz; R[14] = ryz
  R[15] = pzz / gammaZZ

  const gtt = -alpha * alpha + gammaXX * betaX * betaX
  const gtx = gammaXX * betaX
  for (let mu = 0; mu < 4; mu++) {
    const row = mu * 4
    w.Rt[mu] = R[row]! * gtt + R[row + 1]! * gtx
    w.Rx[mu] = R[row]! * gtx + R[row + 1]! * gammaXX
    w.Ry[mu] = R[row + 2]! * gammaYY
    w.Rz[mu] = R[row + 3]! * gammaZZ
  }
  w.E = m.E; w.fx = m.fx; w.fy = m.fy; w.fz = m.fz
  w.pxx = pxx; w.pxy = pxy; w.pxz = pxz; w.pyy = pyy; w.pyz = pyz; w.pzz = pzz
  return true
}

/** Write evolved radiation variables (eK, F_x, F_y, F_z) per unit proper volume from evaluated scratch. */
export function packRadM1Conserved(w: RadM1Work, g: GrmhdMetricSample, out: Float64Array): void {
  const a = g.alpha
  out[0] = -a * w.Rt[0]!; out[1] = a * w.Rx[0]!; out[2] = a * w.Ry[0]!; out[3] = a * w.Rz[0]!
}

/** Write x-fluxes (−α R^x_t, α R^x_x, α R^x_y, α R^x_z) per unit proper volume from evaluated scratch. */
export function packRadM1Flux(w: RadM1Work, g: GrmhdMetricSample, out: Float64Array): void {
  const a = g.alpha
  out[0] = -a * w.Rt[1]!; out[1] = a * w.Rx[1]!; out[2] = a * w.Ry[1]!; out[3] = a * w.Rz[1]!
}

/** Geometric momentum source s_{F_x} = (α/2) R^{μν} ∂_x g_{μν} from evaluated scratch. */
export function radM1SourceFromWork(w: RadM1Work, g: GrmhdMetricSample): number {
  const {alpha, betaX, gammaXX, dAlpha, dBetaX, dGammaXX, dGammaYY, dGammaZZ} = g
  const dgtt = -2 * alpha * dAlpha + dGammaXX * betaX * betaX + 2 * gammaXX * betaX * dBetaX
  const dgtx = dGammaXX * betaX + gammaXX * dBetaX
  const R = w.R
  return 0.5 * alpha * (R[0]! * dgtt + 2 * R[1]! * dgtx + R[5]! * dGammaXX + R[10]! * dGammaYY + R[15]! * dGammaZZ)
}

/** Contravariant coordinate radiation stress-energy tensor R^{μν} (flat 4×4 row-major Float64Array). */
export function radM1StressEnergy(m: RadM1Moments, g: GrmhdMetricSample, closure: RadM1Closure = 'levermore'): Float64Array {
  assertMetric(g)
  if (!evaluateRadM1(m, g, sharedWork, closure)) assertRealizable(m)
  return sharedWork.R.slice()
}

/** Coordinate x-fluxes (−α R^x_t, α R^x_x, α R^x_y, α R^x_z) per unit proper volume. */
export function radM1ToFlux(m: RadM1Moments, g: GrmhdMetricSample, closure: RadM1Closure = 'levermore'): RadM1Conserved {
  assertMetric(g)
  if (!evaluateRadM1(m, g, sharedWork, closure)) assertRealizable(m)
  packRadM1Flux(sharedWork, g, sharedPack)
  return {eK: sharedPack[0]!, fx: sharedPack[1]!, fy: sharedPack[2]!, fz: sharedPack[3]!}
}

/** Geometric x-momentum source per unit proper volume: (α/2) R^{μν} ∂_x g_{μν}. Zero for eK, F_y, F_z. */
export function radM1MomentumSource(m: RadM1Moments, g: GrmhdMetricSample, closure: RadM1Closure = 'levermore'): number {
  assertMetric(g)
  if (!evaluateRadM1(m, g, sharedWork, closure)) assertRealizable(m)
  return radM1SourceFromWork(sharedWork, g)
}

/** Exact characteristic speeds along x in both Eulerian orthonormal and coordinate (dx/dt) frames.
 *  For Levermore M1, R^{μν} is an isotropic ultra-relativistic fluid (c_s = 1/√3) in the radiation rest frame β_R,
 *  so the eigenvalues are exact relativistic Euler speeds: contact β_Rx and acoustic
 *    λ̂_± = (2 β_Rx ± √((1 − β_R²)(3 − β_R² − 2 β_Rx²))) / (3 − β_R²). */
export function radM1CharacteristicSpeeds(m: RadM1Moments, g: GrmhdMetricSample, closure: RadM1Closure = 'levermore'): RadM1Speeds {
  assertMetric(g)
  assertRealizable(m)
  const scale = g.alpha / Math.sqrt(g.gammaXX)
  let om: number, op: number, oc: number
  if (closure === 'eddington') {
    const c0 = 1 / Math.sqrt(3)
    om = -c0; op = c0; oc = 0
  } else if (closure === 'minerbo') {
    // Causal analytic envelope for Minerbo: compute exact 1D/3D Jacobian bounds via Cardano/characteristic speeds;
    // since Minerbo shares isotropic (±1/√3) and free-streaming (±1) limits with Levermore and stays within [-1, 1],
    // evaluate the exact Levermore acoustic speeds for the same reduced flux and widen slightly if needed to enclose Minerbo.
    const fMag = Math.hypot(m.fx, m.fy, m.fz), f = Math.min(fMag / m.E, 1)
    const fx = m.fx / m.E
    const B = 0.2 * (3 - f + 3 * f * f)
    oc = B * fx
    // Exact 1D characteristic speeds of Minerbo along x when transverse flux vanishes, widened conservatively to causal envelope:
    const chiP = (2 / 15) * (6 * f - 3 * f * f + 12 * f * f * f)
    const oneMinusF2 = Math.max(((m.E - fMag) * (m.E + fMag)) / (m.E * m.E), 0)
    const s = Math.sqrt(1 + 3 * oneMinusF2)
    const bScale = 3 / (2 + s), b2 = bScale * bScale * f * f, bx = bScale * fx
    const oneMinusB2 = (12 * oneMinusF2) / ((s + 1) * (s + 2))
    const disc = Math.sqrt(Math.max(oneMinusB2 * (3 - b2 - 2 * bx * bx), 0))
    const lm = (2 * bx - disc) / (3 - b2), lp = (2 * bx + disc) / (3 - b2)
    const chi = m1EddingtonFactor(f, 'minerbo')
    const d1 = Math.sqrt(Math.max(0.25 * chiP * chiP + chi - f * chiP, 0))
    const sgn = fx >= 0 ? 1 : -1
    const m1 = sgn * (0.5 * chiP) - d1, m2 = sgn * (0.5 * chiP) + d1
    om = Math.max(-1, Math.min(lm, m1))
    op = Math.min(1, Math.max(lp, m2))
  } else {
    const E = m.E, fMag = Math.hypot(m.fx, m.fy, m.fz)
    const oneMinusF2 = Math.max(((E - fMag) * (E + fMag)) / (E * E), 0)
    const s = Math.sqrt(1 + 3 * oneMinusF2)
    const bScale = 3 / (2 + s)
    const bx = bScale * (m.fx / E)
    const by = bScale * (m.fy / E)
    const bz = bScale * (m.fz / E)
    const b2 = Math.min(bx * bx + by * by + bz * bz, 1)
    const oneMinusB2 = (12 * oneMinusF2) / ((s + 1) * (s + 2))
    const denom = 3 - b2
    const disc = Math.sqrt(Math.max(oneMinusB2 * (3 - b2 - 2 * bx * bx), 0))
    oc = bx
    om = Math.max(-1, (2 * bx - disc) / denom)
    op = Math.min(1, (2 * bx + disc) / denom)
  }
  return {
    minus: scale * om - g.betaX,
    plus: scale * op - g.betaX,
    contact: scale * oc - g.betaX,
    orthonormalMinus: om,
    orthonormalPlus: op,
    orthonormalContact: oc,
  }
}

// ---------------------------------------------------------------------------
// Covariant grey radiation four-force G^μ (absorption, emission, scattering)
// ---------------------------------------------------------------------------

/** Comoving fluid-frame radiation four-force G̃^(a) = (κ_a(E_eq − Ẽ) + η_extra, −(κ_a + κ_s) F̃^i). */
export function radiationFourForceComoving(comoving: RadM1Moments, opacity: RadM1Opacity): [number, number, number, number] {
  assertRealizable(comoving, 'Comoving radiation moments')
  assertOpacity(opacity)
  const kTot = opacity.kappaA + opacity.kappaS
  const extra = opacity.extraEmissivity ?? 0
  return [
    opacity.kappaA * (opacity.equilibriumEnergy - comoving.E) + extra,
    -kTot * comoving.fx,
    -kTot * comoving.fy,
    -kTot * comoving.fz,
  ]
}

/** Eulerian orthonormal radiation four-force Ĝ^(a) = (κ_a E_eq + η_extra + κ_s Ẽ) û^a − (κ_a + κ_s) Q^a,
 *  where Q^a = −R̂^{ab} û_b. Positive Ĝ^(0) adds energy to radiation and removes it from matter. */
export function radiationFourForceOrthonormal(
  m: RadM1Moments, v: RadM1Velocity, opacity: RadM1Opacity, closure: RadM1Closure = 'levermore',
): [number, number, number, number] {
  assertRealizable(m)
  const v2 = assertSubluminal(v)
  assertOpacity(opacity)
  const P = m1PressureTensor(m, closure)
  const W = 1 / Math.sqrt(1 - v2)
  const vDotF = v.vx * m.fx + v.vy * m.fy + v.vz * m.fz
  const PvX = P.pxx * v.vx + P.pxy * v.vy + P.pxz * v.vz
  const PvY = P.pxy * v.vx + P.pyy * v.vy + P.pyz * v.vz
  const PvZ = P.pxz * v.vx + P.pyz * v.vy + P.pzz * v.vz
  const vPv = v.vx * PvX + v.vy * PvY + v.vz * PvZ
  const Etilde = W * W * (m.E - 2 * vDotF + vPv)
  const kTot = opacity.kappaA + opacity.kappaS
  const eta = opacity.kappaA * opacity.equilibriumEnergy + (opacity.extraEmissivity ?? 0) + opacity.kappaS * Etilde
  return [
    W * (eta - kTot * (m.E - vDotF)),
    W * (eta * v.vx - kTot * (m.fx - PvX)),
    W * (eta * v.vy - kTot * (m.fy - PvY)),
    W * (eta * v.vz - kTot * (m.fz - PvZ)),
  ]
}

/** Coordinate-basis coupling source terms (−α G_t, α G_x, α G_y, α G_z) for evolved variables (eK, F_x, F_y, F_z).
 *  The opposite sign enters the GRMHD energy (e) and momentum (S_j) equations, conserving total energy and momentum. */
export function radiationFourForceCoordinate(
  m: RadM1Moments, vCoord: RadM1Velocity, g: GrmhdMetricSample, opacity: RadM1Opacity, closure: RadM1Closure = 'levermore',
): RadM1Conserved {
  assertMetric(g)
  const sx = Math.sqrt(g.gammaXX), sy = Math.sqrt(g.gammaYY), sz = Math.sqrt(g.gammaZZ)
  const vHat: RadM1Velocity = {vx: vCoord.vx * sx, vy: vCoord.vy * sy, vz: vCoord.vz * sz}
  const [g0, g1, g2, g3] = radiationFourForceOrthonormal(m, vHat, opacity, closure)
  const Gx = sx * g1, Gy = sy * g2, Gz = sz * g3
  // −G_t = α Ĝ^(0) − β^x G_x
  const negGt = g.alpha * g0 - g.betaX * Gx
  return {eK: g.alpha * negGt, fx: g.alpha * Gx, fy: g.alpha * Gy, fz: g.alpha * Gz}
}

/** Convert Eulerian orthonormal GRMHD primitives directly to coordinate-basis GRMHD conserved variables. */
export function grmhdOrthonormalPrimitiveToConserved(p: GrmhdOrthonormalPrimitive, g: GrmhdMetricSample, eos: GrmhdEos): GrmhdConserved {
  return grmhdOrthonormalToConserved(grmhdOrthonormalFromPrimitive(p, eos), g)
}
