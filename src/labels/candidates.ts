// Candidate generators for labels at points and along lines, and the projector they share with the region and
// graticule generators. A generator is any function that returns `LabelCandidates`: a page adds its own without
// changing the library.
import {streamProbe, type ProbeProjection} from '../core/streamProbe'
import type {LabelCandidates} from './layout'

/** What `LabelProjection.stream` is handed: the part of a d3 `GeoStream` that the labels use. */
export interface LabelStreamSink {
  point(x: number, y: number, z?: number): void
  lineStart(): void
  lineEnd(): void
  polygonStart(): void
  polygonEnd(): void
  sphere?(): void
}

/**
 * Where a position goes on the canvas, in pixels, or null where it is not drawn. A d3 `GeoProjection` is one, and
 * type-checks as one (0.19.0, #116: `stream` is a method, so its parameter is compared both ways). Any function of longitude and latitude (or the plane's units) to pixels is one too.
 */
export interface LabelProjection {
  (point: [number, number]): [number, number] | null
  /** A d3 projection's stream: positions its clipping cuts away reach the sink nowhere. */
  stream?(sink: LabelStreamSink): {point(x: number, y: number, z?: number): void}
}

/** A position to its pixel as drawn, or null: what `labelProjector` returns. */
export type LabelProjector = (point: readonly [number, number]) => [number, number] | null

/** Options of `labelProjector` (0.20.0). */
export interface LabelProjectorOptions {
  /**
   * True (#170): a position that only the clip rectangle (`clipExtent`) cuts away still gets its pixel, off the canvas;
   * hidden means beyond the clip angle, on the far side or outside the projection's own clipping only. Projections
   * made for a viewport (`createProjection`, camera models) clip to the canvas, so without this a line is never seen
   * leaving it. The projection's clip rectangle is taken off while the stream is made and put back (the projection is
   * left as it was). Default false, as 0.19.0.
   */
  offCanvas?: boolean
}

/**
 * The pixel of a position as it is drawn: a projection with a `stream` (a d3 projection) puts a position its clipping
 * cuts away (the far side of a globe, beyond a clip angle or clip extent; with `offCanvas`, not the clip extent) nowhere;
 * any other function as it says. Non-finite pixels are nowhere. Positions are longitude, latitude in degrees, or the
 * plane's own units.
 */
export function labelProjector(project: LabelProjection, options: LabelProjectorOptions = {}): LabelProjector {
  // Off the canvas (0.20.0, #170): the stream is made without the clip rectangle, which is put back at once.
  return streamProbe(project as ProbeProjection, {offCanvas: options.offCanvas}).project as LabelProjector
}

/**
 * A line of positions as drawn on the canvas (0.25.0): runs of pixels `[x0, y0, x1, y1, ...]`, broken where `to` puts
 * a position nowhere and where two neighbours land more than `maxJump` pixels apart (a map's seam; default Infinity).
 * Runs of one point are dropped. The positions are not changed.
 */
export function labelLineRuns(positions: readonly (readonly number[])[], to: LabelProjector, maxJump = Infinity): Float64Array[] {
  const runs: Float64Array[] = []
  let run: number[] = []
  const end = () => {if (run.length >= 4) runs.push(Float64Array.from(run)); run = []}
  for (const p of positions) {
    const at = to(p as unknown as readonly [number, number])
    if (!at) {end(); continue}
    if (run.length && Math.hypot(at[0] - run[run.length - 2], at[1] - run[run.length - 1]) > maxJump) end()
    run.push(at[0], at[1])
  }
  end()
  return runs
}

/** The eight places round a point, in the order cartographers prefer them: up right first, straight below last. */
export type PointLabelPosition = 'ne' | 'se' | 'nw' | 'sw' | 'e' | 'w' | 'n' | 's'
export const POINT_LABEL_POSITIONS: readonly PointLabelPosition[] = ['ne', 'se', 'nw', 'sw', 'e', 'w', 'n', 's']

export interface PointLabelOptions {
  /** Distance from the point to the nearest edge of the box, in pixels (default 6: a 3 px marker and a 3 px gap). */
  offset?: number
  /** The places to try, cheapest first (default all eight in `POINT_LABEL_POSITIONS` order); each costs its rank. */
  positions?: readonly PointLabelPosition[]
  /** Added to every cost, so that a page can rank points against one another's fallbacks (default 0). */
  cost?: number
}

/** Candidates for a label of `width` × `height` pixels beside the point at `x`, `y` (pixels). */
export function pointLabelCandidates(x: number, y: number, width: number, height: number, options: PointLabelOptions = {}): Float64Array {
  const d = options.offset ?? 6, positions = options.positions ?? POINT_LABEL_POSITIONS, base = options.cost ?? 0
  const w = width / 2, h = height / 2, diagonal = d * Math.SQRT1_2
  const out = new Float64Array(positions.length * 3)
  for (let k = 0; k < positions.length; k++) {
    const p = positions[k]
    let cx = x, cy = y
    switch (p) {
      case 'ne': cx = x + diagonal + w; cy = y - diagonal - h; break
      case 'se': cx = x + diagonal + w; cy = y + diagonal + h; break
      case 'nw': cx = x - diagonal - w; cy = y - diagonal - h; break
      case 'sw': cx = x - diagonal - w; cy = y + diagonal + h; break
      case 'e': cx = x + d + w; break
      case 'w': cx = x - d - w; break
      case 'n': cy = y - d - h; break
      case 's': cy = y + d + h; break
      default: throw new RangeError(`pointLabelCandidates: unknown position ${String(p)}`)
    }
    out[3 * k] = cx; out[3 * k + 1] = cy; out[3 * k + 2] = base + k
  }
  return out
}

/** Height of the box `placeMapLabels` places (14 px). */
export const MAP_LABEL_HEIGHT = 14
/**
 * What `layoutLabels` needs to place as `placeMapLabels` does (0.26.0, traveller): a 4 px gap between labels and 2 px
 * from the canvas's edges. `layoutLabels(requests, {...MAP_LABEL_LAYOUT, width, height, keepOut})`.
 */
export const MAP_LABEL_LAYOUT = {gap: 4, padding: 2} as const

/**
 * The four places of `placeMapLabels` for a label `width` pixels wide at `x`, `y` (0.26.0, traveller): the box 7 px
 * right of the point and 8 px above it (cost 0), 10 px below it (1), then 7 px left of the point (2, 3), as box centres
 * with those costs. With `MAP_LABEL_LAYOUT` and the labels in the order `placeMapLabels` gets them (one category, equal
 * priority), `layoutLabels` places the same labels at the same places, so a page may switch engines first and change
 * placements in a separate step; `createMapLabels().point(x, y, w, 14, text, {candidates: mapLabelCandidates})` takes it.
 * `height` (default 14) stands in for the box's 14 px.
 */
export function mapLabelCandidates(x: number, y: number, width: number, height = MAP_LABEL_HEIGHT): Float64Array {
  const out = new Float64Array(12)
  for (let attempt = 0; attempt < 4; attempt++) {
    const left = x + (attempt < 2 ? 7 : -width - 7), top = y + (attempt & 1 ? 10 : -8)
    out[3 * attempt] = left + width / 2; out[3 * attempt + 1] = top + height / 2; out[3 * attempt + 2] = attempt
  }
  return out
}

export interface LineLabelOptions {
  /** Pixels along the line between candidates (default the label's width, at least 16). */
  spacing?: number
  /** `on` (default): the box centred on the line; `above`/`below`: the box beside it, this side up on the canvas. */
  side?: 'on' | 'above' | 'below'
  /** Gap between the line and a box beside it (default 2). */
  offset?: number
  /** Added to every cost (default 0). */
  cost?: number
}

/**
 * Candidates for a label of `width` × `height` pixels along a line on the canvas, `[x0, y0, x1, y1, ...]` in pixels:
 * spaced `spacing` apart along it, the middle of the line cheapest (cost 0 there, 1 at its ends). A line shorter than
 * the label has none.
 */
export function lineLabelCandidates(line: ArrayLike<number>, width: number, height: number, options: LineLabelOptions = {}): Float64Array {
  const n = Math.floor(line.length / 2)
  let length = 0
  for (let i = 1; i < n; i++) length += Math.hypot(line[2 * i] - line[2 * i - 2], line[2 * i + 1] - line[2 * i - 1])
  if (!(length >= width) || n < 2) return new Float64Array(0)
  const spacing = Math.max(1, options.spacing ?? Math.max(16, width)), base = options.cost ?? 0
  const side = options.side ?? 'on', dy = side === 'on' ? 0 : (height / 2 + (options.offset ?? 2)) * (side === 'above' ? -1 : 1)
  // Positions from half a label in from each end, centred so the middle of the line is one of them.
  const half = width / 2, room = length - width, steps = Math.floor(room / 2 / spacing)
  const count = 2 * steps + 1, out = new Float64Array(count * 3)
  let segment = 1, start = 0, segmentLength = Math.hypot(line[2] - line[0], line[3] - line[1])
  for (let k = 0; k < count; k++) {
    const s = length / 2 + (k - steps) * spacing
    while (segment < n - 1 && start + segmentLength < s) {
      start += segmentLength; segment++
      segmentLength = Math.hypot(line[2 * segment] - line[2 * segment - 2], line[2 * segment + 1] - line[2 * segment - 1])
    }
    const t = segmentLength > 0 ? (s - start) / segmentLength : 0
    const x = line[2 * segment - 2] + (line[2 * segment] - line[2 * segment - 2]) * t
    const y = line[2 * segment - 1] + (line[2 * segment + 1] - line[2 * segment - 1]) * t
    out[3 * k] = x; out[3 * k + 1] = y + dy
    out[3 * k + 2] = base + (room > 0 ? Math.abs(s - length / 2) / (length / 2 - half) : 0)
  }
  return out
}

/** A shift of a candidate in pixels, `[dx, dy, extraCost]` (0.24.0): right and down are positive. */
export type LabelOffset = readonly [dx: number, dy: number, cost: number]

/**
 * More places for a label (0.24.0): the candidates given, then each shifted by each offset at its cost plus the
 * offset's, offset by offset (`[x, y, cost]` triples, as `LabelCandidates`). A region's name that steps round a city's
 * marker: `offsetLabelCandidates(regionLabelCandidates(...), nudgeOffsets(width, height))`, or the `offsets` option of
 * `regionLabelCandidates` and `visibleRegionLabelCandidates`. The input is not changed.
 */
export function offsetLabelCandidates(candidates: ArrayLike<number>, offsets: readonly LabelOffset[]): Float64Array {
  const n = candidates.length - candidates.length % 3, out = new Float64Array(n * (offsets.length + 1))
  for (let i = 0; i < n; i++) out[i] = candidates[i]
  let k = n
  for (const [dx, dy, extra] of offsets) for (let i = 0; i < n; i += 3) {
    out[k++] = candidates[i] + dx; out[k++] = candidates[i + 1] + dy; out[k++] = candidates[i + 2] + extra
  }
  return out
}

/**
 * Offsets that step a label of `width` × `height` pixels round what covers its place (0.24.0): a line above and below
 * (cost 0.4), a third of its width to either side (0.6), two lines above and below (0.9).
 */
export function nudgeOffsets(width: number, height: number): LabelOffset[] {
  return [[0, -height, 0.4], [0, height, 0.4], [-width / 3, 0, 0.6], [width / 3, 0, 0.6], [0, -2 * height, 0.9], [0, 2 * height, 0.9]]
}
