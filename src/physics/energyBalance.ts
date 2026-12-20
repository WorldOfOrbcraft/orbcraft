// Global energy balance in three boxes and the long-term warming of a carbon pulse (0.50,
// docs/guides/world.md#physics-energy-balance). SI units; temperatures are anomalies in K from the starting climate.
//
// Boxes (model). Land (heat capacity C_L per m² of land), an ocean mixed layer of depth h_m and a deep ocean of depth
// h_d (ρc = 4.18 MJ/(m³ K)). Outgoing longwave radiation is Budyko's A + B T with B = 2.09 W/(m² K) (North, Cahalan &
// Coakley 1981, Rev. Geophys. 19, 91), planetary albedo 0.3, so a box with anomaly T and forcing F (W/m²) obeys
// C dT/dt = F − B T + exchange. The mixed layer exchanges heat with the deep ocean at γ = 0.7 W/(m² K) (two-layer fits
// of Held et al. 2010, J. Climate 23, 2418); when it is colder than the deep water it overturns, modelled as γ = 8.
// Land and ocean exchange heat through the atmosphere at 4 W/(m² K), weighted by the other surface's share (model).
// Each box steps by backward Euler (stable at long steps) with the others at the step's start: steps of one day for
// the first two years, ten days to thirty years, a quarter year after.
// Forcing. Sunlight absorbed is S/4 (1 − α) times the share the aerosols let the climate feel (`aerosolForcingShare`),
// plus the warming of extra CO₂ turned into a forcing through B.
// CO₂ (physics fit). The airborne share of a pulse follows the multi-model impulse response of Joos et al. 2013 (Atmos.
// Chem. Phys. 13, 2793): a₀ + Σ aᵢ e^(−t/τᵢ) with a = 0.2173, 0.2240, 0.2824, 0.2763 and τ = 394.4, 36.54, 4.304 yr. Their
// permanent share a₀ is removed here by silicate weathering on 10⁵ yr (Archer et al. 2009, Annu. Rev. Earth Planet.
// Sci. 37, 117). Warming is S log₂(1 + ΔC / C₀) with climate sensitivity S = 3 K per doubling (IPCC AR6 WG1 best
// estimate) and C₀ = 590 Gt C of pre-industrial air.
// Readings (after Toon et al. 1997, Rev. Geophys. 35, 41, and Xia et al. 2022, Nature Food 3, 586): darkness while
// sunlight at the ground is below 1 % (photosynthesis stops), crop failure while it is below 50 % or land is 5 K or
// more below normal, the sky clear once sunlight is back above 90 %, recovery once the global anomaly is within 1 K.
// Calibrated as one set with `./physics/aerosols` (table in docs/guides/world.md#physics-energy-balance): Pinatubo
// 30 Tg sulfate −0.33 K (observed about −0.3 to −0.5 K), 150 Tg soot −9.7 K (Robock et al. 2007: −7 to −10 K), 15,000 Tg
// soot land −27 K and ocean −13 K (Bardeen et al. 2017: −28 K and −11 K), 2,000 Gt dust −16 K (Senel et al. 2023:
// about −15 K), 100 Gt sulfur −30 K (Brugger et al. 2017: about −26 K).
// Layers: the Budyko law, heat capacities and the CO₂ response are physics fits; the box layout, overturning and
// coupling are a model. Limits: no seasons, latitudes, sea ice or cloud feedback; order of magnitude and time scales
// only.

const YEAR_S = 365.25 * 86400

export interface BoxClimateParameters {
  /** Planetary albedo. Default 0.3. */
  readonly albedo: number
  /** B of the outgoing longwave A + B T, W/(m² K). Default 2.09. */
  readonly olrSlopeWm2K: number
  /** Land heat capacity, J/(m² K). Default 10⁷. */
  readonly landHeatCapacity: number
  /** Ocean mixed layer depth, m. Default 50. */
  readonly mixedLayerM: number
  /** Deep ocean depth, m. Default 3000. */
  readonly deepOceanM: number
  /** Volumetric heat capacity of sea water, J/(m³ K). Default 4.18 × 10⁶. */
  readonly waterHeatCapacity: number
  /** Mixed-layer to deep-ocean exchange, W/(m² K). Default 0.7. */
  readonly exchangeWm2K: number
  /** The exchange while the mixed layer is colder than the deep ocean (overturning), W/(m² K). Default 8. */
  readonly overturnWm2K: number
  /** Land–ocean coupling through the atmosphere, W/(m² K). Default 4. */
  readonly couplingWm2K: number
}

export const BOX_CLIMATE_DEFAULTS: BoxClimateParameters = Object.freeze({
  albedo: .3, olrSlopeWm2K: 2.09, landHeatCapacity: 1e7, mixedLayerM: 50, deepOceanM: 3000, waterHeatCapacity: 4.18e6,
  exchangeWm2K: .7, overturnWm2K: 8, couplingWm2K: 4,
})

export interface BoxClimateReadings {
  /** Sunlight share below which it is dark. Default 0.01. */
  darkness: number
  /** Sunlight share below which crops fail. Default 0.5. */
  cropLight: number
  /** Land anomaly, K, below which crops fail. Default −5. */
  cropCold: number
  /** Sunlight share above which the sky counts as clear. Default 0.9. */
  clearSky: number
  /** Global anomaly, K, within which the climate counts as recovered. Default 1. */
  recovered: number
}

export const BOX_CLIMATE_READINGS: BoxClimateReadings = Object.freeze({darkness: .01, cropLight: .5, cropCold: -5, clearSky: .9, recovered: 1})

export interface BoxClimateInput {
  /** Solar constant at the planet, W/m² (the mean absorbed is a quarter of it times 1 − albedo). */
  insolationWm2: number
  /** Share of the surface under ocean, 0 to 1. */
  oceanShare: number
  /** Share of the normal absorbed sunlight the climate feels at t seconds (`aerosolForcingShare`). Default 1. */
  forcingShare?: (seconds: number) => number
  /** Extra forcing, W/m², at t seconds (CO₂: `co2WarmingK` × B). Default 0. */
  extraForcingWm2?: (seconds: number) => number
  /** Share of normal sunlight at the ground, for the readings. Default 1. */
  sunlight?: (seconds: number) => number
  /** Years to run. Default 1000. */
  years?: number
  /** Log-spaced samples from one day to the end. Default 72. */
  samples?: number
  parameters?: Partial<BoxClimateParameters>
  readings?: Partial<BoxClimateReadings>
}

export interface BoxClimatePoint {
  seconds: number
  sunlight: number
  land: number
  ocean: number
  deep: number
  global: number
}

export interface BoxClimate {
  series: BoxClimatePoint[]
  /** Lowest global anomaly with its time, and the lowest land and ocean anomalies of the run, K. */
  coolest: {global: number, land: number, ocean: number, seconds: number}
  /** Time in darkness, s. */
  darkS: number
  /** Time of crop failure, s. */
  cropFailureS: number
  /** Last time the sky was not clear, s (0 if never dimmed). */
  clearSkyS: number
  /** Last time the global anomaly was outside the recovered band, s (0 if never). */
  recoveredS: number
}

/** Runs the three-box energy balance (see the module notes). */
export function boxClimate(input: BoxClimateInput): BoxClimate {
  const p = {...BOX_CLIMATE_DEFAULTS, ...input.parameters}, r = {...BOX_CLIMATE_READINGS, ...input.readings}
  const years = input.years ?? 1000, samples = input.samples ?? 72
  if (!(input.insolationWm2 >= 0 && Number.isFinite(input.insolationWm2)) || !(input.oceanShare >= 0 && input.oceanShare <= 1) ||
      !(years > 0 && Number.isFinite(years)) || !(Number.isInteger(samples) && samples >= 2) ||
      !Object.values(p).every(v => Number.isFinite(v) && v >= 0) || !(p.olrSlopeWm2K > 0 && p.landHeatCapacity > 0 && p.mixedLayerM > 0 && p.deepOceanM > 0 && p.waterHeatCapacity > 0))
    throw new RangeError('Box climate needs a finite insolation, an ocean share in [0, 1], positive years, at least 2 samples and positive parameters')
  const share = input.forcingShare ?? (() => 1), extra = input.extraForcingWm2 ?? (() => 0), light = input.sunlight ?? (() => 1)
  const water = input.oceanShare, land = 1 - water, B = p.olrSlopeWm2K
  const absorbed = input.insolationWm2 / 4 * (1 - p.albedo)
  const CL = p.landHeatCapacity, CM = p.mixedLayerM * p.waterHeatCapacity, CD = p.deepOceanM * p.waterHeatCapacity
  const kL = p.couplingWm2K * water, kO = p.couplingWm2K * land
  let TL = 0, TO = 0, TD = 0, t = 0
  const series: BoxClimatePoint[] = []
  const end = years * YEAR_S, first = 86400
  const sampleAt = (i: number) => first * (end / first) ** (i / (samples - 1))
  let next = 0, darkS = 0, cropFailureS = 0, clearSkyS = 0, recoveredS = 0
  const coolest = {global: 0, land: 0, ocean: 0, seconds: 0}
  while (t < end) {
    const dt = t < 2 * YEAR_S ? 86400 : t < 30 * YEAR_S ? 10 * 86400 : YEAR_S / 4
    const s = light(t + dt)
    // Anomaly of the forcing from the starting balance.
    const F = absorbed * share(t + dt) + extra(t + dt) - absorbed
    const gamma = TO < TD ? p.overturnWm2K : p.exchangeWm2K
    const nextL = (TL + dt / CL * (F + kL * TO)) / (1 + dt / CL * (B + kL))
    const nextO = (TO + dt / CM * (F + kO * TL + gamma * TD)) / (1 + dt / CM * (B + kO + gamma))
    const nextD = (TD + dt / CD * gamma * TO) / (1 + dt / CD * gamma)
    TL = nextL; TO = nextO; TD = nextD
    t += dt
    const global = land * TL + water * TO
    if (global < coolest.global) {coolest.global = global; coolest.seconds = t}
    coolest.land = Math.min(coolest.land, TL); coolest.ocean = Math.min(coolest.ocean, TO)
    if (s < r.darkness) darkS += dt
    if (s < r.cropLight || TL < r.cropCold) cropFailureS += dt
    if (s < r.clearSky) clearSkyS = t
    if (Math.abs(global) >= r.recovered) recoveredS = t
    while (next < samples && t >= sampleAt(next)) {series.push({seconds: sampleAt(next), sunlight: s, land: TL, ocean: TO, deep: TD, global}); next++}
  }
  return {series, coolest, darkS, cropFailureS, clearSkyS, recoveredS}
}

/** Joos et al. 2013 multi-model impulse response: shares and e-folding times in years (the first is permanent there). */
export const CO2_IMPULSE_RESPONSE = Object.freeze([[.2173, Infinity], [.224, 394.4], [.2824, 36.54], [.2763, 4.304]] as const)

export interface Co2Options {
  /** e-folding time of the permanent share, years (silicate weathering). Default 10⁵; Infinity keeps Joos et al.'s. */
  weatheringYears?: number
  /** Warming per doubling, K. Default 3. */
  sensitivityK?: number
  /** Carbon in pre-industrial air, kg. Default 5.9 × 10¹⁴. */
  baseCarbonKg?: number
}

/** Share of a CO₂ pulse still airborne `seconds` after it (Joos et al. 2013; see the module notes). */
export function co2AirborneFraction(seconds: number, options: Co2Options = {}): number {
  const weathering = options.weatheringYears ?? 1e5
  if (!(seconds >= 0) || !(weathering > 0)) throw new RangeError('CO2 response needs a non-negative time and a positive weathering time')
  let share = 0
  for (const [a, tau] of CO2_IMPULSE_RESPONSE) share += a * Math.exp(-seconds / ((tau === Infinity ? weathering : tau) * YEAR_S))
  return share
}

/** Warming, K, from a pulse of `carbonKg` of carbon, `seconds` after it. */
export function co2WarmingK(carbonKg: number, seconds: number, options: Co2Options = {}): number {
  if (!(carbonKg > 0)) return 0
  const sensitivity = options.sensitivityK ?? 3, base = options.baseCarbonKg ?? 5.9e14
  if (!(sensitivity >= 0 && base > 0)) throw new RangeError('CO2 warming needs a non-negative sensitivity and positive base carbon')
  return sensitivity * Math.log2(1 + carbonKg * co2AirborneFraction(seconds, options) / base)
}

export interface Co2Response {
  peakK: number
  peakS: number
  /** Last sampled time the warming is at least `threshold` K, s (0 if never). */
  aboveS: number
  series: {seconds: number, kelvin: number}[]
}

/** Warming of a carbon pulse sampled ten times a decade from one year to 10⁶ years. */
export function co2Response(carbonKg: number, options: Co2Options & {thresholdK?: number} = {}): Co2Response {
  const threshold = options.thresholdK ?? .25
  const series: Co2Response['series'] = []
  let peakK = 0, peakS = 0, aboveS = 0
  for (let i = 0; i <= 60; i++) {
    const s = YEAR_S * 10 ** (i / 10), k = co2WarmingK(carbonKg, s, options)
    series.push({seconds: s, kelvin: k})
    if (k > peakK) {peakK = k; peakS = s}
    if (k >= threshold) aboveS = s
  }
  return {peakK, peakS, aboveS, series}
}

