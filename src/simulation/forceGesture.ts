import {wrapLongitude} from '../core/angles'
import {fromUnitVector, greatCircleInterpolator, initialBearing, toUnitVector} from '../core/sphereMath'

export type ForceGestureKind = import('./planetForces').PlanetForceKind
export type ForceGestureMode = 'auto' | ForceGestureKind

export interface ForceGesturePoint {
  x: number
  y: number
  lon: number
  lat: number
  t: number
}

export interface ForceGestureEvent {
  kind: ForceGestureKind
  lon: number
  lat: number
  radiusDeg: number
  strength: number
  /** Compass bearing from north, clockwise. */
  bearingDeg?: number
  /** Surface rotation seen from above: +1 counterclockwise, -1 clockwise. */
  spin?: -1 | 1
}

export interface ForceGestureOptions {
  mode: ForceGestureMode
  radiusDeg: number
  strength: number
}

const spacing = 12
const maxMarks = 64
const tapSlop = 8
const dragDose = 0.2

const coord = ({lon, lat}: ForceGesturePoint) => [lon, lat] as const
const valid = ({x, y, lon, lat, t}: ForceGesturePoint) =>
  [x, y, lon, lat, t].every(Number.isFinite) && Math.abs(lat) <= 90
const distance = (a: ForceGesturePoint, b: ForceGesturePoint) => Math.hypot(a.x-b.x, a.y-b.y)

/** Fit the screen circle, then extrapolate its centre on the local sphere in Cartesian coordinates. */
function stormFit(points: readonly ForceGesturePoint[]) {
  if (points.length < 6) return
  const n = points.length, first = points[0]
  let mx = 0, my = 0
  for (const p of points) {
    mx += (p.x - first.x) / n
    my += (p.y - first.y) / n
  }
  let xx = 0, yy = 0, xy = 0, xq = 0, yq = 0, meanQ = 0
  for (const p of points) {
    const x = p.x - first.x - mx, y = p.y - first.y - my, q = x*x + y*y
    xx += x*x
    yy += y*y
    xy += x*y
    xq += x*q
    yq += y*q
    meanQ += q/n
  }
  const determinant = xx*yy - xy*xy
  if (!(determinant > 0.01 * (xx + yy)**2)) return
  const cx = (yy*xq - xy*yq) / (2*determinant)
  const cy = (xx*yq - xy*xq) / (2*determinant)
  const radius = Math.sqrt(meanQ + cx*cx + cy*cy)
  if (!(radius >= 15)) return
  let angle = Math.atan2(-my-cy, -mx-cx), turn = 0, totalTurn = 0, error = 0
  const center = [0, 0, 0]
  const ax = (yy*cx - xy*cy) / determinant, ay = (xx*cy - xy*cx) / determinant
  for (const p of points) {
    const x = p.x - first.x - mx, y = p.y - first.y - my
    const next = Math.atan2(y-cy, x-cx), delta = next-angle
    const short = Math.atan2(Math.sin(delta), Math.cos(delta))
    turn += short
    totalTurn += Math.abs(short)
    angle = next
    error += (Math.hypot(x-cx, y-cy) - radius)**2
    // Affine weights sum to one and reproduce the fitted screen centre. A plain mean
    // would keep a half-circle's centre biased toward the middle of the drawn arc.
    const weight = 1/n + ax*x + ay*y, vector = toUnitVector(coord(p))
    for (let i = 0; i < 3; i++) center[i] += weight * vector[i]
  }
  if (Math.abs(turn) < Math.PI*0.98 || Math.abs(turn) < 0.85*totalTurn ||
      Math.sqrt(error/n) > 0.22*radius || Math.hypot(...center) < 0.1) return
  const [lon, lat] = fromUnitVector(center)
  return {lon, lat, spin: turn < 0 ? 1 as const : -1 as const}
}

/** Consume one pointer gesture. Coordinates use CSS pixels, body-fixed degrees and monotonic milliseconds. */
export function createForceGesture({mode, radiusDeg, strength}: ForceGestureOptions) {
  if (!(radiusDeg > 0 && radiusDeg <= 180) || !Number.isFinite(strength) || strength < 0) {
    throw new RangeError('Expected a radius in (0, 180] degrees and a finite nonnegative strength')
  }
  let first: ForceGesturePoint | undefined, last: ForceGesturePoint | undefined
  let closed = false, emittedStorm = false, pathLength = 0, maxDistance = 0, nextMark = spacing
  const path: ForceGesturePoint[] = []
  function event(kind: ForceGestureKind, point: {lon: number; lat: number}, dose = 1): ForceGestureEvent {
    return {kind, lon: wrapLongitude(point.lon), lat: point.lat, radiusDeg, strength: strength*dose}
  }
  function directional(kind: ForceGestureKind, point: ForceGesturePoint, towards: ForceGesturePoint, dose: number): ForceGestureEvent {
    const result = event(kind, point, dose)
    if (kind === 'rift' || kind === 'tsunami') result.bearingDeg = initialBearing(coord(point), coord(towards))
    if (kind === 'storm') result.spin = 1
    return result
  }
  function start(point: ForceGesturePoint): readonly ForceGestureEvent[] {
    if (closed || first || !valid(point)) return []
    first = last = {...point, lon: wrapLongitude(point.lon)}
    path.push(first)
    if (mode === 'auto') return []
    return [directional(mode, first, first, 1)]
  }
  function move(point: ForceGesturePoint): readonly ForceGestureEvent[] {
    if (closed || !first || !last || !valid(point) || point.t < last.t) return []
    const previous = last, next = {...point, lon: wrapLongitude(point.lon)}
    const length = distance(previous, next)
    if (!Number.isFinite(length)) return []
    last = length === 0 ? {...previous, t: next.t} : next
    maxDistance = Math.max(maxDistance, distance(first, next))
    if (length === 0 || emittedStorm) return []
    const results: ForceGestureEvent[] = []
    if (nextMark <= pathLength + length && path.length < maxMarks) {
      // Opposite points have no unique shortest arc. Pick a stable reference axis.
      const via = Math.abs(previous.lat) < 45 ? [0, 90] : [0, 0]
      const interpolate = greatCircleInterpolator(coord(previous), coord(next), via)
      while (nextMark <= pathLength + length && path.length < maxMarks) {
        const f = (nextMark-pathLength)/length
        const [lon, lat] = interpolate(f)
        const mark = {lon, lat, x: previous.x + (next.x-previous.x)*f, y: previous.y + (next.y-previous.y)*f,
          t: previous.t + (next.t-previous.t)*f}
        const prior = path[path.length-1]
        path.push(mark)
        nextMark += spacing
        if (mode !== 'auto') {
          const effect = directional(mode, mark, mark, dragDose)
          if (mode === 'rift' || mode === 'tsunami') effect.bearingDeg = initialBearing(coord(prior), coord(mark))
          results.push(effect)
        }
      }
    }
    pathLength += length
    if (mode === 'auto' && path.length < maxMarks) {
      const fit = stormFit([...path, next])
      if (fit) {
        emittedStorm = true
        results.push({...event('storm', fit), spin: fit.spin})
      }
    }
    return results
  }
  function end(point?: ForceGesturePoint): readonly ForceGestureEvent[] {
    if (closed) return []
    const results = point ? move(point) : []
    closed = true
    if (mode !== 'auto' || !first || !last || emittedStorm) return results
    if (maxDistance < tapSlop) return [event('impact', first)]
    const fit = stormFit(path.length < maxMarks ? [...path, last] : path)
    if (fit) return [{...event('storm', fit), spin: fit.spin}]
    const chord = distance(first, last), duration = last.t-first.t
    if (duration > 0 && chord >= 45 && chord/pathLength >= 0.9 && chord/duration >= 0.7) {
      return [directional('tsunami', first, last, 1)]
    }
    if (path.length === 1) return [directional('rift', first, last, 1)]
    return path.map((mark, i) => {
      const from = path[i-1] ?? mark, to = i ? mark : path[1]
      return {...event('rift', mark, i ? dragDose : 1), bearingDeg: initialBearing(coord(from), coord(to))}
    })
  }
  function cancel(): void {
    closed = true
    first = last = undefined
    path.length = 0
  }
  return {start, move, end, cancel}
}
