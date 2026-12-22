// Why a grid. Drawing a shadow by `projection.invert` per pixel and `triaxialEllipsoid().surfacePoint` per pixel spends
// most of its time in the inverse (allocations, the rotation's asin/atan2, degrees and back): 60–80 % of a 432²
// orthographic frame in Node, the rest in the cone test and the field. The grid replaces it with the same formulas
// written once per pixel into typed arrays, so that
// - a new instant on an unchanged map (the clock running) reads the grid and does no inverse at all;
// - a new map (pan, zoom, another projection) builds the grid by the closed-form inverse of d3's own raw projection,
//   without allocation, then reads it; the base image (an equirectangular layer) can read the same grid.
//
// Fidelity. The closed forms are d3-geo 3.1's and d3-geo-projection 4.0's, step for step (their asin clamps at ±1, the
// rotation's inverse, scale, translate, angle and reflection), so the grid holds d3's point at every pixel, including
// the pixels beyond the outline that d3 answers (the caller clips to the outline, as before). Each grid is checked
// against `projection.invert` at a lattice of pixels before use; any disagreement beyond `GRID_TOLERANCE_DEGREES`
// (or in which pixels have a point) and any projection without a closed form here fall back to `projection.invert`
// per pixel, which is the reference path. Directions stay in float64.
//
import type {GeoProjection} from 'd3-geo'
import {DEG, RAD} from '../core/angles'

/** Pixel size and density of a grid: `ratio` device pixels per CSS pixel; pixel centres at (i + 0.5) / ratio CSS px. */
export interface MapGridSize {
  /** Device pixels. */
  width: number
  height: number
  /** Device pixels per CSS pixel. */
  ratio: number
}

/** A map's inverse at the centre of every device pixel, as unit vectors of the sphere (x 0° E, y 90° E, z north). */
export interface MapPixelGrid extends Readonly<MapGridSize> {
  /** The projection's cache key (`mapGridKey`), or '' for a grid made from a bare inverse. */
  readonly key: string
  /** 'analytic': the closed form, checked against d3; 'invert': `projection.invert` per pixel (the reference path). */
  readonly method: 'analytic' | 'invert'
  /** Why the closed form was not used, when `method` is 'invert'. */
  readonly fallback?: string
  /** The closed form used (`MAP_GRID_PROJECTIONS`), when `method` is 'analytic'. */
  readonly projection?: string
  /** Largest angle (degrees) between the closed form and `projection.invert` at the checked pixels; 0 for 'invert'. */
  readonly checkDegrees: number
  /** 1 where the inverse answers a finite point with |latitude| ≤ 90°, as the callers of `projection.invert` test it. */
  readonly valid: Uint8Array
  /** x, y, z per pixel; NaN where `valid` is 0. */
  readonly unit: Float64Array
  /** Pixels with a point. */
  readonly count: number
}

/** Angle between the closed form and d3's inverse beyond which a grid falls back to `projection.invert` (degrees). */
export const GRID_TOLERANCE_DEGREES = 1e-9

const PI = Math.PI, HALF_PI = PI / 2, TAU = 2 * PI
const COS_HALF_PI = Math.cos(HALF_PI)
// d3's asin (d3-geo and d3-geo-projection math.js): clamped, so that a point just beyond a limb is the limb.
const asin = (x: number) => x > 1 ? HALF_PI : x < -1 ? -HALF_PI : Math.asin(x)

type Out = Float64Array
/**
 * Raw inverses that write the unit vector of the projection's own frame (before the rotation) at `o`, and return
 * d3's latitude in that frame (radians, for the |φ| ≤ 90° test when the rotation leaves latitude alone), NaN when d3's
 * answer is not finite.
 */
type RawVector = (x: number, y: number, v: Out, o: number) => number

// d3-geo azimuthalInvert(angle): z = |p|, c = angle(z), λ = atan2(x sin c, z cos c), φ = asin(z && y sin c / z). The
// unit vector of (λ, φ) is (cos c, x sin c / z, y sin c / z): cos φ = √(z² cos² c + x² sin² c) / z.
function azimuthal(x: number, y: number, v: Out, o: number, cosC: number, sinOverZ: number) {
  v[o] = cosC; v[o + 1] = x * sinOverZ; v[o + 2] = y * sinOverZ
  return asin(y * sinOverZ)
}
const RAW: Record<string, RawVector> = {
  // asin(z), clamped: beyond the disc d3 answers the limb (c = π/2).
  orthographic(x, y, v, o) {
    const z = Math.sqrt(x * x + y * y)
    if (!(z > 0)) return z === 0 ? azimuthal(x, y, v, o, 1, 0) : NaN
    // cos(asin z) = √((1 − z)(1 + z)); d3 takes the cosine of the arcsine, the same to a few ulps.
    return z <= 1 ? azimuthal(x, y, v, o, Math.sqrt((1 - z) * (1 + z)), 1) : azimuthal(x, y, v, o, COS_HALF_PI, 1 / z)
  },
  // c = 2 atan z: cos c = (1 − z²)/(1 + z²), sin c / z = 2/(1 + z²).
  stereographic(x, y, v, o) {
    const z2 = x * x + y * y, k = 1 / (1 + z2)
    if (!Number.isFinite(z2)) return NaN
    return azimuthal(x, y, v, o, (1 - z2) * k, 2 * k)
  },
  // c = z.
  'azimuthal-equidistant'(x, y, v, o) {
    const z = Math.sqrt(x * x + y * y)
    if (!Number.isFinite(z)) return NaN
    return z === 0 ? azimuthal(x, y, v, o, 1, 0) : azimuthal(x, y, v, o, Math.cos(z), Math.sin(z) / z)
  },
  equirectangular(x, y, v, o) {
    return lonLatVector(x, y, v, o)
  },
  // Match src/projections/raws.ts exactly. Points beyond the poles are invalid, not clamped.
  // mollweideBromleyRaw(√2/(π/2), √2, π).invert.
  mollweide(x, y, v, o) {
    const theta = Math.asin(y / Math.SQRT2)
    return lonLatVector(x / (Math.SQRT2 / HALF_PI * Math.cos(theta)), Math.asin((2 * theta + Math.sin(2 * theta)) / PI), v, o)
  },
}
function lonLatVector(lambda: number, phi: number, v: Out, o: number) {
  if (!Number.isFinite(lambda) || !Number.isFinite(phi)) return NaN
  const c = Math.cos(phi)
  v[o] = c * Math.cos(lambda); v[o + 1] = c * Math.sin(lambda); v[o + 2] = Math.sin(phi)
  return phi
}

/** d3's raw inverse (λ, φ) of the maps whose rotation-free inverse is a longitude and a latitude, for `mapGridLonLat`. */
const RAW_LON_LAT: Record<string, (x: number, y: number, out: Out) => void> = {
  equirectangular(x, y, out) { out[0] = x; out[1] = y },
  mollweide(x, y, out) {
    const theta = Math.asin(y / Math.SQRT2)
    out[0] = x / (Math.SQRT2 / HALF_PI * Math.cos(theta)); out[1] = Math.asin((2 * theta + Math.sin(2 * theta)) / PI)
  },
}

/** The projections with a closed-form grid; any other id (or none) uses `projection.invert` per pixel. */
export const MAP_GRID_PROJECTIONS: readonly string[] = Object.freeze(Object.keys(RAW))

/** What of a d3 projection the inverse depends on (clip angle and precision do not enter it). */
export type MapGridProjection = Pick<GeoProjection, 'invert' | 'scale' | 'translate' | 'center' | 'rotate' | 'angle' | 'reflectX' | 'reflectY'>

/** Include the projection family even when the host does not know its id.
 * Standard d3 projections with identical camera parameters can have different raw
 * inverses. Forward samples distinguish the built-in families without invoking
 * invert on a cache hit. For custom kernels supply a distinct id per parameter set. */
const identities = new WeakMap<MapGridProjection,number>()
let nextIdentity = 0
function family(projection: MapGridProjection) {
  if(typeof projection === 'function'){
    const forward = projection as GeoProjection
    return [forward([31.5,22.25]),forward([-84.75,-55.5])].join('|')
  }
  // Non-callable adapters cannot be identified by their forward transform.
  if(!identities.has(projection))identities.set(projection,++nextIdentity)
  return '#'+identities.get(projection)
}
export function mapGridKey(projection: MapGridProjection, id: string | undefined, size: MapGridSize): string {
  const r = projection.rotate()
  return [id ?? family(projection), projection.scale(), ...projection.translate(), ...projection.center(), r[0], r[1], r[2] ?? 0,
    projection.angle(), projection.reflectX() ? 1 : 0, projection.reflectY() ? 1 : 0, size.width, size.height, size.ratio].join(' ')
}

function checkSize({width, height, ratio}: MapGridSize) {
  if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0 && ratio > 0 && Number.isFinite(ratio)))
    throw new RangeError('A map grid needs whole positive pixel sizes and a positive ratio')
}

/** The unit vector of d3's answer (degrees), NaN-filled and 0 when the callers' test (finite, |latitude| ≤ 90°) fails. */
function fromLonLat(point: readonly [number, number] | null | undefined, v: Out, o: number): 0 | 1 {
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1]) || Math.abs(point[1]) > 90) {
    v[o] = v[o + 1] = v[o + 2] = NaN
    return 0
  }
  const l = point[0] * RAD, p = point[1] * RAD, c = Math.cos(p)
  v[o] = c * Math.cos(l); v[o + 1] = c * Math.sin(l); v[o + 2] = Math.sin(p)
  return 1
}

/**
 * The grid of a bare inverse (CSS pixels → [longitude, latitude] degrees, null or non-finite where the map shows
 * nothing), called once per pixel: the reference path, and the path for any projection without a closed form.
 */
export function mapGridFromInvert(invert: (pixel: [number, number]) => readonly [number, number] | null | undefined, size: MapGridSize, key = '', fallback?: string): MapPixelGrid {
  checkSize(size)
  const {width: w, height: h, ratio} = size, n = w * h
  const valid = new Uint8Array(n), unit = new Float64Array(3 * n), pixel: [number, number] = [0, 0]
  // Capture the exact coordinates now. A host can rotate or release the projection
  // before a second layer asks for the table. Never retain its inverse closure.
  const coords = new Float64Array(2*n)
  let count = 0
  for (let y = 0, i = 0; y < h; y++) {
    pixel[1] = (y + 0.5) / ratio
    for (let x = 0; x < w; x++, i++) {
      pixel[0] = (x + 0.5) / ratio
      const point = invert(pixel)
      count += valid[i] = fromLonLat(point, unit, 3 * i)
      coords[2*i] = valid[i] ? point![0] : NaN
      coords[2*i+1] = valid[i] ? point![1] : NaN
    }
  }
  const grid: MapPixelGrid = {width: w, height: h, ratio, key, method: 'invert', fallback, checkDegrees: 0, valid, unit, count}
  lonLats.set(grid, coords)
  return grid
}

/** The inverse pipeline of a d3 projection (projection/index.js `recenter`), from its public parameters. */
function pipeline(projection: MapGridProjection, rawId: string, raw: RawVector) {
  const k = projection.scale(), [tx, ty] = projection.translate(), center = projection.center()
  if (center[0] !== 0 || center[1] !== 0) return null // d3 recentres through the forward raw; not needed so far
  const alpha = (projection.angle() % 360) * RAD, sx = projection.reflectX() ? -1 : 1, sy = projection.reflectY() ? -1 : 1
  // scaleTranslateRotate(k, dx, dy, sx, sy, alpha).invert, with dx, dy = translate (raw(0, 0) = (0, 0) for these maps).
  const cosA = Math.cos(alpha), sinA = Math.sin(alpha)
  const ai = cosA / k, bi = sinA / k, ci = (sinA * ty - cosA * tx) / k, fi = (sinA * tx + cosA * ty) / k
  const plane = alpha
    ? (x: number, y: number, p: Out) => { p[0] = sx * (ai * x - bi * y + ci); p[1] = sy * (fi - bi * x - ai * y) }
    : (x: number, y: number, p: Out) => { p[0] = (x - tx) / k * sx; p[1] = (ty - y) / k * sy }
  // rotateRadians(δλ, δφ, δγ).invert as a rotation of the vector: rotationPhiGamma.invert, then λ − δλ.
  const r = projection.rotate()
  const dl = (r[0] * RAD) % TAU, dp = r[1] * RAD, dg = (r[2] ?? 0) * RAD
  const passPhi = !(dp || dg) // d3 then leaves the raw latitude as it is, and the callers drop |φ| > 90°
  const cp = Math.cos(dp), sp = Math.sin(dp), cg = Math.cos(dg), sg = Math.sin(dg), cl = Math.cos(dl), sl = Math.sin(dl)
  const p = new Float64Array(2)
  // d3's own longitude and latitude where its rotation leaves latitude alone: λ − δλ wrapped as rotationLambda does.
  const lonLatRaw = passPhi ? RAW_LON_LAT[rawId] : undefined
  const lonLat = lonLatRaw && ((cssX: number, cssY: number, out: Out) => {
    plane(cssX, cssY, p)
    lonLatRaw(p[0], p[1], out)
    let lambda = out[0] - dl
    if (Math.abs(lambda) > PI) lambda -= Math.round(lambda / TAU) * TAU
    out[0] = lambda * DEG; out[1] *= DEG
  })
  const point: Point = (cssX, cssY, v, o) => {
    plane(cssX, cssY, p)
    const phi = raw(p[0], p[1], v, o)
    if (Number.isNaN(phi) || (passPhi && Math.abs(phi * DEG) > 90)) { v[o] = v[o + 1] = v[o + 2] = NaN; return 0 }
    let x = v[o], y = v[o + 1], z = v[o + 2]
    if (!passPhi) {
      const kk = z * cg - y * sg
      const X = x * cp + kk * sp, Y = y * cg + z * sg, Z = kk * cp - x * sp
      x = X; y = Y; z = Z
    }
    // Unit length to the last bit, as unit(lon, lat) of d3's answer would be.
    const m = 1 / Math.sqrt(x * x + y * y + z * z)
    if (!Number.isFinite(m)) { v[o] = v[o + 1] = v[o + 2] = NaN; return 0 }
    x *= m; y *= m; z *= m
    v[o] = dl ? x * cl + y * sl : x; v[o + 1] = dl ? y * cl - x * sl : y; v[o + 2] = z
    return 1
  }
  return {point, lonLat}
}

const angleDegrees = (u: Out, i: number, w: Out, j: number) => {
  const cx = u[i + 1] * w[j + 2] - u[i + 2] * w[j + 1], cy = u[i + 2] * w[j] - u[i] * w[j + 2], cz = u[i] * w[j + 1] - u[i + 1] * w[j]
  return Math.atan2(Math.sqrt(cx * cx + cy * cy + cz * cz), u[i] * w[j] + u[i + 1] * w[j + 1] + u[i + 2] * w[j + 2]) * DEG
}

type Point = (cssX: number, cssY: number, v: Out, o: number) => 0 | 1

/** Largest angle to `projection.invert` over a lattice of pixels (edges included), or why the closed form is not d3's. */
function latticeCheck(at: Point, invert: (pixel: [number, number]) => readonly [number, number] | null | undefined, {width: w, height: h, ratio}: MapGridSize, steps: number): number | string {
  const a = new Float64Array(3), b = new Float64Array(3)
  let worst = 0, answered = 0
  for (let j = 0; j < steps; j++) for (let i = 0; i < steps; i++) {
    const cx = (Math.round(i * (w - 1) / (steps - 1)) + 0.5) / ratio, cy = (Math.round(j * (h - 1) / (steps - 1)) + 0.5) / ratio
    const mine = at(cx, cy, a, 0), theirs = fromLonLat(invert([cx, cy]), b, 0)
    if (mine !== theirs) return `disagrees with projection.invert on which pixels have a point (${cx}, ${cy})`
    if (mine) { answered++; worst = Math.max(worst, angleDegrees(a, 0, b, 0)) }
  }
  if (answered < 4) return `too few checked pixels on the map (${answered})`
  return worst <= GRID_TOLERANCE_DEGREES ? worst : `${worst}° from projection.invert`
}

/**
 * The grid of a d3 projection made by `projectionDefinition(id).create()` (and any rotate, scale, translate, angle or
 * reflection). By its closed form when `id` has one (`MAP_GRID_PROJECTIONS`) and a lattice of `lattice`² pixels
 * (default 9², edges included) agrees with `projection.invert`; without `id`, the first closed form that agrees on the
 * lattice. Otherwise by `projection.invert` per pixel, with the reason in `fallback`.
 */
export function mapPixelGrid(projection: MapGridProjection, id: string | undefined, size: MapGridSize, options: {lattice?: number} = {}): MapPixelGrid {
  checkSize(size)
  const key = mapGridKey(projection, id, size)
  const invert = projection.invert?.bind(projection)
  if (!invert) throw new RangeError('The projection has no inverse')
  const steps = Math.max(3, options.lattice ?? 9)
  if(!Number.isSafeInteger(steps) || steps>256)throw new RangeError('A map grid check requires a finite integer lattice of at most 256 per axis')
  const reasons: string[] = []
  for (const candidate of id ? [id] : MAP_GRID_PROJECTIONS) {
    const raw = RAW[candidate]
    if (!Object.hasOwn(RAW,candidate) || !raw) { reasons.push(`no closed form for ${candidate}`); continue }
    const made = pipeline(projection, candidate, raw)
    if (!made) { reasons.push('recentred projection'); continue }
    const at = made.point
    const checked = latticeCheck(at, invert, size, steps)
    if (typeof checked === 'string') { reasons.push(`${candidate}: closed form ${checked}`); continue }
    const {width: w, height: h, ratio} = size
    const n = w * h, valid = new Uint8Array(n), unit = new Float64Array(3 * n)
    let count = 0
    for (let y = 0, i = 0; y < h; y++) {
      const cy = (y + 0.5) / ratio
      for (let x = 0; x < w; x++, i++) count += valid[i] = at((x + 0.5) / ratio, cy, unit, 3 * i)
    }
    const grid: MapPixelGrid = {width: w, height: h, ratio, key, method: 'analytic', projection: candidate, checkDegrees: checked, valid, unit, count}
    if (made.lonLat) exactLonLat.set(grid, made.lonLat)
    return grid
  }
  return mapGridFromInvert(invert, size, key, id ? reasons[0] : 'no closed form agrees with projection.invert')
}

const lonLats = new WeakMap<MapPixelGrid, Float64Array>()
const exactLonLat = new WeakMap<MapPixelGrid, (cssX: number, cssY: number, out: Out) => void>()
/**
 * Longitude and latitude (degrees, east-positive, longitude in [−180, 180]) per pixel, NaN off the map; made once per
 * grid. For a layer that samples an equirectangular image at each pixel. A grid made by `projection.invert`, and a
 * plate carrée or Mollweide grid whose rotation leaves latitude alone, holds d3's numbers to the bit; any other grid
 * the longitude and latitude of its direction, within `GRID_TOLERANCE_DEGREES` of d3's (an image sampled at a pixel
 * centre that falls exactly on the edge between two source pixels may take the other one, which is as near).
 */
export function mapGridLonLat(grid: MapPixelGrid): Float64Array {
  let out = lonLats.get(grid)
  if (out) return out
  const {unit, valid, width: w, ratio} = grid
  out = new Float64Array(2 * valid.length)
  const exact = exactLonLat.get(grid)
  if (exact) {
    const q = new Float64Array(2)
    for (let i = 0; i < valid.length; i++) {
      if (!valid[i]) { out[2 * i] = out[2 * i + 1] = NaN; continue }
      exact(((i % w) + 0.5) / ratio, (Math.floor(i / w) + 0.5) / ratio, q)
      out[2 * i] = q[0]; out[2 * i + 1] = q[1]
    }
    lonLats.set(grid, out)
    return out
  }
  for (let i = 0; i < valid.length; i++) {
    if (!valid[i]) { out[2 * i] = out[2 * i + 1] = NaN; continue }
    const x = unit[3 * i], y = unit[3 * i + 1], z = unit[3 * i + 2]
    out[2 * i] = Math.atan2(y, x) * DEG
    out[2 * i + 1] = asin(z) * DEG
  }
  lonLats.set(grid, out)
  return out
}

/** Typed arrays held by a grid, including the image lookup table once materialised. */
export function mapGridBytes(grid:MapPixelGrid) {
  return grid.valid.byteLength + grid.unit.byteLength + (lonLats.get(grid)?.byteLength ?? 0)
}
