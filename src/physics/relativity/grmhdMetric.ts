// Fixed, stationary, x-dependent background metrics for the 1D GRMHD solver (grmhd.ts, grmhdSolver.ts).
//
// ds² = −α² dt² + γ_xx (dx + β^x dt)² + γ_yy dy² + γ_zz dz², with α, β^x, γ_xx, γ_yy, γ_zz functions of x only.
// Geometric units G = c = 1 unless a constructor says otherwise: lengths in units of the caller's chosen length.
// The metric is a fixed background. Nothing here evolves the geometry, and nothing depends on t.
//
// Spherical radial flow is represented by γ_yy = γ_zz = r² (the equatorial slice, sin θ = 1). y and z are then planar
// symmetry directions, not angles: tangential velocity and field evolve as covariant components of a flow without
// y or z dependence, which is exact for the θ-symmetric equatorial radial problems used in the validation.

/** Metric values and x-derivatives at one point. All derivatives are ∂/∂x of the field of the same name. */
export interface GrmhdMetricSample {
  alpha: number
  betaX: number
  gammaXX: number
  gammaYY: number
  gammaZZ: number
  dAlpha: number
  dBetaX: number
  dGammaXX: number
  dGammaYY: number
  dGammaZZ: number
}

export interface GrmhdMetric {
  readonly name: string
  /** Fill `out` with the metric at coordinate x and return it. Must not retain `out`. */
  sample(x: number, out: GrmhdMetricSample): GrmhdMetricSample
}

export function createMetricSample(): GrmhdMetricSample {
  return {alpha: 1, betaX: 0, gammaXX: 1, gammaYY: 1, gammaZZ: 1, dAlpha: 0, dBetaX: 0, dGammaXX: 0, dGammaYY: 0, dGammaZZ: 0}
}

/** √γ, the spatial volume element per unit dx dy dz. */
export function sqrtGamma(g: GrmhdMetricSample): number {
  return Math.sqrt(g.gammaXX * g.gammaYY * g.gammaZZ)
}

/** True when the sample is a finite metric with a spacelike hypersurface and a positive lapse. */
export function isValidMetricSample(g: GrmhdMetricSample): boolean {
  return [g.betaX, g.dAlpha, g.dBetaX, g.dGammaXX, g.dGammaYY, g.dGammaZZ].every(Number.isFinite)
    && [g.alpha, g.gammaXX, g.gammaYY, g.gammaZZ].every(v => Number.isFinite(v) && v > 0)
}

function set(out: GrmhdMetricSample, alpha: number, betaX: number, gxx: number, gyy: number, gzz: number,
  dAlpha: number, dBetaX: number, dgxx: number, dgyy: number, dgzz: number): GrmhdMetricSample {
  out.alpha = alpha; out.betaX = betaX; out.gammaXX = gxx; out.gammaYY = gyy; out.gammaZZ = gzz
  out.dAlpha = dAlpha; out.dBetaX = dBetaX; out.dGammaXX = dgxx; out.dGammaYY = dgyy; out.dGammaZZ = dgzz
  return out
}

/** Flat spacetime in Cartesian coordinates. */
export function minkowskiMetric(): GrmhdMetric {
  return {name: 'minkowski', sample: (_x, out) => set(out, 1, 0, 1, 1, 1, 0, 0, 0, 0, 0)}
}

/** Flat spacetime in Rindler coordinates, ds² = −(κ x)² dt² + dx² + dy² + dz², x > 0. The static observer at x has
 * proper acceleration 1/x; κ only sets the time unit. Curvature free, so the equilibrium h α = const of an isentropic
 * static fluid is exact and a coordinate-transformation check for the source terms. */
export function rindlerMetric(kappa = 1): GrmhdMetric {
  if (!(Number.isFinite(kappa) && kappa > 0)) throw new RangeError('Rindler kappa must be positive and finite')
  return {name: `rindler(${kappa})`, sample: (x, out) => set(out, kappa * x, 0, 1, 1, 1, kappa, 0, 0, 0, 0)}
}

/** Schwarzschild in static areal coordinates, x = r > 2M, equatorial slice: α = √(1−2M/r), γ_rr = 1/(1−2M/r),
 * γ_yy = γ_zz = r². The coordinates are singular at the horizon, so the domain must stay outside r = 2M. */
export function schwarzschildMetric(mass: number): GrmhdMetric {
  if (!(Number.isFinite(mass) && mass > 0)) throw new RangeError('Mass must be positive and finite')
  return {name: `schwarzschild(${mass})`, sample(r, out) {
    const f = 1 - 2 * mass / r
    // Outside the domain f ≤ 0: return a non-finite lapse so validation reports it instead of a wrong metric.
    if (!(f > 0)) return set(out, NaN, 0, NaN, r * r, r * r, NaN, 0, NaN, 2 * r, 2 * r)
    const df = 2 * mass / (r * r), a = Math.sqrt(f)
    return set(out, a, 0, 1 / f, r * r, r * r, df / (2 * a), 0, -df / (f * f), 2 * r, 2 * r)
  }}
}

/** Schwarzschild in ingoing Kerr–Schild (Eddington–Finkelstein) coordinates, x = r, equatorial slice.
 * ds² = −(1−z)dt² + 2z dt dr + (1+z)dr² + r²dΩ² with z = 2M/r, so α = 1/√(1+z), β^r = z/(1+z), γ_rr = 1+z.
 * Horizon penetrating and regular for r > 0; every characteristic points inward for r < 2M. */
export function kerrSchildSchwarzschildMetric(mass: number): GrmhdMetric {
  if (!(Number.isFinite(mass) && mass > 0)) throw new RangeError('Mass must be positive and finite')
  return {name: `kerr-schild-schwarzschild(${mass})`, sample(r, out) {
    if (!(r > 0)) return set(out, NaN, NaN, NaN, r * r, r * r, NaN, NaN, NaN, 2 * r, 2 * r)
    const z = 2 * mass / r, dz = -z / r, onePlus = 1 + z
    return set(out, 1 / Math.sqrt(onePlus), z / onePlus, onePlus, r * r, r * r,
      -0.5 * dz * onePlus ** -1.5, dz / (onePlus * onePlus), dz, 2 * r, 2 * r)
  }}
}

type Field = (x: number) => number
export interface CustomMetricInput {
  name?: string
  alpha: Field
  betaX?: Field
  gammaXX?: Field
  gammaYY?: Field
  gammaZZ?: Field
  /** Analytic derivatives per field. Missing entries use a fourth-order central difference with `step`. */
  derivatives?: Partial<Record<'alpha' | 'betaX' | 'gammaXX' | 'gammaYY' | 'gammaZZ', Field>>
  /** Finite-difference step in x, default 1e-4 (error ~ step⁴ · f⁽⁵⁾ + ε/step). */
  step?: number
}

/** Metric from caller functions. Derivatives are analytic where given, else a five-point central difference.
 * Validity (positive α, γ) is checked by the solver on its own grid and ghost cells. */
export function customMetric(input: CustomMetricInput): GrmhdMetric {
  const step = input.step ?? 1e-4
  if (!(Number.isFinite(step) && step > 0)) throw new RangeError('Finite-difference step must be positive and finite')
  const unit: Field = () => 1, zero: Field = () => 0
  const fields = {alpha: input.alpha, betaX: input.betaX ?? zero, gammaXX: input.gammaXX ?? unit,
    gammaYY: input.gammaYY ?? unit, gammaZZ: input.gammaZZ ?? unit}
  const slope = (key: keyof typeof fields, x: number) => {
    const analytic = input.derivatives?.[key]
    if (analytic) return analytic(x)
    const f = fields[key]
    return (-f(x + 2 * step) + 8 * f(x + step) - 8 * f(x - step) + f(x - 2 * step)) / (12 * step)
  }
  return {name: input.name ?? 'custom', sample: (x, out) => set(out,
    fields.alpha(x), fields.betaX(x), fields.gammaXX(x), fields.gammaYY(x), fields.gammaZZ(x),
    slope('alpha', x), slope('betaX', x), slope('gammaXX', x), slope('gammaYY', x), slope('gammaZZ', x))}
}
