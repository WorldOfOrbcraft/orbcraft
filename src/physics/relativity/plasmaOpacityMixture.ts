// Frequency-dependent accretion plasma opacity mixture model (Capability 5)
// and Rosseland / Planck group-mean opacities (Capability 8).
//
// Reuses planckSpecificIntensity / TransferMedium from transfer.ts,
// integrateAdaptive / gaussKronrod15 from transferQuadrature.ts,
// and planckBandFraction from radiationBands.ts.

import {BOLTZMANN_CONSTANT_JK, PLANCK_CONSTANT_JS, planckSpecificIntensity, type TransferMedium} from './transfer'
import {planckBandFraction} from './radiationBands'
import {gaussKronrod15, integrateAdaptive} from './transferQuadrature'
import {
  assertPositiveFinite,
  plasmaState,
  type PlasmaOpacityModelOptions,
  type PlasmaState,
} from './plasmaOpacityTypes'
import {
  boundFreeThermal,
  boundFreeThresholdsHz,
  electronScatteringOpacity,
  freeFreeThermal,
} from './plasmaOpacityMicrophysics'

const FOUR_PI4_OVER_15 = (4 * Math.PI ** 4) / 15
const PI4_OVER_15 = Math.PI ** 4 / 15
const H_OVER_K = PLANCK_CONSTANT_JS / BOLTZMANN_CONSTANT_JK

// ───────────────────────── Capability 5: Frequency-Dependent Mixture Model & TransferMedium ─────────────────────────

export interface PlasmaOpacityPoint {
  readonly frequencyHz: number
  readonly temperatureK: number
  readonly rhoKgM3: number
  /** Free-free linear absorption α_{ν,ff}, m⁻¹. */
  readonly freeFreeAbsorptionM1: number
  /** Bound-free linear absorption α_{ν,bf}, m⁻¹. */
  readonly boundFreeAbsorptionM1: number
  /** Extra caller-supplied linear absorption, m⁻¹. */
  readonly extraAbsorptionM1: number
  /** Total true absorption α_{ν,a} = α_{ff} + α_{bf} + α_{extra}, m⁻¹. */
  readonly absorptionM1: number
  /** Electron scattering linear opacity α_{ν,s}, m⁻¹. */
  readonly scatteringM1: number
  /** Total extinction α_{ν,ext} = α_{ν,a} + α_{ν,s}, m⁻¹. */
  readonly extinctionM1: number
  /** Effective thermalization absorption α_{ν,eff} = √(α_{ν,a} (α_{ν,a} + α_{ν,s})), m⁻¹ (R&L eq. 1.98). */
  readonly effectiveAbsorptionM1: number
  /** Mass absorption opacity κ_{ν,a} = α_{ν,a} / ρ, m² kg⁻¹. */
  readonly absorptionMassM2Kg: number
  /** Mass scattering opacity κ_{ν,s} = α_{ν,s} / ρ, m² kg⁻¹. */
  readonly scatteringMassM2Kg: number
  /** Mass extinction opacity κ_{ν,ext} = α_{ν,ext} / ρ, m² kg⁻¹. */
  readonly extinctionMassM2Kg: number
  /** Single-scattering albedo ω_ν = α_{ν,s} / α_{ν,ext} ∈ [0, 1] (0 when extinction is 0). */
  readonly singleScatteringAlbedo: number
  /** Photon destruction probability ε_ν = α_{ν,a} / α_{ν,ext} = 1 − ω_ν ∈ [0, 1]. */
  readonly destructionProbability: number
  /** Thermal LTE emissivity j_{ν,th} = α_{ν,a} B_ν(T), W m⁻³ Hz⁻¹ sr⁻¹. */
  readonly thermalEmissivityWm3HzSr: number
}

/**
 * Capability 5a: Evaluate the full frequency-dependent plasma opacity mixture at comoving frequency `nuHz` [Hz]
 * for a resolved `PlasmaState`. Combines thermal free-free, defensible hydrogenic bound-free, optional extra
 * absorption, and Thomson/Klein-Nishina electron scattering, reporting linear/mass opacities, albedo,
 * effective thermalization absorption, and Kirchhoff thermal emissivity.
 */
export function plasmaOpacityAt(
  nuHz: number,
  state: PlasmaState,
  options: PlasmaOpacityModelOptions = {},
): PlasmaOpacityPoint {
  assertPositiveFinite(nuHz, 'nuHz')
  const includeFreeFree = options.includeFreeFree ?? true
  const includeScattering = options.includeScattering ?? true
  const gaunt = options.freeFreeGaunt ?? 'born'
  const scatteringModel = options.scatteringModel ?? 'klein-nishina'

  const ff = includeFreeFree
    ? freeFreeThermal(nuHz, state, gaunt)
    : {absorptionM1: 0, massOpacityM2Kg: 0, emissivityWm3HzSr: 0, effectiveGauntFactor: 0}
  const bf = boundFreeThermal(nuHz, state, options.boundFree)
  const extraAlpha = options.extraAbsorptionM1 ? options.extraAbsorptionM1(nuHz, state) : 0
  if (!(Number.isFinite(extraAlpha) && extraAlpha >= 0)) {
    throw new RangeError(`extraAbsorptionM1 must return finite non-negative value (got ${extraAlpha})`)
  }

  const scatt = includeScattering
    ? electronScatteringOpacity(nuHz, state, scatteringModel)
    : {crossSectionM2: 0, thomsonRatio: 0, scatteringM1: 0, massOpacityM2Kg: 0}

  const absorptionM1 = ff.absorptionM1 + bf.absorptionM1 + extraAlpha
  const scatteringM1 = scatt.scatteringM1
  const extinctionM1 = absorptionM1 + scatteringM1
  const effectiveAbsorptionM1 = Math.sqrt(absorptionM1 * extinctionM1)
  const singleScatteringAlbedo = extinctionM1 > 0 ? scatteringM1 / extinctionM1 : 0
  const destructionProbability = extinctionM1 > 0 ? absorptionM1 / extinctionM1 : 0
  const extraEmissivity = extraAlpha > 0 ? extraAlpha * planckSpecificIntensity(nuHz, state.temperatureK) : 0
  const thermalEmissivityWm3HzSr = ff.emissivityWm3HzSr + bf.emissivityWm3HzSr + extraEmissivity

  return {
    frequencyHz: nuHz,
    temperatureK: state.temperatureK,
    rhoKgM3: state.rhoKgM3,
    freeFreeAbsorptionM1: ff.absorptionM1,
    boundFreeAbsorptionM1: bf.absorptionM1,
    extraAbsorptionM1: extraAlpha,
    absorptionM1,
    scatteringM1,
    extinctionM1,
    effectiveAbsorptionM1,
    absorptionMassM2Kg: absorptionM1 / state.rhoKgM3,
    scatteringMassM2Kg: scatteringM1 / state.rhoKgM3,
    extinctionMassM2Kg: extinctionM1 / state.rhoKgM3,
    singleScatteringAlbedo,
    destructionProbability,
    thermalEmissivityWm3HzSr,
  }
}

export interface PlasmaOpacitySpectrumBuffers {
  /** Linear absorption α_{ν,a}, m⁻¹. */
  readonly absorptionM1: Float64Array
  /** Linear scattering α_{ν,s}, m⁻¹. */
  readonly scatteringM1: Float64Array
  /** Effective absorption α_{ν,eff} = √(α_a (α_a + α_s)), m⁻¹. */
  readonly effectiveAbsorptionM1?: Float64Array
  /** Thermal LTE emissivity j_{ν,th}, W m⁻³ Hz⁻¹ sr⁻¹. */
  readonly thermalEmissivityWm3HzSr?: Float64Array
}

/**
 * Capability 5b: Batch-evaluate the mixture model across a frequency grid into caller-owned typed arrays
 * without mutating `frequenciesHz`.
 */
export function plasmaOpacitySpectrumInto(
  frequenciesHz: ArrayLike<number>,
  state: PlasmaState,
  out: PlasmaOpacitySpectrumBuffers,
  options: PlasmaOpacityModelOptions = {},
): PlasmaOpacitySpectrumBuffers {
  const n = frequenciesHz.length
  if (
    out.absorptionM1.length < n ||
    out.scatteringM1.length < n ||
    (out.effectiveAbsorptionM1 && out.effectiveAbsorptionM1.length < n) ||
    (out.thermalEmissivityWm3HzSr && out.thermalEmissivityWm3HzSr.length < n)
  ) {
    throw new RangeError('plasmaOpacitySpectrumInto: output buffers are shorter than frequenciesHz')
  }
  for (let i = 0; i < n; i++) {
    const pt = plasmaOpacityAt(frequenciesHz[i]!, state, options)
    out.absorptionM1[i] = pt.absorptionM1
    out.scatteringM1[i] = pt.scatteringM1
    if (out.effectiveAbsorptionM1) out.effectiveAbsorptionM1[i] = pt.effectiveAbsorptionM1
    if (out.thermalEmissivityWm3HzSr) out.thermalEmissivityWm3HzSr[i] = pt.thermalEmissivityWm3HzSr
  }
  return out
}

export interface PlasmaTransferMediumOptions extends PlasmaOpacityModelOptions {
  /** Mass density per ray segment, kg m⁻³ (scalar or per-segment array). */
  rhoKgM3: Float64Array | number
  /** Temperature per ray segment, K (scalar or per-segment array). */
  temperatureK: Float64Array | number
  /**
   * How scattering enters `integrateTransfer` (which solves pure ray emission/absorption without
   * scattered-photon redistribution):
   * - `'absorption-only'` (default): α = α_{ν,a}, j = α_{ν,a} B_ν(T) (exact LTE Kirchhoff limit).
   * - `'extinction-attenuation'`: α = α_{ν,a} + α_{ν,s}, j = α_{ν,a} B_ν(T) (direct-beam extinction
   *   with thermal emission only; omits in-scattered intensity).
   */
  transferMode?: 'absorption-only' | 'extinction-attenuation'
}

/**
 * Capability 5c: Build a `TransferMedium` compatible with `integrateTransfer` (`transfer.ts`) from
 * per-segment plasma (ρ, T) profiles. Resolves per-segment `PlasmaState` lazily/once so multi-frequency
 * ray integration does not re-solve Saha equilibrium at every frequency.
 */
export function plasmaTransferMedium(options: PlasmaTransferMediumOptions): TransferMedium {
  const mode = options.transferMode ?? 'absorption-only'
  if (mode !== 'absorption-only' && mode !== 'extinction-attenuation') {
    throw new RangeError(`plasmaTransferMedium: unknown transferMode ${String(mode)}`)
  }
  const scalarRho = typeof options.rhoKgM3 === 'number'
  const scalarT = typeof options.temperatureK === 'number'
  const cachedScalar =
    scalarRho && scalarT
      ? plasmaState({
          rhoKgM3: options.rhoKgM3 as number,
          temperatureK: options.temperatureK as number,
          composition: options.composition,
          ionization: options.ionization,
          sahaMetalIonization: options.sahaMetalIonization,
        })
      : undefined
  const segmentCache = new Map<number, PlasmaState>()

  const getState = (segment: number): PlasmaState => {
    if (cachedScalar) return cachedScalar
    let st = segmentCache.get(segment)
    if (!st) {
      const rho = scalarRho ? (options.rhoKgM3 as number) : (options.rhoKgM3 as Float64Array)[segment]!
      const T = scalarT ? (options.temperatureK as number) : (options.temperatureK as Float64Array)[segment]!
      st = plasmaState({
        rhoKgM3: rho,
        temperatureK: T,
        composition: options.composition,
        ionization: options.ionization,
        sahaMetalIonization: options.sahaMetalIonization,
      })
      segmentCache.set(segment, st)
    }
    return st
  }

  return {
    coefficients(segment, nuEmitHz, out) {
      const st = getState(segment)
      const pt = plasmaOpacityAt(nuEmitHz, st, options)
      out[0] = pt.thermalEmissivityWm3HzSr
      out[1] = mode === 'absorption-only' ? pt.absorptionM1 : pt.extinctionM1
    },
  }
}

// ───────────────────────── Capability 8: Rosseland & Planck Group-Mean Opacities ─────────────────────────

/** Dimensionless Rosseland weighting function W_R(x) = x⁴ e^x / (e^x − 1)² (smooth for all x ≥ 0). */
function rosselandWeight(x: number): number {
  if (x <= 0) return 0
  if (x < 1e-5) return x * x * (1 - (x * x) / 12)
  if (x > 745) return 0
  if (x < 50) {
    const e = Math.expm1(x)
    return (x ** 4 * Math.exp(x)) / (e * e)
  }
  const em = Math.exp(-x)
  const d = 1 - em
  return (x ** 4 * em) / (d * d)
}

/** Dimensionless Planck weighting function W_P(x) = x³ / (e^x − 1) (smooth for all x ≥ 0). */
function planckWeight(x: number): number {
  if (x <= 0) return 0
  if (x < 1e-6) return x * x * (1 - 0.5 * x + (x * x) / 12)
  if (x > 745) return 0
  return x < 50 ? x ** 3 / Math.expm1(x) : x ** 3 * Math.exp(-x) / (1 - Math.exp(-x))
}

/** Boundary term g(x) = x⁴ / (e^x − 1) in ∫ W_R dx = 4 ∫ W_P dx − [g(x)]. */
function rosselandBoundaryTerm(x: number): number {
  if (x <= 0 || !Number.isFinite(x) || x > 745) return 0
  return x < 50 ? x ** 4 / Math.expm1(x) : x ** 4 * Math.exp(-x) / (1 - Math.exp(-x))
}

/**
 * Capability 8a: Fraction of bolometric Rosseland weight ∂B_ν/∂T contained in [lowerHz, upperHz):
 *   f_R(ν_1, ν_2; T) = (15 / 4π⁴) ∫_{x_1}^{x_2} x⁴ e^x / (e^x − 1)² dx,  x = hν / (k_B T).
 *
 * Uses direct Gauss-Kronrod for small/narrow bands and the exact integration-by-parts identity
 * f_R(a, b) = f_P(a, b) − (15 / 4π⁴)[b⁴/(e^b − 1) − a⁴/(e^a − 1)] reusing `planckBandFraction`
 * from `radiationBands.ts` for general bands.
 */
export function rosselandBandFraction(lowerHz: number, upperHz: number, temperatureK: number): number {
  if (!(lowerHz >= 0 && upperHz > lowerHz)) {
    throw new RangeError('rosselandBandFraction: expected increasing non-negative band edges')
  }
  assertPositiveFinite(temperatureK, 'temperatureK')
  if (lowerHz === 0 && upperHz === Infinity) return 1
  const scale = H_OVER_K / temperatureK
  const a = lowerHz === 0 ? 0 : lowerHz * scale
  const b = upperHz === Infinity ? Infinity : upperHz * scale
  if (a > 745) return 0
  if (Number.isFinite(b) && (b <= 1 || b - a < 0.05)) {
    const val = gaussKronrod15(rosselandWeight, a, b).value / FOUR_PI4_OVER_15
    return Math.min(1, Math.max(0, val))
  }
  const fp = planckBandFraction(lowerHz, upperHz, temperatureK)
  const diff = rosselandBoundaryTerm(b) - rosselandBoundaryTerm(a)
  return Math.min(1, Math.max(0, fp - diff / FOUR_PI4_OVER_15))
}

export interface GroupMeanOptions extends PlasmaOpacityModelOptions {
  /** Band lower edge, Hz (≥ 0). */
  lowerHz: number
  /** Band upper edge, Hz (> lowerHz; Infinity allowed). */
  upperHz: number
  /** Mass density ρ, kg m⁻³ (> 0). */
  rhoKgM3: number
  /** Temperature T, K (> 0). */
  temperatureK: number
  /** Relative tolerance for adaptive Gauss-Kronrod quadrature (default 1e-10). */
  relTol?: number
}

export interface GroupMeanOpacityResult {
  readonly lowerHz: number
  readonly upperHz: number
  readonly temperatureK: number
  readonly rhoKgM3: number
  /** Fraction of bolometric Planck energy B_ν in this band. */
  readonly planckBandFraction: number
  /** Fraction of bolometric Rosseland flux weight ∂B_ν/∂T in this band. */
  readonly rosselandBandFraction: number
  /** Planck group-mean linear absorption opacity α_{P,a}, m⁻¹. */
  readonly planckAbsorptionM1: number
  /** Planck group-mean linear scattering opacity α_{P,s}, m⁻¹. */
  readonly planckScatteringM1: number
  /** Planck group-mean linear extinction opacity α_{P,ext} = α_{P,a} + α_{P,s}, m⁻¹. */
  readonly planckExtinctionM1: number
  /** Rosseland group-mean linear total extinction opacity α_{R,ext}, m⁻¹. */
  readonly rosselandExtinctionM1: number
  /** Rosseland group-mean linear absorption opacity α_{R,a} (ignoring scattering), m⁻¹. */
  readonly rosselandAbsorptionM1: number
  /** Rosseland group-mean linear scattering opacity α_{R,s} (ignoring absorption), m⁻¹. */
  readonly rosselandScatteringM1: number
  /** Mass opacities κ = α / ρ, m² kg⁻¹. */
  readonly planckAbsorptionMassM2Kg: number
  readonly planckScatteringMassM2Kg: number
  readonly rosselandExtinctionMassM2Kg: number
  readonly rosselandAbsorptionMassM2Kg: number
  readonly rosselandScatteringMassM2Kg: number
  /** Number of bound-free photoionization edges detected inside (lowerHz, upperHz). */
  readonly boundFreeEdgesInBand: number
  /** True if all adaptive sub-interval integrals met tolerance. */
  readonly converged: boolean
}

/** Build sorted sub-interval breakpoints in x = hν/(kT) splitting at bound-free edges and smooth anchors. */
function buildIntegrationBreakpoints(
  xMin: number,
  xTop: number,
  edgeXs: readonly number[],
  shifted: boolean,
): number[] {
  const pts: number[] = [xMin, xTop]
  for (const xe of edgeXs) {
    if (xe > xMin * (1 + 1e-12) && xe < xTop * (1 - 1e-12)) pts.push(xe)
  }
  const anchors = shifted ? [xMin + 1, xMin + 5, xMin + 15] : [1e-4, 1e-2, 0.1, 1, 4, 12, 30]
  for (const a of anchors) {
    if (a > xMin && a < xTop) pts.push(a)
  }
  pts.sort((u, v) => u - v)
  const unique: number[] = [pts[0]!]
  for (let i = 1; i < pts.length; i++) {
    const prev = unique[unique.length - 1]!
    if (pts[i]! > prev + 1e-13 * Math.max(1, prev)) unique.push(pts[i]!)
  }
  return unique
}

/**
 * Capability 8b: Compute Planck and Rosseland group-mean opacities over any frequency band [lowerHz, upperHz)
 * (including [0, Infinity) for bolometric means) using edge-aware adaptive Gauss-Kronrod quadrature.
 *
 * Automatically detects all active bound-free thresholds inside the band and splits integration panels there
 * so jump discontinuities do not degrade quadrature accuracy. Handles extreme Wien tails (hν_min / kT > 650)
 * via shifted exponential quadrature without 0/0 underflow.
 */
export function groupMeanOpacities(options: GroupMeanOptions): GroupMeanOpacityResult {
  const {lowerHz, upperHz, rhoKgM3, temperatureK, relTol = 1e-10} = options
  if (!(Number.isFinite(lowerHz) && lowerHz >= 0 && upperHz > lowerHz && (Number.isFinite(upperHz) || upperHz === Infinity))) {
    throw new RangeError(`groupMeanOpacities: expected 0 <= lowerHz < upperHz (got [${lowerHz}, ${upperHz}))`)
  }
  assertPositiveFinite(rhoKgM3, 'rhoKgM3')
  assertPositiveFinite(temperatureK, 'temperatureK')
  assertPositiveFinite(relTol, 'relTol')

  const state = plasmaState({
    rhoKgM3,
    temperatureK,
    composition: options.composition,
    ionization: options.ionization,
    sahaMetalIonization: options.sahaMetalIonization,
  })

  const kTOverH = temperatureK / H_OVER_K
  const xMin = lowerHz === 0 ? 0 : lowerHz / kTOverH
  const xMaxRaw = upperHz === Infinity ? Infinity : upperHz / kTOverH
  const shifted = xMin > 650
  const xTop = shifted
    ? Math.min(xMaxRaw, xMin + 60)
    : Math.min(xMaxRaw, Math.max(xMin + 75, 75))

  const edgesHz = boundFreeThresholdsHz(state, options.boundFree, lowerHz, Math.min(upperHz, xTop * kTOverH))
  const edgeXs = edgesHz.map(nu => nu / kTOverH)
  const breaks = buildIntegrationBreakpoints(xMin, xTop, edgeXs, shifted)

  const fP = planckBandFraction(lowerHz, upperHz, temperatureK)
  const fR = rosselandBandFraction(lowerHz, upperHz, temperatureK)

  const evalAtX = (x: number) => plasmaOpacityAt(x * kTOverH, state, options)
  const wP = (x: number) => (shifted ? x ** 3 * Math.exp(-(x - xMin)) : planckWeight(x))
  const wR = (x: number) => (shifted ? x ** 4 * Math.exp(-(x - xMin)) : rosselandWeight(x))

  let converged = true
  const integratePieces = (fn: (x: number) => number): number => {
    let total = 0
    for (let i = 0; i < breaks.length - 1; i++) {
      const a = breaks[i]!
      const b = breaks[i + 1]!
      const res = integrateAdaptive(fn, a, b, {relTol, absTol: 0, maxPanels: 2000})
      if (!res.converged) converged = false
      total += res.value
    }
    return total
  }

  const denomP = shifted ? integratePieces(wP) : PI4_OVER_15 * fP
  const denomR = shifted ? integratePieces(wR) : FOUR_PI4_OVER_15 * fR

  // Quick check at band midpoint to detect identically-zero channels (avoids unnecessary 1/0 Rosseland probes)
  const midX = 0.5 * (breaks[0]! + breaks[breaks.length - 1]!)
  const probe = evalAtX(midX > 0 ? midX : 1)
  const hasFreeFree = (options.includeFreeFree ?? true) && state.electronDensityM3 > 0 && state.ionDensityM3 > 0
  const hasBoundFree = (options.boundFree?.enabled ?? true) && (
    state.hydrogenNeutralM3 > 0 ||
    state.heliumSingleIonM3 > 0 ||
    (options.boundFree?.hydrogenicMetals?.length ?? 0) > 0 ||
    (options.boundFree?.customEdges?.length ?? 0) > 0
  )
  const hasAbsorptionChannel = hasFreeFree || hasBoundFree || options.extraAbsorptionM1 !== undefined || probe.absorptionM1 > 0
  const hasScatteringChannel = (options.includeScattering ?? true) && state.electronDensityM3 > 0

  let planckAbsorptionM1 = 0
  let planckScatteringM1 = 0
  let rosselandAbsorptionM1 = 0
  let rosselandScatteringM1 = 0
  let rosselandExtinctionM1 = 0

  if (denomP > 0 && hasAbsorptionChannel) {
    planckAbsorptionM1 = integratePieces(x => evalAtX(x).absorptionM1 * wP(x)) / denomP
  }
  if (denomP > 0 && hasScatteringChannel) {
    if ((options.scatteringModel ?? 'klein-nishina') === 'thomson') {
      planckScatteringM1 = probe.scatteringM1
    } else {
      planckScatteringM1 = integratePieces(x => evalAtX(x).scatteringM1 * wP(x)) / denomP
    }
  }

  if (denomR > 0) {
    const harmonicMean = (pick: (pt: PlasmaOpacityPoint) => number): number => {
      let transparentWindow = false
      const invSum = integratePieces(x => {
        const val = pick(evalAtX(x))
        if (!(val > 0)) {
          transparentWindow = true
          return 0
        }
        return wR(x) / val
      })
      if (transparentWindow || !(invSum > 0) || !Number.isFinite(invSum)) return 0
      return denomR / invSum
    }

    if (hasAbsorptionChannel) {
      rosselandAbsorptionM1 = harmonicMean(pt => pt.absorptionM1)
    }
    if (hasScatteringChannel) {
      if ((options.scatteringModel ?? 'klein-nishina') === 'thomson') {
        rosselandScatteringM1 = probe.scatteringM1
      } else {
        rosselandScatteringM1 = harmonicMean(pt => pt.scatteringM1)
      }
    }
    if (hasAbsorptionChannel && hasScatteringChannel) {
      rosselandExtinctionM1 = harmonicMean(pt => pt.extinctionM1)
    } else if (hasScatteringChannel) {
      rosselandExtinctionM1 = rosselandScatteringM1
    } else if (hasAbsorptionChannel) {
      rosselandExtinctionM1 = rosselandAbsorptionM1
    }
  }

  const planckExtinctionM1 = planckAbsorptionM1 + planckScatteringM1

  return {
    lowerHz,
    upperHz,
    temperatureK,
    rhoKgM3,
    planckBandFraction: fP,
    rosselandBandFraction: fR,
    planckAbsorptionM1,
    planckScatteringM1,
    planckExtinctionM1,
    rosselandExtinctionM1,
    rosselandAbsorptionM1,
    rosselandScatteringM1,
    planckAbsorptionMassM2Kg: planckAbsorptionM1 / rhoKgM3,
    planckScatteringMassM2Kg: planckScatteringM1 / rhoKgM3,
    rosselandExtinctionMassM2Kg: rosselandExtinctionM1 / rhoKgM3,
    rosselandAbsorptionMassM2Kg: rosselandAbsorptionM1 / rhoKgM3,
    rosselandScatteringMassM2Kg: rosselandScatteringM1 / rhoKgM3,
    boundFreeEdgesInBand: edgesHz.length,
    converged,
  }
}

/** Capability 8c: Convenience wrapper for bolometric [0, Infinity) Planck and Rosseland mean opacities. */
export function bolometricMeanOpacities(
  options: Omit<GroupMeanOptions, 'lowerHz' | 'upperHz'>,
): GroupMeanOpacityResult {
  return groupMeanOpacities({...options, lowerHz: 0, upperHz: Infinity})
}
