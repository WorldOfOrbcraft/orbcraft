// Impacts into an ocean: the water layer, the impact tsunami and the heat taken up by the sea (0.50,
// docs/guides/world.md#physics-impact-ocean). SI units; angles in degrees above the horizontal.
//
// Water layer (physics). An impactor of diameter L and density ρ_i crossing water of depth H along a path at angle θ is
// slowed by drag as v_sf = v exp(−3 ρ_w C_D H / (2 ρ_i L sin θ)), C_D = 0.877 (Collins, Melosh & Marcus 2005, MAPS 40,
// 817, their treatment of impacts into water; a sphere at high Reynolds number). Neither ablation nor deformation is
// included. The seafloor crater then follows from v_sf (`./physics/crater`).
//
// Tsunami (model). The impact opens a transient cavity in the water, sized here with the water form of Collins et al.
// eq. 21 (constant 1.365; `craterScaling` with `model: 'collins'`, `water: true`) at the speed at the sea surface. Its
// depth is D_c / 2√2 (Collins et al. eq. 25). After Ward & Asphaug 2000 ("Asteroid impact tsunami: a probabilistic
// hazard assessment", Icarus 145, 64), the wave starts with a share of the cavity depth, capped by the water depth
// (default 1/2: Ward & Asphaug use the rim lift; Wünnemann et al. 2010, EPSL 297, 103, find impact waves smaller and
// breaking early, so this is an upper bound), keeps it out to the cavity radius and then decays as (R_c / r)^n (n = 1,
// geometric spreading and dispersion of the deep-water wave). Over the slope to a shelf edge at depth h the amplitude
// grows by Green's law, A ∝ h^(−1/4) (Lamb 1932, "Hydrodynamics" §185), and runs up to about twice that on the coast
// (authored; Synolakis 1987, JFM 185, 523, gives more on gentle slopes before breaking). The wave front travels at the
// long-wave speed √(gH). Every coefficient is an option.
//
// Ocean heat (physics with a model share). Vaporising sea water from T₀ costs c_p (100 °C − T₀) + L_v per kilogram
// (c_p 4.19 kJ/(kg K), L_v 2.257 MJ/kg). Sleep, Zahnle, Kasting & Morowitz 1989 ("Annihilation of ecosystems by large
// asteroid impacts on the early Earth", Nature 342, 139) take about 5 × 10²⁷ J to evaporate Earth's ocean and the
// evaporation of the 200 m photic zone as the threshold for annihilating surface ecosystems. The share of the impact
// energy that ends as heat in sea and air is a model (default 0.5, which gives 7 × 10²⁷ J for Earth's whole ocean).
// A steam atmosphere loses heat at most at the runaway-greenhouse limit, about 282 W/m² (Goldblatt et al. 2013, Nature
// Geosci. 6, 661), against the sunlight it absorbs (model: 70 % of the mean insolation), which sets the rain-out time.
// Layers: drag and latent heat are physics; the cavity scaling is an empirical fit; the wave's start, decay and run-up
// and the heat share are models. Limits: no bathymetry, refraction, antipodal focusing or breaking; a flat sea of one
// depth; for craters larger than the water depth the cavity reaches the floor.
import {craterScaling} from './crater'

const WATER_DRAG = .877
/** Sea-water density, kg/m³. */
export const SEAWATER_DENSITY_KG_M3 = 1025
/** Energy to heat sea water from 15 °C to 100 °C and vaporise it, J/kg (4190 × 85 + 2.257 × 10⁶). */
export const SEAWATER_VAPORIZATION_J_KG = 4190 * 85 + 2.257e6
/** Depth of the photic zone, m (Sleep et al. 1989's threshold for surface ecosystems). */
export const PHOTIC_DEPTH_M = 200
/** Runaway-greenhouse limit of outgoing longwave radiation, W/m² (Goldblatt et al. 2013). */
export const RUNAWAY_GREENHOUSE_LIMIT_WM2 = 282

const finitePositive = (...values: number[]) => values.every(v => v > 0 && Number.isFinite(v))

export interface WaterLayerImpact {
  /** Speed at the sea surface, m/s. */
  speedMs: number
  impactorDiameterM: number
  impactorDensityKgM3: number
  /** Water depth, m (0 leaves the speed). */
  waterDepthM: number
  /** Path angle above the horizontal, degrees (0, 90]. Default 45. */
  angleDeg?: number
  /** Default 1000 kg/m³ (Collins et al.). */
  waterDensityKgM3?: number
  /** Default 0.877 (Collins et al.). */
  dragCoefficient?: number
}

/** Speed at the sea floor, m/s, after the water layer (Collins et al. 2005; see the module notes). */
export function waterLayerSpeedMs(impact: WaterLayerImpact): number {
  const {speedMs: v, impactorDiameterM: L, impactorDensityKgM3: rho, waterDepthM: H} = impact
  const angle = impact.angleDeg ?? 45, rhoW = impact.waterDensityKgM3 ?? 1000, cd = impact.dragCoefficient ?? WATER_DRAG
  if (!finitePositive(v, L, rho, rhoW, cd) || !(H >= 0 && Number.isFinite(H)) || !(angle > 0 && angle <= 90))
    throw new RangeError('Water layer needs positive speed, diameter, densities and drag, a non-negative depth and an angle in (0, 90]')
  return v * Math.exp(-3 * rhoW * cd * H / (2 * rho * L * Math.sin(angle * Math.PI / 180)))
}

export interface TsunamiImpact {
  /** Speed at the sea surface, m/s. */
  speedMs: number
  impactorDiameterM: number
  impactorDensityKgM3: number
  /** Mean ocean depth along the path of the wave, m. */
  oceanDepthM: number
  gravityMs2: number
  /** Degrees above the horizontal, (0, 90]. Default 45. */
  angleDeg?: number
  /** Planet radius, m: caps ranges at half the circumference. Default unbounded. */
  planetRadiusM?: number
  /** Share of the cavity depth in the starting wave. Default 0.5 (model). */
  initialShare?: number
  /** Exponent n of the decay (R_c / r)^n beyond the cavity. Default 1 (model). */
  decay?: number
  /** Depth of the shelf edge the wave is carried to by Green's law, m. Default 200. */
  shelfDepthM?: number
  /** Run-up over the shelf-edge amplitude. Default 2 (authored). */
  runupFactor?: number
}

export interface ImpactTsunami {
  /** Transient cavity in the water, m. */
  cavityDiameterM: number
  cavityDepthM: number
  /** Starting amplitude, m. */
  initialAmplitudeM: number
  /** Long-wave speed √(gH), m/s. */
  speedMs: number
  /** Largest range, m: half the circumference, or Infinity without a planet radius. */
  maxRangeM: number
  /** Deep-water amplitude at range r, m. */
  amplitudeAt(rangeM: number): number
  /** Run-up on a coast at range r, m. */
  runupAt(rangeM: number): number
  /** Largest range, m, where the run-up reaches `runupM` (0 when nowhere; `maxRangeM` when everywhere). */
  reachM(runupM: number): number
  /** Arrival time of the front at range r, s. */
  arrivalS(rangeM: number): number
}

/** The impact tsunami of one impact into the sea (model; see the module notes). */
export function impactTsunami(impact: TsunamiImpact): ImpactTsunami {
  const H = impact.oceanDepthM, g = impact.gravityMs2, angle = impact.angleDeg ?? 45
  const share = impact.initialShare ?? .5, n = impact.decay ?? 1, shelf = impact.shelfDepthM ?? 200, runupFactor = impact.runupFactor ?? 2
  if (!finitePositive(H, g, share, n, shelf, runupFactor) || (impact.planetRadiusM !== undefined && !finitePositive(impact.planetRadiusM)))
    throw new RangeError('Tsunami needs a positive ocean depth, gravity, share, decay, shelf depth, run-up factor and planet radius')
  const cavity = craterScaling({impactorDiameterM: impact.impactorDiameterM, impactorDensityKgM3: impact.impactorDensityKgM3, speedMs: impact.speedMs,
    angleDeg: angle, gravityMs2: g, target: 'water', model: 'collins', water: true})
  const Dc = cavity.transientDiameterM, depth = cavity.transientDepthM, Rc = Dc / 2
  const initial = share * Math.min(depth, H), speed = Math.sqrt(g * H)
  const maxRange = impact.planetRadiusM ? Math.PI * impact.planetRadiusM : Infinity
  const shoal = runupFactor * (H / shelf) ** .25
  const amplitudeAt = (r: number) => !(r > Rc) ? initial : initial * (Rc / Math.min(r, maxRange)) ** n
  return {
    cavityDiameterM: Dc, cavityDepthM: depth, initialAmplitudeM: initial, speedMs: speed, maxRangeM: maxRange,
    amplitudeAt,
    runupAt: r => shoal * amplitudeAt(r),
    reachM(level) {
      if (!(level > 0)) return maxRange
      const top = shoal * initial
      if (top < level) return 0
      return Math.min(maxRange, Rc * (top / level) ** (1 / n))
    },
    arrivalS: r => Math.max(0, r) / speed,
  }
}

export interface OceanHeating {
  energyJ: number
  /** Sea surface, m². */
  oceanAreaM2: number
  /** Mean ocean depth, m. */
  oceanDepthM: number
  /** Share of the impact energy that heats sea and air. Default 0.5 (model). */
  heatShare?: number
  /** J/kg to vaporise. Default `SEAWATER_VAPORIZATION_J_KG` (from 15 °C). */
  vaporizationJKg?: number
  /** Default 1025 kg/m³. */
  seawaterDensityKgM3?: number
}

export interface OceanVaporization {
  /** Depth of sea vaporised if the ocean were deep enough, m. */
  evaporatedDepthM: number
  /** Vapour mass, kg (at most the whole ocean). */
  vaporKg: number
  /** The 200 m photic zone is gone (Sleep et al. 1989). */
  photicBoiled: boolean
  /** The whole ocean is gone. */
  boiled: boolean
}

/** Sea water vaporised by an impact (Sleep et al. 1989 with a model heat share). */
export function oceanVaporization(input: OceanHeating): OceanVaporization {
  const share = input.heatShare ?? .5, cost = input.vaporizationJKg ?? SEAWATER_VAPORIZATION_J_KG, rho = input.seawaterDensityKgM3 ?? SEAWATER_DENSITY_KG_M3
  if (!finitePositive(input.energyJ, input.oceanAreaM2, input.oceanDepthM, cost, rho) || !(share >= 0 && share <= 1))
    throw new RangeError('Ocean vaporization needs positive energy, area, depth, cost and density and a share in [0, 1]')
  const evaporatedDepthM = share * input.energyJ / (cost * rho * input.oceanAreaM2)
  return {evaporatedDepthM, vaporKg: Math.min(evaporatedDepthM, input.oceanDepthM) * rho * input.oceanAreaM2,
    photicBoiled: evaporatedDepthM >= PHOTIC_DEPTH_M, boiled: evaporatedDepthM >= input.oceanDepthM}
}

export interface SteamRainout {
  vaporKg: number
  /** Planet surface, m². */
  areaM2: number
  /** Mean top-of-atmosphere sunlight, W/m² (a quarter of the solar constant for a sphere). */
  meanInsolationWm2: number
  /** Default `RUNAWAY_GREENHOUSE_LIMIT_WM2`. */
  limitWm2?: number
  /** Share of the sunlight a steam atmosphere absorbs. Default 0.7 (model). */
  absorbedShare?: number
  /** Default `SEAWATER_VAPORIZATION_J_KG`. */
  vaporizationJKg?: number
}

/**
 * Seconds for a steam atmosphere to cool and rain out: the latent and sensible heat of `vaporKg` over the net loss at
 * the runaway limit, at least 10 W/m² (model; Goldblatt et al. 2013).
 */
export function steamRainoutS(input: SteamRainout): number {
  const limit = input.limitWm2 ?? RUNAWAY_GREENHOUSE_LIMIT_WM2, absorbed = input.absorbedShare ?? .7, cost = input.vaporizationJKg ?? SEAWATER_VAPORIZATION_J_KG
  if (!(input.vaporKg >= 0) || !finitePositive(input.areaM2, limit, cost) || !(input.meanInsolationWm2 >= 0) || !(absorbed >= 0 && absorbed <= 1))
    throw new RangeError('Steam rain-out needs a non-negative vapour mass and insolation and a positive area, limit and cost')
  const net = Math.max(10, limit - absorbed * input.meanInsolationWm2)
  return input.vaporKg * cost / (net * input.areaM2)
}
