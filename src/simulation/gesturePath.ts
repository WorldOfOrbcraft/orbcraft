/**
 * DOM-free recognizer for freehand screen strokes. Input is CSS pixels with Y pointing down and
 * millisecond timestamps. The analysis never mutates its input and runs in linear time plus a fixed
 * resampled pass, so hosts can call it on every pointer move for a live preview.
 */

export type GestureSample = {x: number, y: number, t: number}

export type GestureShape =
  | 'tap' | 'hold' | 'line' | 'arc' | 'circle' | 'spiral-in' | 'spiral-out' | 'figure-eight' | 'zigzag' | 'loop'

export interface GestureAnalysis {
  shape: GestureShape
  /** Shape centre in CSS pixels. */
  center: {x: number, y: number}
  /** Characteristic radius in CSS pixels; see docs/gesture-path.md for each shape. */
  radius: number
  /** Screen rotation: +1 clockwise, −1 counterclockwise (Y down). */
  spin: 1 | -1
  /** Raw path length in CSS pixels. */
  length: number
  /** Milliseconds from the first to the last sample. */
  duration: number
  /** Mean speed along the path in CSS pixels per second. */
  speed: number
  /** Release velocity in CSS pixels per second; zero after a pause before lift. */
  vx: number
  vy: number
  /** Net winding of the stroke, in full turns. */
  turns: number
  /** Heuristic recognition margin in [0, 1]. */
  confidence: number
}

export const gesturePathLimits = /* @__PURE__ */ Object.freeze({
  /** Strokes that never leave this radius from the first sample are taps or holds. */
  slopPx: 10,
  /** A stationary press lasting at least this long is a hold. */
  holdMs: 350,
  /** Smallest radius of pen-tip jitter averaged before resampling; noisy input raises it. */
  jitterPx: 1.5,
  /** Samples within this distance of the lift point count as resting. */
  stillPx: 2.5,
  /** Release velocity fades linearly to zero between these pause lengths. */
  fadeMs: 50,
  stillMs: 110,
  /** Time span used for the release velocity. */
  releaseWindowMs: 64,
  /** Arc-length resampling count and binomial smoothing passes. */
  samples: 96,
  smoothing: 2,
  /** Turning, in radians, over five resampled segments that counts as a corner. */
  corner: 1,
  /** Minimum corner for a two-corner zigzag (lightning stroke). */
  sharpCorner: 1.2,
  /** RMS radial error over fitted radius accepted as a circle. */
  circleError: 0.2,
  /** Net turns for a circle; an almost closed stroke may have fewer. */
  circleTurns: 0.8,
  closedCircleTurns: 0.65,
  /** End gap, as a fraction of the bounding diagonal, accepted as closed. */
  closedGap: 0.2,
  /** Spirals need this many turns and this ratio between the first and last lap radius. */
  spiralTurns: 1.4,
  spiralRatio: 1.45,
  /** Each figure-eight lobe turns at least this far, in radians. */
  eightLobe: 0.8 * Math.PI,
  /** Arcs bulge at least this fraction of their chord. */
  arcSagitta: 0.07,
})

const L = gesturePathLimits
const TAU = Math.PI * 2
const clamp01 = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v
const sign = (v: number): 1 | -1 => v < 0 ? -1 : 1

interface Clean {x: Float64Array, y: Float64Array, t: Float64Array, m: number}

function clean(points: readonly GestureSample[]): Clean {
  const n = points?.length ?? 0
  const x = new Float64Array(n), y = new Float64Array(n), t = new Float64Array(n)
  let m = 0, last = Number.NEGATIVE_INFINITY
  for (let i = 0; i < n; i++) {
    const p = points[i]
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    let time = Number.isFinite(p.t) ? p.t : last
    if (!Number.isFinite(time)) time = 0
    if (time < last) time = last
    last = time
    x[m] = p.x; y[m] = p.y; t[m] = time; m++
  }
  if (!m) throw new RangeError('gesturePath needs at least one sample with finite x and y')
  return {x, y, t, m}
}

/** Release velocity from the motion that ends at the lift point, faded by any final pause. */
function release({x, y, t, m}: Clean): [number, number] {
  const lx = x[m-1], ly = y[m-1]
  let a = m - 1
  while (a > 0 && Math.hypot(x[a-1]-lx, y[a-1]-ly) <= L.stillPx) a--
  const pause = t[m-1] - t[a]
  if (pause >= L.stillMs || a === 0) return [0, 0]
  const e = a
  let j = e - 1
  while (j > 0 && t[e] - t[j] < L.releaseWindowMs) j--
  const dt = t[e] - t[j]
  if (!(dt > 0)) return [0, 0]
  const fade = pause <= L.fadeMs ? 1 : 1 - (pause - L.fadeMs) / (L.stillMs - L.fadeMs)
  const k = fade * 1000 / dt
  return [(x[e]-x[j]) * k, (y[e]-y[j]) * k]
}

/**
 * Estimate pen-tip noise as the median deviation of each sample from its neighbours' midpoint. Bent but
 * sparse strokes also deviate, so the merge radius is capped by the stroke size.
 */
function mergeRadius({x, y, m}: Clean, extent: number) {
  if (m < 3) return L.jitterPx
  const e = new Float64Array(m - 2)
  for (let i = 1; i < m - 1; i++) e[i-1] = Math.hypot(x[i] - (x[i-1] + x[i+1]) / 2, y[i] - (y[i-1] + y[i+1]) / 2)
  e.sort()
  return Math.max(L.jitterPx, Math.min(2.5 * e[e.length >> 1], 0.12 * extent))
}

/** Average jitter into clusters, resample by arc length and smooth with fixed ends. */
function resample(c: Clean, extent: number) {
  const {x, y, m} = c, merge = mergeRadius(c, extent)
  const kx: number[] = [x[0]], ky: number[] = [y[0]]
  let ax = x[0], ay = y[0], sx = 0, sy = 0, count0 = 0
  for (let i = 1; i < m - 1; i++) {
    sx += x[i]; sy += y[i]; count0++
    if (Math.hypot(x[i]-ax, y[i]-ay) >= merge) {
      kx.push(sx / count0); ky.push(sy / count0)
      ax = x[i]; ay = y[i]; sx = sy = 0; count0 = 0
    }
  }
  if (count0 && Math.hypot(x[m-1]-kx[kx.length-1], y[m-1]-ky[ky.length-1]) >= 2 * merge) { kx.push(sx / count0); ky.push(sy / count0) }
  if (m > 1) { kx.push(x[m-1]); ky.push(y[m-1]) }
  const count = kx.length, seg = new Float64Array(Math.max(1, count - 1))
  let total = 0
  for (let i = 0; i < count - 1; i++) total += seg[i] = Math.hypot(kx[i+1]-kx[i], ky[i+1]-ky[i])
  const n = L.samples, px = new Float64Array(n), py = new Float64Array(n)
  const step = total / (n - 1)
  let s = 0, acc = 0
  for (let i = 0; i < n; i++) {
    const d = i * step
    while (s < count - 2 && acc + seg[s] < d) acc += seg[s++]
    const f = seg[s] > 0 ? clamp01((d - acc) / seg[s]) : 0
    const b = Math.min(s + 1, count - 1)
    px[i] = kx[s] + (kx[b]-kx[s]) * f
    py[i] = ky[s] + (ky[b]-ky[s]) * f
  }
  const qx = new Float64Array(n), qy = new Float64Array(n)
  for (let pass = 0; pass < L.smoothing; pass++) {
    qx[0] = px[0]; qy[0] = py[0]; qx[n-1] = px[n-1]; qy[n-1] = py[n-1]
    for (let i = 1; i < n - 1; i++) {
      qx[i] = (px[i-1] + 2*px[i] + px[i+1]) / 4
      qy[i] = (py[i-1] + 2*py[i] + py[i+1]) / 4
    }
    px.set(qx); py.set(qy)
  }
  // Sparse input cuts corners across one raw segment, so corner windows widen to match it.
  const reach = Math.min(6, Math.max(2, Math.round(total / Math.max(1, count - 1) / (step || 1) / 2)))
  return {px, py, n, reach}
}

/** Algebraic circle fit in centred coordinates; undefined for collinear points. */
function fitCircle(px: Float64Array, py: Float64Array, from = 0, to = px.length) {
  const n = to - from
  let mx = 0, my = 0
  for (let i = from; i < to; i++) { mx += px[i]; my += py[i] }
  mx /= n; my /= n
  let uu = 0, vv = 0, uv = 0, uuu = 0, vvv = 0, uvv = 0, vuu = 0
  for (let i = from; i < to; i++) {
    const u = px[i]-mx, v = py[i]-my
    uu += u*u; vv += v*v; uv += u*v
    uuu += u*u*u; vvv += v*v*v; uvv += u*v*v; vuu += v*u*u
  }
  const det = uu*vv - uv*uv
  if (!(det > 1e-9 * uu * vv) || !(uu > 0 && vv > 0)) return {cx: mx, cy: my, r: 0, ok: false}
  const a = (uuu + uvv) / 2, b = (vvv + vuu) / 2
  const uc = (a*vv - b*uv) / det, vc = (b*uu - a*uv) / det
  return {cx: mx + uc, cy: my + vc, r: Math.sqrt(uc*uc + vc*vc + (uu + vv) / n), ok: true}
}

/** Proper self-crossings of the resampled stroke; reports the one nearest its middle (a figure-eight waist). */
function crossings(sx: Float64Array, sy: Float64Array, extend: number) {
  // Extend both ends a little so strokes that start or stop on their own path count as crossing it.
  const m = sx.length, n = m + 2, px = new Float64Array(n), py = new Float64Array(n)
  px.set(sx, 1); py.set(sy, 1)
  const head = Math.hypot(sx[1]-sx[0], sy[1]-sy[0]) || 1, tail = Math.hypot(sx[m-1]-sx[m-2], sy[m-1]-sy[m-2]) || 1
  px[0] = sx[0] - (sx[1]-sx[0]) * extend / head; py[0] = sy[0] - (sy[1]-sy[0]) * extend / head
  px[n-1] = sx[m-1] + (sx[m-1]-sx[m-2]) * extend / tail; py[n-1] = sy[m-1] + (sy[m-1]-sy[m-2]) * extend / tail
  let count = 0, best = Infinity, x = 0, y = 0
  for (let i = 0; i < n - 3; i++) {
    const ax = px[i], ay = py[i], rx = px[i+1]-ax, ry = py[i+1]-ay
    const minX = Math.min(ax, ax+rx), maxX = Math.max(ax, ax+rx), minY = Math.min(ay, ay+ry), maxY = Math.max(ay, ay+ry)
    for (let j = i + 2; j < n - 1; j++) {
      const cx = px[j], cy = py[j], dx = px[j+1], dy = py[j+1]
      if (Math.max(cx, dx) < minX || Math.min(cx, dx) > maxX || Math.max(cy, dy) < minY || Math.min(cy, dy) > maxY) continue
      const sx = dx-cx, sy = dy-cy, den = rx*sy - ry*sx
      if (den === 0) continue
      const qx = cx-ax, qy = cy-ay
      const u = (qx*sy - qy*sx) / den, v = (qx*ry - qy*rx) / den
      if (!(u > 0 && u < 1 && v > 0 && v < 1)) continue
      count++
      const off = Math.abs(i + j + 1 - (n - 1))
      if (off < best) { best = off; x = ax + rx*u; y = ay + ry*u }
    }
  }
  return {count, x, y}
}

interface Shape {shape: GestureShape, center: {x: number, y: number}, radius: number, spin: 1 | -1, turns: number, confidence: number}

function classify(px: Float64Array, py: Float64Array, n: number, reach: number): Shape {
  const theta = new Float64Array(n), ds = new Float64Array(n)
  let turn = 0
  for (let i = 0; i < n - 1; i++) ds[i] = Math.hypot(px[i+1]-px[i], py[i+1]-py[i])
  for (let i = 1; i < n - 1; i++) {
    const ax = px[i]-px[i-1], ay = py[i]-py[i-1], bx = px[i+1]-px[i], by = py[i+1]-py[i]
    if ((ax === 0 && ay === 0) || (bx === 0 && by === 0)) continue
    turn += theta[i] = Math.atan2(ax*by - ay*bx, ax*bx + ay*by)
  }
  // Lobe turning in blocks so tip jitter cancels instead of accumulating.
  let pos = 0, neg = 0
  for (let i = 1; i < n - 1; i += 6) {
    let s = 0
    for (let j = i; j < Math.min(i + 6, n - 1); j++) s += theta[j]
    if (s > 0) pos += s; else neg -= s
  }
  // Corners: local maxima of turning over a window of 2·reach+1 segments.
  const win = new Float64Array(n)
  for (let i = 1; i < n - 1; i++) {
    let s = 0
    for (let j = Math.max(1, i-reach); j <= Math.min(n-2, i+reach); j++) s += theta[j]
    win[i] = s
  }
  const corners: number[] = []
  for (let i = 1; i < n - 1; i++) {
    const a = Math.abs(win[i])
    if (a < L.corner) continue
    let peak = true
    for (let j = Math.max(1, i-2*reach); j <= Math.min(n-2, i+2*reach) && peak; j++) {
      const b = Math.abs(win[j])
      if (b > a || (b === a && j < i)) peak = false
    }
    // A corner stands out from the turning beside it; an evenly bending curve has no corners.
    const d = 2 * reach + 1, side = (Math.abs(win[Math.max(1, i-d)]) + Math.abs(win[Math.min(n-2, i+d)])) / 2
    if (peak && a - side >= 0.6 * L.corner) corners.push(win[i])
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, mx = 0, my = 0
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]); minY = Math.min(minY, py[i]); maxY = Math.max(maxY, py[i])
    mx += px[i] / n; my += py[i] / n
  }
  const diag = Math.hypot(maxX-minX, maxY-minY) || 1
  const gap = Math.hypot(px[n-1]-px[0], py[n-1]-py[0])
  const closed = gap <= L.closedGap * diag
  const spin = sign(turn), turns = Math.abs(turn) / TAU
  const cross = crossings(px, py, 0.04 * diag), crossCount = cross.count
  const centroid = {x: mx, y: my}
  const extentFrom = (c: {x: number, y: number}) => {
    let r = 0
    for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(px[i]-c.x, py[i]-c.y))
    return r
  }
  const result = (shape: GestureShape, center: {x: number, y: number}, radius: number, confidence: number, s: 1 | -1 = spin): Shape =>
    ({shape, center, radius, spin: s, turns, confidence: Math.max(0.05, clamp01(confidence))})

  const sharp = corners.filter(c => Math.abs(c) >= 1.8).length
  if (crossCount >= 1 && pos >= L.eightLobe && neg >= L.eightLobe && Math.abs(turn) < 0.75 * Math.PI && sharp <= 2) {
    const balance = Math.min(pos, neg) / Math.max(pos, neg)
    const center = {x: cross.x, y: cross.y}
    let first = 0
    for (let i = 1; i < n - 1 && !first; i++) if (Math.abs(win[i]) > 0.3) first = win[i]
    return result('figure-eight', center, extentFrom(center), balance * Math.min(1, Math.min(pos, neg) / (1.2 * Math.PI)), sign(first))
  }

  let alternations = 0
  for (let i = 1; i < corners.length; i++) if (sign(corners[i]) !== sign(corners[i-1])) alternations++
  const meanCorner = corners.reduce((s, c) => s + Math.abs(c), 0) / (corners.length || 1)
  const zig2 = corners.length === 2 && alternations === 1 && corners.every(c => Math.abs(c) >= L.sharpCorner)
  const zigN = corners.length >= 3 && alternations >= corners.length - 1 - Math.floor((corners.length - 1) / 4)
  if ((zig2 || zigN) && turns < 0.75 && !closed) {
    return result('zigzag', centroid, extentFrom(centroid), Math.min(1, meanCorner / 2) * alternations / (corners.length - 1), sign(corners[0]))
  }

  if (turns >= L.spiralTurns) {
    // Mean radius of curvature over the first and last full lap.
    let acc = 0, firstEnd = 0, lastStart = 0
    const total = Math.abs(turn)
    for (let i = 1; i < n - 1; i++) {
      acc += theta[i] * spin
      if (!firstEnd && acc >= TAU) firstEnd = i
      if (!lastStart && acc >= total - TAU) lastStart = i
    }
    firstEnd ||= n - 1
    let lenFirst = 0, lenLast = 0
    for (let i = 0; i < firstEnd; i++) lenFirst += ds[i]
    for (let i = lastStart; i < n - 1; i++) lenLast += ds[i]
    const ratio = lenLast / (lenFirst || 1)
    if (ratio >= L.spiralRatio || ratio <= 1 / L.spiralRatio) {
      const inward = ratio < 1
      const [from, to] = inward ? [lastStart, n] : [0, firstEnd + 1]
      let cx = 0, cy = 0
      for (let i = from; i < to; i++) { cx += px[i] / (to - from); cy += py[i] / (to - from) }
      const center = {x: cx, y: cy}
      const margin = Math.abs(Math.log(ratio)) / Math.log(L.spiralRatio) - 1
      return result(inward ? 'spiral-in' : 'spiral-out', center, extentFrom(center), 0.6 + margin * 0.8)
    }
  }

  const fit = fitCircle(px, py)
  let err = Infinity
  if (fit.ok) {
    let e = 0
    for (let i = 0; i < n; i++) { const d = Math.hypot(px[i]-fit.cx, py[i]-fit.cy) - fit.r; e += d*d }
    err = Math.sqrt(e / n) / fit.r
  }
  const fitCenter = {x: fit.cx, y: fit.cy}
  // Polygons: a few same-sign corners per turn, counting the corner hidden where a closed stroke meets its start.
  let roundCorners = corners.filter(c => sign(c) === spin).length
  if (closed) {
    const k = Math.min(reach, n - 1), ax = px[n-1]-px[n-1-k], ay = py[n-1]-py[n-1-k], bx = px[k]-px[0], by = py[k]-py[0]
    const close = Math.atan2(ax*by - ay*bx, ax*bx + ay*by)
    if (Math.abs(close) >= L.corner && sign(close) === spin) roundCorners++
  }
  const polygon = roundCorners >= 3 && roundCorners <= 5.5 * Math.max(1, turns)
  const wound = turns >= L.circleTurns || (turns >= L.closedCircleTurns && gap <= 0.45 * fit.r)
  if (fit.ok && wound && err <= L.circleError && !polygon) {
    return result('circle', fitCenter, fit.r, (1 - 0.5 * err / L.circleError) * Math.min(1, turns / 0.95))
  }
  if (closed || turns >= L.circleTurns || (crossCount >= 1 && turns >= 0.5)) {
    const confidence = closed ? 0.8 - gap / diag : 0.5
    return result('loop', centroid, extentFrom(centroid), confidence)
  }

  // Open strokes: bulge against the chord separates arcs from lines and tolerates end hooks.
  const chord = gap || 1, ux = (px[n-1]-px[0]) / chord, uy = (py[n-1]-py[0]) / chord
  let bulge = 0, side = 0, spread = 0
  for (let i = 0; i < n; i++) {
    const h = (px[i]-px[0]) * uy - (py[i]-py[0]) * ux
    if (Math.abs(h) > Math.abs(bulge)) bulge = h
    side += h; spread += Math.abs(h)
  }
  const sagitta = Math.abs(bulge) / chord
  // Share of the stroke's offset from its chord that lies on one side; an S-curve scores near zero.
  const oneSided = Math.abs(side) / (spread || 1)
  if (sagitta >= L.arcSagitta && Math.abs(turn) >= 0.4 && oneSided >= 0.6 && fit.ok) {
    return result('arc', fitCenter, fit.r, Math.min(1, sagitta / (2 * L.arcSagitta)) * oneSided * (1 - Math.min(1, err)))
  }
  const center = {x: (px[0] + px[n-1]) / 2, y: (py[0] + py[n-1]) / 2}
  const lineSpin = Math.abs(turn) > 1e-6 ? spin : side !== 0 ? sign(-side) : 1
  return result('line', center, gap / 2, sagitta < L.arcSagitta ? 1 - 0.6 * sagitta / L.arcSagitta : 0.3 * (1 - sagitta), lineSpin)
}

/**
 * Classify a freehand stroke. Throws a RangeError when no sample has finite coordinates.
 * Timestamps that go backwards are clamped to the previous sample; missing ones reuse it.
 */
export function gesturePath(points: readonly GestureSample[]): GestureAnalysis {
  const s = clean(points)
  const {x, y, t, m} = s
  const duration = t[m-1] - t[0]
  let length = 0, extent = 0
  for (let i = 1; i < m; i++) {
    length += Math.hypot(x[i]-x[i-1], y[i]-y[i-1])
    extent = Math.max(extent, Math.hypot(x[i]-x[0], y[i]-y[0]))
  }
  const speed = duration > 0 ? length / duration * 1000 : 0
  if (extent <= L.slopPx) {
    let cx = 0, cy = 0, radius = 0
    for (let i = 0; i < m; i++) { cx += x[i] / m; cy += y[i] / m }
    for (let i = 0; i < m; i++) radius = Math.max(radius, Math.hypot(x[i]-cx, y[i]-cy))
    const hold = duration >= L.holdMs
    const timing = Math.min(1, Math.abs(duration - L.holdMs) / L.holdMs)
    return {
      shape: hold ? 'hold' : 'tap', center: {x: cx, y: cy}, radius, spin: 1, length, duration, speed,
      vx: 0, vy: 0, turns: 0, confidence: Math.max(0.05, clamp01(0.5 + 0.5 * Math.min(timing, 1 - extent / L.slopPx) + 0.25 * (1 - extent / L.slopPx))),
    }
  }
  const [vx, vy] = release(s)
  const {px, py, n, reach} = resample(s, extent)
  const shape = classify(px, py, n, reach)
  return {...shape, length, duration, speed, vx, vy}
}
