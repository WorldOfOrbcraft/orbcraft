import type {GeoProjection} from 'd3-geo'
import type {LonLat} from '../core/types'
import {localFrame} from './distortion'
import type {TriaxialEllipsoid} from './triaxial'

/** A scale bar for one place on a map: the distance it stands for and its length on screen. */
export interface ScaleBar {
  /** A round distance in metres (1, 2 or 5 times a power of ten). */
  metres:number
  /** Its length in pixels on the map at the position, in the given direction. */
  pixels:number
  /** Metres on the ground for one pixel in that direction at the position. */
  metresPerPixel:number
  /** Whether the scale is the same in every direction there (within 0.1%): otherwise the bar holds for its direction only. */
  isotropic:boolean
}
/**
 * A scale bar that holds at the given position, from the projection's local scale there (so a Mercator map at 60°
 * gives half the distance per pixel of the equator). planetRadius is in metres; the map is taken to be of a sphere
 * of that radius. The bar is the longest round distance no longer than maxPixels (default 120). Null where the
 * projection does not show the position.
 *
 * In place of the radius a triaxial ellipsoid (`triaxialEllipsoid`) may be given: the map is then taken to be of
 * that body in its coordinates, and the bar measures the ground along the parallel (`east`) or the meridian (`north`)
 * at the position, to first order as on a sphere.
 */
export function scaleBar(projection:GeoProjection, at:LonLat, planetRadius:number|TriaxialEllipsoid,
  options:{maxPixels?:number; direction?:'east'|'north'} = {}):ScaleBar|null {
  const body = typeof planetRadius === 'object' ? planetRadius : null
  if (!body && !((planetRadius as number) > 0)) throw new RangeError('The planet radius must be a positive number of metres')
  const frame = localFrame(projection, at)
  if (!frame) return null
  let metresPerPixel:number, isotropic:boolean
  if (body) {
    const ground = body.pixelScale(at, frame)
    metresPerPixel = options.direction === 'north' ? ground.north : ground.east
    isotropic = ground.isotropic
  } else {
    const east = Math.hypot(...frame.east), north = Math.hypot(...frame.north)
    const across = options.direction === 'north' ? north : east
    const cos = (frame.east[0] * frame.north[0] + frame.east[1] * frame.north[1]) / (east * north)
    metresPerPixel = (planetRadius as number) / across
    isotropic = Math.abs(east / north - 1) < 1e-3 && Math.abs(cos) < 1e-3
  }
  const maxPixels = options.maxPixels ?? 120
  const most = maxPixels * metresPerPixel, power = Math.pow(10, Math.floor(Math.log10(most)))
  const metres = [5, 2, 1].map(m => m * power).find(m => m <= most) ?? power
  return {metres, pixels: metres / metresPerPixel, metresPerPixel, isotropic}
}
