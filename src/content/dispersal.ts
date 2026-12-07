import {geoCentroid, geoDistance, geoInterpolate} from 'd3-geo'
import type {Feature, LineString, MultiLineString} from 'geojson'
import type {LonLat} from '../core/types'
import type {AreaRef, Dispersal, DispersalLeg, PlaceRef, RouteStatus} from './types'

export function anchorPosition(anchor: PlaceRef | AreaRef): LonLat {
  return anchor.kind === 'place' ? anchor.position : geoCentroid(anchor.geometry) as LonLat
}

/**
 * Densifies a polyline along great circles so it bends correctly on any projection.
 * `maxStepDegrees` bounds the angular length of each output segment.
 */
export function densifyGreatCircle(points: readonly LonLat[], maxStepDegrees = 2): LonLat[] {
  if (points.length < 2) return points.map(p => [p[0], p[1]] as LonLat)
  const out: LonLat[] = [[points[0][0], points[0][1]]]
  const step = maxStepDegrees * Math.PI / 180
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const n = Math.max(1, Math.ceil(geoDistance(a, b) / step))
    const at = geoInterpolate(a, b)
    for (let k = 1; k <= n; k++) out.push(k === n ? [b[0], b[1]] : at(k / n) as LonLat)
  }
  return out
}

/** Control points of a leg: stored route, else from → via → to. The status says how much they are worth. */
export function legControlPoints(leg: DispersalLeg): LonLat[] {
  if (leg.route) return leg.route.coordinates.map(c => [c[0], c[1]] as LonLat)
  return [anchorPosition(leg.from), ...(leg.via ?? []).map(v => v.position), anchorPosition(leg.to)]
}
export function legLine(leg: DispersalLeg, maxStepDegrees = 2): LineString {
  return {type: 'LineString', coordinates: densifyGreatCircle(legControlPoints(leg), maxStepDegrees)}
}

/** Cumulative great-circle distances (radians) along a line. */
function cumulative(points: readonly LonLat[]): number[] {
  const out = [0]
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + geoDistance(points[i - 1], points[i]))
  return out
}
/** Position at a fraction [0,1] of a line's length, and the travelled part. */
export function alongLine(points: readonly LonLat[], fraction: number): {position: LonLat; travelled: LonLat[]} {
  if (!points.length) throw new RangeError('Empty line')
  const f = Math.min(1, Math.max(0, fraction))
  const lengths = cumulative(points), total = lengths[lengths.length - 1]
  if (total === 0 || f === 0) return {position: points[0], travelled: [points[0]]}
  const target = f * total
  let i = 1
  while (i < lengths.length - 1 && lengths[i] < target) i++
  const segment = lengths[i] - lengths[i - 1]
  const position = segment === 0 ? points[i] : geoInterpolate(points[i - 1], points[i])((target - lengths[i - 1]) / segment) as LonLat
  return {position, travelled: [...points.slice(0, i), position]}
}

/**
 * Progress of a leg at an age (a BP): 0 before it starts, 1 after it ends, linear between.
 * The linear clock is a display convention, not a claim about travel speed.
 */
export function legProgress(leg: DispersalLeg, bp: number): number {
  const {older, younger} = leg.time
  if (bp >= older) return older === younger && bp === older ? 1 : 0
  if (bp <= younger) return 1
  return (older - bp) / (older - younger)
}

export interface DispersalFrame {
  dispersal: Dispersal
  leg: DispersalLeg
  status: RouteStatus
  progress: number
  line: LonLat[]
  travelled: LonLat[]
  head: LonLat
}
/** Legs active or finished at an age, with the travelled portion for animation. */
export function dispersalFrames(dispersals: readonly Dispersal[], bp: number, options: {maxStepDegrees?: number; includeFinished?: boolean} = {}): DispersalFrame[] {
  const frames: DispersalFrame[] = []
  for (const dispersal of dispersals) for (const leg of dispersal.legs) {
    const progress = legProgress(leg, bp)
    if (progress === 0 || (progress === 1 && options.includeFinished === false)) continue
    const line = legLine(leg, options.maxStepDegrees).coordinates as LonLat[]
    const {position, travelled} = alongLine(line, progress)
    frames.push({dispersal, leg, status: leg.routeStatus, progress, line, travelled, head: position})
  }
  return frames
}

/** GeoJSON features for map engines that draw their own lines (MapLibre, Cesium). */
export function dispersalFeatures(dispersals: readonly Dispersal[], maxStepDegrees = 2): Feature<LineString | MultiLineString>[] {
  return dispersals.flatMap(dispersal => dispersal.legs.map(leg => ({
    type: 'Feature' as const,
    id: `${dispersal.id}/${leg.id}`,
    geometry: legLine(leg, maxStepDegrees),
    properties: {dispersal: dispersal.id, leg: leg.id, subject: dispersal.subject, subjectKind: dispersal.subjectKind, status: leg.routeStatus, mode: leg.mode ?? 'unknown', older: leg.time.older, younger: leg.time.younger, corridorKm: leg.corridorKm ?? null},
  })))
}

/** Problems in a leg that would make its display claim more than its evidence. */
export function checkLeg(leg: DispersalLeg): string[] {
  const problems: string[] = []
  if (!(leg.time.older >= leg.time.younger)) problems.push(`${leg.id}: older bound is younger than younger bound`)
  if (leg.routeStatus === 'evidenced-waypoints' && !leg.via?.length && !leg.route) problems.push(`${leg.id}: evidenced-waypoints needs via places or a route`)
  if (!leg.claims.length && leg.routeStatus !== 'schematic') problems.push(`${leg.id}: ${leg.routeStatus} leg has no claims`)
  if (typeof leg.frame === 'object' && !(leg.frame.ageMa >= 0)) problems.push(`${leg.id}: reconstruction frame needs a non-negative ageMa`)
  for (const p of [...legControlPoints(leg)]) if (!(Math.abs(p[1]) <= 90 && Number.isFinite(p[0]))) {problems.push(`${leg.id}: invalid coordinate`); break}
  return problems
}
