// Air blast and thermal radiation of an impact or airburst at ground range r (0.49, docs/guides/world.md#physics-blast).
// SI units; energies in joules (`KILOTON_TNT_J` converts), distances in metres.
//
// Overpressure follows the Earth Impact Effects Program (Collins, Melosh & Marcus 2005, MAPS 40, 817; equation numbers
// theirs), fits to nuclear tests (Glasstone & Dolan 1977, "The effects of nuclear weapons", 3rd ed.) moved to other
// energies by yield scaling: a 1 kt explosion has the same overpressure at r₁ = r / E_kt^(1/3) and burst height
// z_b1 = z_b / E_kt^(1/3) (eq. 57).
//  - Surface burst (eq. 54): p = (p_x r_x / 4r₁)(1 + 3(r_x / r₁)^1.3), p_x = 75 kPa, r_x = 290 m.
//  - Airburst: inside the regular-reflection region, r₁ < r_m1 = 550 z_b1 / (1.2(550 − z_b1)) (eq. 58),
//    p = p₀ e^(−β r₁) with p₀ = 3.14 × 10¹¹ z_b1^(−2.6) Pa and β = 34.87 z_b1^(−1.73) (eqs. 55–56); beyond it (the
//    Mach region) the surface-burst law; a scaled burst above 550 m has no Mach region.
//  - Peak wind behind the front (eq. 59): u = (5p / 7P₀) c₀ / √(1 + 6p / 7P₀), P₀ = 1 bar, c₀ = 330 m/s.
// The fits come from 1 kt shots in air of uniform density over flat ground: for larger energies the reliability falls
// (Collins et al.: the curved Earth and the falling density of the air are not modelled). The overpressure jumps at
// r_m1, as in the program.
// High airbursts. The airburst fit decays as e^(−β r₁) from p₀ ∝ z_b1^(−2.6) and is fitted to scaled burst heights
// where a Mach region forms; far above them it falls too fast (Chelyabinsk, 0.5 Mt at about 30 km, z_b1 ≈ 3.9 km: 0.14 kPa
// under the burst, though windows broke over a wide area, Popova et al. 2013, Science 342, 1069). `model: 'free-air'`
// takes the free-air incident overpressure of TNT at the slant range D (Kinney & Graham 1985, "Explosive shocks in
// air", 2nd ed.): p / P₀ = 808 (1 + (Z/4.5)²) / √((1 + (Z/0.048)²)(1 + (Z/0.32)²)(1 + (Z/1.35)²)), Z = D / W^(1/3) in
// m/kg^(1/3), W the TNT mass, times a ground reflection factor (default 1: at z_b1 = 550 m it then meets the
// airburst fit under the burst within 5 %; up to 2 for a weak shock reflected at normal incidence). 'auto' takes the
// Collins et al. fit up to z_b1 = 550 m and 'free-air' above it (2.1 kPa under Chelyabinsk's burst).
//
// Thermal radiation. A share η of the energy is radiated and the exposure at the ground is the radiated energy over the
// area it spreads over:
//  - Crater-forming impact (eq. 34): Φ = ƒ η E / (2πr²) from a fireball on the ground, η = 3 × 10⁻³ (eq. 34's
//    default), ƒ the share of the fireball above the horizon (eqs. 36–37) for a fireball of radius R_f = 0.002 E^(1/3)
//    (eq. 32). Collins et al. only apply it above 15 km/s, where vapor forms (`thermalExposure` leaves that to the caller).
//  - Airburst: a point source at height z_b radiating into the whole sphere, Φ = η E τ / (4πD²) at slant range
//    D = √(r² + z_b²) on a surface facing it (Glasstone & Dolan 1977, ch. 7), zero below the horizon. The default η is
//    the optical efficiency of bolides from the U.S. government sensor calibration of Brown et al. 2002 (Nature 420,
//    294): E = 8.2508 E₀^0.885 (kt), so η = E₀ / E rises from 9 % at 1 kt to 22 % at 1 Mt (Chelyabinsk, 500 kt: 19 %).
// The exposure that ignites a material or burns skin grows as E_Mt^(1/6) (eq. 39) from the 1 Mt values of Collins et al.
// table 1 (Glasstone & Dolan 1977, pp. 287–289), in `THERMAL_THRESHOLDS_1MT`.
// Layers: the energy budgets are physics, the overpressure fits and thresholds are empirical, η is a model. Limits:
// transmission τ = 1 by default (clear air), no refraction, no shielding, airbursts higher than the fireball.

import {KILOTON_TNT_J} from './entry'

/** Peak overpressure at the given distances (m, from a 1 kt explosion) with the damage it causes (Collins et al. 2005
 * table 4, from Glasstone & Dolan 1977). Pressures in Pa. */
export const BLAST_DAMAGE = Object.freeze([
  {pressurePa: 426000, distance1ktM: 126, damage: 'cars and trucks largely displaced and grossly distorted'},
  {pressurePa: 379000, distance1ktM: 133, damage: 'highway girder bridges collapse'},
  {pressurePa: 297000, distance1ktM: 149, damage: 'cars and trucks overturned and displaced'},
  {pressurePa: 273000, distance1ktM: 155, damage: 'multistory steel-framed buildings: extreme frame distortion, incipient collapse'},
  {pressurePa: 121000, distance1ktM: 229, damage: 'highway truss bridges collapse'},
  {pressurePa: 100000, distance1ktM: 251, damage: 'highway truss bridges: substantial distortion of bracing'},
  {pressurePa: 42600, distance1ktM: 389, damage: 'multistory wall-bearing buildings collapse'},
  {pressurePa: 38500, distance1ktM: 411, damage: 'multistory wall-bearing buildings: severe cracking, interior partitions blown down'},
  {pressurePa: 26800, distance1ktM: 502, damage: 'wood frame buildings almost completely collapse'},
  {pressurePa: 22900, distance1ktM: 549, damage: 'interior partitions of wood frame buildings blown down, roofs severely damaged'},
  {pressurePa: 6900, distance1ktM: 1160, damage: 'glass windows shatter'},
] as const)

/** Thermal exposure that ignites a material or burns skin during a 1 Mt event, J/m² (Collins et al. 2005 table 1, from
 * Glasstone & Dolan 1977). Scale with `thermalThresholdJm2`. */
export const THERMAL_THRESHOLDS_1MT = Object.freeze({
  clothing: 1.0e6, plywood: .67e6, grass: .38e6, newspaper: .33e6, deciduousTrees: .25e6,
  thirdDegreeBurns: .42e6, secondDegreeBurns: .25e6, firstDegreeBurns: .13e6,
})
export type ThermalThreshold = keyof typeof THERMAL_THRESHOLDS_1MT

const PX = 75000, RX = 290

function checkEnergy(energyJ: number, rangeM: number, burstAltitudeM: number) {
  if (!(energyJ > 0 && Number.isFinite(energyJ)) || !(rangeM >= 0 && Number.isFinite(rangeM)) || !(burstAltitudeM >= 0 && Number.isFinite(burstAltitudeM)))
    throw new RangeError('Blast needs a positive energy and a non-negative ground range and burst altitude')
}

/** Overpressure of a 1 kt surface burst at r₁ metres (eq. 54). */
const surfaceBurst1kt = (r1: number) => PX * RX / (4 * r1) * (1 + 3 * (RX / r1) ** 1.3)

export type BlastModel = 'collins' | 'free-air' | 'auto'

export interface BlastOptions {
  /** 'collins' (default): Collins et al. eqs. 54–58. 'free-air': Kinney & Graham at the slant range. 'auto': Collins et al.
   * up to a scaled burst height of 550 m, free-air above. */
  model?: BlastModel
  /** Ground reflection factor of the free-air model, 1 to 2. Default 1. */
  reflection?: number
  /** Ambient pressure for the free-air model, Pa. Default 101 325. */
  ambientPa?: number
}

/** Free-air incident overpressure of a TNT charge, Pa, at distance `distanceM` (Kinney & Graham 1985). */
export function freeAirOverpressurePa(energyJ: number, distanceM: number, ambientPa = 101325): number {
  if (!(energyJ > 0 && distanceM > 0 && ambientPa > 0) || ![energyJ, distanceM, ambientPa].every(Number.isFinite))
    throw new RangeError('Free-air overpressure needs a positive energy, distance and ambient pressure')
  // 1 kg of TNT is 4.184 MJ.
  const Z = distanceM / Math.cbrt(energyJ / 4.184e6)
  return ambientPa * 808 * (1 + (Z / 4.5) ** 2) / Math.sqrt((1 + (Z / .048) ** 2) * (1 + (Z / .32) ** 2) * (1 + (Z / 1.35) ** 2))
}

/**
 * Peak overpressure, Pa, at ground range `rangeM` from ground zero of an explosion of `energyJ` at `burstAltitudeM`
 * (0 for a crater-forming impact). Collins et al. 2005 eqs. 54–58 by default; see `BlastOptions`.
 */
export function blastOverpressurePa(energyJ: number, rangeM: number, burstAltitudeM = 0, options: BlastOptions = {}): number {
  checkEnergy(energyJ, rangeM, burstAltitudeM)
  const scale = Math.cbrt(energyJ / KILOTON_TNT_J), r1 = Math.max(rangeM / scale, 1e-9), zb1 = burstAltitudeM / scale
  const model = options.model ?? 'collins', reflection = options.reflection ?? 1
  if (model !== 'collins' && !(reflection >= 1 && reflection <= 2)) throw new RangeError('Blast reflection factor must be in [1, 2]')
  if (model === 'free-air' || model === 'auto' && zb1 > 550)
    return reflection * freeAirOverpressurePa(energyJ, Math.max(Math.hypot(rangeM, burstAltitudeM), 1e-9), options.ambientPa)
  if (!(zb1 > 0)) return surfaceBurst1kt(r1)
  const mach = zb1 < 550 ? 550 * zb1 / (1.2 * (550 - zb1)) : Infinity
  if (r1 >= mach) return surfaceBurst1kt(r1)
  return 3.14e11 * zb1 ** -2.6 * Math.exp(-34.87 * zb1 ** -1.73 * r1)
}

/** Peak wind speed behind a blast front of overpressure `pressurePa`, m/s (Collins et al. 2005 eq. 59). */
export function blastWindMs(pressurePa: number, ambientPa = 1e5, soundSpeedMs = 330): number {
  if (!(pressurePa >= 0 && ambientPa > 0 && soundSpeedMs > 0) || ![pressurePa, ambientPa, soundSpeedMs].every(Number.isFinite))
    throw new RangeError('Blast wind needs a non-negative overpressure and positive ambient pressure and sound speed')
  const x = pressurePa / (7 * ambientPa)
  return 5 * x * soundSpeedMs / Math.sqrt(1 + 6 * x)
}

/**
 * Largest ground range where `fn` (falling with range away from jumps) is at least `level`, by a log scan then bisection.
 * `peaks` are the ranges where `fn` can be largest (ground zero, the inner edge of the Mach region): below the level at
 * all of them, the answer is 0 without a scan.
 */
function outermost(fn: (r: number) => number, level: number, hiStart: number, peaks: readonly number[] = []) {
  if (peaks.length && peaks.every(r => fn(r) < level)) return 0
  let hi = hiStart
  while (fn(hi) >= level && hi < 1e12) hi *= 2
  if (fn(hi) >= level) return Infinity
  // Scan inward in 1 % steps for the last range at or above the level (the fits have jumps), then bisect that step.
  let lo = hi
  while (lo > 1e-6 && fn(lo) < level) lo /= 1.01
  if (fn(lo) < level) return 0
  hi = lo * 1.01
  for (let i = 0; i < 80; i++) {
    const mid = .5 * (lo + hi)
    if (fn(mid) >= level) lo = mid; else hi = mid
  }
  return lo
}

/** Largest ground range, m, at which the peak overpressure reaches `pressurePa` (0 if nowhere). */
export function overpressureRangeM(energyJ: number, pressurePa: number, burstAltitudeM = 0, options: BlastOptions = {}): number {
  checkEnergy(energyJ, 0, burstAltitudeM)
  if (!(pressurePa > 0 && Number.isFinite(pressurePa))) throw new RangeError('Overpressure range needs a positive pressure')
  const scale = Math.cbrt(energyJ / KILOTON_TNT_J), zb1 = burstAltitudeM / scale
  // Airbursts peak under the burst or (Collins et al.) at the inner edge of the Mach region; surface bursts at r → 0.
  const peaks = zb1 > 0 ? [0, ...(zb1 < 550 ? [550 * zb1 / (1.2 * (550 - zb1)) * scale] : [])] : []
  return outermost(r => blastOverpressurePa(energyJ, r, burstAltitudeM, options), pressurePa, 1000 * scale, peaks)
}

/** Fireball radius at the time of peak radiation, m: R_f = 0.002 E^(1/3) (Collins et al. 2005 eq. 32). */
export const fireballRadiusM = (energyJ: number) => .002 * Math.cbrt(energyJ)

/** Optical (radiated) share of a bolide's energy, from Brown et al. 2002: E = 8.2508 E₀^0.885 in kilotons. */
export function bolideLuminousEfficiency(energyJ: number): number {
  if (!(energyJ > 0 && Number.isFinite(energyJ))) throw new RangeError('Luminous efficiency needs a positive energy')
  const kt = energyJ / KILOTON_TNT_J
  return (kt / 8.2508) ** (1 / .885) / kt
}

export interface ThermalOptions {
  /** Height of the source, m; 0 (default) is a fireball on the ground (Collins et al. eq. 34). */
  burstAltitudeM?: number
  /** Radiated share of the energy. Default 3 × 10⁻³ on the ground, `bolideLuminousEfficiency` for an airburst. */
  luminousEfficiency?: number
  /** Atmospheric transmission, 0 to 1. Default 1. */
  transmission?: number
  /** Planet radius for the horizon, m. Default 6 371 000; Infinity for flat ground. */
  planetRadiusM?: number
}

/** Thermal exposure (radiant energy per area), J/m², at ground range `rangeM` (see the module notes). */
export function thermalExposureJm2(energyJ: number, rangeM: number, options: ThermalOptions = {}): number {
  const zb = options.burstAltitudeM ?? 0, R = options.planetRadiusM ?? 6371000, tau = options.transmission ?? 1
  checkEnergy(energyJ, rangeM, zb)
  const eta = options.luminousEfficiency ?? (zb > 0 ? bolideLuminousEfficiency(energyJ) : 3e-3)
  if (!(eta > 0 && eta <= 1 && tau >= 0 && tau <= 1 && R > 0)) throw new RangeError('Thermal exposure needs an efficiency in (0, 1], a transmission in [0, 1] and a positive planet radius')
  const Delta = Number.isFinite(R) ? rangeM / R : 0
  if (zb > 0) {
    // Below the horizon when the epicentral angle exceeds acos(R / (R + z_b)).
    if (Number.isFinite(R) && Delta >= Math.acos(R / (R + zb))) return 0
    const D2 = Number.isFinite(R) ? R * R + (R + zb) ** 2 - 2 * R * (R + zb) * Math.cos(Delta) : rangeM * rangeM + zb * zb
    return eta * energyJ * tau / (4 * Math.PI * D2)
  }
  if (!(rangeM > 0)) return Infinity
  // Share of the fireball above the horizon (eqs. 36–37).
  const Rf = fireballRadiusM(energyJ), h = Number.isFinite(R) ? 2 * R * Math.sin(Math.min(Delta, Math.PI) / 2) ** 2 : 0
  let f = 1
  if (h >= Rf) f = 0
  else if (h > 0) {const delta = Math.acos(h / Rf); f = 2 / Math.PI * (delta - h / Rf * Math.sin(delta))}
  return f * eta * energyJ * tau / (2 * Math.PI * rangeM * rangeM)
}

/** Exposure, J/m², that does `threshold` during an event of `energyJ`: the 1 Mt value times E_Mt^(1/6) (eq. 39). */
export function thermalThresholdJm2(threshold: ThermalThreshold, energyJ: number): number {
  if (!(energyJ > 0 && Number.isFinite(energyJ)) || !(threshold in THERMAL_THRESHOLDS_1MT)) throw new RangeError('Thermal threshold needs a known threshold and a positive energy')
  return THERMAL_THRESHOLDS_1MT[threshold] * (energyJ / (1000 * KILOTON_TNT_J)) ** (1 / 6)
}

/** Largest ground range, m, where the thermal exposure reaches `threshold` (an exposure in J/m², or a named threshold
 * scaled to the energy); 0 if nowhere. */
export function thermalRangeM(energyJ: number, threshold: number | ThermalThreshold, options: ThermalOptions = {}): number {
  const level = typeof threshold === 'number' ? threshold : thermalThresholdJm2(threshold, energyJ)
  if (!(level > 0 && Number.isFinite(level))) throw new RangeError('Thermal range needs a positive exposure')
  const zb = options.burstAltitudeM ?? 0
  return outermost(r => thermalExposureJm2(energyJ, r, options), level, Math.max(1, zb) + fireballRadiusM(energyJ), zb > 0 ? [0] : [])
}
