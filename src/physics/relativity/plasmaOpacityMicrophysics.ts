// Microphysical frequency-dependent accretion plasma processes (Capabilities 2, 3, and 4):
//   - Capability 2: Thermal free-free Gaunt factor, absorption, LTE emission, and bolometric cooling
//   - Capability 3: Defensible hydrogenic bound-free photoionization (Stobbe 1s + Kramers n >= 2)
//   - Capability 4: Thomson and Klein-Nishina electron scattering (total, differential, transport, thermal factor)
//
// Reuses FREE_FREE_COEFFICIENT_SI / freeFreeAbsorption from transferMedia.ts and gaussKronrod15 / integrateAdaptive
// from transferQuadrature.ts to avoid duplication.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import {FREE_FREE_COEFFICIENT_SI, freeFreeAbsorption} from './transferMedia'
import {gaussKronrod15, integrateAdaptive} from './transferQuadrature'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  BOHR_RADIUS_M,
  CLASSICAL_ELECTRON_RADIUS_M,
  ELECTRON_MASS_KG,
  ELECTRON_REST_ENERGY_J,
  EULER_MASCHERONI,
  FINE_STRUCTURE_CONSTANT,
  HELIUM_II_IONIZATION_ENERGY_J,
  HYDROGEN_IONIZATION_ENERGY_J,
  RYDBERG_ENERGY_J,
  THOMSON_CROSS_SECTION_M2,
  type BoundFreeOptions,
  type FreeFreeGauntModel,
  type PlasmaState,
  type ScatteringModel,
} from './plasmaOpacityTypes'

const TWO_H_OVER_C2 = (2 * PLANCK_CONSTANT_JS) / (SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
const SQRT3_OVER_PI = Math.sqrt(3) / Math.PI
/** Kramers threshold cross-section scale (64π / 3√3) α a_0², m². */
const KRAMERS_BF_SCALE_M2 = ((64 * Math.PI) / (3 * Math.sqrt(3))) * FINE_STRUCTURE_CONSTANT * BOHR_RADIUS_M ** 2
/** Stobbe 1s exact cross-section prefactor (512π² / 3) α a_0², m². */
const STOBBE_1S_SCALE_M2 = ((512 * Math.PI * Math.PI) / 3) * FINE_STRUCTURE_CONSTANT * BOHR_RADIUS_M ** 2

// ───────────────────────── Special function helper: exp(x) * K_0(x) ─────────────────────────

/**
 * Scaled modified Bessel function e^x K_0(x) for x > 0 to near machine precision (~1e-14).
 * Uses DLMF 10.25.2 / 10.31.2 power series for x <= 2 and the smooth positive integral
 * e^x K_0(x) = sqrt(2/x) ∫_0^∞ exp(-w^2) / sqrt(1 + w^2 / (2x)) dw for x > 2.
 */
export function scaledBesselK0(x: number): number {
  assertPositiveFinite(x, 'x')
  if (x <= 2) {
    const z = 0.25 * x * x
    let i0 = 1
    let sumH = 0
    let term = 1
    let harmonic = 0
    for (let k = 1; k <= 32; k++) {
      term *= z / (k * k)
      harmonic += 1 / k
      i0 += term
      sumH += term * harmonic
      if (term <= Number.EPSILON * i0) break
    }
    const k0 = -(Math.log(0.5 * x) + EULER_MASCHERONI) * i0 + sumH
    return Math.exp(x) * k0
  }
  const inv2x = 0.5 / x
  const integrand = (w: number) => Math.exp(-w * w) / Math.sqrt(1 + w * w * inv2x)
  // exp(-6.4^2) ~ 1.6e-18; two 15-point Kronrod panels resolve the analytic integrand to < 1e-14.
  const val = gaussKronrod15(integrand, 0, 3.2).value + gaussKronrod15(integrand, 3.2, 6.4).value
  return Math.sqrt(2 / x) * val
}

// ───────────────────────── Capability 2: Thermal Free-Free Opacity & Emission ─────────────────────────

/**
 * Capability 2a: Velocity-averaged thermal free-free Gaunt factor ḡ_ff(ν, T, Z).
 *
 * Models & sources:
 * - `'born'` (default): Exact non-relativistic Born approximation ḡ_ff = (√3/π) e^{u/2} K_0(u/2),
 *   u = hν/(k_B T) (Greene 1959, ApJ 130, 693; Rybicki & Lightman 1979 §5.2). Valid for k_B T ≫ Z² Ry
 *   (T ≫ 1.58×10⁵ Z² K) and k_B T ≪ m_e c².
 * - `'elwert-born'`: Maxwellian-averaged Born differential Gaunt factor multiplied by the Elwert (1939)
 *   Coulomb factor (Elwert 1939, Ann. Phys. 426, 178; Itoh et al. 2000, ApJS 128, 125). Accurately captures
 *   the Coulomb enhancement for u ≳ 1 across all γ² = Z² Ry/(k_B T); omits the classical low-frequency
 *   minimum-impact-parameter reduction at u ≪ 1, γ ≫ 1.
 * - `'classical-radio'`: Low-frequency classical-to-Born Coulomb logarithm
 *   (√3/π) [ln(4/u) − γ_E − ½ ln(1 + e^{3γ_E} γ²)], smoothly bounded below by 1 (Oster 1961, Rev. Mod. Phys.
 *   33, 525; Brussaard & van de Hulst 1962; Rybicki & Lightman 1979 eq. 5.19a). Valid for u ≪ 1.
 * - `'kramers'`: Constant ḡ_ff = 1 (Kramers 1923 benchmark).
 */
export function freeFreeGauntFactor(
  nuHz: number,
  temperatureK: number,
  ionCharge = 1,
  model: FreeFreeGauntModel | number = 'born',
): number {
  assertPositiveFinite(nuHz, 'nuHz')
  assertPositiveFinite(temperatureK, 'temperatureK')
  assertPositiveFinite(ionCharge, 'ionCharge')
  if (typeof model === 'number') {
    assertPositiveFinite(model, 'gauntFactor')
    return model
  }
  if (model === 'kramers') return 1

  const u = (PLANCK_CONSTANT_JS * nuHz) / (BOLTZMANN_CONSTANT_JK * temperatureK)
  if (model === 'born') {
    return SQRT3_OVER_PI * scaledBesselK0(0.5 * u)
  }

  const gamma2 = (ionCharge * ionCharge * RYDBERG_ENERGY_J) / (BOLTZMANN_CONSTANT_JK * temperatureK)
  const gamma = Math.sqrt(gamma2)

  if (model === 'classical-radio') {
    const logArg = Math.log(4 / u) - EULER_MASCHERONI - 0.5 * Math.log1p(Math.exp(3 * EULER_MASCHERONI) * gamma2)
    return Math.max(1, SQRT3_OVER_PI * logArg)
  }

  if (model === 'elwert-born') {
    if (gamma < 1e-6) return SQRT3_OVER_PI * scaledBesselK0(0.5 * u)
    const twoPiGamma = 2 * Math.PI * gamma
    const invSqrtU = 1 / Math.sqrt(u)
    const integrand = (w: number): number => {
      if (w <= 0) return 0
      const r = Math.hypot(w, Math.sqrt(u))
      const aNum = twoPiGamma / r
      const aDen = twoPiGamma / w
      const num = aNum > 50 ? 1 : -Math.expm1(-aNum)
      const den = aDen > 50 ? 1 : -Math.expm1(-aDen)
      return Math.exp(-w * w) * r * Math.asinh(w * invSqrtU) * (num / den)
    }
    const integral =
      integrateAdaptive(integrand, 0, 2.5, {relTol: 1e-11}).value +
      gaussKronrod15(integrand, 2.5, 6.4).value
    return 4 * SQRT3_OVER_PI * integral
  }

  throw new RangeError(`Unknown freeFreeGauntFactor model: ${String(model)}`)
}

export interface FreeFreeResult {
  /** Linear absorption coefficient α_{ν,ff} (stimulated emission included), m⁻¹. */
  readonly absorptionM1: number
  /** Mass absorption opacity κ_{ν,ff} = α_{ν,ff} / ρ, m² kg⁻¹. */
  readonly massOpacityM2Kg: number
  /** Thermal LTE emissivity j_{ν,ff} = α_{ν,ff} B_ν(T), W m⁻³ Hz⁻¹ sr⁻¹. */
  readonly emissivityWm3HzSr: number
  /** Effective Z²-weighted Gaunt factor across all charged ion species. */
  readonly effectiveGauntFactor: number
}

/**
 * Capability 2b: Multi-species thermal free-free absorption α_{ν,ff} [m⁻¹], mass opacity κ_{ν,ff} [m² kg⁻¹],
 * and Kirchhoff LTE emissivity j_{ν,ff} [W m⁻³ Hz⁻¹ sr⁻¹] for a `PlasmaState`.
 *
 * Reuses `freeFreeAbsorption` and `FREE_FREE_COEFFICIENT_SI` from `transferMedia.ts` (Rybicki & Lightman
 * eq. 5.19b). Uses the exact cancellation j_{ν,ff} = (2h/c²) C_ff Σ_i (ḡ_ff Z_i² n_e n_i) T^{-1/2} e^{-hν/kT}
 * so Kirchhoff's law j_ν = α_ν B_ν(T) holds to machine precision without Wien-tail overflow/underflow.
 *
 * Validity: non-degenerate, non-relativistic Maxwellian plasma (k_B T ≪ m_e c²).
 */
export function freeFreeThermal(
  nuHz: number,
  state: PlasmaState,
  gauntModel: FreeFreeGauntModel | number = 'born',
): FreeFreeResult {
  assertPositiveFinite(nuHz, 'nuHz')
  const ne = state.electronDensityM3
  const T = state.temperatureK
  if (ne === 0 || state.chargedIons.length === 0) {
    return {absorptionM1: 0, massOpacityM2Kg: 0, emissivityWm3HzSr: 0, effectiveGauntFactor: 0}
  }

  let alpha = 0
  let weightedGaunt = 0
  let z2Sum = 0
  for (const ion of state.chargedIons) {
    if (ion.densityM3 <= 0) continue
    const g = freeFreeGauntFactor(nuHz, T, ion.charge, gauntModel)
    alpha += freeFreeAbsorption(nuHz, T, ne, ion.densityM3, ion.charge, g)
    const w = ion.densityM3 * ion.charge * ion.charge
    weightedGaunt += g * w
    z2Sum += w
  }

  const x = (PLANCK_CONSTANT_JS * nuHz) / (BOLTZMANN_CONSTANT_JK * T)
  const expNegX = x > 745 ? 0 : Math.exp(-x)
  const emissivityWm3HzSr =
    TWO_H_OVER_C2 * FREE_FREE_COEFFICIENT_SI * ne * weightedGaunt * expNegX / Math.sqrt(T)

  return {
    absorptionM1: alpha,
    massOpacityM2Kg: alpha / state.rhoKgM3,
    emissivityWm3HzSr,
    effectiveGauntFactor: z2Sum > 0 ? weightedGaunt / z2Sum : 0,
  }
}

/**
 * Capability 2c: Bolometric thermal bremsstrahlung volume cooling rate ε_ff = 4π ∫_0^∞ j_{ν,ff} dν [W m⁻³].
 *
 * When `gauntModel` is `'kramers'` or a positive constant ḡ_B, returns the exact closed form
 * ε_ff = (8π k_B / c²) C_ff ḡ_B n_e (Σ_i n_i Z_i²) T^{1/2} (Rybicki & Lightman 1979 eq. 5.15b:
 * ≈ 1.425×10⁻⁴⁰ ḡ_B n_e (Σ n_i Z_i²) T^{1/2} W m⁻³). For frequency-dependent Gaunt models (`'born'`,
 * `'elwert-born'`), integrates ∫_0^∞ ḡ_ff(u, T, Z_i) e^{-u} du adaptively to get the exact frequency-averaged
 * bolometric Gaunt factor ḡ_B(T, Z_i) for each ion species.
 */
export function freeFreeBolometricCoolingWm3(
  state: PlasmaState,
  gauntModel: FreeFreeGauntModel | number = 'born',
): { readonly coolingRateWm3: number; readonly bolometricGauntFactor: number } {
  const ne = state.electronDensityM3
  const T = state.temperatureK
  if (ne === 0 || state.chargedIons.length === 0) {
    return {coolingRateWm3: 0, bolometricGauntFactor: 0}
  }
  const bolometricPrefactor =
    (8 * Math.PI * BOLTZMANN_CONSTANT_JK / (SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)) *
    FREE_FREE_COEFFICIENT_SI *
    ne *
    Math.sqrt(T)

  if (gauntModel === 'kramers' || typeof gauntModel === 'number') {
    const gB = gauntModel === 'kramers' ? 1 : gauntModel
    assertPositiveFinite(gB, 'gauntFactor')
    return {
      coolingRateWm3: bolometricPrefactor * gB * state.effectiveZ2DensityM3,
      bolometricGauntFactor: gB,
    }
  }

  // Exact frequency-averaged bolometric Gaunt factor ḡ_B(T, Z) = ∫_0^∞ ḡ_ff(u, T, Z) e^{-u} du.
  // For 'born': ḡ_B = (√3/π) ∫_0^∞ e^{-u/2} K_0(u/2) du = (2√3/π) * 1 = 2√3/π ≈ 1.10265779084!
  if (gauntModel === 'born') {
    const gB = 2 * SQRT3_OVER_PI
    return {
      coolingRateWm3: bolometricPrefactor * gB * state.effectiveZ2DensityM3,
      bolometricGauntFactor: gB,
    }
  }

  const kTOverH = (BOLTZMANN_CONSTANT_JK * T) / PLANCK_CONSTANT_JS
  let weightedG = 0
  let z2Sum = 0
  for (const ion of state.chargedIons) {
    if (ion.densityM3 <= 0) continue
    const f = (u: number) => freeFreeGauntFactor(u * kTOverH, T, ion.charge, gauntModel) * Math.exp(-u)
    const gB =
      integrateAdaptive(f, 0, 1, {relTol: 1e-9}).value +
      integrateAdaptive(f, 1, 12, {relTol: 1e-9}).value +
      integrateAdaptive(f, 12, 40, {relTol: 1e-9}).value
    const w = ion.densityM3 * ion.charge * ion.charge
    weightedG += gB * w
    z2Sum += w
  }
  const bolometricGauntFactor = z2Sum > 0 ? weightedG / z2Sum : 0
  return {
    coolingRateWm3: bolometricPrefactor * weightedG,
    bolometricGauntFactor,
  }
}

// ───────────────────────── Capability 3: Defensible Bound-Free Photoionization ─────────────────────────

/** Ground-state (n = 1) ionization energy for a hydrogenic ion of nuclear charge Z, J. */
export function hydrogenicIonizationEnergyJ(atomicNumber: number): number {
  if (!(Number.isInteger(atomicNumber) && atomicNumber >= 1)) {
    throw new RangeError(`atomicNumber must be a positive integer (got ${atomicNumber})`)
  }
  if (atomicNumber === 1) return HYDROGEN_IONIZATION_ENERGY_J
  if (atomicNumber === 2) return HELIUM_II_IONIZATION_ENERGY_J
  return atomicNumber * atomicNumber * RYDBERG_ENERGY_J
}

/**
 * Capability 3a: Photoionization threshold frequency ν_{Z,n} = I_{Z,1} / (h n²) [Hz]
 * for a hydrogenic ion of nuclear charge Z in principal quantum level n ≥ 1.
 */
export function hydrogenicThresholdHz(atomicNumber: number, principalQuantumNumber: number): number {
  if (!(Number.isInteger(principalQuantumNumber) && principalQuantumNumber >= 1)) {
    throw new RangeError(`principalQuantumNumber must be a positive integer (got ${principalQuantumNumber})`)
  }
  return hydrogenicIonizationEnergyJ(atomicNumber) / (PLANCK_CONSTANT_JS * principalQuantumNumber * principalQuantumNumber)
}

/**
 * Capability 3b: Photoionization cross-section σ_bf(Z, n, ν) [m²] for a hydrogenic ion.
 *
 * - For n = 1 with `exactGroundStateStobbe = true` (default): exact non-relativistic quantum-mechanical
 *   Stobbe (1930) / Bethe & Salpeter (1957, §71 eq. 71.7) 1s cross-section:
 *   σ_{1s}(ν) = (512 π² / 3) (α a_0² / Z²) (ν_1/ν)^4 exp(−4 η arccot η) / (1 − exp(−2π η)),
 *   η = √(ν_1 / (ν − ν_1)). Reproduces σ_{1s}(ν_1) = 6.304 Mb / Z² at threshold and the Born ν^{-7/2}
 *   tail at hν ≫ Z² Ry.
 * - For n ≥ 2 (or `exactGroundStateStobbe = false`): exact Kramers (1923) formula with g_bf = 1:
 *   σ_K(Z, n, ν) = (64 π / 3√3) (α a_0² / Z²) n (ν_{Z,n}/ν)^3 (Rybicki & Lightman 1979 §10.5).
 * Returns 0 for ν < ν_{Z,n}.
 *
 * Validity: non-relativistic dipole approximation (hν ≪ m_e c²; relativistic K-shell corrections enter
 * for high-Z ions when (Z α)² is non-negligible or hν ≳ 0.1 m_e c²).
 */
export function hydrogenicPhotoionizationCrossSectionM2(
  atomicNumber: number,
  principalQuantumNumber: number,
  nuHz: number,
  exactGroundStateStobbe = true,
): number {
  assertPositiveFinite(nuHz, 'nuHz')
  const nuEdge = hydrogenicThresholdHz(atomicNumber, principalQuantumNumber)
  if (nuHz < nuEdge) return 0

  const z2 = atomicNumber * atomicNumber
  const ratio = nuEdge / nuHz

  if (principalQuantumNumber === 1 && exactGroundStateStobbe) {
    const excess = nuHz / nuEdge - 1
    let stobbeFactor: number
    if (excess <= 0) {
      stobbeFactor = Math.exp(-4)
    } else {
      const t = Math.sqrt(excess) // t = 1 / η
      const etaArccot = t < 1e-4
        ? 1 - (t * t) / 3 + (t ** 4) / 5 - (t ** 6) / 7
        : Math.atan(t) / t
      const twoPiEta = (2 * Math.PI) / t
      const denom = twoPiEta > 50 ? 1 : -Math.expm1(-twoPiEta)
      stobbeFactor = Math.exp(-4 * etaArccot) / denom
    }
    return (STOBBE_1S_SCALE_M2 / z2) * ratio ** 4 * stobbeFactor
  }

  return (KRAMERS_BF_SCALE_M2 / z2) * principalQuantumNumber * ratio ** 3
}

/** Resolve bound-free species & level populations for a PlasmaState + BoundFreeOptions. */
interface ActiveHydrogenicSpecies {
  readonly atomicNumber: number
  readonly densityM3: number
  readonly maxN: number
}

function resolveHydrogenicBoundSpecies(state: PlasmaState, options?: BoundFreeOptions): ActiveHydrogenicSpecies[] {
  if (options?.enabled === false) return []
  const maxN = options?.maxPrincipalQuantumNumber ?? 10
  if (!(Number.isInteger(maxN) && maxN >= 1 && maxN <= 30)) {
    throw new RangeError(`maxPrincipalQuantumNumber must be an integer in [1, 30] (got ${maxN})`)
  }
  const list: ActiveHydrogenicSpecies[] = []
  if (state.hydrogenNeutralM3 > 0) {
    list.push({atomicNumber: 1, densityM3: state.hydrogenNeutralM3, maxN})
  }
  if (state.heliumSingleIonM3 > 0) {
    list.push({atomicNumber: 2, densityM3: state.heliumSingleIonM3, maxN})
  }
  if (options?.hydrogenicMetals) {
    const T = state.temperatureK
    const prefactor =
      ((2 * Math.PI * ELECTRON_MASS_KG * BOLTZMANN_CONSTANT_JK * T) / (PLANCK_CONSTANT_JS * PLANCK_CONSTANT_JS)) ** 1.5
    for (const spec of options.hydrogenicMetals) {
      if (!(Number.isInteger(spec.atomicNumber) && spec.atomicNumber >= 3)) {
        throw new RangeError(`hydrogenicMetals.atomicNumber must be an integer >= 3 (got ${spec.atomicNumber})`)
      }
      let boundDensity: number
      if (spec.boundIonDensityM3 !== undefined) {
        assertNonNegativeFinite(spec.boundIonDensityM3, 'boundIonDensityM3')
        boundDensity = spec.boundIonDensityM3
      } else {
        const abund = spec.abundanceByNumber ?? 0
        assertNonNegativeFinite(abund, 'abundanceByNumber')
        const nTotal = abund * state.hydrogenTotalM3
        if (nTotal === 0 || state.electronDensityM3 === 0) {
          boundDensity = 0
        } else {
          // Two-stage bare / H-like Saha balance: n_bare * n_e / n_Hlike = (g_bare/g_Hlike) * 2 * (2π m_e kT / h²)^{3/2} e^{-I_Z / kT}
          // with g_bare = 1, g_Hlike = 2 ⇒ statistical factor = 1.
          const ionJ = hydrogenicIonizationEnergyJ(spec.atomicNumber)
          const logK = Math.log(prefactor) - ionJ / (BOLTZMANN_CONSTANT_JK * T)
          const d = logK - Math.log(state.electronDensityM3)
          const fHlike = d > 40 ? Math.exp(-d) : d < -40 ? 1 : 1 / (1 + Math.exp(d))
          boundDensity = nTotal * fHlike
        }
      }
      if (boundDensity > 0) {
        list.push({atomicNumber: spec.atomicNumber, densityM3: boundDensity, maxN: Math.min(maxN, 4)})
      }
    }
  }
  return list
}

/**
 * Capability 3c: Collect sorted, unique active bound-free photoionization edge frequencies [Hz]
 * inside `(lowerHz, upperHz)` so quadrature routines split panels cleanly at jump discontinuities.
 */
export function boundFreeThresholdsHz(
  state: PlasmaState,
  options?: BoundFreeOptions,
  lowerHz = 0,
  upperHz = Infinity,
): number[] {
  if (options?.enabled === false) return []
  const edges: number[] = []
  const species = resolveHydrogenicBoundSpecies(state, options)
  for (const sp of species) {
    for (let n = 1; n <= sp.maxN; n++) {
      const nu = hydrogenicThresholdHz(sp.atomicNumber, n)
      if (nu > lowerHz && nu < upperHz) edges.push(nu)
    }
  }
  if (options?.customEdges) {
    for (const edge of options.customEdges) {
      assertPositiveFinite(edge.thresholdHz, 'customEdge.thresholdHz')
      if (edge.absorberDensityM3 > 0 && edge.thresholdHz > lowerHz && edge.thresholdHz < upperHz) {
        edges.push(edge.thresholdHz)
      }
    }
  }
  edges.sort((a, b) => a - b)
  const unique: number[] = []
  for (const nu of edges) {
    if (unique.length === 0 || nu > unique[unique.length - 1]! * (1 + 1e-12)) unique.push(nu)
  }
  return unique
}

export interface BoundFreeResult {
  /** Linear bound-free absorption coefficient α_{ν,bf} (stimulated emission subtracted), m⁻¹. */
  readonly absorptionM1: number
  /** Mass bound-free opacity κ_{ν,bf} = α_{ν,bf} / ρ, m² kg⁻¹. */
  readonly massOpacityM2Kg: number
  /** Thermal LTE recombination emissivity j_{ν,bf} = α_{ν,bf} B_ν(T), W m⁻³ Hz⁻¹ sr⁻¹. */
  readonly emissivityWm3HzSr: number
}

/**
 * Capability 3d: LTE bound-free photoionization opacity α_{ν,bf} [m⁻¹] and thermal recombination
 * emissivity j_{ν,bf} [W m⁻³ Hz⁻¹ sr⁻¹] for H I, He II, optional H-like K-shell metals, and optional
 * caller-supplied edges.
 *
 * Uses Boltzmann LTE level populations n_{Z,n} = n_Z (2n² / U(T)) exp(−ΔE_n / k_B T) truncated at
 * `maxPrincipalQuantumNumber`, exact Stobbe 1s cross-section (default), Kramers n ≥ 2 cross-sections,
 * and the stimulated emission factor (1 − exp(−hν / k_B T)).
 *
 * Honest scope limit: multi-electron neutral He I and L/M-shell metal photoionization are not built in
 * (supply `customEdges` if desired); bound-bound line opacity is excluded.
 */
export function boundFreeThermal(
  nuHz: number,
  state: PlasmaState,
  options?: BoundFreeOptions,
): BoundFreeResult {
  assertPositiveFinite(nuHz, 'nuHz')
  if (options?.enabled === false) {
    return {absorptionM1: 0, massOpacityM2Kg: 0, emissivityWm3HzSr: 0}
  }
  const T = state.temperatureK
  const kT = BOLTZMANN_CONSTANT_JK * T
  const exactStobbe = options?.exactGroundStateStobbe ?? true
  const species = resolveHydrogenicBoundSpecies(state, options)

  let rawAlpha = 0 // sum of n_{s,n} * sigma_{s,n}(nu) before stimulated-emission factor
  for (const sp of species) {
    const ionJ = hydrogenicIonizationEnergyJ(sp.atomicNumber)
    // Partition function U(T) = Σ_{n=1}^{maxN} 2 n² exp(-ΔE_n / kT)
    let U = 0
    const weights = new Float64Array(sp.maxN)
    for (let n = 1; n <= sp.maxN; n++) {
      const dE = ionJ * (1 - 1 / (n * n))
      const expo = dE / kT
      const w = expo > 745 ? 0 : 2 * n * n * Math.exp(-expo)
      weights[n - 1] = w
      U += w
    }
    if (U <= 0) continue
    for (let n = 1; n <= sp.maxN; n++) {
      const w = weights[n - 1]!
      if (w === 0) continue
      const sigma = hydrogenicPhotoionizationCrossSectionM2(sp.atomicNumber, n, nuHz, exactStobbe)
      if (sigma > 0) {
        rawAlpha += sp.densityM3 * (w / U) * sigma
      }
    }
  }

  if (options?.customEdges) {
    for (const edge of options.customEdges) {
      assertPositiveFinite(edge.thresholdHz, 'customEdge.thresholdHz')
      assertPositiveFinite(edge.thresholdCrossSectionM2, 'customEdge.thresholdCrossSectionM2')
      assertNonNegativeFinite(edge.absorberDensityM3, 'customEdge.absorberDensityM3')
      const index = edge.powerLawIndex ?? 3
      assertNonNegativeFinite(index, 'customEdge.powerLawIndex')
      if (edge.absorberDensityM3 > 0 && nuHz >= edge.thresholdHz) {
        rawAlpha += edge.absorberDensityM3 * edge.thresholdCrossSectionM2 * (edge.thresholdHz / nuHz) ** index
      }
    }
  }

  if (rawAlpha === 0) {
    return {absorptionM1: 0, massOpacityM2Kg: 0, emissivityWm3HzSr: 0}
  }

  const x = (PLANCK_CONSTANT_JS * nuHz) / kT
  const stimulated = x > 50 ? 1 : -Math.expm1(-x)
  const absorptionM1 = rawAlpha * stimulated
  // Exact Kirchhoff j_ν = α_ν B_ν(T) = rawAlpha * (2 h ν³ / c²) e^{-x}, overflow-safe in Wien tail
  const emissivityWm3HzSr =
    x > 700
      ? rawAlpha * TWO_H_OVER_C2 * Math.exp(3 * Math.log(nuHz) - x)
      : rawAlpha * TWO_H_OVER_C2 * nuHz ** 3 * Math.exp(-x)

  return {
    absorptionM1,
    massOpacityM2Kg: absorptionM1 / state.rhoKgM3,
    emissivityWm3HzSr,
  }
}

// ───────────────────────── Capability 4: Thomson & Klein-Nishina Electron Scattering ─────────────────────────

/** Exact Thomson cross-section σ_T = (8π/3) r_e², m². */
export function thomsonCrossSectionM2(): number {
  return THOMSON_CROSS_SECTION_M2
}

/**
 * Capability 4a: Dimensionless Klein-Nishina cross-section ratio σ_KN(x) / σ_T for x = hν / (m_e c²) ≥ 0
 * (Klein & Nishina 1929; Rybicki & Lightman 1979 eq. 7.5).
 *
 * Uses the exact alternating power series for x ≤ 0.05 to eliminate O(x^{-3}) catastrophic cancellation
 * and the exact closed-form expression for x > 0.05. Accurate to ~1e-14 across all x ∈ [0, ∞).
 */
export function kleinNishinaFactor(photonEnergyOverMec2: number): number {
  assertNonNegativeFinite(photonEnergyOverMec2, 'photonEnergyOverMec2')
  const x = photonEnergyOverMec2
  if (x === 0) return 1
  if (x <= 0.05) {
    const t = 2 * x
    let sum = 1
    let pow = 1
    for (let m = 1; m <= 32; m++) {
      pow *= -t
      const cm = 0.75 * ((4 * (m + 1)) / (m + 3) - (2 * m) / (m + 2) + 1 / (m + 1) + 0.5 * m - 1)
      const term = cm * pow
      sum += term
      if (Math.abs(term) <= Number.EPSILON * Math.abs(sum)) break
    }
    return sum
  }
  const onePlus2x = 1 + 2 * x
  const ln1p2x = Math.log1p(2 * x)
  const term1 = ((1 + x) / (x * x * x)) * ((2 * x * (1 + x)) / onePlus2x - ln1p2x)
  const term2 = ln1p2x / (2 * x)
  const term3 = (1 + 3 * x) / (onePlus2x * onePlus2x)
  return 0.75 * (term1 + term2 - term3)
}

/** Capability 4b: Klein-Nishina total electron scattering cross-section σ_KN(ν) [m²] at photon frequency ν [Hz]. */
export function kleinNishinaCrossSectionM2(nuHz: number): number {
  assertNonNegativeFinite(nuHz, 'nuHz')
  const x = (PLANCK_CONSTANT_JS * nuHz) / ELECTRON_REST_ENERGY_J
  return THOMSON_CROSS_SECTION_M2 * kleinNishinaFactor(x)
}

/**
 * Capability 4c: Unpolarized Klein-Nishina differential scattering cross-section dσ_KN / dΩ [m² sr⁻¹]
 * for a photon of rest-frame frequency ν [Hz] scattered through angle cosine μ = cos θ ∈ [−1, 1]
 * (Rybicki & Lightman 1979 eq. 7.4). Reduces to (r_e² / 2)(1 + μ²) at ν → 0 (Thomson).
 */
export function kleinNishinaDifferentialM2Sr(nuHz: number, cosTheta: number): number {
  assertNonNegativeFinite(nuHz, 'nuHz')
  if (!(Number.isFinite(cosTheta) && cosTheta >= -1 && cosTheta <= 1)) {
    throw new RangeError(`cosTheta must be in [-1, 1] (got ${cosTheta})`)
  }
  const x = (PLANCK_CONSTANT_JS * nuHz) / ELECTRON_REST_ENERGY_J
  const oneMinusMu = 1 - cosTheta
  const ratio = 1 / (1 + x * oneMinusMu) // ν' / ν
  const invRatio = 1 + x * oneMinusMu
  const sin2 = oneMinusMu * (1 + cosTheta)
  return 0.5 * CLASSICAL_ELECTRON_RADIUS_M ** 2 * ratio * ratio * (ratio + invRatio - sin2)
}

/**
 * Capability 4d: Klein-Nishina momentum-transfer (transport) cross-section
 * σ_{KN,tr}(ν) = ∫ (1 − cos θ) (dσ_KN / dΩ) dΩ [m²].
 *
 * Governs radiative force and diffusion momentum exchange in the electron rest frame. Equals σ_T as ν → 0,
 * behaves as σ_T (1 − (14/5) x + O(x²)) for small x = hν / (m_e c²), and falls below σ_KN(ν) at x > 0
 * due to forward-peaked scattering.
 */
export function kleinNishinaTransportCrossSectionM2(nuHz: number): number {
  assertNonNegativeFinite(nuHz, 'nuHz')
  const x = (PLANCK_CONSTANT_JS * nuHz) / ELECTRON_REST_ENERGY_J
  if (x === 0) return THOMSON_CROSS_SECTION_M2
  const re2 = CLASSICAL_ELECTRON_RADIUS_M * CLASSICAL_ELECTRON_RADIUS_M
  if (x <= 1e-4) {
    // Smooth integrand in μ ∈ [-1, 1]
    const f = (mu: number): number => {
      const om = 1 - mu
      const r = 1 / (1 + x * om)
      const sin2 = om * (1 + mu)
      return om * r * r * (r + 1 + x * om - sin2)
    }
    return Math.PI * re2 * gaussKronrod15(f, -1, 1).value
  }
  // Substitute t = ln(1 + x(1 - μ)) ∈ [0, ln(1 + 2x)] to resolve the forward peak cleanly for any x up to 10^8.
  const tMax = Math.log1p(2 * x)
  const f = (t: number): number => {
    const expm1t = Math.expm1(t)
    const om = expm1t / x // 1 - μ
    const sin2 = om * (2 - om)
    const emt = Math.exp(-t)
    // dμ = -(e^t / x) dt, ratio = e^{-t}, ratio² * e^t = e^{-t}
    return (om / x) * emt * (emt + Math.exp(t) - sin2)
  }
  return Math.PI * re2 * integrateAdaptive(f, 0, tMax, {relTol: 1e-13}).value
}

export interface ElectronScatteringResult {
  /** Microscopic scattering cross-section per free electron, m². */
  readonly crossSectionM2: number
  /** Dimensionless ratio σ(ν) / σ_T. */
  readonly thomsonRatio: number
  /** Linear scattering opacity α_{ν,s} = n_e σ(ν), m⁻¹. */
  readonly scatteringM1: number
  /** Mass scattering opacity κ_{ν,s} = α_{ν,s} / ρ, m² kg⁻¹. */
  readonly massOpacityM2Kg: number
}

/**
 * Capability 4e: Electron scattering linear opacity α_{ν,s} = n_e σ(ν) [m⁻¹] and mass opacity [m² kg⁻¹]
 * for a `PlasmaState` under `'klein-nishina'`, `'klein-nishina-transport'`, or `'thomson'`.
 *
 * Validity: cold-electron rest-frame cross-section (thermal electron recoil/Doppler broadening enters at
 * Θ_e = k_B T / (m_e c²) ≳ 0.05; see `thermalRosselandScatteringFactor` for the relativistic thermal
 * Rosseland approximation).
 */
export function electronScatteringOpacity(
  nuHz: number,
  state: PlasmaState,
  model: ScatteringModel = 'klein-nishina',
): ElectronScatteringResult {
  assertNonNegativeFinite(nuHz, 'nuHz')
  let crossSectionM2: number
  if (model === 'thomson') {
    crossSectionM2 = THOMSON_CROSS_SECTION_M2
  } else if (model === 'klein-nishina') {
    crossSectionM2 = kleinNishinaCrossSectionM2(nuHz)
  } else if (model === 'klein-nishina-transport') {
    crossSectionM2 = kleinNishinaTransportCrossSectionM2(nuHz)
  } else {
    throw new RangeError(`Unknown scattering model: ${String(model)}`)
  }
  const scatteringM1 = state.electronDensityM3 * crossSectionM2
  return {
    crossSectionM2,
    thomsonRatio: crossSectionM2 / THOMSON_CROSS_SECTION_M2,
    scatteringM1,
    massOpacityM2Kg: scatteringM1 / state.rhoKgM3,
  }
}

/**
 * Capability 4f: Relativistic Maxwellian-electron Rosseland scattering reduction factor κ_{es,R}(T) / κ_T.
 *
 * Source: Paczyński (1983, ApJ 267, 315, eq. 18), approximating the exact relativistic Compton
 * Rosseland-mean calculations of Buchler & Yueh (1976, ApJ 210, 440):
 *   κ_{es,R}(T) / κ_T ≈ [1 + (T / 4.5×10⁸ K)^{0.86}]^{-1}.
 *
 * Validity: non-degenerate electron gas up to T ≲ 3×10⁹ K (~2% accuracy vs Buchler & Yueh 1976);
 * does not account for e± pair creation or electron degeneracy.
 */
export function thermalRosselandScatteringFactor(temperatureK: number): number {
  assertPositiveFinite(temperatureK, 'temperatureK')
  return 1 / (1 + (temperatureK / 4.5e8) ** 0.86)
}
