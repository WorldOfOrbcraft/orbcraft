import {BANDS, BOX, frameBounds, type SphereView} from './caps'

/**
 * Internal to `viewGeometry`, and exported from no entry: the share of the surface of the sphere
 * that the clip rectangle of a map whose formula is known shows (`ViewFrame`), from 0 to 1; NaN
 * for any other projection, and for a pseudocylindrical or monotone map under a clip circle.
 *
 * On a pseudocylindrical map it is summed over 64 bands of latitude of equal area (equal steps
 * of its sine), each counted with the longitudes whose x the rectangle holds at the middle of the
 * band when the rectangle holds its y there, out of the 2π a band spans. On an azimuthal map,
 * which shows what lies inside its clip circle, it is summed over 32 rings of equal area round
 * the middle of the map (equal steps of the cosine of the angle from it, out to the circle),
 * each counted with the share of 32 points round it that the rectangle holds. On a monotone map
 * the same bands are counted with the share of 129 longitudes, a 64th of a half turn apart (the
 * two at the cut each half), at which the rectangle holds the point at the middle of the band.
 * A frame that reads its own bounds (`FrameReading`: the conic maps and transverse Mercator)
 * gives its own share, NaN under a clip circle.
 */
export function shownShare(view: SphereView): number {
  const frame = view.frame
  if (!frame) return NaN
  // A frame that reads its own bounds sums its own share (`FrameReading`), with no clip circle.
  if (frame.reading) return view.outer ? NaN : frame.reading.share(frame)
  let sum = 0
  if (frame.monotone) {
    if (view.outer) return NaN
    // x and y off the grid of the map (`frameBounds`), which holds the middles of the bands: x is odd in the longitude
    // and y even, y odd in the latitude.
    const grid = frameBounds(frame).grid
    for (let i = 0; i < BANDS; i++) {
      const j = 2 * i + 1 - BANDS, row = Math.abs(j)
      for (let k = 0; k <= BANDS; k++) {
        const x = grid[k * (BANDS + 1) + row], y = grid[BOX + k * (BANDS + 1) + row] * Math.sign(j)
        if (y >= frame.bottom && y <= frame.top) sum += ((x >= frame.left && x <= frame.right ? 1 : 0) + (-x >= frame.left && -x <= frame.right ? 1 : 0)) * (k % BANDS ? 1 : 0.5)
      }
    }
    return sum / (2 * BANDS * BANDS)
  }
  if (frame.cylindrical) {
    if (view.outer) return NaN
    // f and y at the middles of the bands, as the formula gives them (`frameBounds`): f is even, so f at a sine of
    // (2i + 1) / BANDS - 1 is the grid's at its size, an even number of 128ths.
    const grid = frameBounds(frame).grid
    for (let i = 0; i < BANDS; i++) {
      const y = grid[129 + i], f = grid[Math.abs(4 * i + 2 - 128)]
      if (y >= frame.bottom && y <= frame.top && f > 0) {
        const west = Math.max(-Math.PI, frame.left / f), east = Math.min(Math.PI, frame.right / f)
        if (east > west) sum += east - west
      }
    }
    return sum / (2 * Math.PI * BANDS)
  }
  // Rings of equal area round the middle of the map, from the clip circle in: each counted with the share of 32 points
  // round it that the rectangle holds. `reach` is the cosine of the clip angle, a millionth of a radian wider.
  const reach = frame.reach, step = (1 - reach) / RINGS
  turns ??= Float64Array.from({length: 2 * RINGS}, (_, k) => (k & 1 ? Math.sin : Math.cos)(((k >> 1) + 0.5) / RINGS * 2 * Math.PI))
  for (let i = 0; i < RINGS; i++) {
    const radius = frame.raw(Math.acos(reach + (i + 0.5) * step), 0)[0]
    if (!(radius >= 0) || !Number.isFinite(radius)) return NaN
    for (let j = 0; j < RINGS; j++) {
      const x = radius * turns[2 * j], y = radius * turns[2 * j + 1]
      if (x >= frame.left && x <= frame.right && y >= frame.bottom && y <= frame.top) sum++
    }
  }
  return sum * step / (2 * RINGS)
}

/** The rings, and the points round each, over which the share of an azimuthal map is summed. */
const RINGS = 32
let turns: Float64Array | undefined

/**
 * The share of the sphere a view has to show for `viewGeometry` to give lines to d3 as they are,
 * without judging them (`docs/view-cost.md`).
 */
export const LINES_WHOLE_FROM = 0.55
/**
 * The share of the sphere from which `viewGeometry` gives a line it has not prepared yet to d3 as
 * it is, where the realm has `requestIdleCallback`, and prepares it in idle time for the views
 * after (`docs/frames-0154.md`): judging a line the first time costs more than drawing it whole.
 */
export const LINES_WHOLE_FIRST = 0.4
