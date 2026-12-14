// The ranking and seam rules that `graticuleLabels` (/guides) and `graticuleLabelRequests` (/labels) share (0.23.0):
// one copy, internal to the library (not exported from an entry).

/** Round values first: a label's rank is the first of these that its value is a multiple of (0 is one of all). */
export const GRATICULE_ROUND: readonly number[] = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01]
/** How far, in degrees, a meridian's anchor is moved to find whether it lies on the map's seam. */
export const GRATICULE_SEAM_NUDGE = 1e-6
/** Whether `value` is a whole multiple of `m` (to 1e-9 of a step). */
export const graticuleMultiple = (value: number, m: number): boolean => Math.abs(value / m - Math.round(value / m)) < 1e-9
/** The index in `GRATICULE_ROUND` of the first step `value` is a multiple of, or its length for none. */
export function graticuleRank(value: number): number {
  const k = GRATICULE_ROUND.findIndex(m => graticuleMultiple(value, m))
  return k < 0 ? GRATICULE_ROUND.length : k
}
