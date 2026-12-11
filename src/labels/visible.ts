// Region labels from the part of a region that is on the canvas (0.19.0, #152): the region put on the canvas, cut to
// the canvas, and the pole of inaccessibility of what is left, in pixels. For a view zoomed in on a corner of a large
// region, whose anchors (`regionLabelAnchors`) all lie off the canvas.
import type {LabelProjection, LabelProjector} from './candidates'
import type {RegionLabelSource} from './regions'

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

/** Shoelace area of a ring in its own units (positive counterclockwise with y up). */
function ringArea(ring: readonly (readonly number[])[]): number {
  let a = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1])
  return a / 2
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
      polygon.forEach((ring, h) => {
        let n = ring.length
        if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) n--
        if (n < 3) return
        const area = ringArea(ring), reverse = h === 0 ? area > 0 : area < 0
        stream.lineStart()
        for (let k = 0; k < n; k++) {const p = ring[reverse ? n - 1 - k : k]; stream.point(p[0], p[1])}
        stream.lineEnd()
      })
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

/** Distance from a point to the piece's outline, positive inside (even-odd: holes and overlaps outside). */
function signedDistance(piece: Piece, px: number, py: number): number {
  let inside = false, min = Infinity
  for (const ring of piece) {
    const n = ring.length / 2
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = ring[2 * i], yi = ring[2 * i + 1], xj = ring[2 * j], yj = ring[2 * j + 1]
      if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside
      let x = xj, y = yj
      const dx = xi - xj, dy = yi - yj
      if (dx !== 0 || dy !== 0) {
        const t = ((px - xj) * dx + (py - yj) * dy) / (dx * dx + dy * dy)
        if (t > 1) {x = xi; y = yi} else if (t > 0) {x += dx * t; y += dy * t}
      }
      const d = (px - x) ** 2 + (py - y) ** 2
      if (d < min) min = d
    }
  }
  const d = Math.sqrt(min)
  return inside ? d : -d
}

/**
 * The pole of inaccessibility of a piece in pixels (polylabel: cells split while one may hold a point farther from the
 * outline than the best by more than `precision`), and its distance to the outline.
 */
export function piecePole(piece: Piece, precision = 1): {x: number; y: number; distance: number} {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const ring of piece) for (let o = 0; o < ring.length; o += 2) {
    minX = Math.min(minX, ring[o]); maxX = Math.max(maxX, ring[o]); minY = Math.min(minY, ring[o + 1]); maxY = Math.max(maxY, ring[o + 1])
  }
  const w = maxX - minX, h = maxY - minY
  let size = Math.min(w, h)
  if (!(size > 0)) return {x: minX + w / 2, y: minY + h / 2, distance: 0}
  if (w / size * (h / size) > 4096) size = Math.sqrt(w * h / 4096)
  // A max-heap of cells by the most they may hold: [x, y, half, distance, potential] in flat arrays.
  const cells: number[] = []
  const potential = (o: number) => cells[o + 3] + cells[o + 2] * Math.SQRT2
  const push = (x: number, y: number, half: number) => {
    cells.push(x, y, half, signedDistance(piece, x, y))
    let i = cells.length / 4 - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (potential(4 * parent) >= potential(4 * i)) break
      for (let k = 0; k < 4; k++) {const t = cells[4 * i + k]; cells[4 * i + k] = cells[4 * parent + k]; cells[4 * parent + k] = t}
      i = parent
    }
  }
  const pop = (): number[] => {
    const top = cells.slice(0, 4), last = cells.splice(cells.length - 4, 4)
    if (cells.length) {
      for (let k = 0; k < 4; k++) cells[k] = last[k]
      let i = 0
      const n = cells.length / 4
      for (;;) {
        const l = 2 * i + 1, r = l + 1
        let m = i
        if (l < n && potential(4 * l) > potential(4 * m)) m = l
        if (r < n && potential(4 * r) > potential(4 * m)) m = r
        if (m === i) break
        for (let k = 0; k < 4; k++) {const t = cells[4 * i + k]; cells[4 * i + k] = cells[4 * m + k]; cells[4 * m + k] = t}
        i = m
      }
    }
    return top
  }
  const half = size / 2
  for (let x = minX; x < maxX; x += size) for (let y = minY; y < maxY; y += size) push(x + half, y + half, half)
  let bestX = minX + w / 2, bestY = minY + h / 2, best = signedDistance(piece, bestX, bestY)
  while (cells.length) {
    const [x, y, hh, d] = pop()
    if (d > best) {best = d; bestX = x; bestY = y}
    if (d + hh * Math.SQRT2 - best <= precision) continue
    const q = hh / 2
    push(x - q, y - q, q); push(x + q, y - q, q); push(x - q, y + q, q); push(x + q, y + q, q)
  }
  return {x: bestX, y: bestY, distance: Math.max(0, best)}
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
  return out
}
