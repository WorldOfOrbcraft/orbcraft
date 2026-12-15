// The obliquity of the ecliptic (0.26.0, `@dajiaohuang/orbcraft/geodesy/obliquity`; solar: `OBLIQUITY` was copied into
// `kernelPool.ts`, `subsolar.ts` and the covariance code, each a bare 84381.448). Scientific constants with their
// sources: the angle between the mean equator and the mean ecliptic of the date, at J2000.0 and as it changes with time,
// under the two conventions that software uses — the IAU 1976 value that JPL's ephemerides and NAIF's J2000 ecliptic
// frame fix (84381.448″, a constant of ECLIPJ2000), and the IAU 2006 (P03) value with its polynomial. They differ by
// 0.042″ at J2000. Nothing here is tied to a place on a map or to an authored world: an authored world gives its own
// obliquity to the climate or terminator functions, not through this module.
//
// Angles of the model are arcseconds; `meanObliquity` answers in radians and `meanObliquityDegrees` in degrees. Time is
// Julian centuries of TT from J2000.0 (`centuriesSinceJ2000`), the argument of the series. The polynomials are the
// published ones, for use within a few centuries of J2000; far outside them the cubic and quartic terms grow without
// meaning (long spans need a long-term precession model, which this is not).

/** An arcsecond in radians. */
export const ARCSECOND = Math.PI / 648000
/** Days in a Julian century. */
export const JULIAN_CENTURY_DAYS = 36525
/** The Julian date (TT) of J2000.0, 2000-01-01 12:00 TT. */
export const J2000_JULIAN_DATE = 2451545

/** Where a constant comes from. */
export interface ConstantSource {
  /** What publishes it: a resolution, a paper, a kernel. */
  citation: string
  url?: string
}
/** A model of the mean obliquity: ε(t) = Σ coefficients[k] · tᵏ, in arcseconds, t in Julian centuries of TT from J2000.0. */
export interface ObliquityModel {
  readonly id: 'iau1976' | 'iau2006' | (string & {})
  readonly name: string
  /** ε at J2000.0 in arcseconds (the first coefficient). */
  readonly j2000Arcseconds: number
  /** Arcseconds per century to the power k, from k = 0. */
  readonly coefficients: readonly number[]
  readonly source: readonly ConstantSource[]
  /** Scientific data (these two), as against an authored world's own value. */
  readonly nature: 'scientific'
}

/**
 * IAU 1976 (Lieske et al. 1977): ε = 84381.448″ − 46.8150″ t − 0.00059″ t² + 0.001813″ t³. The J2000.0 value is what the
 * JPL ephemerides' ecliptic and NAIF's `ECLIPJ2000` frame use, so a state vector in that ecliptic needs it, not the
 * newer one.
 */
export const OBLIQUITY_IAU1976: ObliquityModel = /* @__PURE__ */ Object.freeze({
  id: 'iau1976', name: 'IAU 1976', nature: 'scientific', j2000Arcseconds: 84381.448, coefficients: /* @__PURE__ */ Object.freeze([84381.448, -46.8150, -0.00059, 0.001813]),
  source: /* @__PURE__ */ Object.freeze([{citation: 'Lieske, J.H., Lederle, T., Fricke, W., Morando, B. (1977) Expressions for the precession quantities based upon the IAU (1976) system of astronomical constants. Astron. Astrophys. 58, 1–16; IAU 1976 System of Astronomical Constants'}]),
})
/**
 * IAU 2006 (P03; Capitaine, Wallace & Chapront 2003, adopted by IAU 2006 Resolution B1): ε = 84381.406″ − 46.836769″ t −
 * 0.0001831″ t² + 0.00200340″ t³ − 0.000000576″ t⁴ − 0.0000000434″ t⁵ (the mean obliquity of the date, `ε_A`).
 */
export const OBLIQUITY_IAU2006: ObliquityModel = /* @__PURE__ */ Object.freeze({
  id: 'iau2006', name: 'IAU 2006 (P03)', nature: 'scientific', j2000Arcseconds: 84381.406, coefficients: /* @__PURE__ */ Object.freeze([84381.406, -46.836769, -0.0001831, 0.00200340, -0.000000576, -0.0000000434]),
  source: /* @__PURE__ */ Object.freeze([
    {citation: 'Capitaine, N., Wallace, P.T., Chapront, J. (2003) Expressions for IAU 2000 precession quantities. Astron. Astrophys. 412, 567–586', url: 'https://doi.org/10.1051/0004-6361:20031539'},
    {citation: 'IAU 2006 Resolution B1 (adoption of the P03 precession); Hilton, J.L. et al. (2006) Report of the IAU Division I Working Group on Precession and the Ecliptic. Celest. Mech. Dyn. Astron. 94, 351–367', url: 'https://doi.org/10.1007/s10569-006-0001-2'},
  ]),
})
/** The models of this module by id. */
export const OBLIQUITY_MODELS: Readonly<Record<'iau1976' | 'iau2006', ObliquityModel>> = /* @__PURE__ */ Object.freeze({iau1976: OBLIQUITY_IAU1976, iau2006: OBLIQUITY_IAU2006})

/** The J2000.0 values alone, in arcseconds, for a constant that is fixed at the epoch (a frame definition). */
export const OBLIQUITY_J2000_ARCSECONDS = /* @__PURE__ */ Object.freeze({iau1976: 84381.448, iau2006: 84381.406})
/** The J2000.0 obliquity of the IAU 1976 / JPL / NAIF `ECLIPJ2000` convention, in radians. */
export const OBLIQUITY_J2000_RADIANS = 84381.448 * ARCSECOND

/** Julian centuries of TT since J2000.0 for a Julian date (TT). */
export function centuriesSinceJ2000(julianDateTT: number): number { return (julianDateTT - J2000_JULIAN_DATE) / JULIAN_CENTURY_DAYS }

/** The mean obliquity in arcseconds at `centuries` of TT from J2000.0 (default J2000.0), by `model` (default IAU 2006). */
export function meanObliquityArcseconds(centuries = 0, model: Pick<ObliquityModel, 'coefficients'> = OBLIQUITY_IAU2006): number {
  let sum = 0
  for (let k = model.coefficients.length - 1; k >= 0; k--) sum = sum * centuries + model.coefficients[k]
  return sum
}
/** The mean obliquity in radians. */
export function meanObliquity(centuries = 0, model: Pick<ObliquityModel, 'coefficients'> = OBLIQUITY_IAU2006): number { return meanObliquityArcseconds(centuries, model) * ARCSECOND }
/** The mean obliquity in degrees. */
export function meanObliquityDegrees(centuries = 0, model: Pick<ObliquityModel, 'coefficients'> = OBLIQUITY_IAU2006): number { return meanObliquityArcseconds(centuries, model) / 3600 }

/** A vector in three-dimensional space (any unit). */
export type Vector3 = readonly [number, number, number]
/**
 * Rotates a vector from the mean equator and equinox to the mean ecliptic of the same date: about x by ε (`obliquity` in
 * radians; default the IAU 1976 / ECLIPJ2000 constant). The solar sites' three copies of this rotation are this one.
 */
export function equatorialToEcliptic(vector: Vector3, obliquity = OBLIQUITY_J2000_RADIANS): [number, number, number] {
  const c = Math.cos(obliquity), s = Math.sin(obliquity)
  return [vector[0], c * vector[1] + s * vector[2], -s * vector[1] + c * vector[2]]
}
/** The inverse: from the mean ecliptic to the mean equator of the same date. */
export function eclipticToEquatorial(vector: Vector3, obliquity = OBLIQUITY_J2000_RADIANS): [number, number, number] {
  const c = Math.cos(obliquity), s = Math.sin(obliquity)
  return [vector[0], c * vector[1] - s * vector[2], s * vector[1] + c * vector[2]]
}
