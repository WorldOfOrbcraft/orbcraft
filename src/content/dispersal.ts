import {geoCentroid, geoDistance, geoInterpolate} from 'd3-geo'
import type {Feature, LineString, MultiLineString} from 'geojson'
import type {LonLat} from '../core/types'
import type {AreaRef, Dispersal, DispersalLeg, PlaceRef, RouteStatus} from './types'

export function anchorPosition(anchor: PlaceRef | AreaRef): LonLat {
  return anchor.kind === 'place' ? anchor.position : geoCentroid(anchor.geometry) as LonLat
}

/** Distance and interpolation of a frame: great circles on spheres, straight lines on planes. */
export interface FrameMetric {distance(a: LonLat, b: LonLat): number; interpolate(a: LonLat, b: LonLat): (t: number) => LonLat; stepUnits: number}
const sphericalInterpolate = (a: LonLat, b: LonLat) => geoInterpolate(a, b) as (t: number) => LonLat
const planarDistance = (a: LonLat, b: LonLat) => Math.hypot(b[0] - a[0], b[1] - a[1])
const planarInterpolate = (a: LonLat, b: LonLat) => (t: number): LonLat => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
export const sphericalMetric: FrameMetric = {distance: geoDistance, interpolate: sphericalInterpolate, stepUnits: Math.PI / 180}
export const planarMetric: FrameMetric = {distance: planarDistance, interpolate: planarInterpolate, stepUnits: 1}

/**
 * Densifies a polyline along great circles so it bends correctly on any projection.
 * `maxStepDegrees` bounds the angular length of each output segment.
 */
export function densifyGreatCircle(points: readonly LonLat[], maxStepDegrees = 2, metric: FrameMetric = sphericalMetric): LonLat[] {
  if (points.length < 2) return points.map(p => [p[0], p[1]] as LonLat)
  const out: LonLat[] = [[points[0][0], points[0][1]]]
  const step = maxStepDegrees * metric.stepUnits
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i]
    const n = Math.max(1, Math.ceil(metric.distance(a, b) / step))
    const at = metric.interpolate(a, b)
    for (let k = 1; k <= n; k++) out.push(k === n ? [b[0], b[1]] : at(k / n) as LonLat)
  }
  return out
}

/** Control points of a leg: stored route, else from → via → to. The status says how much they are worth. */
export function legControlPoints(leg: DispersalLeg): LonLat[] {
  if (leg.route) return leg.route.coordinates.map(c => [c[0], c[1]] as LonLat)
  return [anchorPosition(leg.from), ...(leg.via ?? []).map(v => v.position), anchorPosition(leg.to)]
}
export function legLine(leg: DispersalLeg, maxStepDegrees = 2, metric: FrameMetric = sphericalMetric): LineString {
  const cached = densifiedLeg(leg, maxStepDegrees, metric)
  return {type: 'LineString', coordinates: cached ? pointsOf(cached.coords) : densifyGreatCircle(legControlPoints(leg), maxStepDegrees, metric)}
}

/**
 * Densified line of a leg kept per leg object, so a time slider does not re-run the great-circle
 * densification and distances for every leg on every frame. Only the built-in metrics are cached
 * (their functions are pure); an entry is reused only while the step, the metric functions and
 * every control point are unchanged, so legs edited in place are recomputed. Callers always get
 * fresh arrays.
 */
interface DensifiedLeg {step: number; distance: FrameMetric['distance']; interpolate: FrameMetric['interpolate']; stepUnits: number; control: Float64Array; coords: Float64Array; lengths?: Float64Array}
const densified = new WeakMap<DispersalLeg, DensifiedLeg>()
function builtinMetric(metric: FrameMetric): boolean {
  return (metric.distance === geoDistance && metric.interpolate === sphericalInterpolate) || (metric.distance === planarDistance && metric.interpolate === planarInterpolate)
}
function densifiedLeg(leg: DispersalLeg, step: number, metric: FrameMetric): DensifiedLeg | undefined {
  if (!builtinMetric(metric)) return undefined
  const control = legControlPoints(leg)
  for (const p of control) if (typeof p[0] !== 'number' || typeof p[1] !== 'number') return undefined
  const cached = densified.get(leg)
  if (cached && Object.is(cached.step, step) && cached.distance === metric.distance && cached.interpolate === metric.interpolate && Object.is(cached.stepUnits, metric.stepUnits) && sameControl(cached.control, control)) return cached
  const line = densifyGreatCircle(control, step, metric)
  const coords = new Float64Array(line.length * 2)
  for (let i = 0; i < line.length; i++) {coords[2 * i] = line[i][0]; coords[2 * i + 1] = line[i][1]}
  const entry: DensifiedLeg = {step, distance: metric.distance, interpolate: metric.interpolate, stepUnits: metric.stepUnits, control: flatten(control), coords}
  densified.set(leg, entry)
  return entry
}
function flatten(points: readonly LonLat[]): Float64Array {
  const out = new Float64Array(points.length * 2)
  for (let i = 0; i < points.length; i++) {out[2 * i] = points[i][0]; out[2 * i + 1] = points[i][1]}
  return out
}
function sameControl(flat: Float64Array, points: readonly LonLat[]): boolean {
  if (flat.length !== points.length * 2) return false
  for (let i = 0; i < points.length; i++) if (!Object.is(flat[2 * i], points[i][0]) || !Object.is(flat[2 * i + 1], points[i][1])) return false
  return true
}
function pointsOf(coords: Float64Array): LonLat[] {
  const out: LonLat[] = new Array(coords.length >> 1)
  for (let i = 0; i < out.length; i++) out[i] = [coords[2 * i], coords[2 * i + 1]]
  return out
}

/** Cumulative great-circle distances (radians) along a line. */
function cumulative(points: readonly LonLat[], metric: FrameMetric): number[] {
  const out = [0]
  for (let i = 1; i < points.length; i++) out.push(out[i - 1] + metric.distance(points[i - 1], points[i]))
  return out
}
/** Position at a fraction [0,1] of a line's length, and the travelled part. */
export function alongLine(points: readonly LonLat[], fraction: number, metric: FrameMetric = sphericalMetric): {position: LonLat; travelled: LonLat[]} {
  if (!points.length) throw new RangeError('Empty line')
  const f = Math.min(1, Math.max(0, fraction))
  const lengths = cumulative(points, metric), total = lengths[lengths.length - 1]
  if (total === 0 || f === 0) return {position: points[0], travelled: [points[0]]}
  const target = f * total
  let i = 1
  while (i < lengths.length - 1 && lengths[i] < target) i++
  const segment = lengths[i] - lengths[i - 1]
  const position = segment === 0 ? points[i] : metric.interpolate(points[i - 1], points[i])((target - lengths[i - 1]) / segment)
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

/** Frame id of an anchor: its own, else the leg's world frame, else undefined (the primary frame). */
export function anchorFrame(leg: DispersalLeg, anchor: PlaceRef | AreaRef): string | undefined {
  return anchor.frame ?? (typeof leg.frame === 'object' && 'world' in leg.frame ? leg.frame.world : undefined)
}
/** Legs whose ends lie in different frames (portals, interplanetary travel) have no drawable route. */
export function isCrossFrameLeg(leg: DispersalLeg): boolean {return anchorFrame(leg, leg.from) !== anchorFrame(leg, leg.to)}
/** Legs drawn only as departure and arrival markers: cross-frame legs and `endpoints-only` legs. */
export function isEndpointLeg(leg: DispersalLeg): boolean {return leg.routeStatus === 'endpoints-only' || isCrossFrameLeg(leg)}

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
export function dispersalFrames(dispersals: readonly Dispersal[], bp: number, options: {maxStepDegrees?: number; includeFinished?: boolean; frame?: string; metric?: FrameMetric} = {}): DispersalFrame[] {
  const metric = options.metric ?? sphericalMetric
  const frames: DispersalFrame[] = []
  for (const dispersal of dispersals) for (const leg of dispersal.legs) {
    if (isEndpointLeg(leg) || anchorFrame(leg, leg.from) !== options.frame) continue
    const progress = legProgress(leg, bp)
    if (progress === 0 || (progress === 1 && options.includeFinished === false)) continue
    const cached = densifiedLeg(leg, options.maxStepDegrees === undefined ? 2 : options.maxStepDegrees, metric)
    if (cached && cached.coords.length) {
      // Same steps as `alongLine`, with the cumulative distances computed once per cached line.
      const line = pointsOf(cached.coords)
      const lengths = cached.lengths ??= Float64Array.from(cumulative(line, metric))
      const f = Math.min(1, Math.max(0, progress)), total = lengths[lengths.length - 1]
      let position: LonLat, travelled: LonLat[]
      if (total === 0 || f === 0) {position = line[0]; travelled = [line[0]]}
      else {
        const target = f * total
        let i = 1
        while (i < lengths.length - 1 && lengths[i] < target) i++
        const segment = lengths[i] - lengths[i - 1]
        position = segment === 0 ? line[i] : metric.interpolate(line[i - 1], line[i])((target - lengths[i - 1]) / segment)
        travelled = line.slice(0, i)
        travelled.push(position)
      }
      frames.push({dispersal, leg, status: leg.routeStatus, progress, line, travelled, head: position})
      continue
    }
    const line = legLine(leg, options.maxStepDegrees, metric).coordinates as LonLat[]
    const {position, travelled} = alongLine(line, progress, metric)
    frames.push({dispersal, leg, status: leg.routeStatus, progress, line, travelled, head: position})
  }
  return frames
}

/**
 * Frames of one dispersal replayed on its own clock instead of the time axis: `fraction` (0–1)
 * of its drawn length has been travelled, the legs one after another in their order, each in
 * proportion to its length. Legs not yet reached are left out; legs drawn only as end points
 * take no part. The even pace is a display convention, not a claim about travel speed.
 */
export function journeyFrames(dispersal: Dispersal, fraction: number, options: {maxStepDegrees?: number; frame?: string; metric?: FrameMetric} = {}): DispersalFrame[] {
  const metric = options.metric ?? sphericalMetric
  const legs = dispersal.legs.filter(leg => !isEndpointLeg(leg) && anchorFrame(leg, leg.from) === options.frame)
  const lines = legs.map(leg => legLine(leg, options.maxStepDegrees, metric).coordinates as LonLat[])
  const lengths = lines.map(line => {
    const sums = cumulative(line, metric)
    return sums[sums.length - 1]
  })
  const all = fraction >= 1
  let left = Math.min(1, Math.max(0, fraction)) * lengths.reduce((sum, length) => sum + length, 0)
  const frames: DispersalFrame[] = []
  for (let k = 0; k < legs.length && (all || left > 0); k++) {
    const progress = all || !(lengths[k] > left) ? 1 : left / lengths[k]
    left -= lengths[k]
    const {position, travelled} = alongLine(lines[k], progress, metric)
    frames.push({dispersal, leg: legs[k], status: legs[k].routeStatus, progress, line: lines[k], travelled, head: position})
  }
  return frames
}

/** Cross-frame and endpoints-only legs active at an age, as departure and arrival markers for each frame. */
export function portalEndpoints(dispersals: readonly Dispersal[], bp: number): {dispersal: Dispersal; leg: DispersalLeg; progress: number; from: {frame?: string; position: LonLat}; to: {frame?: string; position: LonLat}}[] {
  return dispersals.flatMap(dispersal => dispersal.legs.filter(isEndpointLeg).flatMap(leg => {
    const progress = legProgress(leg, bp)
    return progress === 0 ? [] : [{dispersal, leg, progress, from: {frame: anchorFrame(leg, leg.from), position: anchorPosition(leg.from)}, to: {frame: anchorFrame(leg, leg.to), position: anchorPosition(leg.to)}}]
  }))
}

/** GeoJSON features for map engines that draw their own lines (MapLibre, Cesium). */
export function dispersalFeatures(dispersals: readonly Dispersal[], maxStepDegrees = 2): Feature<LineString | MultiLineString>[] {
  return dispersals.flatMap(dispersal => dispersal.legs.filter(leg => !isEndpointLeg(leg)).map(leg => ({
    type: 'Feature' as const,
    id: `${dispersal.id}/${leg.id}`,
    geometry: legLine(leg, maxStepDegrees),
    properties: {dispersal: dispersal.id, leg: leg.id, subject: dispersal.subject, subjectKind: dispersal.subjectKind, status: leg.routeStatus, mode: leg.mode ?? 'unknown', older: leg.time.older, younger: leg.time.younger, corridorKm: leg.corridorKm ?? null},
  })))
}

/**
 * Problems in a leg that would make its display claim more than its evidence. `evidence: false`
 * leaves out the rules that demand claims, for legs of an outline (`outlineContentPack`).
 */
export function checkLeg(leg: DispersalLeg, planar = false, evidence = true): string[] {
  const problems: string[] = []
  if (!(leg.time.older >= leg.time.younger)) problems.push(`${leg.id}: older bound is younger than younger bound`)
  if (leg.routeStatus === 'evidenced-waypoints' && !leg.via?.length && !leg.route) problems.push(`${leg.id}: evidenced-waypoints needs via places or a route`)
  if (evidence && !leg.claims.length && leg.routeStatus !== 'schematic') problems.push(`${leg.id}: ${leg.routeStatus} leg has no claims`)
  if (leg.routeStatus === 'endpoints-only') {
    if (leg.route || leg.via?.length) problems.push(`${leg.id}: an endpoints-only leg cannot have a route or via places`)
    if (leg.from.kind !== 'place' || leg.to.kind !== 'place') problems.push(`${leg.id}: an endpoints-only leg needs place end points`)
  }
  if (typeof leg.frame === 'object' && 'ageMa' in leg.frame && !(leg.frame.ageMa >= 0)) problems.push(`${leg.id}: reconstruction frame needs a non-negative ageMa`)
  if (isCrossFrameLeg(leg)) {
    if (leg.route) problems.push(`${leg.id}: a leg between frames cannot have a route`)
    if (evidence && leg.routeStatus !== 'schematic' && !leg.claims.length) problems.push(`${leg.id}: cross-frame leg has no claims`)
    return problems
  }
  for (const p of [...legControlPoints(leg)]) if (!(Number.isFinite(p[0]) && Number.isFinite(p[1]) && (planar || Math.abs(p[1]) <= 90))) {problems.push(`${leg.id}: invalid coordinate`); break}
  return problems
}
