import {geoPath, type GeoProjection} from 'd3-geo'
import type {Geometry} from 'geojson'
import {visiblePointProjector} from '../core/projection'
import type {LonLat} from '../core/types'
import type {DispersalFrame} from '../content/dispersal'
import type {RouteStatus} from '../content/types'

type Painter = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

export interface DispersalStyle {
  color?: (frame: DispersalFrame) => string
  width?: number
  /** Converts a leg's corridor (km) to pixels; omit to skip corridors. */
  pixelsPerKm?: number
  /** Draw the untravelled remainder faintly. */
  showRemainder?: boolean
  arrowSize?: number
  selected?: string | null
}
export const routeDash: Readonly<Record<RouteStatus, readonly number[]>> = {
  'evidenced-waypoints': [],
  inferred: [8, 5],
  schematic: [2, 5],
  /** Not drawn as a line by `dispersalFrames`; the style is for end-point connectors an app may draw. */
  'endpoints-only': [1, 7],
}
export const routeOpacity: Readonly<Record<RouteStatus, number>> = {'evidenced-waypoints': 1, inferred: 0.8, schematic: 0.6, 'endpoints-only': 0.5}

function line(points: readonly LonLat[]) {return {type: 'LineString' as const, coordinates: points as LonLat[]}}

/**
 * Draws dispersal frames from `dispersalFrames`: corridor, travelled path styled by route
 * status (solid, dashed, dotted), faint remainder and a heading arrow. Clipping and the
 * antimeridian follow the projection.
 */
export function drawDispersals(ctx: Painter, projection: GeoProjection, frames: readonly DispersalFrame[], style: DispersalStyle = {}) {
  const path = geoPath(projection, ctx as CanvasRenderingContext2D)
  const project = visiblePointProjector(projection)
  const width = style.width ?? 2
  ctx.save()
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  for (const frame of frames) {
    const color = style.color?.(frame) ?? '#f2b05e'
    const selected = style.selected != null && (style.selected === frame.dispersal.id || style.selected === `${frame.dispersal.id}/${frame.leg.id}`)
    const corridor = style.pixelsPerKm && frame.leg.corridorKm ? frame.leg.corridorKm * style.pixelsPerKm : 0
    if (corridor > width) {
      ctx.globalAlpha = 0.16; ctx.strokeStyle = color; ctx.lineWidth = corridor; ctx.setLineDash([])
      ctx.beginPath(); path(line(frame.line)); ctx.stroke()
    }
    if (style.showRemainder !== false && frame.progress < 1) {
      ctx.globalAlpha = 0.25; ctx.strokeStyle = color; ctx.lineWidth = Math.max(1, width / 2); ctx.setLineDash([2, 6])
      ctx.beginPath(); path(line(frame.line)); ctx.stroke()
    }
    ctx.globalAlpha = routeOpacity[frame.status]; ctx.strokeStyle = color
    ctx.lineWidth = selected ? width + 1.5 : width; ctx.setLineDash(routeDash[frame.status] as number[])
    ctx.beginPath(); path(line(frame.travelled)); ctx.stroke()
    const head = project(frame.head)
    const tail = frame.travelled.length > 1 ? project(frame.travelled[frame.travelled.length - 2]) : null
    if (head && tail && (head[0] !== tail[0] || head[1] !== tail[1])) {
      const angle = Math.atan2(head[1] - tail[1], head[0] - tail[0]), size = style.arrowSize ?? 4 + width * 2
      ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.fillStyle = color
      ctx.beginPath()
      ctx.moveTo(head[0] + Math.cos(angle) * size * 0.6, head[1] + Math.sin(angle) * size * 0.6)
      ctx.lineTo(head[0] + Math.cos(angle + 2.5) * size, head[1] + Math.sin(angle + 2.5) * size)
      ctx.lineTo(head[0] + Math.cos(angle - 2.5) * size, head[1] + Math.sin(angle - 2.5) * size)
      ctx.closePath(); ctx.fill()
    }
  }
  ctx.restore()
}

/** Fills and outlines event footprints (impact craters, eruption fallout, affected regions). */
export function drawFootprints(ctx: Painter, projection: GeoProjection, footprints: readonly {geometry: Geometry; color?: string}[], style: {fillOpacity?: number; strokeWidth?: number} = {}) {
  const path = geoPath(projection, ctx as CanvasRenderingContext2D)
  ctx.save()
  for (const item of footprints) {
    ctx.beginPath(); path(item.geometry)
    ctx.fillStyle = item.color ?? '#e5654b'; ctx.globalAlpha = style.fillOpacity ?? 0.18; ctx.fill()
    ctx.strokeStyle = item.color ?? '#e5654b'; ctx.globalAlpha = 0.8; ctx.lineWidth = style.strokeWidth ?? 1; ctx.stroke()
  }
  ctx.restore()
}
