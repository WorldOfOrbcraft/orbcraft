import {geoGraticule10, geoPath, type GeoProjection} from 'd3-geo'
import type {MapSelection, Pixel, VectorFeature, VectorLayer, Viewport} from '../core/types'
import {mapDisplayDetail} from '../geometry/mapDisplayDetail'
export interface VectorHit {path: Path2D; feature: VectorFeature; layerId: string}
export interface CanvasStyle {ocean: string; grid: string; graticule: boolean}
export const DEFAULT_CANVAS_STYLE: Readonly<CanvasStyle> = {ocean: '#102c43', grid: '#4c7185', graticule: true}
const grid = geoGraticule10()
function pathContext() {return Object.assign(new Path2D(), {beginPath() {}})}
export function drawVectors(context: CanvasRenderingContext2D, projection: GeoProjection, viewport: Viewport, ratio: number, layers: readonly VectorLayer[], style: CanvasStyle, previewZoom: number | null, selected: MapSelection | null): VectorHit[] {
  const width = Math.round(viewport.width * ratio), height = Math.round(viewport.height * ratio)
  if (context.canvas.width !== width) context.canvas.width = width
  if (context.canvas.height !== height) context.canvas.height = height
  context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, viewport.width, viewport.height)
  const path = geoPath(projection), outline = pathContext()
  path.context(outline)({type: 'Sphere'})
  context.fillStyle = style.ocean; context.fill(outline)
  context.strokeStyle = style.grid; context.lineWidth = .6
  if (style.graticule) {const lines = pathContext(); path.context(lines)(grid); context.stroke(lines)}
  const hits: VectorHit[] = []
  for (const layer of layers) {
    if (!layer.visible) continue
    for (const feature of layer.features) {
      const shape = pathContext()
      path.pointRadius(feature.radius ?? 5).context(shape)(previewZoom === null ? feature.geometry : mapDisplayDetail(feature.geometry, previewZoom))
      context.globalAlpha = feature.opacity ?? 1
      if (feature.fill) {context.fillStyle = feature.fill; context.fill(shape)}
      if (feature.stroke) {context.strokeStyle = feature.stroke; context.lineWidth = feature.width ?? 1; context.stroke(shape)}
      if (selected?.layerId === layer.id && selected.featureId === feature.id) {context.strokeStyle = '#ffe0a0'; context.lineWidth = 3; context.stroke(shape)}
      if (feature.label && feature.geometry.type === 'Point') {
        const center = path.centroid(feature.geometry)
        if (center.every(Number.isFinite)) {context.font = '12px system-ui'; context.fillStyle = '#f3f0df'; context.fillText(feature.label, center[0] + 9, center[1] + 4)}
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
