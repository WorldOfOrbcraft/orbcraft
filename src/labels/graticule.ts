// Graticule labels as layout requests (#108, #112): on a globe only where the graticule is drawn, on any map where its
// lines leave the canvas, and on plane charts (a plate carrée chart, a polar chart) drawn by any function of
// longitude and latitude, not only by a d3 projection.
import type {GraticuleLine} from '../guides/graticule'
import {graticuleText} from '../guides/graticule'
import type {LabelProjection} from './candidates'
import {labelProjector} from './candidates'
import type {LabelRequest} from './layout'

/** What a graticule label request carries back: the line's kind and value, its text, and each candidate's position. */
export interface GraticuleLabelData {
  kind: 'meridian' | 'parallel'
  value: number
  text: string
  /** Longitude, latitude of each candidate, in turn (`[lon0, lat0, lon1, lat1, ...]`). */
  positions: Float64Array
  /** Where each candidate stands: 0 on the line, 1–4 at the canvas's bottom, top, left, right edge. */
  edges: Uint8Array
  /**
   * Under `seamLabels: 'both'` (0.18.0), on each of the two requests of a meridian the map shows at two edges (its
   * seam): which of the two this is, by where its candidates lie (`left` the one further left). A page runs the text
   * inwards from that edge.
   */
  side?: 'left' | 'right'
}

export interface GraticuleRequestOptions {
  /** Size of a label's text in pixels (`[width, height]`), measured by the page. */
  measure: (text: string, line: GraticuleLine) => readonly [width: number, height: number]
  /**
   * The canvas, `[[x0, y0], [x1, y1]]` in the projection's pixels. With it, a line that leaves the canvas gets a
   * candidate just inside each edge it crosses (meridians at the bottom first, then top; parallels at the left first,
   * then right), and candidates on the line must lie inside it.
   */
  extent?: readonly [readonly [number, number], readonly [number, number]]
  /** Gap between an edge and a label there, in pixels (default 2). */
  inset?: number
  /** Meridians' labels on the line are cheapest nearest this latitude; without it, lowest on the canvas first. */
  meridianLatitude?: number
  /** Parallels' labels on the line are cheapest nearest this longitude; without it, leftmost on the canvas first. */
  parallelLongitude?: number
  /** Label only meridians that are multiples of the first (degrees) and parallels that are multiples of the second. */
  step?: readonly [longitude: number, latitude: number]
  /** At most this many candidates on each line, besides those at the edges (default 16). */
  samples?: number
  /** Category of the requests (default `graticule`). */
  kind?: string
  /** Added to each request's priority, which is higher for rounder values (90° before 30° before 10°...). */
  priority?: number
  /** Edge candidates cost 0–0.5 and those on the line 1–2; this replaces the 1 (default 1): 0 lets the line win. */
  lineCost?: number
  /**
   * `both` (0.18.0): a meridian that the map shows at two places, on either side of its seam (±180° of an unrotated
   * world map, the meridian opposite the centre of a turned one, ±180° at both ends of a linear plane chart), gets a
   * request for each side, so the edge without one does not end at an orphan 150°E. A meridian is on the seam when
   * moving it a millionth of a degree east and west puts its positions more than half a pixel apart. Each of the two
   * carries `side`, and its candidates stand beside the line on that side (moved in by half the label and `inset`), so
   * that a seam on the canvas's edge is labelled too. Default `one`: one request per line, as in 0.17.0.
   */
  seamLabels?: 'one' | 'both'
  /**
   * Least gap between a graticule label's box and every label placed before it, in pixels, or `[across, down]`
   * (0.18.0, #16): the requests' `gap`, in place of the layout's.
   */
  minSpacingPx?: number | readonly [x: number, y: number]
}

const ROUND = [90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01]
const multiple = (value: number, m: number) => Math.abs(value / m - Math.round(value / m)) < 1e-9
const rank = (value: number) => {
  const k = ROUND.findIndex(m => multiple(value, m))
  return k < 0 ? ROUND.length : k
}
const BOTTOM = 1, TOP = 2, LEFT = 3, RIGHT = 4
/** How far a meridian is moved to find whether it lies on the map's seam (as `graticuleLabels` does). */
const SEAM_NUDGE = 1e-6
const wrapLon = (lon: number) => lon > 180 ? lon - 360 : lon < -180 ? lon + 360 : lon

/**
 * One layout request for each line of a graticule (`graticule()` of /guides), with candidates only where the line is
 * drawn: a position the projection puts nowhere, or a d3 projection clips away (the far hemisphere of a globe), has
 * none (#108: the defaults of `graticuleLabels` label positions there). `project` is a d3 projection or any function
 * of longitude and latitude to pixels, such as a polar chart's (#108) or a plate carrée chart's (#112). Lines with no
 * candidate get no request. Inputs are not changed.
 */
export function graticuleLabelRequests(lines: readonly GraticuleLine[], project: LabelProjection, options: GraticuleRequestOptions):
  LabelRequest<GraticuleLabelData>[] {
  const to = labelProjector(project), extent = options.extent, inset = options.inset ?? 2, steps = options.step
  const samples = Math.max(1, options.samples ?? 16), kind = options.kind ?? 'graticule', bonus = options.priority ?? 0
  const lineCost = options.lineCost ?? 1, seams = options.seamLabels === 'both', spacing = options.minSpacingPx
  if (steps && !(steps[0] > 0 && steps[1] > 0)) throw new RangeError('graticuleLabelRequests: steps must be positive')
  const [x0, y0] = extent ? extent[0] : [-Infinity, -Infinity], [x1, y1] = extent ? extent[1] : [Infinity, Infinity]
  const inside = (x: number, y: number) => x > x0 + 0.5 && x < x1 - 0.5 && y > y0 + 0.5 && y < y1 - 0.5
  const requests: LabelRequest<GraticuleLabelData>[] = []
  for (const line of lines) {
    const {kind: lineKind, value} = line.properties, meridian = lineKind === 'meridian'
    if (steps && !multiple(value, steps[meridian ? 0 : 1])) continue
    const text = graticuleText(lineKind, value), [width, height] = options.measure(text, line)
    const w = width / 2, h = height / 2
    // One request from the line's positions as given, or (on a seam) one from each side.
    const build = (coords: readonly number[][], side?: 'left' | 'right'): void => {
      // A side of a seam: the line moved in from the seam by half the label and the inset, so the label stands beside it.
      const n = coords.length, xs = new Float64Array(n), ys = new Float64Array(n), shift = side ? (side === 'left' ? 1 : -1) * (w + inset) : 0
      for (let i = 0; i < n; i++) {
        const at = to(coords[i] as [number, number])
        xs[i] = at ? at[0] + shift : NaN; ys[i] = at ? at[1] : NaN
      }
      const cand: number[] = [], pos: number[] = [], edge: number[] = []
      const push = (x: number, y: number, cost: number, lon: number, lat: number, side: number) => {
        cand.push(x, y, cost); pos.push(lon, lat); edge.push(side)
      }
      // Where the line crosses the canvas's edge: a candidate just inside it.
      if (extent) for (let i = 1; i < n; i++) {
        const ax = xs[i - 1], ay = ys[i - 1], bx = xs[i], by = ys[i]
        if (!(ax === ax && bx === bx)) continue
        const a = inside(ax, ay), b = inside(bx, by)
        if (a === b) continue
        // The crossing: the inside end moved out along the segment to the first edge it meets.
        const [ix, iy, ox, oy] = a ? [ax, ay, bx, by] : [bx, by, ax, ay]
        let t = Infinity, side = 0
        const dx = ox - ix, dy = oy - iy
        if (dy > 0 && (y1 - iy) / dy < t) {t = (y1 - iy) / dy; side = BOTTOM}
        if (dy < 0 && (y0 - iy) / dy < t) {t = (y0 - iy) / dy; side = TOP}
        if (dx < 0 && (x0 - ix) / dx < t) {t = (x0 - ix) / dx; side = LEFT}
        if (dx > 0 && (x1 - ix) / dx < t) {t = (x1 - ix) / dx; side = RIGHT}
        if (!side || t > 1 + 1e-9) continue
        const cx = ix + dx * t, cy = iy + dy * t
        const [lonA, latA] = coords[a ? i - 1 : i], [lonB, latB] = coords[a ? i : i - 1]
        const lon = lonA + (lonB - lonA) * t, lat = latA + (latB - latA) * t
        const clampX = (x: number) => Math.min(Math.max(x, x0 + inset + w), x1 - inset - w)
        const clampY = (y: number) => Math.min(Math.max(y, y0 + inset + h), y1 - inset - h)
        const preferred = meridian ? (side === BOTTOM ? 0 : side === TOP ? 0.25 : 0.5) : (side === LEFT ? 0 : side === RIGHT ? 0.25 : 0.5)
        if (side === BOTTOM) push(clampX(cx), y1 - inset - h, preferred, lon, lat, side)
        else if (side === TOP) push(clampX(cx), y0 + inset + h, preferred, lon, lat, side)
        else if (side === LEFT) push(x0 + inset + w, clampY(cy), preferred, lon, lat, side)
        else push(x1 - inset - w, clampY(cy), preferred, lon, lat, side)
      }
      // On the line: at most `samples` of its drawn positions on the canvas, cheapest nearest the preferred one.
      let shown = 0
      for (let i = 0; i < n; i++) if (xs[i] === xs[i] && inside(xs[i] - w, ys[i] - h) && inside(xs[i] + w, ys[i] + h)) shown++
      if (shown) {
        const stride = Math.max(1, Math.ceil(shown / samples)), span = extent ? [x1 - x0, y1 - y0] : null
        let lowY = -Infinity, leftX = Infinity, highY = Infinity, rightX = -Infinity
        if (!span) for (let i = 0; i < n; i++) if (xs[i] === xs[i]) {
          lowY = Math.max(lowY, ys[i]); highY = Math.min(highY, ys[i]); leftX = Math.min(leftX, xs[i]); rightX = Math.max(rightX, xs[i])
        }
        let seen = 0
        for (let i = 0; i < n; i++) {
          const x = xs[i], y = ys[i]
          if (!(x === x && inside(x - w, y - h) && inside(x + w, y + h))) continue
          if (seen++ % stride) continue
          const [lon, lat] = coords[i]
          let away: number
          if (meridian && options.meridianLatitude !== undefined) away = Math.abs(lat - options.meridianLatitude) / 180
          else if (!meridian && options.parallelLongitude !== undefined) away = Math.abs(((lon - options.parallelLongitude) % 360 + 540) % 360 - 180) / 180
          else if (meridian) away = span ? (y1 - y) / span[1] : lowY > highY ? (lowY - y) / (lowY - highY) : 0
          else away = span ? (x - x0) / span[0] : rightX > leftX ? (x - leftX) / (rightX - leftX) : 0
          push(x, y, lineCost + Math.min(1, Math.max(0, away)), lon, lat, 0)
        }
      }
      if (!cand.length) return
      const request: LabelRequest<GraticuleLabelData> = {kind, priority: bonus - rank(value), width, height, candidates: Float64Array.from(cand),
        data: {kind: lineKind, value, text, positions: Float64Array.from(pos), edges: Uint8Array.from(edge)}}
      if (side) request.data!.side = side
      if (spacing !== undefined) request.gap = spacing
      requests.push(request)
    }
    const coords = line.geometry.coordinates
    if (seams && meridian) {
      // The line a millionth of a degree west and east of itself: on the seam, the map puts the two far apart.
      const west = coords.map(p => [wrapLon(p[0] - SEAM_NUDGE), p[1]]), east = coords.map(p => [wrapLon(p[0] + SEAM_NUDGE), p[1]])
      let split = 0, westX = 0, eastX = 0
      for (let i = 0; !split && i < coords.length; i++) {
        if (Math.abs(coords[i][1]) > 89) continue
        const a = to(west[i] as [number, number]), b = to(east[i] as [number, number])
        if (a && b) {split = Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.5 ? 1 : -1; westX = a[0]; eastX = b[0]}
      }
      if (split > 0) {
        // Each side as the map puts it: the line just west of the seam stands right of the one just east, unless mirrored.
        build(west, westX > eastX ? 'right' : 'left'); build(east, westX > eastX ? 'left' : 'right')
        continue
      }
    }
    build(coords)
  }
  return requests
}

/**
 * The lines of a graticule as drawn by `project` on the canvas, for a chart that has no d3 projection to draw them
 * with (a polar chart, a plate carrée chart of a frame): each line's runs of pixels `[x0, y0, x1, y1, ...]`, broken
 * where the projection puts a position nowhere or a d3 projection clips it away. A page strokes each run
 * (`moveTo` the first pixel, `lineTo` the rest). Lines are dense already (`precision` of `graticule()`).
 */
export function graticuleRuns(lines: readonly GraticuleLine[], project: LabelProjection): {line: GraticuleLine; runs: Float64Array[]}[] {
  const to = labelProjector(project), out: {line: GraticuleLine; runs: Float64Array[]}[] = []
  for (const line of lines) {
    const runs: Float64Array[] = []
    let run: number[] = []
    for (const p of line.geometry.coordinates) {
      const at = to(p as [number, number])
      if (at) {run.push(at[0], at[1]); continue}
      if (run.length >= 4) runs.push(Float64Array.from(run))
      run = []
    }
    if (run.length >= 4) runs.push(Float64Array.from(run))
    if (runs.length) out.push({line, runs})
  }
  return out
}
