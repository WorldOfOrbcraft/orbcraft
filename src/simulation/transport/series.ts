// Small-angle series for the transport's hot loops. Every angle these see is a few grid cells, where a short Taylor
// series in Horner form (multiplications only) is exact to about 1e-16 relative and several times cheaper than the
// library function; each helper names the range it is valid in, and callers take the library function outside it.

const S3 = 1 / 6, S5 = 1 / 120, S7 = 1 / 5040, S9 = 1 / 362880, S11 = 1 / 39916800
const C2 = 1 / 2, C4 = 1 / 24, C6 = 1 / 720, C8 = 1 / 40320, C10 = 1 / 3628800, C12 = 1 / 479001600
const A3 = 1 / 3, A5 = 1 / 5, A7 = 1 / 7, A9 = 1 / 9, A11 = 1 / 11, A13 = 1 / 13, A15 = 1 / 15
const B3 = 1 / 6, B5 = 3 / 40, B7 = 15 / 336, B9 = 105 / 3456, B11 = 945 / 42240

/** sin of an angle, by series below 0.3 rad, else the library function. */
export function sinSmall(t: number): number {
  if (t < .3 && t > -.3) {const t2 = t * t; return t + t * t2 * (-S3 + t2 * (S5 + t2 * (-S7 + t2 * (S9 - t2 * S11))))}
  return Math.sin(t)
}
/** cos of an angle, by series below 0.3 rad, else the library function. */
export function cosSmall(t: number): number {
  if (t < .3 && t > -.3) {const t2 = t * t; return 1 + t2 * (-C2 + t2 * (C4 + t2 * (-C6 + t2 * (C8 + t2 * (-C10 + t2 * C12)))))}
  return Math.cos(t)
}
/** atan(r) for |r| <= 0.1 (the first omitted term is below 6e-18 r). */
export function atanSeries(r: number): number {
  const r2 = r * r
  return r - r * r2 * (A3 - r2 * (A5 - r2 * (A7 - r2 * (A9 - r2 * (A11 - r2 * (A13 - r2 * A15))))))
}
/** asin(d) for |d| < 0.05 (the first omitted term is below 5e-18 d). */
export function asinSeries(d: number): number {
  const d2 = d * d
  return d + d * d2 * (B3 + d2 * (B5 + d2 * (B7 + d2 * (B9 + d2 * B11))))
}
/** Math.floor of a finite value within the int32 range, as an integer the JIT keeps in a register. */
export function floorInt(v: number): number {
  const t = v | 0
  return t > v ? t - 1 : t
}
