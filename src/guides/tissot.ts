import type {GeoProjection} from 'd3-geo'
import type {LonLat} from '../core/types'
import {geodesicCircle} from '../geodesy/sphere'
import {distortion, type Distortion} from './distortion'

/**
 * Tissot's indicatrices at the given positions: small circles on the sphere (radius in degrees of arc, default 2.5)
 * as GeoJSON polygons that the projection itself turns into its ellipses when drawn, each carrying the local
 * distortion there (null where the projection does not show the centre).
 */
export function tissotIndicatrices(projection:GeoProjection, centers:readonly LonLat[], options:{radius?:number; steps?:number} = {}):
  GeoJSON.Feature<GeoJSON.Polygon, {center:LonLat; distortion:Distortion|null}>[] {
  const radius = options.radius ?? 2.5
  return centers.map(center => ({type: 'Feature', properties: {center: [center[0], center[1]], distortion: distortion(projection, center)},
    geometry: geodesicCircle(center, radius, 180 / Math.PI, {steps: options.steps ?? 48})}))
}
