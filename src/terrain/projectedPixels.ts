import {coreProjectionIds} from '../core/projectionIds'
import type {GeoProjection} from 'd3-geo'
import {invertPoint, visiblePointProjector, wrapLongitude} from '../core/projection'
import type {Camera, LonLat, Pixel, ProjectionId, Viewport} from '../core/types'
import {projectedRowPlan, REJECTED, type RowPlan} from './projectedRows'
import {builtInViewCamera} from '../core/builtInViews'

/** How a raster finds the point under each pixel (0.40). 'exact' (the default) is `projection.invert` to the bit; 'fast'
 * takes the approximate row inverse (`ProjectedRow.run`) inside each row's fast span, within 10⁻⁹° of 'exact' and
 * 10⁻⁸ px once projected back (docs/guides/terrain.md#pixel-inverse). The outline's margins keep `invertPoint` either
 * way, and maps without a row plan (or cut into lobes) are exact. */
export type PixelInverse = 'exact' | 'fast'
interface RasterView {camera?:Camera; viewport: Viewport; width: number; height: number; inverse?: PixelInverse}
type PixelVisitor = (offset: number, point: LonLat) => void

/** One projection lookup per output pixel, shared by all raster painters. */
// The last plan per projection, so that a raster painted in slices of a few rows (renderElevationPaletteSliced) plans
// once rather than once per slice.
const plans = new WeakMap<GeoProjection, {kind: ProjectionId; longitude: number; latitude: number; zoom: number; width: number; height: number; plan: RowPlan | undefined}>()
function rowPlan(projection: GeoProjection, kind: ProjectionId, camera: Camera, viewport: Viewport) {
  const last = plans.get(projection)
  if (last && last.kind === kind && Object.is(last.longitude, camera.longitude) && Object.is(last.latitude, camera.latitude) && Object.is(last.zoom, camera.zoom) &&
    last.width === viewport.width && last.height === viewport.height) return last.plan
  const plan = projectedRowPlan(projection, kind, camera, viewport)
  plans.set(projection, {kind, longitude: camera.longitude, latitude: camera.latitude, zoom: camera.zoom, width: viewport.width, height: viewport.height, plan})
  return plan
}

function scan(projection: GeoProjection, kind: ProjectionId, frame: RasterView, visit: PixelVisitor, builtIn=false, from=0, to=frame.height) {
  const visible = visiblePointProjector(projection)
  // Built-in views (createProjection) of the five core maps: per row, what lies outside the map's outline is skipped
  // and what lies well inside it takes the row-wise inverse, bit-identical to projection.invert (projectedRows). The
  // edges keep the full clip and round-trip test of invertPoint. The library's own painters (`builtIn`) pass the
  // camera they made the projection with; 0.30: any other caller (a page's own cache, no camera, the sliced paint)
  // takes it when the projection was recorded as made by createProjection and is unchanged (projections/builtInViews).
  const camera = builtIn && frame.camera ? frame.camera : builtInViewCamera(projection, kind, frame.viewport)
  const plan = camera ? rowPlan(projection, kind, camera, frame.viewport) : undefined
  const rowPoint: LonLat = [0, 0], mirrorPoint: LonLat = [0, 0]
  // A pixel's mirror image about the central meridian shares its trigonometry (ProjectedRow.invertPair): the left half
  // of a row inverts both and keeps the right's result until the scan reaches it, so the visit order is unchanged.
  // `stamp` marks which kept results belong to the current row. 20 bytes per column.
  const W = frame.width, VW = frame.viewport.width
  let kept: Float64Array | undefined, stamp: Int32Array | undefined
  const pixel: Pixel = [0,0]
  // 0.40: the approximate inverse writes a row's fast span here in one call.
  const fast = frame.inverse === 'fast'
  let run: Float64Array | undefined
  for (let y = Math.max(0, from); y < Math.min(to, frame.height); y++) {
    pixel[1] = (y + .5) * frame.viewport.height / frame.height
    if (plan && (pixel[1] < plan.top || pixel[1] > plan.bottom)) continue
    const span = plan?.row(pixel[1])
    const pair = span?.pair, mark = y + 1
    if (pair && !kept) { kept = new Float64Array(2 * W); stamp = new Int32Array(W) }
    // The columns whose centres lie strictly inside the fast span, as the test below would find them. A row whose `run`
    // repeats `invert` to the bit (0.40, `RowSpan.runExact`) takes it in the exact mode too.
    let runFrom = W, runTo = -1
    if (span?.run && span.invert && (fast || span.runExact)) {
      let a = Math.max(0, Math.floor(span.fastLo * W / VW - .5)), b = Math.min(W - 1, Math.ceil(span.fastHi * W / VW - .5))
      while (a < W && !((a + .5) * VW / W > span.fastLo)) a++
      while (a > 0 && (a - .5) * VW / W > span.fastLo) a--
      while (b >= 0 && !((b + .5) * VW / W < span.fastHi)) b--
      while (b < W - 1 && (b + 1.5) * VW / W < span.fastHi) b++
      if (a <= b) {
        if (!run) run = new Float64Array(2 * W)
        span.run(a, b - a + 1, VW, W, run)
        runFrom = a; runTo = b
      }
    }
    for (let x = 0; x < W; x++) {
      if (x === runFrom) {
        for (; x <= runTo; x++) {
          const j = 2 * (x - runFrom)
          rowPoint[0] = run![j]; rowPoint[1] = run![j + 1]
          if (Number.isFinite(rowPoint[0]) && Math.abs(rowPoint[1]) < 89.99) {
            rowPoint[0] = wrapLongitude(rowPoint[0])
            visit((y * W + x) * 4, rowPoint)
            continue
          }
          pixel[0] = (x + .5) * VW / W
          const point = invertPoint(projection, kind, pixel, visible)
          if (point) visit((y * W + x) * 4, point)
        }
        x = runTo
        continue
      }
      pixel[0] = (x + .5) * frame.viewport.width / W
      if (span) {
        if (pixel[0] < span.skipLo || pixel[0] > span.skipHi) continue
        if (pixel[0] > span.fastLo && pixel[0] < span.fastHi) {
          if (span.invert) {
            // The visitor borrows the point for this call only, as with the cached lookup.
            const m = W - 1 - x
            if (pair && stamp![x] === mark) {
              rowPoint[0] = kept![2 * x]; rowPoint[1] = kept![2 * x + 1]
            } else {
              const mx = (m + .5) * frame.viewport.width / W
              if (pair && m > x && mx > span.fastLo && mx < span.fastHi) {
                if (pair(pixel[0], mx, rowPoint, mirrorPoint)) {
                  kept![2 * m] = mirrorPoint[0]; kept![2 * m + 1] = mirrorPoint[1]; stamp![m] = mark
                }
              } else span.invert(pixel[0], rowPoint)
            }
            if (Number.isFinite(rowPoint[0]) && Math.abs(rowPoint[1]) < 89.99) {
              rowPoint[0] = wrapLongitude(rowPoint[0])
              visit((y * W + x) * 4, rowPoint)
              continue
            }
            // 0.33: a pixel the plan knows invertPoint rejects (between the lobes of an interrupted map).
            if (rowPoint[1] === REJECTED) continue
          } else {
            const p = projection.invert!(pixel)
            if (p && Number.isFinite(p[0]) && Math.abs(p[1]) < 89.99) {
              p[0] = wrapLongitude(p[0])
              visit((y * W + x) * 4, p)
              continue
            }
          }
        }
      }
      const point = invertPoint(projection, kind, pixel, visible)
      if (point) visit((y * W + x) * 4, point)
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
    const viewKey = JSON.stringify([key, kind, frame.width, frame.height, frame.viewport.width, frame.viewport.height, frame.inverse ?? 'exact'])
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
