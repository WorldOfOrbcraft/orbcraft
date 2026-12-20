// The transverse aspect of a normal map, as d3-geo makes transverse Mercator (0.49: Cassini and the transverse
// cylindrical equal-area map). The raw projection is the normal map's transposed, x = y(φ) and y = −x(λ), on the sphere
// turned a quarter turn about the middle of the map: `rotate` adds 90° to the third angle it is given and takes it off
// the one it reports, and `center` swaps its axes. d3's cut along the turned antimeridian and its outline of the
// sphere are then the map's edges, and a camera's `rotate([−λ, −φ])` puts the camera point on the central meridian.
import {geoProjection, type GeoProjection, type GeoRawProjection} from 'd3-geo'

type Rotate = {(): [number, number, number]; (angles: [number, number] | [number, number, number]): GeoProjection}
type Center = {(): [number, number]; (point: [number, number]): GeoProjection}

/** A d3 projection of `raw` (the transposed normal map) in the transverse aspect. */
export function transverseProjection(raw: GeoRawProjection): GeoProjection {
  const m = geoProjection(raw), rotate = m.rotate.bind(m) as Rotate, center = m.center.bind(m) as Center
  m.center = ((c?: [number, number]) => {
    if (!c) { const [x, y] = center(); return [y, -x] }
    return center([-c[1], c[0]])
  }) as GeoProjection['center']
  m.rotate = ((r?: readonly number[]) => {
    if (!r) { const [a, b, g] = rotate(); return [a, b, g - 90] }
    return rotate([r[0], r[1], r.length > 2 ? r[2] + 90 : 90])
  }) as GeoProjection['rotate']
  return rotate([0, 0, 90])
}
