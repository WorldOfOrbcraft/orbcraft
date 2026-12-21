// High-accuracy, overflow/underflow-free modified Bessel functions e^x K_ν(x) (ν = 0, 1, 2, 3)
// and cancellation-free Maxwell–Jüttner thermodynamic moments across all θ ∈ (0, ∞).
//
// References:
//   • Abramowitz & Stegun (1964), Handbook of Mathematical Functions, §9.6.10–9.6.13, §9.7.2.
//   • Synge (1957), The Relativistic Gas (North-Holland): Maxwell–Jüttner relativistic ideal gas EOS.
//   • Chandrasekhar (1939), An Introduction to the Study of Stellar Structure, Ch. X.

import {assertPositiveFinite} from './twoTemperatureTypes'

/** Euler–Mascheroni constant γ_E. */
const EULER_GAMMA = 0.5772156649015328606
const SQRT_PI_OVER_2 = Math.sqrt(Math.PI / 2)

export interface ScaledBesselK0123 {
  /** e^x K_0(x) */
  readonly k0: number
  /** e^x K_1(x) */
  readonly k1: number
  /** e^x K_2(x) */
  readonly k2: number
  /** e^x K_3(x) */
  readonly k3: number
}

/** Hankel asymptotic series for e^x K_ν(x) = √(π/(2x)) Σ a_k(ν) / x^k, accurate to ~1e-16 for x ≥ 40. */
function scaledBesselKAsymptotic(nu: number, x: number): number {
  const fourNu2 = 4 * nu * nu
  let sum = 1
  let term = 1
  for (let k = 1; k <= 32; k++) {
    const odd = 2 * k - 1
    term *= (fourNu2 - odd * odd) / (8 * k * x)
    sum += term
    if (Math.abs(term) <= 1e-16 * Math.abs(sum)) break
  }
  return (SQRT_PI_OVER_2 / Math.sqrt(x)) * sum
}

/**
 * Compute exponentially scaled modified Bessel functions of the second kind e^x K_ν(x) for ν = 0, 1, 2, 3.
 * Accurate to ≤ 1e-14 relative error across the entire IEEE-754 positive range x ∈ (1e-100, 1e300),
 * with no exponential overflow or underflow.
 *
 * Regimes:
 *  - x ≤ 2: convergent A&S §9.6.10–9.6.13 series for K_0, K_1 + exact positive upward recurrence.
 *  - 2 < x < 40: Gaussian-decaying even integral √(2/x) ∫₀^∞ e^{-u²} / √(1 + u²/(2x)) du via spectral trapezoidal rule.
 *  - x ≥ 40: Hankel asymptotic expansion for K_0, K_1 + exact upward recurrence.
 */
export function scaledBesselK0123(x: number): ScaledBesselK0123 {
  assertPositiveFinite(x, 'x')

  let k0: number
  let k1: number

  if (x <= 2) {
    // Power series in z = x² / 4 ≤ 1 (converges to machine precision in ≤ 20 terms).
    const halfX = 0.5 * x
    const z = halfX * halfX
    const logTerm = Math.log(halfX) + EULER_GAMMA
    let i0 = 1
    let i1 = 1
    let s0 = 0
    let s1 = 1 // H_0 + H_1 = 0 + 1 = 1
    let term0 = 1
    let term1 = 1
    let hk = 0
    for (let k = 1; k <= 28; k++) {
      hk += 1 / k
      term0 *= z / (k * k)
      i0 += term0
      s0 += hk * term0

      term1 *= z / (k * (k + 1))
      i1 += term1
      const hk1 = hk + 1 / (k + 1)
      s1 += (hk + hk1) * term1

      if (Math.abs(term0 * hk) <= 1e-16 * Math.abs(i0) && Math.abs(term1 * hk1) <= 1e-16 * Math.abs(i1)) break
    }
    const ex = Math.exp(x)
    const rawK0 = -logTerm * i0 + s0
    const rawK1 = 1 / x + logTerm * (halfX * i1) - 0.5 * halfX * s1
    k0 = ex * rawK0
    k1 = ex * rawK1
  } else if (x < 40) {
    // Substitution u = √(2x) sinh(t/2) maps e^x K_0, e^x K_1 to smooth even e^{-u²} integrals
    // whose nearest complex singularity sits at |Im(u)| = √(2x) ≥ 2, giving spectral accuracy < 1e-15.
    const h = 0.14
    const n = 48 // u_max = 6.72, exp(-u_max^2) < 2.5e-20
    const invX = 1 / x
    const inv2X = 0.5 * invX
    // Half-weight at u = 0 (integrand = 1 for both K_0 and K_1)
    let sum0 = 0.5
    let sum1 = 0.5
    for (let j = 1; j <= n; j++) {
      const u = j * h
      const u2 = u * u
      const w = Math.exp(-u2) / Math.sqrt(1 + u2 * inv2X)
      sum0 += w
      sum1 += w * (1 + u2 * invX)
    }
    const pre = Math.sqrt(2 * invX) * h
    k0 = pre * sum0
    k1 = pre * sum1
  } else {
    k0 = scaledBesselKAsymptotic(0, x)
    k1 = scaledBesselKAsymptotic(1, x)
  }

  // Exact upward recurrence K_{ν+1}(x) = K_{ν-1}(x) + (2ν/x) K_ν(x) is strictly additive (no cancellation).
  const k2 = k0 + (2 / x) * k1
  const k3 = k1 + (4 / x) * k2
  return {k0, k1, k2, k3}
}

export interface MaxwellJuttnerMoments {
  /** Dimensionless specific enthalpy h(θ) = K_3(1/θ) / K_2(1/θ) = 1 + θ + e(θ)/(m c²). */
  readonly enthalpy: number
  /** Dimensionless kinetic energy per particle e(θ) / (m c²) = h(θ) - 1 - θ (cancellation-free). */
  readonly internalEnergyOverMc2: number
  /** Dimensionless heat capacity per particle c_V / (n k_B) = d(e / (m c²)) / dθ ∈ [3/2, 3]. */
  readonly dimensionlessCv: number
  /** Dimensionless entropy function s_0(θ) = (h - 1)/θ + ln(θ e^{1/θ} K_2(1/θ)), so s/k_B = s_0(θ) - ln(n). */
  readonly entropyDensityTerm: number
}

/**
 * Exact Maxwell–Jüttner thermodynamic moments for dimensionless temperature θ = k_B T / (m c²) > 0.
 *
 * Uses two complementary, cancellation-free representations joined smoothly at θ = 0.5:
 *  - θ ≤ 0.5: kinetic-energy quadrature γ = 1 + θ t² gives ⟨u⟩ = e/(k_B T) and Var(u) = c_V/(n k_B)
 *    with zero subtraction cancellation all the way to θ → 0 (exact limit 3/2).
 *  - θ > 0.5: exact scaled Bessel ratio h = K_3(x)/K_2(x) and exact derivative
 *    dh/dθ = x² (1 + (5/x) h - h²) with x = 1/θ < 2 (no cancellation).
 */
export function maxwellJuttnerMoments(theta: number): MaxwellJuttnerMoments {
  assertPositiveFinite(theta, 'theta')
  const x = 1 / theta

  if (theta <= 0.5) {
    // Spectral trapezoidal rule on t ∈ [0, 6.6] for even analytic integrand with e^{-t²}.
    // Nearest branch point is |Im(t)| = √(2/θ) ≥ 2; h = 0.125 yields < 1e-15 relative error.
    const hStep = 0.125
    const steps = 54 // t_max = 6.75, exp(-t_max^2) < 1.6e-20
    let i0 = 0
    let i1 = 0
    // Cache weights so variance ⟨(u - ū)²⟩ is computed without catastrophic cancellation.
    const weights = new Float64Array(steps)
    const uVals = new Float64Array(steps)
    for (let j = 1; j <= steps; j++) {
      const t = j * hStep
      const u = t * t
      const tu = theta * u
      const w = u * (1 + tu) * Math.sqrt(2 + tu) * Math.exp(-u)
      weights[j - 1] = w
      uVals[j - 1] = u
      i0 += w
      i1 += w * u
    }
    const meanU = i1 / i0
    let varNum = 0
    for (let j = 0; j < steps; j++) {
      const du = uVals[j]! - meanU
      varNum += weights[j]! * du * du
    }
    const dimensionlessCv = varNum / i0
    const internalEnergyOverMc2 = theta * meanU
    const enthalpy = 1 + theta + internalEnergyOverMc2
    const k2Scaled = scaledBesselK0123(x).k2
    // (h - 1)/θ = 1 + meanU, strictly cancellation-free!
    const entropyDensityTerm = 1 + meanU + Math.log(theta * k2Scaled)
    return {enthalpy, internalEnergyOverMc2, dimensionlessCv, entropyDensityTerm}
  }

  // Relativistic branch θ > 0.5 (x < 2): exact Bessel formulas have zero cancellation.
  const {k2, k3} = scaledBesselK0123(x)
  const enthalpy = k3 / k2
  const internalEnergyOverMc2 = enthalpy - 1 - theta
  const dhdTheta = x * x * (1 + (5 / x) * enthalpy - enthalpy * enthalpy)
  const dimensionlessCv = dhdTheta - 1
  const entropyDensityTerm = (enthalpy - 1) / theta + Math.log(theta * k2)
  return {enthalpy, internalEnergyOverMc2, dimensionlessCv, entropyDensityTerm}
}
