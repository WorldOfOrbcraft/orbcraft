// Optical depths, thermalization depth, modified blackbody emergence (Capability 6),
// and monochromatic / Rosseland photosphere locators (Capability 7).
//
// Reuses planckSpecificIntensity from transfer.ts and integrateAdaptive from transferQuadrature.ts.

import {planckSpecificIntensity} from './transfer'
import {integrateAdaptive} from './transferQuadrature'
import {
  assertNonNegativeFinite,
  assertPositiveFinite,
  plasmaState,
  type PlasmaOpacityModelOptions,
  type PlasmaState,
} from './plasmaOpacityTypes'
import {bolometricMeanOpacities, plasmaOpacityAt} from './plasmaOpacityMixture'

// ───────────────────────── Spatial profile types ─────────────────────────

/** Local thermodynamic sample along a 1D path (e.g. vertical disk column or radial ray). */
export interface PlasmaPathPoint {
  /** Coordinate along path from observer/surface inward, m (strictly increasing in profiles). */
  readonly positionM: number
  /** Mass density ρ, kg m⁻³ (> 0). */
  readonly rhoKgM3: number
  /** Temperature T, K (> 0). */
  readonly temperatureK: number
}

export type ContinuousPlasmaProfile = (positionM: number) => {
  readonly rhoKgM3: number
  readonly temperatureK: number
}

// ───────────────────────── Capability 6: Optical Depths & Modified Blackbody ─────────────────────────

export interface PlasmaOpticalDepthResult {
  readonly frequencyHz: number
  readonly pathLengthM: number
  /** True absorption optical depth τ_{ν,a} = ∫ α_{ν,a} ds. */
  readonly absorptionDepth: number
  /** Electron scattering optical depth τ_{ν,s} = ∫ α_{ν,s} ds. */
  readonly scatteringDepth: number
  /** Total extinction optical depth τ_{ν,ext} = τ_{ν,a} + τ_{ν,s}. */
  readonly extinctionDepth: number
  /** Effective (thermalization) optical depth τ_{ν,eff} = ∫ √(α_{ν,a} (α_{ν,a} + α_{ν,s})) ds (R&L eq. 1.98). */
  readonly effectiveDepth: number
  /** Direct-beam extinction transmittance exp(−τ_{ν,ext}). */
  readonly transmittance: number
  /** True if τ_{ν,eff} >= 1 (photons thermalize to LTE before escaping). */
  readonly effectivelyThick: boolean
  /** True if τ_{ν,ext} >= 1 (photons scatter or absorb before escaping). */
  readonly opticallyThick: boolean
}

function makeState(rhoKgM3: number, temperatureK: number, options: PlasmaOpacityModelOptions): PlasmaState {
  return plasmaState({
    rhoKgM3,
    temperatureK,
    composition: options.composition,
    ionization: options.ionization,
    sahaMetalIonization: options.sahaMetalIonization,
  })
}

/**
 * Capability 6a: Integrate monochromatic absorption, scattering, total extinction, and effective
 * thermalization optical depths along a continuous 1D path `s ∈ [startM, endM]` using adaptive
 * Gauss-Kronrod quadrature.
 */
export function integratePlasmaOpticalDepth(options: {
  frequencyHz: number
  startM: number
  endM: number
  profile: ContinuousPlasmaProfile
  model?: PlasmaOpacityModelOptions
  relTol?: number
}): PlasmaOpticalDepthResult {
  const {frequencyHz, startM, endM, profile, model = {}, relTol = 1e-10} = options
  assertPositiveFinite(frequencyHz, 'frequencyHz')
  if (!(Number.isFinite(startM) && Number.isFinite(endM) && endM >= startM)) {
    throw new RangeError(`integratePlasmaOpticalDepth: expected finite startM <= endM (got [${startM}, ${endM}])`)
  }
  const pathLengthM = endM - startM
  if (pathLengthM === 0) {
    return {
      frequencyHz,
      pathLengthM: 0,
      absorptionDepth: 0,
      scatteringDepth: 0,
      extinctionDepth: 0,
      effectiveDepth: 0,
      transmittance: 1,
      effectivelyThick: false,
      opticallyThick: false,
    }
  }
  const evalAt = (s: number) => {
    const p = profile(s)
    return plasmaOpacityAt(frequencyHz, makeState(p.rhoKgM3, p.temperatureK, model), model)
  }
  const tauA = integrateAdaptive(s => evalAt(s).absorptionM1, startM, endM, {relTol}).value
  const tauS = integrateAdaptive(s => evalAt(s).scatteringM1, startM, endM, {relTol}).value
  const tauEff = integrateAdaptive(s => evalAt(s).effectiveAbsorptionM1, startM, endM, {relTol}).value
  const tauExt = tauA + tauS
  return {
    frequencyHz,
    pathLengthM,
    absorptionDepth: tauA,
    scatteringDepth: tauS,
    extinctionDepth: tauExt,
    effectiveDepth: tauEff,
    transmittance: tauExt > 745 ? 0 : Math.exp(-tauExt),
    effectivelyThick: tauEff >= 1,
    opticallyThick: tauExt >= 1,
  }
}

/** Validate discrete path samples without mutating the input array. */
function validateDiscreteProfile(samples: readonly PlasmaPathPoint[]): void {
  if (samples.length < 2) {
    throw new RangeError('Discrete plasma profile requires at least 2 points')
  }
  for (let i = 0; i < samples.length; i++) {
    const pt = samples[i]!
    if (!Number.isFinite(pt.positionM)) throw new RangeError(`Sample ${i} has non-finite positionM`)
    assertPositiveFinite(pt.rhoKgM3, `samples[${i}].rhoKgM3`)
    assertPositiveFinite(pt.temperatureK, `samples[${i}].temperatureK`)
    if (i > 0 && !(pt.positionM > samples[i - 1]!.positionM)) {
      throw new RangeError(`Discrete plasma profile positions must strictly increase at index ${i}`)
    }
  }
}

/**
 * Capability 6b: Integrate monochromatic optical depths along a discrete sorted profile of plasma states
 * using trapezoidal quadrature (second-order accurate; never mutates input).
 */
export function integratePlasmaOpticalDepthProfile(
  frequencyHz: number,
  samples: readonly PlasmaPathPoint[],
  model: PlasmaOpacityModelOptions = {},
): PlasmaOpticalDepthResult {
  assertPositiveFinite(frequencyHz, 'frequencyHz')
  validateDiscreteProfile(samples)

  let tauA = 0
  let tauS = 0
  let tauEff = 0
  let prev = plasmaOpacityAt(frequencyHz, makeState(samples[0]!.rhoKgM3, samples[0]!.temperatureK, model), model)

  for (let i = 1; i < samples.length; i++) {
    const ds = samples[i]!.positionM - samples[i - 1]!.positionM
    const cur = plasmaOpacityAt(frequencyHz, makeState(samples[i]!.rhoKgM3, samples[i]!.temperatureK, model), model)
    tauA += 0.5 * (prev.absorptionM1 + cur.absorptionM1) * ds
    tauS += 0.5 * (prev.scatteringM1 + cur.scatteringM1) * ds
    tauEff += 0.5 * (prev.effectiveAbsorptionM1 + cur.effectiveAbsorptionM1) * ds
    prev = cur
  }

  const tauExt = tauA + tauS
  const pathLengthM = samples[samples.length - 1]!.positionM - samples[0]!.positionM
  return {
    frequencyHz,
    pathLengthM,
    absorptionDepth: tauA,
    scatteringDepth: tauS,
    extinctionDepth: tauExt,
    effectiveDepth: tauEff,
    transmittance: tauExt > 745 ? 0 : Math.exp(-tauExt),
    effectivelyThick: tauEff >= 1,
    opticallyThick: tauExt >= 1,
  }
}

export interface ModifiedBlackbodyResult {
  readonly frequencyHz: number
  readonly temperatureK: number
  /** Planck blackbody specific intensity B_ν(T), W m⁻² Hz⁻¹ sr⁻¹. */
  readonly blackbodyIntensityWm2HzSr: number
  /** Hemispheric Planck blackbody flux π B_ν(T), W m⁻² Hz⁻¹. */
  readonly blackbodyFluxWm2Hz: number
  /** Modified blackbody emergent flux F_ν [W m⁻² Hz⁻¹] (two-stream, Rybicki & Lightman eq. 1.119). */
  readonly emergentFluxWm2Hz: number
  /** Angle-averaged emergent intensity F_ν / π, W m⁻² Hz⁻¹ sr⁻¹. */
  readonly emergentIntensityWm2HzSr: number
  /** Suppression factor F_ν / (π B_ν(T)) ∈ [0, 1]. */
  readonly suppressionFactor: number
  /** Photon destruction probability ε_ν = α_{ν,a} / (α_{ν,a} + α_{ν,s}). */
  readonly destructionProbability: number
}

/**
 * Capability 6c: Two-stream / Eddington modified blackbody emergent flux [W m⁻² Hz⁻¹] for an isothermal
 * scattering + absorbing atmosphere (Rybicki & Lightman 1979 §1.7, eq. 1.119; Felten & Rees 1972):
 *
 *   Semi-infinite: F_ν = [2 √ε_ν / (1 + √ε_ν)] π B_ν(T),
 *   Finite symmetric slab (half-thickness `halfThicknessM`):
 *     F_ν = [2 √ε_ν tanh(√3 τ_{eff,half}) / (1 + √ε_ν tanh(√3 τ_{eff,half}))] π B_ν(T),
 *
 * where ε_ν = α_{ν,a} / (α_{ν,a} + α_{ν,s}) and τ_{eff,half} = α_{ν,eff} × halfThicknessM.
 * Reproduces exact π B_ν(T) for pure absorption (ε_ν = 1, τ → ∞) and 2√ε_ν π B_ν(T) in the
 * scattering-dominated effectively-thick regime (ε_ν ≪ 1, τ_{eff,half} ≫ 1).
 *
 * Validity: isothermal homogeneous slab, coherent isotropic scattering (no Compton frequency shift).
 */
export function modifiedBlackbodyFluxWm2Hz(
  nuHz: number,
  state: PlasmaState,
  options: PlasmaOpacityModelOptions & { readonly halfThicknessM?: number } = {},
): ModifiedBlackbodyResult {
  assertPositiveFinite(nuHz, 'nuHz')
  const halfThicknessM = options.halfThicknessM ?? Infinity
  if (!(halfThicknessM > 0 && (Number.isFinite(halfThicknessM) || halfThicknessM === Infinity))) {
    throw new RangeError(`halfThicknessM must be > 0 or Infinity (got ${halfThicknessM})`)
  }
  const pt = plasmaOpacityAt(nuHz, state, options)
  const bNu = planckSpecificIntensity(nuHz, state.temperatureK)
  const bbFlux = Math.PI * bNu
  const eps = pt.destructionProbability

  let suppressionFactor = 0
  if (eps > 0) {
    const sqrtEps = Math.sqrt(eps)
    const tanhTerm = Number.isFinite(halfThicknessM)
      ? Math.tanh(Math.sqrt(3) * pt.effectiveAbsorptionM1 * halfThicknessM)
      : 1
    suppressionFactor = (2 * sqrtEps * tanhTerm) / (1 + sqrtEps * tanhTerm)
  }

  const emergentFluxWm2Hz = suppressionFactor * bbFlux
  return {
    frequencyHz: nuHz,
    temperatureK: state.temperatureK,
    blackbodyIntensityWm2HzSr: bNu,
    blackbodyFluxWm2Hz: bbFlux,
    emergentFluxWm2Hz,
    emergentIntensityWm2HzSr: suppressionFactor * bNu,
    suppressionFactor,
    destructionProbability: eps,
  }
}

/** Convenience wrapper returning the angle-averaged modified blackbody intensity F_ν / π [W m⁻² Hz⁻¹ sr⁻¹]. */
export function modifiedBlackbodyIntensity(
  nuHz: number,
  state: PlasmaState,
  options: PlasmaOpacityModelOptions & { readonly halfThicknessM?: number } = {},
): number {
  return modifiedBlackbodyFluxWm2Hz(nuHz, state, options).emergentIntensityWm2HzSr
}

// ───────────────────────── Capability 7: Photosphere & Thermalization Surface Locator ─────────────────────────

/** Which optical depth defines the photosphere surface. */
export type PhotosphereCriterion = 'extinction' | 'effective' | 'absorption' | 'scattering'

export interface PhotosphereResult {
  readonly criterion: PhotosphereCriterion | 'rosseland'
  readonly frequencyHz: number | null
  readonly targetOpticalDepth: number
  /** True if the profile reaches `targetOpticalDepth` inside the domain; false if optically thin. */
  readonly reached: boolean
  /** Total optical depth across the full path. */
  readonly totalOpticalDepth: number
  /** Coordinate of the photosphere, m (null if not reached). */
  readonly positionM: number | null
  /** Local gas temperature at the photosphere, K (null if not reached). */
  readonly temperatureK: number | null
  /** Local gas mass density at the photosphere, kg m⁻³ (null if not reached). */
  readonly rhoKgM3: number | null
  /** Local single-scattering albedo ω_ν at the photosphere (null for Rosseland or when not reached). */
  readonly singleScatteringAlbedo: number | null
}

/** Exact root of linear-segment trapezoidal integral ½(a0 + a(u)) u = rem, a(u) = a0 + (a1 - a0)(u / ds). */
function solveSegmentCrossing(a0: number, a1: number, ds: number, rem: number): number {
  if (rem <= 0) return 0
  const slope = (a1 - a0) / ds
  if (Math.abs(slope) * ds <= 1e-14 * Math.max(a0, a1, 1e-300)) {
    const avg = 0.5 * (a0 + a1)
    return avg > 0 ? Math.min(ds, rem / avg) : 0
  }
  // ½ slope * u² + a0 * u - rem = 0  ⇒  u = 2 rem / (a0 + sqrt(a0² + 2 slope rem))
  const disc = Math.max(0, a0 * a0 + 2 * slope * rem)
  return Math.min(ds, (2 * rem) / (a0 + Math.sqrt(disc)))
}

function pickAlpha(criterion: PhotosphereCriterion, pt: ReturnType<typeof plasmaOpacityAt>): number {
  if (criterion === 'extinction') return pt.extinctionM1
  if (criterion === 'effective') return pt.effectiveAbsorptionM1
  if (criterion === 'absorption') return pt.absorptionM1
  if (criterion === 'scattering') return pt.scatteringM1
  throw new RangeError(`Unknown photosphere criterion: ${String(criterion)}`)
}

export interface LocatePhotosphereOptions {
  /** Monochromatic frequency ν, Hz (> 0). */
  frequencyHz: number
  /** Optical depth criterion; default `'extinction'` (last scattering + absorption surface). */
  criterion?: PhotosphereCriterion
  /** Target optical depth τ_target (default 2/3, Eddington-Barbier photosphere). */
  targetOpticalDepth?: number
  /** Discrete profile sorted from observer/surface inward (provide either `samples` or continuous range). */
  samples?: readonly PlasmaPathPoint[]
  /** Continuous profile start coordinate, m (required when `profile` is provided). */
  startM?: number
  /** Continuous profile end coordinate, m (required when `profile` is provided). */
  endM?: number
  /** Continuous thermodynamic profile along path. */
  profile?: ContinuousPlasmaProfile
  model?: PlasmaOpacityModelOptions
  /** Relative coordinate tolerance for continuous bisection (default 1e-9). */
  relTol?: number
}

/**
 * Capability 7a: Locate the monochromatic photosphere or thermalization surface where the chosen
 * optical depth (`'extinction'`, `'effective'`, `'absorption'`, or `'scattering'`) reaches
 * `targetOpticalDepth` (default 2/3) along either a discrete sorted profile or a continuous profile.
 */
export function locatePlasmaPhotosphere(options: LocatePhotosphereOptions): PhotosphereResult {
  const {
    frequencyHz,
    criterion = 'extinction',
    targetOpticalDepth = 2 / 3,
    samples,
    profile,
    model = {},
    relTol = 1e-9,
  } = options
  assertPositiveFinite(frequencyHz, 'frequencyHz')
  assertPositiveFinite(targetOpticalDepth, 'targetOpticalDepth')
  assertPositiveFinite(relTol, 'relTol')

  if (samples) {
    validateDiscreteProfile(samples)
    let cumTau = 0
    let prevPt = plasmaOpacityAt(frequencyHz, makeState(samples[0]!.rhoKgM3, samples[0]!.temperatureK, model), model)
    let prevAlpha = pickAlpha(criterion, prevPt)

    for (let i = 1; i < samples.length; i++) {
      const s0 = samples[i - 1]!
      const s1 = samples[i]!
      const ds = s1.positionM - s0.positionM
      const curPt = plasmaOpacityAt(frequencyHz, makeState(s1.rhoKgM3, s1.temperatureK, model), model)
      const curAlpha = pickAlpha(criterion, curPt)
      const segTau = 0.5 * (prevAlpha + curAlpha) * ds

      if (cumTau + segTau >= targetOpticalDepth) {
        const rem = targetOpticalDepth - cumTau
        const u = solveSegmentCrossing(prevAlpha, curAlpha, ds, rem)
        const frac = u / ds
        const positionM = s0.positionM + u
        const rhoKgM3 = s0.rhoKgM3 + frac * (s1.rhoKgM3 - s0.rhoKgM3)
        const temperatureK = s0.temperatureK + frac * (s1.temperatureK - s0.temperatureK)
        const localPt = plasmaOpacityAt(frequencyHz, makeState(rhoKgM3, temperatureK, model), model)

        // Accumulate remaining optical depth for exact `totalOpticalDepth`
        let totalTau = cumTau + segTau
        let pA = curAlpha
        for (let j = i + 1; j < samples.length; j++) {
          const nextPt = plasmaOpacityAt(
            frequencyHz,
            makeState(samples[j]!.rhoKgM3, samples[j]!.temperatureK, model),
            model,
          )
          const nA = pickAlpha(criterion, nextPt)
          totalTau += 0.5 * (pA + nA) * (samples[j]!.positionM - samples[j - 1]!.positionM)
          pA = nA
        }

        return {
          criterion,
          frequencyHz,
          targetOpticalDepth,
          reached: true,
          totalOpticalDepth: totalTau,
          positionM,
          temperatureK,
          rhoKgM3,
          singleScatteringAlbedo: localPt.singleScatteringAlbedo,
        }
      }

      cumTau += segTau
      prevPt = curPt
      prevAlpha = curAlpha
    }

    return {
      criterion,
      frequencyHz,
      targetOpticalDepth,
      reached: false,
      totalOpticalDepth: cumTau,
      positionM: null,
      temperatureK: null,
      rhoKgM3: null,
      singleScatteringAlbedo: null,
    }
  }

  if (!profile || options.startM === undefined || options.endM === undefined) {
    throw new RangeError('locatePlasmaPhotosphere: provide either `samples` or `{profile, startM, endM}`')
  }
  const {startM, endM} = options
  if (!(Number.isFinite(startM) && Number.isFinite(endM) && endM > startM)) {
    throw new RangeError(`locatePlasmaPhotosphere: expected finite startM < endM (got [${startM}, ${endM}])`)
  }
  const alphaAt = (s: number) => {
    const p = profile(s)
    return pickAlpha(criterion, plasmaOpacityAt(frequencyHz, makeState(p.rhoKgM3, p.temperatureK, model), model))
  }
  const quadTol = Math.min(relTol * 0.1, 1e-10)
  const totalOpticalDepth = integrateAdaptive(alphaAt, startM, endM, {relTol: quadTol}).value
  if (totalOpticalDepth < targetOpticalDepth) {
    return {
      criterion,
      frequencyHz,
      targetOpticalDepth,
      reached: false,
      totalOpticalDepth,
      positionM: null,
      temperatureK: null,
      rhoKgM3: null,
      singleScatteringAlbedo: null,
    }
  }

  let lo = startM
  let hi = endM
  let tauLo = 0
  const span = endM - startM
  for (let it = 0; it < 60; it++) {
    const mid = 0.5 * (lo + hi)
    const dTau = integrateAdaptive(alphaAt, lo, mid, {relTol: quadTol}).value
    const tauMid = tauLo + dTau
    if (tauMid < targetOpticalDepth) {
      lo = mid
      tauLo = tauMid
    } else {
      hi = mid
    }
    if (hi - lo <= relTol * Math.max(span, Math.abs(mid))) break
  }

  const positionM = 0.5 * (lo + hi)
  const local = profile(positionM)
  const localPt = plasmaOpacityAt(frequencyHz, makeState(local.rhoKgM3, local.temperatureK, model), model)
  return {
    criterion,
    frequencyHz,
    targetOpticalDepth,
    reached: true,
    totalOpticalDepth,
    positionM,
    temperatureK: local.temperatureK,
    rhoKgM3: local.rhoKgM3,
    singleScatteringAlbedo: localPt.singleScatteringAlbedo,
  }
}

/**
 * Capability 7b: Compute the frequency-dependent photosphere location across an array of frequencies,
 * returning one `PhotosphereResult` per frequency without mutating `frequenciesHz`.
 */
export function locatePhotosphereSpectrum(
  frequenciesHz: ArrayLike<number>,
  options: Omit<LocatePhotosphereOptions, 'frequencyHz'>,
): PhotosphereResult[] {
  const results: PhotosphereResult[] = []
  for (let i = 0; i < frequenciesHz.length; i++) {
    results.push(locatePlasmaPhotosphere({...options, frequencyHz: frequenciesHz[i]!}))
  }
  return results
}

/**
 * Capability 7c: Locate the bolometric Rosseland photosphere where ∫ α_{R,ext}(s) ds = targetOpticalDepth
 * (default 2/3) along a discrete sorted plasma profile.
 */
export function locateRosselandPhotosphere(options: {
  samples: readonly PlasmaPathPoint[]
  targetOpticalDepth?: number
  model?: PlasmaOpacityModelOptions
  relTol?: number
}): PhotosphereResult {
  const {samples, targetOpticalDepth = 2 / 3, model = {}, relTol = 1e-8} = options
  assertPositiveFinite(targetOpticalDepth, 'targetOpticalDepth')
  assertNonNegativeFinite(relTol, 'relTol')
  validateDiscreteProfile(samples)

  const alphaR = samples.map(
    pt => bolometricMeanOpacities({...model, rhoKgM3: pt.rhoKgM3, temperatureK: pt.temperatureK, relTol}).rosselandExtinctionM1,
  )

  let cumTau = 0
  let foundIndex = -1
  let crossingU = 0
  for (let i = 1; i < samples.length; i++) {
    const ds = samples[i]!.positionM - samples[i - 1]!.positionM
    const segTau = 0.5 * (alphaR[i - 1]! + alphaR[i]!) * ds
    if (foundIndex < 0 && cumTau + segTau >= targetOpticalDepth) {
      foundIndex = i
      crossingU = solveSegmentCrossing(alphaR[i - 1]!, alphaR[i]!, ds, targetOpticalDepth - cumTau)
    }
    cumTau += segTau
  }

  if (foundIndex < 0) {
    return {
      criterion: 'rosseland',
      frequencyHz: null,
      targetOpticalDepth,
      reached: false,
      totalOpticalDepth: cumTau,
      positionM: null,
      temperatureK: null,
      rhoKgM3: null,
      singleScatteringAlbedo: null,
    }
  }

  const s0 = samples[foundIndex - 1]!
  const s1 = samples[foundIndex]!
  const frac = crossingU / (s1.positionM - s0.positionM)
  return {
    criterion: 'rosseland',
    frequencyHz: null,
    targetOpticalDepth,
    reached: true,
    totalOpticalDepth: cumTau,
    positionM: s0.positionM + crossingU,
    temperatureK: s0.temperatureK + frac * (s1.temperatureK - s0.temperatureK),
    rhoKgM3: s0.rhoKgM3 + frac * (s1.rhoKgM3 - s0.rhoKgM3),
    singleScatteringAlbedo: null,
  }
}
