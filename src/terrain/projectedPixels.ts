import type {GeoProjection} from 'd3-geo'
import {invertPoint, visiblePointProjector} from '../core/projection'
import type {LonLat, Pixel, ProjectionId, Viewport} from '../core/types'

interface RasterView {viewport: Viewport; width: number; height: number}
type PixelVisitor = (offset: number, point: LonLat) => void

/** One projection lookup per output pixel, shared by all raster painters. */
function scan(projection: GeoProjection, kind: ProjectionId, frame: RasterView, visit: PixelVisitor) {
  const visible = visiblePointProjector(projection)
  const pixel: Pixel = [0,0]
  for (let y = 0; y < frame.height; y++) {
    pixel[1] = (y + .5) * frame.viewport.height / frame.height
    for (let x = 0; x < frame.width; x++) {
      pixel[0] = (x + .5) * frame.viewport.width / frame.width
      const point = invertPoint(projection, kind, pixel, visible)
      if (point) visit((y * frame.width + x) * 4, point)
    }
  }
}

/** Retain a single pixel-to-geographic lookup table once a view repeats.
 * A key must change with every projection parameter, including custom clipping.
 * Raster dimensions and viewport size are included automatically.
 */
export class RasterProjectionCache {
  private key?: string
  private coordinates?: Float64Array
  constructor(readonly maxBytes = 16 * 1024 * 1024) {}

  get retainedBytes() {return this.coordinates?.byteLength ?? 0}
  clear() {this.key = undefined; this.coordinates = undefined}

  visit(key: string, projection: GeoProjection, kind: ProjectionId, frame: RasterView, visit: PixelVisitor) {
    const viewKey = JSON.stringify([key, kind, frame.width, frame.height, frame.viewport.width, frame.viewport.height])
    if (viewKey !== this.key) {
      this.key = viewKey
      this.coordinates = undefined
      return scan(projection, kind, frame, visit)
    }
    if (this.coordinates) {
      const coordinates = this.coordinates, point: LonLat = [0,0]
      for (let i = 0; i < coordinates.length; i += 2) {
        if (Number.isNaN(coordinates[i])) continue
        point[0] = coordinates[i]; point[1] = coordinates[i+1]
        visit(i*2,point)
      }
      return
    }
    const length = frame.width * frame.height * 2
    if (length * Float64Array.BYTES_PER_ELEMENT > this.maxBytes) return scan(projection, kind, frame, visit)
    const coordinates = new Float64Array(length).fill(NaN)
    scan(projection, kind, frame, (offset, point) => {
      coordinates[offset / 2] = point[0]; coordinates[offset / 2 + 1] = point[1]
      visit(offset,point)
    })
    this.coordinates = coordinates
  }
}

export function visitProjectedPixels(projection: GeoProjection, kind: ProjectionId, frame: RasterView,
  visit: PixelVisitor, cache?: RasterProjectionCache, key?: string) {
  if (cache && key !== undefined) cache.visit(key, projection, kind, frame, visit)
  else scan(projection, kind, frame, visit)
}
