// Stratospheric aerosols after an impact, fire or eruption: optical depth, sunlight at the ground and climate forcing
// (0.50, docs/guides/world.md#physics-aerosols). SI units; masses in kg spread evenly over an area in m².
//
// Optical depth (physics). A mass m of aerosol with mass extinction coefficient k spread over area A has optical depth
// τ = k m / A; removal is taken as exponential with e-folding lifetime T, τ(t) = τ₀ e^(−t/T).
// Coefficients (model, calibrated as one set with `./physics/energy-balance`, Doomsday docs/realism-0490.md §4):
//  - sulfate 2,500 m²/kg, 1 yr: Pinatubo's ~30 Tg of aerosol gave a peak global optical depth near 0.15 and decayed
//    with a ~1 yr e-folding time (McCormick, Thomason & Trepte 1995, Nature 373, 399);
//  - fine silicate dust 2,000 m²/kg (sub-micron), 1.5 yr: both chosen, with the dust source below, so that the K–Pg
//    fine dust of Senel et al. 2023 (Nature Geosci. 16, 1033) cools by their order of magnitude;
//  - soot 5,000 m²/kg, 4 yr: fresh black carbon absorbs 7.5 m²/g (Bond & Bergstrom 2006, Aerosol Sci. Tech. 40, 27);
//    5 m²/g makes 150 Tg cut global surface sunlight by about three quarters, the order of Robock et al. 2007 (JGR 112,
//    D13107); self-lofted soot stays for years (Robock et al. 2007; Bardeen et al. 2017, PNAS 114, E7415).
// Transmission (model). Scattering aerosols (dust, sulfate) dim the ground as 1 / (1 + βτ) with β = 0.15 (two-stream
// diffuse transmission, asymmetry about 0.8); absorbing soot as e^(−τ). Sunlight at the ground is the product.
// Forcing (model). The climate feels sunlight that is reflected more than sunlight absorbed aloft, part of which comes
// back as longwave. Each kind takes away an efficacy ε of what it removes: the absorbed share is
// Π (1 − ε (1 − T_kind)), ε = 0.8 for sulfate, 0.4 for dust and soot (calibrated with the box model; see the table in
// docs/guides/world.md#physics-aerosols).
//
// Impact sources (model, `impactAerosolLoading`). Fine dust is 0.5 % of the excavated mass (about 2,000 Gt for a
// Chicxulub-sized crater, Senel et al. 2023). Sulfur comes from the impactor (chondrite 2 %, iron 1 % troilite, ice
// 0.5 %) and from vaporised sea water (0.09 %, 2.7 g/kg sulfate), at most ten impactor masses of it; sulfate aerosol
// is four times the sulfur mass (H₂SO₄ · H₂O). Evaporite targets like Chicxulub's, which released most of its sulfur
// (Brugger et al. 2017, GRL 44, 419), are not modelled. Soot is 5 % of the burned carbon (half that for fires that
// stay regional). Dust and sulfate reach the whole stratosphere in a share that rises as log₁₀ E from none at 10⁴ Mt
// to all at 10⁸ Mt, after the global-effect thresholds of Toon et al. 1997 (Rev. Geophys. 35, 41), times the share of
// the plume that reaches the stratosphere.
// Layers: τ = km/A is physics; every coefficient here is a model. Limits: one global layer, no latitude or season, no
// coagulation (large loadings fall out faster: Pierazzo et al. 2003), no chemistry.

export type AerosolKind = 'sulfate' | 'dust' | 'soot'

export interface AerosolOptics {
  /** Mass extinction coefficient, m²/kg. */
  readonly extinctionM2Kg: number
  /** e-folding lifetime, s. */
  readonly lifetimeS: number
  /** Share of the sunlight it removes that the climate feels, 0 to 1. */
  readonly efficacy: number
  /** Scatters (1 / (1 + βτ)) rather than absorbs (e^(−τ)). */
  readonly scattering: boolean
}

const YEAR_S = 365.25 * 86400
/** Coefficients of the impact-aerosol model (see the module notes). */
export const IMPACT_AEROSOL_OPTICS: Readonly<Record<AerosolKind, AerosolOptics>> = Object.freeze({
  sulfate: Object.freeze({extinctionM2Kg: 2500, lifetimeS: YEAR_S, efficacy: .8, scattering: true}),
  dust: Object.freeze({extinctionM2Kg: 2000, lifetimeS: 1.5 * YEAR_S, efficacy: .4, scattering: true}),
  soot: Object.freeze({extinctionM2Kg: 5000, lifetimeS: 4 * YEAR_S, efficacy: .4, scattering: false}),
})
/** β of the scattering transmission 1 / (1 + βτ). */
export const AEROSOL_BACKSCATTER = .15

/** Aerosol masses, kg. A missing kind counts as none. */
export interface AerosolLoading {
  sulfateKg?: number
  dustKg?: number
  sootKg?: number
}

export interface AerosolTransmission {
  sulfate: number
  dust: number
  soot: number
  /** Share of normal sunlight at the ground: the product of the three. */
  sunlight: number
}

const KINDS: readonly AerosolKind[] = ['sulfate', 'dust', 'soot']
const massOf = (loading: AerosolLoading, kind: AerosolKind) => loading[`${kind}Kg`] ?? 0

function check(loading: AerosolLoading, areaM2: number, seconds: number) {
  if (!(areaM2 > 0 && Number.isFinite(areaM2)) || !(seconds >= 0) || KINDS.some(kind => !(massOf(loading, kind) >= 0 && Number.isFinite(massOf(loading, kind)))))
    throw new RangeError('Aerosols need non-negative finite masses, a positive area and a non-negative time')
}

/** Optical depth of `massKg` of one kind spread over `areaM2`, `seconds` after injection. */
export function aerosolOpticalDepth(massKg: number, areaM2: number, kind: AerosolKind | AerosolOptics, seconds = 0): number {
  const optics = typeof kind === 'string' ? IMPACT_AEROSOL_OPTICS[kind] : kind
  if (!optics || !(massKg >= 0) || !(areaM2 > 0) || !(seconds >= 0)) throw new RangeError('Aerosol optical depth needs a known kind, non-negative mass and time and positive area')
  return optics.extinctionM2Kg * massKg * Math.exp(-seconds / optics.lifetimeS) / areaM2
}

const transmissionOf = (optics: AerosolOptics, tau: number) => optics.scattering ? 1 / (1 + AEROSOL_BACKSCATTER * tau) : Math.exp(-tau)

/** Transmission of each kind and the sunlight at the ground, `seconds` after injection. */
export function aerosolTransmission(loading: AerosolLoading, areaM2: number, seconds = 0,
  optics: Readonly<Record<AerosolKind, AerosolOptics>> = IMPACT_AEROSOL_OPTICS): AerosolTransmission {
  check(loading, areaM2, seconds)
  const out = {sunlight: 1} as AerosolTransmission
  for (const kind of KINDS) {
    const o = optics[kind], tau = o.extinctionM2Kg * massOf(loading, kind) * Math.exp(-seconds / o.lifetimeS) / areaM2
    out[kind] = transmissionOf(o, tau)
  }
  // Fixed order (dust, sulfate, soot), as calibrated.
  out.sunlight = out.dust * out.sulfate * out.soot
  return out
}

/** Share of the normal absorbed sunlight the climate feels, `seconds` after injection (model; see the module notes). */
export function aerosolForcingShare(loading: AerosolLoading, areaM2: number, seconds = 0,
  optics: Readonly<Record<AerosolKind, AerosolOptics>> = IMPACT_AEROSOL_OPTICS): number {
  const t = aerosolTransmission(loading, areaM2, seconds, optics)
  return (1 - optics.dust.efficacy * (1 - t.dust)) * (1 - optics.sulfate.efficacy * (1 - t.sulfate)) * (1 - optics.soot.efficacy * (1 - t.soot))
}

/** Soot mass, kg, that alone would dim the ground to `sunlight` over `areaM2` (a common scale for loadings). */
export function sootEquivalentKg(sunlight: number, areaM2: number, optics: AerosolOptics = IMPACT_AEROSOL_OPTICS.soot): number {
  if (!(sunlight >= 0 && sunlight <= 1) || !(areaM2 > 0)) throw new RangeError('Soot equivalent needs a sunlight share in [0, 1] and a positive area')
  return Math.max(0, -Math.log(Math.max(1e-300, sunlight))) * areaM2 / optics.extinctionM2Kg
}

/** Sulfur mass fraction of impactor materials (model; see the module notes). */
export const IMPACTOR_SULFUR = Object.freeze({stony: .02, iron: .01, icy: .005})
/** Sulfur mass fraction of sea water. */
export const SEAWATER_SULFUR = 9e-4

export interface ImpactAerosolSources {
  energyJ: number
  /** Mass the crater excavated, kg (0 without a crater). */
  excavatedKg: number
  impactorMassKg: number
  /** Sulfur mass fraction of the impactor (`IMPACTOR_SULFUR`). */
  impactorSulfur: number
  /** Sea water vaporised, kg. Default 0. */
  seawaterVaporKg?: number
  /** Carbon burned in fires, kg. Default 0. */
  burnedCarbonKg?: number
  /** Fires spread over the world (soot lofted in full) rather than regional (half). Default false. */
  globalFires?: boolean
  /** Share of the plume that reaches the stratosphere, 0 to 1. Default 1. */
  stratosphereShare?: number
  /** Fine dust over excavated mass. Default 0.005. */
  fineDustShare?: number
  /** Soot over burned carbon. Default 0.05. */
  sootYield?: number
}

const MT_J = 4.184e15
/** Share of an impact's dust and sulfate spread around the world: log₁₀ E from 10⁴ to 10⁸ Mt (model, Toon et al. 1997). */
export function globalAerosolShare(energyJ: number, stratosphereShare = 1): number {
  if (!(energyJ > 0) || !(stratosphereShare >= 0 && stratosphereShare <= 1)) throw new RangeError('Global share needs positive energy and a stratosphere share in [0, 1]')
  return Math.min(1, Math.max(0, Math.log10(energyJ / MT_J / 1e4) / 4)) * stratosphereShare
}

/** Stratospheric aerosol loading of an impact (model; see the module notes). */
export function impactAerosolLoading(input: ImpactAerosolSources): Required<AerosolLoading> {
  const vapor = input.seawaterVaporKg ?? 0, carbon = input.burnedCarbonKg ?? 0
  const dustShare = input.fineDustShare ?? .005, sootYield = input.sootYield ?? .05
  if (![input.excavatedKg, input.impactorMassKg, input.impactorSulfur, vapor, carbon, dustShare, sootYield].every(v => v >= 0 && Number.isFinite(v)))
    throw new RangeError('Impact aerosol sources must be finite and non-negative')
  const spread = globalAerosolShare(input.energyJ, input.stratosphereShare ?? 1)
  return {
    dustKg: dustShare * input.excavatedKg * spread,
    sootKg: carbon * sootYield * (input.globalFires ? 1 : .5),
    sulfateKg: (input.impactorSulfur * input.impactorMassKg + SEAWATER_SULFUR * Math.min(vapor, 10 * input.impactorMassKg)) * 4 * spread,
  }
}
