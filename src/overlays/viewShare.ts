import type {SphereView} from './caps'

/** The bands of latitude, of equal area, over which the share of a pseudocylindrical map is summed. */
const BANDS = 64

/**
 * Internal to `viewGeometry`, and exported from no entry: the share of the surface of the sphere
 * that the clip rectangle of a map whose formula is known shows (`ViewFrame`), from 0 to 1; NaN
 * for any other projection, and for a pseudocylindrical map under a clip circle.
 *
 * On a pseudocylindrical map it is summed over 64 bands of latitude of equal area (equal steps
 * of its sine), each counted with the longitudes whose x the rectangle holds at the middle of the
 * band when the rectangle holds its y there, out of the 2π a band spans. On an azimuthal map,
 * which shows what lies inside its clip circle, it is summed over 32 rings of equal area round
 * the middle of the map (equal steps of the cosine of the angle from it, out to the circle),
 * each counted with the share of 32 points round it that the rectangle holds.
 */
export function shownShare(view: SphereView): number {
  const frame = view.frame
  if (!frame) return NaN
  const raw = frame.raw
  if (frame.cylindrical) {
    if (view.outer) return NaN
    let sum = 0
    for (let i = 0; i < BANDS; i++) {
      const phi = Math.asin((2 * i + 1) / BANDS - 1), y = raw(0, phi)[1]
      if (!(y >= frame.bottom && y <= frame.top)) continue
      const f = raw(1, phi)[0]
      if (!(f > 0)) continue
      const west = Math.max(-Math.PI, frame.left / f), east = Math.min(Math.PI, frame.right / f)
      if (east > west) sum += east - west
    }
    return sum / (2 * Math.PI * BANDS)
  }
  // Rings of equal area round the middle of the map, from the clip circle in: each counted with the share of 32 points
  // round it that the rectangle holds. `reach` is the cosine of the clip angle, a millionth of a radian wider.
  const reach = frame.reach, step = (1 - reach) / RINGS
  if (!turns) {
    turns = new Float64Array(2 * TURNS)
    for (let j = 0; j < TURNS; j++) {const a = (j + 0.5) / TURNS * 2 * Math.PI; turns[2 * j] = Math.cos(a); turns[2 * j + 1] = Math.sin(a)}
  }
  let sum = 0
  for (let i = 0; i < RINGS; i++) {
    const radius = raw(Math.acos(reach + (i + 0.5) * step), 0)[0]
    if (!(radius >= 0) || !Number.isFinite(radius)) return NaN
    let held = 0
    for (let j = 0; j < TURNS; j++) {
      const x = radius * turns[2 * j], y = radius * turns[2 * j + 1]
      if (x >= frame.left && x <= frame.right && y >= frame.bottom && y <= frame.top) held++
    }
    sum += held
  }
  return sum * step / (2 * TURNS)
}

/** The rings and the points round each over which the share of an azimuthal map is summed. */
const RINGS = 32, TURNS = 32
let turns: Float64Array | null = null

/**
 * The share of the sphere a view has to show for `viewGeometry` to give lines to d3 as they are,
 * without judging them (`docs/view-cost.md`).
 */
export const LINES_WHOLE_FROM = 0.55
