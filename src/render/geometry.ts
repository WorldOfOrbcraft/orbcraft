import { geoGraticule10, geoPath, type GeoPermissibleObjects, type GeoProjection } from 'd3-geo'
import type { Viewport as MapViewport } from '../core/types'
import { mapDisplayDetail } from '../geometry/mapDisplayDetail'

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

const graticule = geoGraticule10()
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

/** Identical geographic projection in the worker and the Canvas fallback. */
export function paintMapGeometry(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  shapes: readonly MapShape[], projection: GeoProjection, size: MapViewport, ratio: number,
  previewZoom: number | null, style: {ocean?: string; outline?: string; grid?: string; gridOpacity?: number; gridWidth?: number},
  cache?: MapGeometryPathCache) {
  const started = performance.now()
  const canvas = context.canvas
  const width = Math.round(size.width * ratio), height = Math.round(size.height * ratio)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, size.width, size.height)
  const path = geoPath(projection)
  const paths = cache?.forProjection(projection)
  let reusedPaths = 0, projectedPaths = 0
  function getPath(geometry: GeoPermissibleObjects) {
    const cached = paths?.get(geometry)
    if (cached) { reusedPaths++; return cached }
    const shape = projectionPath()
    path.context(shape)(geometry)
    paths?.set(geometry, shape)
    projectedPaths++
    return shape
  }
  const outline = getPath(sphere)
  if (style.ocean) { context.fillStyle = style.ocean; context.fill(outline) }
  if (style.outline) { context.strokeStyle = style.outline; context.lineWidth = 1; context.stroke(outline) }
  if (style.grid) {
    const grid = getPath(graticule)
    context.strokeStyle = style.grid; context.globalAlpha = style.gridOpacity ?? 1; context.lineWidth = style.gridWidth ?? .5; context.stroke(grid)
  }
  const gridMs = performance.now() - started
  const hits: VectorHit[] = []
  let geometryMs = 0, drawingMs = 0
  for (let index = 0; index < shapes.length; index++) {
    const shape = shapes[index]
    const geometry = previewZoom === null ? shape.geometry : mapDisplayDetail(shape.geometry, previewZoom + (shape.fill ? 1 : 0))
    const begin = performance.now()
    const outline = getPath(geometry)
    const draw = performance.now()
    geometryMs += draw - begin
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
  return { hits, gridMs, geometryMs, drawingMs, shapeMs: performance.now() - started - gridMs, reusedPaths, projectedPaths }
}
