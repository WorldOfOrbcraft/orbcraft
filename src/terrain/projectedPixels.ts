import {coreProjectionIds} from '../core/projectionIds'
import type {GeoProjection} from 'd3-geo'
import {invertPoint, visiblePointProjector, wrapLongitude} from '../core/projection'
import type {Camera, LonLat, Pixel, ProjectionId, Viewport} from '../core/types'
import {projectedRowPlan, REJECTED, type RowPlan, type RowRun, type RowState} from './projectedRows'
import {builtInViewCamera} from '../core/builtInViews'
import {nodeEnvWritten} from '../core/projectionRegistry'

/**
 * A row inverse a raster scan can take instead of `projection.invert` inside each row's fast span (0.41). The library's
 * own is `fastInverse` (terrain/fastInverse); a host may wrap it or write its own.
 */
export interface PixelInverseMethod {
  /** Part of the raster cache's key (`RasterProjectionCache`): two methods with one name must give the same points. */
  readonly name: string
  /** Writes the inverse of `count` pixels of a built-in map's row (`RowState`, live for this call) whose centres lie at
   * (first + i + .5) · width / columns into `out` as longitude, latitude pairs (degrees). A latitude that is not finite
   * or not short of the poles (|φ| < 89.99°) leaves that pixel to `invertPoint`. Returns false to leave the whole row to
   * the exact inverse. */
  row(state: RowState, first: number, count: number, width: number, columns: number, out: Float64Array): boolean
  /** Rows for a projection without a built-in row plan, or undefined (called once per scan). */
  plan?(projection: GeoProjection, kind: ProjectionId, camera: Camera | undefined, viewport: Viewport): CustomRowPlan | undefined
}
/** A host's rows for its own projection (0.41, `registerRowInverse`): for the pixel row whose centre lies at viewport
 * y, the pixel centres strictly between `from` and `to` (viewport x) take `run`; undefined leaves the row exact.
 * 0.50: a row may also name `skipLo`/`skipHi` and the plan `top`/`bottom` (viewport units): pixel centres left of
 * `skipLo` or right of `skipHi`, and rows whose centre lies above `top` or below `bottom`, are outside the map and are
 * skipped without `invertPoint`. Only a host that knows its outline names them; the pixels must be ones `invertPoint`
 * rejects, so the image is the same. */
export interface CustomRowPlan {
  row(y: number): {readonly from: number; readonly to: number; readonly run: RowRun; readonly skipLo?: number; readonly skipHi?: number} | undefined
  readonly top?: number
  readonly bottom?: number
}
export type {RowRun, RowState}

/** How a raster finds the point under each pixel (0.40). 'exact' (the default) is `projection.invert` to the bit. A
 * `PixelInverseMethod` (0.41: `fastInverse`, terrain/fastInverse) takes its row inverse inside each row's fast span;
 * 'fast' takes the method named by `registerFastInverse`, and paints exactly until one is (0.40 'fast' carried its
 * code in every bundle). The outline's margins keep `invertPoint` either way (docs/guides/terrain.md#pixel-inverse). */
export type PixelInverse = 'exact' | 'fast' | PixelInverseMethod

let fastMethod: PixelInverseMethod | undefined, unregistered = true
/** Makes `inverse: 'fast'` take `method` from the next scan on (0.41): `registerFastInverse(fastInverse)` once, with
 * `fastInverse` imported from `@dajiaohuang/orbcraft/terrain/fast-inverse` (0.42; `./terrain` until 0.41), keeps the
 * 0.40 frames that ask for 'fast' fast. `registerFastInverse(undefined)` takes it away again; 0.48: so does the
 * returned function, which puts back the method this call replaced (while no later call has replaced this one). */
export function registerFastInverse(method: PixelInverseMethod | undefined): () => void {
  const before = fastMethod
  fastMethod = method
  return () => { if (fastMethod === method) fastMethod = before }
}
function inverseMethod(inverse: PixelInverse | undefined): PixelInverseMethod | undefined {
  if (inverse !== 'fast') return inverse === 'exact' ? undefined : inverse
  if (!fastMethod && unregistered && (typeof process !== 'undefined' || /* @__PURE__ */ nodeEnvWritten()) && process.env.NODE_ENV !== 'production') {
    unregistered = false
    console.warn("inverse: 'fast' paints exactly until registerFastInverse(fastInverse) (orbcraft 0.41)")
  }
  return fastMethod
}
const inverseKey = (inverse: PixelInverse | undefined) => typeof inverse === 'object' ? 'method:' + inverse.name : inverse ?? 'exact'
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
  // 0.41: the frame's row inverse, and a host's rows for a projection without a built-in plan.
  const method = inverseMethod(frame.inverse)
  const custom = !plan && method?.plan ? method.plan(projection, kind, camera, frame.viewport) : undefined
  const rowPoint: LonLat = [0, 0], mirrorPoint: LonLat = [0, 0]
  // A pixel's mirror image about the central meridian shares its trigonometry (ProjectedRow.invertPair): the left half
  // of a row inverts both and keeps the right's result until the scan reaches it, so the visit order is unchanged.
  // `stamp` marks which kept results belong to the current row. 20 bytes per column.
  const W = frame.width, VW = frame.viewport.width
  let kept: Float64Array | undefined, stamp: Int32Array | undefined
  const pixel: Pixel = [0,0]
  // 0.40: a row inverse writes a row's fast span here in one call.
  let run: Float64Array | undefined
  for (let y = Math.max(0, from); y < Math.min(to, frame.height); y++) {
    pixel[1] = (y + .5) * frame.viewport.height / frame.height
    if (plan && (pixel[1] < plan.top || pixel[1] > plan.bottom)) continue
    // 0.50: a host plan's rows wholly outside its map.
    if (custom && (pixel[1] < (custom.top ?? -Infinity) || pixel[1] > (custom.bottom ?? Infinity))) continue
    const span = plan?.row(pixel[1])
    const pair = span?.pair, mark = y + 1
    if (pair && !kept) { kept = new Float64Array(2 * W); stamp = new Int32Array(W) }
    // The columns whose centres lie strictly inside the fast span, as the test below would find them (each test is
    // monotone in the column; the guesses start a column outside), for the row's exact run (0.40, `exactRun`, in either
    // mode), the frame's row inverse or a host's row (0.41).
    let runFrom = W, runTo = -1
    const hostRow = custom?.row(pixel[1]), row = span?.row
    const lo = hostRow ? hostRow.from : span?.fastLo ?? 0, hi = hostRow ? hostRow.to : span?.fastHi ?? 0
    const hostSkipLo = hostRow?.skipLo ?? -Infinity, hostSkipHi = hostRow?.skipHi ?? Infinity
    if (hostRow || row && (row.exactRun || method)) {
      let a = Math.max(0, Math.floor(lo * W / VW - 1.5)), b = Math.min(W - 1, Math.ceil(hi * W / VW + .5))
      while (a < W && !((a + .5) * VW / W > lo)) a++
      while (b >= 0 && !((b + .5) * VW / W < hi)) b--
      if (a <= b) {
        run ??= new Float64Array(2 * W)
        if (hostRow) hostRow.run(a, b - a + 1, VW, W, run)
        else if (row!.exactRun) row!.exactRun(a, b - a + 1, VW, W, run)
        else if (!method!.row(row!.state, a, b - a + 1, VW, W, run)) b = -1
        if (a <= b) { runFrom = a; runTo = b }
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
          // 0.41: a pixel between the lobes of an interrupted map that the plan knows invertPoint rejects.
          if (rowPoint[1] === REJECTED && !hostRow) continue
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
      // 0.50: outside a host row's map.
      if (pixel[0] < hostSkipLo || pixel[0] > hostSkipHi) continue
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
    const viewKey = JSON.stringify([key, kind, frame.width, frame.height, frame.viewport.width, frame.viewport.height, inverseKey(frame.inverse)])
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
