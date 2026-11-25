import {geoDistance} from 'd3-geo'
import type {LonLat, Planet} from './types'
export function surfaceDistanceM(planet: Planet, a: LonLat, b: LonLat): number {return geoDistance(a, b) * planet.radiusM}
/** Right-handed, Z north, X prime meridian, Y east; body-fixed metres. */
export function surfacePosition(planet: Planet, [longitude, latitude]: LonLat, elevationM = 0): [number, number, number] {
  const lon = longitude * Math.PI / 180, lat = latitude * Math.PI / 180, radius = planet.radiusM + elevationM
  return [radius * Math.cos(lat) * Math.cos(lon), radius * Math.cos(lat) * Math.sin(lon), radius * Math.sin(lat)]
}
