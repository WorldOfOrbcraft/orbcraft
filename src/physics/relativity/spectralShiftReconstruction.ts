// Log-frequency finite-volume grid geometry, high-order positivity-preserving spectral reconstruction
// (PCM, non-uniform TVD PLM, non-uniform Colella–Woodward PPM), exact exponential-polynomial sub-cell
// antiderivatives, and exact Planck photon-number & energy band projections.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {planckBandFraction} from './radiationBands'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, STEFAN_BOLTZMANN_WM2K4} from './transfer'
import {
  SpectralShiftError,
  type PlanckProjectionResult,
  type SpectralGrid,
  type SpectralReconstruction,
  type SpectralReconstructionMethod,
  type WindowTruncationEstimate,
} from './spectralShiftTypes'

/** Apéry's constant ζ(3) = Σ_{n=1}^∞ 1/n³. */
export const APERY_ZETA3 = 1.2020569031595942854
/** Total dimensionless Bose–Einstein photon-number integral ∫_0^∞ x² / (e^x − 1) dx = 2 ζ(3). */
const PLANCK_NUMBER_TOTAL = 2 * APERY_ZETA3
/** Exact Planck mean photon energy in units of k_B T: (π⁴ / 15) / (2 ζ(3)) ≈ 2.701178032919064. */
export const PLANCK_MEAN_ENERGY_KT = Math.PI ** 4 / (30 * APERY_ZETA3)
/** SI radiation constant a_R = 4 σ_SB / c, J m⁻³ K⁻⁴. */
export const RADIATION_CONSTANT_JM3K4 = (4 * STEFAN_BOLTZMANN_WM2K4) / SPEED_OF_LIGHT_MS

/** Build strictly increasing log-spaced frequency edges on [minHz, maxHz] with `count` bins. */
export function logFrequencyEdges(minHz: number, maxHz: number, count: number): Float64Array {
  if (!(Number.isFinite(minHz) && Number.isFinite(maxHz) && minHz > 0 && maxHz > minHz)) {
    throw new SpectralShiftError('invalid-grid', 'Frequency bounds must be finite with 0 < minHz < maxHz', {minHz, maxHz})
  }
  if (!(Number.isSafeInteger(count) && count >= 1)) {
    throw new SpectralShiftError('invalid-grid', 'Frequency bin count must be a positive integer', {count})
  }
  const edges = new Float64Array(count + 1)
  const logSpan = Math.log(maxHz / minHz)
  edges[0] = minHz
  for (let i = 1; i < count; i++) edges[i] = minHz * Math.exp((i * logSpan) / count)
  edges[count] = maxHz
  return edges
}

/** Construct a validated log-frequency finite-volume spectral grid from strictly increasing positive edges in Hz. */
export function createSpectralGrid(edgesHz: ArrayLike<number>): SpectralGrid {
  const nEdges = edgesHz.length
  if (nEdges < 2) {
    throw new SpectralShiftError('invalid-grid', 'Spectral grid requires at least two frequency edges (one bin)', {nEdges})
  }
  const count = nEdges - 1
  const edges = new Float64Array(nEdges)
  const logEdges = new Float64Array(nEdges)
  for (let i = 0; i < nEdges; i++) {
    const v = edgesHz[i]!
    if (!(Number.isFinite(v) && v > 0)) {
      throw new SpectralShiftError('invalid-grid', 'All frequency edges must be finite and strictly positive', {index: i, value: v})
    }
    if (i > 0 && !(v > edges[i - 1]!)) {
      throw new SpectralShiftError('invalid-grid', 'Frequency edges must be strictly increasing', {
        index: i,
        previous: edges[i - 1]!,
        value: v,
      })
    }
    edges[i] = v
    logEdges[i] = Math.log(v)
  }
  const logWidths = new Float64Array(count)
  const logCenters = new Float64Array(count)
  const geometricCentersHz = new Float64Array(count)
  const logMeanHz = new Float64Array(count)
  const widthsHz = new Float64Array(count)
  let isUniformLog = true
  let duRef = 0
  for (let i = 0; i < count; i++) {
    const lo = edges[i]!
    const hi = edges[i + 1]!
    const du = Math.log(hi / lo)
    if (!(du > 0 && Number.isFinite(du))) {
      throw new SpectralShiftError('invalid-grid', 'Adjacent frequency edges are indistinguishable in binary64', {index: i, lo, hi})
    }
    if (i === 0) duRef = du
    else if (Math.abs(du - duRef) > 1e-12 * Math.max(du, duRef)) isUniformLog = false
    logWidths[i] = du
    logCenters[i] = logEdges[i]! + 0.5 * du
    geometricCentersHz[i] = lo * Math.exp(0.5 * du)
    // Cancellation-free logarithmic mean: (hi - lo) / ln(hi/lo) = lo * expm1(du) / du
    logMeanHz[i] = du < 1e-4 ? lo * (1 + du * (0.5 + du * (1 / 6 + du / 24))) : lo * (Math.expm1(du) / du)
    widthsHz[i] = hi - lo
  }
  return {
    count,
    edgesHz: edges,
    logEdges,
    logWidths,
    logCenters,
    geometricCentersHz,
    logMeanHz,
    widthsHz,
    isUniformLog,
  }
}

// ---------------------------------------------------------------------------
// Exact exponential-polynomial sub-cell antiderivatives
// ---------------------------------------------------------------------------

/** Compute J_k^+(δ) = ∫_0^δ e^s s^k ds for k = 0, 1, 2 without cancellation as δ → 0. */
export function expMomentBasisPositive(delta: number): [number, number, number] {
  if (delta <= 0) return [0, 0, 0]
  if (delta < 0.25) {
    let j0 = 0
    let j1 = 0
    let j2 = 0
    let term = 1 // δ^m / m!
    for (let m = 0; m <= 16; m++) {
      j0 += term / (m + 1)
      j1 += term / (m + 2)
      j2 += term / (m + 3)
      term = (term * delta) / (m + 1)
      if (term <= Number.EPSILON * j0) break
    }
    const d2 = delta * delta
    return [delta * j0, d2 * j1, d2 * delta * j2]
  }
  const e = Math.exp(delta)
  const em1 = Math.expm1(delta)
  return [em1, delta * e - em1, (delta * delta - 2 * delta + 2) * e - 2]
}

/** Compute J_k^-(δ) = ∫_0^δ e^{-s} s^k ds for k = 0, 1, 2 without cancellation as δ → 0. */
export function expMomentBasisNegative(delta: number): [number, number, number] {
  if (delta <= 0) return [0, 0, 0]
  if (delta < 0.25) {
    let j0 = 0
    let j1 = 0
    let j2 = 0
    let term = 1 // (-δ)^m / m!
    for (let m = 0; m <= 18; m++) {
      j0 += term / (m + 1)
      j1 += term / (m + 2)
      j2 += term / (m + 3)
      term = (-term * delta) / (m + 1)
      if (Math.abs(term) <= Number.EPSILON * Math.abs(j0)) break
    }
    const d2 = delta * delta
    return [delta * j0, d2 * j1, d2 * delta * j2]
  }
  const em = Math.exp(-delta)
  const oneMinusEm = -Math.expm1(-delta)
  return [oneMinusEm, oneMinusEm - delta * em, 2 - (2 + 2 * delta + delta * delta) * em]
}

/** Exact unweighted integral ∫_{u_a}^{u_b} (c0 + c1 ξ + c2 ξ²) du on [ξ_a, ξ_b] ⊆ [0, 1]. */
export function integratePoly(duCell: number, xiA: number, xiB: number, c0: number, c1: number, c2: number): number {
  const dXi = xiB - xiA
  if (dXi <= 0) return 0
  return duCell * dXi * (c0 + 0.5 * c1 * (xiA + xiB) + (c2 / 3) * (xiA * xiA + xiA * xiB + xiB * xiB))
}

/** Exact exponentially weighted integral ∫_{u_a}^{u_b} ν^{sign} (c0 + c1 ξ + c2 ξ²) du on [ξ_a, ξ_b] ⊆ [0, 1]. */
export function integrateExpPoly(
  nuCellLow: number,
  duCell: number,
  xiA: number,
  xiB: number,
  c0: number,
  c1: number,
  c2: number,
  sign: 1 | -1,
): number {
  const dXi = xiB - xiA
  if (dXi <= 0) return 0
  const delta = duCell * dXi
  const d0 = c0 + xiA * (c1 + c2 * xiA)
  const d1 = c1 + 2 * c2 * xiA
  const d2 = c2
  const [j0, j1, j2] = sign === 1 ? expMomentBasisPositive(delta) : expMomentBasisNegative(delta)
  const invH = 1 / duCell
  const polyIntegral = d0 * j0 + d1 * invH * j1 + d2 * invH * invH * j2
  const nuA = nuCellLow * Math.exp(duCell * xiA)
  return sign === 1 ? nuA * polyIntegral : polyIntegral / nuA
}

/** Exact K(δ) = ∫_0^δ e^s (s/δ − 1/2) ds > 0 without cancellation for dual-moment linear inversion. */
function dualMomentSlopeKernel(delta: number): number {
  if (delta < 0.25) {
    let sum = 0
    // Σ_{m=1}^∞ m δ^{m+1} / (2 (m+2)!)
    let fact = 6 // (1 + 2)! = 3!
    let pow = delta * delta
    for (let m = 1; m <= 16; m++) {
      const term = (m * pow) / (2 * fact)
      sum += term
      if (term <= Number.EPSILON * sum) break
      pow *= delta
      fact *= m + 3
    }
    return sum
  }
  const [j0, j1] = expMomentBasisPositive(delta)
  return j1 / delta - 0.5 * j0
}

/** Solve for a positivity-preserving linear (or monotone quadratic for steep tails) ñ_i(ξ) matching N_i and E_i. */
export function buildDualMomentReconstruction(
  grid: SpectralGrid,
  bandPhotonNumbers: ArrayLike<number>,
  bandEnergies: ArrayLike<number>,
  planckConstant: number,
): SpectralReconstruction {
  const n = grid.count
  const cellAverages = new Float64Array(n)
  const c0 = new Float64Array(n)
  const c1 = new Float64Array(n)
  const c2 = new Float64Array(n)
  const leftValues = new Float64Array(n)
  const rightValues = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const N = bandPhotonNumbers[i]!
    const E = bandEnergies[i]!
    const du = grid.logWidths[i]!
    const nBar = N / du
    cellAverages[i] = nBar
    if (N <= 0 || E <= 0) {
      c0[i] = nBar
      leftValues[i] = nBar
      rightValues[i] = nBar
      continue
    }
    const nuLo = grid.edgesHz[i]!
    const [j0] = expMomentBasisPositive(du)
    const kernel = dualMomentSlopeKernel(du)
    const rawC1 = (E / (planckConstant * nuLo) - nBar * j0) / kernel
    const maxC1 = 2 * nBar
    if (Math.abs(rawC1) <= maxC1) {
      const v0 = Math.max(0, nBar - 0.5 * rawC1)
      c0[i] = v0
      c1[i] = rawC1
      leftValues[i] = v0
      rightValues[i] = Math.max(0, v0 + rawC1)
    } else if (rawC1 < -maxC1) {
      // Steep falling tail (e.g. Wien tail): blend 2 nBar (1 - ξ) and 3 nBar (1 - ξ)² >= 0 on [0, 1].
      const eLin = planckConstant * integrateExpPoly(nuLo, du, 0, 1, 2 * nBar, -2 * nBar, 0, 1)
      const eQuad = planckConstant * integrateExpPoly(nuLo, du, 0, 1, 3 * nBar, -6 * nBar, 3 * nBar, 1)
      const theta = eLin > eQuad ? Math.max(0, Math.min(1, (eLin - E) / (eLin - eQuad))) : 1
      c0[i] = nBar * (2 + theta)
      c1[i] = -nBar * (2 + 4 * theta)
      c2[i] = 3 * theta * nBar
      leftValues[i] = c0[i]!
      rightValues[i] = 0
    } else {
      // Steep rising tail: blend 2 nBar ξ and 3 nBar ξ² >= 0 on [0, 1].
      const eLin = planckConstant * integrateExpPoly(nuLo, du, 0, 1, 0, 2 * nBar, 0, 1)
      const eQuad = planckConstant * integrateExpPoly(nuLo, du, 0, 1, 0, 0, 3 * nBar, 1)
      const theta = eQuad > eLin ? Math.max(0, Math.min(1, (E - eLin) / (eQuad - eLin))) : 1
      c0[i] = 0
      c1[i] = 2 * (1 - theta) * nBar
      c2[i] = 3 * theta * nBar
      leftValues[i] = 0
      rightValues[i] = c1[i]! + c2[i]!
    }
  }
  return {grid, method: 'plm-mc', cellAverages, c0, c1, c2, leftValues, rightValues}
}

// ---------------------------------------------------------------------------
// High-order slope-limited & positivity-preserving reconstruction (Capability 2)
// ---------------------------------------------------------------------------

export function minmod2(a: number, b: number): number {
  if (a * b <= 0) return 0
  return a > 0 ? Math.min(a, b) : Math.max(a, b)
}

export function minmod3(a: number, b: number, c: number): number {
  return minmod2(a, minmod2(b, c))
}

/** Exact derivative F'(x_j) of the unique polynomial interpolating knots (x_k, F_k) at knot index j. */
function lagrangeDerivativeAtKnot(xs: readonly number[], fs: readonly number[], j: number): number {
  const m = xs.length
  const xj = xs[j]!
  const fj = fs[j]!
  let deriv = 0
  for (let k = 0; k < m; k++) {
    if (k === j) continue
    const xk = xs[k]!
    let num = 1
    let den = xk - xj
    for (let r = 0; r < m; r++) {
      if (r === k || r === j) continue
      const xr = xs[r]!
      num *= xj - xr
      den *= xk - xr
    }
    deriv += (fs[k]! - fj) * (num / den)
  }
  return deriv
}

/**
 * Reconstruct a non-negative piecewise polynomial spectral density f̃(u) in logarithmic frequency u = ln ν
 * from cell averages f̄_i = (∫_{u_i}^{u_{i+1}} f̃(u) du) / Δu_i on a general (possibly non-uniform) SpectralGrid.
 *
 * Supported schemes:
 * - `'pcm'`: 1st-order piecewise constant (monotone, unconditionally positive).
 * - `'plm-minmod'`: 2nd-order TVD piecewise linear with non-uniform minmod slope limiter + positivity clamp.
 * - `'plm-mc'`: 2nd-order TVD piecewise linear with non-uniform Monotonized Central limiter + positivity clamp.
 * - `'ppm'`: 3rd-order Colella–Woodward (1984) Piecewise Parabolic Method using exact non-uniform
 *   antiderivative interpolation with monotonicity & positivity constraints.
 */
export function reconstructSpectralProfile(
  grid: SpectralGrid,
  cellAverages: ArrayLike<number>,
  method: SpectralReconstructionMethod = 'plm-mc',
): SpectralReconstruction {
  const n = grid.count
  if (cellAverages.length !== n) {
    throw new SpectralShiftError('invalid-input', 'cellAverages length must match grid.count', {
      expected: n,
      got: cellAverages.length,
    })
  }
  const avg = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const v = cellAverages[i]!
    if (!(Number.isFinite(v) && v >= 0)) {
      throw new SpectralShiftError('invalid-state', 'Spectral cell averages must be finite and non-negative', {index: i, value: v})
    }
    avg[i] = v
  }
  const c0 = new Float64Array(n)
  const c1 = new Float64Array(n)
  const c2 = new Float64Array(n)
  const leftValues = new Float64Array(n)
  const rightValues = new Float64Array(n)

  if (method === 'pcm' || n === 1) {
    for (let i = 0; i < n; i++) {
      const v = avg[i]!
      c0[i] = v
      leftValues[i] = v
      rightValues[i] = v
    }
    return {grid, method, cellAverages: avg, c0, c1, c2, leftValues, rightValues}
  }

  if (method === 'plm-minmod' || method === 'plm-mc') {
    const centers = grid.logCenters
    const widths = grid.logWidths
    for (let i = 0; i < n; i++) {
      const v = avg[i]!
      const h = widths[i]!
      let slope = 0
      if (i === 0) {
        slope = (avg[1]! - v) / (centers[1]! - centers[0]!)
      } else if (i === n - 1) {
        slope = (v - avg[n - 2]!) / (centers[n - 1]! - centers[n - 2]!)
      } else {
        const sL = (v - avg[i - 1]!) / (centers[i]! - centers[i - 1]!)
        const sR = (avg[i + 1]! - v) / (centers[i + 1]! - centers[i]!)
        if (method === 'plm-minmod') {
          slope = minmod2(sL, sR)
        } else {
          const sC = (avg[i + 1]! - avg[i - 1]!) / (centers[i + 1]! - centers[i - 1]!)
          slope = minmod3(2 * sL, sC, 2 * sR)
        }
      }
      // Positivity clamp: v ± 0.5 * h * slope ≥ 0
      const maxSlope = (2 * v) / h
      if (slope > maxSlope) slope = maxSlope
      else if (slope < -maxSlope) slope = -maxSlope
      const dc = slope * h
      const vL = Math.max(0, v - 0.5 * dc)
      const vR = Math.max(0, v + 0.5 * dc)
      c0[i] = vL
      c1[i] = vR - vL
      leftValues[i] = vL
      rightValues[i] = vR
    }
    return {grid, method, cellAverages: avg, c0, c1, c2, leftValues, rightValues}
  }

  if (method !== 'ppm') {
    throw new SpectralShiftError('invalid-input', `Unknown reconstruction method: ${String(method)}`)
  }

  // PPM on general non-uniform log-frequency grid via exact antiderivative Lagrange differentiation.
  // Build cumulative integral F[k] = ∫_{u_0}^{u_k} f̃(u) du.
  const u = grid.logEdges
  const h = grid.logWidths
  const F = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) F[i + 1] = F[i]! + h[i]! * avg[i]!

  const faces = new Float64Array(n + 1)
  for (let f = 0; f <= n; f++) {
    let val: number
    if (n >= 4 && f >= 2 && f <= n - 2) {
      // Exact 4th-order interior face from 5 antiderivative knots (4 cells: f-2, f-1, f, f+1).
      const xs = [u[f - 2]!, u[f - 1]!, u[f]!, u[f + 1]!, u[f + 2]!]
      const fs = [F[f - 2]!, F[f - 1]!, F[f]!, F[f + 1]!, F[f + 2]!]
      val = lagrangeDerivativeAtKnot(xs, fs, 2)
    } else if (n >= 3) {
      // 3rd-order boundary/near-boundary face from 4 antiderivative knots (3 cells).
      const start = Math.max(0, Math.min(n - 3, f - 1))
      const xs = [u[start]!, u[start + 1]!, u[start + 2]!, u[start + 3]!]
      const fs = [F[start]!, F[start + 1]!, F[start + 2]!, F[start + 3]!]
      val = lagrangeDerivativeAtKnot(xs, fs, f - start)
    } else {
      // n === 2: 2nd-order from 3 knots.
      const xs = [u[0]!, u[1]!, u[2]!]
      const fs = [F[0]!, F[1]!, F[2]!]
      val = lagrangeDerivativeAtKnot(xs, fs, f)
    }
    if (f > 0 && f < n) {
      const lo = Math.min(avg[f - 1]!, avg[f]!)
      const hi = Math.max(avg[f - 1]!, avg[f]!)
      val = Math.max(lo, Math.min(hi, val))
    }
    faces[f] = Math.max(0, val)
  }

  for (let i = 0; i < n; i++) {
    const v = avg[i]!
    let fL = faces[i]!
    let fR = faces[i + 1]!
    if ((fR - v) * (v - fL) <= 0) {
      // Local extremum: flatten cell to preserve monotonicity & prevent Gibbs oscillations.
      fL = v
      fR = v
    } else {
      const df = fR - fL
      const f6 = 6 * (v - 0.5 * (fL + fR))
      if (df * f6 > df * df) {
        fL = Math.max(0, 3 * v - 2 * fR)
      } else if (-df * df > df * f6) {
        fR = Math.max(0, 3 * v - 2 * fL)
      }
    }
    const df = fR - fL
    const f6 = 6 * (v - 0.5 * (fL + fR))
    c0[i] = fL
    c1[i] = df + f6
    c2[i] = -f6
    leftValues[i] = fL
    rightValues[i] = fR
  }
  return {grid, method, cellAverages: avg, c0, c1, c2, leftValues, rightValues}
}

/** Evaluate a reconstructed profile f̃(u) at an arbitrary frequency nuHz inside [edges[0], edges[G]]. */
export function evaluateReconstruction(rec: SpectralReconstruction, nuHz: number): number {
  const {grid, c0, c1, c2} = rec
  if (!(Number.isFinite(nuHz) && nuHz > 0)) {
    throw new SpectralShiftError('invalid-input', 'Evaluation frequency must be finite and positive', {nuHz})
  }
  const u = Math.log(nuHz)
  const uMin = grid.logEdges[0]!
  const uMax = grid.logEdges[grid.count]!
  if (u < uMin || u > uMax) return 0
  // Binary search for cell i with logEdges[i] <= u <= logEdges[i+1]
  let lo = 0
  let hi = grid.count - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (grid.logEdges[mid]! <= u) lo = mid
    else hi = mid - 1
  }
  const xi = Math.max(0, Math.min(1, (u - grid.logEdges[lo]!) / grid.logWidths[lo]!))
  return Math.max(0, c0[lo]! + xi * (c1[lo]! + xi * c2[lo]!))
}

// ---------------------------------------------------------------------------
// Exact Planck photon-number fraction & thermal band projection
// ---------------------------------------------------------------------------

// ∫_0^x u² / (e^u − 1) du for 0 ≤ x ≤ 1 via exact Bernoulli series:
// x²/2 − x³/6 + Σ_{k=1}^8 B_{2k} x^{2k+2} / ((2k)! (2k+2)).
function planckNumberLow(x: number): number {
  const y = x * x
  return (
    y *
    (0.5 -
      x / 6 +
      y *
        (1 / 48 +
          y *
            (-1 / 4320 +
              y *
                (1 / 241920 +
                  y *
                    (-1 / 12096000 +
                      y *
                        (1 / 574801920 +
                          y *
                            (-691 / 18307441152000 +
                              y * (1 / 1195587993600 - (y * 3617) / 192071211171840000))))))))
  )
}

// Complementary integral ∫_x^∞ u² / (e^u − 1) du = Σ_{n=1}^∞ e^{-nx} (2 + 2nx + (nx)²) / n³.
function planckNumberHigh(x: number): number {
  if (x < 1) return PLANCK_NUMBER_TOTAL - planckNumberLow(x)
  if (x > 760) return 0
  let sum = 0
  for (let n = 1; n <= 48; n++) {
    const u = n * x
    const term = (Math.exp(-u) * (2 + u * (2 + u))) / (n * n * n)
    sum += term
    if (term <= Number.EPSILON * sum) break
  }
  return sum
}

/**
 * Exact fraction of bolometric blackbody photon number density in [lowerHz, upperHz):
 *   F_N(ν_1, ν_2, T) = (1 / (2 ζ(3))) ∫_{x_1}^{x_2} x² / (e^x − 1) dx,   x = hν / (k_B T).
 * Complements `planckBandFraction` (energy fraction) in radiationBands.ts.
 */
export function planckPhotonNumberFraction(lowerHz: number, upperHz: number, temperatureK: number): number {
  if (!(lowerHz >= 0 && upperHz > lowerHz)) {
    throw new SpectralShiftError('invalid-input', 'Expected increasing non-negative band edges', {lowerHz, upperHz})
  }
  if (!(temperatureK > 0 && Number.isFinite(temperatureK))) {
    throw new SpectralShiftError('invalid-input', 'Expected positive finite temperature in K', {temperatureK})
  }
  const scale = PLANCK_CONSTANT_JS / BOLTZMANN_CONSTANT_JK / temperatureK
  const a = lowerHz === 0 ? 0 : lowerHz * scale
  const b = upperHz * scale
  if (a > 760) return 0
  if (b - a < 1e-3 && a > 0) {
    const f = (x: number) => (x * x) / Math.expm1(x)
    const m = 0.5 * (a + b)
    return ((upperHz - lowerHz) * scale * (f(a) + 4 * f(m) + f(b))) / (6 * PLANCK_NUMBER_TOTAL)
  }
  const raw = b <= 1 ? planckNumberLow(b) - planckNumberLow(a) : planckNumberHigh(a) - planckNumberHigh(b)
  return Math.min(1, Math.max(0, raw / PLANCK_NUMBER_TOTAL))
}

/**
 * Project a Planck blackbody spectrum at `temperatureK` onto a finite `SpectralGrid`, returning exact
 * band-integrated radiation energy densities and exact band-integrated photon number densities.
 */
export function projectPlanckSpectrum(
  grid: SpectralGrid,
  temperatureK: number,
  radiationConstant = RADIATION_CONSTANT_JM3K4,
): PlanckProjectionResult {
  if (!(temperatureK > 0 && Number.isFinite(temperatureK))) {
    throw new SpectralShiftError('invalid-input', 'Temperature must be finite and positive', {temperatureK})
  }
  if (!(radiationConstant > 0 && Number.isFinite(radiationConstant))) {
    throw new SpectralShiftError('invalid-input', 'radiationConstant must be finite and positive', {radiationConstant})
  }
  const n = grid.count
  const bolometricEnergy = radiationConstant * temperatureK ** 4
  // Exact bolometric photon number density consistent with N_ν = E_ν / (h ν):
  // N_BB = E_BB / (PLANCK_MEAN_ENERGY_KT * k_B * T).
  const bolometricNumber = bolometricEnergy / (PLANCK_MEAN_ENERGY_KT * BOLTZMANN_CONSTANT_JK * temperatureK)
  const bandEnergies = new Float64Array(n)
  const bandPhotonNumbers = new Float64Array(n)
  const bandEnergyFractions = new Float64Array(n)
  const bandNumberFractions = new Float64Array(n)
  let inE = 0
  let inN = 0
  for (let i = 0; i < n; i++) {
    const lo = grid.edgesHz[i]!
    const hi = grid.edgesHz[i + 1]!
    const fe = planckBandFraction(lo, hi, temperatureK)
    const fn = planckPhotonNumberFraction(lo, hi, temperatureK)
    bandEnergyFractions[i] = fe
    bandNumberFractions[i] = fn
    bandEnergies[i] = bolometricEnergy * fe
    bandPhotonNumbers[i] = bolometricNumber * fn
    inE += fe
    inN += fn
  }
  return {
    grid,
    temperatureK,
    radiationConstant,
    bandEnergies,
    bandPhotonNumbers,
    bandEnergyFractions,
    bandNumberFractions,
    bolometricEnergy,
    bolometricNumber,
    inWindowEnergyFraction: inE,
    inWindowNumberFraction: inN,
  }
}

/**
 * Analytically estimate how much of a Planck blackbody spectrum lies inside vs outside a finite frequency
 * window [lowerHz, upperHz) both before and after a multiplicative frequency shift g (T → g T).
 */
export function estimateWindowTruncation(
  lowerHz: number,
  upperHz: number,
  temperatureK: number,
  shiftFactor: number,
): WindowTruncationEstimate {
  if (!(lowerHz > 0 && upperHz > lowerHz && Number.isFinite(lowerHz) && Number.isFinite(upperHz))) {
    throw new SpectralShiftError('invalid-grid', 'Window bounds must satisfy 0 < lowerHz < upperHz < ∞', {lowerHz, upperHz})
  }
  if (!(temperatureK > 0 && Number.isFinite(temperatureK))) {
    throw new SpectralShiftError('invalid-input', 'Temperature must be finite and positive', {temperatureK})
  }
  if (!(shiftFactor > 0 && Number.isFinite(shiftFactor))) {
    throw new SpectralShiftError('invalid-shift', 'Shift factor g must be finite and positive', {shiftFactor})
  }
  const shiftedT = temperatureK * shiftFactor
  return {
    lowerHz,
    upperHz,
    shiftFactor,
    beforeInWindowEnergyFraction: planckBandFraction(lowerHz, upperHz, temperatureK),
    beforeLowTailEnergyFraction: planckBandFraction(0, lowerHz, temperatureK),
    beforeHighTailEnergyFraction: planckBandFraction(upperHz, Infinity, temperatureK),
    afterInWindowEnergyFraction: planckBandFraction(lowerHz, upperHz, shiftedT),
    afterLowTailEnergyFraction: planckBandFraction(0, lowerHz, shiftedT),
    afterHighTailEnergyFraction: planckBandFraction(upperHz, Infinity, shiftedT),
    beforeInWindowNumberFraction: planckPhotonNumberFraction(lowerHz, upperHz, temperatureK),
    afterInWindowNumberFraction: planckPhotonNumberFraction(lowerHz, upperHz, shiftedT),
  }
}
