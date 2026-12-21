import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, STEFAN_BOLTZMANN_WM2K4} from './transfer'

/** Electron rest mass, kg (CODATA 2022, matching compton.ts / synchrotron.ts). */
export const ELECTRON_MASS_KG = 9.1093837139e-31
/** Thomson scattering cross section, m² (CODATA 2022, matching compton.ts / thinDisk.ts). */
export const THOMSON_CROSS_SECTION_M2 = 6.6524587051e-29
/** Electron rest energy m_e c², J. */
export const ELECTRON_REST_ENERGY_J = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
/** Radiation energy density constant a = 4 σ / c, J m⁻³ K⁻⁴. */
export const RADIATION_CONSTANT_JM3K4 = (4 * STEFAN_BOLTZMANN_WM2K4) / SPEED_OF_LIGHT_MS

export type SpectralRepresentation = 'occupation' | 'intensity' | 'energyDensity' | 'numberDensity'

export type SpectralBoundarySpec =
  | {readonly kind: 'reflecting'}
  | {readonly kind: 'dirichlet'; readonly occupation: number; readonly ghostFrequencyHz?: number}
  | {
      readonly kind: 'thermalBath'
      readonly temperatureK: number
      readonly chemicalPotential?: number
      readonly ghostFrequencyHz?: number
    }
  | {readonly kind: 'outflow'; readonly ghostFrequencyHz?: number}
  | {readonly kind: 'flux'; readonly fluxPerComptonY?: number; readonly photonFluxM3S?: number}

export interface SpectralBoundaryPair {
  readonly lower?: SpectralBoundarySpec
  readonly upper?: SpectralBoundarySpec
}

export interface KompaneetsGrid {
  readonly size: number
  readonly edgesHz: Float64Array
  readonly centersHz: Float64Array
  readonly widthsHz: Float64Array
  /** Exact cell ∫ ν² dν = Δν (ν_L² + ν_L ν_R + ν_R²) / 3, Hz³. */
  readonly volumesHz3: Float64Array
}

export function validatePositiveFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${label} must be finite and > 0 (got ${value})`)
  }
  return value
}

export function validateNonNegativeFinite(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be finite and >= 0 (got ${value})`)
  }
  return value
}

export function validateFrequencyGrid(frequencyEdgesHz: ArrayLike<number>): KompaneetsGrid {
  const edgeCount = frequencyEdgesHz.length
  if (edgeCount < 2) {
    throw new RangeError(`Kompaneets grid requires at least 2 frequency edges (got ${edgeCount})`)
  }
  const size = edgeCount - 1
  const edgesHz = new Float64Array(edgeCount)
  const centersHz = new Float64Array(size)
  const widthsHz = new Float64Array(size)
  const volumesHz3 = new Float64Array(size)

  for (let i = 0; i < edgeCount; i++) {
    const edge = frequencyEdgesHz[i]!
    if (!Number.isFinite(edge) || edge <= 0) {
      throw new RangeError(`Frequency edge[${i}] must be finite and > 0 (got ${edge})`)
    }
    if (i > 0 && !(edge > edgesHz[i - 1]!)) {
      throw new RangeError(`Frequency edges must be strictly increasing at index ${i}`)
    }
    edgesHz[i] = edge
  }

  for (let i = 0; i < size; i++) {
    const left = edgesHz[i]!
    const right = edgesHz[i + 1]!
    const width = right - left
    const center = left + width / 2
    const volume = (width * (left * left + left * right + right * right)) / 3
    if (!(width > 0) || !Number.isFinite(volume) || !(volume > 0)) {
      throw new RangeError(`Kompaneets grid cell ${i} exceeds finite numerical range`)
    }
    widthsHz[i] = width
    centersHz[i] = center
    volumesHz3[i] = volume
  }

  return {size, edgesHz, centersHz, widthsHz, volumesHz3}
}

export function copyNonNegativeSpectrum(values: ArrayLike<number>, expectedSize: number, label: string): Float64Array {
  if (values.length !== expectedSize) {
    throw new RangeError(`${label} length (${values.length}) must match grid bin count (${expectedSize})`)
  }
  const out = new Float64Array(expectedSize)
  for (let i = 0; i < expectedSize; i++) {
    const v = values[i]!
    if (!Number.isFinite(v) || v < 0) {
      throw new RangeError(`${label}[${i}] must be finite and >= 0 (got ${v})`)
    }
    out[i] = v
  }
  return out
}

export function resolveOptionalPerBinArray(
  input: ArrayLike<number> | number | undefined,
  size: number,
  label: string,
): Float64Array {
  const out = new Float64Array(size)
  if (input === undefined) return out
  if (typeof input === 'number') {
    validateNonNegativeFinite(input, label)
    out.fill(input)
    return out
  }
  if (input.length !== size) {
    throw new RangeError(`${label} length (${input.length}) must match grid bin count (${size})`)
  }
  for (let i = 0; i < size; i++) {
    const v = input[i]!
    if (!Number.isFinite(v) || v < 0) {
      throw new RangeError(`${label}[${i}] must be finite and >= 0 (got ${v})`)
    }
    out[i] = v
  }
  return out
}

/** Overflow-safe Bose-Einstein occupation 1 / (exp(z) - 1) for z >= 0. */
export function boseOccupation(z: number): number {
  if (!Number.isFinite(z) || z < 0) {
    throw new RangeError(`Bose-Einstein argument x + mu must be finite and >= 0 (got ${z})`)
  }
  if (z === 0) return Infinity
  if (z > 709) return Math.exp(-z)
  return 1 / Math.expm1(z)
}

/** Photon phase-space factor 8π / c³, s³ m⁻³. */
export const PHASE_SPACE_NUMBER_FACTOR = (8 * Math.PI) / SPEED_OF_LIGHT_MS ** 3
/** Spectral intensity factor 2 h / c², J s m⁻². */
export const TWO_H_OVER_C2 = (2 * PLANCK_CONSTANT_JS) / (SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
/** Spectral energy density factor 8π h / c³, J s⁴ m⁻³. */
export const EIGHT_PI_H_OVER_C3 = PHASE_SPACE_NUMBER_FACTOR * PLANCK_CONSTANT_JS
/** Frequency-to-dimensionless ratio h / k_B, s K. */
export const H_OVER_K = PLANCK_CONSTANT_JS / BOLTZMANN_CONSTANT_JK
/** Physical Kompaneets prefactor (h σ_T) / (m_e c), m³ s⁻¹ * s = m³ (Wait: h [J s] * σ_T [m²] / (m_e [kg] * c [m/s]) = s² m⁴ / kg? Let's check units: [h / (m_e c)] * σ_T = [m] * [m²] = m³; times n_e [m⁻³] * ν⁴ [s⁻⁴] * Δν? Wait: ∂n/∂t [s⁻¹] = [(h σ_T n_e)/(m_e c)] / ν² * ∂/∂ν [ν⁴ ((kT/h) ∂n/∂ν + n + n²)] -> m³ * m⁻³ * s⁻⁴ * s³ = s⁻¹!). */
export const PHYSICAL_KOMPANEETS_FACTOR =
  (PLANCK_CONSTANT_JS * THOMSON_CROSS_SECTION_M2) / (ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS)
