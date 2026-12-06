import {geoDistance} from 'd3-geo'
import type {LonLat, Planet} from './types'
export function surfaceDistanceM(planet: Planet, a: LonLat, b: LonLat): number {return geoDistance(a, b) * planet.radiusM}
/** Right-handed, Z north, X prime meridian, Y east; body-fixed metres. */
export function surfacePosition(planet: Planet, [longitude, latitude]: LonLat, elevationM = 0): [number, number, number] {
  const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180, radius = planet.radiusM + elevationM
  return [radius * Math.cos(lat) * Math.cos(lon), radius * Math.cos(lat) * Math.sin(lon), radius * Math.sin(lat)]
}

/** Circular mean of longitudes in degrees, in (-180, 180]; NaN for an empty list. */
export function circularMeanLongitude(longitudes: Iterable<number>): number {
  let sin = 0, cos = 0, count = 0
  for (const longitude of longitudes) {
    const radians = longitude * Math.PI / 180
    sin += Math.sin(radians); cos += Math.cos(radians); count++
  }
  return count ? Math.atan2(sin, cos) * 180 / Math.PI : Number.NaN
}

/** Cell of an equal-area cylindrical grid (`columns` by `rows`, rows equal in sin latitude).
 * Column 0 is centred on -180 and straddles the antimeridian; the returned
 * longitude and latitude are the cell's centre.
 */
export function equalAreaCell(longitude: number, latitude: number, columns: number, rows: number): {x: number; y: number; longitude: number; latitude: number} {
  const x = Math.floor((((longitude + 180) / 360 * columns + .5) % columns + columns) % columns)
  const y = Math.min(rows - 1, Math.floor((Math.sin(latitude * Math.PI / 180) + 1) / 2 * rows))
  return {x, y, longitude: x / columns * 360 - 180, latitude: Math.asin((y + .5) / rows * 2 - 1) * 180 / Math.PI}
}
