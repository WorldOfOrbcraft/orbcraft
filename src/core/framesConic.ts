// The frames of d3-geo's three conic maps (`docs/frames-more-0155.md`; in the core since 0.15.9, `docs/view-0159.md`): frames that read their own bounds
// (`FrameReading`), so that the code below comes into a bundle with the frame and not with the culling. Nothing is
// imported but types, and the three frames made at the top of the module are pure.
import type {GeoProjection} from 'd3-geo'
import type {FrameBox as ViewFrame, FrameReading, ProjectionFrame} from './frames'
import {RAD} from './angles'

type Raw = (lambda: number, phi: number) => [number, number]
/**
 * A conic map: a point of turned longitude λ and latitude φ goes to ρ(φ) times (sin nλ, -cos nλ) from the apex
 * (0, ρ0), as d3 writes all three (`raw`), with ρ monotone in φ.
 */
interface Cone {n: number; rho0: number; rho: (phi: number) => number; raw: Raw}
/**
 * The cone moved so that the middle of the turned sphere, which d3 puts at ρ0 - ρ(0), is at 0, as the culling takes a
 * formula: the apex at (0, ρ(0)). x is d3's to the bit; y is d3's less its value at the middle, to its last digits.
 */
function centred(cone: Cone): Cone {
  const {n, rho} = cone, apex = rho(0)
  return {n, rho0: apex, rho, raw: (x, y) => {const r = rho(y); return [r * Math.sin(n * x), apex - r * Math.cos(n * x)]}}
}

// π, π / 2 and 2π as JavaScript computes them, d3's epsilon, and the bands and longitudes of the share of the sphere.
const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, TAU = 6.283185307179586, EPSILON = 1e-6, BANDS = 64, ROOM = 1e-12
// d3's radians (`RAD` of ./angles): a parallel of `parallels()` in degrees times it is the angle d3 takes.
const tany = (y: number) => Math.tan((HALF_PI + y) / 2)

// As d3-geo 3.1 has them (conicConformalRaw, conicEqualAreaRaw, conicEquidistantRaw), step for step, so that a map made
// with d3 is known by its numbers. Where d3 makes another map of the parallels (n of 0, or below its epsilon: Mercator,
// a cylindrical equal-area map, the equirectangular map), there is no cone.
function conformal(y0: number, y1: number): Cone | null {
  const cy0 = Math.cos(y0), n = y0 === y1 ? Math.sin(y0) : Math.log(cy0 / Math.cos(y1)) / Math.log(tany(y1) / tany(y0)), f = cy0 * Math.pow(tany(y0), n) / n
  if (!n || !Number.isFinite(n) || !Number.isFinite(f)) return null
  const rho = (y: number) => {
    if (f > 0) {if (y < -HALF_PI + EPSILON) y = -HALF_PI + EPSILON}
    else if (y > HALF_PI - EPSILON) y = HALF_PI - EPSILON
    return f / Math.pow(tany(y), n)
  }
  return {n, rho0: f, rho, raw: (x, y) => {const r = rho(y); return [r * Math.sin(n * x), f - r * Math.cos(n * x)]}}
}
function equalArea(y0: number, y1: number): Cone | null {
  const sy0 = Math.sin(y0), n = (sy0 + Math.sin(y1)) / 2
  if (!(Math.abs(n) >= EPSILON)) return null
  const c = 1 + sy0 * (2 * n - sy0), r0 = Math.sqrt(c) / n
  const rho = (y: number) => Math.sqrt(c - 2 * n * Math.sin(y)) / n
  return {n, rho0: r0, rho, raw: (x, y) => {const r = rho(y); return [r * Math.sin(x *= n), r0 - r * Math.cos(x)]}}
}
function equidistant(y0: number, y1: number): Cone | null {
  const cy0 = Math.cos(y0), n = y0 === y1 ? Math.sin(y0) : (cy0 - Math.cos(y1)) / (y1 - y0), g = cy0 / n + y0
  if (!(Math.abs(n) >= EPSILON) || !Number.isFinite(g)) return null
  return {n, rho0: g, rho: y => g - y, raw: (x, y) => {const gy = g - y, nx = n * x; return [gy * Math.sin(nx), g - gy * Math.cos(nx)]}}
}

/** True when an angle p, give or take whole turns, lies between lo and hi. */
function holds(lo: number, hi: number, p: number): boolean {
  return p + Math.ceil((lo - p) / TAU) * TAU <= hi
}

/**
 * The reading of a cone. Over a cap that keeps clear of the poles and of the cut, the turned longitudes lie between
 * `west` and `east` and the sines of latitude between `least` and `most`, so nλ lies between n west and n east, and ρ,
 * monotone in φ, between its values at the least and the most latitude. x = ρ sin nλ and y = ρ0 - ρ cos nλ then lie
 * between the least and the most of the products of those ranges, which are independent: of ρ and of the sine and
 * cosine of nλ, whose ranges are those at the two ends and 1 or -1 where a peak lies between them. |n| is at most 1 (it
 * is the sine of a latitude between the parallels, for all three kinds) and the longitudes lie within the cut, so nλ
 * never reaches a half turn, where the cosine would be -1. Everything d3 passes to the clip rectangle of what the cap
 * holds is the map of a point of the cap, so the cap lies beyond a side when that box does.
 */
function readingOf(cone: Cone): FrameReading {
  const {n, rho0, rho, raw} = cone
  let bands: Float64Array | null = null
  return {
    raw,
    // d3 draws a point of a cone about as cheaply as one of Mercator: judging a line the first time cost more than
    // drawing it whole at every share measured, down to 0.045 (docs/frames-core-0155.md).
    first: 0,
    beyond(frame: ViewFrame, west: number, east: number, least: number, most: number): boolean {
      const a = n * west, b = n * east, lo = Math.min(a, b), hi = Math.max(a, b)
      const r0 = rho(Math.asin(least)), r1 = rho(Math.asin(most))
      // A ρ that is not a number makes every comparison below false: not beyond.
      const ra = Math.min(r0, r1), rb = Math.max(r0, r1)
      let s0 = Math.min(Math.sin(lo), Math.sin(hi)), s1 = Math.max(Math.sin(lo), Math.sin(hi))
      const c0 = Math.min(Math.cos(lo), Math.cos(hi))
      let c1 = Math.max(Math.cos(lo), Math.cos(hi))
      if (holds(lo, hi, HALF_PI)) s1 = 1
      if (holds(lo, hi, -HALF_PI)) s0 = -1
      if (holds(lo, hi, 0)) c1 = 1
      const x0 = Math.min(ra * s0, rb * s0, ra * s1, rb * s1), x1 = Math.max(ra * s0, rb * s0, ra * s1, rb * s1)
      const p0 = Math.min(ra * c0, rb * c0, ra * c1, rb * c1), p1 = Math.max(ra * c0, rb * c0, ra * c1, rb * c1)
      // Room for the last digits of the formula and of the products, relative to the largest of the numbers taken.
      const room = ROOM * (Math.abs(rho0) + Math.abs(ra) + Math.abs(rb)) + 1e-12
      return x1 + room < frame.left || x0 - room > frame.right || rho0 - p0 + room < frame.bottom || rho0 - p1 - room > frame.top
    },
    share(frame: ViewFrame): number {
      // 64 bands of latitude of equal area, each counted with the share of 129 longitudes, a 64th of a half turn apart
      // (the two at the cut each half), at which the rectangle holds the point at the middle of the band. ρ of the bands
      // and the sine and cosine of nλ at the longitudes are the cone's own, made once: a view only multiplies.
      if (!bands) {
        bands = new Float64Array(BANDS + 4 * BANDS + 2)
        for (let i = 0; i < BANDS; i++) bands[i] = rho(Math.asin((2 * i + 1) / BANDS - 1))
        for (let k = 0; k <= 2 * BANDS; k++) {
          const t = n * (k / BANDS - 1) * PI
          bands[BANDS + 2 * k] = Math.sin(t); bands[BANDS + 2 * k + 1] = Math.cos(t)
        }
      }
      const {left, right, bottom, top} = frame
      let sum = 0
      for (let i = 0; i < BANDS; i++) {
        const r = bands[i]
        for (let k = 0; k <= 2 * BANDS; k++) {
          const x = r * bands[BANDS + 2 * k], y = rho0 - r * bands[BANDS + 2 * k + 1]
          if (x >= left && x <= right && y >= bottom && y <= top) sum += k % (2 * BANDS) ? 1 : 0.5
        }
      }
      return sum / (2 * BANDS * BANDS)
    },
  }
}

/**
 * A frame of one kind of conic map, for every pair of standard parallels: it reads the parallels of a projection
 * (`parallels()`, as d3's conic projections have it) and the formula of the cone they make, which the culling then
 * checks against what the projection does, as for any frame. A projection without `parallels`, or whose parallels make
 * no cone, is not known by it.
 */
function conicFamily(make: (y0: number, y1: number) => Cone | null, y0: number, y1: number): ProjectionFrame {
  const readings = new Map<string, FrameReading | null>()
  const read = (projection: GeoProjection): FrameReading | null => {
    const parallels = (projection as unknown as {parallels?: () => [number, number]}).parallels
    if (typeof parallels !== 'function') return null
    const p = parallels.call(projection)
    if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) return null
    const key = p[0] + ',' + p[1]
    let reading = readings.get(key)
    if (reading === undefined) {
      const cone = make(p[0] * RAD, p[1] * RAD)
      readings.set(key, reading = cone && readingOf(centred(cone)))
    }
    return reading
  }
  // A minifier may inline make at each call site. Keep initialization independent
  // of that callback so the bundler can move each frame into its own projection.
  let raw: Raw | undefined
  return {shape: 'conic', get raw() { return raw ??= make(y0, y1)!.raw }, read}
}
/** Internal, for the tests: the cone d3 makes of the parallels, in radians, of each kind, its formula as d3 writes it. */
export const cones = {conformal, equalArea, equidistant}

/**
 * The frames of d3-geo's Lambert conformal conic (`geoConicConformal`), Albers equal-area conic (`geoConicEqualArea`,
 * `geoAlbers`) and equidistant conic (`geoConicEquidistant`) maps, with any standard parallels; `raw` is d3's formula for
 * its default parallels. Register them (`registerProjectionFrame`) to have such maps culled by their formula.
 */
export const conicConformalFrame: ProjectionFrame = /* @__PURE__ */ conicFamily(conformal, 30 * RAD, 30 * RAD)
export const conicEqualAreaFrame: ProjectionFrame = /* @__PURE__ */ conicFamily(equalArea, 0, PI / 3)
export const conicEquidistantFrame: ProjectionFrame = /* @__PURE__ */ conicFamily(equidistant, 0, PI / 3)
