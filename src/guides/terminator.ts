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
