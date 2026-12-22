import type {MultiPolygon, Position} from '../../core/geojson'
import {douglasPeucker} from '../../geometry/simplify'

/**
 * Map-plane geometry for `reliefSvg`: the equirectangular frame, polylines in pixels, Douglas–Peucker on screen and
 * path data written as one absolute move and relative steps on a fixed grid of 10^-decimals px, so rounding never
 * drifts along a long line. Inputs are never modified.
 */
export type Pt = [number, number]

export interface Frame {
  west: number; south: number; east: number; north: number
  /** Map rectangle in pixels. */
  left: number; top: number; width: number; height: number
  /** Pixels per degree, east and north. */
  kx: number; ky: number
}

export const projectX = (f: Frame, lon: number) => f.left + (Math.min(f.east, Math.max(f.west, lon)) - f.west) * f.kx
export const projectY = (f: Frame, lat: number) => f.top + (f.north - Math.min(f.north, Math.max(f.south, lat))) * f.ky

/** A traced line in pixels, clamped to the map rectangle, without repeated points; a closed one has no closing duplicate. */
export interface Run {pts: Pt[]; closed: boolean}

export function toRun(f: Frame, line: readonly Position[], closed: boolean): Run | null {
  const pts: Pt[] = []
  const n = closed && line.length > 1 && line[0][0] === line[line.length - 1][0] && line[0][1] === line[line.length - 1][1] ? line.length - 1 : line.length
  for (let i = 0; i < n; i++) {
    const x = projectX(f, line[i][0]), y = projectY(f, line[i][1]), last = pts[pts.length - 1]
    if (!last || last[0] !== x || last[1] !== y) pts.push([x, y])
  }
  if (closed && pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop()
  return pts.length >= (closed ? 3 : 2) ? {pts, closed} : null
}

export function ringsOf(f: Frame, area: MultiPolygon): Run[] {
  const out: Run[] = []
  for (const polygon of area.coordinates) for (const ring of polygon) {
    const run = toRun(f, ring, true)
    if (run) out.push(run)
  }
  return out
}

export const lengthOf = (pts: readonly Pt[], closed = false) => {
  let s = 0
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  return closed && pts.length > 1 ? s + Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) : s
}

function areaOf(pts: readonly Pt[]): number {
  let s = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1])
  return Math.abs(s) / 2
}

export interface Pen {tolerance: number; decimals: number; minArea: number}

/** The run after Douglas–Peucker at the pen's tolerance, or null when it is too small to draw. */
export function simplified(run: Run, pen: Pen): Pt[] | null {
  let pts = run.pts
  if (pen.tolerance > 0 && pts.length > (run.closed ? 3 : 2)) {
    const keep = douglasPeucker(pts, pen.tolerance, run.closed ? {ring: true} : {})
    pts = pts.filter((_, i) => keep[i])
  }
  if (run.closed && (pts.length < 3 || areaOf(pts) < pen.minArea)) return null
  return pts.length >= (run.closed ? 3 : 2) ? pts : null
}

function number(q: number, decimals: number, scale: number): string {
  if (q === 0) return '0'
  const a = Math.abs(q), whole = Math.floor(a / scale), part = a - whole * scale
  let s = whole ? String(whole) : ''
  if (part) s += '.' + String(part).padStart(decimals, '0').replace(/0+$/, '')
  else if (!whole) s = '0'
  return q < 0 ? '-' + s : s
}

/** Path data of runs; `points` counts the vertices written. Runs that collapse on the pen's grid are left out. */
export function pathData(runs: readonly Run[], pen: Pen): {d: string; points: number; paths: number} {
  const scale = 10 ** pen.decimals
  let d = '', points = 0, paths = 0
  for (const run of runs) {
    const pts = simplified(run, pen)
    if (!pts) continue
    let px = Math.round(pts[0][0] * scale), py = Math.round(pts[0][1] * scale), body = '', kept = 1
    const first = [px, py]
    for (let i = 1; i < pts.length; i++) {
      const qx = Math.round(pts[i][0] * scale), qy = Math.round(pts[i][1] * scale)
      if (qx === px && qy === py) continue
      const a = number(qx - px, pen.decimals, scale), b = number(qy - py, pen.decimals, scale)
      body += (body ? ' ' : '') + a + (b[0] === '-' ? '' : ' ') + b
      px = qx; py = qy; kept++
    }
    if (run.closed && px === first[0] && py === first[1]) kept--
    if (kept < (run.closed ? 3 : 2)) continue
    d += 'M' + number(first[0], pen.decimals, scale) + ' ' + number(first[1], pen.decimals, scale) + 'l' + body + (run.closed ? 'z' : '')
    points += kept; paths++
  }
  return {d, points, paths}
}
