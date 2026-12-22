import type {GeoProjection} from 'd3-geo'
import type {Feature, FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Position} from '../core/geojson'
import {clipExtentOf, clippedAway, placeBox, planeOf, type Plane} from './plane'


/** What `viewGeometry` may be told besides the projection. */
export interface ViewGeometryOptions {
  /**
   * Under a plane frame: the rectangle that is drawn, as x0, y0, x1, y1 in the coordinates the
   * projection puts out. A line or a polygon that lies clear of it by more than `room` is left
   * out. A projection of a sphere takes no notice of it: there only what the projection's own
   * clipping cuts away is left out.
   */
  view?: readonly [number, number, number, number]
  /** How far beyond `view` a shape may still leave a mark, with the width of its stroke or a shadow: 64 by default. */
  room?: number
  /**
   * Under a plane frame without a clip rectangle: also give a long line without its runs of
   * points that lie clear of `view` by more than `room`, in parts. The picture is the same but
   * for a dashed stroke, whose dashes start anew with each part: set it for lines drawn without
   * dashes. A browser may also shade the edge of a stroke a little otherwise when it is given
   * a shorter path (Chromium: up to 7 levels of 255, in 154 of the 5,851 pixels of a test).
   */
  cut?: boolean
}

/** What `viewGeometry` reads: a geometry, a feature or a list of features. */
export type Viewable = Geometry | Feature<Geometry | null> | FeatureCollection<Geometry | null>

/** What `viewGeometry` returns: its argument when nothing can be left out, null when nothing of it is drawn. */
export interface GeometryView {
  (geometry: LineString): LineString | MultiLineString | null
  (geometry: MultiLineString): MultiLineString | null
  (geometry: import('../core/geojson').Polygon): import('../core/geojson').Polygon | null
  (geometry: MultiPolygon): MultiPolygon | null
  (geometry: import('../core/geojson').GeometryCollection): import('../core/geojson').GeometryCollection | null
  (geometry: Geometry): Geometry | null
  <P>(feature: Feature<Geometry | null, P>): Feature<Geometry | null, P> | null
  <P>(features: FeatureCollection<Geometry | null, P>): FeatureCollection<Geometry | null, P> | null
}

/** Where the parts of the first line of a geometry that is cut are written; empty between calls. */
const spare: Position[][] = []

export type Cut = (line: Position[], into: Position[][]) => boolean
/**
 * A line, or the lines of a geometry of several, as `cut` leaves them: `cut` writes the parts
 * that are left of a line to a list and returns false, or returns true for a line that stays
 * whole. `gone` tells of a line that nothing is left of, by its place in the geometry.
 */
export function linesViewed(geometry: LineString | MultiLineString, cut: Cut, gone?: (index: number) => boolean): Geometry | null {
  if (geometry.type === 'LineString') {
    if (gone?.(0)) return null
    const parts: Position[][] = []
    if (cut(geometry.coordinates, parts)) return geometry
    return parts.length > 1 ? {type: 'MultiLineString', coordinates: parts} : parts.length ? {type: 'LineString', coordinates: parts[0]} : null
  }
  const lines = geometry.coordinates
  let out: Position[][] | null = null
  for (let i = 0; i < lines.length; i++) {
    if (gone?.(i)) out ??= lines.slice(0, i)
    else if (out) {
      if (cut(lines[i], out)) out.push(lines[i])
    } else if (!cut(lines[i], spare)) {
      out = lines.slice(0, i)
      for (const part of spare) out.push(part)
      spare.length = 0
    }
  }
  return out === null ? geometry : out.length ? {type: 'MultiLineString', coordinates: out} : null
}

/**
 * The boxes of the lines or polygons of a geometry in its own coordinates, four numbers each
 * (minX, minY, maxX, maxY), after the box of all of them; kept per array of coordinates. The box
 * of a member is all NaN when it has no position or one that is no finite number, and nothing is
 * concluded of that member; the box of all leaves such members out.
 */
const boxesByCoordinates = new WeakMap<object, Float64Array>()
/** Writes at `at` the box of positions `from` to `to` of each of the rings; all NaN when there is none or one is no finite number. */
function boxInto(boxes: Float64Array, at: number, rings: readonly (readonly Position[])[], from = 0, to = Infinity): void {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sound = true
  for (const ring of rings) for (let i = from, end = Math.min(to, ring.length - 1); i <= end; i++) {
    const x = ring[i][0], y = ring[i][1]
    if (!(x - x === 0 && y - y === 0)) sound = false
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  if (!(sound && x0 <= x1 && y0 <= y1)) x0 = y0 = x1 = y1 = NaN
  boxes[at] = x0; boxes[at + 1] = y0; boxes[at + 2] = x1; boxes[at + 3] = y1
}
function boxesOf(geometry: Geometry): Float64Array | null {
  if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString' && geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return null
  const coordinates = geometry.coordinates
  let boxes = boxesByCoordinates.get(coordinates)
  if (!boxes) {
    if (geometry.type === 'LineString') boxInto(boxes = new Float64Array(4), 0, [geometry.coordinates])
    else if (geometry.type === 'Polygon') boxInto(boxes = new Float64Array(4), 0, geometry.coordinates)
    else {
      const count = coordinates.length
      boxes = new Float64Array(4 + count * 4)
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
      for (let i = 0, at = 4; i < count; i++, at += 4) {
        if (geometry.type === 'MultiLineString') boxInto(boxes, at, [geometry.coordinates[i]])
        else boxInto(boxes, at, geometry.coordinates[i])
        if (boxes[at] < x0) x0 = boxes[at]
        if (boxes[at + 1] < y0) y0 = boxes[at + 1]
        if (boxes[at + 2] > x1) x1 = boxes[at + 2]
        if (boxes[at + 3] > y1) y1 = boxes[at + 3]
      }
      const sound = x0 <= x1 && y0 <= y1
      boxes[0] = sound ? x0 : NaN; boxes[1] = sound ? y0 : NaN; boxes[2] = sound ? x1 : NaN; boxes[3] = sound ? y1 : NaN
    }
    boxesByCoordinates.set(coordinates, boxes)
  }
  return boxes
}

/** The edges a run of a line holds under a plane frame. */
const RUN = 32
/**
 * A long line of a plane as runs of 32 edges, each with the box of its points: neighbouring
 * runs share a point, so every edge belongs to one run. Kept per array of positions; null for a
 * line of no more than two runs, which is judged whole.
 */
interface Runs {
  /** The index of the first point of each run; a run ends at the first point of the next, the last at the end of the line. */
  starts: Int32Array
  /** The box of each run, four numbers each. */
  boxes: Float64Array
}
const runsByLine = new WeakMap<readonly Position[], Runs | null>()
function runsOf(line: readonly Position[]): Runs | null {
  let made = runsByLine.get(line)
  if (made !== undefined) return made
  made = null
  const edges = line.length - 1
  if (edges > 2 * RUN) {
    const count = Math.ceil(edges / RUN), starts = new Int32Array(count), boxes = new Float64Array(count * 4), one = [line]
    for (let k = 0; k < count; k++) boxInto(boxes, k * 4, one, starts[k] = k * RUN, k * RUN + RUN)
    made = {starts, boxes}
  }
  runsByLine.set(line, made)
  return made
}

/**
 * What a plane frame leaves out, or null when it can leave out nothing: it has no clip
 * rectangle and was told of no view. The projection is read off as a matrix over the boxes of
 * the geometries it is asked about, and over as much again around them; once it turns out not
 * to map them like a plane, or to clip in a way of its own, every geometry is returned as it is.
 */
export function planeJudge(projection: GeoProjection, options: ViewGeometryOptions): ((geometry: Geometry) => Geometry | null) | null {
  const view = options.view, room = options.room !== undefined && options.room >= 0 ? options.room : 64
  const window = view && view[2] > view[0] && view[3] > view[1] && view[0] - view[0] === 0 && view[1] - view[1] === 0 && view[2] - view[2] === 0 && view[3] - view[3] === 0 && room - room === 0
    ? [view[0] - room, view[1] - room, view[2] + room, view[3] + room] : null
  if (!window && !clipExtentOf(projection)) return null
  const parted = options.cut === true
  let proven: [number, number, number, number] | null = null, plane: Plane | null = null, failed = false
  const member = new Float64Array(4)
  // Whether nothing shows of what a box holds: d3 produces nothing of what its clip rectangle cuts away, and what lies
  // clear of the view with room to spare leaves no mark in it. `whole` tells that the box holds a whole line or polygon.
  const away = (boxes: Float64Array, at: number, whole: boolean): boolean => {
    if (!(boxes[at] <= boxes[at + 2])) return false
    member[0] = boxes[at]; member[1] = boxes[at + 1]; member[2] = boxes[at + 2]; member[3] = boxes[at + 3]
    const placed = placeBox(plane!.matrix, member), clip = plane!.clip
    return clip !== null && clippedAway(placed, clip) || window !== null && (whole || parted) && clippedAway(placed, window)
  }
  // A long line without its runs that do not show. Where d3 clips, it ends a subpath at the rectangle anyway; where only
  // the view tells, the line is cut when the caller allows it.
  const cut: Cut = (line, into) => {
    const runs = plane!.clip || parted ? runsOf(line) : null
    if (!runs) return true
    const {starts, boxes} = runs
    let from = 0, changed = false
    for (let k = 0, at = 0; at < boxes.length; k++, at += 4) {
      if (away(boxes, at, false)) {
        if (from >= 0 && starts[k] > from) into.push(line.slice(from, starts[k] + 1))
        from = -1
        changed = true
      } else if (from < 0) from = starts[k]
    }
    if (!changed) return true
    if (from >= 0) into.push(line.slice(from))
    return false
  }
  return geometry => {
    const boxes = failed ? null : boxesOf(geometry)
    if (!boxes || !(boxes[0] <= boxes[2])) return geometry
    if (!(proven && boxes[0] >= proven[0] && boxes[1] >= proven[1] && boxes[2] <= proven[2] && boxes[3] <= proven[3])) {
      const x0 = proven ? Math.min(proven[0], boxes[0]) : boxes[0], y0 = proven ? Math.min(proven[1], boxes[1]) : boxes[1]
      const x1 = proven ? Math.max(proven[2], boxes[2]) : boxes[2], y1 = proven ? Math.max(proven[3], boxes[3]) : boxes[3]
      // Never without width or height, and with room for the geometries that come next.
      const pad = Math.max(x1 - x0, y1 - y0) / 2 || 1
      proven = [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
      plane = planeOf(projection, proven)
      if (!plane || !plane.clip && !window) {
        failed = true
        return geometry
      }
    }
    // The box of a geometry of one line or polygon is its only box; those of several come after the box of all.
    const first = boxes.length === 4 ? 0 : 4
    if (geometry.type === 'LineString' || geometry.type === 'MultiLineString') return linesViewed(geometry, cut, index => away(boxes, first + index * 4, true))
    if (geometry.type === 'Polygon') return away(boxes, 0, true) ? null : geometry
    // d3 draws each polygon of a geometry by itself.
    const polygons = (geometry as MultiPolygon).coordinates
    let out: Position[][][] | null = null
    for (let i = 0; i < polygons.length; i++) {
      if (away(boxes, 4 + i * 4, true)) out ??= polygons.slice(0, i)
      else out?.push(polygons[i])
    }
    return out === null ? geometry : out.length ? {type: 'MultiPolygon', coordinates: out} : null
  }
}

function geometryViewed(geometry: Geometry, each: (geometry: Geometry) => Geometry | null): Geometry | null {
  if (geometry.type !== 'GeometryCollection') return each(geometry)
  const members = geometry.geometries
  let out: Geometry[] | null = null
  for (let i = 0; i < members.length; i++) {
    const left = geometryViewed(members[i], each)
    if (left !== members[i]) out ??= members.slice(0, i)
    if (left) out?.push(left)
  }
  return out === null ? geometry : out.length ? {type: 'GeometryCollection', geometries: out} : null
}

export function viewed(object: Viewable, each: (geometry: Geometry) => Geometry | null): Viewable | null {
  if (object.type === 'Feature') {
    const geometry = object.geometry
    if (!geometry) return object
    const left = geometryViewed(geometry, each)
    return left === geometry ? object : left ? {...object, geometry: left} : null
  }
  if (object.type === 'FeatureCollection') {
    const features = object.features
    let out: Feature<Geometry | null>[] | null = null
    for (let i = 0; i < features.length; i++) {
      const left = viewed(features[i], each) as Feature<Geometry | null> | null
      if (left !== features[i]) out ??= features.slice(0, i)
      if (left) out?.push(left)
    }
    return out === null ? object : out.length ? {...object, features: out} : null
  }
  return geometryViewed(object, each)
}

/**
 * `viewGeometry` for a projection that is known to be a plane frame, without what a view of a
 * sphere takes: whole lines and polygons that the clip rectangle cuts away or that lie more than
 * `room` clear of `view`, and the runs of a long line, as `viewGeometry` describes them. A page
 * that draws only plane frames loads less with it. A projection of a sphere, or any that does not
 * map like a plane, gets everything back as it is.
 */
export function planeGeometry(projection: GeoProjection, options: ViewGeometryOptions = {}): GeometryView {
  const judge = typeof (projection as unknown as {rotate?: unknown}).rotate === 'function' ? null : planeJudge(projection, options)
  return (judge ? (object: Viewable) => viewed(object, judge) : (object: Viewable) => object) as GeometryView
}
