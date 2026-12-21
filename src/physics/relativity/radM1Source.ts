// Conservative matter-radiation coupling source solvers (absorption, emission, scattering),
// including unconditionally stiff-safe implicit backward-Euler solvers in the Eulerian orthonormal frame
// and coordinate-basis GRMHD coupling adapters.

import type {GrmhdConserved, GrmhdEos} from './grmhd'
import {isValidMetricSample} from './grmhdMetric'
import type {GrmhdMetricSample} from './grmhdMetric'
import {
  comovingToEulerianRadiation, eulerianToComovingRadiation, grmhdConservedToOrthonormal,
  grmhdOrthonormalFromPrimitive, grmhdOrthonormalToConserved, grmhdOrthonormalToPrimitive,
  grmhdPrimitiveFromOrthonormal, isRealizableRadiation, m1PressureCoefficients,
  radConservedToOrthonormal, radOrthonormalToConserved, radiationFourForceComoving,
  lorentzBoost4Vector,
} from './radM1Closure'
import {RadM1Error} from './radM1Types'
import type {
  GrmhdOrthonormalPrimitive, GrmhdOrthonormalState, RadM1Closure, RadM1Conserved,
  RadM1CoupledSourceResult, RadM1ImplicitOptions, RadM1ImplicitResult, RadM1Moments,
  RadM1Opacity, RadM1ThermalModel, RadM1Velocity,
} from './radM1Types'

// ---------------------------------------------------------------------------
// Thermal & opacity model constructors
// ---------------------------------------------------------------------------

/** Constant linear opacities κ_a, κ_s [L^-1] with LTE blackbody E_eq(T) = a_R T^4, T = Θ (p / ρ). */
export function constantOpacityModel(opts: {
  kappaA: number
  kappaS: number
  radiationConstant: number
  temperatureScale?: number
  extraEmissivity?: number
}): RadM1ThermalModel {
  const {kappaA, kappaS, radiationConstant} = opts
  const temperatureScale = opts.temperatureScale ?? 1
  const extraEmissivity = opts.extraEmissivity ?? 0
  if (!(Number.isFinite(kappaA + kappaS + radiationConstant + temperatureScale + extraEmissivity)
    && kappaA >= 0 && kappaS >= 0 && radiationConstant >= 0 && temperatureScale > 0 && extraEmissivity >= 0))
    throw new RadM1Error('invalid-input', 'Invalid constantOpacityModel parameters')
  return {
    radiationConstant,
    temperatureScale,
    opacity: () => ({kappaA, kappaS, extraEmissivity}),
  }
}

/** Mass-proportional opacities κ_a = ρ κ_{a,mass}, κ_s = ρ κ_{s,mass} [L^-1] with E_eq = a_R T^4. */
export function massOpacityModel(opts: {
  kappaAMass: number
  kappaSMass: number
  radiationConstant: number
  temperatureScale?: number
}): RadM1ThermalModel {
  const {kappaAMass, kappaSMass, radiationConstant} = opts
  const temperatureScale = opts.temperatureScale ?? 1
  if (!(Number.isFinite(kappaAMass + kappaSMass + radiationConstant + temperatureScale)
    && kappaAMass >= 0 && kappaSMass >= 0 && radiationConstant >= 0 && temperatureScale > 0))
    throw new RadM1Error('invalid-input', 'Invalid massOpacityModel parameters')
  return {
    radiationConstant,
    temperatureScale,
    opacity: (rho) => ({kappaA: rho * kappaAMass, kappaS: rho * kappaSMass}),
  }
}

/** Kramers-like power-law absorption opacity κ_a = κ_0 ρ^a T^b plus electron-like scattering κ_s = ρ κ_{s,mass}.
 *  Defaults match free-free / Kramers scaling: densityExponent = 2, temperatureExponent = −3.5. */
export function kramersOpacityModel(opts: {
  kappa0: number
  kappaSMass: number
  radiationConstant: number
  temperatureScale?: number
  densityExponent?: number
  temperatureExponent?: number
}): RadM1ThermalModel {
  const {kappa0, kappaSMass, radiationConstant} = opts
  const temperatureScale = opts.temperatureScale ?? 1
  const a = opts.densityExponent ?? 2
  const b = opts.temperatureExponent ?? -3.5
  if (!(Number.isFinite(kappa0 + kappaSMass + radiationConstant + temperatureScale + a + b)
    && kappa0 >= 0 && kappaSMass >= 0 && radiationConstant >= 0 && temperatureScale > 0))
    throw new RadM1Error('invalid-input', 'Invalid kramersOpacityModel parameters')
  return {
    radiationConstant,
    temperatureScale,
    opacity: (rho, T) => ({kappaA: kappa0 * Math.pow(rho, a) * Math.pow(T, b), kappaS: rho * kappaSMass}),
  }
}

/** Solve c_V T + β a_R T^4 = E_tot for the unique positive temperature T > 0 (c_V = ρ / ((Γ−1)Θ)).
 *  Convex and strictly increasing, so Newton from min(E_tot/c_V, (E_tot/(β a_R))^(1/4)) converges monotonically. */
function solveThermalQuartic(cV: number, betaAR: number, totalEnergy: number): number {
  if (!(cV > 0 && betaAR >= 0 && totalEnergy > 0 && Number.isFinite(cV + betaAR + totalEnergy)))
    throw new RadM1Error('invalid-input', 'Thermal equilibrium inputs must be positive and finite')
  if (betaAR === 0) return totalEnergy / cV
  let T = Math.min(totalEnergy / cV, Math.pow(totalEnergy / betaAR, 0.25))
  for (let it = 0; it < 60; it++) {
    const T3 = T * T * T
    const f = cV * T + betaAR * T3 * T - totalEnergy
    const df = cV + 4 * betaAR * T3
    const dT = f / df
    T -= dT
    if (Math.abs(dT) <= 1e-15 * T) break
  }
  return T
}

/** Exact static LTE equilibrium temperature T* solving ρ T / ((Γ−1)Θ) + a_R T^4 = totalInternalAndRadEnergy. */
export function thermalEquilibriumTemperature(
  rho: number, totalInternalAndRadEnergy: number, eos: GrmhdEos, thermal: RadM1ThermalModel,
): number {
  const cV = rho / ((eos.gamma - 1) * thermal.temperatureScale)
  return solveThermalQuartic(cV, thermal.radiationConstant, totalInternalAndRadEnergy)
}

// ---------------------------------------------------------------------------
// Dense 4×4 linear solver (partial pivoting, no allocation)
// ---------------------------------------------------------------------------

function solve4x4(A: Float64Array, b: Float64Array, x: Float64Array): boolean {
  // Copy into working 4×5 augmented layout
  const M = new Float64Array(20)
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) M[r * 5 + c] = A[r * 4 + c]!
    M[r * 5 + 4] = b[r]!
  }
  for (let col = 0; col < 4; col++) {
    let piv = col, best = Math.abs(M[col * 5 + col]!)
    for (let r = col + 1; r < 4; r++) {
      const v = Math.abs(M[r * 5 + col]!)
      if (v > best) { best = v; piv = r }
    }
    if (!(best > 0 && Number.isFinite(best))) return false
    if (piv !== col) {
      for (let c = col; c < 5; c++) {
        const tmp = M[col * 5 + c]!
        M[col * 5 + c] = M[piv * 5 + c]!
        M[piv * 5 + c] = tmp
      }
    }
    const diag = M[col * 5 + col]!
    for (let r = col + 1; r < 4; r++) {
      const fac = M[r * 5 + col]! / diag
      if (fac === 0) continue
      for (let c = col + 1; c < 5; c++) M[r * 5 + c] = M[r * 5 + c]! - fac * M[col * 5 + c]!
    }
  }
  for (let r = 3; r >= 0; r--) {
    let s = M[r * 5 + 4]!
    for (let c = r + 1; c < 4; c++) s -= M[r * 5 + c]! * x[c]!
    const v = s / M[r * 5 + r]!
    if (!Number.isFinite(v)) return false
    x[r] = v
  }
  return true
}

// ---------------------------------------------------------------------------
// Case 1: Implicit fixed-background radiation solver (stiff-safe for all κΔt ≥ 0)
// ---------------------------------------------------------------------------

/** Analytical derivatives of P^{ij}(E, F) · v_j with respect to (E, F_x, F_y, F_z) for Levermore, Minerbo, Eddington. */
function pressureDotVAndJacobian(
  E: number, fx: number, fy: number, fz: number,
  vx: number, vy: number, vz: number, closure: RadM1Closure,
  pvOut: Float64Array, dpOut: Float64Array, // dpOut is 3×4: row i, col 0=dE, 1=dfx, 2=dfy, 3=dfz
): void {
  const fMag = Math.hypot(fx, fy, fz)
  const f = Math.min(fMag / E, 1)
  const f2 = f * f
  const invE = 1 / E
  const gx = fx * invE, gy = fy * invE, gz = fz * invE
  const gDotV = gx * vx + gy * vy + gz * vz

  let A: number, B: number, dAdu: number, dBdu: number
  if (closure === 'eddington') {
    A = 1 / 3; B = 0; dAdu = 0; dBdu = 0
  } else if (closure === 'minerbo') {
    // B(f) = 0.2 (3 − f + 3f²), A(f) = (1 − B f²)/3; d/d(f²) = (1/(2f)) d/df
    B = 0.2 * (3 - f + 3 * f2)
    A = (1 - B * f2) / 3
    if (f > 1e-12) {
      const dBdf = 0.2 * (-1 + 6 * f)
      dBdu = dBdf / (2 * f)
      dAdu = -(B + f2 * dBdu) / 3
    } else {
      // Smooth limit as f → 0: ignore non-analytic |f| term at f = 0 (contribution is O(f) = 0)
      dBdu = 0
      dAdu = -B / 3
    }
  } else {
    const oneMinusF2 = Math.max(((E - fMag) * (E + fMag)) * invE * invE, 0)
    const s = Math.sqrt(1 + 3 * oneMinusF2)
    A = oneMinusF2 / (1 + s)
    B = 3 / (2 + s)
    dAdu = -0.5 / s
    const t = 2 + s
    dBdu = 4.5 / (s * t * t)
  }

  // P^{ij} v_j = A E v^i + B E (g·v) g^i
  pvOut[0] = E * (A * vx + B * gDotV * gx)
  pvOut[1] = E * (A * vy + B * gDotV * gy)
  pvOut[2] = E * (A * vz + B * gDotV * gz)

  const cE_v = A - 2 * f2 * dAdu
  const cE_g = -(B + 2 * f2 * dBdu) * gDotV
  const gVec = [gx, gy, gz]
  const vVec = [vx, vy, vz]
  for (let i = 0; i < 3; i++) {
    const gi = gVec[i]!, vi = vVec[i]!
    // ∂(P^{ij} v_j) / ∂E
    dpOut[i * 4 + 0] = cE_v * vi + cE_g * gi
    for (let k = 0; k < 3; k++) {
      const gk = gVec[k]!, vk = vVec[k]!
      const dik = i === k ? 1 : 0
      // ∂(P^{ij} v_j) / ∂F^k = 2 dAdu g_k v_i + 2 dBdu (g·v) g_i g_k + B (δ_{ik} (g·v) + g_i v_k)
      dpOut[i * 4 + 1 + k] = 2 * dAdu * gk * vi + 2 * dBdu * gDotV * gi * gk + B * (dik * gDotV + gi * vk)
    }
  }
}

export interface FixedBackgroundCoreResult {
  moments: RadM1Moments
  comoving: RadM1Moments
  fourForce: [number, number, number, number]
  iterations: number
  residual: number
}

/** Core comoving-frame backward-Euler solver accepting arbitrary Eulerian predictor U_pred = (u0, u1, u2, u3).
 *  Solves U − U_pred = dtProper · Ĝ(U) by transforming to the comoving frame where the scaled system has
 *  O(1) condition number for ALL κΔt ∈ [0, ∞) (approaching identity as κΔt → ∞). */
export function solveFixedBackgroundCore(
  u0: number, u1: number, u2: number, u3: number,
  vx: number, vy: number, vz: number,
  opacity: RadM1Opacity, dtProper: number,
  closure: RadM1Closure, tol: number, maxIt: number,
  warmGuess?: RadM1Moments,
): FixedBackgroundCoreResult {
  const v2 = vx * vx + vy * vy + vz * vz
  const tauA = dtProper * opacity.kappaA
  const tauTot = dtProper * (opacity.kappaA + opacity.kappaS)
  const etaTot = tauA * opacity.equilibriumEnergy + dtProper * (opacity.extraEmissivity ?? 0)

  // Fast exact closed-form path when fluid is at rest in the Eulerian orthonormal frame
  if (v2 === 0) {
    const E = (u0 + etaTot) / (1 + tauA)
    const inv = 1 / (1 + tauTot)
    const fx = u1 * inv, fy = u2 * inv, fz = u3 * inv
    if (!(E > 0 && Math.hypot(fx, fy, fz) <= E * (1 + 1e-12)))
      throw new RadM1Error('non-realizable', 'Implicit static radiation update produced non-realizable moments', {E, fx, fy, fz})
    const fMag = Math.hypot(fx, fy, fz)
    const clamp = fMag > E ? (1 - 1e-15) * E / fMag : 1
    const m: RadM1Moments = {E, fx: fx * clamp, fy: fy * clamp, fz: fz * clamp}
    const g = radiationFourForceComoving(m, opacity)
    return {moments: m, comoving: {...m}, fourForce: g, iterations: 1, residual: 0}
  }

  const W = 1 / Math.sqrt(1 - v2)
  const vDotU = vx * u1 + vy * u2 + vz * u3
  const gFac = (W * W) / (W + 1)
  // Boost predictor U_pred into comoving frame: ũ = Λ^{-1} U_pred
  const tu0 = W * (u0 - vDotU)
  const shift = gFac * vDotU - W * u0
  const tu1 = u1 + shift * vx
  const tu2 = u2 + shift * vy
  const tu3 = u3 + shift * vz

  const denomE = W + tauA
  const denomF = W + tauTot
  const cE = W / denomE
  const cF = W / denomF
  const rhsE = (tu0 + etaTot) / denomE
  const rhsFx = tu1 / denomF
  const rhsFy = tu2 / denomF
  const rhsFz = tu3 / denomF

  const pv = new Float64Array(3)
  const dp = new Float64Array(12)
  const res = new Float64Array(4)
  const J = new Float64Array(16)
  const dx = new Float64Array(4)

  const evalRes = (E: number, fx: number, fy: number, fz: number, out: Float64Array): number => {
    const [A, B] = m1PressureCoefficients(E, fx, fy, fz, closure)
    const invE = 1 / E
    const fDotV = (fx * vx + fy * vy + fz * vz) * invE
    const pvX = E * (A * vx + B * fDotV * fx * invE)
    const pvY = E * (A * vy + B * fDotV * fy * invE)
    const pvZ = E * (A * vz + B * fDotV * fz * invE)
    out[0] = E + cE * (vx * fx + vy * fy + vz * fz) - rhsE
    out[1] = fx + cF * pvX - rhsFx
    out[2] = fy + cF * pvY - rhsFy
    out[3] = fz + cF * pvZ - rhsFz
    return Math.hypot(out[0]!, out[1]!, out[2]!, out[3]!)
  }

  // Build candidate initial guesses and choose the smallest residual
  let E = Math.max(rhsE, 1e-30), fx = 0, fy = 0, fz = 0
  let bestNorm = evalRes(E, fx, fy, fz, res)

  const tryGuess = (g: RadM1Moments) => {
    if (!isRealizableRadiation(g, 1 - 1e-13)) return
    const nrm = evalRes(g.E, g.fx, g.fy, g.fz, res)
    if (nrm < bestNorm) { bestNorm = nrm; E = g.E; fx = g.fx; fy = g.fy; fz = g.fz }
  }

  if (warmGuess) tryGuess(warmGuess)
  if (u0 > 0 && Math.hypot(u1, u2, u3) < (1 - 1e-13) * u0) {
    const boosted = eulerianToComovingRadiation({E: u0, fx: u1, fy: u2, fz: u3}, {vx, vy, vz}, closure).moments
    tryGuess(boosted)
  }

  const scale = Math.max(Math.abs(rhsE), Math.hypot(rhsFx, rhsFy, rhsFz), E, 1e-30)
  let iterations = 0
  let relRes = evalRes(E, fx, fy, fz, res) / scale

  for (; iterations < maxIt && relRes > tol; iterations++) {
    pressureDotVAndJacobian(E, fx, fy, fz, vx, vy, vz, closure, pv, dp)
    res[0] = E + cE * (vx * fx + vy * fy + vz * fz) - rhsE
    res[1] = fx + cF * pv[0]! - rhsFx
    res[2] = fy + cF * pv[1]! - rhsFy
    res[3] = fz + cF * pv[2]! - rhsFz
    const norm0 = Math.hypot(res[0]!, res[1]!, res[2]!, res[3]!)
    relRes = norm0 / Math.max(scale, E)
    if (relRes <= tol) break

    // Assemble 4×4 Jacobian J
    J[0] = 1; J[1] = cE * vx; J[2] = cE * vy; J[3] = cE * vz
    for (let i = 0; i < 3; i++) {
      const row = (i + 1) * 4
      J[row + 0] = cF * dp[i * 4 + 0]!
      J[row + 1] = (i === 0 ? 1 : 0) + cF * dp[i * 4 + 1]!
      J[row + 2] = (i === 1 ? 1 : 0) + cF * dp[i * 4 + 2]!
      J[row + 3] = (i === 2 ? 1 : 0) + cF * dp[i * 4 + 3]!
    }
    const negRes = new Float64Array([-res[0]!, -res[1]!, -res[2]!, -res[3]!])
    if (!solve4x4(J, negRes, dx))
      throw new RadM1Error('convergence-failed', 'Singular Jacobian in implicit fixed-background M1 source solve')

    // Damped backtracking preserving strict realizability (E > 0, |F| < E)
    let step = 1, accepted = false
    const candRes = new Float64Array(4)
    for (let ls = 0; ls < 30; ls++) {
      const nE = E + step * dx[0]!
      const nfx = fx + step * dx[1]!
      const nfy = fy + step * dx[2]!
      const nfz = fz + step * dx[3]!
      if (nE > 0 && Math.hypot(nfx, nfy, nfz) < (1 - 1e-14) * nE) {
        const norm1 = evalRes(nE, nfx, nfy, nfz, candRes)
        if (norm1 < (1 - 1e-4 * step) * norm0 || norm1 <= tol * Math.max(scale, nE)) {
          E = nE; fx = nfx; fy = nfy; fz = nfz
          relRes = norm1 / Math.max(scale, E)
          accepted = true
          break
        }
      }
      step *= 0.5
    }
    if (!accepted) {
      // Allow a small realizable step if line search hit floating-point plateau near tolerance
      if (relRes <= 10 * tol) break
      throw new RadM1Error('convergence-failed', `Implicit radiation source line search stalled (residual = ${relRes})`, {residual: relRes})
    }
  }

  if (relRes > Math.max(tol * 100, 1e-9))
    throw new RadM1Error('convergence-failed', `Implicit radiation source did not converge in ${maxIt} iterations (residual = ${relRes})`, {residual: relRes})

  const comoving: RadM1Moments = {E, fx, fy, fz}
  const moments = comovingToEulerianRadiation(comoving, {vx, vy, vz}, closure).moments
  // Use the exact backward-Euler difference (U − U_pred)/dtProper when dtProper > 0 to avoid κ·(E_eq − Ẽ) cancellation at κΔt ≫ 1.
  const fourForce: [number, number, number, number] = dtProper > 0
    ? [(moments.E - u0) / dtProper, (moments.fx - u1) / dtProper, (moments.fy - u2) / dtProper, (moments.fz - u3) / dtProper]
    : lorentzBoost4Vector(...radiationFourForceComoving(comoving, opacity), {vx, vy, vz})
  return {moments, comoving, fourForce, iterations, residual: relRes}
}

/** Implicit backward-Euler radiation source update U^{n+1} = U^n + Δt̂ Ĝ(U^{n+1}) on a fixed fluid background.
 *  Unconditionally stiff-safe and realizability-preserving for all κ Δt̂ ∈ [0, ∞), including relativistic velocities. */
export function solveImplicitRadiationSource(
  m: RadM1Moments, v: RadM1Velocity, opacity: RadM1Opacity, dtProper: number, options: RadM1ImplicitOptions = {},
): RadM1ImplicitResult {
  if (!isRealizableRadiation(m))
    throw new RadM1Error('non-realizable', 'Initial radiation moments must satisfy E > 0 and |F| ≤ E', {E: m.E})
  const v2 = v.vx * v.vx + v.vy * v.vy + v.vz * v.vz
  if (!(Number.isFinite(v2) && v2 < 1))
    throw new RadM1Error('invalid-state', 'Orthonormal velocity must be subluminal')
  const extra = opacity.extraEmissivity ?? 0
  if (!(Number.isFinite(opacity.kappaA + opacity.kappaS + opacity.equilibriumEnergy + extra + dtProper)
    && opacity.kappaA >= 0 && opacity.kappaS >= 0 && opacity.equilibriumEnergy >= 0 && extra >= 0 && dtProper >= 0))
    throw new RadM1Error('invalid-input', 'Opacities, equilibriumEnergy, extraEmissivity and dtProper must be finite and non-negative')

  const closure = options.closure ?? 'levermore'
  const tol = options.tolerance ?? 1e-13
  const maxIt = options.maxIterations ?? 60
  if (dtProper === 0 || (opacity.kappaA === 0 && opacity.kappaS === 0 && extra === 0)) {
    const comoving = eulerianToComovingRadiation(m, v, closure).moments
    const gCom = radiationFourForceComoving(comoving, opacity)
    const fourForce = lorentzBoost4Vector(gCom[0], gCom[1], gCom[2], gCom[3], v)
    return {moments: {...m}, comoving, fourForce, iterations: 0, residual: 0}
  }
  return solveFixedBackgroundCore(m.E, m.fx, m.fy, m.fz, v.vx, v.vy, v.vz, opacity, dtProper, closure, tol, maxIt)
}

// ---------------------------------------------------------------------------
// Case 2: Fully coupled conservative matter + radiation implicit stiff solver
// ---------------------------------------------------------------------------

/** Internal coupled predictor-corrector solver used both directly and by IMEX-ARS2 stages.
 *  Finds (u^1, u^2, u^3, ln p) and radiation U* satisfying exact total energy & momentum conservation:
 *    (τ_mat − τ_pred) + (Ê* − Ê_pred) = 0,   (Ŝ^i − Ŝ^i_pred) + (F̂*^i − F̂^i_pred) = 0
 *  with Ê*, F̂* solving U* − U_pred = dtProper · Ĝ(u, p; U*). */
export function solveCoupledSourceCore(
  matterGuess: GrmhdOrthonormalPrimitive,
  matterPred: GrmhdOrthonormalState,
  radPred: RadM1Moments,
  eos: GrmhdEos,
  thermal: RadM1ThermalModel,
  dtProper: number,
  options: RadM1ImplicitOptions = {},
): RadM1CoupledSourceResult {
  const closure = options.closure ?? 'levermore'
  const tol = options.tolerance ?? 1e-14
  const maxIt = options.maxIterations ?? 60
  const D = matterPred.D
  const bx = matterPred.bx, by = matterPred.by, bz = matterPred.bz

  if (!(D > 0 && Number.isFinite(D + matterPred.tau + matterPred.sx + matterPred.sy + matterPred.sz + bx + by + bz)))
    throw new RadM1Error('invalid-state', 'Matter predictor state must have positive D and finite entries')
  if (!(Number.isFinite(radPred.E + radPred.fx + radPred.fy + radPred.fz + dtProper) && dtProper >= 0))
    throw new RadM1Error('invalid-input', 'Radiation predictor and dtProper must be finite with dtProper >= 0')

  const theta = thermal.temperatureScale
  const aR = thermal.radiationConstant
  const gamma = eos.gamma

  let warmComoving: RadM1Moments | undefined
  interface EvalPoint {
    prim: GrmhdOrthonormalPrimitive
    cons: GrmhdOrthonormalState
    rad: FixedBackgroundCoreResult
    temperature: number
    r0: number; r1: number; r2: number; r3: number
    sE: number; sM: number
    merit: number
  }

  const evaluate = (ux: number, uy: number, uz: number, lnP: number, warm?: RadM1Moments): EvalPoint => {
    const p = Math.exp(lnP)
    const W = Math.sqrt(1 + ux * ux + uy * uy + uz * uz)
    const vx = ux / W, vy = uy / W, vz = uz / W
    const rho = D / W
    const T = theta * p / rho
    const prim: GrmhdOrthonormalPrimitive = {rho, p, vx, vy, vz, bx, by, bz}
    const cons = grmhdOrthonormalFromPrimitive(prim, eos)
    const opRaw = thermal.opacity(rho, T)
    const opacity: RadM1Opacity = {
      kappaA: opRaw.kappaA,
      kappaS: opRaw.kappaS,
      equilibriumEnergy: aR * T * T * T * T,
      extraEmissivity: opRaw.extraEmissivity ?? 0,
    }
    const rad = solveFixedBackgroundCore(
      radPred.E, radPred.fx, radPred.fy, radPred.fz,
      vx, vy, vz, opacity, dtProper, closure, Math.max(Math.min(tol * 0.1, 1e-14), 2e-15), 50, warm,
    )
    const r0 = (cons.tau - matterPred.tau) + (rad.moments.E - radPred.E)
    const r1 = (cons.sx - matterPred.sx) + (rad.moments.fx - radPred.fx)
    const r2 = (cons.sy - matterPred.sy) + (rad.moments.fy - radPred.fy)
    const r3 = (cons.sz - matterPred.sz) + (rad.moments.fz - radPred.fz)
    const sE = Math.max(Math.abs(matterPred.tau) + Math.abs(radPred.E), Math.abs(cons.tau) + rad.moments.E, 1e-30)
    const sM = Math.max(
      Math.hypot(matterPred.sx, matterPred.sy, matterPred.sz) + Math.hypot(radPred.fx, radPred.fy, radPred.fz),
      Math.hypot(cons.sx, cons.sy, cons.sz) + Math.hypot(rad.moments.fx, rad.moments.fy, rad.moments.fz),
      sE,
    )
    const merit = Math.max(Math.abs(r0) / sE, Math.abs(r1) / sM, Math.abs(r2) / sM, Math.abs(r3) / sM)
    return {prim, cons, rad, temperature: T, r0, r1, r2, r3, sE, sM, merit}
  }

  // Initial guess from matterGuess, plus thermal-equilibrium quartic candidate for stiff absorption steps
  const v2g = matterGuess.vx * matterGuess.vx + matterGuess.vy * matterGuess.vy + matterGuess.vz * matterGuess.vz
  const Wg = 1 / Math.sqrt(Math.max(1 - v2g, 1e-30))
  let ux = Wg * matterGuess.vx, uy = Wg * matterGuess.vy, uz = Wg * matterGuess.vz
  let lnP = Math.log(Math.max(matterGuess.p, 1e-300))

  let cur = evaluate(ux, uy, uz, lnP)
  warmComoving = cur.rad.comoving

  // Try a thermal-balance initial guess when absorption is stiff and radiation constant > 0
  if (cur.merit > tol && aR > 0 && dtProper > 0) {
    const rho0 = D / Wg
    const T0 = theta * matterGuess.p / rho0
    const op0 = thermal.opacity(rho0, T0)
    const tauA0 = dtProper * op0.kappaA
    if (tauA0 > 0.1) {
      const cV = rho0 / ((gamma - 1) * theta)
      const beta = tauA0 / (1 + tauA0)
      const eAvail = cV * T0 + beta * Math.max(radPred.E, 0)
      if (eAvail > 0) {
        const Test = solveThermalQuartic(cV, beta * aR, eAvail)
        const pEst = rho0 * Test / theta
        if (pEst > 0 && Number.isFinite(pEst)) {
          try {
            const alt = evaluate(ux, uy, uz, Math.log(pEst))
            if (alt.merit < cur.merit) { cur = alt; lnP = Math.log(pEst); warmComoving = cur.rad.comoving }
          } catch { /* keep baseline guess */ }
        }
      }
    }
  }

  const J = new Float64Array(16)
  const b = new Float64Array(4)
  const stepVec = new Float64Array(4)
  let iterations = 0

  for (; iterations < maxIt && cur.merit > tol; iterations++) {
    const X = [ux, uy, uz, lnP]
    const baseR = [cur.r0, cur.r1, cur.r2, cur.r3]
    const scales = [cur.sE, cur.sM, cur.sM, cur.sM]

    // Finite-difference 4×4 Jacobian (warm-started inner radiation solve takes 1–2 iterations per column)
    for (let col = 0; col < 4; col++) {
      const h = col < 3 ? 1e-7 * Math.max(1, Math.abs(X[col]!)) : 1e-7
      const Xp = [X[0]!, X[1]!, X[2]!, X[3]!]
      Xp[col] = X[col]! + h
      const pt = evaluate(Xp[0]!, Xp[1]!, Xp[2]!, Xp[3]!, warmComoving)
      const rP = [pt.r0, pt.r1, pt.r2, pt.r3]
      for (let row = 0; row < 4; row++) J[row * 4 + col] = (rP[row]! - baseR[row]!) / (h * scales[row]!)
    }
    for (let row = 0; row < 4; row++) b[row] = -baseR[row]! / scales[row]!

    if (!solve4x4(J, b, stepVec))
      throw new RadM1Error('convergence-failed', 'Singular Jacobian in coupled matter-radiation implicit solve')

    // Limit extreme single-step jumps in ln(p) or 4-velocity u
    let damping = 1
    const maxDlnP = 5
    if (Math.abs(stepVec[3]!) > maxDlnP) damping = Math.min(damping, maxDlnP / Math.abs(stepVec[3]!))
    const duNorm = Math.hypot(stepVec[0]!, stepVec[1]!, stepVec[2]!)
    const maxDu = Math.max(2, 2 * Math.hypot(ux, uy, uz))
    if (duNorm > maxDu) damping = Math.min(damping, maxDu / duNorm)

    const norm0 = Math.hypot(cur.r0 / cur.sE, cur.r1 / cur.sM, cur.r2 / cur.sM, cur.r3 / cur.sM)
    let accepted = false
    for (let ls = 0; ls < 25; ls++) {
      const nux = ux + damping * stepVec[0]!
      const nuy = uy + damping * stepVec[1]!
      const nuz = uz + damping * stepVec[2]!
      const nlnP = lnP + damping * stepVec[3]!
      if (nlnP > -700 && nlnP < 700) {
        try {
          const cand = evaluate(nux, nuy, nuz, nlnP, warmComoving)
          const norm1 = Math.hypot(cand.r0 / cur.sE, cand.r1 / cur.sM, cand.r2 / cur.sM, cand.r3 / cur.sM)
          if (norm1 < (1 - 1e-4 * damping) * norm0 || cand.merit <= tol) {
            ux = nux; uy = nuy; uz = nuz; lnP = nlnP
            cur = cand
            warmComoving = cand.rad.comoving
            accepted = true
            break
          }
        } catch { /* shrink step */ }
      }
      damping *= 0.5
    }
    if (!accepted) {
      if (cur.merit <= 10 * tol) break
      throw new RadM1Error('convergence-failed', `Coupled matter-radiation line search stalled (merit = ${cur.merit})`, {merit: cur.merit})
    }
  }

  if (cur.merit > Math.max(tol * 100, 1e-8))
    throw new RadM1Error('convergence-failed', `Coupled matter-radiation solve did not converge in ${maxIt} iterations (merit = ${cur.merit})`, {merit: cur.merit})

  const energyConservationError = Math.abs(cur.r0) / cur.sE
  const momentumConservationError = Math.hypot(cur.r1, cur.r2, cur.r3) / cur.sM

  return {
    matter: cur.prim,
    matterConserved: cur.cons,
    radiation: cur.rad.moments,
    comovingRadiation: cur.rad.comoving,
    temperature: cur.temperature,
    fourForce: cur.rad.fourForce,
    energyConservationError,
    momentumConservationError,
    iterations,
    residual: cur.merit,
  }
}

/** Fully coupled conservative implicit backward-Euler matter + radiation exchange in the Eulerian orthonormal frame.
 *  Conserves D, B̂, total energy (τ_mat + Ê), and total momentum (Ŝ + F̂) to tolerance across all stiffness regimes
 *  (optically thin κΔt ≪ 1 through extremely stiff κΔt ≫ 1, including pure scattering and magnetized GRMHD). */
export function solveImplicitCoupledSource(
  matter: GrmhdOrthonormalPrimitive,
  radiation: RadM1Moments,
  eos: GrmhdEos,
  thermal: RadM1ThermalModel,
  dtProper: number,
  options: RadM1ImplicitOptions = {},
): RadM1CoupledSourceResult {
  if (!isRealizableRadiation(radiation))
    throw new RadM1Error('non-realizable', 'Initial radiation moments must satisfy E > 0 and |F| ≤ E', {E: radiation.E})
  const matterCons = grmhdOrthonormalFromPrimitive(matter, eos)
  return solveCoupledSourceCore(matter, matterCons, radiation, eos, thermal, dtProper, options)
}

export interface RadM1CoordinateCouplingResult {
  matter: GrmhdConserved
  matterPrimitive: import('./grmhd').GrmhdPrimitive
  radiation: RadM1Conserved
  radiationOrthonormal: RadM1Moments
  comovingRadiation: RadM1Moments
  temperature: number
  /** Relative conservation error of coordinate total Killing energy (e + eK) and total covariant momentum (S_j + F_j). */
  killingEnergyConservationError: number
  momentumConservationError: number
  iterations: number
  residual: number
}

/** Turnkey orthonormal-frame interface for GRMHD: transforms coordinate GrmhdConserved + RadM1Conserved on any
 *  stationary 3+1 GrmhdMetricSample to the Eulerian orthonormal tetrad, solves the conservative stiff implicit
 *  matter-radiation exchange over proper Eulerian time Δt̂ = α Δt, and maps back to coordinate conserved variables.
 *  Conserves D, B^i, total Killing energy (e + eK) and total covariant momentum (S_j + F_j) to machine tolerance. */
export function coupleGrmhdRadiationSource(
  matter: GrmhdConserved,
  radiation: RadM1Conserved,
  g: GrmhdMetricSample,
  eos: GrmhdEos,
  thermal: RadM1ThermalModel,
  dtCoord: number,
  options: RadM1ImplicitOptions = {},
): RadM1CoordinateCouplingResult {
  if (!isValidMetricSample(g)) throw new RadM1Error('invalid-metric', 'Invalid metric sample')
  if (!(Number.isFinite(dtCoord) && dtCoord >= 0))
    throw new RadM1Error('invalid-input', 'Coordinate time step dtCoord must be finite and non-negative', {dtCoord})

  const matterOrtho = grmhdConservedToOrthonormal(matter, g)
  const rec = grmhdPrimitiveFromOrthonormal(matterOrtho, eos)
  if (!rec.ok)
    throw new RadM1Error('invalid-state', `Could not recover GRMHD primitive state before radiation coupling: ${rec.detail}`)
  const radOrtho = radConservedToOrthonormal(radiation, g)
  const dtProper = g.alpha * dtCoord

  const res = solveCoupledSourceCore(rec.primitive, matterOrtho, radOrtho, eos, thermal, dtProper, options)

  const newMatter = grmhdOrthonormalToConserved(res.matterConserved, g)
  const newRad = radOrthonormalToConserved(res.radiation, g)
  const newMatterPrim = grmhdOrthonormalToPrimitive(res.matter, g)

  const eTotBefore = matter.e + radiation.eK
  const eTotAfter = newMatter.e + newRad.eK
  const eScale = Math.max(Math.abs(matter.e) + Math.abs(radiation.eK), Math.abs(newMatter.e) + Math.abs(newRad.eK), 1e-30)
  const sBefore = [matter.sx + radiation.fx, matter.sy + radiation.fy, matter.sz + radiation.fz]
  const sAfter = [newMatter.sx + newRad.fx, newMatter.sy + newRad.fy, newMatter.sz + newRad.fz]
  const sScale = Math.max(
    Math.hypot(matter.sx, matter.sy, matter.sz) + Math.hypot(radiation.fx, radiation.fy, radiation.fz),
    Math.hypot(newMatter.sx, newMatter.sy, newMatter.sz) + Math.hypot(newRad.fx, newRad.fy, newRad.fz),
    eScale,
  )

  return {
    matter: newMatter,
    matterPrimitive: newMatterPrim,
    radiation: newRad,
    radiationOrthonormal: res.radiation,
    comovingRadiation: res.comovingRadiation,
    temperature: res.temperature,
    killingEnergyConservationError: Math.abs(eTotAfter - eTotBefore) / eScale,
    momentumConservationError: Math.hypot(sAfter[0]! - sBefore[0]!, sAfter[1]! - sBefore[1]!, sAfter[2]! - sBefore[2]!) / sScale,
    iterations: res.iterations,
    residual: res.residual,
  }
}
