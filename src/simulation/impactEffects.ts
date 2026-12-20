// One impact from the top of the atmosphere to the ground (0.49, docs/guides/world.md#simulation-impact-effects): the
// chain of the Earth Impact Effects Program (Collins, Melosh & Marcus 2005, MAPS 40, 817) on orbcraft/physics.
//
//   entry (./physics/entry) → airburst: blast and thermal ranges at the burst altitude (./physics/blast)
//                           → reaches the ground: crater (./physics/crater), ejecta (./physics/ejecta), surface blast
//                             and fireball ranges, `shockPlume` settings and a melt-sheet seed for `meltSheetCooling`.
//
// SI units. Every model and its limits are those of the module it calls; this file only passes numbers along and adds
// no physics. The fireball's thermal ranges of a crater-forming impact are given only above 15 km/s, where vapor forms
// (Collins et al.); an airburst's use the bolide efficiency of Brown et al. 2002. Layers: as the called modules.
//
// 0.50 (Doomsday library needs of the 0.49 round, §2.1): `seismicMagnitude` of the energy at the ground
// (`./physics/seismic`), and with `ocean` the water layer and the tsunami (`./physics/impact-ocean`): the crater forms
// in the sea floor at the speed left after the water, and the wave starts from the cavity at the sea surface. Without
// `ocean` every 0.49 field is unchanged.

import {blastOverpressurePa, blastWindMs, type BlastModel, overpressureRangeM, thermalExposureJm2, thermalRangeM, bolideLuminousEfficiency, type ThermalThreshold} from '../physics/blast'
import {craterScaling, type Crater, type CraterTarget, type CraterTargetName} from '../physics/crater'
import {ejectaDistribution, plumeSettingsFromCrater, type EjectaDistribution} from '../physics/ejecta'
import {atmosphericEntry, EARTH_ENTRY_ATMOSPHERE, entryTrajectory, type AtmosphericEntry, type EntryAtmosphere, type EntryImpactor, type EntryOutcome, type EntryTrajectory} from '../physics/entry'
import type {ShockPlumeImpact} from '../physics/shockPlume'
import {impactSeismicMagnitude} from '../physics/seismic'
import {impactTsunami, waterLayerSpeedMs, type ImpactTsunami, type TsunamiImpact} from '../physics/impactOcean'

export interface ImpactPlanet {
  radiusM: number
  gravityMs2: number
  /** Isothermal atmosphere; null for an airless body. */
  atmosphere: EntryAtmosphere | null
}

/** Earth for `impactEffects`: R = 6371 km, g = 9.81 m/s², the EIEP atmosphere. */
export const EARTH_IMPACT_PLANET: ImpactPlanet = Object.freeze({radiusM: 6371000, gravityMs2: 9.81, atmosphere: EARTH_ENTRY_ATMOSPHERE})

export interface ImpactScenario {
  impactor: EntryImpactor
  /** Default `EARTH_IMPACT_PLANET`. */
  planet?: ImpactPlanet
  /** Default 'rock'. */
  target?: CraterTargetName | CraterTarget
  targetDensityKgM3?: number
  /** Default 'pi-group'. */
  craterModel?: 'pi-group' | 'collins'
  /** 'closed-form' (default, `atmosphericEntry`) or 'trajectory' (`entryTrajectory`; its burst altitude and ground speed). */
  entryModel?: 'closed-form' | 'trajectory'
  /** Overpressures to report ranges for, Pa. Default 6.9, 22.9, 42.6, 121 and 426 kPa (`BLAST_DAMAGE` rows). */
  overpressuresPa?: readonly number[]
  /** Thermal thresholds to report ranges for. Default third-degree burns and clothing ignition. */
  thermal?: readonly ThermalThreshold[]
  /** Blast model (`BlastOptions.model`). Default 'auto': Collins et al. up to a scaled burst height of 550 m, free-air above. */
  blastModel?: BlastModel
  /** Starting melt temperature of the melt-sheet seed, K. Default 2000 (authored: above the basalt liquidus). */
  meltTemperatureK?: number
  /**
   * An impact into the sea (0.50): the water depth at the site and the tsunami's options (`impactTsunami`; its depth
   * defaults to `depthM`). Default none: a land impact as in 0.49.
   */
  ocean?: {depthM: number} & Partial<Pick<TsunamiImpact, 'oceanDepthM' | 'initialShare' | 'decay' | 'shelfDepthM' | 'runupFactor'>>
}

export interface ImpactEffects {
  outcome: EntryOutcome
  /** The closed-form entry (also run with `entryModel: 'trajectory'`, for its strength and breakup); null when airless. */
  entry: AtmosphericEntry | null
  /** With `entryModel: 'trajectory'`. */
  trajectory: EntryTrajectory | null
  /** Speed and energy at the ground (crater-forming) or of the blast (airburst). */
  speedMs: number
  energyJ: number
  burstAltitudeM: number
  blast: {pressurePa: number, rangeM: number, windMs: number}[]
  /** Thermal ranges; empty for a crater-forming impact below 15 km/s. */
  thermal: {threshold: ThermalThreshold, rangeM: number}[]
  luminousEfficiency: number | null
  crater: Crater | null
  ejecta: EjectaDistribution | null
  /** Input for `shockPlume` (crater-forming impacts only): energy, speed, density, gravity, fallback and blanket. */
  plume: ShockPlumeImpact | null
  /** Input for `meltSheetCooling` (thickness and temperature); null without a crater or with a melt province. */
  meltSheet: {thicknessM: number, temperatureK: number} | null
  /** Overpressure at a ground range, Pa (with the scenario's energy and burst altitude). */
  overpressureAt(rangeM: number): number
  /** Thermal exposure at a ground range, J/m² (0 for a crater-forming impact below 15 km/s). */
  thermalAt(rangeM: number): number
  /** Richter magnitude of a crater-forming impact (Collins et al. eq. 40; 0.50); null for an airburst or no energy. */
  seismicMagnitude: number | null
  /** With `ocean` (0.50): speed at the sea surface and at the floor, m/s; null otherwise or for an airburst. */
  waterLayer: {surfaceSpeedMs: number, floorSpeedMs: number} | null
  /** With `ocean` (0.50): the impact tsunami; null otherwise or for an airburst. */
  tsunami: ImpactTsunami | null
}

const DEFAULT_PRESSURES = [6900, 22900, 42600, 121000, 426000] as const
const DEFAULT_THERMAL: readonly ThermalThreshold[] = ['thirdDegreeBurns', 'clothing']

/** Effects of one impact (see the module notes). */
export function impactEffects(scenario: ImpactScenario): ImpactEffects {
  const planet = scenario.planet ?? EARTH_IMPACT_PLANET, imp = scenario.impactor
  if (!(planet.radiusM > 0 && planet.gravityMs2 > 0) || !Number.isFinite(planet.radiusM) || !Number.isFinite(planet.gravityMs2))
    throw new RangeError('Impact effects need a finite positive planet radius and gravity')
  const entry = planet.atmosphere ? atmosphericEntry(imp, {atmosphere: planet.atmosphere, gravityMs2: planet.gravityMs2}) : null
  const trajectory = planet.atmosphere && scenario.entryModel === 'trajectory'
    ? entryTrajectory(imp, {atmosphere: planet.atmosphere, gravityMs2: planet.gravityMs2, planetRadiusM: planet.radiusM}) : null
  const mass = imp.densityKgM3 * Math.PI / 6 * imp.diameterM ** 3, topEnergy = .5 * mass * imp.speedMs ** 2
  let outcome: EntryOutcome = entry?.outcome ?? 'intact', speed = entry?.groundSpeedMs ?? imp.speedMs
  let energy = entry?.blastEnergyJ ?? topEnergy, burst = entry && entry.outcome === 'airburst' ? entry.burstAltitudeM! : 0
  if (trajectory) {
    outcome = trajectory.outcome
    if (outcome === 'airburst') {burst = trajectory.burstAltitudeM!; energy = topEnergy; speed = trajectory.ground?.speedMs ?? 0}
    else {burst = 0; speed = trajectory.ground?.speedMs ?? 0; energy = trajectory.ground?.energyJ ?? 0}
  }
  const airburst = outcome === 'airburst'
  const ocean = scenario.ocean
  if (ocean && !(ocean.depthM >= 0 && Number.isFinite(ocean.depthM))) throw new RangeError('Impact ocean needs a finite non-negative depth')
  let waterLayer: ImpactEffects['waterLayer'] = null, tsunami: ImpactTsunami | null = null
  if (ocean && !airburst && speed > 0 && ocean.depthM > 0) {
    const surface = speed
    tsunami = impactTsunami({speedMs: surface, impactorDiameterM: imp.diameterM, impactorDensityKgM3: imp.densityKgM3, angleDeg: imp.angleDeg,
      gravityMs2: planet.gravityMs2, planetRadiusM: planet.radiusM, oceanDepthM: ocean.oceanDepthM ?? ocean.depthM, initialShare: ocean.initialShare,
      decay: ocean.decay, shelfDepthM: ocean.shelfDepthM, runupFactor: ocean.runupFactor})
    speed = waterLayerSpeedMs({speedMs: surface, impactorDiameterM: imp.diameterM, impactorDensityKgM3: imp.densityKgM3, waterDepthM: ocean.depthM, angleDeg: imp.angleDeg})
    waterLayer = {surfaceSpeedMs: surface, floorSpeedMs: speed}
  }
  let crater: Crater | null = null, ejecta: EjectaDistribution | null = null, plume: ShockPlumeImpact | null = null
  let meltSheet: ImpactEffects['meltSheet'] = null
  if (!airburst && speed > 0 && energy > 0) {
    crater = craterScaling({impactorDiameterM: imp.diameterM, impactorDensityKgM3: imp.densityKgM3, speedMs: speed, angleDeg: imp.angleDeg,
      gravityMs2: planet.gravityMs2, target: scenario.target, targetDensityKgM3: scenario.targetDensityKgM3, model: scenario.craterModel})
    const ejectaImpact = {impactorDiameterM: imp.diameterM, impactorDensityKgM3: imp.densityKgM3, speedMs: speed, gravityMs2: planet.gravityMs2}
    ejecta = ejectaDistribution(crater, ejectaImpact, {planetRadiusM: planet.radiusM, elevationDeg: 45})
    const settings = plumeSettingsFromCrater(crater, ejecta, speed)
    plume = {energyJ: crater.energyJ, speedMs: speed, densityKgM3: imp.densityKgM3, gravityMs2: planet.gravityMs2, fallback: settings.fallback, blanket: settings.blanket}
    if (!crater.meltProvince) meltSheet = {thicknessM: crater.meltSheetThicknessM, temperatureK: scenario.meltTemperatureK ?? 2000}
  }
  const fireball = airburst || speed > 15000
  const eta = !fireball ? null : airburst ? bolideLuminousEfficiency(energy) : 3e-3
  const thermalOptions = {burstAltitudeM: burst, planetRadiusM: planet.radiusM, luminousEfficiency: eta ?? undefined}
  const hasEnergy = energy > 0, blastOptions = {model: scenario.blastModel ?? 'auto'}
  const blast = hasEnergy ? (scenario.overpressuresPa ?? DEFAULT_PRESSURES).map(p => ({pressurePa: p, rangeM: overpressureRangeM(energy, p, burst, blastOptions), windMs: blastWindMs(p)})) : []
  const thermal = hasEnergy && eta !== null ? (scenario.thermal ?? DEFAULT_THERMAL).map(threshold => ({threshold, rangeM: thermalRangeM(energy, threshold, thermalOptions)})) : []
  return {outcome, entry, trajectory, speedMs: speed, energyJ: energy, burstAltitudeM: burst, blast, thermal, luminousEfficiency: eta, crater, ejecta, plume, meltSheet,
    seismicMagnitude: !airburst && hasEnergy ? impactSeismicMagnitude(energy) : null, waterLayer, tsunami,
    overpressureAt: r => hasEnergy ? blastOverpressurePa(energy, r, burst, blastOptions) : 0,
    thermalAt: r => hasEnergy && eta !== null ? thermalExposureJm2(energy, r, thermalOptions) : 0}
}
