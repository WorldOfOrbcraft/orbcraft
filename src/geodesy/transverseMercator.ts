// Transverse Mercator on an ellipsoid of revolution by Krüger's series, and UTM (0.49).
//
// C. F. F. Karney, "Transverse Mercator with an accuracy of a few nanometers", J. Geodesy 85 (2011) 475-485
// (doi:10.1007/s00190-011-0445-3): the conformal latitude and longitude go to Gauss–Schreiber's transverse Mercator on
// the conformal sphere (ξ′, η′), and Krüger's series in the third flattening n carry it to the ellipsoid's,
// ζ = ζ′ + Σ α_j sin 2jζ′ (ζ = ξ + iη), with the inverse series β_j back. With the series to n⁶, as here, Karney
// reports errors below 5 nm within 3900 km of the central meridian on WGS 84 (his sect. 4); farther out the error of
// the truncated series grows, and the map is not taken beyond 90° of longitude from the central meridian. The tests check the central meridian against Karney's geodesic meridian arc to 10⁻⁶ m, round trips to
// 10⁻⁹ m within 3900 km, scale and convergence against finite differences of the map itself, and Snyder's worked
// example (1987, p. 269) to his 0.1 m (tests/unit/geodesy-0490.spec.ts).
//
// Coordinates are body-fixed: longitude east-positive and latitude north-positive in degrees; x (easting) east and y
// (northing) north in metres, before any false easting or northing.
import {RAD, DEG} from '../core/angles'
import type {LonLat} from '../core/types'
import type {EllipsoidShape} from './ellipsoid'
import {auxiliary, conformalTan, geodeticTan, type Auxiliary} from './auxiliary'

/** Settings of a transverse Mercator map. */
export interface TransverseMercatorOptions {
  /** The central meridian, degrees east. */
  centralMeridian: number
  /** The scale on the central meridian, k₀. Default 1. */
  scale?: number
  /** Added to x and y, metres. Default 0. */
  falseEasting?: number
  falseNorthing?: number
}
/** A point of the map: easting and northing in metres (false origin included), the meridian convergence γ in degrees
 * (the angle from grid north to true north, clockwise positive east of the central meridian in the north), and the
 * point scale k. */
export interface TransverseMercatorPoint {easting: number; northing: number; convergence: number; scale: number}
/** A point inverted: its position, convergence (degrees) and point scale. */
export interface TransverseMercatorInverse {position: LonLat; convergence: number; scale: number}

/** Karney (2011), eq. (35): Krüger's α_j to order n⁶. */
function alphas(n: number): Float64Array {
  const n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n
  return Float64Array.of(
    n / 2 - 2 / 3 * n2 + 5 / 16 * n3 + 41 / 180 * n4 - 127 / 288 * n5 + 7891 / 37800 * n6,
    13 / 48 * n2 - 3 / 5 * n3 + 557 / 1440 * n4 + 281 / 630 * n5 - 1983433 / 1935360 * n6,
    61 / 240 * n3 - 103 / 140 * n4 + 15061 / 26880 * n5 + 167603 / 181440 * n6,
    49561 / 161280 * n4 - 179 / 168 * n5 + 6601661 / 7257600 * n6,
    34729 / 80640 * n5 - 3418889 / 1995840 * n6,
    212378941 / 319334400 * n6)
}
/** Karney (2011), eq. (36): Krüger's β_j to order n⁶. */
function betas(n: number): Float64Array {
  const n2 = n * n, n3 = n2 * n, n4 = n3 * n, n5 = n4 * n, n6 = n5 * n
  return Float64Array.of(
    n / 2 - 2 / 3 * n2 + 37 / 96 * n3 - 1 / 360 * n4 - 81 / 512 * n5 + 96199 / 604800 * n6,
    1 / 48 * n2 + 1 / 15 * n3 - 437 / 1440 * n4 + 46 / 105 * n5 - 1118711 / 3870720 * n6,
    17 / 480 * n3 - 37 / 840 * n4 - 209 / 4480 * n5 + 5569 / 90720 * n6,
    4397 / 161280 * n4 - 11 / 504 * n5 - 830251 / 7257600 * n6,
    4583 / 161280 * n5 - 108847 / 3991680 * n6,
    20648693 / 638668800 * n6)
}

/** A transverse Mercator map of one ellipsoid and central meridian. Construct once; the methods are pure. */
export class TransverseMercator {
  readonly aux: Auxiliary
  readonly centralMeridian: number
  readonly k0: number
  readonly falseEasting: number
  readonly falseNorthing: number
  private readonly alpha: Float64Array
  private readonly beta: Float64Array
  constructor(shape: EllipsoidShape, options: TransverseMercatorOptions) {
    const k0 = options.scale ?? 1
    if (!(k0 > 0) || !Number.isFinite(k0)) throw new RangeError('The scale on the central meridian must be a positive number')
    if (!Number.isFinite(options.centralMeridian)) throw new RangeError('The central meridian must be a number of degrees')
    this.aux = auxiliary(shape)
    this.centralMeridian = options.centralMeridian; this.k0 = k0
    this.falseEasting = options.falseEasting ?? 0; this.falseNorthing = options.falseNorthing ?? 0
    this.alpha = alphas(this.aux.n); this.beta = betas(this.aux.n)
  }
  /**
   * The map of a position: easting, northing, convergence and scale.
   * @throws RangeError for a longitude 90° or more from the central meridian, or a latitude beyond ±90°
   */
  forward(position: LonLat): TransverseMercatorPoint {
    let dl = (position[0] - this.centralMeridian) % 360
    if (dl > 180) dl -= 360
    else if (dl < -180) dl += 360
    const lat = position[1]
    if (!(Math.abs(dl) < 90) || !(Math.abs(lat) <= 90)) throw new RangeError('Transverse Mercator takes longitudes within 90° of the central meridian and latitudes within ±90°')
    const aux = this.aux, lam = dl * RAD, phi = lat * RAD, cosl = Math.cos(lam), sinl = Math.sin(lam)
    const tau = Math.tan(phi), taup = conformalTan(aux, tau)
    // Gauss–Schreiber on the conformal sphere (Karney 2011, eq. 10).
    const xip = Math.atan2(taup, cosl), etap = Math.asinh(sinl / Math.hypot(taup, cosl))
    let xi = xip, eta = etap, sigma = 1, tauS = 0
    for (let j = 1; j <= 6; j++) {
      const a = this.alpha[j - 1], s = Math.sin(2 * j * xip), c = Math.cos(2 * j * xip), sh = Math.sinh(2 * j * etap), ch = Math.cosh(2 * j * etap)
      xi += a * s * ch; eta += a * c * sh
      sigma += 2 * j * a * c * ch; tauS += 2 * j * a * s * sh
    }
    // Convergence: the conformal sphere's (eq. 12) plus the series' turn; scale: eq. (13) with the series' |dζ/dζ′|.
    const gamma = Math.atan2(taup * sinl, cosl * Math.hypot(1, taup)) + Math.atan2(tauS, sigma)
    const k = this.k0 * aux.A / aux.a * Math.hypot(1, Math.sqrt(1 - aux.e2) * tau) * Math.hypot(sigma, tauS) / Math.hypot(taup, cosl)
    return {easting: this.falseEasting + this.k0 * aux.A * eta, northing: this.falseNorthing + this.k0 * aux.A * xi, convergence: gamma * DEG, scale: k}
  }
  /** The position of a point of the map (false origin included), with its convergence and scale. */
  inverse(easting: number, northing: number): TransverseMercatorInverse {
    const aux = this.aux, xi = (northing - this.falseNorthing) / (this.k0 * aux.A), eta = (easting - this.falseEasting) / (this.k0 * aux.A)
    let xip = xi, etap = eta
    for (let j = 1; j <= 6; j++) {
      const b = this.beta[j - 1]
      xip -= b * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta)
      etap -= b * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta)
    }
    const s = Math.sinh(etap), c = Math.cos(xip), taup = Math.sin(xip) / Math.hypot(s, c)
    const lam = Math.atan2(s, c), phi = Math.atan(geodeticTan(aux, taup))
    const position: LonLat = [this.centralMeridian + lam * DEG, phi * DEG]
    if (position[0] > 180) position[0] -= 360
    else if (position[0] < -180) position[0] += 360
    const at = this.forward(position)
    return {position, convergence: at.convergence, scale: at.scale}
  }
}

/** A UTM zone: its number (1 to 60) and hemisphere. */
export interface UtmZone {zone: number; hemisphere: 'N' | 'S'}
/** A UTM coordinate: zone, hemisphere, easting and northing (metres, false origin included), convergence and scale. */
export interface UtmPoint extends UtmZone {easting: number; northing: number; convergence: number; scale: number}

/** UTM's scale on the central meridian, false easting, and false northing in the south. */
export const UTM_SCALE = 0.9996, UTM_FALSE_EASTING = 500000, UTM_FALSE_NORTHING_SOUTH = 10000000

/**
 * The UTM zone of a position, with the exceptions of southern Norway (zone 32 from 3° E, 56° to 64° N) and Svalbard
 * (zones 31, 33, 35, 37 from 72° to 84° N).
 * @throws RangeError beyond 80° S and 84° N, where UTM gives way to UPS
 */
export function utmZone(position: LonLat): UtmZone {
  const [lon0, lat] = position
  if (!(lat >= -80 && lat <= 84)) throw new RangeError('UTM covers latitudes 80° S to 84° N (UPS beyond)')
  let lon = (lon0 + 180) % 360
  if (lon < 0) lon += 360
  lon -= 180
  let zone = Math.floor((lon + 180) / 6) + 1
  if (zone > 60) zone = 60
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) zone = 32
  if (lat >= 72) {
    if (lon >= 0 && lon < 9) zone = 31
    else if (lon >= 9 && lon < 21) zone = 33
    else if (lon >= 21 && lon < 33) zone = 35
    else if (lon >= 33 && lon < 42) zone = 37
  }
  return {zone, hemisphere: lat < 0 ? 'S' : 'N'}
}

const utmMaps = new WeakMap<EllipsoidShape, Map<string, TransverseMercator>>()
function utmMap(shape: EllipsoidShape, zone: number, hemisphere: 'N' | 'S'): TransverseMercator {
  if (!(Number.isInteger(zone) && zone >= 1 && zone <= 60)) throw new RangeError('A UTM zone is a whole number from 1 to 60')
  let maps = utmMaps.get(shape)
  if (!maps) utmMaps.set(shape, maps = new Map())
  const key = zone + hemisphere
  let map = maps.get(key)
  if (!map) maps.set(key, map = new TransverseMercator(shape, {centralMeridian: zone * 6 - 183, scale: UTM_SCALE, falseEasting: UTM_FALSE_EASTING, falseNorthing: hemisphere === 'S' ? UTM_FALSE_NORTHING_SOUTH : 0}))
  return map
}

/**
 * The UTM coordinate of a position on an ellipsoid (WGS 84 for UTM proper: pass `WGS84` of `./geodesy`), in its own zone
 * (`utmZone`) or in a zone given, as a neighbouring zone's grid is used near a boundary.
 */
export function toUtm(shape: EllipsoidShape, position: LonLat, zone?: UtmZone): UtmPoint {
  const own = zone ?? utmZone(position), point = utmMap(shape, own.zone, own.hemisphere).forward(position)
  return {...own, ...point}
}
/** The position of a UTM coordinate, with its convergence and scale. */
export function fromUtm(shape: EllipsoidShape, point: UtmZone & {easting: number; northing: number}): TransverseMercatorInverse {
  return utmMap(shape, point.zone, point.hemisphere).inverse(point.easting, point.northing)
}
