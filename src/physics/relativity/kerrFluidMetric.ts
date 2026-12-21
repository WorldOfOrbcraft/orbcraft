// Fixed, stationary 3D background metrics for ideal GRMHD (kerrFluidPhysics.ts, kerrFluidSolver.ts).
//
// 3+1 ADM split in signature (−, +, +, +), geometric units G = c = 1:
//   ds² = −α² dt² + γ_ij (dx^i + β^i dt)(dx^j + β^j dt),   i, j ∈ {1, 2, 3}.
// The spatial metric γ_ij is a general symmetric positive-definite 3×3 tensor (off-diagonal components supported,
// required by both Cartesian and spherical Kerr–Schild coordinates). Nothing here depends on coordinate time t.
//
// Symmetric 3×3 packing order throughout: [11, 12, 13, 22, 23, 33].
// Derivative layouts:
//   dAlpha[k]         = ∂_k α,         k ∈ {0, 1, 2}
//   dBeta[k * 3 + i]  = ∂_k β^i,       k, i ∈ {0, 1, 2}
//   dGamma[k * 6 + m] = ∂_k γ_m,       k ∈ {0, 1, 2}, m ∈ {0..5}

/** Metric values and spatial partial derivatives at one 3D coordinate point (x1, x2, x3). */
export interface KerrFluidMetricSample {
  alpha: number
  beta1: number
  beta2: number
  beta3: number
  g11: number
  g12: number
  g13: number
  g22: number
  g23: number
  g33: number
  readonly dAlpha: Float64Array
  readonly dBeta: Float64Array
  readonly dGamma: Float64Array
}

export interface KerrFluidMetric {
  readonly name: string
  /** Fill `out` with the metric at (x1, x2, x3) and return it. Must not retain `out`. */
  sample(x1: number, x2: number, x3: number, out: KerrFluidMetricSample): KerrFluidMetricSample
}

export function createKerrFluidMetricSample(): KerrFluidMetricSample {
  return {
    alpha: 1, beta1: 0, beta2: 0, beta3: 0,
    g11: 1, g12: 0, g13: 0, g22: 1, g23: 0, g33: 1,
    dAlpha: new Float64Array(3),
    dBeta: new Float64Array(9),
    dGamma: new Float64Array(18),
  }
}

export function copyKerrFluidMetricSample(src: Readonly<KerrFluidMetricSample>): KerrFluidMetricSample {
  return {
    alpha: src.alpha, beta1: src.beta1, beta2: src.beta2, beta3: src.beta3,
    g11: src.g11, g12: src.g12, g13: src.g13, g22: src.g22, g23: src.g23, g33: src.g33,
    dAlpha: src.dAlpha.slice(),
    dBeta: src.dBeta.slice(),
    dGamma: src.dGamma.slice(),
  }
}

/** Determinant det(γ_ij) of the symmetric 3×3 spatial metric. */
export function spatialDet(g: Readonly<KerrFluidMetricSample>): number {
  const {g11, g12, g13, g22, g23, g33} = g
  return g11 * (g22 * g33 - g23 * g23) - g12 * (g12 * g33 - g13 * g23) + g13 * (g12 * g23 - g13 * g22)
}

/** √γ, the spatial proper-volume element per unit dx¹ dx² dx³. */
export function sqrtGamma3D(g: Readonly<KerrFluidMetricSample>): number {
  return Math.sqrt(spatialDet(g))
}

/** Symmetric 3×3 inverse γ^ij packed as [11, 12, 13, 22, 23, 33] into `out6`. Returns false if singular. */
export function spatialInverse(g: Readonly<KerrFluidMetricSample>, out6: Float64Array): boolean {
  const {g11, g12, g13, g22, g23, g33} = g
  const c11 = g22 * g33 - g23 * g23
  const c12 = g13 * g23 - g12 * g33
  const c13 = g12 * g23 - g13 * g22
  const det = g11 * c11 + g12 * c12 + g13 * c13
  if (!(det > 0 && Number.isFinite(det))) return false
  const inv = 1 / det
  out6[0] = c11 * inv
  out6[1] = c12 * inv
  out6[2] = c13 * inv
  out6[3] = (g11 * g33 - g13 * g13) * inv
  out6[4] = (g12 * g13 - g11 * g23) * inv
  out6[5] = (g11 * g22 - g12 * g12) * inv
  return true
}

/** Lower-triangular Cholesky factor L such that γ = L L^T, packed as [L11, L21, L22, L31, L32, L33] into `out6`. */
export function cholesky3x3(g: Readonly<KerrFluidMetricSample>, out6: Float64Array): boolean {
  const {g11, g12, g13, g22, g23, g33} = g
  if (!(g11 > 0)) return false
  const l11 = Math.sqrt(g11)
  const l21 = g12 / l11
  const d22 = g22 - l21 * l21
  if (!(d22 > 0)) return false
  const l22 = Math.sqrt(d22)
  const l31 = g13 / l11
  const l32 = (g23 - l31 * l21) / l22
  const d33 = g33 - l31 * l31 - l32 * l32
  if (!(d33 > 0)) return false
  out6[0] = l11; out6[1] = l21; out6[2] = l22
  out6[3] = l31; out6[4] = l32; out6[5] = Math.sqrt(d33)
  return true
}

/** True when the sample is finite, has α > 0, and has a positive-definite spatial metric γ_ij. */
export function isValidKerrFluidMetricSample(g: Readonly<KerrFluidMetricSample>): boolean {
  if (!(Number.isFinite(g.alpha) && g.alpha > 0)) return false
  if (!(Number.isFinite(g.beta1) && Number.isFinite(g.beta2) && Number.isFinite(g.beta3))) return false
  const {g11, g12, g13, g22, g23, g33} = g
  if (!(Number.isFinite(g11) && Number.isFinite(g12) && Number.isFinite(g13)
    && Number.isFinite(g22) && Number.isFinite(g23) && Number.isFinite(g33))) return false
  if (!(g11 > 0 && g11 * g22 - g12 * g12 > 0 && spatialDet(g) > 0)) return false
  for (let i = 0; i < 3; i++) if (!Number.isFinite(g.dAlpha[i]!)) return false
  for (let i = 0; i < 9; i++) if (!Number.isFinite(g.dBeta[i]!)) return false
  for (let i = 0; i < 18; i++) if (!Number.isFinite(g.dGamma[i]!)) return false
  return true
}

function invalidate(out: KerrFluidMetricSample): KerrFluidMetricSample {
  out.alpha = NaN
  out.beta1 = NaN; out.beta2 = NaN; out.beta3 = NaN
  out.g11 = NaN; out.g12 = NaN; out.g13 = NaN; out.g22 = NaN; out.g23 = NaN; out.g33 = NaN
  out.dAlpha.fill(NaN); out.dBeta.fill(NaN); out.dGamma.fill(NaN)
  return out
}

function assertMassSpin(mass: number, spin: number): number {
  if (!(Number.isFinite(mass) && mass > 0)) throw new RangeError(`Kerr metric: mass must be positive and finite (got ${mass})`)
  if (!(Number.isFinite(spin) && Math.abs(spin) <= 1)) throw new RangeError(`Kerr metric: dimensionless spin must lie in [-1, 1] (got ${spin})`)
  return spin * mass
}

/** Flat Minkowski spacetime in Cartesian coordinates (x, y, z). */
export function minkowski3DMetric(): KerrFluidMetric {
  return {
    name: 'minkowski-3d',
    sample(_x1, _x2, _x3, out) {
      out.alpha = 1; out.beta1 = 0; out.beta2 = 0; out.beta3 = 0
      out.g11 = 1; out.g12 = 0; out.g13 = 0; out.g22 = 1; out.g23 = 0; out.g33 = 1
      out.dAlpha.fill(0); out.dBeta.fill(0); out.dGamma.fill(0)
      return out
    },
  }
}

/**
 * Kerr black hole in ingoing Cartesian Kerr–Schild coordinates (x, y, z) with spin along +z.
 * Horizon-penetrating and free of polar axis singularities. Valid everywhere outside the r = 0 disk/ring singularity
 * (z = 0, x² + y² ≤ a²). `mass` is in geometric length units (M = GM/c²), `spin` = a/M ∈ [-1, 1].
 */
export function cartesianKerrSchildMetric(mass: number, spin = 0): KerrFluidMetric {
  const a = assertMassSpin(mass, spin), a2 = a * a
  return {
    name: `cartesian-kerr-schild(${mass}, ${spin})`,
    sample(x, y, z, out) {
      const rho2 = x * x + y * y + z * z
      const t = rho2 - a2
      const disc = Math.sqrt(t * t + 4 * a2 * z * z)
      const r2 = 0.5 * (t + disc)
      if (!(r2 > 0)) return invalidate(out)
      const r = Math.sqrt(r2), r3 = r2 * r, r4 = r2 * r2
      const drDen = r4 + a2 * z * z
      if (!(drDen > 0)) return invalidate(out)

      const drx = r3 * x / drDen
      const dry = r3 * y / drDen
      const drz = r * z * (r2 + a2) / drDen

      const H = mass * r3 / drDen
      const dH = (dr: number, dzExtra: number) =>
        mass * (3 * r2 * drDen * dr - r3 * (4 * r3 * dr + dzExtra)) / (drDen * drDen)
      const dHx = dH(drx, 0), dHy = dH(dry, 0), dHz = dH(drz, 2 * a2 * z)

      const ra = r2 + a2
      const lx = (r * x + a * y) / ra
      const ly = (r * y - a * x) / ra
      const lz = z / r

      const one2H = 1 + 2 * H
      if (!(one2H > 0)) return invalidate(out)
      const alpha = 1 / Math.sqrt(one2H)
      const betaFac = 2 * H / one2H

      out.alpha = alpha
      out.beta1 = betaFac * lx; out.beta2 = betaFac * ly; out.beta3 = betaFac * lz
      out.g11 = 1 + 2 * H * lx * lx
      out.g12 = 2 * H * lx * ly
      out.g13 = 2 * H * lx * lz
      out.g22 = 1 + 2 * H * ly * ly
      out.g23 = 2 * H * ly * lz
      out.g33 = 1 + 2 * H * lz * lz

      const a3 = alpha * alpha * alpha
      out.dAlpha[0] = -a3 * dHx
      out.dAlpha[1] = -a3 * dHy
      out.dAlpha[2] = -a3 * dHz

      const l = [lx, ly, lz], drs = [drx, dry, drz], dHs = [dHx, dHy, dHz]
      const xma2 = x - 2 * r * lx, yma2 = y - 2 * r * ly
      for (let k = 0; k < 3; k++) {
        const drk = drs[k]!, dHk = dHs[k]!
        const dlx = ((k === 0 ? r : k === 1 ? a : 0) + xma2 * drk) / ra
        const dly = ((k === 1 ? r : k === 0 ? -a : 0) + yma2 * drk) / ra
        const dlz = ((k === 2 ? 1 : 0) - lz * drk) / r
        const dl = [dlx, dly, dlz]
        const dBetaFac = 2 * dHk / (one2H * one2H)
        for (let i = 0; i < 3; i++) out.dBeta[k * 3 + i] = dBetaFac * l[i]! + betaFac * dl[i]!
        const base = k * 6
        out.dGamma[base + 0] = 2 * dHk * lx * lx + 4 * H * lx * dlx
        out.dGamma[base + 1] = 2 * dHk * lx * ly + 2 * H * (dlx * ly + lx * dly)
        out.dGamma[base + 2] = 2 * dHk * lx * lz + 2 * H * (dlx * lz + lx * dlz)
        out.dGamma[base + 3] = 2 * dHk * ly * ly + 4 * H * ly * dly
        out.dGamma[base + 4] = 2 * dHk * ly * lz + 2 * H * (dly * lz + ly * dlz)
        out.dGamma[base + 5] = 2 * dHk * lz * lz + 4 * H * lz * dlz
      }
      return out
    },
  }
}

/**
 * Kerr black hole in ingoing spherical Kerr–Schild coordinates (x1, x2, x3) = (r, θ, φ).
 * Horizon-penetrating and regular for r > 0 and θ ∈ (0, π). Spatial metric has off-diagonal γ_rφ ≠ 0 when spin ≠ 0,
 * while β^θ = β^φ = 0 and ∂_φ g_μν = 0 (exact axisymmetry).
 */
export function sphericalKerrSchildMetric(mass: number, spin = 0): KerrFluidMetric {
  const a = assertMassSpin(mass, spin), a2 = a * a
  return {
    name: `spherical-kerr-schild(${mass}, ${spin})`,
    sample(r, theta, _phi, out) {
      if (!(r > 0 && theta > 0 && theta < Math.PI)) return invalidate(out)
      const s = Math.sin(theta), c = Math.cos(theta)
      if (!(s > 0)) return invalidate(out)
      const s2 = s * s, c2 = c * c
      const sigma = r * r + a2 * c2
      const z = 2 * mass * r / sigma
      const oneZ = 1 + z
      const alpha = 1 / Math.sqrt(oneZ)

      const drSigma = 2 * r
      const dtSigma = -2 * a2 * c * s
      const drz = 2 * mass * (sigma - r * drSigma) / (sigma * sigma)
      const dtz = -2 * mass * r * dtSigma / (sigma * sigma)

      out.alpha = alpha
      out.beta1 = z / oneZ; out.beta2 = 0; out.beta3 = 0
      out.g11 = oneZ
      out.g12 = 0
      out.g13 = -a * oneZ * s2
      out.g22 = sigma
      out.g23 = 0
      out.g33 = (r * r + a2 + a2 * z * s2) * s2

      const a3 = alpha * alpha * alpha
      out.dAlpha[0] = -0.5 * a3 * drz
      out.dAlpha[1] = -0.5 * a3 * dtz
      out.dAlpha[2] = 0

      out.dBeta.fill(0)
      out.dBeta[0] = drz / (oneZ * oneZ)
      out.dBeta[3] = dtz / (oneZ * oneZ)

      out.dGamma.fill(0)
      // ∂_r γ_ij
      out.dGamma[0] = drz
      out.dGamma[2] = -a * drz * s2
      out.dGamma[3] = drSigma
      out.dGamma[5] = (2 * r + a2 * drz * s2) * s2
      // ∂_θ γ_ij
      out.dGamma[6] = dtz
      out.dGamma[8] = -a * (dtz * s2 + oneZ * 2 * s * c)
      out.dGamma[9] = dtSigma
      out.dGamma[11] = (a2 * dtz * s2 + a2 * z * 2 * s * c) * s2 + (r * r + a2 + a2 * z * s2) * 2 * s * c
      return out
    },
  }
}

/**
 * Kerr black hole in Boyer–Lindquist coordinates (x1, x2, x3) = (r, θ, φ).
 * Valid strictly outside the outer horizon r > r₊ = M(1 + √(1 − χ²)) and off the polar axis θ ∈ (0, π).
 */
export function boyerLindquistMetric(mass: number, spin = 0): KerrFluidMetric {
  const a = assertMassSpin(mass, spin), a2 = a * a
  const rPlus = mass + Math.sqrt(Math.max(mass * mass - a2, 0))
  return {
    name: `boyer-lindquist(${mass}, ${spin})`,
    sample(r, theta, _phi, out) {
      if (!(r > rPlus && theta > 0 && theta < Math.PI)) return invalidate(out)
      const s = Math.sin(theta), c = Math.cos(theta)
      if (!(s > 0)) return invalidate(out)
      const s2 = s * s, c2 = c * c
      const sigma = r * r + a2 * c2
      const delta = r * r - 2 * mass * r + a2
      if (!(delta > 0)) return invalidate(out)
      const r2a2 = r * r + a2
      const A = r2a2 * r2a2 - a2 * delta * s2

      const alpha = Math.sqrt(sigma * delta / A)
      const beta3 = -2 * mass * a * r / A

      const drSigma = 2 * r, dtSigma = -2 * a2 * c * s
      const drDelta = 2 * r - 2 * mass
      const drA = 4 * r * r2a2 - a2 * drDelta * s2
      const dtA = -2 * a2 * delta * s * c

      out.alpha = alpha
      out.beta1 = 0; out.beta2 = 0; out.beta3 = beta3
      out.g11 = sigma / delta; out.g12 = 0; out.g13 = 0
      out.g22 = sigma; out.g23 = 0
      out.g33 = A * s2 / sigma

      const drAlpha2 = ((drSigma * delta + sigma * drDelta) * A - sigma * delta * drA) / (A * A)
      const dtAlpha2 = (dtSigma * delta * A - sigma * delta * dtA) / (A * A)
      out.dAlpha[0] = 0.5 * drAlpha2 / alpha
      out.dAlpha[1] = 0.5 * dtAlpha2 / alpha
      out.dAlpha[2] = 0

      out.dBeta.fill(0)
      out.dBeta[2] = -2 * mass * a * (A - r * drA) / (A * A)
      out.dBeta[5] = 2 * mass * a * r * dtA / (A * A)

      out.dGamma.fill(0)
      // ∂_r γ_ij
      out.dGamma[0] = (drSigma * delta - sigma * drDelta) / (delta * delta)
      out.dGamma[3] = drSigma
      out.dGamma[5] = s2 * (drA * sigma - A * drSigma) / (sigma * sigma)
      // ∂_θ γ_ij
      out.dGamma[6] = dtSigma / delta
      out.dGamma[9] = dtSigma
      out.dGamma[11] = (2 * s * c * A * sigma + s2 * (dtA * sigma - A * dtSigma)) / (sigma * sigma)
      return out
    },
  }
}

export type ScalarField3D = (x1: number, x2: number, x3: number) => number
export type MetricFieldKey3D = 'alpha' | 'beta1' | 'beta2' | 'beta3' | 'g11' | 'g12' | 'g13' | 'g22' | 'g23' | 'g33'

export interface Custom3DMetricInput {
  name?: string
  alpha: ScalarField3D
  beta1?: ScalarField3D
  beta2?: ScalarField3D
  beta3?: ScalarField3D
  g11?: ScalarField3D
  g12?: ScalarField3D
  g13?: ScalarField3D
  g22?: ScalarField3D
  g23?: ScalarField3D
  g33?: ScalarField3D
  /** Optional analytic gradient [∂₁f, ∂₂f, ∂₃f] per field. Missing entries use a 4th-order 5-point central difference. */
  derivatives?: Partial<Record<MetricFieldKey3D, (x1: number, x2: number, x3: number) => [number, number, number]>>
  /** Finite-difference step, default 1e-4. */
  step?: number
}

/** General stationary 3D metric from caller functions; missing derivatives use a 5-point 4th-order central difference. */
export function custom3DMetric(input: Custom3DMetricInput): KerrFluidMetric {
  const step = input.step ?? 1e-4
  if (!(Number.isFinite(step) && step > 0)) throw new RangeError('Finite-difference step must be positive and finite')
  const one: ScalarField3D = () => 1, zero: ScalarField3D = () => 0
  const f = {
    alpha: input.alpha,
    beta1: input.beta1 ?? zero, beta2: input.beta2 ?? zero, beta3: input.beta3 ?? zero,
    g11: input.g11 ?? one, g12: input.g12 ?? zero, g13: input.g13 ?? zero,
    g22: input.g22 ?? one, g23: input.g23 ?? zero, g33: input.g33 ?? one,
  }
  const grad = (key: MetricFieldKey3D, x1: number, x2: number, x3: number, out3: [number, number, number]): void => {
    const an = input.derivatives?.[key]
    if (an) {
      const g = an(x1, x2, x3)
      out3[0] = g[0]; out3[1] = g[1]; out3[2] = g[2]
      return
    }
    const fn = f[key], inv12h = 1 / (12 * step)
    out3[0] = (-fn(x1 + 2 * step, x2, x3) + 8 * fn(x1 + step, x2, x3) - 8 * fn(x1 - step, x2, x3) + fn(x1 - 2 * step, x2, x3)) * inv12h
    out3[1] = (-fn(x1, x2 + 2 * step, x3) + 8 * fn(x1, x2 + step, x3) - 8 * fn(x1, x2 - step, x3) + fn(x1, x2 - 2 * step, x3)) * inv12h
    out3[2] = (-fn(x1, x2, x3 + 2 * step) + 8 * fn(x1, x2, x3 + step) - 8 * fn(x1, x2, x3 - step) + fn(x1, x2, x3 - 2 * step)) * inv12h
  }
  const tmp: [number, number, number] = [0, 0, 0]
  const gKeys: MetricFieldKey3D[] = ['g11', 'g12', 'g13', 'g22', 'g23', 'g33']
  const bKeys: MetricFieldKey3D[] = ['beta1', 'beta2', 'beta3']
  return {
    name: input.name ?? 'custom-3d',
    sample(x1, x2, x3, out) {
      out.alpha = f.alpha(x1, x2, x3)
      out.beta1 = f.beta1(x1, x2, x3); out.beta2 = f.beta2(x1, x2, x3); out.beta3 = f.beta3(x1, x2, x3)
      out.g11 = f.g11(x1, x2, x3); out.g12 = f.g12(x1, x2, x3); out.g13 = f.g13(x1, x2, x3)
      out.g22 = f.g22(x1, x2, x3); out.g23 = f.g23(x1, x2, x3); out.g33 = f.g33(x1, x2, x3)
      grad('alpha', x1, x2, x3, tmp)
      out.dAlpha[0] = tmp[0]; out.dAlpha[1] = tmp[1]; out.dAlpha[2] = tmp[2]
      for (let i = 0; i < 3; i++) {
        grad(bKeys[i]!, x1, x2, x3, tmp)
        out.dBeta[i] = tmp[0]; out.dBeta[3 + i] = tmp[1]; out.dBeta[6 + i] = tmp[2]
      }
      for (let m = 0; m < 6; m++) {
        grad(gKeys[m]!, x1, x2, x3, tmp)
        out.dGamma[m] = tmp[0]; out.dGamma[6 + m] = tmp[1]; out.dGamma[12 + m] = tmp[2]
      }
      return out
    },
  }
}
