// Text along a line (0.18.0): each glyph placed on the line and turned with it, and a box round each glyph for the
// collision set (`LabelRequest.parts`), so curved and turned labels share the layout with upright ones without an
// index of turned boxes. A straight two-point line gives a label turned to it.
import {labelLineRuns, labelProjector, type LabelProjection, type LabelProjector} from './candidates'

/** What a page draws a curved label from: per candidate, each glyph's centre and turn. */
export interface CurvedLabelCandidates {
  /** As `LabelRequest.candidates`: the middle of the text, and its cost (lower is better). */
  candidates: Float64Array
  /** For `LabelRequest.parts`: the upright box round each glyph of candidate `c`. */
  parts(candidate: number): Float64Array
  /** Each glyph's centre and turn (radians, clockwise on the canvas) for candidate `c`: `[x0, y0, angle0, x1, ...]`. */
  glyphs(candidate: number): Float64Array
}

export interface CurvedLabelOptions {
  /** Pixels along the line between candidates (default the text's length, at least 16). */
  spacing?: number
  /** Distance from the line to the middle of the glyphs, towards the top of the text (default 0: on the line). */
  offset?: number
  /** Largest turn between neighbouring glyphs, in radians (default π/6): a candidate over a sharper bend is left out. */
  maxTurn?: number
  /** Turn text that would read upside down to run the other way along the line (default true). */
  upright?: boolean
  /** Added to every cost (default 0). */
  cost?: number
}

/**
 * Candidates for text along a line on the canvas, `[x0, y0, x1, y1, ...]` in pixels: glyphs of the given advances
 * (pixels, in reading order) and `height`, spaced `spacing` apart along the line, the middle of the line cheapest
 * (cost 0 there and 1 at its ends, plus the turns along the text over π). A line shorter than the text, or bending
 * more than `maxTurn` between two glyphs everywhere, has none. Give the result to a request as it is:
 * `{kind: 'line', width, height, ...curvedLabelCandidates(line, advances, height), data}`.
 */
export function curvedLabelCandidates(line: ArrayLike<number>, advances: ArrayLike<number>, height: number, options: CurvedLabelOptions = {}): CurvedLabelCandidates {
  const n = Math.floor(line.length / 2), count = advances.length
  // Distance along the line to each point.
  const along = new Float64Array(Math.max(n, 1))
  for (let i = 1; i < n; i++) along[i] = along[i - 1] + Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1])
  const length = n ? along[n - 1] : 0
  let size = 0
  for (let g = 0; g < count; g++) size += advances[g]
  const empty: CurvedLabelCandidates = {candidates: new Float64Array(0), parts: () => new Float64Array(0), glyphs: () => new Float64Array(0)}
  if (n < 2 || !count || !(length >= size)) return empty
  const spacing = Math.max(1, options.spacing ?? Math.max(16, size)), offset = options.offset ?? 0
  const maxTurn = options.maxTurn ?? Math.PI / 6, upright = options.upright ?? true, base = options.cost ?? 0
  const room = length - size, steps = Math.floor(room / 2 / spacing)
  // The point at distance s along the line (clamped to it), into at[0], at[1].
  let segment = 1
  const at = new Float64Array(2)
  const point = (s: number) => {
    if (s <= 0) {at[0] = line[0]; at[1] = line[1]; return}
    if (s >= length) {at[0] = line[2 * n - 2]; at[1] = line[2 * n - 1]; return}
    if (along[segment - 1] > s) segment = 1
    while (segment < n - 1 && along[segment] < s) segment++
    const span = along[segment] - along[segment - 1], t = span > 0 ? (s - along[segment - 1]) / span : 0
    at[0] = line[2 * segment - 2] + (line[2 * segment] - line[2 * segment - 2]) * t
    at[1] = line[2 * segment - 1] + (line[2 * segment + 1] - line[2 * segment - 1]) * t
  }
  const cands: number[] = [], glyphSets: Float64Array[] = [], partSets: Float64Array[] = []
  for (let k = -steps; k <= steps; k++) {
    const start = room / 2 + k * spacing
    // Reading direction: from start to end of the stretch, or back along it when that runs leftwards.
    point(start)
    const sx = at[0]
    point(start + size)
    const flip = upright && at[0] < sx
    const glyphs = new Float64Array(count * 3), parts = new Float64Array(count * 4)
    let previous = NaN, turns = 0, ok = true, done = 0
    for (let g = 0; ok && g < count; g++) {
      const a = advances[g], mid = done + a / 2
      done += a
      // Glyph g from its two ends on the line: its middle and its turn.
      const s0 = flip ? start + size - mid - a / 2 : start + mid - a / 2, s1 = s0 + a
      point(s0)
      const ax = at[0], ay = at[1]
      point(s1)
      let angle = Math.atan2(at[1] - ay, at[0] - ax)
      if (flip) angle += angle > 0 ? -Math.PI : Math.PI
      if (previous === previous) {
        let turn = Math.abs(angle - previous)
        if (turn > Math.PI) turn = 2 * Math.PI - turn
        if (turn > maxTurn) ok = false
        turns += turn
      }
      previous = angle
      const sin = Math.sin(angle), cos = Math.cos(angle)
      const x = (ax + at[0]) / 2 + offset * sin, y = (ay + at[1]) / 2 - offset * cos
      glyphs[3 * g] = x; glyphs[3 * g + 1] = y; glyphs[3 * g + 2] = angle
      const hx = Math.abs(cos) * a / 2 + Math.abs(sin) * height / 2, hy = Math.abs(sin) * a / 2 + Math.abs(cos) * height / 2
      parts[4 * g] = x - hx; parts[4 * g + 1] = y - hy; parts[4 * g + 2] = x + hx; parts[4 * g + 3] = y + hy
    }
    if (!ok) continue
    // The candidate's place: the middle of the text along the line.
    point(start + size / 2)
    cands.push(at[0] + offset * Math.sin(previous), at[1] - offset * Math.cos(previous), base + (room > 0 ? Math.abs(start - room / 2) / (room / 2 + 1e-9) : 0) + turns / Math.PI)
    glyphSets.push(glyphs); partSets.push(parts)
  }
  if (!glyphSets.length) return empty
  return {candidates: Float64Array.from(cands), parts: c => partSets[c], glyphs: c => glyphSets[c]}
}

/** A line in longitude, latitude (or the plane's units) as `curvedLineLabelCandidates` takes it. */
export type CurvedLabelLine =
  | readonly (readonly number[])[]
  | {readonly type: 'LineString'; readonly coordinates: readonly (readonly number[])[]}
  | {readonly type: 'MultiLineString'; readonly coordinates: readonly (readonly (readonly number[])[])[]}

export interface CurvedLineLabelOptions extends CurvedLabelOptions {
  /** Neighbours further apart than this on the canvas break the line (a map's seam), in pixels (default 256). */
  maxJump?: number
  /** As `labelProjector`'s option: positions only the clip rectangle cuts away still get pixels. */
  offCanvas?: boolean
  /**
   * Lettering along a smoothed copy of the line (0.27.0, lovecraft): each point of a run on the canvas becomes the mean of
   * the points within this many pixels of it along the run (the ends stay), so a jagged course (a refined river) does
   * not shake the letters. The line and the drawn course are not changed; the letters follow the copy. Default 0: none.
   */
  smooth?: number
}

/** A run of canvas points `[x0, y0, x1, y1, ...]` with each point the mean of those within `radius` pixels along it; the ends stay. */
export function smoothRun(run: Float64Array, radius: number): Float64Array {
  const n = run.length / 2
  if (!(radius > 0) || n < 3) return run
  const along = new Float64Array(n), sx = new Float64Array(n + 1), sy = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    if (i) along[i] = along[i - 1] + Math.hypot(run[2 * i] - run[2 * i - 2], run[2 * i + 1] - run[2 * i - 1])
    sx[i + 1] = sx[i] + run[2 * i]; sy[i + 1] = sy[i] + run[2 * i + 1]
  }
  const out = Float64Array.from(run)
  // The first and the last point within `at` of along[i] on each side, by bisection (the reach is not monotone).
  const first = (target: number) => {let l = 0, h = n - 1; while (l < h) {const m = (l + h) >> 1; if (along[m] < target) l = m + 1; else h = m} return l}
  const last = (target: number) => {let l = 0, h = n - 1; while (l < h) {const m = (l + h + 1) >> 1; if (along[m] > target) h = m - 1; else l = m} return l}
  for (let i = 1; i < n - 1; i++) {
    // The window is symmetric along the line, cut short near an end so that the run keeps its ends.
    const reach = Math.min(radius, along[i] - along[0], along[n - 1] - along[i])
    const lo = first(along[i] - reach - 1e-9), hi = last(along[i] + reach + 1e-9), count = hi - lo + 1
    out[2 * i] = (sx[hi + 1] - sx[lo]) / count; out[2 * i + 1] = (sy[hi + 1] - sy[lo]) / count
  }
  return out
}

/**
 * Candidates for a river's or a range's name along its line in the frame's positions (0.25.0): the line put on the
 * canvas by `project` (a d3 projection's clipping, the far side of a globe and a seam break it into runs;
 * `labelLineRuns`), then `curvedLabelCandidates` along each run, the runs' candidates together. Give the result to a
 * request as `curvedLabelCandidates`' is. The line is not changed.
 */
export function curvedLineLabelCandidates(line: CurvedLabelLine, project: LabelProjection | LabelProjector, advances: ArrayLike<number>, height: number,
  options: CurvedLineLabelOptions = {}): CurvedLabelCandidates {
  const to = 'stream' in project && typeof project.stream === 'function' ? labelProjector(project as LabelProjection, {offCanvas: options.offCanvas}) : project as LabelProjector
  const parts = Array.isArray(line) ? [line as readonly (readonly number[])[]]
    : (line as {type: string}).type === 'LineString' ? [(line as {coordinates: readonly (readonly number[])[]}).coordinates]
    : (line as {coordinates: readonly (readonly (readonly number[])[])[]}).coordinates
  const cands: number[] = [], boxes: Float64Array[] = [], glyphs: Float64Array[] = []
  for (const positions of parts) for (const run of labelLineRuns(positions, to, options.maxJump ?? 256)) {
    const found = curvedLabelCandidates(options.smooth ? smoothRun(run, options.smooth) : run, advances, height, options), m = found.candidates.length / 3
    for (let c = 0; c < m; c++) {
      cands.push(found.candidates[3 * c], found.candidates[3 * c + 1], found.candidates[3 * c + 2])
      boxes.push(found.parts(c)); glyphs.push(found.glyphs(c))
    }
  }
  return {candidates: Float64Array.from(cands), parts: c => boxes[c] ?? new Float64Array(0), glyphs: c => glyphs[c] ?? new Float64Array(0)}
}

/** The glyphs of a text (by code point) and their advances as `measure` gives them (`ctx.measureText(g).width`). */
export function glyphAdvances(text: string, measure: (glyph: string) => number): {glyphs: string[]; advances: Float64Array} {
  const glyphs = Array.from(text)
  return {glyphs, advances: Float64Array.from(glyphs, measure)}
}

/** How `drawGlyphs` draws (0.26.0). */
export interface DrawGlyphsOptions {
  /** A halo under each glyph (`strokeText` in this colour before the fill), for names over busy fills (continent). Default none. */
  halo?: string
  /** The halo's width in pixels (default 3). */
  haloWidth?: number
}

/** Draws glyphs where `CurvedLabelCandidates.glyphs` puts them: each centred and turned, in the context's fill style and font; with a `halo`, outlined first. */
export function drawGlyphs(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, glyphs: readonly string[], placed: ArrayLike<number>, options: DrawGlyphsOptions = {}): void {
  ctx.save()
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
  const m = ctx.getTransform()
  for (let g = 0; g < glyphs.length; g++) {
    ctx.setTransform(m)
    ctx.translate(placed[3 * g], placed[3 * g + 1])
    ctx.rotate(placed[3 * g + 2])
    if (options.halo) {
      ctx.save()
      ctx.lineWidth = options.haloWidth ?? 3; ctx.lineJoin = 'round'; ctx.strokeStyle = options.halo
      ctx.strokeText(glyphs[g], 0, 0)
      ctx.restore()
    }
    ctx.fillText(glyphs[g], 0, 0)
  }
  ctx.restore()
}
