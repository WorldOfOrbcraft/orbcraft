import { geoGraticule10, geoPath, type GeoPermissibleObjects, type GeoProjection } from 'd3-geo'
import type { Viewport as MapViewport } from '../core/types'
import { mapDisplayDetail } from '../geometry/mapDisplayDetail'
import type { viewGeometry } from '../overlays/viewGeometry'

export interface MapShape {
  geometry: GeoPermissibleObjects
  fill?: string
  fillOpacity?: number
  stroke: string
  width: number
  opacity?: number
  dash?: number[]
  label?: string
}

// 0.47.0: made on the first paint that draws it, not at load (d3 is external: a bundler keeps a call it cannot see into).
let graticule: ReturnType<typeof geoGraticule10> | undefined
const projectionPath = () => Object.assign(new Path2D(), { beginPath() {} })
export interface VectorHit { path: Path2D; index: number }

/** Use immutable projection snapshots. Call clear() after changing a projection in place. */
export class MapGeometryPathCache {
  private projection?: GeoProjection
  private paths = new WeakMap<GeoPermissibleObjects, Path2D>()

  clear() {
    this.projection = undefined
    this.paths = new WeakMap()
  }

  forProjection(projection: GeoProjection) {
    if (projection !== this.projection) {
      this.paths = new WeakMap()
      this.projection = projection
    }
    return this.paths
  }
}
const sphere = {type:'Sphere'} as const
/** The path that stands, in every cache, for a geometry of which a view draws nothing. Nothing is drawn into it. */
let nothing: Path2D | undefined

export interface PaintMapGeometryOptions {
  /**
   * `viewGeometry` from `/overlays`, passed in so that a page that does not use it does not
   * load it. When given, each shape's geometry (after the preview detail) is handed to d3 as
   * `view(projection)` gives it: without what the view does not show, with the same path. A
   * shape of which nothing is drawn is not painted and leaves no hit; the hits keep the indices
   * of `shapes`. The sphere and the graticule are drawn as they are. Pass it on every paint that
   * shares a `MapGeometryPathCache`, or on none: the cache keeps what was drawn of a geometry.
   */
  view?: typeof viewGeometry
}

/** Identical geographic projection in the worker and the Canvas fallback. */
export function paintMapGeometry(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  shapes: readonly MapShape[], projection: GeoProjection, size: MapViewport, ratio: number,
  previewZoom: number | null, style: {ocean?: string; outline?: string; grid?: string; gridOpacity?: number; gridWidth?: number},
  cache?: MapGeometryPathCache, options: PaintMapGeometryOptions = {}) {
  const started = performance.now()
  const canvas = context.canvas
  const width = Math.round(size.width * ratio), height = Math.round(size.height * ratio)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, size.width, size.height)
  const path = geoPath(projection)
  const paths = cache?.forProjection(projection)
  let reusedPaths = 0, projectedPaths = 0, culledPaths = 0
  let shown: ((geometry: GeoPermissibleObjects) => GeoPermissibleObjects | null) | undefined
  function getPath(geometry: GeoPermissibleObjects, viewed = false) {
    const cached = paths?.get(geometry)
    if (cached) { reusedPaths++; return cached }
    let drawn: GeoPermissibleObjects | null = geometry
    if (viewed && options.view) {
      shown ??= options.view(projection) as unknown as (geometry: GeoPermissibleObjects) => GeoPermissibleObjects | null
      drawn = shown(geometry)
    }
    if (drawn === null) {
      culledPaths++
      nothing ??= projectionPath()
      paths?.set(geometry, nothing)
      return nothing
    }
    const shape = projectionPath()
    path.context(shape)(drawn)
    paths?.set(geometry, shape)
    projectedPaths++
    return shape
  }
  const outline = getPath(sphere)
  if (style.ocean) { context.fillStyle = style.ocean; context.fill(outline) }
  if (style.outline) { context.strokeStyle = style.outline; context.lineWidth = 1; context.stroke(outline) }
  if (style.grid) {
    const grid = getPath(graticule ??= geoGraticule10())
    context.strokeStyle = style.grid; context.globalAlpha = style.gridOpacity ?? 1; context.lineWidth = style.gridWidth ?? .5; context.stroke(grid)
  }
  const gridMs = performance.now() - started
  const hits: VectorHit[] = []
  let geometryMs = 0, drawingMs = 0
  for (let index = 0; index < shapes.length; index++) {
    const shape = shapes[index]
    const geometry = previewZoom === null ? shape.geometry : mapDisplayDetail(shape.geometry, previewZoom + (shape.fill ? 1 : 0))
    const begin = performance.now()
    const outline = getPath(geometry, true)
    const draw = performance.now()
    geometryMs += draw - begin
    if (nothing && outline === nothing) continue
    if (shape.fill) {
      context.fillStyle = shape.fill; context.globalAlpha = shape.fillOpacity ?? 1; context.fill(outline)
    }
    if (shape.width > 0) {
      context.strokeStyle = shape.stroke; context.lineWidth = shape.width; context.globalAlpha = shape.opacity ?? 1
      context.setLineDash(shape.dash ?? []); context.stroke(outline)
    }
    if (shape.label) hits.push({ path: outline, index })
    drawingMs += performance.now() - draw
  }
  context.setLineDash([]); context.globalAlpha = 1
  return { hits, gridMs, geometryMs, drawingMs, shapeMs: performance.now() - started - gridMs, reusedPaths, projectedPaths, culledPaths }
}
