// Covariant radiative transfer along rays through a moving, emitting and absorbing medium (emission, absorption,
// frequency shift), plus the Planck function. docs/relativity/transfer.md lists inputs, order and sources.
//
// Formulation (Mihalas & Mihalas 1984 §5; Rybicki & Lightman 1979 §1.2, §1.4; Younsi, Wu & Fuerst 2012, A&A 545, A13,
// arXiv:1207.4234). Along a ray the quantity 𝓘 = I_ν/ν³ is invariant in vacuum. In the comoving frame of the medium
//   dI_ν/dℓ = j_ν − α_ν I_ν,   so   d𝓘/dℓ = j_ν/ν³ − α_ν 𝓘,
// with ℓ the comoving proper path length, ν the comoving frequency, j_ν [W m⁻³ Hz⁻¹ sr⁻¹] the emissivity and α_ν
// [m⁻¹] the absorption coefficient (stimulated emission already subtracted). With g = ν_obs/ν_emit the observed
// intensity at ν_obs is I_obs = ν_obs³ 𝓘. A medium segment with constant coefficients has the exact solution
//   𝓘_out = 𝓘_in e^{−τ} + (j ℓ / ν³) φ(τ),   τ = α ℓ,   φ(τ) = (1 − e^{−τ})/τ  (φ(0) = 1),
// and the thin-slab limit is I_obs = g³ j ℓ. Scattering is not included: every opacity here is true absorption.
//
// Layers: this is the scientific radiative-transfer equation; the emission/absorption laws that feed it
// (transferMedia.ts, transferDisk.ts) state their own validity. The Kerr geodesic trace, the plasma state and the
// ray-to-segment conversion belong to the caller. Inputs are never mutated; results go to caller-owned typed arrays.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'

/** Planck constant, J s (exact SI 2019 definition). */
export const PLANCK_CONSTANT_JS = 6.62607015e-34
/** Boltzmann constant, J K⁻¹ (exact SI 2019 definition). */
export const BOLTZMANN_CONSTANT_JK = 1.380649e-23
/** σ = 2π⁵k⁴/(15 h³ c²), W m⁻² K⁻⁴; follows from the two exact constants above and c. */
export const STEFAN_BOLTZMANN_WM2K4 = 2 * Math.PI ** 5 * BOLTZMANN_CONSTANT_JK ** 4 /
  (15 * PLANCK_CONSTANT_JS ** 3 * SPEED_OF_LIGHT_MS ** 2)
/** Root of x = 3 (1 − e^{−x}): the peak of B_ν sits at hν = WIEN_FREQUENCY_X k T. */
export const WIEN_FREQUENCY_X = 2.821439372122078893

const TWO_H_OVER_C2 = 2 * PLANCK_CONSTANT_JS / (SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
const H_OVER_K = PLANCK_CONSTANT_JS / BOLTZMANN_CONSTANT_JK

/** Bose occupation 1/(eˣ − 1) without overflow; x ≥ 0 (x = 0 gives Infinity). */
function occupation(x: number): number {
  return x > 700 ? Math.exp(-x) : 1 / Math.expm1(x)
}

/** Planck specific intensity B_ν(T) = 2hν³/c² / (e^{hν/kT} − 1), W m⁻² Hz⁻¹ sr⁻¹. ν, T ≥ 0 finite; zero when either is 0. */
export function planckSpecificIntensity(nuHz: number, temperatureK: number): number {
  if (!(Number.isFinite(nuHz) && nuHz >= 0 && Number.isFinite(temperatureK) && temperatureK >= 0))
    throw new RangeError(`planck: frequency and temperature must be finite and ≥ 0 (ν ${nuHz}, T ${temperatureK})`)
  if (nuHz === 0 || temperatureK === 0) return 0
  const x = H_OVER_K * nuHz / temperatureK
  // Far in the Wien tail ν³ may overflow while e^{−x} underflows; combine them in the exponent.
  return x > 700 ? TWO_H_OVER_C2 * Math.exp(3 * Math.log(nuHz) - x) : TWO_H_OVER_C2 * nuHz ** 3 / Math.expm1(x)
}

/** Invariant Planck intensity B_ν/ν³ = 2h/c² / (e^{hν/kT} − 1). Requires ν > 0. A blackbody keeps this form under redshift with T → gT. */
export function planckInvariantIntensity(nuHz: number, temperatureK: number): number {
  if (!(Number.isFinite(nuHz) && nuHz > 0 && Number.isFinite(temperatureK) && temperatureK >= 0))
    throw new RangeError(`planck: frequency must be finite and > 0 and temperature finite and ≥ 0 (ν ${nuHz}, T ${temperatureK})`)
  return temperatureK === 0 ? 0 : TWO_H_OVER_C2 * occupation(H_OVER_K * nuHz / temperatureK)
}

/** Planck spectrum on a frequency grid into `out` (same length as `nuHz`). */
export function planckSpectrumInto(nuHz: ArrayLike<number>, temperatureK: number, out: Float64Array): Float64Array {
  if (out.length !== nuHz.length) throw new RangeError('planckSpectrumInto: output length must match the frequency grid')
  for (let i = 0; i < nuHz.length; i++) out[i] = planckSpecificIntensity(nuHz[i]!, temperatureK)
  return out
}

/** Brightness temperature of intensity I at ν: the T for which B_ν(T) = I (exact inverse, Planck scale). */
export function brightnessTemperatureK(intensity: number, nuHz: number): number {
  if (!(Number.isFinite(nuHz) && nuHz > 0 && Number.isFinite(intensity) && intensity >= 0))
    throw new RangeError(`brightnessTemperature: need ν > 0 and finite I ≥ 0 (ν ${nuHz}, I ${intensity})`)
  if (intensity === 0) return 0
  return H_OVER_K * nuHz / Math.log1p(TWO_H_OVER_C2 * nuHz ** 3 / intensity)
}

/**
 * g = ν_obs/ν_emit = (k_μ u_obs^μ)/(k_μ u_emit^μ) for a photon with covariant wave vector `kCovariant` = (k_t, k_r, k_θ, k_φ)
 * (signature −+++, so k_t = −E_∞ for a stationary metric), a dimensionless emitter four-velocity `uEmit` (u·u = −1,
 * contravariant components) and the observer four-velocity (default the static observer at infinity (1,0,0,0)).
 * The caller must pass the same coordinate system for k and u. The result is independent of the normalisation of k.
 */
export function redshiftFactor(kCovariant: ArrayLike<number>, uEmit: ArrayLike<number>, uObs: ArrayLike<number> = [1, 0, 0, 0]): number {
  if (kCovariant.length !== 4 || uEmit.length !== 4 || uObs.length !== 4) throw new RangeError('redshiftFactor: four components required')
  let kuEmit = 0, kuObs = 0
  for (let i = 0; i < 4; i++) {
    kuEmit += kCovariant[i]! * uEmit[i]!
    kuObs += kCovariant[i]! * uObs[i]!
  }
  if (!(Number.isFinite(kuEmit) && Number.isFinite(kuObs) && kuEmit < 0 && kuObs < 0))
    throw new RangeError('redshiftFactor: wave vector must be future-directed for both emitter and observer (k·u < 0)')
  return kuObs / kuEmit
}

/**
 * Comoving proper path length ℓ = Δλ / g for an affine step Δλ (metres) of a ray whose wave vector is normalised so that
 * the observer measures unit frequency (−k·u_obs = 1). Equivalent to Δλ ν_emit/ν_obs.
 */
export function comovingPathLengthM(affineStepM: number, redshift: number): number {
  if (!(Number.isFinite(affineStepM) && affineStepM >= 0 && Number.isFinite(redshift) && redshift > 0))
    throw new RangeError(`comovingPathLength: need a finite step ≥ 0 and g > 0 (Δλ ${affineStepM}, g ${redshift})`)
  return affineStepM / redshift
}

/**
 * One constant-coefficient segment, invariant form: 𝓘_out = 𝓘_in e^{−αℓ} + (jℓ/ν³) φ(αℓ).
 * `emissivityOverNu3` is j_ν/ν_emit³ (units W m⁻³ Hz⁻⁴ sr⁻¹), alpha in m⁻¹, pathM in metres. Stable for αℓ → 0 and ∞.
 */
export function transferStepInvariant(invariantIn: number, emissivityOverNu3: number, alpha: number, pathM: number): number {
  const tau = alpha * pathM
  const phi = tau < 1e-8 ? 1 - tau / 2 : -Math.expm1(-tau) / tau
  return invariantIn * Math.exp(-tau) + emissivityOverNu3 * pathM * (tau === Infinity ? 0 : phi)
}

/** Observed intensity I_obs = ν_obs³ 𝓘, W m⁻² Hz⁻¹ sr⁻¹. */
export function observedFromInvariant(invariant: number, nuObsHz: number): number {
  return invariant * nuObsHz ** 3
}

/** Frequency-dependent emissivity and absorption of the medium in its own rest frame. */
export interface TransferMedium {
  /**
   * Writes the coefficients of segment `segment` (index into the ray arrays) at the comoving frequency `nuEmitHz`:
   * out[0] = j_ν [W m⁻³ Hz⁻¹ sr⁻¹], out[1] = α_ν [m⁻¹]. Both finite and ≥ 0. The segment's state is taken as constant
   * (sample it at the segment midpoint for second-order accuracy).
   */
  coefficients(segment: number, nuEmitHz: number, out: Float64Array): void
}

/** An opaque or emitting surface that ends a ray: comoving specific intensity at ray `ray`, comoving frequency `nuEmitHz`. */
export interface SurfaceEmitter {
  specificIntensity(ray: number, nuEmitHz: number): number
}

/**
 * Rays in compressed form. Ray r owns segments rayOffsets[r] … rayOffsets[r+1]−1 of `pathM` and `redshift`.
 * Segments of one ray are stored in the order given by `TransferOptions.order`.
 */
export interface TransferRays {
  /** Length rays + 1, non-decreasing, starts at 0 and ends at most at pathM.length. */
  rayOffsets: Uint32Array
  /** Comoving proper path length of each segment, m (≥ 0). */
  pathM: Float64Array
  /** g = ν_obs/ν_emit at each segment (> 0). */
  redshift: Float64Array
}

export interface TransferOptions {
  /** Observed frequencies, Hz (> 0). */
  nuObsHz: Float64Array
  rays: TransferRays
  medium: TransferMedium
  /**
   * 'from-observer' (default): segment 0 of each ray is nearest the observer, as a backward ray trace produces them.
   * 'toward-observer': the last segment is nearest the observer (forward, emission-to-observer order).
   */
  order?: 'from-observer' | 'toward-observer'
  /** Optional surface behind the last segment of each ray (disk, star, sky). `redshift[ray]` NaN or ≤ 0 means no surface. */
  surface?: {emitter: SurfaceEmitter, redshift: Float64Array}
  /** Stop a ray once its transmittance falls to this value, default 1e-15. 0 integrates every segment. */
  transmittanceCutoff?: number
  /** Output observed intensity, W m⁻² Hz⁻¹ sr⁻¹: out[ray * nuObsHz.length + frequency]. */
  out: Float64Array
  /** Optional total optical depth with the same layout (the surface is not included). */
  opticalDepth?: Float64Array
}

export interface TransferSummary {
  rays: number
  frequencies: number
  /** (ray, frequency) pairs stopped early by the transmittance cutoff. */
  truncated: number
}

/**
 * Integrates the transfer equation for every ray at every observed frequency. Each ray is accumulated from the observer
 * outward: I = Σ_k T_k 𝓘_emit,k + T_total 𝓘_surface, with T_k the transmittance of the segments between segment k and the
 * observer. This is the exact formal solution for piecewise-constant segments and permits early exit in opaque media.
 */
export function integrateTransfer(options: TransferOptions): TransferSummary {
  const {nuObsHz, rays, medium, out, opticalDepth, surface} = options
  const order = options.order ?? 'from-observer'
  if (order !== 'from-observer' && order !== 'toward-observer') throw new RangeError(`integrateTransfer: unknown order ${String(order)}`)
  const cutoff = options.transmittanceCutoff ?? 1e-15
  if (!(cutoff >= 0 && cutoff < 1)) throw new RangeError('integrateTransfer: transmittanceCutoff must be in [0, 1)')
  const {rayOffsets, pathM, redshift} = rays
  const rayCount = rayOffsets.length - 1, nf = nuObsHz.length
  if (rayCount < 0) throw new RangeError('integrateTransfer: rayOffsets needs at least one entry')
  if (pathM.length !== redshift.length) throw new RangeError('integrateTransfer: pathM and redshift must have the same length')
  if (rayOffsets[0] !== 0 || rayOffsets[rayCount]! > pathM.length) throw new RangeError('integrateTransfer: rayOffsets must start at 0 and stay inside the segment arrays')
  for (let r = 0; r < rayCount; r++) if (rayOffsets[r]! > rayOffsets[r + 1]!) throw new RangeError('integrateTransfer: rayOffsets must be non-decreasing')
  if (out.length < rayCount * nf || (opticalDepth && opticalDepth.length < rayCount * nf)) throw new RangeError('integrateTransfer: output arrays are shorter than rays × frequencies')
  if (surface && surface.redshift.length < rayCount) throw new RangeError('integrateTransfer: surface.redshift needs one entry per ray')
  for (let f = 0; f < nf; f++) if (!(nuObsHz[f]! > 0 && Number.isFinite(nuObsHz[f]!))) throw new RangeError(`integrateTransfer: observed frequency ${f} must be finite and > 0`)
  const last = rayOffsets[rayCount]!
  for (let s = 0; s < last; s++) {
    if (!(pathM[s]! >= 0 && Number.isFinite(pathM[s]!))) throw new RangeError(`integrateTransfer: path length of segment ${s} must be finite and ≥ 0`)
    if (!(redshift[s]! > 0 && Number.isFinite(redshift[s]!))) throw new RangeError(`integrateTransfer: redshift of segment ${s} must be finite and > 0`)
  }
  const coef = new Float64Array(2)
  let truncated = 0
  for (let r = 0; r < rayCount; r++) {
    const begin = rayOffsets[r]!, end = rayOffsets[r + 1]!
    const step = order === 'from-observer' ? 1 : -1
    const first = order === 'from-observer' ? begin : end - 1
    const g0 = surface ? surface.redshift[r]! : NaN
    const hasSurface = g0 > 0 && Number.isFinite(g0)
    for (let f = 0; f < nf; f++) {
      const nuObs = nuObsHz[f]!
      let acc = 0, transmittance = 1, depth = 0, cut = false
      for (let n = 0, s = first; n < end - begin; n++, s += step) {
        const length = pathM[s]!
        if (length === 0) continue
        const nuEmit = nuObs / redshift[s]!
        medium.coefficients(s, nuEmit, coef)
        const j = coef[0]!, alpha = coef[1]!
        if (!(j >= 0 && alpha >= 0 && Number.isFinite(j) && Number.isFinite(alpha)))
          throw new RangeError(`integrateTransfer: medium returned invalid coefficients for segment ${s} (j ${j}, α ${alpha})`)
        const tau = alpha * length
        const phi = tau < 1e-8 ? 1 - tau / 2 : tau === Infinity ? 0 : -Math.expm1(-tau) / tau
        acc += transmittance * j * length * phi / nuEmit ** 3
        depth += tau
        transmittance *= Math.exp(-tau)
        if (transmittance <= cutoff) { cut = n < end - begin - 1; break }
      }
      if (cut) truncated++
      let invariant = acc
      if (hasSurface && transmittance > 0 && !cut) {
        const nuEmit = nuObs / g0
        const intensity = surface!.emitter.specificIntensity(r, nuEmit)
        if (!(intensity >= 0 && Number.isFinite(intensity))) throw new RangeError(`integrateTransfer: surface intensity of ray ${r} must be finite and ≥ 0`)
        invariant += transmittance * intensity / nuEmit ** 3
      }
      out[r * nf + f] = observedFromInvariant(invariant, nuObs)
      if (opticalDepth) opticalDepth[r * nf + f] = depth
    }
  }
  return {rays: rayCount, frequencies: nf, truncated}
}
