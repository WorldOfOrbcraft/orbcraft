import {geoPath, type GeoProjection, type GeoPermissibleObjects} from 'd3-geo'
import type {LonLat, Viewport} from '../core/types'
import {png} from '../production/png'
import {MapRasterSurface, type RasterPoint} from './mapRasterSurface'
import {paintMapLabels, type RasterLabel} from './mapRasterText'

/**
 * D3 supplies the same clipped, adaptively sampled paths used by the vector exports.
 * A new move starts a separate subpath, including at a seam or horizon.
 */
export async function rasterMap(
  {width, height}: Viewport, projection: GeoProjection, grid: GeoJSON.FeatureCollection,
  routes: readonly {points: LonLat[]}[], points: readonly {pixel: RasterPoint}[], labels: readonly RasterLabel[],
) {
  const surface = new MapRasterSurface(width, height, [241, 245, 249])
  let subpaths: RasterPoint[][] = []
  const path = geoPath(projection, {
    beginPath() {subpaths = []},
    moveTo(x, y) {subpaths.push([[x, y]])},
    lineTo(x, y) {subpaths[subpaths.length - 1].push([x, y])},
    closePath() {},
    arc() {throw Error('Map raster path expects lines and rings')},
  })
  function project(geometry: GeoPermissibleObjects) {
    subpaths = []
    path(geometry)
    return subpaths
  }
  const white = [255, 255, 255] as const
  const outline = project({type: 'Sphere'})
  surface.fill(outline)
  surface.paint(white)
  for (const ring of outline) surface.stroke(ring, .5, true, false)
  surface.paint([148, 163, 184])

  for (const line of project(grid)) surface.stroke(line, .4, false, false)
  surface.paint([203, 213, 225])
  for (const route of routes) {
    for (const line of project({type: 'LineString', coordinates: route.points})) surface.stroke(line, .875, false, true)
  }
  surface.paint([29, 78, 216])

  for (const {pixel: [x, y]} of points) {
    surface.circle(x, y, 4.125)
    surface.paint(white)
    surface.circle(x, y, 2.875)
    surface.paint([180, 83, 9])
  }
  const metadata = await paintMapLabels(surface, labels)
  return {bytes: png(width, height, surface.pixels), ...metadata}
}
