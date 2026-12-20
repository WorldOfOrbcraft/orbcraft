import {geoGraticule10, geoPath, type GeoProjection} from 'd3-geo'
import type {LonLat, MapSelection, Pixel, VectorFeature, VectorLayer, Viewport} from '../core/types'
import {visiblePointProjector} from '../core/projection'
import {mapDisplayDetail} from '../geometry/mapDisplayDetail'
import {DEFAULT_MAP_THEME, canvasStyleOf, type MapThemeSlice} from '../overlays/theme'
import type {viewGeometry} from '../overlays/viewGeometry'
export interface VectorHit {path: Path2D; feature: VectorFeature; layerId: string}
/**
 * The sea, the graticule's colour and whether to draw one. A map theme or a part of one (0.27.0, `themeFor`) gives what these leave
 * out: `ocean`, the graticule's `stroke` and `width` (none at 0), the ring of a selected feature and the font and colour of its label.
 */
export interface CanvasStyle {ocean?: string; grid?: string; graticule?: boolean; theme?: MapThemeSlice}
// 0.47.0: neither is made at load. The style is a pure call, which a bundler drops where `DEFAULT_CANVAS_STYLE` is not
// used; the graticule (d3's, an external a bundler cannot see into) is made on the first map that draws one.
export const DEFAULT_CANVAS_STYLE: Readonly<CanvasStyle> = /* @__PURE__ */ canvasStyleOf()
let grid: ReturnType<typeof geoGraticule10> | undefined
function pathContext() {return Object.assign(new Path2D(), {beginPath() {}})}
export interface DrawVectorsOptions {
  /**
   * 0.28: `viewGeometry` from `/overlays`, passed in so that a page that does not use it does not load it (as
   * `PaintMapGeometryOptions.view`). When given, the geometry of each feature that is not a Point (after the preview
   * detail) is handed to d3 as `view(projection)` gives it: without the stretches and polygons the view does not show,
   * drawn with the same path. A feature of which nothing is drawn is neither painted nor given a hit. At high zoom this
   * keeps d3 from resampling, to the pixel, lines and rings that lie off screen (docs/geometry-028.md).
   */
  view?: typeof viewGeometry
}
export function drawVectors(context: CanvasRenderingContext2D, projection: GeoProjection, viewport: Viewport, ratio: number, layers: readonly VectorLayer[], style: CanvasStyle, previewZoom: number | null, selected: MapSelection | null, labelLimit = 200, options: DrawVectorsOptions = {}): VectorHit[] {
  const width = Math.round(viewport.width * ratio), height = Math.round(viewport.height * ratio)
  if (context.canvas.width !== width) context.canvas.width = width
  if (context.canvas.height !== height) context.canvas.height = height
  context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, viewport.width, viewport.height)
  const path = geoPath(projection), outline = pathContext(), theme = style.theme
  const ring = theme?.vector?.selected ?? DEFAULT_MAP_THEME.vector.selected, text = {...DEFAULT_MAP_THEME.vector.label, ...theme?.vector?.label}
  path.context(outline)({type: 'Sphere'})
  const sea = canvasStyleOf(theme)
  context.fillStyle = style.ocean ?? sea.ocean; context.fill(outline)
  context.strokeStyle = style.grid ?? sea.grid; context.lineWidth = theme?.graticule?.width || .6
  if (style.graticule ?? sea.graticule) {const lines = pathContext(); path.context(lines)(grid ??= geoGraticule10()); context.stroke(lines)}
  const hits: VectorHit[] = []
  let labels = 0
  const occupied = new Set<string>()
  const projectPoint = visiblePointProjector(projection)
  const shown = options.view?.(projection)
  for (const layer of layers) {
    if (!layer.visible) continue
    for (const feature of layer.features) {
      const center = feature.geometry.type === 'Point' ? projectPoint(feature.geometry.coordinates as LonLat) : null
      if (feature.geometry.type === 'Point' && !center) continue
      const geometry = center || previewZoom === null ? feature.geometry : mapDisplayDetail(feature.geometry, previewZoom)
      const drawn = !center && shown ? shown(geometry) : geometry
      if (!drawn) continue
      const shape = pathContext()
      if (center) shape.arc(center[0], center[1], feature.radius ?? 5, 0, 2 * Math.PI)
      else path.pointRadius(feature.radius ?? 5).context(shape)(drawn)
      context.globalAlpha = feature.opacity ?? 1
      if (feature.fill) {context.fillStyle = feature.fill; context.fill(shape)}
      if (feature.stroke) {context.strokeStyle = feature.stroke; context.lineWidth = feature.width ?? 1; context.stroke(shape)}
      if (selected?.layerId === layer.id && selected.featureId === feature.id) {context.strokeStyle = ring; context.lineWidth = 3; context.stroke(shape)}
      if (labels < labelLimit && feature.label && center) {
        const cell = `${Math.floor(center[0] / 110)}:${Math.floor(center[1] / 20)}`
        if (center.every(Number.isFinite) && !occupied.has(cell) && center[0] >= 0 && center[0] <= viewport.width && center[1] >= 0 && center[1] <= viewport.height) {labels++; occupied.add(cell); context.font = text.font; context.fillStyle = text.fill; if (text.haloWidth > 0) {context.lineWidth = text.haloWidth; context.lineJoin = 'round'; context.strokeStyle = text.halo; context.strokeText(feature.label, center[0] + 9, center[1] + 4)} context.fillText(feature.label, center[0] + 9, center[1] + 4)}
      }
      hits.push({path: shape, feature, layerId: layer.id})
    }
  }
  context.globalAlpha = 1
  return hits
}
export function pickVector(context: CanvasRenderingContext2D, hits: readonly VectorHit[], [x, y]: Pixel): VectorHit | null {
  context.save(); context.resetTransform()
  let found: VectorHit | null = null
  for (let i = hits.length - 1; i >= 0; i--) {
    const hit = hits[i]; context.lineWidth = Math.max(8, hit.feature.width ?? 1)
    if ((hit.feature.fill && context.isPointInPath(hit.path, x, y)) || context.isPointInStroke(hit.path, x, y)) {found = hit; break}
  }
  context.restore(); return found
}
