// Pure angle arithmetic, kept apart from the projection registry so that importing a wrap function brings no
// projection with it (0.15.0 and 0.15.1 bundled the five d3 projections with wrapSigned).

/** Wrap an angle into [start, start + period), e.g. `wrapAngle(-10)` is 350 and `wrapAngle(x, 2 * Math.PI)` wraps radians. */
export function wrapAngle(value: number, period = 360, start = 0): number {const r = (value - start) % period; const wrapped = (r < 0 ? r + period : r) + start; return wrapped >= start + period ? start : wrapped}
/** Wrap an angle into (-period / 2, period / 2], e.g. a signed anomaly or heading difference. */
export function wrapSigned(value: number, period = 360): number {const half = period / 2; const r = value % period; const wrapped = r > half ? r - period : r <= -half ? r + period : r; return wrapped === 0 ? 0 : wrapped}
export function wrapLongitude(value: number): number {return ((value + 180) % 360 + 360) % 360 - 180}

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
