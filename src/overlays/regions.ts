import {geoIdentity, geoPath, type GeoPermissibleObjects, type GeoProjection} from 'd3-geo'
import type {Region, RegionLayer, WorldFrame} from '../content/types'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * A d3 projection for a plane frame: x east, y north, fitted to the frame extent. Sphere frames
 * keep using the map projections from the core; this one makes flat maps and galaxies drawable
 * with the same overlay functions.
 */
export function planeFrameProjection(frame: Pick<WorldFrame, 'extent'>, size: [number, number], padding = 0): GeoProjection {
  const [w, s, e, n] = frame.extent ?? [0, 0, 1, 1]
  const outline = {type: 'Polygon', coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]]} as GeoPermissibleObjects
  return geoIdentity().reflectY(true).fitExtent([[padding, padding], [size[0] - padding, size[1] - padding]], outline) as unknown as GeoProjection
}

export interface RegionStyle {
  fill?: (region: Region) => string | null
  stroke?: string
  strokeWidth?: number
  fillOpacity?: number
  selected?: string | null
  hovered?: string | null
  /** Draw only regions at this depth of the parent hierarchy (0 = top level). */
  depth?: number
  label?: (region: Region) => string | null
  font?: string
  labelColor?: string
}

function depthOf(layer: RegionLayer, region: Region): number {
  let d = 0
  for (let at: Region | undefined = region; at?.parent && d < 64; d++) at = layer.regions.find(r => r.id === at!.parent)
  return d
}

/** Fills and outlines a region partition; the selected and hovered regions are emphasised. Returns the drawn paths for picking. */
export function drawRegions(ctx: Painter, projection: GeoProjection, layer: RegionLayer, style: RegionStyle = {}): {region: Region; path: Path2D}[] {
  const drawn: {region: Region; path: Path2D}[] = []
  ctx.save()
  for (const region of layer.regions) {
    if (style.depth !== undefined && depthOf(layer, region) !== style.depth) continue
    const path = new Path2D()
    geoPath(projection, path as unknown as CanvasRenderingContext2D)(region.geometry)
    drawn.push({region, path})
    const fill = style.fill?.(region) ?? (region.kind === 'water' ? '#28506e' : '#6f8f6a')
    if (fill) {ctx.globalAlpha = style.fillOpacity ?? 0.75; ctx.fillStyle = fill; ctx.fill(path, 'evenodd')}
    const emphasis = region.id === style.selected ? 2.5 : region.id === style.hovered ? 1.6 : 1
    ctx.globalAlpha = 1; ctx.strokeStyle = region.id === style.selected ? '#ffd166' : style.stroke ?? 'rgba(20,25,30,.75)'
    ctx.lineWidth = (style.strokeWidth ?? 0.8) * emphasis
    ctx.stroke(path)
  }
  if (style.label) {
    ctx.font = style.font ?? '11px system-ui'; ctx.fillStyle = style.labelColor ?? '#f4f1e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    const centroid = geoPath(projection).centroid
    for (const {region} of drawn) {
      const text = style.label(region)
      if (!text) continue
      const [x, y] = centroid(region.geometry)
      if (Number.isFinite(x) && Number.isFinite(y)) ctx.fillText(text, x, y)
    }
  }
  ctx.restore()
  return drawn
}

/** Topmost drawn region under a pixel. */
export function pickRegion(ctx: Painter, drawn: readonly {region: Region; path: Path2D}[], [x, y]: [number, number]): Region | null {
  ctx.save(); ctx.resetTransform()
  try {
    for (let i = drawn.length - 1; i >= 0; i--) if (ctx.isPointInPath(drawn[i].path, x, y, 'evenodd')) return drawn[i].region
    return null
  } finally {ctx.restore()}
}
