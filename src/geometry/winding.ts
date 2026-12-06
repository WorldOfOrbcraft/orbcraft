import type {MultiPolygon, Polygon, Position} from 'geojson'

/** Sign of a ring's planar area after unwrapping adjacent longitudes across the
 * dateline: 1 counterclockwise, -1 clockwise. Throws for a ring that encircles a
 * pole (no unique unwrapping) or has no area.
 */
export function ringWinding(ring: readonly Position[]): number {
  let previous = ring[0][0], area = 0
  const first = previous
  for (let i = 1; i < ring.length; i++) {
    let longitude = ring[i][0]
    while (longitude - previous > 180) longitude -= 360
    while (longitude - previous < -180) longitude += 360
    area += previous * ring[i][1] - longitude * ring[i - 1][1]
    previous = longitude
  }
  if (Math.abs(previous - first) > 1e-8 || Math.abs(area) < 1e-12) throw new Error('Ambiguous polygon winding')
  return Math.sign(area)
}

/** Copy of a GeoJSON (counterclockwise exterior) polygon with rings wound for d3-geo's
 * spherical convention: exteriors clockwise, holes counterclockwise. Inputs are not mutated.
 */
export function rewindForD3<G extends Polygon | MultiPolygon>(geometry: G): G {
  const polygon = (rings: Position[][]) => rings.map((ring, index) => {
    const desired = index === 0 ? -1 : 1
    return ringWinding(ring) === desired ? ring.map(point => [...point]) : ring.slice().reverse().map(point => [...point])
  })
  return (geometry.type === 'Polygon'
    ? {type: 'Polygon', coordinates: polygon(geometry.coordinates)}
    : {type: 'MultiPolygon', coordinates: geometry.coordinates.map(polygon)}) as G
}
