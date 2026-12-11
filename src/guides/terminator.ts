import {geoCircle} from 'd3-geo'
import type {LonLat} from '../core/types'
import type {TriaxialEllipsoid} from './triaxial'

// Day and night for any body, from the point beneath its star (the subsolar point), which the page computes from
// whatever ephemeris or authored calendar it has: nothing here knows the Earth. The star is taken to be a point at
// infinity and the body a sphere, or the triaxial ellipsoid given as `body` (triaxialEllipsoid); refraction and the
// star's disc are left to the caller's `depression`.

const antipode = ([lon, lat]:LonLat):LonLat => [lon > 0 ? lon - 180 : lon + 180, -lat]
function circle(center:LonLat, radius:number, precision:number) {
  return geoCircle().center(center).radius(radius).precision(precision)()
}
export interface NightOptions {
  /** Degrees below the horizon (default 0). */
  depression?:number
  /** Spacing of the vertices in degrees (default 2). */
  precision?:number
  /** A triaxial ellipsoid (`triaxialEllipsoid`); default a sphere. */
  body?:TriaxialEllipsoid
}
/**
 * Where the star stands lower than `depression` degrees below the horizon (0, the default, for night; 6, 12 and
 * 18 for the ends of civil, nautical and astronomical twilight on Earth): a cap round the antipode of the subsolar
 * point, as a GeoJSON polygon in d3's orientation, with a vertex every `precision` degrees (default 2).
 *
 * With `body`, a triaxial ellipsoid, `subsolar` is the direction of the star as a longitude and latitude, and the
 * polygon's vertices lie on the edge of the night exactly, in the body's coordinates (see `triaxialEllipsoid`);
 * d3 joins them by great-circle arcs, which the edge follows only approximately (docs/misc-apis.md).
 */
export function nightHemisphere(subsolar:LonLat, options:NightOptions = {}):GeoJSON.Polygon {
  const depression = options.depression ?? 0
  if (!(depression > -90 && depression < 90)) throw new RangeError('The depression must lie between -90 and 90 degrees')
  if (options.body) return {type: 'Polygon', coordinates: [options.body.nightRing(subsolar, depression, options.precision ?? 2)]}
  return circle(antipode(subsolar), 90 - depression, options.precision ?? 2) as GeoJSON.Polygon
}
/** The terminator (or a twilight line at the given depression) as a closed GeoJSON line. */
export function terminator(subsolar:LonLat, options:NightOptions = {}):GeoJSON.LineString {
  return {type: 'LineString', coordinates: nightHemisphere(subsolar, options).coordinates[0]}
}
/** The star's altitude above the horizon at a position, in degrees, for a given subsolar point; on `body` when given. */
export function solarAltitude(subsolar:LonLat, at:LonLat, body?:TriaxialEllipsoid) {
  if (body) return body.altitude(subsolar, at)
  const r = Math.PI / 180, p1 = subsolar[1] * r, p2 = at[1] * r, dl = (at[0] - subsolar[0]) * r
  const c = Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl)
  return 90 - Math.acos(Math.max(-1, Math.min(1, c))) / r
}
/**
 * The point beneath the star (the subsolar point): where the star stands at the zenith. `star` is the direction of
 * the star from the body's centre, as a longitude and latitude in the body-fixed axes (what `nightHemisphere` takes as
 * `subsolar` with a body). On a sphere, and in planetographic coordinates, the point has the star's longitude and
 * latitude; in planetocentric coordinates of an ellipsoid it is the surface point whose normal points at the star,
 * E s with E = diag(a², b², c²), so that on an oblate body its latitude is nearer the equator than the star's.
 * `solarAltitude(star, subsolarPoint(star, body), body)` is 90°.
 */
export function subsolarPoint(star:LonLat, body?:TriaxialEllipsoid):LonLat {
  if (!body || body.latitude === 'planetographic') return normalLonLat(star)
  const r = Math.PI / 180, l = star[0] * r, p = star[1] * r, cp = Math.cos(p)
  const x = body.a * body.a * cp * Math.cos(l), y = body.b * body.b * cp * Math.sin(l), z = body.c * body.c * Math.sin(p)
  return [Math.atan2(y, x) / r, Math.atan2(z, Math.sqrt(x * x + y * y)) / r]
}
/**
 * The direction of the star, as `nightHemisphere`, `terminator` and `solarAltitude` take it with a body, from the
 * point beneath it in the body's coordinates (a subsolar point published in planetocentric coordinates, for one):
 * the outward normal there. The inverse of `subsolarPoint`.
 */
export function starDirection(subsolar:LonLat, body?:TriaxialEllipsoid):LonLat {
  if (!body || body.latitude === 'planetographic') return normalLonLat(subsolar)
  const [x, y, z] = body.normal(subsolar)
  return [Math.atan2(y, x) * 180 / Math.PI, Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI]
}
/**
 * The star's declination seen from the body (the latitude of the subsolar point on a sphere, and in planetographic
 * coordinates), in degrees, from the obliquity of its equator to its orbit and the star's longitude along the orbit
 * from the body's northern spring equinox (Ls, "solar longitude"): sin δ = sin ε sin Ls (Meeus, Astronomical
 * Algorithms, 2nd ed., eq. 13.4 with the star on the orbit plane). Both in degrees; any body, nothing of the Earth.
 */
export function solarDeclination(obliquity:number, solarLongitude:number) {
  const r = Math.PI / 180
  return Math.asin(Math.max(-1, Math.min(1, Math.sin(obliquity * r) * Math.sin(solarLongitude * r)))) / r
}
function normalLonLat([lon, lat]:LonLat):LonLat {
  if (!(Math.abs(lat) <= 90)) throw new RangeError('A latitude must lie between -90 and 90 degrees')
  return [lon > 180 || lon < -180 ? ((lon + 180) % 360 + 360) % 360 - 180 : lon, lat]
}
