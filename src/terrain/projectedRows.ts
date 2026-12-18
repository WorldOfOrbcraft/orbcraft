import type {GeoProjection} from 'd3-geo'
import {createProjection, normalizeCamera, projectionDefinition} from '../core/projection'
import type {Camera, LonLat, ProjectionId, Viewport} from '../core/types'

// Row-wise inverse of the built-in maps (0.28: Natural Earth, Equal Earth, equirectangular; 0.29: Mercator and the
// orthographic globe). On the cylindrical and pseudocylindrical maps the unrotated latitude depends only on the pixel
// row and the unrotated longitude is linear in x, so the Newton solve that d3 runs for every pixel runs once per row.
// On the orthographic globe the raw inverse needs both coordinates, so only the row terms are shared; the gain there
// is the round trip, stream clip and arrays that `invertPoint` spends on every pixel well inside the disc.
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
// The orthographic raw inverse needs x; the row keeps y and y².
function orthographicRow(y: number, row: RawRow) {row.phi = y; row.a = y * y}

/** How the raw inverse turns x into λ: 0 x / a, 1 M x a / b, 2 x, 3 the orthographic `azimuthalInvert(asin)`. */
type Lambda = 0 | 1 | 2 | 3
const rawRows: Partial<Record<ProjectionId, {row: (y: number, row: RawRow) => void, lambda: Lambda}>> = {
  'natural-earth': {row: naturalEarthRow, lambda: 0},
  'equal-earth': {row: equalEarthRow, lambda: 1},
  equirectangular: {row: equirectangularRow, lambda: 2},
  mercator: {row: mercatorRow, lambda: 2},
  orthographic: {row: orthographicRow, lambda: 3},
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
    if (kind !== 'mercator') return undefined
    const cy = 0 - k * Math.log(Math.tan((halfPi + phiC) / 2))
    dx = tx - (0 + k * 0); dy = ty - cy
  }
  const dl = -longitude % 360 * radians % tau, dp = along ? 0 : -latitude % 360 * radians, dg = 0
  const cosDP = Math.cos(dp), sinDP = Math.sin(dp), cosDG = Math.cos(dg), sinDG = Math.sin(dg)
  // rotateRadians: λ alone, φγ alone, both, or the identity (which wraps λ as rotationLambda does).
  const phiGamma = dp !== 0 || dg !== 0, ndl = -dl, wrapAlone = !dl && !phiGamma
  const state: RawRow = {phi: 0, a: 0, b: 0}
  let yr = 0, cosPhi = 0, z = 0
  const lambda = raw.lambda
  // The last raw-and-rotated inverse: λ before the turn about the axis, φ, and whether its mirror image is exact.
  let lr = 0, pr = 0, exact = false
  const core = (xr: number) => {
    let l: number, p: number, cp = cosPhi, sp = z
    if (lambda === 3) {
      // azimuthalInvert(asin): z = √(x² + y²), c = asin z, [atan2(x sin c, z cos c), asin(z && y sin c / z)]
      const r = Math.sqrt(xr * xr + state.a), c = asin(r), sc = Math.sin(c), cc = Math.cos(c)
      l = Math.atan2(xr * sc, r * cc)
      p = asin(r && yr * sc / r)
      if (phiGamma) { cp = Math.cos(p); sp = Math.sin(p) }
    } else {
      l = lambda === 0 ? xr / state.a : lambda === 1 ? M * xr * state.a / state.b : xr
      p = state.phi
    }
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
 * than 1 px past the outline's ends, pixels more than 1 px (Mercator, globe) or 2 px (pseudocylinders, whose outline
 * slope stays below 2 px per px) beyond it are skipped, since every visible point projects inside the outline and the
 * round trip must land within 0.1 px. The fast span keeps 0.5 px (pseudocylinders), 1 px (Mercator's clip
 * rectangle) or 2 px (the globe's limb) inside it, where the round trip error stays far below 0.1 px. */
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
  if (kind === 'orthographic') {
    // The disc of radius k about the translate (clipAngle(90), centre [0, 0]).
    const outer = (k + 1) * (k + 1), inner = k > 2 ? (k - 2) * (k - 2) : 0
    return {top: ty - k - 1, bottom: ty + k + 1, row(y) {
      const dy = y - ty, o = outer - dy * dy, i = inner - dy * dy
      if (!(o > 0)) return undefined
      const reach = Math.sqrt(o)
      span.skipLo = tx - reach; span.skipHi = tx + reach
      if (i > 0) {
        const half = Math.sqrt(i)
        span.fastLo = tx - half; span.fastHi = tx + half
        take(rows?.(y, tx))
      } else {
        span.fastLo = span.fastHi = 0; take(undefined)
      }
      return span
    }}
  }
  return undefined
}
