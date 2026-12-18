// The inverse of the three globe maps of globeNavigation.ts (orthographic, Equal Earth, Mercator), as one reusable,
// allocation-free kernel (2026-12-17). `unprojectPoint` answers single pointer queries with it, and a CPU raster (the
// Canvas 2D fallback of worldoforbcraft.github.io) fills whole scanlines with it: the camera trigonometry is hoisted by
// `setView`, a row's latitude (Mercator) or auxiliary latitude (Equal Earth, Newton) is solved once per scanline, and the
// Mercator column trigonometry is cached across rows. Nothing is allocated after the first scanline of a given width.
// docs/globe-navigation.md.
//
// Conventions: pixels are CSS pixels of the view, y down; directions are body-fixed unit vectors (x toward 0° E on the
// equator, y toward 90° E, z north); positions are east-positive longitude and north-positive latitude in degrees.
// The camera latitude is held at ±POLE_LIMIT (rotating maps) or ±MERCATOR_LATITUDE_LIMIT, as the navigation holds it.
// Equal Earth uses the published polynomial (Šavrič, Patterson and Jenny 2018); its inverse is Newton on the
// parametric latitude. The d3 projections stay the reference in the tests, not a dependency of this module.
import {DEG, RAD, wrapLongitude} from '../core/angles'
import {MERCATOR_LATITUDE_LIMIT} from '../core/projectionRegistry'
import {DEFAULT_ZOOM_LIMITS} from '../core/types'

/** The maps the globe inverse knows. */
export type GlobeInverseProjection = 'orthographic' | 'equal-earth' | 'mercator'
/** What the inverse reads of a view. */
export interface GlobeInverseView {
  readonly width: number
  readonly height: number
  readonly longitude: number
  readonly latitude: number
  readonly zoom: number
  readonly projection: GlobeInverseProjection
}
/** A rectangle of the CSS viewport. */
export interface GlobeInverseRegion { x: number, y: number, width: number, height: number }
/** Where a direction or a position is written: a typed array or a plain array. */
export type GlobeInverseSink = {[index: number]: number}

export interface GlobeInverse {
  /**
   * Takes the camera and viewport of `view` (copied: later changes of the object are not seen until the next call).
   * False when the view cannot be inverted (a non-finite camera, zoom or size); every query then misses.
   */
  setView(view: GlobeInverseView): boolean
  /** The unit direction under the pixel into `out[offset..offset + 2]`; false off the map (then `out` is untouched). */
  direction(px: number, py: number, out: GlobeInverseSink, offset?: number): boolean
  /** The position under the pixel, `[lon, lat]` degrees into `out[offset]`, `out[offset + 1]`; false off the map. */
  position(px: number, py: number, out: GlobeInverseSink, offset?: number): boolean
  /**
   * One scanline: the centres of `count` cells of width `dx` starting at `x0`, on the line `py`. Directions go to
   * `dir[dirOffset + 3 i ..]`, coverage (1 on the map, 0 off it) to `mask[maskOffset + i]`; a missed cell leaves its
   * direction as it was. Returns how many cells are on the map.
   */
  scanline(py: number, x0: number, dx: number, count: number, dir: Float32Array | Float64Array, mask: Uint8Array,
           dirOffset?: number, maskOffset?: number): number
  /**
   * A `rw` × `rh` raster over `region` (default: the whole viewport) sampled at the cell centres, row-major from the
   * top left into `dir` (3 per cell) and `mask` (1 per cell). Returns how many cells are on the map.
   */
  raster(rw: number, rh: number, region: GlobeInverseRegion | undefined, dir: Float32Array | Float64Array, mask: Uint8Array): number
}

/** Camera latitude limit of the rotating maps; Mercator stops at its own limit. */
export const POLE_LIMIT = 89.99

// ── scale ──────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Width of each map at scale 1, in the units of its raw projection (createProjection's unit widths). */
const EQUAL_EARTH_UNIT = 5.413259967393
const PI = Math.PI

/**
 * CSS pixels per unit of the raw map at an Orbcraft zoom (the world is 256 · 2^zoom pixels wide): per radian of the
 * unit sphere (orthographic), per unit of the raw Equal Earth projection, per radian of longitude (Mercator). The
 * zoom is held in `DEFAULT_ZOOM_LIMITS` as the navigation holds it.
 */
export function globeScale(projection: GlobeInverseProjection, zoom: number): number {
  const z = zoom < DEFAULT_ZOOM_LIMITS.min ? DEFAULT_ZOOM_LIMITS.min : zoom > DEFAULT_ZOOM_LIMITS.max ? DEFAULT_ZOOM_LIMITS.max : zoom
  const world = 256 * 2 ** z
  return projection === 'orthographic' ? world / PI : projection === 'equal-earth' ? world / EQUAL_EARTH_UNIT : world / (2 * PI)
}

/** The camera latitude limit of a map, degrees. */
export const globeLatitudeLimit = (projection: GlobeInverseProjection): number =>
  projection === 'mercator' ? MERCATOR_LATITUDE_LIMIT : POLE_LIMIT

// ── Mercator ───────────────────────────────────────────────────────────────────────────────────────────────────────
/** The raw Mercator y of a latitude in radians, and its inverse (the Gudermannian). */
export const mercatorY = (phi: number): number => Math.log(Math.tan(PI / 4 + phi / 2))
export const inverseMercatorY = (y: number): number => Math.atan(Math.sinh(y))

// ── Equal Earth (Šavrič et al. 2018): y = θ (A1 + A2 θ² + θ⁶ (A3 + A4 θ²)), sin θ = M sin φ ───────────────────────────
const A1 = 1.340264, A2 = -0.081106, A3 = 0.000893, A4 = 0.003796, M = Math.sqrt(3) / 2
/** θ of the pole (sin θ = M) and the raw y there: the half height of the map. */
const THETA_POLE = Math.asin(M)
const EQUAL_EARTH_TOP = THETA_POLE * (A1 + A2 * THETA_POLE ** 2 + THETA_POLE ** 6 * (A3 + A4 * THETA_POLE ** 2))

/** θ for a raw y within ±EQUAL_EARTH_TOP (Newton from y / A1; 3–4 steps reach 1e-12). */
function equalEarthTheta(y: number): number {
  let t = y / A1
  for (let it = 0; it < 12; it++) {
    const t2 = t * t, t6 = t2 * t2 * t2
    const step = (t * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)) - y) / (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))
    t -= step
    if (!(Math.abs(step) >= 1e-12)) break
  }
  return t
}

// ── the kernel ─────────────────────────────────────────────────────────────────────────────────────────────────────
const ORTHO = 0, EQUAL = 1, MERC = 2

/** A reusable inverse of the globe maps; give it a view now or with `setView` before each frame. */
export function createGlobeInverse(view?: GlobeInverseView): GlobeInverse {
  // The camera, hoisted by setView.
  let ok = false, kind = ORTHO, k = 1, cx = 0, cy = 0, lon0 = 0
  let sinLon = 0, cosLon = 1, sinLat = 0, cosLat = 1, mercY0 = 0
  // The Mercator columns of the last scanline: cos and sin of the longitude, NaN past the world's width.
  let colCos = new Float64Array(0), colSin = new Float64Array(0)
  let colX0 = NaN, colDx = NaN, colCount = -1, colK = NaN, colLon = NaN

  // The row of the last solve (per scanline): row-constant terms of each map.
  let rowA = 0, rowB = 0, rowC = 0, rowD = 0, rowE = 0

  // The inputs of the last setView: an unchanged view (pointer queries between frames) skips the trigonometry.
  let lastProjection = '', lastZoom = NaN, lastLon = NaN, lastLat = NaN, lastW = NaN, lastH = NaN

  function setView(v: GlobeInverseView): boolean {
    const projection = v.projection
    if (projection === lastProjection && v.zoom === lastZoom && v.longitude === lastLon && v.latitude === lastLat &&
        v.width === lastW && v.height === lastH) return ok
    lastProjection = projection; lastZoom = v.zoom; lastLon = v.longitude; lastLat = v.latitude; lastW = v.width; lastH = v.height
    kind = projection === 'mercator' ? MERC : projection === 'equal-earth' ? EQUAL : ORTHO
    k = globeScale(projection, v.zoom)
    const limit = globeLatitudeLimit(projection)
    const lat = v.latitude < -limit ? -limit : v.latitude > limit ? limit : v.latitude
    const lam = v.longitude * RAD, phi = lat * RAD
    cx = v.width / 2; cy = v.height / 2; lon0 = v.longitude
    sinLon = Math.sin(lam); cosLon = Math.cos(lam); sinLat = Math.sin(phi); cosLat = Math.cos(phi)
    mercY0 = mercatorY(phi)
    ok = Number.isFinite(k) && k > 0 && Number.isFinite(cx + cy) && Number.isFinite(sinLon + cosLon + sinLat + cosLat + mercY0)
    return ok
  }

  /**
   * Solves the row-constant part of the map for the raw y (`(cy - py) / k`): false when the whole row is off the map.
   * Mercator: rowA = cos φ, rowB = sin φ, rowC = φ. Equal Earth: rowA = cos φ, rowB = λ per raw x, rowC..rowE the rotated n term.
   */
  function solveRow(Y: number): boolean {
    const sl = sinLon, cl = cosLon, sp = sinLat, cp = cosLat
    if (kind === MERC) {
      const phi = inverseMercatorY(mercY0 + Y)
      if (!(Math.abs(phi * DEG) <= MERCATOR_LATITUDE_LIMIT)) return false
      rowA = Math.cos(phi); rowB = Math.sin(phi); rowC = phi
      return true
    }
    if (kind === EQUAL) {
      if (!(Math.abs(Y) <= EQUAL_EARTH_TOP)) return false
      const t = equalEarthTheta(Y), t2 = t * t, t6 = t2 * t2 * t2, ct = Math.cos(t)
      let s = Math.sin(t) / M
      s = s > 1 ? 1 : s < -1 ? -1 : s
      rowA = Math.sqrt((1 - s) * (1 + s))
      rowB = M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2)) / ct
      // The north term of the rotation: n · (−sp cl, −sp sl, cp).
      rowC = -s * sp * cl; rowD = -s * sp * sl; rowE = s * cp
      return rowB === rowB
    }
    rowA = Y
    return Y === Y
  }

  /** Fills the Mercator column cache for this scanline geometry, if it is not the cached one. */
  function mercatorColumns(x0: number, dx: number, count: number) {
    if (x0 === colX0 && dx === colDx && count === colCount && k === colK && lon0 === colLon) return
    if (colCos.length < count) { const n = Math.max(count, colCos.length * 2); colCos = new Float64Array(n); colSin = new Float64Array(n) }
    const e0 = (x0 + .5 * dx - cx) / k, de = dx / k, l0 = lon0 * RAD
    for (let i = 0; i < count; i++) {
      const X = e0 + i * de
      if (Math.abs(X) <= PI) { colCos[i] = Math.cos(l0 + X); colSin[i] = Math.sin(l0 + X) } else { colCos[i] = NaN; colSin[i] = NaN }
    }
    colX0 = x0; colDx = dx; colCount = count; colK = k; colLon = lon0
  }

  function scanline(py: number, x0: number, dx: number, count: number, dir: Float32Array | Float64Array, mask: Uint8Array,
                    dirOffset = 0, maskOffset = 0): number {
    const n = count | 0
    if (!(n > 0)) return 0
    if (!ok || !solveRow((cy - py) / k) || !Number.isFinite(x0 + dx)) { mask.fill(0, maskOffset, maskOffset + n); return 0 }
    let covered = 0
    // Locals, not the closure's slots: the engine keeps them in registers through the typed-array stores.
    const e0 = (x0 + .5 * dx - cx) / k, de = dx / k, sl = sinLon, cl = cosLon, sp = sinLat, cp = cosLat
    // The cells that can be on the map: |raw x| ≤ half, solved for i and widened by two cells against rounding. Every
    // cell inside is still decided by the exact test below, so the span changes cost, never the result; the rest is
    // cleared at once (most of a raster around a small globe).
    const half = kind === MERC ? PI : kind === ORTHO ? (rowA * rowA <= 1 ? Math.sqrt(1 - rowA * rowA) : -1) : PI / rowB
    if (!(half >= 0)) { mask.fill(0, maskOffset, maskOffset + n); return 0 }
    let lo = 0, hi = n
    if (de > 0) {
      const a = Math.floor((-half - e0) / de) - 2, b = Math.ceil((half - e0) / de) + 3
      lo = a > 0 ? (a < n ? a : n) : 0
      hi = b < n ? (b > lo ? b : lo) : n
    }
    if (lo > 0) mask.fill(0, maskOffset, maskOffset + lo)
    if (hi < n) mask.fill(0, maskOffset + hi, maskOffset + n)
    if (kind === MERC) {
      mercatorColumns(x0, dx, n)
      const cphi = rowA, sphi = rowB, cc = colCos, cs = colSin
      for (let i = lo, d = dirOffset + 3 * lo, m = maskOffset + lo; i < hi; i++, d += 3, m++) {
        const c = cc[i]
        if (c !== c) { mask[m] = 0; continue }
        mask[m] = 1; covered++
        dir[d] = cphi * c; dir[d + 1] = cphi * cs[i]; dir[d + 2] = sphi
      }
    } else if (kind === ORTHO) {
      const nn = rowA, n2 = nn * nn
      const nx = -nn * sp * cl, ny = -nn * sp * sl, nz = nn * cp, ccl = cp * cl, csl = cp * sl
      for (let i = lo, d = dirOffset + 3 * lo, m = maskOffset + lo; i < hi; i++, d += 3, m++) {
        const e = e0 + i * de, r2 = e * e + n2
        if (!(r2 <= 1)) { mask[m] = 0; continue }
        const c = Math.sqrt(1 - r2)
        mask[m] = 1; covered++
        dir[d] = -e * sl + c * ccl + nx
        dir[d + 1] = e * cl + c * csl + ny
        dir[d + 2] = nz + c * sp
      }
    } else {
      const cosPhi = rowA, factor = rowB, rx = rowC, ry = rowD, rz = rowE, ccl = cp * cl, csl = cp * sl
      for (let i = lo, d = dirOffset + 3 * lo, m = maskOffset + lo; i < hi; i++, d += 3, m++) {
        const lambda = (e0 + i * de) * factor
        if (!(Math.abs(lambda) <= PI)) { mask[m] = 0; continue }
        const e = cosPhi * Math.sin(lambda), c = cosPhi * Math.cos(lambda)
        mask[m] = 1; covered++
        dir[d] = -e * sl + c * ccl + rx
        dir[d + 1] = e * cl + c * csl + ry
        dir[d + 2] = rz + c * sp
      }
    }
    return covered
  }

  /** The direction under one pixel into the row slots (shared by direction and position); false off the map. */
  let px0 = 0, py0 = 0, pz0 = 0
  function solvePoint(px: number, py: number): boolean {
    if (!ok || !(px === px) || !solveRow((cy - py) / k)) return false
    const X = (px - cx) / k
    if (!Number.isFinite(X)) return false
    if (kind === MERC) {
      if (!(Math.abs(X) <= PI)) return false
      const l = lon0 * RAD + X
      px0 = rowA * Math.cos(l); py0 = rowA * Math.sin(l); pz0 = rowB
      return true
    }
    const sl = sinLon, cl = cosLon, sp = sinLat, cp = cosLat
    let e: number, n: number, c: number
    if (kind === ORTHO) {
      const r2 = X * X + rowA * rowA
      if (!(r2 <= 1)) return false
      e = X; n = rowA; c = Math.sqrt(1 - r2)
      px0 = -e * sl - n * sp * cl + c * cp * cl
      py0 = e * cl - n * sp * sl + c * cp * sl
      pz0 = n * cp + c * sp
      return true
    }
    const lambda = X * rowB
    if (!(Math.abs(lambda) <= PI)) return false
    e = rowA * Math.sin(lambda); c = rowA * Math.cos(lambda)
    px0 = -e * sl + c * cp * cl + rowC
    py0 = e * cl + c * cp * sl + rowD
    pz0 = rowE + c * sp
    return true
  }

  const inverse: GlobeInverse = {
    setView,
    direction(px, py, out, offset = 0) {
      if (!solvePoint(px, py)) return false
      out[offset] = px0; out[offset + 1] = py0; out[offset + 2] = pz0
      return true
    },
    position(px, py, out, offset = 0) {
      if (!solvePoint(px, py)) return false
      if (kind === MERC) {
        // Longitude straight from the column, latitude from the row: no round trip through the direction.
        out[offset] = wrapLongitude(lon0 + (px - cx) / k * DEG)
        out[offset + 1] = rowC * DEG
      } else {
        out[offset] = Math.atan2(py0, px0) * DEG
        out[offset + 1] = Math.atan2(pz0, Math.sqrt(px0 * px0 + py0 * py0)) * DEG
      }
      return true
    },
    scanline,
    raster(rw, rh, region, dir, mask) {
      const w = rw | 0, h = rh | 0
      if (!(w > 0 && h > 0)) return 0
      const x0 = region?.x ?? 0, y0 = region?.y ?? 0
      const dx = (region?.width ?? cx * 2) / w, dy = (region?.height ?? cy * 2) / h
      let covered = 0
      for (let j = 0; j < h; j++) covered += scanline(y0 + (j + .5) * dy, x0, dx, w, dir, mask, j * w * 3, j * w)
      return covered
    },
  }
  if (view) setView(view)
  return inverse
}
