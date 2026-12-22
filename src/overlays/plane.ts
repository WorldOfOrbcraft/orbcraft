import type {GeoProjection} from 'd3-geo'
import type {MultiPolygon, Polygon} from '../core/geojson'

/**
 * Plane frames as d3 draws them: the projection read off as a matrix, and what follows from it
 * for a geometry without projecting it. Everything here errs on the side of saying nothing.
 */
export type Matrix = [number, number, number, number, number, number]

/** The projection as a matrix when it maps the points of the box like a plane, else null. */
export function affineOf(projection: GeoProjection, box: readonly number[]): Matrix | null {
  if (typeof projection !== 'function') return null
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0
  if (!(w > 0 && h > 0)) return null
  const o = projection([x0, y0]), u = projection([x1, y0]), v = projection([x0, y1])
  if (!o || !u || !v) return null
  const a = (u[0] - o[0]) / w, b = (u[1] - o[1]) / w, c = (v[0] - o[0]) / h, d = (v[1] - o[1]) / h
  const e = o[0] - a * x0 - c * y0, f = o[1] - b * x0 - d * y0
  if (!(Math.abs(a * d - b * c) > 0) || ![a, b, c, d, e, f].every(Number.isFinite)) return null
  for (const [sx, sy] of [[1, 1], [0.5, 0.5], [1 / 3, 0.8], [0.9, 0.15], [0.25, 0.25], [0.7, 0.6]]) {
    const x = x0 + w * sx, y = y0 + h * sy, pixel = projection([x, y])
    if (!pixel) return null
    const px = a * x + c * y + e, py = b * x + d * y + f
    if (Math.abs(pixel[0] - px) > 1e-6 * (1 + Math.abs(px)) || Math.abs(pixel[1] - py) > 1e-6 * (1 + Math.abs(py))) return null
  }
  return [a, b, c, d, e, f]
}
export function clipExtentOf(projection: GeoProjection): [[number, number], [number, number]] | null {
  const get = (projection as unknown as {clipExtent?: () => [[number, number], [number, number]] | null}).clipExtent
  return typeof get === 'function' ? get.call(projection) ?? null : null
}
/** True when the projection was given a clipping of its output that is not a clip rectangle. */
function clipsItsOwnWay(projection: GeoProjection): boolean {
  const get = (projection as unknown as {postclip?: () => unknown}).postclip
  if (typeof get !== 'function') return false
  try {
    const postclip = get.call(projection)
    if (typeof postclip !== 'function') return false
    // Without clipping, d3 hands a stream on as it is.
    const probe = {}
    return (postclip as (stream: unknown) => unknown)(probe) !== probe
  } catch {
    return true
  }
}

/** A plane projection as a matrix, with the rectangle d3 clips its output to. */
export interface Plane {
  matrix: Matrix
  clip: readonly [number, number, number, number] | null
  /** How much the matrix enlarges an area, the most it stretches a length, and how far it moves the origin. */
  grow: number
  stretch: number
  shift: number
}
/**
 * What a projection amounts to over a box when it maps it like a plane; null when it does not,
 * or when it clips its output in a way that cannot be read off it.
 */
export function planeOf(projection: GeoProjection, box: readonly number[] | null): Plane | null {
  const matrix = box && affineOf(projection, box)
  if (!matrix) return null
  const extent = clipExtentOf(projection)
  let clip: Plane['clip'] = null
  if (extent) {
    clip = [extent[0][0], extent[0][1], extent[1][0], extent[1][1]]
    if (!(clip[2] > clip[0] && clip[3] > clip[1] && clip[0] - clip[0] === 0 && clip[1] - clip[1] === 0 && clip[2] - clip[2] === 0 && clip[3] - clip[3] === 0)) return null
  } else if (clipsItsOwnWay(projection)) return null
  const [a, b, c, d, e, f] = matrix
  return {matrix, clip, grow: Math.abs(a * d - b * c), stretch: Math.sqrt(a * a + b * b + c * c + d * d), shift: Math.sqrt(e * e + f * f)}
}

const boxes = new WeakMap<Polygon | MultiPolygon, Float64Array>()
/**
 * minX, minY, maxX, maxY of every position of a geometry in its own coordinates, kept per
 * geometry object. All NaN when a coordinate is no finite number, so that nothing is concluded
 * from it.
 */
export function planeBoxOf(geometry: Polygon | MultiPolygon): Float64Array {
  let box = boxes.get(geometry)
  if (!box) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sound = true
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    for (const polygon of polygons) for (const ring of polygon) for (const point of ring) {
      const x = point[0], y = point[1]
      if (!(x - x === 0 && y - y === 0)) sound = false
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
    boxes.set(geometry, box = sound ? Float64Array.of(x0, y0, x1, y1) : Float64Array.of(NaN, NaN, NaN, NaN))
  }
  return box
}
const spot = new Float64Array(4)
/** Where a matrix puts a box: minX, minY, maxX, maxY of its output, written to one shared array. */
export function placeBox(matrix: Matrix, box: Float64Array): Float64Array {
  const ax0 = matrix[0] * box[0], ax1 = matrix[0] * box[2], cy0 = matrix[2] * box[1], cy1 = matrix[2] * box[3]
  const bx0 = matrix[1] * box[0], bx1 = matrix[1] * box[2], dy0 = matrix[3] * box[1], dy1 = matrix[3] * box[3]
  spot[0] = (ax0 < ax1 ? ax0 : ax1) + (cy0 < cy1 ? cy0 : cy1) + matrix[4]
  spot[1] = (bx0 < bx1 ? bx0 : bx1) + (dy0 < dy1 ? dy0 : dy1) + matrix[5]
  spot[2] = (ax0 > ax1 ? ax0 : ax1) + (cy0 > cy1 ? cy0 : cy1) + matrix[4]
  spot[3] = (bx0 > bx1 ? bx0 : bx1) + (dy0 > dy1 ? dy0 : dy1) + matrix[5]
  return spot
}
/** How far a placed box is trusted: the matrix is read off the projection, to a millionth of the distances it gives. */
export function trustOf(at: Float64Array): number {
  return 1e-9 + 4e-6 * (1 + Math.abs(at[0]) + Math.abs(at[1]) + Math.abs(at[2]) + Math.abs(at[3]))
}
/** True when a placed box lies clear of the rectangle d3 clips to: d3 then produces nothing for what the box holds. */
export function clippedAway(at: Float64Array, clip: readonly number[]): boolean {
  const slack = trustOf(at)
  return at[2] < clip[0] - slack || at[0] > clip[2] + slack || at[3] < clip[1] - slack || at[1] > clip[3] + slack
}
/** True when a placed box lies inside the rectangle d3 clips to with room to spare: d3 then passes on what the box holds as it is. */
export function clearOfClip(at: Float64Array, clip: readonly number[]): boolean {
  const slack = trustOf(at)
  return at[0] > clip[0] + slack && at[1] > clip[1] + slack && at[2] < clip[2] - slack && at[3] < clip[3] - slack
}

/**
 * What d3 makes the label point of a geometry from, added up once in the geometry's own
 * coordinates: the centroid of its rings as d3 weighs them (each by the area it winds round,
 * which the way it runs makes positive or negative), how far off that sum may be, the area the
 * rings come to, the length of all of them and the number of their edges.
 */
interface PlaneMass {x: number; y: number; slop: number; area: number; length: number; edges: number}
const masses = new WeakMap<Polygon | MultiPolygon, PlaneMass | null>()
const EPS = 2.220446049250313e-16
function planeMassOf(geometry: Polygon | MultiPolygon): PlaneMass | null {
  let mass = masses.get(geometry)
  if (mass !== undefined) return mass
  mass = null
  const box = planeBoxOf(geometry)
  if (box[0] <= box[2] && box[1] <= box[3]) {
    // Added up round the middle of the box, where the numbers are smallest.
    const ox = (box[0] + box[2]) / 2, oy = (box[1] + box[3]) / 2
    let turn = 0, sx = 0, sy = 0, size = 0, length = 0, edges = 0, sound = true
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
    for (const polygon of polygons) for (const ring of polygon) {
      // d3 reads a ring without its last position and closes it itself.
      const n = ring.length - 1
      if (n < 1) {sound = false; continue}
      let x0 = ring[n - 1][0] - ox, y0 = ring[n - 1][1] - oy
      for (let i = 0; i < n; i++) {
        const x = ring[i][0] - ox, y = ring[i][1] - oy, p = y0 * x, q = x0 * y, z = p - q
        turn += z; sx += z * (x0 + x); sy += z * (y0 + y)
        size += Math.abs(p) + Math.abs(q)
        const dx = x - x0, dy = y - y0
        length += Math.sqrt(dx * dx + dy * dy)
        x0 = x; y0 = y
      }
      edges += n
    }
    // Rings that all but cancel leave nothing to tell the point by.
    if (sound && Math.abs(turn) > 8 * edges * EPS * size) {
      const x = sx / (3 * turn), y = sy / (3 * turn)
      const radius = Math.sqrt((box[2] - box[0]) ** 2 + (box[3] - box[1]) ** 2) / 2
      const slop = 8 * edges * EPS * size * (radius + Math.abs(x) + Math.abs(y)) / Math.abs(turn)
      if (slop - slop === 0) mass = {x: ox + x, y: oy + y, slop, area: Math.abs(turn) / 2, length, edges}
    }
  }
  masses.set(geometry, mass)
  return mass
}

/** Rounding in d3's sums, with room: see `labelSpot`. */
const NOISE = 48 * EPS
const label = new Float64Array(3)
/**
 * Where d3 puts the label point of a geometry under a plane projection, without projecting it:
 * x, y and how far off they may be, written to one shared array. `at` is the geometry's placed
 * box. Null when that cannot be told, and d3 has to be asked.
 *
 * d3 takes the label point from sums over the projected rings: each edge adds the area it spans
 * with the origin of the output, and the point is one sum over another. Carried over by the
 * matrix, the centroid of the plane is that point exactly; what d3 computes differs from it by
 * the rounding of those sums, which grows with the distance from the origin (cubed, over the
 * area) and with the rounding of the projected positions. Both are bounded here from the
 * farthest position, the length of the rings, the number of edges and the area, eight times
 * over. Where the bound cannot hold (the sums are too rough to be sure of their sign) or the
 * clip rectangle cuts the geometry, which gives what is left another centroid, null.
 */
export function labelSpot(plane: Plane, at: Float64Array, geometry: Polygon | MultiPolygon): Float64Array | null {
  if (plane.clip && !clearOfClip(at, plane.clip)) return null
  const mass = planeMassOf(geometry)
  if (!mass) return null
  const m = plane.matrix
  const x = m[0] * mass.x + m[2] * mass.y + m[4], y = m[1] * mass.x + m[3] * mass.y + m[5]
  // The farthest from the origin that d3 adds up, and the farthest from the point that a position lies.
  const fx = Math.max(Math.abs(at[0]), Math.abs(at[2]), Math.abs(x)), fy = Math.max(Math.abs(at[1]), Math.abs(at[3]), Math.abs(y))
  const far = Math.sqrt(fx * fx + fy * fy)
  const wx = Math.max(Math.abs(at[0] - x), Math.abs(at[2] - x)), wy = Math.max(Math.abs(at[1] - y), Math.abs(at[3] - y))
  const wide = Math.sqrt(wx * wx + wy * wy)
  const area = mass.area * plane.grow, length = mass.length * plane.stretch, edges = mass.edges, reach = far + plane.shift
  if (!(NOISE * (edges * far * (far + length) + reach * length) < area)) return null
  label[0] = x
  label[1] = y
  label[2] = NOISE * (edges * far * far * (far + length) + reach * wide * (length + edges * wide)) / area + mass.slop * plane.stretch + trustOf(at) + 4e-6 * (Math.abs(x) + Math.abs(y))
  return label
}
