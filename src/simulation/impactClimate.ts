// Climate after an impact, fire or eruption (0.50, docs/guides/world.md#simulation-impact-climate): a stratospheric
// aerosol loading and a carbon pulse through `./physics/aerosols` and the three-box energy balance of
// `./physics/energy-balance`. SI units; anomalies in K. This file only passes numbers along and adds no physics: the
// models, calibration and limits are those of the two modules. A world without air or ocean is outside them.
//
// It reproduces Doomsday 0.49's `runClimate` (src/engine/aftermath.ts) for the same inputs; the calibration cases of
// that report (docs/realism-0490.md §4 there) are the tests of this module.
import {aerosolForcingShare, aerosolTransmission, IMPACT_AEROSOL_OPTICS, type AerosolKind, type AerosolLoading, type AerosolOptics} from '../physics/aerosols'
import {boxClimate, co2Response, co2WarmingK, BOX_CLIMATE_DEFAULTS, type BoxClimate, type BoxClimateParameters, type BoxClimateReadings,
  type Co2Options, type Co2Response} from '../physics/energyBalance'

export interface ImpactClimateWorld {
  /** Planet radius, m: the aerosol spreads over 4πR². */
  radiusM: number
  /** Solar constant at the planet, W/m². */
  insolationWm2: number
  /** Share of the surface under ocean, 0 to 1. */
  oceanShare: number
}

export interface ImpactClimateInput {
  world: ImpactClimateWorld
  aerosols: AerosolLoading
  /** Carbon released (burned biomass), kg. Default 0. */
  carbonKg?: number
  /** Years to run the boxes. Default 1000. */
  years?: number
  optics?: Readonly<Record<AerosolKind, AerosolOptics>>
  parameters?: Partial<BoxClimateParameters>
  readings?: Partial<BoxClimateReadings>
  co2?: Co2Options
}

export interface ImpactClimate extends BoxClimate {
  /** Lowest sunlight share at the ground in the samples. */
  darkest: number
  /** Long-term warming of the carbon alone, one year to 10⁶ years. */
  co2: Co2Response
}

/** Climate of one aerosol loading and carbon pulse (see the module notes). */
export function impactClimate(input: ImpactClimateInput): ImpactClimate {
  const {world} = input, carbon = input.carbonKg ?? 0, optics = input.optics ?? IMPACT_AEROSOL_OPTICS
  if (!(world.radiusM > 0 && Number.isFinite(world.radiusM)) || !(carbon >= 0 && Number.isFinite(carbon)))
    throw new RangeError('Impact climate needs a positive planet radius and non-negative carbon')
  const area = 4 * Math.PI * world.radiusM ** 2
  const B = input.parameters?.olrSlopeWm2K ?? BOX_CLIMATE_DEFAULTS.olrSlopeWm2K
  const climate = boxClimate({
    insolationWm2: world.insolationWm2, oceanShare: world.oceanShare, years: input.years, parameters: input.parameters, readings: input.readings,
    sunlight: t => aerosolTransmission(input.aerosols, area, t, optics).sunlight,
    forcingShare: t => aerosolForcingShare(input.aerosols, area, t, optics),
    extraForcingWm2: carbon > 0 ? t => co2WarmingK(carbon, t, input.co2) * B : undefined,
  })
  let darkest = 1
  for (const point of climate.series) darkest = Math.min(darkest, point.sunlight)
  return {...climate, darkest, co2: co2Response(carbon, input.co2)}
}
