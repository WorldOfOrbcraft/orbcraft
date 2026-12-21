import {SPEED_OF_LIGHT_MS} from '../core/physicalConstants'

// Distance, mass and luminosity units of the universe-scale modules (0.51, docs/guides/universe.md). Every value is
// an exact definition or an IAU nominal constant; the source is named beside each one. Lengths are metres.

/** Astronomical unit, exact (IAU 2012 Resolution B2). */
export const AU_M = 149_597_870_700
/** Speed of light in vacuum, exact (SI 2019). */
export {SPEED_OF_LIGHT_MS}
/** Julian year in seconds, exact (IAU: 365.25 days of 86 400 s). */
export const JULIAN_YEAR_S = 31_557_600
/** Light year: c × Julian year, exact (IAU Style Manual 1989). */
export const LIGHT_YEAR_M = SPEED_OF_LIGHT_MS * JULIAN_YEAR_S
/** Parsec: 648 000/π au, exact (IAU 2015 Resolution B2). */
export const PARSEC_M = 648_000 / Math.PI * AU_M
export const KILOPARSEC_M = 1e3 * PARSEC_M
export const MEGAPARSEC_M = 1e6 * PARSEC_M

/** Newtonian constant of gravitation, m³ kg⁻¹ s⁻² (CODATA 2018). */
export {GRAVITATIONAL_CONSTANT} from '../core/physicalConstants'
/** Nominal solar mass parameter GM☉, m³ s⁻² (IAU 2015 Resolution B3). */
export const SUN_GM = 1.327_124_4e20
/** Nominal solar radius, m (IAU 2015 Resolution B3). */
export const SUN_RADIUS_M = 6.957e8
/** Nominal solar luminosity, W (IAU 2015 Resolution B3). */
export const SUN_LUMINOSITY_W = 3.828e26
/** Nominal solar effective temperature, K (IAU 2015 Resolution B3). */
export const SUN_TEMPERATURE_K = 5772
/** Absolute bolometric magnitude of the nominal Sun (IAU 2015 Resolution B2: M_bol,⊙ = 4.74). */
export const SUN_ABSOLUTE_BOLOMETRIC = 4.74
/** Nominal terrestrial mass parameter GM⊕, m³ s⁻² (IAU 2015 Resolution B3). */
export const EARTH_GM = 3.986_004e14
/** Nominal equatorial Earth radius, m (IAU 2015 Resolution B3). */
export const EARTH_RADIUS_M = 6.378_1e6
/** Nominal equatorial Jupiter radius, m (IAU 2015 Resolution B3). */
export const JUPITER_RADIUS_M = 7.149_2e7
/** Nominal Jovian mass parameter GM_J, m³ s⁻² (IAU 2015 Resolution B3). */
export const JUPITER_GM = 1.266_865_3e17
/** Earth masses in one Jupiter mass (ratio of the nominal mass parameters). */
export const JUPITER_EARTH_MASSES = JUPITER_GM / EARTH_GM
/** Earth masses in one solar mass. */
export const SUN_EARTH_MASSES = SUN_GM / EARTH_GM

/** The named scales a camera passes through, from the ground to between galaxies (lower bound of each, metres). */
export const UNIVERSE_SCALES = /* @__PURE__ */ Object.freeze([
  {id: 'surface', fromM: 0},
  {id: 'planet', fromM: 1e5},
  {id: 'system', fromM: 1e9},
  {id: 'interstellar', fromM: 1e3 * AU_M},
  {id: 'galactic', fromM: 100 * PARSEC_M},
  {id: 'intergalactic', fromM: 100 * KILOPARSEC_M},
] as const)
export type UniverseScale = typeof UNIVERSE_SCALES[number]['id']

/** The scale a distance belongs to (altitude above the nearest surface near a body, else distance from the origin). */
export function universeScale(distanceM: number): UniverseScale {
  let id: UniverseScale = 'surface'
  for (const scale of UNIVERSE_SCALES) if (distanceM >= scale.fromM) id = scale.id
  return id
}

/** A distance in the unit a reader expects at its scale: m, km, au, ly, pc, kpc or Mpc, with three significant figures. */
export function formatDistance(distanceM: number): string {
  const d = Math.abs(distanceM)
  const pick = d < 1e3 ? [1, 'm'] : d < 1e9 ? [1e3, 'km'] : d < 0.1 * LIGHT_YEAR_M ? [AU_M, 'au'] : d < 10 * PARSEC_M ? [LIGHT_YEAR_M, 'ly']
    : d < KILOPARSEC_M ? [PARSEC_M, 'pc'] : d < MEGAPARSEC_M ? [KILOPARSEC_M, 'kpc'] : [MEGAPARSEC_M, 'Mpc']
  const value = distanceM / (pick[0] as number)
  return `${Math.abs(value) >= 100 ? Math.round(value) : Number(value.toPrecision(3))} ${pick[1]}`
}
