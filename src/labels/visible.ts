// Region labels from the part of a region that is on the canvas (0.19.0, #152): the region put on the canvas, cut to
// the canvas, and the pole of inaccessibility of what is left, in pixels. For a view zoomed in on a corner of a large
// region, whose anchors (`regionLabelAnchors`) all lie off the canvas.
import type {LabelOffset, LabelProjection, LabelProjector} from './candidates'
import {offsetLabelCandidates} from './candidates'
import type {Position} from '../core/geojson'
import type {RegionLabelSource} from './regions'
import {flatRingsOfRuns, poleOfInaccessibility} from '../geometry/planar'
import {windPolygonForD3} from '../geodesy/sphereWinding'

export interface VisibleRegionOptions {
  /** The part of the canvas a label may use, `[[x0, y0], [x1, y1]]` in pixels (default the whole canvas). */
  extent?: readonly [readonly [number, number], readonly [number, number]]
  /** Precision of the pole in pixels (default 1). */
  precision?: number
  /** How many pieces on the canvas get a candidate, widest first (default 1). */
  pieces?: number
  /** Leave out a piece whose widest circle is less than this many pixels across (default 0). */
  minSize?: number
  /** As `regionLabelCandidates`: cost per pixel the label's half diagonal exceeds the circle, over it (default 4). */
  overflow?: number
  /** Added to every cost (default 0); the k-th widest piece costs k more. */
  cost?: number
  /** 0.24.0: shifted copies of every candidate, as `RegionCandidateOptions.offsets`. */
  offsets?: readonly LabelOffset[]
}

/** A piece of a region on the canvas: its rings in pixels, `[x0, y0, x1, y1, ...]` each, closed implicitly. */
type Piece = Float64Array[]

interface Sink {
  point(x: number, y: number): void
  lineStart(): void
  lineEnd(): void
  polygonStart(): void
  polygonEnd(): void
  sphere(): void
}

/**
 * The pieces of a region on the canvas. Through a d3 projection's stream (its clipping, antimeridian cut and
 * resampling), with each ring wound as d3 wants it (outer rings clockwise, holes counterclockwise in longitude and
 * latitude, whatever the source's winding); through any other function, vertex by vertex, leaving out vertices it
 * puts nowhere. Then cut to the extent.
 */
export function visibleRegionPieces(source: RegionLabelSource, project: LabelProjection | LabelProjector,
  extent: readonly [readonly [number, number], readonly [number, number]]): Piece[] {
  const geometry = 'coordinates' in source ? source : source.geometry
  if (!geometry) return []
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  const pieces: Piece[] = []
  const [[x0, y0], [x1, y1]] = extent
  const cut = (rings: number[][]) => {
    const piece: Piece = []
    for (const ring of rings) {
      const clipped = clipRing(ring, x0, y0, x1, y1)
      if (clipped.length >= 6) piece.push(clipped)
    }
    if (piece.length) pieces.push(piece)
  }
  if ('stream' in project && typeof project.stream === 'function') {
    let rings: number[][] = [], ring: number[] = [], whole = false
    const sink: Sink = {
      point(x, y) {ring.push(x, y)},
      lineStart() {ring = []},
      lineEnd() {if (ring.length >= 6) rings.push(ring)},
      polygonStart() {rings = []},
      polygonEnd() {cut(rings); rings = []},
      sphere() {whole = true},
    }
    const stream = project.stream(sink) as unknown as Sink
    for (const polygon of polygons) {
      whole = false
      stream.polygonStart()
      // Wound on the sphere (`windPolygonForD3`): a ring round a pole bounds the cap round the nearer pole, not the
      // side its planar area would pick.
      for (const ring of windPolygonForD3(polygon as Position[][])) {
        let n = ring.length
        if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) n--
        if (n < 3) continue
        stream.lineStart()
        for (let k = 0; k < n; k++) {const p = ring[k]; stream.point(p[0], p[1])}
        stream.lineEnd()
      }
      stream.polygonEnd()
      // The polygon holds the whole view (d3 says `sphere`): the extent is all on it.
      if (whole) pieces.push([Float64Array.of(x0, y0, x1, y0, x1, y1, x0, y1)])
    }
  } else {
    const to = project as LabelProjector
    for (const polygon of polygons) {
      const rings: number[][] = []
      for (const ring of polygon) {
        const out: number[] = []
        for (const p of ring) {
          const at = to([p[0], p[1]])
          if (at) out.push(at[0], at[1])
        }
        if (out.length >= 6) rings.push(out)
      }
      cut(rings)
    }
  }
  return pieces
}

/** A ring cut to a rectangle (Sutherland–Hodgman; edges along the rectangle where it was cut). */
function clipRing(ring: ArrayLike<number>, x0: number, y0: number, x1: number, y1: number): Float64Array {
  let input: number[] = Array.from(ring)
  for (let edge = 0; edge < 4 && input.length >= 6; edge++) {
    const output: number[] = [], n = input.length / 2
    const inside = (x: number, y: number) => edge === 0 ? x >= x0 : edge === 1 ? x <= x1 : edge === 2 ? y >= y0 : y <= y1
    const cross = (ax: number, ay: number, bx: number, by: number) => {
      const t = edge === 0 ? (x0 - ax) / (bx - ax) : edge === 1 ? (x1 - ax) / (bx - ax) : edge === 2 ? (y0 - ay) / (by - ay) : (y1 - ay) / (by - ay)
      output.push(ax + (bx - ax) * t, ay + (by - ay) * t)
    }
    for (let i = 0; i < n; i++) {
      const ax = input[2 * ((i + n - 1) % n)], ay = input[2 * ((i + n - 1) % n) + 1], bx = input[2 * i], by = input[2 * i + 1]
      const a = inside(ax, ay), b = inside(bx, by)
      if (b) {
        if (!a) cross(ax, ay, bx, by)
        output.push(bx, by)
      } else if (a) cross(ax, ay, bx, by)
    }
    input = output
  }
  return Float64Array.from(input)
}

/**
 * The pole of inaccessibility of a piece in pixels (`poleOfInaccessibility` of `/geometry/planar` over the box of all
 * its rings, at most about 4096 starting cells), and its distance to the outline.
 */
export function piecePole(piece: Piece, precision = 1): {x: number; y: number; distance: number} {
  return poleOfInaccessibility(flatRingsOfRuns(piece), precision, {box: 'all', maxCells: 4096})
}

/**
 * Candidates for a region label of `width` × `height` pixels from the part of the region on the canvas (#152): its
 * pieces on the canvas (`visibleRegionPieces`), the pole of each, widest first. Costs as `regionLabelCandidates`
 * (overflow), the k-th widest piece k more. Work per call is the region's vertices and a pole search in pixels; give
 * it to the regions whose anchors are off the canvas, or cache it per view. Pixels of `width`, `height` are the
 * canvas's when `extent` is not given. Inputs are not changed.
 */
export function visibleRegionLabelCandidates(source: RegionLabelSource, project: LabelProjection | LabelProjector, canvas: readonly [width: number, height: number],
  width: number, height: number, options: VisibleRegionOptions = {}): Float64Array {
  if (!(canvas[0] > 0 && canvas[1] > 0)) throw new RangeError('visibleRegionLabelCandidates: canvas must be positive')
  const extent = options.extent ?? [[0, 0], canvas] as const
  const pieces = visibleRegionPieces(source, project, extent)
  const poles = pieces.map(piece => piecePole(piece, options.precision ?? 1)).filter(pole => pole.distance > 0 && 2 * pole.distance >= (options.minSize ?? 0))
  poles.sort((a, b) => b.distance - a.distance)
  const count = Math.min(poles.length, Math.max(1, options.pieces ?? 1)), weight = options.overflow ?? 4, base = options.cost ?? 0
  const half = Math.hypot(width, height) / 2, out = new Float64Array(3 * count)
  for (let k = 0; k < count; k++) {
    const {x, y, distance} = poles[k]
    out[3 * k] = x; out[3 * k + 1] = y
    out[3 * k + 2] = base + k + (half > distance ? weight * (half - distance) / half : 0)
  }
  return options.offsets?.length ? offsetLabelCandidates(out, options.offsets) : out
}
