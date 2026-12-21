// SI <-> geometric/code unit bridge, real multigroup thermal adapter (Capability 9),
// and accretion opacity regime diagnostics & physical validity envelope (Capability 10).
//
// Directly adapts into Orbcraft's existing RadM1ThermalModel (radM1Types.ts),
// RadiationBand / bandThermalModel (radiationBands.ts), CoupledKerrRadiation3D,
// and MultigroupKerrRadiation3D (kerrRadiation.ts).

import {GRAVITATIONAL_CONSTANT, SPEED_OF_LIGHT_MS} from '../../core/physicalConstants'
import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS} from './transfer'
import type {RadM1ThermalModel} from './radM1Types'
import type {RadiationBand} from './radiationBands'
import {
  assertPositiveFinite,
  ATOMIC_MASS_UNIT_KG,
  normalizeComposition,
  plasmaState,
  RADIATION_CONSTANT_JM3K4,
  SOLAR_COMPOSITION,
  type PlasmaComposition,
  type PlasmaOpacityModelOptions,
  type PlasmaState,
  type PlasmaValidityReport,
  type ValidityLevel,
} from './plasmaOpacityTypes'
import {boundFreeThresholdsHz, thermalRosselandScatteringFactor} from './plasmaOpacityMicrophysics'
import {bolometricMeanOpacities, groupMeanOpacities, plasmaOpacityAt} from './plasmaOpacityMixture'

// ───────────────────────── Capability 9: Unit-Scale Bridge & Multigroup Thermal Adapter ─────────────────────────

/**
 * Conversion between SI microphysics (m, kg, s, K, J) and Orbcraft geometric / code units (c = 1)
 * used by `RadM1ThermalModel`, `RadiationBand`, `CoupledKerrRadiation3D`, and `MultigroupKerrRadiation3D`.
 */
export interface AccretionUnitScale {
  /** Code length unit L_0 in metres (e.g. gravitational radius R_g = G M / c²). */
  readonly lengthUnitM: number
  /** Code mass-density unit ρ_0 in kg m⁻³. */
  readonly densityUnitKgM3: number
  /** Code time unit t_0 = L_0 / c in seconds. */
  readonly timeUnitS: number
  /** Code energy-density and pressure unit u_0 = ρ_0 c² in J m⁻³ (Pa). */
  readonly energyDensityUnitJm3: number
  /** Mean molecular weight μ used for temperatureScale = μ m_u c² / k_B. */
  readonly meanMolecularWeight: number
  /** Radiation density constant in code energy density per K⁴: a_{R,code} = (4σ / c) / (ρ_0 c²). */
  readonly radiationConstant: number
  /** Temperature conversion Θ = T_K / (p_code / ρ_code) in K. */
  readonly temperatureScale: number
}

export interface AccretionUnitScaleOptions {
  /** Code length unit L_0, m (> 0). */
  lengthUnitM: number
  /** Code mass-density unit ρ_0, kg m⁻³ (> 0). */
  densityUnitKgM3: number
  /** Optional plasma composition used to derive default fully-ionized mean molecular weight μ. */
  composition?: PlasmaComposition
  /** Optional explicit mean molecular weight μ (> 0). Overrides composition-derived μ. */
  meanMolecularWeight?: number
  /** Optional explicit override for code radiationConstant [code energy density / K⁴]. */
  radiationConstant?: number
  /** Optional explicit override for code temperatureScale [K]. */
  temperatureScale?: number
}

/**
 * Capability 9a: Construct an exact SI ↔ geometric-unit scale bridge for relativistic radiation-MHD.
 *
 * Relationships (with c = 1 in code units):
 * - ρ_SI = ρ_code × ρ_0
 * - u_SI = u_code × (ρ_0 c²)
 * - κ_code = α_SI × L_0  (optical depth τ = κ_code Δs_code = α_SI Δs_SI is invariant)
 * - a_{R,code} = (4σ / c) / (ρ_0 c²)
 * - Θ = μ m_u c² / k_B, so T_K = Θ (p_code / ρ_code) matches ideal gas p_SI = ρ_SI k_B T / (μ m_u).
 */
export function createAccretionUnitScale(options: AccretionUnitScaleOptions): AccretionUnitScale {
  const {lengthUnitM, densityUnitKgM3} = options
  assertPositiveFinite(lengthUnitM, 'lengthUnitM')
  assertPositiveFinite(densityUnitKgM3, 'densityUnitKgM3')

  let mu = options.meanMolecularWeight
  if (mu === undefined) {
    const comp = normalizeComposition(options.composition ?? SOLAR_COMPOSITION)
    const ref = plasmaState({rhoKgM3: densityUnitKgM3, temperatureK: 1e7, composition: comp, ionization: 'fully-ionized'})
    mu = ref.meanMolecularWeight
  }
  assertPositiveFinite(mu, 'meanMolecularWeight')

  const c = SPEED_OF_LIGHT_MS
  const timeUnitS = lengthUnitM / c
  const energyDensityUnitJm3 = densityUnitKgM3 * c * c
  const radiationConstant = options.radiationConstant ?? (RADIATION_CONSTANT_JM3K4 / energyDensityUnitJm3)
  const temperatureScale = options.temperatureScale ?? ((mu * ATOMIC_MASS_UNIT_KG * c * c) / BOLTZMANN_CONSTANT_JK)
  assertPositiveFinite(radiationConstant, 'radiationConstant')
  assertPositiveFinite(temperatureScale, 'temperatureScale')

  return {
    lengthUnitM,
    densityUnitKgM3,
    timeUnitS,
    energyDensityUnitJm3,
    meanMolecularWeight: mu,
    radiationConstant,
    temperatureScale,
  }
}

/**
 * Capability 9b: Convenience unit scale around a black hole of mass `massKg` [kg], setting
 * length unit L_0 = R_g = G M / c² [m] and time unit t_0 = G M / c³ [s].
 */
export function blackHoleUnitScale(options: {
  massKg: number
  densityUnitKgM3: number
  composition?: PlasmaComposition
  meanMolecularWeight?: number
  radiationConstant?: number
  temperatureScale?: number
}): AccretionUnitScale {
  assertPositiveFinite(options.massKg, 'massKg')
  const rgM = (GRAVITATIONAL_CONSTANT * options.massKg) / (SPEED_OF_LIGHT_MS * SPEED_OF_LIGHT_MS)
  return createAccretionUnitScale({
    lengthUnitM: rgM,
    densityUnitKgM3: options.densityUnitKgM3,
    composition: options.composition,
    meanMolecularWeight: options.meanMolecularWeight,
    radiationConstant: options.radiationConstant,
    temperatureScale: options.temperatureScale,
  })
}

/**
 * Strategy for mapping frequency-averaged group opacities (α_{P,a}, α_{P,s}, α_{R,ext}, α_{R,s})
 * onto the two-coefficient M1 interface `{ kappaA, kappaS }`:
 *
 * - `'planck-absorption'` (default): `kappaA = α_{P,a} L_0` (exact LTE band emission/absorption with
 *   `bandThermalModel`), `kappaS = α_{R,s} L_0` (or `α_{P,s} L_0` if `scatteringMean: 'planck'`).
 * - `'rosseland-matched'`: `kappaA = min(α_{P,a}, α_{R,ext}) L_0`, `kappaS = max(0, α_{R,ext} − α_{P,a}) L_0`.
 *   Preserves exact Rosseland diffusion extinction `kappaA + kappaS = α_{R,ext} L_0` across all regimes
 *   AND exact Planck thermal emission/absorption whenever scattering dominates (α_{R,ext} ≥ α_{P,a}).
 * - `'rosseland-extinction'`: splits `α_{R,ext} L_0` by the band's Planck absorption/scattering ratio
 *   so `kappaA + kappaS = α_{R,ext} L_0` identically while preserving LTE detailed balance.
 */
export type GroupClosureMode = 'planck-absorption' | 'rosseland-matched' | 'rosseland-extinction'

export interface PlasmaThermalAdapterOptions extends PlasmaOpacityModelOptions {
  readonly unitScale: AccretionUnitScale
  /** How Planck and Rosseland group means map onto `{ kappaA, kappaS }`. Default `'planck-absorption'`. */
  readonly closureMode?: GroupClosureMode
  /** Scattering mean used when `closureMode === 'planck-absorption'`. Default `'rosseland'`. */
  readonly scatteringMean?: 'rosseland' | 'planck'
  /** Adaptive quadrature relative tolerance for group means (default 1e-10 for smooth Newton Jacobians). */
  readonly relTol?: number
}

function mapGroupMeansToCodeOpacity(
  means: ReturnType<typeof groupMeanOpacities>,
  lengthUnitM: number,
  closureMode: GroupClosureMode,
  scatteringMean: 'rosseland' | 'planck',
): {kappaA: number; kappaS: number} {
  let alphaA: number
  let alphaS: number
  if (closureMode === 'planck-absorption') {
    alphaA = means.planckAbsorptionM1
    alphaS = scatteringMean === 'planck' ? means.planckScatteringM1 : means.rosselandScatteringM1
  } else if (closureMode === 'rosseland-matched') {
    alphaA = Math.min(means.planckAbsorptionM1, means.rosselandExtinctionM1)
    alphaS = Math.max(0, means.rosselandExtinctionM1 - alphaA)
  } else if (closureMode === 'rosseland-extinction') {
    const sumP = means.planckAbsorptionM1 + means.planckScatteringM1
    if (sumP > 0) {
      const fA = means.planckAbsorptionM1 / sumP
      alphaA = means.rosselandExtinctionM1 * fA
      alphaS = means.rosselandExtinctionM1 * (1 - fA)
    } else {
      alphaA = 0
      alphaS = 0
    }
  } else {
    throw new RangeError(`Unknown group closureMode: ${String(closureMode)}`)
  }
  return {
    kappaA: alphaA * lengthUnitM,
    kappaS: alphaS * lengthUnitM,
  }
}

/**
 * Capability 9c: Build a bolometric (single-group grey) `RadM1ThermalModel` from frequency-dependent
 * accretion plasma microphysics, directly usable in `CoupledKerrRadiation3D`, `CoupledGrmhdRadM11D`,
 * `coupleKerrRadiationSource`, and `solveImplicitCoupledSource`.
 */
export function createGreyPlasmaThermalModel(options: PlasmaThermalAdapterOptions): RadM1ThermalModel {
  const {unitScale, closureMode = 'planck-absorption', scatteringMean = 'rosseland', relTol = 1e-10} = options
  assertPositiveFinite(unitScale.lengthUnitM, 'unitScale.lengthUnitM')
  assertPositiveFinite(unitScale.densityUnitKgM3, 'unitScale.densityUnitKgM3')
  assertPositiveFinite(unitScale.radiationConstant, 'unitScale.radiationConstant')
  assertPositiveFinite(unitScale.temperatureScale, 'unitScale.temperatureScale')

  return {
    radiationConstant: unitScale.radiationConstant,
    temperatureScale: unitScale.temperatureScale,
    opacity(rhoCode: number, temperatureK: number) {
      assertPositiveFinite(rhoCode, 'rhoCode')
      assertPositiveFinite(temperatureK, 'temperatureK')
      const means = bolometricMeanOpacities({
        ...options,
        rhoKgM3: rhoCode * unitScale.densityUnitKgM3,
        temperatureK,
        relTol,
      })
      return mapGroupMeansToCodeOpacity(means, unitScale.lengthUnitM, closureMode, scatteringMean)
    },
  }
}

export interface PlasmaRadiationBandsOptions extends PlasmaThermalAdapterOptions {
  /** Strictly increasing non-negative band edges in Hz (length ≥ 2; final edge may be Infinity). */
  readonly frequencyEdgesHz: ArrayLike<number>
}

/**
 * Capability 9d: Real multigroup adapter returning contiguous `RadiationBand[]` objects backed by
 * frequency-dependent Planck/Rosseland plasma group-mean opacities. Plugs directly into
 * `MultigroupKerrRadiation3D` (`kerrRadiation.ts`) and `bandThermalModel` (`radiationBands.ts`).
 */
export function createPlasmaRadiationBands(options: PlasmaRadiationBandsOptions): RadiationBand[] {
  const {
    frequencyEdgesHz,
    unitScale,
    closureMode = 'planck-absorption',
    scatteringMean = 'rosseland',
    relTol = 1e-10,
  } = options
  if (frequencyEdgesHz.length < 2) {
    throw new RangeError('createPlasmaRadiationBands: frequencyEdgesHz needs at least 2 edges')
  }
  assertPositiveFinite(unitScale.lengthUnitM, 'unitScale.lengthUnitM')
  assertPositiveFinite(unitScale.densityUnitKgM3, 'unitScale.densityUnitKgM3')
  assertPositiveFinite(unitScale.radiationConstant, 'unitScale.radiationConstant')
  assertPositiveFinite(unitScale.temperatureScale, 'unitScale.temperatureScale')

  const edges = Float64Array.from(frequencyEdgesHz)
  if (!(edges[0]! >= 0 && Number.isFinite(edges[0]!))) {
    throw new RangeError(`createPlasmaRadiationBands: first edge must be finite and >= 0 (got ${edges[0]})`)
  }
  for (let i = 1; i < edges.length; i++) {
    const prev = edges[i - 1]!
    const cur = edges[i]!
    const validCur = i === edges.length - 1 ? cur > prev && (Number.isFinite(cur) || cur === Infinity) : cur > prev && Number.isFinite(cur)
    if (!validCur) {
      throw new RangeError(`createPlasmaRadiationBands: edges must strictly increase (edge ${i}: ${prev} -> ${cur})`)
    }
  }

  const bands: RadiationBand[] = []
  for (let i = 0; i < edges.length - 1; i++) {
    const lowerHz = edges[i]!
    const upperHz = edges[i + 1]!
    const thermal: RadM1ThermalModel = {
      radiationConstant: unitScale.radiationConstant,
      temperatureScale: unitScale.temperatureScale,
      opacity(rhoCode: number, temperatureK: number) {
        assertPositiveFinite(rhoCode, 'rhoCode')
        assertPositiveFinite(temperatureK, 'temperatureK')
        const means = groupMeanOpacities({
          ...options,
          lowerHz,
          upperHz,
          rhoKgM3: rhoCode * unitScale.densityUnitKgM3,
          temperatureK,
          relTol,
        })
        return mapGroupMeansToCodeOpacity(means, unitScale.lengthUnitM, closureMode, scatteringMean)
      },
    }
    bands.push({lowerHz, upperHz, thermal})
  }
  return bands
}

// ───────────────────────── Capability 10: Accretion Regime Diagnostics & Validity Envelope ─────────────────────────

/**
 * Capability 10a: Assess physical validity limits of the non-relativistic, non-degenerate, ideal-plasma
 * opacity models at a resolved `PlasmaState`.
 *
 * Thresholds:
 * - Relativistic electrons: Θ_e = k_B T / (m_e c²). Caution at Θ_e > 0.05 (T ≳ 3×10⁸ K, thermal electron
 *   Compton/recoil corrections enter); out-of-regime at Θ_e > 0.5 (T ≳ 3×10⁹ K, relativistic bremsstrahlung
 *   and e± pair creation dominate).
 * - Electron degeneracy: χ_deg = n_e λ_th³ / 2. Caution at χ_deg > 0.1; out-of-regime at χ_deg > 1.
 * - Non-ideal Coulomb plasma coupling: Γ = <Z²> e² / (4π ε_0 a_i k_B T). Caution at Γ > 0.1; out-of-regime at Γ > 1.
 */
export function assessPlasmaOpacityValidity(state: PlasmaState): PlasmaValidityReport {
  const warnings: string[] = []
  let level: ValidityLevel = 'valid'
  const escalate = (next: ValidityLevel) => {
    if (next === 'out-of-regime' || (next === 'caution' && level === 'valid')) level = next
  }

  if (state.electronTheta > 0.5) {
    escalate('out-of-regime')
    warnings.push(
      `Relativistic electron regime (Θ_e = kT/(m_e c²) = ${state.electronTheta.toExponential(2)} > 0.5): non-relativistic free-free, cold-electron Klein-Nishina, and pair-free balance are invalid.`,
    )
  } else if (state.electronTheta > 0.05) {
    escalate('caution')
    warnings.push(
      `Mildly relativistic electrons (Θ_e = ${state.electronTheta.toExponential(2)} > 0.05): relativistic thermal bremsstrahlung and Maxwell-Jüttner Compton corrections become non-negligible.`,
    )
  }

  if (state.electronDegeneracyRatio > 1) {
    escalate('out-of-regime')
    warnings.push(
      `Degenerate electron gas (n_e λ_th³/2 = ${state.electronDegeneracyRatio.toExponential(2)} > 1): Maxwell-Boltzmann and Saha equilibria are invalid.`,
    )
  } else if (state.electronDegeneracyRatio > 0.1) {
    escalate('caution')
    warnings.push(
      `Partially degenerate electrons (n_e λ_th³/2 = ${state.electronDegeneracyRatio.toExponential(2)} > 0.1): Pauli blocking affects free-free and scattering rates.`,
    )
  }

  if (state.plasmaCouplingGamma > 1) {
    escalate('out-of-regime')
    warnings.push(
      `Strongly coupled plasma (Γ = ${state.plasmaCouplingGamma.toExponential(2)} > 1): ideal-gas Saha and unscreened Coulomb cross-sections break down.`,
    )
  } else if (state.plasmaCouplingGamma > 0.1) {
    escalate('caution')
    warnings.push(
      `Moderately coupled plasma (Γ = ${state.plasmaCouplingGamma.toExponential(2)} > 0.1): Debye screening and pressure ionization start to shift levels.`,
    )
  }

  if (state.ionization === 'fully-ionized' && state.temperatureK < 3e4) {
    escalate('caution')
    warnings.push(
      `Low temperature (T = ${state.temperatureK.toExponential(2)} K) with ionization='fully-ionized': H/He are partially neutral in LTE; use ionization='saha' for defensible bound-free opacity.`,
    )
  }

  if (state.ionization === 'saha' && state.heliumNeutralM3 > 0.1 * state.nucleiDensityM3) {
    escalate('caution')
    warnings.push(
      `Significant neutral He I fraction present: built-in bound-free covers hydrogenic H I and He II only (supply customEdges for He I if needed).`,
    )
  }

  return {
    level,
    warnings,
    electronTheta: state.electronTheta,
    electronDegeneracyRatio: state.electronDegeneracyRatio,
    plasmaCouplingGamma: state.plasmaCouplingGamma,
  }
}

/**
 * Capability 10b: Find the continuum crossover frequency ν_eq [Hz] where true absorption equals electron
 * scattering (α_{ν,a}(ν_eq) = α_{ν,s}(ν_eq)), separating blackbody-dominated low frequencies from
 * scattering-dominated / modified-blackbody high frequencies.
 *
 * Returns `null` if either absorption or scattering is identically zero or no crossing exists in
 * `[minHz, maxHz]`. When bound-free edges create multiple crossings, returns the highest-frequency
 * absorption→scattering crossover.
 */
export function findScatteringAbsorptionCrossoverHz(
  state: PlasmaState,
  options: PlasmaOpacityModelOptions & {readonly minHz?: number; readonly maxHz?: number} = {},
): number | null {
  const minHz = options.minHz ?? 1e4
  const maxHz = options.maxHz ?? 1e25
  assertPositiveFinite(minHz, 'minHz')
  assertPositiveFinite(maxHz, 'maxHz')
  if (!(maxHz > minHz)) throw new RangeError('findScatteringAbsorptionCrossoverHz: maxHz must exceed minHz')
  if (state.electronDensityM3 === 0 || options.includeScattering === false) return null

  const diff = (nu: number) => {
    const pt = plasmaOpacityAt(nu, state, options)
    return pt.absorptionM1 - pt.scatteringM1
  }

  // Sample logarithmically plus points bracketing every bound-free edge inside [minHz, maxHz]
  const samples = 240
  const logMin = Math.log(minHz)
  const logMax = Math.log(maxHz)
  const grid: number[] = []
  for (let i = 0; i <= samples; i++) {
    grid.push(Math.exp(logMin + ((logMax - logMin) * i) / samples))
  }
  for (const edge of boundFreeThresholdsHz(state, options.boundFree, minHz, maxHz)) {
    const below = edge * (1 - 1e-9)
    const above = edge * (1 + 1e-9)
    if (below > minHz) grid.push(below)
    if (above < maxHz) grid.push(above)
  }
  grid.sort((a, b) => a - b)

  // Search from high to low frequency for the highest-frequency downward crossing (α_a > α_s → α_a < α_s)
  let bracketLo = -1
  let bracketHi = -1
  for (let i = grid.length - 2; i >= 0; i--) {
    const lo = grid[i]!
    const hi = grid[i + 1]!
    if (hi <= lo) continue
    const dLo = diff(lo)
    const dHi = diff(hi)
    if (dLo === 0) return lo
    if (dHi === 0) return hi
    if (dLo > 0 && dHi < 0) {
      bracketLo = lo
      bracketHi = hi
      break
    }
  }
  if (bracketLo < 0) return null

  let lo = Math.log(bracketLo)
  let hi = Math.log(bracketHi)
  for (let it = 0; it < 64; it++) {
    const mid = 0.5 * (lo + hi)
    const val = diff(Math.exp(mid))
    if (val === 0 || hi - lo <= 1e-12) return Math.exp(mid)
    if (val > 0) lo = mid
    else hi = mid
  }
  return Math.exp(0.5 * (lo + hi))
}

export type DominantOpacityChannel = 'free-free' | 'bound-free' | 'electron-scattering' | 'extra-absorption' | 'none'

export interface PlasmaOpacityRegimeDiagnosis {
  readonly state: PlasmaState
  readonly validity: PlasmaValidityReport
  readonly bolometricMeans: ReturnType<typeof bolometricMeanOpacities>
  /** Dominant opacity channel at the thermal peak frequency hν = 2.8214 k_B T. */
  readonly dominantChannelAtThermalPeak: DominantOpacityChannel
  /** True if Rosseland extinction is scattering-dominated (α_{R,s} > α_{R,a}). */
  readonly scatteringDominatedRosseland: boolean
  /** Crossover frequency ν_eq [Hz] where α_{ν,a} = α_{ν,s}, or null if none. */
  readonly scatteringAbsorptionCrossoverHz: number | null
  /** Dimensionless crossover x_eq = h ν_eq / (k_B T), or null. */
  readonly crossoverOverKT: number | null
  /** Thomson mass opacity κ_T = n_e σ_T / ρ [m² kg⁻¹]. */
  readonly thomsonMassOpacityM2Kg: number
  /** Effective Eddington luminosity multiplier relative to Thomson: L_{Edd,eff} / L_{Edd,T} = κ_T / κ_{R,ext}. */
  readonly eddingtonRatioToThomson: number
  /** Paczyński (1983) / Buchler–Yueh (1976) relativistic thermal-electron Rosseland scattering factor κ_{es,R}/κ_T. */
  readonly paczynskiThermalScatteringFactor: number
  /** Optional characteristic-length optical depths when `characteristicLengthM` is supplied. */
  readonly characteristicDepths?: {
    readonly lengthM: number
    readonly rosselandExtinctionDepth: number
    readonly planckAbsorptionDepth: number
    readonly effectiveThermalizationDepth: number
  }
}

/**
 * Capability 10c: Comprehensive accretion-disk / corona opacity regime diagnosis at (ρ, T),
 * reporting validity limits, bolometric Planck/Rosseland means, dominant mechanism at the Wien peak,
 * absorption–scattering crossover frequency, effective Eddington ratio κ_T / κ_{R,ext}, and optional
 * column optical depths.
 */
export function diagnosePlasmaOpacityRegime(
  options: PlasmaOpacityModelOptions & {
    readonly rhoKgM3: number
    readonly temperatureK: number
    readonly characteristicLengthM?: number
    readonly relTol?: number
  },
): PlasmaOpacityRegimeDiagnosis {
  const {rhoKgM3, temperatureK, characteristicLengthM, relTol = 1e-9} = options
  assertPositiveFinite(rhoKgM3, 'rhoKgM3')
  assertPositiveFinite(temperatureK, 'temperatureK')
  if (characteristicLengthM !== undefined) assertPositiveFinite(characteristicLengthM, 'characteristicLengthM')

  const state = plasmaState({
    rhoKgM3,
    temperatureK,
    composition: options.composition,
    ionization: options.ionization,
    sahaMetalIonization: options.sahaMetalIonization,
  })
  const validity = assessPlasmaOpacityValidity(state)
  const bolometricMeans = bolometricMeanOpacities({...options, rhoKgM3, temperatureK, relTol})

  // Evaluate dominance at thermal blackbody peak ν_peak = 2.821439 k_B T / h
  const nuPeak = (2.821439372122078893 * BOLTZMANN_CONSTANT_JK * temperatureK) / PLANCK_CONSTANT_JS
  const atPeak = plasmaOpacityAt(nuPeak, state, options)
  const channels: [DominantOpacityChannel, number][] = [
    ['free-free', atPeak.freeFreeAbsorptionM1],
    ['bound-free', atPeak.boundFreeAbsorptionM1],
    ['electron-scattering', atPeak.scatteringM1],
    ['extra-absorption', atPeak.extraAbsorptionM1],
  ]
  channels.sort((a, b) => b[1] - a[1])
  const dominantChannelAtThermalPeak: DominantOpacityChannel = channels[0]![1] > 0 ? channels[0]![0] : 'none'

  const crossoverHz = findScatteringAbsorptionCrossoverHz(state, options)
  const crossoverOverKT =
    crossoverHz === null ? null : (PLANCK_CONSTANT_JS * crossoverHz) / (BOLTZMANN_CONSTANT_JK * temperatureK)

  const thomsonAt = plasmaOpacityAt(nuPeak, state, {
    ...options,
    includeFreeFree: false,
    boundFree: {enabled: false},
    includeScattering: true,
    scatteringModel: 'thomson',
    extraAbsorptionM1: undefined,
  })
  const thomsonMassOpacityM2Kg = thomsonAt.scatteringMassM2Kg
  const eddingtonRatioToThomson =
    bolometricMeans.rosselandExtinctionMassM2Kg > 0
      ? thomsonMassOpacityM2Kg / bolometricMeans.rosselandExtinctionMassM2Kg
      : Infinity

  const result: PlasmaOpacityRegimeDiagnosis = {
    state,
    validity,
    bolometricMeans,
    dominantChannelAtThermalPeak,
    scatteringDominatedRosseland: bolometricMeans.rosselandScatteringM1 > bolometricMeans.rosselandAbsorptionM1,
    scatteringAbsorptionCrossoverHz: crossoverHz,
    crossoverOverKT,
    thomsonMassOpacityM2Kg,
    eddingtonRatioToThomson,
    paczynskiThermalScatteringFactor: thermalRosselandScatteringFactor(temperatureK),
    ...(characteristicLengthM !== undefined
      ? {
          characteristicDepths: {
            lengthM: characteristicLengthM,
            rosselandExtinctionDepth: bolometricMeans.rosselandExtinctionM1 * characteristicLengthM,
            planckAbsorptionDepth: bolometricMeans.planckAbsorptionM1 * characteristicLengthM,
            effectiveThermalizationDepth:
              Math.sqrt(bolometricMeans.planckAbsorptionM1 * bolometricMeans.rosselandExtinctionM1) *
              characteristicLengthM,
          },
        }
      : {}),
  }
  return result
}
