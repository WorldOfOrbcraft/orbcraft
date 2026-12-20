// Celestial frames of the universe modules (0.51): ICRS equatorial, IAU galactic and a galactocentric frame.
// All are right-handed, Cartesian, metres or parsecs as each function says.
import {RAD} from '../core/angles'

/**
 * ICRS → galactic rotation (row-major: rows are the galactic x, y, z axes in ICRS components). The Hipparcos
 * definition (ESA 1997, The Hipparcos and Tycho Catalogues, Vol. 1, §1.5.3, matrix A_G): x toward the Galactic centre
 * (l = 0, b = 0), y toward l = 90°, z toward the north Galactic pole.
 */
export const ICRS_TO_GALACTIC = /* @__PURE__ */ Object.freeze([
  -.054_875_560_4, -.873_437_090_2, -.483_835_015_5,
  +.494_109_427_9, -.444_829_630_0, +.746_982_244_5,
  -.867_666_149_0, -.198_076_373_4, +.455_983_776_2,
] as const)

/** Unit vector of right ascension and declination (degrees) in ICRS. */
export function equatorialDirection(raDeg: number, decDeg: number, out = new Float64Array(3)) {
  const a = raDeg * RAD, d = decDeg * RAD, c = Math.cos(d)
  out[0] = c * Math.cos(a); out[1] = c * Math.sin(a); out[2] = Math.sin(d)
  return out
}

/** ICRS vector → galactic vector. */
export function icrsToGalactic(v: ArrayLike<number>, out = new Float64Array(3)) {
  const m = ICRS_TO_GALACTIC, x = v[0], y = v[1], z = v[2]
  out[0] = m[0] * x + m[1] * y + m[2] * z
  out[1] = m[3] * x + m[4] * y + m[5] * z
  out[2] = m[6] * x + m[7] * y + m[8] * z
  return out
}

/** Galactic vector → ICRS vector (the transpose). */
export function galacticToIcrs(v: ArrayLike<number>, out = new Float64Array(3)) {
  const m = ICRS_TO_GALACTIC, x = v[0], y = v[1], z = v[2]
  out[0] = m[0] * x + m[3] * y + m[6] * z
  out[1] = m[1] * x + m[4] * y + m[7] * z
  out[2] = m[2] * x + m[5] * y + m[8] * z
  return out
}

/** Galactic longitude and latitude (degrees) of a galactic vector. */
export function galacticLonLat(v: ArrayLike<number>): [l: number, b: number] {
  const l = Math.atan2(v[1], v[0]) / RAD
  return [(l + 360) % 360, Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD]
}

/**
 * Sun's place in the galactocentric frame, parsecs: R₀ = 8.2 kpc and z₀ = 25 pc (Bland-Hawthorn & Gerhard 2016,
 * ARA&A 54, 529, Table 1/§3). The galactocentric frame here is the galactic frame shifted to the centre:
 * galactocentric = galactic − (R₀, 0, −z₀) (the small tilt of the Sun's height is ignored).
 */
export const SUN_GALACTOCENTRIC_PC = /* @__PURE__ */ Object.freeze([-8200, 0, 25] as const)

/** Heliocentric galactic parsecs → galactocentric parsecs. */
export function galacticToGalactocentric(v: ArrayLike<number>, out = new Float64Array(3)) {
  out[0] = v[0] + SUN_GALACTOCENTRIC_PC[0]; out[1] = v[1] + SUN_GALACTOCENTRIC_PC[1]; out[2] = v[2] + SUN_GALACTOCENTRIC_PC[2]
  return out
}

/** Galactocentric parsecs → heliocentric galactic parsecs. */
export function galactocentricToGalactic(v: ArrayLike<number>, out = new Float64Array(3)) {
  out[0] = v[0] - SUN_GALACTOCENTRIC_PC[0]; out[1] = v[1] - SUN_GALACTOCENTRIC_PC[1]; out[2] = v[2] - SUN_GALACTOCENTRIC_PC[2]
  return out
}
