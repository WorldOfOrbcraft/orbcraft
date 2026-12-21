// Physical constants, shared contracts, plasma composition, and Saha H/He ionization equilibrium
// for frequency-dependent accretion plasma opacity and radiative-matter interaction.
//
// All quantities are in SI units (m, kg, s, K, J, W, Hz, sr) unless explicitly marked as code units
// in the geometric-unit adapter. Core has no React, database, or Earth-dataset dependencies.

import {SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, STEFAN_BOLTZMANN_WM2K4} from './transfer'

// ───────────────────────── Physical constants (CODATA 2022 / exact SI 2019) ─────────────────────────

/** Elementary charge e, C (exact SI 2019). */
export const ELEMENTARY_CHARGE_C = 1.602176634e-19
/** Electron rest mass m_e, kg (CODATA 2022; matches compton.ts / synchrotron.ts). */
export const ELECTRON_MASS_KG = 9.1093837139e-31
/** Proton rest mass m_p, kg (CODATA 2022; matches thinDisk.ts). */
export const PROTON_MASS_KG = 1.67262192595e-27
/** Unified atomic mass unit m_u, kg (CODATA 2022). */
export const ATOMIC_MASS_UNIT_KG = 1.66053906892e-27
/** Vacuum electric permittivity ε_0, F m⁻¹ (CODATA 2022; matches synchrotron.ts). */
export const VACUUM_PERMITTIVITY_FM = 8.8541878188e-12
/** Hydrogen atom mass (¹H ≈ m_p + m_e), kg. */
export const HYDROGEN_ATOM_MASS_KG = PROTON_MASS_KG + ELECTRON_MASS_KG
/** Helium-4 atom mass (⁴He), kg (IUPAC/AME2020: 4.002603254 u). */
export const HELIUM_ATOM_MASS_KG = 4.002603254 * ATOMIC_MASS_UNIT_KG

/** Electron rest energy m_e c², J. */
export const ELECTRON_REST_ENERGY_J = ELECTRON_MASS_KG * SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS
/** Classical electron radius r_e = e² / (4π ε_0 m_e c²), m. */
export const CLASSICAL_ELECTRON_RADIUS_M =
  (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
  (4 * Math.PI * VACUUM_PERMITTIVITY_FM * ELECTRON_REST_ENERGY_J)
/** Thomson electron scattering cross-section σ_T = (8π/3) r_e², m². */
export const THOMSON_CROSS_SECTION_M2 = (8 * Math.PI / 3) * CLASSICAL_ELECTRON_RADIUS_M ** 2
/** Fine-structure constant α = e² / (2 ε_0 h c), dimensionless. */
export const FINE_STRUCTURE_CONSTANT =
  (ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
  (2 * VACUUM_PERMITTIVITY_FM * PLANCK_CONSTANT_JS * SPEED_OF_LIGHT_MS)
/** Bohr radius a_0 = ε_0 h² / (π m_e e²), m. */
export const BOHR_RADIUS_M =
  (VACUUM_PERMITTIVITY_FM * PLANCK_CONSTANT_JS * PLANCK_CONSTANT_JS) /
  (Math.PI * ELECTRON_MASS_KG * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C)
/** Infinite-nuclear-mass Rydberg energy Ry = ½ α² m_e c², J (~13.60569312 eV). */
export const RYDBERG_ENERGY_J = 0.5 * ELECTRON_REST_ENERGY_J * FINE_STRUCTURE_CONSTANT ** 2
/** Radiation density constant a_R = 4σ/c, J m⁻³ K⁻⁴. */
export const RADIATION_CONSTANT_JM3K4 = (4 * STEFAN_BOLTZMANN_WM2K4) / SPEED_OF_LIGHT_MS
/** Euler–Mascheroni constant γ_E. */
export const EULER_MASCHERONI = 0.5772156649015328606

// NIST Atomic Spectra Database ionization energies (eV × e → J).
/** H I → H II ionization energy (13.59843449 eV, NIST ASD), J. */
export const HYDROGEN_IONIZATION_ENERGY_J = 13.59843449 * ELEMENTARY_CHARGE_C
/** He I → He II ionization energy (24.58738880 eV, NIST ASD), J. */
export const HELIUM_I_IONIZATION_ENERGY_J = 24.58738880 * ELEMENTARY_CHARGE_C
/** He II → He III ionization energy (54.4177650 eV, NIST ASD), J. */
export const HELIUM_II_IONIZATION_ENERGY_J = 54.4177650 * ELEMENTARY_CHARGE_C

// ───────────────────────── Composition & ionization contracts ─────────────────────────

/** Elemental mass fractions (X, Y, Z) summing to 1, with representative metal properties. */
export interface PlasmaComposition {
  /** Hydrogen mass fraction X ∈ [0, 1]. */
  hydrogenMassFraction: number
  /** Helium mass fraction Y ∈ [0, 1]. */
  heliumMassFraction: number
  /** Metal (Z > 2) mass fraction Z ∈ [0, 1]. Default 1 − X − Y. */
  metalMassFraction?: number
  /** Representative mean atomic mass of metals in u (default 16, oxygen-dominated solar average). */
  metalMeanAtomicMass?: number
  /** Representative fully-ionized charge number of metals (default 8, oxygen-dominated solar average). */
  metalMeanCharge?: number
}

/** Standard solar-like accretion composition (X = 0.70, Y = 0.28, Z = 0.02). */
export const SOLAR_COMPOSITION: Readonly<Required<PlasmaComposition>> = Object.freeze({
  hydrogenMassFraction: 0.7,
  heliumMassFraction: 0.28,
  metalMassFraction: 0.02,
  metalMeanAtomicMass: 16,
  metalMeanCharge: 8,
})

/** Fully pure hydrogen composition (X = 1, Y = 0, Z = 0). */
export const PURE_HYDROGEN_COMPOSITION: Readonly<Required<PlasmaComposition>> = Object.freeze({
  hydrogenMassFraction: 1,
  heliumMassFraction: 0,
  metalMassFraction: 0,
  metalMeanAtomicMass: 16,
  metalMeanCharge: 8,
})

/** Ionization balance model for `plasmaState`.
 *  - `'fully-ionized'`: all H, He, and metals stripped (default for hot accretion disks T ≳ 10⁵ K).
 *  - `'saha'`: coupled H I/H II and He I/He II/He III LTE Saha equilibrium; metals neutral unless
 *    `sahaMetalIonization` is set to `'fully-ionized'`. */
export type IonizationMode = 'fully-ionized' | 'saha'

export interface PlasmaStateOptions {
  /** Mass density ρ, kg m⁻³ (> 0). */
  rhoKgM3: number
  /** Kinetic / radiation LTE temperature T, K (> 0). */
  temperatureK: number
  /** Elemental composition; defaults to `SOLAR_COMPOSITION`. */
  composition?: PlasmaComposition
  /** Ionization balance model; defaults to `'fully-ionized'`. */
  ionization?: IonizationMode
  /** Metal free-electron contribution in `'saha'` mode: `'neutral'` (default, honest omission of multi-shell metal Saha)
   *  or `'fully-ionized'` (useful in hot coronae where H/He Saha is checked alongside stripped metals). */
  sahaMetalIonization?: 'neutral' | 'fully-ionized'
}

/** Ion species entry for multi-species free-free and bound-free sums. */
export interface IonSpeciesDensity {
  readonly label: string
  readonly charge: number
  readonly densityM3: number
}

/** Resolved microscopic plasma state at (ρ, T) in SI units. */
export interface PlasmaState {
  readonly rhoKgM3: number
  readonly temperatureK: number
  readonly composition: Readonly<Required<PlasmaComposition>>
  readonly ionization: IonizationMode
  /** Free electron number density n_e, m⁻³. */
  readonly electronDensityM3: number
  /** Total nuclear (neutral + ionized atom) number density n_nuc, m⁻³. */
  readonly nucleiDensityM3: number
  /** Total charged-ion number density Σ_{Z≥1} n_i, m⁻³. */
  readonly ionDensityM3: number
  /** Total free-particle number density n_e + n_nuc, m⁻³. */
  readonly totalParticleDensityM3: number
  readonly hydrogenTotalM3: number
  readonly hydrogenNeutralM3: number
  readonly hydrogenIonM3: number
  readonly heliumTotalM3: number
  readonly heliumNeutralM3: number
  readonly heliumSingleIonM3: number
  readonly heliumDoubleIonM3: number
  readonly metalTotalM3: number
  readonly metalIonM3: number
  /** Individual charged ion species (for free-free Z² n_i sums). */
  readonly chargedIons: readonly IonSpeciesDensity[]
  /** Σ_i n_i Z_i², m⁻³. */
  readonly effectiveZ2DensityM3: number
  /** Mean molecular weight μ = ρ / (n_tot m_u), dimensionless. */
  readonly meanMolecularWeight: number
  /** Mean molecular weight per free electron μ_e = ρ / (n_e m_u), dimensionless (Infinity if n_e = 0). */
  readonly meanMolecularWeightPerElectron: number
  /** Dimensionless electron temperature Θ_e = k_B T / (m_e c²). */
  readonly electronTheta: number
  /** Classical electron degeneracy parameter n_e λ_th³ / 2 (≪ 1 required for non-degenerate Maxwell-Boltzmann gas). */
  readonly electronDegeneracyRatio: number
  /** Plasma Coulomb coupling parameter Γ = e² / (4π ε_0 a_i k_B T) (≪ 1 required for ideal gas). */
  readonly plasmaCouplingGamma: number
}

// ───────────────────────── Microphysics & mixture options ─────────────────────────

/** Thermal velocity-averaged free-free Gaunt factor model.
 *  - `'born'`: exact non-relativistic Born formula (√3/π) e^{u/2} K_0(u/2), valid for kT ≫ Z² Ry.
 *  - `'elwert-born'`: Maxwellian integral of Born differential Gaunt factor × Elwert (1939) Coulomb factor.
 *  - `'classical-radio'`: Oster (1961) / Rybicki & Lightman eq. 5.19a classical-to-Born low-frequency log, floored at 1.
 *  - `'kramers'`: constant g_ff = 1 (Kramers benchmark). */
export type FreeFreeGauntModel = 'born' | 'elwert-born' | 'classical-radio' | 'kramers'

/** Electron scattering cross-section prescription.
 *  - `'klein-nishina'`: exact Klein-Nishina total cross-section σ_KN(hν / m_e c²) (default).
 *  - `'klein-nishina-transport'`: momentum-transfer cross-section ∫ (1 − cos θ)(dσ_KN/dΩ) dΩ.
 *  - `'thomson'`: frequency-independent Thomson cross-section σ_T. */
export type ScatteringModel = 'klein-nishina' | 'klein-nishina-transport' | 'thomson'

/** Optional hydrogen-like K-shell metal species (exact Stobbe 1s + Kramers n ≥ 2 photoionization). */
export interface HydrogenicMetalSpec {
  readonly label?: string
  /** Nuclear charge Z ≥ 3 (e.g. 6 for C VI, 8 for O VIII, 26 for Fe XXVI). */
  readonly atomicNumber: number
  /** Total elemental number density relative to hydrogen nuclei (n_elem / n_H), or explicit density in m⁻³. */
  readonly abundanceByNumber?: number
  /** Explicit bound H-like ion density in m⁻³ (overrides Saha bare/H-like fraction when provided). */
  readonly boundIonDensityM3?: number
}

/** Optional caller-supplied parameterized photoionization edge (e.g., He I or L-shell metal). */
export interface CustomBoundFreeEdge {
  readonly label?: string
  readonly thresholdHz: number
  /** Photoionization cross-section at threshold, m² (> 0). */
  readonly thresholdCrossSectionM2: number
  /** Power-law frequency falloff index p in σ(ν) = σ_0 (ν/ν_0)^{-p} for ν ≥ ν_0 (default 3). */
  readonly powerLawIndex?: number
  /** Absorber number density, m⁻³ (≥ 0). */
  readonly absorberDensityM3: number
}

export interface BoundFreeOptions {
  /** Include bound-free opacity from H I and He II (requires non-zero neutral/single-ion populations, e.g. `'saha'` mode). Default true. */
  enabled?: boolean
  /** Highest principal quantum number n_max summed for H I and He II (integer in [1, 30], default 10). */
  maxPrincipalQuantumNumber?: number
  /** Use exact Stobbe (1930) / Bethe–Salpeter (1957) quantum cross-section for n = 1 (default true; false uses Kramers g_bf = 1). */
  exactGroundStateStobbe?: boolean
  /** Optional hydrogen-like metal K-shell species (e.g. O VIII, Fe XXVI) using exact Stobbe 1s + Saha H-like/bare balance. */
  hydrogenicMetals?: readonly HydrogenicMetalSpec[]
  /** Optional caller-parameterized bound-free edges (explicitly caller-authored). */
  customEdges?: readonly CustomBoundFreeEdge[]
}

/** Full configuration for the frequency-dependent accretion plasma opacity mixture. */
export interface PlasmaOpacityModelOptions {
  composition?: PlasmaComposition
  ionization?: IonizationMode
  sahaMetalIonization?: 'neutral' | 'fully-ionized'
  /** Include thermal free-free bremsstrahlung absorption & emission (default true). */
  includeFreeFree?: boolean
  /** Free-free Gaunt factor model or positive constant (default `'born'`). */
  freeFreeGaunt?: FreeFreeGauntModel | number
  /** Bound-free photoionization configuration. */
  boundFree?: BoundFreeOptions
  /** Include electron scattering opacity (default true). */
  includeScattering?: boolean
  /** Electron scattering prescription (default `'klein-nishina'`). */
  scatteringModel?: ScatteringModel
  /** Optional extra frequency-dependent true absorption coefficient [m⁻¹] (e.g. synchrotron self-absorption). */
  extraAbsorptionM1?: (nuHz: number, state: PlasmaState) => number
}

export type ValidityLevel = 'valid' | 'caution' | 'out-of-regime'

export interface PlasmaValidityReport {
  readonly level: ValidityLevel
  readonly warnings: readonly string[]
  readonly electronTheta: number
  readonly electronDegeneracyRatio: number
  readonly plasmaCouplingGamma: number
}

// ───────────────────────── Validation & Composition helpers ─────────────────────────

export function assertPositiveFinite(value: number, name: string): void {
  if (!(Number.isFinite(value) && value > 0)) {
    throw new RangeError(`${name} must be finite and > 0 (got ${value})`)
  }
}

export function assertNonNegativeFinite(value: number, name: string): void {
  if (!(Number.isFinite(value) && value >= 0)) {
    throw new RangeError(`${name} must be finite and >= 0 (got ${value})`)
  }
}

/** Validate and normalize elemental mass fractions (X, Y, Z) without mutating caller input. */
export function normalizeComposition(composition?: PlasmaComposition): Readonly<Required<PlasmaComposition>> {
  if (!composition) return SOLAR_COMPOSITION
  const X = composition.hydrogenMassFraction
  const Y = composition.heliumMassFraction
  const Z = composition.metalMassFraction ?? (1 - X - Y)
  const metalMeanAtomicMass = composition.metalMeanAtomicMass ?? 16
  const metalMeanCharge = composition.metalMeanCharge ?? 8
  assertNonNegativeFinite(X, 'hydrogenMassFraction')
  assertNonNegativeFinite(Y, 'heliumMassFraction')
  assertNonNegativeFinite(Z, 'metalMassFraction')
  if (Math.abs(X + Y + Z - 1) > 1e-6) {
    throw new RangeError(`Mass fractions must sum to 1 (got X=${X}, Y=${Y}, Z=${Z}, sum=${X + Y + Z})`)
  }
  assertPositiveFinite(metalMeanAtomicMass, 'metalMeanAtomicMass')
  assertPositiveFinite(metalMeanCharge, 'metalMeanCharge')
  return {
    hydrogenMassFraction: X,
    heliumMassFraction: Y,
    metalMassFraction: Z,
    metalMeanAtomicMass,
    metalMeanCharge,
  }
}

// ───────────────────────── Capability 1: Plasma State & Saha H/He Ionization ─────────────────────────

export interface SahaIonizationResult {
  readonly electronDensityM3: number
  readonly hydrogenNeutralM3: number
  readonly hydrogenIonM3: number
  readonly heliumNeutralM3: number
  readonly heliumSingleIonM3: number
  readonly heliumDoubleIonM3: number
  readonly hydrogenIonizedFraction: number
  readonly heliumNeutralFraction: number
  readonly heliumSingleIonFraction: number
  readonly heliumDoubleIonFraction: number
}

/** Compute log(K_i) safely without overflow/underflow for Saha equilibrium constants. */
function sahaLogK(temperatureK: number, statisticalFactor: number, ionizationEnergyJ: number): number {
  const prefactor = (2 * Math.PI * ELECTRON_MASS_KG * BOLTZMANN_CONSTANT_JK * temperatureK) /
    (PLANCK_CONSTANT_JS * PLANCK_CONSTANT_JS)
  return Math.log(statisticalFactor) + 1.5 * Math.log(prefactor) - ionizationEnergyJ / (BOLTZMANN_CONSTANT_JK * temperatureK)
}

/** Evaluate H and He ionization fractions at a given log(n_e) without overflow across all T ∈ (0, ∞). */
function fractionsAtLogNe(logNe: number, logKH: number, logKHe1: number, logKHe2: number) {
  // H: n_HII / n_HI = exp(logKH - logNe)
  const dH = logKH - logNe
  let fHII: number
  let fHI: number
  if (dH > 40) {
    fHII = 1
    fHI = Math.exp(-dH)
  } else if (dH < -40) {
    fHII = Math.exp(dH)
    fHI = 1
  } else {
    const r = Math.exp(dH)
    fHII = r / (1 + r)
    fHI = 1 / (1 + r)
  }

  // He: weights proportional to (1, exp(logKHe1 - logNe), exp(logKHe1 + logKHe2 - 2 logNe))
  const a1 = logKHe1 - logNe
  const a2 = a1 + logKHe2 - logNe
  const m = Math.max(0, a1, a2)
  const w0 = Math.exp(-m)
  const w1 = Math.exp(a1 - m)
  const w2 = Math.exp(a2 - m)
  const sum = w0 + w1 + w2
  return {
    fHI,
    fHII,
    fHeI: w0 / sum,
    fHeII: w1 / sum,
    fHeIII: w2 / sum,
  }
}

/**
 * Capability 1 helper: solve coupled LTE Saha ionization equilibrium for hydrogen (H I / H II)
 * and helium (He I / He II / He III) at (ρ, T) using NIST ionization energies and ground-state
 * statistical weights (g_HI=2, g_HII=1, g_HeI=1, g_HeII=2, g_HeIII=1).
 *
 * Units: ρ in kg m⁻³, T in K, densities in m⁻³.
 * Validity: ideal, non-degenerate Boltzmann-Saha plasma without pressure ionization or non-LTE photoionization.
 */
export function sahaHydrogenHelium(
  rhoKgM3: number,
  temperatureK: number,
  composition?: PlasmaComposition,
  extraElectronDensityM3 = 0,
): SahaIonizationResult {
  assertPositiveFinite(rhoKgM3, 'rhoKgM3')
  assertPositiveFinite(temperatureK, 'temperatureK')
  assertNonNegativeFinite(extraElectronDensityM3, 'extraElectronDensityM3')
  const comp = normalizeComposition(composition)
  const nH = (comp.hydrogenMassFraction * rhoKgM3) / HYDROGEN_ATOM_MASS_KG
  const nHe = (comp.heliumMassFraction * rhoKgM3) / HELIUM_ATOM_MASS_KG
  const nMax = nH + 2 * nHe + extraElectronDensityM3

  if (nMax === 0) {
    return {
      electronDensityM3: 0,
      hydrogenNeutralM3: 0,
      hydrogenIonM3: 0,
      heliumNeutralM3: 0,
      heliumSingleIonM3: 0,
      heliumDoubleIonM3: 0,
      hydrogenIonizedFraction: 0,
      heliumNeutralFraction: 1,
      heliumSingleIonFraction: 0,
      heliumDoubleIonFraction: 0,
    }
  }

  const logKH = sahaLogK(temperatureK, 1, HYDROGEN_IONIZATION_ENERGY_J)
  const logKHe1 = sahaLogK(temperatureK, 4, HELIUM_I_IONIZATION_ENERGY_J)
  const logKHe2 = sahaLogK(temperatureK, 1, HELIUM_II_IONIZATION_ENERGY_J)

  // Solve g(u) = exp(u) - R(u) = 0 where u = ln(n_e), strictly increasing in u.
  const rhs = (u: number): number => {
    const f = fractionsAtLogNe(u, logKH, logKHe1, logKHe2)
    return nH * f.fHII + nHe * (f.fHeII + 2 * f.fHeIII) + extraElectronDensityM3
  }

  const uHi = Math.log(nMax) + 1e-12
  // Check if effectively neutral (K values underflow to zero even at very low n_e)
  let uLo = Math.log(Math.max(extraElectronDensityM3, 1e-300))
  if (extraElectronDensityM3 === 0) {
    // Lower bound: trace ionization estimate n_e ~ sqrt(n_H K_H + n_He K_He1)
    const logTermH = nH > 0 ? 0.5 * (Math.log(nH) + logKH) : -Infinity
    const logTermHe = nHe > 0 ? 0.5 * (Math.log(nHe) + logKHe1) : -Infinity
    const est = Math.max(logTermH, logTermHe)
    if (!Number.isFinite(est) || est < -680) {
      return {
        electronDensityM3: 0,
        hydrogenNeutralM3: nH,
        hydrogenIonM3: 0,
        heliumNeutralM3: nHe,
        heliumSingleIonM3: 0,
        heliumDoubleIonM3: 0,
        hydrogenIonizedFraction: 0,
        heliumNeutralFraction: 1,
        heliumSingleIonFraction: 0,
        heliumDoubleIonFraction: 0,
      }
    }
    uLo = Math.min(uHi - 1, est - 5)
    while (uLo > -680 && Math.exp(uLo) > rhs(uLo)) uLo -= 20
  }

  // Safeguarded bisection in u = ln(n_e) (monotone, guaranteed convergence to machine precision in ~55 steps)
  let lo = uLo
  let hi = uHi
  if (Math.exp(lo) >= rhs(lo)) {
    // extraElectronDensityM3 dominates completely
    lo = Math.log(extraElectronDensityM3)
    hi = lo
  } else {
    for (let it = 0; it < 100; it++) {
      const mid = 0.5 * (lo + hi)
      const expMid = Math.exp(mid)
      const val = expMid - rhs(mid)
      if (val === 0 || Math.abs(val) <= 2e-15 * expMid || hi - lo <= 1e-15 * Math.max(1, Math.abs(mid))) {
        lo = mid
        hi = mid
        break
      }
      if (val < 0) lo = mid
      else hi = mid
    }
  }

  const uStar = 0.5 * (lo + hi)
  const ne = Math.exp(uStar)
  const f = fractionsAtLogNe(uStar, logKH, logKHe1, logKHe2)
  return {
    electronDensityM3: ne,
    hydrogenNeutralM3: nH * f.fHI,
    hydrogenIonM3: nH * f.fHII,
    heliumNeutralM3: nHe * f.fHeI,
    heliumSingleIonM3: nHe * f.fHeII,
    heliumDoubleIonM3: nHe * f.fHeIII,
    hydrogenIonizedFraction: f.fHII,
    heliumNeutralFraction: f.fHeI,
    heliumSingleIonFraction: f.fHeII,
    heliumDoubleIonFraction: f.fHeIII,
  }
}

/**
 * Capability 1: Resolve microscopic electron/ion number densities, mean molecular weights,
 * and dimensionless validity parameters from macroscopic (ρ, T) and composition.
 *
 * Units: ρ in kg m⁻³, T in K, number densities in m⁻³.
 */
export function plasmaState(options: PlasmaStateOptions): PlasmaState {
  const {rhoKgM3, temperatureK, ionization = 'fully-ionized', sahaMetalIonization = 'neutral'} = options
  assertPositiveFinite(rhoKgM3, 'rhoKgM3')
  assertPositiveFinite(temperatureK, 'temperatureK')
  if (ionization !== 'fully-ionized' && ionization !== 'saha') {
    throw new RangeError(`Unknown ionization mode: ${String(ionization)}`)
  }
  const comp = normalizeComposition(options.composition)
  const nH = (comp.hydrogenMassFraction * rhoKgM3) / HYDROGEN_ATOM_MASS_KG
  const nHe = (comp.heliumMassFraction * rhoKgM3) / HELIUM_ATOM_MASS_KG
  const nM = (comp.metalMassFraction * rhoKgM3) / (comp.metalMeanAtomicMass * ATOMIC_MASS_UNIT_KG)

  let nHI: number
  let nHII: number
  let nHeI: number
  let nHeII: number
  let nHeIII: number
  let nMIon: number
  let ne: number

  if (ionization === 'fully-ionized') {
    nHI = 0
    nHII = nH
    nHeI = 0
    nHeII = 0
    nHeIII = nHe
    nMIon = nM
    ne = nH + 2 * nHe + comp.metalMeanCharge * nM
  } else {
    const metalNe = sahaMetalIonization === 'fully-ionized' ? comp.metalMeanCharge * nM : 0
    nMIon = sahaMetalIonization === 'fully-ionized' ? nM : 0
    const saha = sahaHydrogenHelium(rhoKgM3, temperatureK, comp, metalNe)
    nHI = saha.hydrogenNeutralM3
    nHII = saha.hydrogenIonM3
    nHeI = saha.heliumNeutralM3
    nHeII = saha.heliumSingleIonM3
    nHeIII = saha.heliumDoubleIonM3
    ne = saha.electronDensityM3
  }

  const chargedIons: IonSpeciesDensity[] = []
  if (nHII > 0) chargedIons.push({label: 'H II', charge: 1, densityM3: nHII})
  if (nHeII > 0) chargedIons.push({label: 'He II', charge: 1, densityM3: nHeII})
  if (nHeIII > 0) chargedIons.push({label: 'He III', charge: 2, densityM3: nHeIII})
  if (nMIon > 0) chargedIons.push({label: 'Metals', charge: comp.metalMeanCharge, densityM3: nMIon})

  let ionDensityM3 = 0
  let effectiveZ2DensityM3 = 0
  for (const ion of chargedIons) {
    ionDensityM3 += ion.densityM3
    effectiveZ2DensityM3 += ion.densityM3 * ion.charge * ion.charge
  }

  const nucleiDensityM3 = nH + nHe + nM
  const totalParticleDensityM3 = nucleiDensityM3 + ne
  const meanMolecularWeight = rhoKgM3 / (totalParticleDensityM3 * ATOMIC_MASS_UNIT_KG)
  const meanMolecularWeightPerElectron = ne > 0 ? rhoKgM3 / (ne * ATOMIC_MASS_UNIT_KG) : Infinity

  const electronTheta = (BOLTZMANN_CONSTANT_JK * temperatureK) / ELECTRON_REST_ENERGY_J
  const lambdaTh = PLANCK_CONSTANT_JS / Math.sqrt(2 * Math.PI * ELECTRON_MASS_KG * BOLTZMANN_CONSTANT_JK * temperatureK)
  const electronDegeneracyRatio = 0.5 * ne * lambdaTh ** 3

  // Mean inter-ion spacing a_i = (3 / (4π n_ion))^{1/3} and Coulomb coupling Γ = <Z²> e² / (4π ε_0 a_i k_B T)
  let plasmaCouplingGamma = 0
  if (ionDensityM3 > 0) {
    const aIon = Math.cbrt(3 / (4 * Math.PI * ionDensityM3))
    const meanZ2 = effectiveZ2DensityM3 / ionDensityM3
    plasmaCouplingGamma =
      (meanZ2 * ELEMENTARY_CHARGE_C * ELEMENTARY_CHARGE_C) /
      (4 * Math.PI * VACUUM_PERMITTIVITY_FM * aIon * BOLTZMANN_CONSTANT_JK * temperatureK)
  }

  return {
    rhoKgM3,
    temperatureK,
    composition: comp,
    ionization,
    electronDensityM3: ne,
    nucleiDensityM3,
    ionDensityM3,
    totalParticleDensityM3,
    hydrogenTotalM3: nH,
    hydrogenNeutralM3: nHI,
    hydrogenIonM3: nHII,
    heliumTotalM3: nHe,
    heliumNeutralM3: nHeI,
    heliumSingleIonM3: nHeII,
    heliumDoubleIonM3: nHeIII,
    metalTotalM3: nM,
    metalIonM3: nMIon,
    chargedIons,
    effectiveZ2DensityM3,
    meanMolecularWeight,
    meanMolecularWeightPerElectron,
    electronTheta,
    electronDegeneracyRatio,
    plasmaCouplingGamma,
  }
}
