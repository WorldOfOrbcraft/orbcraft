import type {MultiPolygon, Polygon, Position} from '../core/geojson'
import {windingOf, windPolygonForD3} from '../geodesy/sphereWinding'

/**
 * Sign of a ring's planar area after unwrapping adjacent longitudes across the
 * dateline: 1 counterclockwise, -1 clockwise. A ring that winds once round the pole
 * axis (#111) is read as the boundary of the cap round the nearer pole (the smaller of
 * the two caps it bounds, measured on the sphere), closed along that pole, as
 * `splitAtAntimeridian` closes it: running east it turns counterclockwise round a
 * northern cap and clockwise round a southern one. Throws for a ring that winds more
 * than once round the pole axis or has no area.
 */
export function ringWinding(ring: readonly Position[]): number {
  const sign = windingOf(ring)
  if (!sign) throw new Error('Ambiguous polygon winding')
  return sign
}
/** Copy of a GeoJSON (counterclockwise exterior) polygon with rings wound for d3-geo's
 * spherical convention: exteriors clockwise, holes counterclockwise. A ring round a pole
 * bounds the cap round the nearer pole; two such rings in one polygon bound the band
 * between them. Inputs are not mutated.
 */
export function rewindForD3<G extends Polygon | MultiPolygon>(geometry: G): G {
  return (geometry.type === 'Polygon'
    ? {type: 'Polygon', coordinates: windPolygonForD3(geometry.coordinates, true)}
    : {type: 'MultiPolygon', coordinates: geometry.coordinates.map(polygon => windPolygonForD3(polygon, true))}) as G
}
