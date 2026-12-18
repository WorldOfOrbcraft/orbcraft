import type {GeoProjection} from 'd3-geo'
import {createProjection, normalizeCamera, projectionDefinition} from '../core/projection'
import type {Camera, LonLat, ProjectionId, Viewport} from '../core/types'

// Row-wise inverse of the built-in maps (0.28: Natural Earth, Equal Earth, equirectangular; 0.29: Mercator and the
// orthographic globe; 0.31: Mollweide, once registered; 0.32: the azimuthal equidistant, equal-area, stereographic and
// gnomonic maps and the interrupted Mollweide, once registered). On the cylindrical and pseudocylindrical maps the unrotated
// latitude depends only on the pixel row and the unrotated longitude is linear in x, so the Newton solve that d3 runs
// for every pixel runs once per row.
// On the orthographic globe and the other azimuthal maps the raw inverse needs both coordinates, so only the row terms
// are shared; the gain there is the round trip, stream clip and arrays that `invertPoint` spends on every pixel well
// inside the disc. The interrupted Mollweide repeats d3-geo-projection's `interrupt` (projections/lobes interruptedRaw):
// the lobe by x, Mollweide's inverse, and the forward map's check, whose Newton solve depends on the row alone.
// Every remaining operation repeats d3-geo 3.1.2 step for step (`scaleTranslate`, `recenter`, the raw inverse,
// `rotateRadians`, degrees), so the result is the same double, bit for bit. Each row is checked against
// `projection.invert` at one point first; a row that differs (another d3 version, a projection changed after
// `createProjection`) keeps the general path.

const pi = Math.PI, halfPi = pi / 2, tau = pi * 2, degrees = 180 / pi, radians = pi / 180
const asin = (x: number) => x > 1 ? halfPi : x < -1 ? -halfPi : Math.asin(x)
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2

/** Per row: the unrotated latitude and what turns x into the unrotated longitude. */
interface RawRow {phi: number; a: number; b: number}

function naturalEarthRow(y: number, row: RawRow) {
  let phi = y, i = 25, delta, phi2
  do {
    phi2 = phi * phi
    const phi4 = phi2 * phi2
    phi -= delta = (phi * (1.007226 + phi2 * (0.015085 + phi4 * (-0.044475 + 0.028874 * phi2 - 0.005916 * phi4))) - y) /
        (1.007226 + phi2 * (0.015085 * 3 + phi4 * (-0.044475 * 7 + 0.028874 * 9 * phi2 - 0.005916 * 11 * phi4)))
  } while (Math.abs(delta) > 1e-6 && --i > 0)
  // λ = x / D
  row.a = 0.8707 + (phi2 = phi * phi) * (-0.131979 + phi2 * (-0.013791 + phi2 * phi2 * phi2 * (0.003971 - 0.001529 * phi2)))
  row.phi = phi
}
function equalEarthRow(y: number, row: RawRow) {
  let l = y, l2 = l * l, l6 = l2 * l2 * l2
  for (let i = 0, delta, fy, fpy; i < 12; ++i) {
    fy = l * (A1 + A2 * l2 + l6 * (A3 + A4 * l2)) - y
    fpy = A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)
    l -= delta = fy / fpy, l2 = l * l, l6 = l2 * l2 * l2
    if (Math.abs(delta) < 1e-12) break
  }
  // λ = M · x · P / cos(l)
  row.a = A1 + 3 * A2 * l2 + l6 * (7 * A3 + 9 * A4 * l2)
  row.b = Math.cos(l)
  row.phi = asin(Math.sin(l) / M)
}
function equirectangularRow(y: number, row: RawRow) {row.phi = y}
// mercatorRaw.invert: [x, 2 atan(exp(y)) − π/2]
function mercatorRow(y: number, row: RawRow) {row.phi = 2 * Math.atan(Math.exp(y)) - halfPi}
// d3-geo-projection 4.0.0 mollweideBromleyRaw(√2 / (π/2), √2, π).invert: θ = asin(y / √2),
// [x / (cx · cos θ), asin((2θ + sin 2θ) / π)]. λ = x / a as on Natural Earth.
const MOLLWEIDE_CX = Math.SQRT2 / halfPi, MOLLWEIDE_CY = Math.SQRT2
function mollweideRow(y: number, row: RawRow) {
  const theta = asin(y / MOLLWEIDE_CY)
  row.a = MOLLWEIDE_CX * Math.cos(theta)
  row.phi = asin((2 * theta + Math.sin(2 * theta)) / pi)
}
// The azimuthal raw inverses need x; the row keeps y and y².
function azimuthalRow(y: number, row: RawRow) {row.phi = y; row.a = y * y}

// d3-geo 3.1.2's `azimuthalInvert(angle)`: the angle from the centre of a point at raw distance z (0.32: beside the
// orthographic asin z, 1 the equidistant z, 2 the equal-area 2 asin(z / 2), 3 the stereographic 2 atan z and 4 the
// gnomonic atan z), and the radius of the disc a clip angle ω cuts (raw units), by the forward maps. The angle is
// chosen by number in the inverter (`azimuthAngle`), the globe's asin inline as before 0.32.
type Azimuth = 0 | 1 | 2 | 3 | 4
const azimuths: Partial<Record<ProjectionId, {angle: Azimuth, radius: (omega: number) => number}>> = {
  orthographic: {angle: 0, radius: Math.sin},
  'azimuthal-equidistant': {angle: 1, radius: omega => omega},
  'azimuthal-equal-area': {angle: 2, radius: omega => 2 * Math.sin(omega / 2)},
  stereographic: {angle: 3, radius: omega => Math.tan(omega / 2)},
  gnomonic: {angle: 4, radius: Math.tan},
}
const azimuthAngle = (angle: Azimuth, z: number) =>
  angle === 0 ? asin(z) : angle === 1 ? z : angle === 2 ? 2 * asin(z / 2) : angle === 3 ? 2 * Math.atan(z) : Math.atan(z)

// The interrupted Mollweide of projections/by-id/interrupted-mollweide (d3-geo-projection 4.0's lobes), as
// projections/lobes `interruptedRaw` builds its forward map and inverse from projections/raws `mollweideRaw`. Each lobe
// is west, centre and east longitude (radians), the x of its centre on the equator (`project(c, 0)[0]`, also what the
// forward map adds for every latitude, as the lobes' tips are at 0°), and d3's bound box in x.
const INTERRUPTED_MOLLWEIDE_LOBES = [[[-180, -100, -40], [-40, 30, 180]], [[-180, -160, -100], [-100, -60, -20], [-20, 20, 80], [80, 140, 180]]]
interface Hemisphere {west: Float64Array; c: Float64Array; east: Float64Array; off: Float64Array; x0: Float64Array; x1: Float64Array; y0: number; y1: number}
let interruptedLobes: Hemisphere[] | undefined
// mollweideRaw's forward map, step for step: [cx · λ · cos θ, cy · sin θ] for θ of φ (mollweideTheta below).
const mollweideX = (lambda: number, phi: number) => MOLLWEIDE_CX * lambda * Math.cos(mollweideTheta(phi))
const mollweideY = (phi: number) => MOLLWEIDE_CY * Math.sin(mollweideTheta(phi))
function interruptedMollweideLobes(): Hemisphere[] {
  return interruptedLobes ??= INTERRUPTED_MOLLWEIDE_LOBES.map((lobes, h) => {
    const of = (i: number) => Float64Array.from(lobes, lobe => lobe[i] * radians)
    const west = of(0), c = of(1), east = of(2), pole = (h ? -90 : 90) * radians
    // interruptedRaw's bounds: x from project(west, 0) to project(east, 0), y from project(c, 0) to project(c, pole).
    let y0 = mollweideY(0), y1 = mollweideY(pole)
    if (y0 > y1) { const t = y0; y0 = y1; y1 = t }
    return {west, c, east, off: c.map(l => mollweideX(l, 0)), x0: west.map(l => mollweideX(l, 0)), x1: east.map(l => mollweideX(l, 0)), y0, y1}
  })
}
/** interruptedRaw's forward map of a point of longitude λ on the row whose θ (of the forward map) is `theta`. */
function interruptedX(hemisphere: Hemisphere, lambda: number, cosTheta: number) {
  const {east, c, off} = hemisphere
  let i = 0
  for (const n = east.length - 1; i < n && lambda > east[i]; ++i);
  return MOLLWEIDE_CX * (lambda - c[i]) * cosTheta + off[i]
}

/** How the raw inverse turns x into λ: 0 x / a, 1 M x a / b, 2 x, 3 d3's `azimuthalInvert(angle)`, 4 the interrupted
 * Mollweide. */
type Lambda = 0 | 1 | 2 | 3 | 4
const rawRows: Partial<Record<ProjectionId, {row: (y: number, row: RawRow) => void, lambda: Lambda}>> = {
  'natural-earth': {row: naturalEarthRow, lambda: 0},
  'equal-earth': {row: equalEarthRow, lambda: 1},
  equirectangular: {row: equirectangularRow, lambda: 2},
  mercator: {row: mercatorRow, lambda: 2},
  orthographic: {row: azimuthalRow, lambda: 3},
  mollweide: {row: mollweideRow, lambda: 0},
  'azimuthal-equidistant': {row: azimuthalRow, lambda: 3},
  'azimuthal-equal-area': {row: azimuthalRow, lambda: 3},
  stereographic: {row: azimuthalRow, lambda: 3},
  gnomonic: {row: azimuthalRow, lambda: 3},
  'interrupted-mollweide': {row: mollweideRow, lambda: 4},
}

export interface ProjectedRow {
  /** Writes the inverse of pixel x of this row (degrees, not wrapped) into `out`. */
  invert(x: number, out: LonLat): void
  /** Writes the inverses of pixel x into `out` and of `mirrorX` into `mirror`, sharing the trigonometry where `mirrorX`
   * is the exact mirror image of x about the map's central meridian (0.29). sin, asin and atan2 are odd and cos even
   * to the bit (as in fdlibm, and checked over 4·10⁶ arguments in Bun; the scan tests compare every pixel), so the
   * mirror's unrotated and rotated longitudes are the exact negatives and its latitude the same. Returns false, with
   * `mirror` unwritten, where the two are not exact mirrors or a signed zero could differ; the caller inverts
   * `mirrorX` itself. */
  invertPair(x: number, mirrorX: number, out: LonLat, mirror: LonLat): boolean
  /** True where pairing saves work: a turned sphere or the globe's raw inverse (not Mercator's or the plain
   * equirectangular's arithmetic). */
  readonly paired: boolean
}

/** A row inverter for a projection made by `createProjection(kind, camera, …)`, or undefined when `kind` has none or
 * the projection carries settings the fast path does not repeat. The returned row is valid until the next call. */
export function projectedRows(projection: GeoProjection, kind: ProjectionId, camera: Camera): ((y: number, probeX: number) => ProjectedRow | undefined) | undefined {
  const raw = rawRows[kind]
  if (!raw || !projection.invert) return undefined
  const [tx, ty] = projection.translate(), k = projection.scale()
  if (projection.angle() !== 0 || projection.reflectX() || projection.reflectY()) return undefined
  const {longitude, latitude} = normalizeCamera(camera, kind)
  // createProjection: rotate([-longitude, -latitude, 0]) and centre [0, 0], or for a map that keeps its normal aspect
  // rotate([-longitude, 0, 0]) and centre [0, latitude]. d3 stores each angle as `value % 360 * radians`.
  const along = projectionDefinition(kind)?.camera === 'longitude'
  const phiC = along ? latitude % 360 * radians : 0
  const center = projection.center()
  if (center[0] !== 0 || center[1] !== phiC * degrees) return undefined
  // recenter(): centre = scaleTranslate(k, 0, 0)(raw(0, φc)) = [0 + k·0, 0 − k·y], translate − centre.
  let dx = tx, dy = ty
  if (along) {
    if (kind === 'mercator') {
      const cy = 0 - k * Math.log(Math.tan((halfPi + phiC) / 2))
      dx = tx - (0 + k * 0); dy = ty - cy
    } else if (kind === 'interrupted-mollweide') {
      // The forward map of [0, φc]: the lobe that holds longitude 0 on φc's side of the equator.
      const theta = mollweideTheta(phiC)
      dx = tx - (0 + k * interruptedX(interruptedMollweideLobes()[+(phiC < 0)], 0, Math.cos(theta)))
      dy = ty - (0 - k * (MOLLWEIDE_CY * Math.sin(theta)))
    } else return undefined
  }
  const dl = -longitude % 360 * radians % tau, dp = along ? 0 : -latitude % 360 * radians, dg = 0
  const cosDP = Math.cos(dp), sinDP = Math.sin(dp), cosDG = Math.cos(dg), sinDG = Math.sin(dg)
  // rotateRadians: λ alone, φγ alone, both, or the identity (which wraps λ as rotationLambda does).
  const phiGamma = dp !== 0 || dg !== 0, ndl = -dl, wrapAlone = !dl && !phiGamma
  const state: RawRow = {phi: 0, a: 0, b: 0}
  let yr = 0, cosPhi = 0, z = 0
  const lambda = raw.lambda, angle = azimuths[kind]?.angle ?? 0
  // The interrupted Mollweide's row: its hemisphere's lobes, whether d3's bound boxes hold the row, and the forward
  // map's cos θ and whether its y passes the check (both of the row's latitude alone).
  const lobes = lambda === 4 ? interruptedMollweideLobes() : undefined
  // The inverse picks the hemisphere by y < 0 and the forward map by φ < 0, which differ only for a y that underflows.
  let hemisphere = lobes?.[0], forward = hemisphere, rowIn = false, cosForward = 0
  // The last raw-and-rotated inverse: λ before the turn about the axis, φ, and whether its mirror image is exact.
  let lr = 0, pr = 0, exact = false
  // The turn of the sphere from the raw inverse's λ, φ (cos φ, sin φ given) into lr, pr.
  const turn = (l: number, p: number, cp: number, sp: number) => {
    exact = true
    if (phiGamma) {
      const cx = Math.cos(l) * cp, cy = Math.sin(l) * cp, kk = sp * cosDG - cy * sinDG
      l = Math.atan2(cy * cosDG + sp * sinDG, cx * cosDP + kk * sinDP)
      p = asin(kk * cosDP - cx * sinDP)
      // With γ = 0 the mirror's sums differ from these only by signed zeros, which a zero cy or sin φ would expose.
      exact = dg === 0 && cy !== 0 && sp !== 0
    }
    lr = l; pr = p
  }
  // One raw inverse per family (0.32), each its own function, so that a page that shows several maps does not run them
  // all through one function's branches.
  const core = lambda === 3 ? (xr: number) => {
    // azimuthalInvert(angle): z = √(x² + y²), c = angle(z), [atan2(x sin c, z cos c), asin(z && y sin c / z)]
    const r = Math.sqrt(xr * xr + state.a), c = angle === 0 ? asin(r) : azimuthAngle(angle, r), sc = Math.sin(c), cc = Math.cos(c)
    const p = asin(r && yr * sc / r)
    turn(Math.atan2(xr * sc, r * cc), p, phiGamma ? Math.cos(p) : 0, phiGamma ? Math.sin(p) : 0)
  } : lambda === 4 ? (xr: number) => {
    // interruptedRaw's inverse: the lobe whose bound box holds the point, Mollweide's inverse about its centre, and
    // null (NaN here) unless the forward map comes back within 10⁻⁶ in both coordinates.
    const {x0, x1, c, off} = hemisphere!
    let i = -1, l = NaN, p = NaN
    if (rowIn) for (let n = 0; n < x0.length; n++) if (x0[n] <= xr && xr < x1[n]) { i = n; break }
    if (i >= 0) {
      const at = (xr - off[i]) / state.a + c[i]
      if (Math.abs(interruptedX(forward!, at, cosForward) - xr) < 1e-6) { l = at; p = state.phi }
    }
    turn(l, p, cosPhi, z)
  } : (xr: number) => {
    turn(lambda === 0 ? xr / state.a : lambda === 1 ? M * xr * state.a / state.b : xr, state.phi, cosPhi, z)
  }
  const finish = (l: number, p: number, point: LonLat) => {
    if (dl) {
      l += ndl
      if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    } else if (wrapAlone && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    point[0] = l * degrees; point[1] = p * degrees
  }
  const out: ProjectedRow = {
    invert(x, point) {
      core((x - dx) / k)
      finish(lr, pr, point)
    },
    invertPair(x, mirrorX, point, mirror) {
      const a = x - dx
      core(a / k)
      finish(lr, pr, point)
      // (−a) / k is −(a / k) to the bit: the mirror's raw x is the exact negative.
      if (mirrorX - dx !== -a || a === 0 || !exact) return false
      finish(-lr, pr, mirror)
      return true
    },
    paired: phiGamma || lambda === 3,
  }
  const probe: LonLat = [0, 0]
  return (y, probeX) => {
    yr = (dy - y) / k
    raw.row(yr, state)
    cosPhi = Math.cos(state.phi); z = Math.sin(state.phi)
    if (lobes) {
      hemisphere = lobes[+(yr < 0)]; forward = lobes[+(state.phi < 0)]
      const theta = mollweideTheta(state.phi)
      cosForward = Math.cos(theta)
      rowIn = hemisphere.y0 <= yr && yr < hemisphere.y1 && Math.abs(MOLLWEIDE_CY * Math.sin(theta) - yr) < 1e-6
    }
    const expected = projection.invert!([probeX, y])
    out.invert(probeX, probe)
    return expected && expected[0] === probe[0] && expected[1] === probe[1] ? out : undefined
  }
}

/** What a scan may assume of one row, in viewport units. */
export interface RowSpan {
  /** Pixels left of `skipLo` or right of `skipHi` have no inverse: `invertPoint` rejects them. */
  skipLo: number
  skipHi: number
  /** Pixels strictly between `fastLo` and `fastHi` pass every check of `invertPoint` whenever the inverse is finite
   * and short of the poles (|φ| < 89.99°); `invert` gives that inverse (when absent, `projection.invert`). */
  fastLo: number
  fastHi: number
  invert?: (x: number, out: LonLat) => void
  /** Where set, `ProjectedRow.invertPair` for this row: worth calling for a pixel and its mirror image. */
  pair?: (x: number, mirrorX: number, out: LonLat, mirror: LonLat) => boolean
}
export interface RowPlan {
  /** Rows above `top` or below `bottom` have no inverse. */
  top: number
  bottom: number
  /** The span of a row, valid until the next call; undefined keeps the general path for the whole row. */
  row(y: number): RowSpan | undefined
}

/** A row plan for a built-in map made by `createProjection(kind, camera, viewport)`, or undefined. Margins: rows more
 * than 1 px past the outline's ends, pixels more than 1 px (Mercator, the azimuthal discs) or 2 px (pseudocylinders,
 * whose outline slope stays below 2 px per px) beyond it are skipped, since every visible point projects inside the
 * outline and the round trip must land within 0.1 px. The fast span keeps 0.5 px (pseudocylinders, each lobe of the
 * interrupted Mollweide), 1 px (Mercator's clip rectangle, a bound rectangle) or 2 px (a disc's limb) inside it, where
 * the round trip error stays far below 0.1 px. Mollweide and its lobes take their margins from the inverse itself
 * (`mollweidePlan`, `interruptedPlan`). */
export function projectedRowPlan(projection: GeoProjection, kind: ProjectionId, camera: Camera, viewport: Viewport): RowPlan | undefined {
  if (!projection.invert || !(projection.scale() < 1e6)) return undefined
  const rows = projectedRows(projection, kind, camera)
  const span: RowSpan = {skipLo: 0, skipHi: 0, fastLo: 0, fastHi: 0, invert: undefined, pair: undefined}
  const take = (row: ProjectedRow | undefined) => {
    span.invert = row?.invert; span.pair = row?.paired ? row.invertPair : undefined
  }
  const k = projection.scale(), [tx, ty] = projection.translate()
  if (kind === 'natural-earth' || kind === 'equal-earth' || kind === 'equirectangular') {
    // On these maps an unrotated parallel is a horizontal line with longitude linear in x: its extent is that of the
    // unrotated map at the same zoom, whatever the camera's rotation.
    const rowMap = createProjection(kind, {longitude: 0, latitude: 0, zoom: camera.zoom}, viewport)
    const centre = viewport.width / 2
    let top = Number.NEGATIVE_INFINITY, bottom = Number.POSITIVE_INFINITY
    const north = rowMap([0, 90]), south = rowMap([0, -90])
    if (north && south && Number.isFinite(north[1]) && Number.isFinite(south[1])) {
      top = Math.min(north[1], south[1]) - 1; bottom = Math.max(north[1], south[1]) + 1
    }
    const point: [number, number] = [centre, 0]
    return {top, bottom, row(y) {
      point[1] = y
      const middle = rowMap.invert!(point)
      if (!middle || !(Math.abs(middle[1]) < 89.99)) return undefined
      const edge = rowMap([180, middle[1]])
      if (!edge || !(Math.abs(edge[1] - y) < 1e-6)) return undefined
      const interior = edge[0] - centre - .5
      if (!(interior > 0)) return undefined
      span.fastLo = centre - interior; span.fastHi = centre + interior
      span.skipLo = span.fastLo - 2.5; span.skipHi = span.fastHi + 2.5
      take(rows?.(y, centre))
      return span
    }}
  }
  if (kind === 'mollweide') return mollweidePlan(projection, rows, span, take, viewport)
  if (kind === 'mercator') {
    // The clip rectangle createProjection sets (the band to ±85.05° and the world's width), as d3's reclip narrows it.
    const extent = projection.clipExtent()
    if (!extent) return undefined
    const [[x0, y0], [x1, y1]] = extent
    const lo = Math.max(x0, tx - k * pi), hi = Math.min(x1, tx + k * pi)
    if (!(lo < hi) || !(y0 < y1)) return undefined
    const mid = (lo + hi) / 2
    return {top: y0 - 1, bottom: y1 + 1, row(y) {
      span.skipLo = lo - 1; span.skipHi = hi + 1
      if (y > y0 + 1 && y < y1 - 1) {
        span.fastLo = lo + 1; span.fastHi = hi - 1
        take(rows?.(y, mid))
      } else {
        span.fastLo = span.fastHi = 0; take(undefined)
      }
      return span
    }}
  }
  if (kind === 'interrupted-mollweide') return interruptedPlan(projection, rows, span, camera)
  const azimuth = azimuths[kind]
  if (azimuth) {
    // The disc of radius k · ρ(ω) about the translate that the clip angle ω cuts (the globe: clipAngle(90), ρ = 1;
    // 0.32: the azimuthal maps of /projections, by their forward maps). Every pixel inverts to a point at angular
    // distance angle(r) from the centre along its own bearing: inside ρ(ω) it is visible and comes back to itself; beyond
    // it, up to angle(r) = π, it is clipped; beyond that (the equidistant map's r > π, at most π√2 in its bound box) it
    // comes back on the opposite bearing at least 2π · k px away, and the equal-area map clamps it to the antipode, which
    // is clipped. A map of /projections is also cut by its bounds (createProjection's clip rectangle): pixels more than
    // 1 px beyond it are skipped and the fast span keeps 1 px inside it.
    const omega = projection.clipAngle()
    if (omega === null || !(omega > 0)) return undefined
    const R = k * azimuth.radius(omega * radians)
    if (!(R > 0)) return undefined
    const outer = (R + 1) * (R + 1), inner = R > 2 ? (R - 2) * (R - 2) : 0
    const [[x0, y0], [x1, y1]] = kind === 'orthographic' ? [[-Infinity, -Infinity], [Infinity, Infinity]] : projection.clipExtent() ?? [[-Infinity, -Infinity], [Infinity, Infinity]]
    return {top: Math.max(ty - R - 1, y0 - 1), bottom: Math.min(ty + R + 1, y1 + 1), row(y) {
      const dy = y - ty, o = outer - dy * dy, i = inner - dy * dy
      if (!(o > 0)) return undefined
      const reach = Math.sqrt(o)
      span.skipLo = Math.max(tx - reach, x0 - 1); span.skipHi = Math.min(tx + reach, x1 + 1)
      if (i > 0 && y > y0 + 1 && y < y1 - 1) {
        const half = Math.sqrt(i)
        span.fastLo = Math.max(tx - half, x0 + 1); span.fastHi = Math.min(tx + half, x1 - 1)
        take(span.fastLo < span.fastHi ? rows?.(y, (span.fastLo + span.fastHi) / 2) : undefined)
      } else {
        span.fastLo = span.fastHi = 0; take(undefined)
      }
      return span
    }}
  }
  return undefined
}

/**
 * The interrupted Mollweide (0.32). Each lobe is Mollweide's map about its own centre c, moved to the x of c on the
 * equator, so on a row its outline is x = off + (λ − c) · a between its west and east seams, and the margins of
 * `mollweidePlan` carry over lobe by lobe:
 *
 * - The fast span of a lobe keeps 0.5 px inside its seams. Its pixels invert into the lobe (λ strictly between the seams),
 *   which the forward map and the lobe clip give back to the same lobe; between the lobes and in the gaps beside them
 *   the span's inverter writes a pole and the pixel takes `invertPoint`.
 * - West of the first lobe and east of the last the inverse runs past ±π and the forward map keeps the lobe, so d3's
 *   check passes; turned by the camera the point wraps and comes back in a lobe on the far side, at least 2π · a · k px
 *   away. Rows whose half width π · a · k is under 1 px keep the general path, so pixels 1 px or more beyond the outer
 *   seams, which the round trip rejects, are skipped.
 * - Rows with cos θ below 0.08 keep the general path, and each row's forward map at its latitude must give back its y
 *   and its λ-to-x factor to 10⁻³ px for any |λ − c| ≤ 2π (Mollweide's Newton solve, as in `mollweidePlan`).
 * - Rows more than 1 px beyond a pole have no inverse (outside d3's bound boxes).
 */
function interruptedPlan(projection: GeoProjection, rows: ReturnType<typeof projectedRows>, span: RowSpan, camera: Camera): RowPlan | undefined {
  const extent = projection.clipExtent()
  // projectedRows has checked the turn, centre and mirroring; without it there is no plan.
  if (!rows || !extent) return undefined
  // The centre's offset, as projectedRows finds it: the raw x and y of a pixel are (x − dx) / k and (dy − y) / k.
  const k = projection.scale(), [tx, ty] = projection.translate()
  const phiC = normalizeCamera(camera, 'interrupted-mollweide').latitude % 360 * radians, theta = mollweideTheta(phiC)
  const lobes = interruptedMollweideLobes()
  const dx = tx - k * interruptedX(lobes[+(phiC < 0)], 0, Math.cos(theta)), dy = ty + k * (MOLLWEIDE_CY * Math.sin(theta))
  const [[ex0, ey0], [ex1, ey1]] = extent
  const state: RawRow = {phi: 0, a: 0, b: 0}
  // The fast intervals of the current row, lobe by lobe (pixels), and the inverter that keeps to them.
  const lo = new Float64Array(4), hi = new Float64Array(4)
  let count = 0, inner: ((x: number, out: LonLat) => void) | undefined
  // Between the lobes' fast intervals it writes a pole, which the scan leaves to `invertPoint` (|φ| < 89.99° fails), and
  // not NaN: NaN through the shared scan loop made JSC recompile it slower for every map, the globe measured 0.65×.
  const invert = (x: number, out: LonLat) => {
    for (let n = 0; n < count; n++) if (x > lo[n] && x < hi[n]) { inner!(x, out); return }
    out[0] = 0; out[1] = 90
  }
  return {top: dy - k * MOLLWEIDE_CY - 1, bottom: dy + k * MOLLWEIDE_CY + 1, row(y) {
    const yr = (dy - y) / k
    if (!(Math.abs(yr) < MOLLWEIDE_CY) || !(y > ey0 + 1 && y < ey1 - 1)) return undefined
    mollweideRow(yr, state)
    const a = state.a, cosTheta = a / MOLLWEIDE_CX
    if (!(cosTheta >= MOLLWEIDE_POLE_COS) || !(a * pi * k >= 1)) return undefined
    const forward = mollweideTheta(state.phi)
    const error = (Math.abs(MOLLWEIDE_CY * Math.sin(forward) - yr) + Math.abs(MOLLWEIDE_CX * Math.cos(forward) - a) * tau) * k
    if (!(error < 1e-3)) return undefined
    const {west, east, c, off} = lobes[+(yr < 0)]
    count = 0
    let widest = 0, probe = 0
    for (let n = 0; n < c.length; n++) {
      const from = Math.max(dx + k * (off[n] + (west[n] - c[n]) * a) + .5, ex0 + 1), to = Math.min(dx + k * (off[n] + (east[n] - c[n]) * a) - .5, ex1 - 1)
      if (!(from < to)) continue
      lo[count] = from; hi[count] = to; count++
      if (to - from > widest) { widest = to - from; probe = (from + to) / 2 }
    }
    if (!count) return undefined
    span.fastLo = lo[0]; span.fastHi = hi[count - 1]
    const outerWest = dx + k * (off[0] + (west[0] - c[0]) * a), outerEast = dx + k * (off[c.length - 1] + (east[c.length - 1] - c[c.length - 1]) * a)
    span.skipLo = Math.max(outerWest - 1, ex0 - 1); span.skipHi = Math.min(outerEast + 1, ex1 + 1)
    const row = rows(y, probe)
    inner = row?.invert
    span.invert = row ? invert : undefined; span.pair = undefined
    return span
  }}
}

// Mollweide's forward map, as d3-geo-projection 4.0.0 runs it (mollweideBromleyTheta with cp = π): θ for latitude φ.
function mollweideTheta(phi: number) {
  const cpsinPhi = pi * Math.sin(phi)
  let i = 30, delta
  do phi -= delta = (phi + Math.sin(phi) - cpsinPhi) / (1 + Math.cos(phi))
  while (Math.abs(delta) > 1e-6 && --i > 0)
  return phi / 2
}
/** The least cos θ of a row Mollweide's plan takes (θ ≈ 85.4°, latitude ≈ ±89.5° on the unrotated map). */
const MOLLWEIDE_POLE_COS = 0.08

/**
 * Mollweide (0.31). The outline is the ellipse x = ±π·cx·cos θ, y = cy·sin θ, whose slope is unbounded at the poles, so
 * the margins of the other pseudocylinders (2 px beyond the outline at a slope below 2 px per px) do not carry over.
 * They are taken from the inverse itself instead:
 *
 * - A pixel of row y beyond the outline inverts to |λ| > π (λ = x / (cx·cos θ)); turned back by the camera and projected
 *   again it comes back on the far side, 2n·w px away for its half width w and some n ≥ 1. The round trip rejects it
 *   wherever 2w exceeds 0.1 px and the forward error, which near the poles it need not. So the plan holds only rows
 *   whose half width is at least 1 px.
 * - d3's forward map solves t + sin t = π sin φ by Newton's method to |Δt| ≤ 10⁻⁶ in at most 30 steps. Its derivative
 *   1 + cos t = 2cos²θ vanishes at the poles, where convergence turns linear and the forward map is off by up to
 *   ~2·10⁻⁶ in t: several pixels at a high zoom. Rows with cos θ below 0.08 (the caps above |φ| ≈ 89.5° of the
 *   unrotated map) keep the general path; elsewhere the step after the last is below 2 · 10⁻¹¹ and the forward map is
 *   exact to far below 10⁻³ px. Each row is still checked: the forward map at the row's latitude must return its y and
 *   its λ-to-x factor to 10⁻³ px over the whole viewport, or the row keeps the general path.
 * - Rows more than 1 px beyond a pole have no inverse: the raw inverse clamps them to the pole, which projects 1 px or
 *   more away.
 *
 * The fast span keeps 0.5 px inside the outline and the skipped pixels lie 1 px or more beyond it.
 */
function mollweidePlan(projection: GeoProjection, rows: ReturnType<typeof projectedRows>, span: RowSpan, take: (row: ProjectedRow | undefined) => void, viewport: Viewport): RowPlan | undefined {
  if (projection.angle() !== 0 || projection.reflectX() || projection.reflectY()) return undefined
  const center = projection.center()
  if (center[0] !== 0 || center[1] !== 0) return undefined
  const k = projection.scale(), [tx, ty] = projection.translate()
  // The farthest |x| of the viewport from the central meridian, in raw units.
  const reach = Math.max(Math.abs(tx), Math.abs(viewport.width - tx)) / k
  const state: RawRow = {phi: 0, a: 0, b: 0}
  return {top: ty - k * MOLLWEIDE_CY - 1, bottom: ty + k * MOLLWEIDE_CY + 1, row(y) {
    const yr = (ty - y) / k
    if (!(Math.abs(yr) < MOLLWEIDE_CY)) return undefined
    mollweideRow(yr, state)
    const cosTheta = state.a / MOLLWEIDE_CX, half = state.a * pi * k
    if (!(cosTheta >= MOLLWEIDE_POLE_COS) || !(half >= 1)) return undefined
    const theta = mollweideTheta(state.phi)
    // A pixel x of the row comes back at x · a′/a (a′ the forward map's factor); one beyond the outline, wrapped to
    // |λ| ≤ π, at most π · |a′ − a| off.
    const error = (Math.abs(MOLLWEIDE_CY * Math.sin(theta) - yr) + Math.abs(MOLLWEIDE_CX * Math.cos(theta) - state.a) * Math.max(reach / state.a, pi)) * k
    if (!(error < 1e-3)) return undefined
    span.fastLo = tx - half + .5; span.fastHi = tx + half - .5
    span.skipLo = tx - half - 1; span.skipHi = tx + half + 1
    take(rows?.(y, tx))
    return span
  }}
}
