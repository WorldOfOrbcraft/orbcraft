// Pure angle arithmetic, kept apart from the projection registry so that importing a wrap function brings no
// projection with it (0.15.0 and 0.15.1 bundled the five d3 projections with wrapSigned).

/** Wrap an angle into [start, start + period), e.g. `wrapAngle(-10)` is 350 and `wrapAngle(x, 2 * Math.PI)` wraps radians. */
export function wrapAngle(value: number, period = 360, start = 0): number {const r = (value - start) % period; const wrapped = (r < 0 ? r + period : r) + start; return wrapped >= start + period ? start : wrapped}
/** Wrap an angle into (-period / 2, period / 2], e.g. a signed anomaly or heading difference. */
export function wrapSigned(value: number, period = 360): number {const half = period / 2; const r = value % period; const wrapped = r > half ? r - period : r <= -half ? r + period : r; return wrapped === 0 ? 0 : wrapped}
// Written as literals (exactly Math.PI / 180 and 180 / Math.PI, which a unit test holds) so that a bundler drops them
// where they are not used: Bun keeps an unused `Math.PI / 180`.
/** Radians per degree (`Math.PI / 180`): the one definition in the library (`tools/check-definitions.ts` refuses others). */
export const RAD = 0.017453292519943295
/** Degrees per radian (`180 / Math.PI`). */
export const DEG = 57.29577951308232
/** Which end a longitude of exactly ±180 (or an odd multiple) wraps to; see `wrapLongitude`. */
export type LongitudeSeam = 'west' | 'east'
/**
 * A longitude in degrees wrapped by whole turns. With the default `seam: 'west'` the result is in [-180, 180) and an
 * odd multiple of 180 becomes -180 (the main entry's behaviour since 0.1). With `'east'` the result is in [-180, 180]
 * and keeps the sign at the seam: 180 and 540 stay 180, -180 stays -180 (the behaviour of `./geodesy`'s
 * `wrapLongitude`, whose positions should not jump across the map when they land on the antimeridian).
 */
export function wrapLongitude(value: number, seam: LongitudeSeam = 'west'): number {
  const x = ((value + 180) % 360 + 360) % 360 - 180
  return x === -180 && seam === 'east' && value > 0 ? 180 : x
}

/**
 * The shorter turn in degrees from one angle to another, in [-180, 180) (a half turn is -180): what
 * `((to - from) % 360 + 540) % 360 - 180` wrote in the view controller, map cameras, gestures and graticule labels.
 */
export function shorterTurn(from: number, to: number): number {return wrapLongitude(to - from)}

/** `longitude` shifted by whole turns to lie within 180 degrees of `reference`
 * (a difference of exactly ±180 is kept), e.g. to unwrap points near a camera centre.
 */
export function nearestLongitude(longitude: number, reference: number): number {
  const difference = longitude - reference
  if (difference > 180) return longitude - 360 * Math.ceil((difference - 180) / 360)
  if (difference < -180) return longitude + 360 * Math.ceil((-180 - difference) / 360)
  return longitude
}

/** Degrees east of the antimeridian in [0, 360): `((longitude + 180) % 360 + 360) % 360`,
 * e.g. to index a global grid whose first column starts at -180.
 */
export function antimeridianOffset(longitude: number): number {
  return ((longitude + 180) % 360 + 360) % 360
}
