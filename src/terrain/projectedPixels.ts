import {coreProjectionIds} from '../core/projectionIds'
import type {GeoProjection} from 'd3-geo'
import {createProjection, invertPoint, visiblePointProjector, wrapLongitude} from '../core/projection'
import type {Camera, LonLat, Pixel, ProjectionId, Viewport} from '../core/types'
import {projectedRows} from './projectedRows'

interface RasterView {camera?:Camera; viewport: Viewport; width: number; height: number}
type PixelVisitor = (offset: number, point: LonLat) => void

/** One projection lookup per output pixel, shared by all raster painters. */
function scan(projection: GeoProjection, kind: ProjectionId, frame: RasterView, visit: PixelVisitor, builtIn=false, from=0, to=frame.height) {
  const visible = visiblePointProjector(projection)
  // On these maps an unrotated parallel is a horizontal line with
  // longitude linear in x. Establish its extent once per row, independent
  // of camera rotation. Keep the full clip/round-trip test at the edges.
  const rowMap = builtIn && frame.camera && projection.scale()<1e6 &&
    (kind==='natural-earth'||kind==='equal-earth'||kind==='equirectangular')
    ? createProjection(kind,{longitude:0,latitude:0,zoom:frame.camera.zoom},frame.viewport) : undefined
  const centre=frame.viewport.width/2
  // Interior pixels of these maps: the Newton solve once per row, bit-identical to projection.invert (projectedRows).
  const rows = rowMap && frame.camera ? projectedRows(projection, kind, frame.camera) : undefined
  const probeX = (Math.floor(frame.width / 2) + .5) * frame.viewport.width / frame.width
  const rowPoint: LonLat = [0, 0]
  const pixel: Pixel = [0,0]
  // Outside the outline of the whole map nothing can pass invertPoint: every visible point projects inside it, and
  // the round trip must land within 0.1 px. Rows more than 1 px above or below the pole lines and pixels more than
  // 2 px beyond the outline at their row are skipped (the outline's slope stays below 2 px per px on these maps).
  let top = Number.NEGATIVE_INFINITY, bottom = Number.POSITIVE_INFINITY
  if (rowMap) {
    const north = rowMap([0, 90]), south = rowMap([0, -90])
    if (north && south && Number.isFinite(north[1]) && Number.isFinite(south[1])) {
      top = Math.min(north[1], south[1]) - 1; bottom = Math.max(north[1], south[1]) + 1
    }
  }
  for (let y = Math.max(0, from); y < Math.min(to, frame.height); y++) {
    pixel[1] = (y + .5) * frame.viewport.height / frame.height
    if (pixel[1] < top || pixel[1] > bottom) continue
    let interior=0
    if(rowMap?.invert){
      const middle=rowMap.invert([centre,pixel[1]])
      if(middle && Math.abs(middle[1])<89.99){
        const edge=rowMap([180,middle[1]])
        if(edge && Math.abs(edge[1]-pixel[1])<1e-6) interior=edge[0]-centre-.5
      }
    }
    const row = interior > 0 && rows ? rows(pixel[1], probeX) : undefined
    const beyond = interior > 0 ? interior + 2.5 : Number.POSITIVE_INFINITY
    for (let x = 0; x < frame.width; x++) {
      pixel[0] = (x + .5) * frame.viewport.width / frame.width
      if (Math.abs(pixel[0]-centre) > beyond) continue
      if(row && Math.abs(pixel[0]-centre)<interior){
        // The visitor borrows the point for this call only, as with the cached lookup.
        row.invert(pixel[0], rowPoint)
        if(Number.isFinite(rowPoint[0]) && Math.abs(rowPoint[1])<89.99){
          rowPoint[0]=wrapLongitude(rowPoint[0])
          visit((y*frame.width+x)*4,rowPoint)
          continue
        }
      } else if(Math.abs(pixel[0]-centre)<interior){
        const p=projection.invert!(pixel)
        if(p && Number.isFinite(p[0]) && Math.abs(p[1])<89.99){
          p[0]=wrapLongitude(p[0])
          visit((y*frame.width+x)*4,p)
          continue
        }
      }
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
      return scan(projection, kind, frame, visit,this===repeatedView)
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
    if (length * Float64Array.BYTES_PER_ELEMENT > this.maxBytes) return scan(projection, kind, frame, visit,this===repeatedView)
    const coordinates = new Float64Array(length).fill(NaN)
    scan(projection, kind, frame, (offset, point) => {
      coordinates[offset / 2] = point[0]; coordinates[offset / 2 + 1] = point[1]
      visit(offset,point)
    },this===repeatedView)
    this.coordinates = coordinates
  }
}

// Share one bounded lookup only for built-in views created by the terrain
// painters. Custom projections may have mutable clipping outside the camera.
let repeatedView: RasterProjectionCache | undefined
export function defaultRasterCache(kind: ProjectionId) {
  if (!(coreProjectionIds as readonly string[]).includes(kind)) return undefined
  return repeatedView ??= new RasterProjectionCache()
}

export function visitProjectedPixels(projection: GeoProjection, kind: ProjectionId, frame: RasterView,
  visit: PixelVisitor, cache?: RasterProjectionCache, key?: string) {
  if (cache && key !== undefined) cache.visit(key, projection, kind, frame, visit)
  else scan(projection, kind, frame, visit)
}

/** `visitProjectedPixels` over the rows `from` (inclusive) to `to` (exclusive) only, without a cache (0.25.0): the
 * pieces of a raster painted in time slices (`renderElevationPaletteSliced`). */
export function visitProjectedRows(projection: GeoProjection, kind: ProjectionId, frame: RasterView, from: number, to: number, visit: PixelVisitor) {
  scan(projection, kind, frame, visit, false, from, to)
}
