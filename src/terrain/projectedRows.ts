import type {GeoProjection} from 'd3-geo'
import {createProjection, normalizeCamera, projectionDefinition, type InterruptedLayout, type RawRows} from '../core/projection'
import type {Camera, LonLat, ProjectionId, Viewport} from '../core/types'

// Row-wise inverse of the built-in maps (0.28: Natural Earth, Equal Earth, equirectangular; 0.29: Mercator and the
// orthographic globe; 0.31: Mollweide, once registered; 0.32: the azimuthal equidistant, equal-area, stereographic and
// gnomonic maps and the interrupted Mollweide, once registered; 0.33: the satellite map, and every map cut into lobes by
// `defineInterruptedProjection`: the interrupted Goode homolosine, Boggs and sinusoidal maps and a page's own layouts).
// On the cylindrical and pseudocylindrical maps the unrotated latitude depends only on the pixel row and the unrotated
// longitude is linear in x, so the Newton solve that d3 runs for every pixel runs once per row.
// On the orthographic globe and the other azimuthal maps the raw inverse needs both coordinates, so only the row terms
// are shared; the gain there is the round trip, stream clip and arrays that `invertPoint` spends on every pixel well
// inside the disc. The maps cut into lobes repeat d3-geo-projection's `interrupt` (projections/lobes interruptedRaw)
// from their definition's `interrupted` layout: the lobe by x, the raw inverse, and the forward map's check. Where the
// raw projection carries its arithmetic row by row (`RawRows`: the library's sinusoidal, Mollweide, homolosine and
// Boggs maps) the Newton solves and cosines depend on the row alone; a raw projection without it (a page's layout of
// d3's raws) is called per pixel as d3 calls it, which still saves the round trip and the clip.
// Every remaining operation repeats d3-geo 3.1.2 step for step (`scaleTranslate`, `recenter`, the raw inverse,
// `rotateRadians`, degrees), so the result is the same double, bit for bit. Each row is checked against
// `projection.invert` at one point first; a row that differs (another d3 version, a projection changed after
// `createProjection`) keeps the general path.

const pi = Math.PI, halfPi = pi / 2, tau = pi * 2, degrees = 180 / pi, radians = pi / 180
/** The satellite's distance in radii, as /projections makes it (d3-geo-projection's default). */
const SATELLITE_P = 2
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
  // 0.33: d3-geo-projection's satellite at distance P = 2 without tilt, whose inverse is its own (lambda 5, not angle):
  // the forward map's radius (P − 1) sin ω / (P − cos ω).
  satellite: {angle: 0, radius: omega => Math.sin(omega) / (2 - Math.cos(omega))},
}
const azimuthAngle = (angle: Azimuth, z: number) =>
  angle === 0 ? asin(z) : angle === 1 ? z : angle === 2 ? 2 * asin(z / 2) : angle === 3 ? 2 * Math.atan(z) : Math.atan(z)

// 0.40: the approximate inverse (`ProjectedRow.run`) takes the turned point's angles from its unit vector with this
// atan2 instead of Math.atan2 and Math.asin. |y| / |x| or its reciprocal t ∈ [0, 1] is split at the nearest c = i / 64;
// atan t = atan c + atan d, d = (t − c) / (1 + t c), |d| ≤ 1/128, and atan d = d − d³/3 + d⁵/5 leaves out less than
// |d|⁷/7 < 2.5·10⁻¹⁶. With the table's and the arithmetic's rounding the result is within 2·10⁻¹⁵ rad of Math.atan2
// (tests/unit/raster-inverse-0400.spec.ts samples 4·10⁶ arguments). atan2(0, 0) is 0, as d3's turn never reaches it
// inside a fast span.
const ATAN_STEPS = 64
/** How many pixels the approximate inverse steps cos λ and sin λ along a row before taking them afresh. */
const RESEED = 32
const atanTable = Float64Array.from({length: ATAN_STEPS + 1}, (_, i) => Math.atan(i / ATAN_STEPS))
/** atan2(y, x) by the table above: within 2·10⁻¹⁵ rad of Math.atan2. */
export function tableAtan2(y: number, x: number): number {
  const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y
  if (ax === 0 && ay === 0) return 1 / x < 0 ? (1 / y < 0 ? -pi : pi) : y
  const steep = ay > ax, t = steep ? ax / ay : ay / ax
  const i = (t * ATAN_STEPS + .5) | 0, c = i / ATAN_STEPS
  const d = (t - c) / (1 + t * c), d2 = d * d
  let a = atanTable[i] + (d - d * d2 * (1 / 3 - d2 * .2))
  if (steep) a = halfPi - a
  if (x < 0) a = pi - a
  return y < 0 || y === 0 && 1 / y < 0 ? -a : a
}

/** How the raw inverse turns x into λ: 0 x / a, 1 M x a / b, 2 x, 3 d3's `azimuthalInvert(angle)`, 4 a map cut into
 * lobes, 5 the satellite's inverse. */
type Lambda = 0 | 1 | 2 | 3 | 4 | 5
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
  satellite: {row: azimuthalRow, lambda: 5},
}
const lobedRow = {row: (_y: number, _row: RawRow) => {}, lambda: 4 as const}

/**
 * What `interrupt` (projections/lobes interruptedRaw) computes of a layout once, by the same calls: per hemisphere and
 * lobe, west, centre, east and tip longitudes and the tip latitude (radians), the x of the centre on the equator
 * (`raw(c, 0)[0]`, which the inverse subtracts), the x the forward map adds at the tip (`raw(c, tip)[0]`), and d3's
 * bound box of the lobe.
 */
interface LobeSide {west: Float64Array; c: Float64Array; east: Float64Array; tip: Float64Array; off: Float64Array; tipX: Float64Array; x0: Float64Array; x1: Float64Array; y0: Float64Array; y1: Float64Array}
const lobeSides = new WeakMap<InterruptedLayout, LobeSide[]>()
function sidesOf(layout: InterruptedLayout): LobeSide[] {
  let sides = lobeSides.get(layout)
  if (!sides) {
    const {raw} = layout
    sides = layout.lobes.map(hemisphere => {
      const of = (f: (lobe: readonly (readonly [number, number])[]) => number) => Float64Array.from(hemisphere, f)
      const y0 = of(l => raw(l[1][0], l[0][1])[1]), y1 = of(l => raw(l[1][0], l[1][1])[1])
      for (let n = 0; n < y0.length; n++) if (y0[n] > y1[n]) { const t = y0[n]; y0[n] = y1[n]; y1[n] = t }
      return {west: of(l => l[0][0]), c: of(l => l[1][0]), east: of(l => l[2][0]), tip: of(l => l[0][1]), off: of(l => raw(l[1][0], 0)[0]),
        tipX: of(l => raw(l[1][0], l[0][1])[0]), x0: of(l => raw(l[0][0], l[0][1])[0]), x1: of(l => raw(l[2][0], l[2][1])[0]), y0, y1}
    })
    lobeSides.set(layout, sides)
  }
  return sides
}
/** interruptedRaw's forward map, by the raw projection's own calls. */
function lobedForward(layout: InterruptedLayout, sides: LobeSide[], lambda: number, phi: number): [number, number] {
  const sign = phi < 0 ? -1 : +1, side = sides[+(phi < 0)], {raw} = layout
  let i = 0
  for (const n = side.c.length - 1; i < n && lambda > side.east[i]; ++i);
  const p = raw(lambda - side.c[i], phi)
  p[0] += raw(side.c[i], sign * phi > sign * side.tip[i] ? side.tip[i] : phi)[0]
  return p
}
/** A pseudocylindrical raw projection read row by row through its own calls, for the plan's checks only: these values
 * are the raw projection's where its latitude depends on y alone and its y on φ alone, as the plan assumes. */
function callRows(raw: InterruptedLayout['raw']): RawRows {
  let rowY = 0, rowPhi = 0
  const rows: RawRows = {
    phi: 0, y: 0,
    row(y) { rowY = y; rows.phi = raw.invert!(0, y)[1] },
    lambda: x => raw.invert!(x, rowY)[0],
    at(phi) { rowPhi = phi; rows.y = raw(0, phi)[1] },
    x: lambda => raw(lambda, rowPhi)[0],
  }
  return rows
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
  /** 0.40: the approximate inverse of `count` pixels of this row whose centres lie at (first + i + .5) · width / columns,
   * written as longitude, latitude pairs (degrees, longitude within ±180° before `wrapLongitude`) into `out`. The raw
   * inverse becomes a unit vector without trigonometry (the pseudocylinders' cos λ and sin λ excepted, and the
   * azimuthal equidistant's sin and cos of the distance), the camera's turn is a matrix product, and the angles come
   * from `tableAtan2`. Within 10⁻⁹° of `invert` everywhere a fast span reaches (the bound and its derivation:
   * docs/guides/terrain.md#pixel-inverse); undefined for maps cut into lobes. */
  readonly run?: (first: number, count: number, width: number, columns: number, out: Float64Array) => void
  /** 0.40: true where `run` repeats `invert` to the bit: a cylindrical or pseudocylindrical row the camera does not
   * turn about a horizontal axis (Mercator always; the others at latitude 0), whose loop is `invert`'s arithmetic in
   * the same order. The scan then takes `run` in the default exact mode too. */
  readonly exact: boolean
}

/** A row inverter for a projection made by `createProjection(kind, camera, …)`, or undefined when `kind` has none or
 * the projection carries settings the fast path does not repeat. The returned row is valid until the next call. */
export function projectedRows(projection: GeoProjection, kind: ProjectionId, camera: Camera): ((y: number, probeX: number) => ProjectedRow | undefined) | undefined {
  const layout = projectionDefinition(kind)?.interrupted
  const raw = layout ? lobedRow : rawRows[kind]
  if (!raw || !projection.invert || !layout && raw.lambda === 4) return undefined
  // The satellite as /projections makes it: distance 2, no tilt (the inverse below repeats that raw projection).
  const satellite = projection as GeoProjection & {distance?(): number; tilt?(): number}
  if (raw.lambda === 5 && (satellite.distance?.() !== SATELLITE_P || satellite.tilt?.() !== 0)) return undefined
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
    } else if (layout) {
      // The forward map of [0, φc]: the lobe that holds longitude 0 on φc's side of the equator.
      const [cx, cy] = lobedForward(layout, sidesOf(layout), 0, phiC)
      dx = tx - (0 + k * cx)
      dy = ty - (0 - k * cy)
    } else return undefined
  }
  const dl = -longitude % 360 * radians % tau, dp = along ? 0 : -latitude % 360 * radians, dg = 0
  const cosDP = Math.cos(dp), sinDP = Math.sin(dp), cosDG = Math.cos(dg), sinDG = Math.sin(dg)
  // rotateRadians: λ alone, φγ alone, both, or the identity (which wraps λ as rotationLambda does).
  const phiGamma = dp !== 0 || dg !== 0, ndl = -dl, wrapAlone = !dl && !phiGamma
  const state: RawRow = {phi: 0, a: 0, b: 0}
  let yr = 0, cosPhi = 0, z = 0
  const lambda = raw.lambda, angle = azimuths[kind]?.angle ?? 0
  // A map cut into lobes: its sides, the row's hemisphere for the inverse (by y < 0) and, where the raw projection has
  // rows, for the forward map (by φ < 0), whether d3's bound box of each lobe holds the row in y, whether the forward
  // map gives back the row's y, and the x the forward map adds in each lobe on the row's latitude.
  const sides = layout ? sidesOf(layout) : undefined, kit = layout?.rows?.(), lobeRaw = layout?.raw
  let hemisphere = sides?.[0], forward = hemisphere, yBack = false
  const most = sides ? Math.max(sides[0].c.length, sides[1].c.length) : 0, rowIn = new Uint8Array(most), add = new Float64Array(most)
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
  } : lambda === 5 ? (xr: number) => {
    // satelliteVerticalRaw(P).invert with d3-geo-projection's sqrt (0 for x ≤ 0) and asin.
    const rho2 = xr * xr + state.a, rho = rho2 > 0 ? Math.sqrt(rho2) : 0, s = 1 - rho2 * (SATELLITE_P + 1) / (SATELLITE_P - 1)
    const sinc = (SATELLITE_P - (s > 0 ? Math.sqrt(s) : 0)) / ((SATELLITE_P - 1) / rho + rho / (SATELLITE_P - 1)), cc = 1 - sinc * sinc
    const p = rho ? asin(yr * sinc / rho) : 0
    turn(Math.atan2(xr * sinc, rho * (cc > 0 ? Math.sqrt(cc) : 0)), p, phiGamma ? Math.cos(p) : 0, phiGamma ? Math.sin(p) : 0)
  } : lambda === 4 && kit ? (xr: number) => {
    // interruptedRaw's inverse with the raw projection's rows: the lobe whose bound box holds the point, the inverse about
    // its centre, and null (NaN here) unless the forward map comes back within 10⁻⁶ in both coordinates.
    const {x0, x1, c, off} = hemisphere!
    let i = -1, l = NaN, p = NaN
    for (let n = 0; n < x0.length; n++) if (x0[n] <= xr && xr < x1[n] && rowIn[n]) { i = n; break }
    if (i >= 0 && yBack) {
      const at = kit.lambda(xr - off[i]) + c[i], {east, c: fc} = forward!
      let j = 0
      for (const n = east.length - 1; j < n && at > east[j]; ++j);
      if (Math.abs(kit.x(at - fc[j]) + add[j] - xr) < 1e-6) { l = at; p = kit.phi }
    }
    turn(l, p, 0, 0)
  } : lambda === 4 ? (xr: number) => {
    // The same with the raw projection's own calls, per pixel.
    const {x0, x1, c, off} = hemisphere!
    let i = -1, l = NaN, p = NaN
    for (let n = 0; n < x0.length; n++) if (x0[n] <= xr && xr < x1[n] && rowIn[n]) { i = n; break }
    if (i >= 0) {
      const q = lobeRaw!.invert!(xr - off[i], yr), at = q[0] + c[i], phi = q[1], back = lobedForward(layout!, sides!, at, phi)
      if (Math.abs(back[0] - xr) < 1e-6 && Math.abs(back[1] - yr) < 1e-6) { l = at; p = phi }
    }
    turn(l, p, 0, 0)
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
  // The approximate inverse (0.40). Each pixel's raw x is taken as `invert` takes it; what follows is the same point by
  // other arithmetic: the unrotated unit vector (X, Y, Z) = (cos φ cos λ, cos φ sin λ, sin φ), turned by rotateRadians
  // with γ = 0 (X cos δφ + Z sin δφ, Y, Z cos δφ − X sin δφ), and its angles by tableAtan2, the latitude as
  // atan2(Z, √(X² + Y²)), which is better conditioned near the poles than asin Z.
  const write = (out: Float64Array, j: number, X: number, Y: number, Z: number) => {
    let l = tableAtan2(Y, X)
    const p = tableAtan2(Z, Math.sqrt(X * X + Y * Y))
    if (dl) {
      l += ndl
      if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    } else if (wrapAlone && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
    out[j] = l * degrees; out[j + 1] = p * degrees
  }
  // One closure per family, as for `core`.
  const pseudocylinder = (first: number, count: number, width: number, columns: number, out: Float64Array) => {
    // Pseudocylinders: φ is the row's, λ linear in x.
    const p = state.phi, cp = cosPhi, sp = z
    if (!phiGamma) {
      for (let i = 0, j = 0; i < count; i++, j += 2) {
        const xr = ((first + i + .5) * width / columns - dx) / k
        let l = lambda === 0 ? xr / state.a : lambda === 1 ? M * xr * state.a / state.b : xr
        if (dl) {
          l += ndl
          if (Math.abs(l) > pi) l -= Math.round(l / tau) * tau
        } else if (wrapAlone && Math.abs(l) > pi) l -= Math.round(l / tau) * tau
        out[j] = l * degrees; out[j + 1] = p * degrees
      }
      return
    }
    // cos λ and sin λ step along the row by the turn through one pixel's δλ, taken afresh from λ every RESEED pixels.
    const zs = sp * sinDP, zc = sp * cosDP, cc = cp * cosDP, cs = cp * sinDP
    const slope = lambda === 0 ? 1 / state.a : lambda === 1 ? M * state.a / state.b : 1, step = slope * (width / columns) / k
    const cd = Math.cos(step), sd = Math.sin(step)
    let c = 0, s = 0
    for (let i = 0, j = 0; i < count; i++, j += 2) {
      if ((i & (RESEED - 1)) === 0) {
        const xr = ((first + i + .5) * width / columns - dx) / k
        const l = lambda === 0 ? xr / state.a : lambda === 1 ? M * xr * state.a / state.b : xr
        c = Math.cos(l); s = Math.sin(l)
      } else {
        const t = c * cd - s * sd
        s = s * cd + c * sd; c = t
      }
      write(out, j, c * cc + zs, s * cp, zc - c * cs)
    }
  }
  // The azimuthal maps: a pixel at raw distance r from the centre lies at angle c from it along its own bearing,
  // (X, Y, Z) = (cos c, x sin c / r, y sin c / r), with sin c / r and cos c of each map's angle(r) by algebra. The globe
  // (sin c / r = 1, cos c = √(1 − r²)) has its own loop.
  const globe = (first: number, count: number, width: number, columns: number, out: Float64Array) => {
    const Z0 = yr, zs = yr * sinDP, zc = yr * cosDP
    for (let i = 0, j = 0; i < count; i++, j += 2) {
      const xr = ((first + i + .5) * width / columns - dx) / k, r2 = xr * xr + state.a
      const X = r2 < 1 ? Math.sqrt(1 - r2) : 0
      if (phiGamma) write(out, j, X * cosDP + zs, xr, zc - X * sinDP)
      else write(out, j, X, xr, Z0)
    }
  }
  const azimuthal = (first: number, count: number, width: number, columns: number, out: Float64Array) => {
    for (let i = 0, j = 0; i < count; i++, j += 2) {
      const xr = ((first + i + .5) * width / columns - dx) / k, r2 = xr * xr + state.a
      let q: number, cc: number
      if (lambda === 5) {
        // The satellite: sin c as satelliteVerticalRaw(P).invert finds it.
        const rho = r2 > 0 ? Math.sqrt(r2) : 0, s = 1 - r2 * (SATELLITE_P + 1) / (SATELLITE_P - 1)
        const sinc = (SATELLITE_P - (s > 0 ? Math.sqrt(s) : 0)) / ((SATELLITE_P - 1) / rho + rho / (SATELLITE_P - 1)), c2 = 1 - sinc * sinc
        q = rho ? sinc / rho : 1; cc = c2 > 0 ? Math.sqrt(c2) : 0
      } else if (angle === 1) {
        const r = Math.sqrt(r2)
        q = r ? Math.sin(r) / r : 1; cc = Math.cos(r)
      } else if (angle === 2) {
        q = r2 < 4 ? Math.sqrt(1 - r2 / 4) : 0; cc = 1 - r2 / 2
      } else if (angle === 3) {
        q = 2 / (1 + r2); cc = (1 - r2) / (1 + r2)
      } else {
        q = 1 / Math.sqrt(1 + r2); cc = q
      }
      const X = cc, Y = xr * q, Z = yr * q
      if (phiGamma) write(out, j, X * cosDP + Z * sinDP, Y, Z * cosDP - X * sinDP)
      else write(out, j, X, Y, Z)
    }
  }
  const run = lambda <= 2 ? pseudocylinder : lambda === 3 && angle === 0 ? globe : lambda === 3 || lambda === 5 ? azimuthal : undefined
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
    paired: phiGamma || lambda === 3 || lambda === 5,
    run,
    exact: lambda <= 2 && !phiGamma,
  }
  const probe: LonLat = [0, 0]
  return (y, probeX) => {
    yr = (dy - y) / k
    if (sides) {
      hemisphere = sides[+(yr < 0)]
      for (let n = 0; n < hemisphere.y0.length; n++) rowIn[n] = +(hemisphere.y0[n] <= yr && yr < hemisphere.y1[n])
      if (kit) {
        kit.row(yr)
        const phi = kit.phi, sign = phi < 0 ? -1 : +1
        forward = sides[+(phi < 0)]
        kit.at(phi)
        yBack = Math.abs(kit.y - yr) < 1e-6
        // interruptedRaw's forward map adds raw(c, tip)[0] beyond the tip and raw(c, φ)[0] at it.
        for (let j = 0; j < forward.c.length; j++) add[j] = sign * phi > sign * forward.tip[j] ? forward.tipX[j] : kit.x(forward.c[j])
      }
    } else {
      raw.row(yr, state)
      cosPhi = Math.cos(state.phi); z = Math.sin(state.phi)
    }
    const expected = projection.invert!([probeX, y])
    out.invert(probeX, probe)
    return expected && expected[0] === probe[0] && expected[1] === probe[1] ? out : undefined
  }
}

/** The latitude a `RowSpan.invert` writes for a pixel `invertPoint` rejects (0.33: between the lobes). */
export const REJECTED = Infinity

/** What a scan may assume of one row, in viewport units. */
export interface RowSpan {
  /** Pixels left of `skipLo` or right of `skipHi` have no inverse: `invertPoint` rejects them. */
  skipLo: number
  skipHi: number
  /** Pixels strictly between `fastLo` and `fastHi` pass every check of `invertPoint` whenever the inverse is finite
   * and short of the poles (|φ| < 89.99°); `invert` gives that inverse (when absent, `projection.invert`). */
  fastLo: number
  fastHi: number
  /** 0.33: may write latitude `REJECTED` (Infinity) for a pixel that `invertPoint` rejects, which the scan skips. */
  invert?: (x: number, out: LonLat) => void
  /** Where set, `ProjectedRow.invertPair` for this row: worth calling for a pixel and its mirror image. */
  pair?: (x: number, mirrorX: number, out: LonLat, mirror: LonLat) => boolean
  /** 0.40: where set, `ProjectedRow.run` for this row, which the scan takes for the fast span when the frame asks for
   * the approximate inverse (`inverse: 'fast'`). */
  run?: (first: number, count: number, width: number, columns: number, out: Float64Array) => void
  /** 0.40: `ProjectedRow.exact`: `run` gives `invert`'s doubles, and the scan takes it in either mode. */
  runExact?: boolean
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
 * outline and the round trip must land within 0.1 px. The fast span keeps 0.5 px (pseudocylinders, each lobe of a
 * map cut into lobes), 1 px (Mercator's clip rectangle, a bound rectangle) or 2 px (a disc's limb) inside it, where
 * the round trip error stays far below 0.1 px. Mollweide and its lobes take their margins from the inverse itself
 * (`mollweidePlan`, `interruptedPlan`). */
export function projectedRowPlan(projection: GeoProjection, kind: ProjectionId, camera: Camera, viewport: Viewport): RowPlan | undefined {
  if (!projection.invert || !(projection.scale() < 1e6)) return undefined
  const rows = projectedRows(projection, kind, camera)
  const span: RowSpan = {skipLo: 0, skipHi: 0, fastLo: 0, fastHi: 0, invert: undefined, pair: undefined, run: undefined, runExact: false}
  const take = (row: ProjectedRow | undefined) => {
    span.invert = row?.invert; span.pair = row?.paired ? row.invertPair : undefined; span.run = row?.run; span.runExact = row?.exact ?? false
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
  const layout = projectionDefinition(kind)?.interrupted
  if (layout) return interruptedPlan(projection, rows, span, camera, kind, layout)
  const azimuth = azimuths[kind]
  if (azimuth) {
    // The disc of radius k · ρ(ω) about the translate that the clip angle ω cuts (the globe: clipAngle(90), ρ = 1;
    // 0.32: the azimuthal maps of /projections, by their forward maps). Every pixel inverts to a point at angular
    // distance angle(r) from the centre along its own bearing: inside ρ(ω) it is visible and comes back to itself; beyond
    // it, up to angle(r) = π, it is clipped; beyond that (the equidistant map's r > π, at most π√2 in its bound box) it
    // comes back on the opposite bearing at least 2π · k px away, and the equal-area map clamps it to the antipode, which
    // is clipped. A map of /projections is also cut by its bounds (createProjection's clip rectangle): pixels more than
    // 1 px beyond it are skipped and the fast span keeps 1 px inside it. 0.33: beyond the satellite's horizon (P = 2, raw
    // radius r = 1/√3, 60°) d3 clamps the root and the angle is asin(2r / (1 + r²)): it rises past the clip angle
    // ω = 60° − 10⁻⁶° and is clipped up to r = √3, and beyond √3 the point comes back inside the disc, at least
    // (√3 − 1/√3) · k px away. Near the limb the forward map is flat in the angle, so the
    // round trip of the fast span stays far below 0.1 px.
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
 * A map cut into lobes (0.32: the interrupted Mollweide; 0.33: any layout of `defineInterruptedProjection` whose raw
 * projection is declared pseudocylindrical). Each lobe is the raw map about its own centre c, moved to the x of c on
 * the equator, so on a row its outline runs from x = off + x(west − c) to off + x(east − c), x the forward map on the
 * row's latitude, and the margins of `mollweidePlan` carry over lobe by lobe:
 *
 * - The fast span of a lobe keeps 0.5 px inside its seams. Its pixels invert into the lobe (λ strictly between the seams),
 *   which the forward map and the lobe clip give back to the same lobe; beside the seams the span's inverter writes a
 *   pole and the pixel takes `invertPoint`.
 * - 0.33: a pixel in the gap between lobes n and n + 1, 1 px or more from both seams, is rejected: in lobe n's bound box
 *   it inverts past n's east seam, which the forward map takes to lobe n + 1 or further east, at or beyond n + 1's west
 *   seam; in lobe n + 1's box it inverts west of n + 1's west seam, which the forward map takes to lobe n or further
 *   west, at or before n's east seam (or d3's check returns null). Either way it comes back 1 px or more away, and the
 *   span's inverter writes `REJECTED`.
 * - West of the first lobe and east of the last the inverse runs past ±π and the forward map keeps the lobe, so d3's
 *   check passes; turned by the camera the point wraps and comes back in a lobe on the far side, at least the row's
 *   width away (the lobes' equator offsets are at least as far apart as their centres on any row of a map that narrows
 *   towards the poles). Rows narrower than 2 px keep the general path, so pixels 1 px or more beyond the outer seams,
 *   which the round trip rejects, are skipped.
 * - Each row's forward map at its latitude must give back its y, and every seam's x through the inverse and the forward
 *   map, to 10⁻³ px; the round trip error is linear in x along a row of a pseudocylindrical map, so the seams bound it
 *   (the Newton solves near the poles, as in `mollweidePlan`, fail this and keep the general path).
 * - Rows more than 1 px beyond d3's bound boxes have no inverse.
 */
function interruptedPlan(projection: GeoProjection, rows: ReturnType<typeof projectedRows>, span: RowSpan, camera: Camera, kind: ProjectionId, layout: InterruptedLayout): RowPlan | undefined {
  const extent = projection.clipExtent()
  // projectedRows has checked the turn, centre and mirroring; without it there is no plan.
  if (!rows || !extent || !layout.pseudocylindrical) return undefined
  // The centre's offset, as projectedRows finds it: the raw x and y of a pixel are (x − dx) / k and (dy − y) / k.
  const k = projection.scale(), [tx, ty] = projection.translate(), sides = sidesOf(layout)
  const phiC = normalizeCamera(camera, kind).latitude % 360 * radians, [cx, cy] = lobedForward(layout, sides, 0, phiC)
  const dx = tx - k * cx, dy = ty + k * cy
  const [[ex0, ey0], [ex1, ey1]] = extent
  let yLo = Infinity, yHi = -Infinity
  for (const side of sides) for (let n = 0; n < side.c.length; n++) { yLo = Math.min(yLo, side.y0[n]); yHi = Math.max(yHi, side.y1[n]) }
  if (!(yLo < yHi)) return undefined
  const read = layout.rows?.() ?? callRows(layout.raw)
  // The fast intervals of the current row, lobe by lobe (pixels), and the inverter that keeps to them.
  const most = Math.max(sides[0].c.length, sides[1].c.length)
  const lo = new Float64Array(most), hi = new Float64Array(most), gapLo = new Float64Array(most), gapHi = new Float64Array(most)
  let count = 0, gaps = 0, inner: ((x: number, out: LonLat) => void) | undefined
  // Beside the seams it writes a pole, which the scan leaves to `invertPoint` (|φ| < 89.99° fails), and not NaN: NaN
  // through the shared scan loop made JSC recompile it slower for every map, the globe measured 0.65×.
  const invert = (x: number, out: LonLat) => {
    for (let n = 0; n < count; n++) if (x > lo[n] && x < hi[n]) { inner!(x, out); return }
    out[0] = 0; out[1] = 90
    for (let n = 0; n < gaps; n++) if (x >= gapLo[n] && x <= gapHi[n]) { out[1] = REJECTED; return }
  }
  // The error in raw x of a point of raw x X (about a lobe's centre) through the row's inverse and forward map.
  const back = (X: number) => Math.abs(read.x(read.lambda(X)) - X)
  return {top: dy - k * yHi - 1, bottom: dy - k * yLo + 1, row(y) {
    const yr = (dy - y) / k
    if (!(y > ey0 + 1 && y < ey1 - 1)) return undefined
    const side = sides[+(yr < 0)], {west, east, c, off, y0, y1} = side, lobes = c.length
    read.row(yr)
    const phi = read.phi
    if (!Number.isFinite(phi) || +(phi < 0) !== +(yr < 0)) return undefined
    read.at(phi)
    if (!(Math.abs(read.y - yr) * k < 1e-3)) return undefined
    count = 0; gaps = 0
    let widest = 0, probe = 0, error = 0, outerWest = NaN, outerEast = NaN, lastEast = NaN
    for (let n = 0; n < lobes; n++) {
      // Every lobe must hold the row (d3's bound boxes), or the outer seams below would not bound the inverse.
      if (!(y0[n] <= yr && yr < y1[n])) return undefined
      const xw = read.x(west[n] - c[n]), xe = read.x(east[n] - c[n])
      error = Math.max(error, back(xw), back(xe))
      const w = dx + k * (off[n] + xw), e = dx + k * (off[n] + xe)
      if (n === 0) outerWest = w
      if (n === lobes - 1) outerEast = e
      if (n > 0 && lastEast + 1 <= w - 1) { gapLo[gaps] = lastEast + 1; gapHi[gaps] = w - 1; gaps++ }
      lastEast = e
      const from = Math.max(w + .5, ex0 + 1), to = Math.min(e - .5, ex1 - 1)
      if (!(from < to)) continue
      lo[count] = from; hi[count] = to; count++
      if (to - from > widest) { widest = to - from; probe = (from + to) / 2 }
    }
    if (!count || !(error * k < 1e-3) || !(outerEast - outerWest >= 2)) return undefined
    span.fastLo = lo[0]; span.fastHi = hi[count - 1]
    span.skipLo = Math.max(outerWest - 1, ex0 - 1); span.skipHi = Math.min(outerEast + 1, ex1 + 1)
    const row = rows(y, probe)
    inner = row?.invert
    span.invert = row ? invert : undefined; span.pair = undefined; span.run = undefined; span.runExact = false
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
