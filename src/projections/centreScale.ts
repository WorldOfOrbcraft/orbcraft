// The scale at the middle of a map (`ProjectionDefinition.centreScale`), measured on its d3 projection, for a definition
// made outside the catalogue: matchZoom measured it so at each call until 0.15.6, and reads it from the definition since.
import type {GeoProjection} from 'd3-geo'
import {RAD} from '../core/angles'

function measure(create: () => GeoProjection, latitude: number): number {
  const phi = Math.max(-89.99, Math.min(89.99, latitude)), h = 1e-4
  const projection = create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0])
  const east = projection([h, phi])!, west = projection([-h, phi])!, north = projection([0, phi + h])!, south = projection([0, phi - h])!
  const area = Math.abs((east[0] - west[0]) * (north[1] - south[1]) - (east[1] - west[1]) * (north[0] - south[0])) / (4 * h * h * RAD * RAD)
  return Math.sqrt(area / Math.cos(phi * RAD))
}
/**
 * The `centreScale` of a definition, measured on its d3 projection as matchZoom measured it until 0.15.6 (the root of
 * the area a square of a ten-thousandth of a degree round the point covers at scale 1 over the area it maps, by
 * central differences: good to about 10⁻¹⁰): for `camera: 'rotate'` the number at [0, 0], for `camera: 'longitude'` a
 * function that measures it at the camera's latitude on each call. Added in 0.15.6.
 */
export function measureCentreScale(create: () => GeoProjection, camera: 'rotate' | 'longitude'): number | ((latitude: number) => number) {
  return camera === 'rotate' ? measure(create, 0) : latitude => measure(create, latitude)
}
