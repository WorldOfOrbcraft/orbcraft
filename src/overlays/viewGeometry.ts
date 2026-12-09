import type {GeoProjection} from 'd3-geo'
import type {Feature, FeatureCollection, Geometry, LineString, MultiLineString, MultiPolygon, Position} from 'geojson'
import {TIGHT, capOfPolygons, capOfUnits, capState, clearOfCircle, seamHeld, sphereView, stretchUnseen, thinPolygons, unitsOf, type Cap, type SphereView} from './caps'
import {clipExtentOf, clippedAway, placeBox, planeOf, type Plane} from './plane'

const RAD = Math.PI / 180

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
  (geometry: Geometry): Geometry | null
  <P>(feature: Feature<Geometry | null, P>): Feature<Geometry | null, P> | null
  <P>(features: FeatureCollection<Geometry | null, P>): FeatureCollection<Geometry | null, P> | null
}

/** The most points a stretch of a line holds, and the cosine of how far from its first point they may lie. */
const STRETCH = 32, SPREAD = Math.cos(15 * RAD)

/**
 * A line as stretches that a view can do without one by one. Neighbouring stretches share a
 * point, so every edge belongs to one stretch.
 */
interface Stretches {
  /** The index of the first point of each stretch and, after them, the index of the last point of the line. */
  starts: Int32Array
  /** A cap that holds each stretch, or null when there is none to vouch for. */
  caps: (Cap | null)[]
  /** The cosine of the longest edge of each stretch. */
  longest: Float64Array
}
const stretchesByLine = new WeakMap<readonly Position[], Stretches | null>()
let held = new Float64Array(3 * 64)

function unitInto(point: Position, into: Float64Array, at: number): void {
  const lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat)
  into[at] = c * Math.cos(lon); into[at + 1] = c * Math.sin(lon); into[at + 2] = Math.sin(lat)
}

/**
 * The stretches of a line, kept per array of positions; null for a line of fewer than two
 * points. A stretch ends where it holds 32 points or where the next point lies more than 15°
 * from its first, and a single edge longer than that is a stretch of its own. It never ends at
 * a point that d3 may take for the one before it (`TIGHT`): a line that is cut there would
 * start with a point that d3 left out of the whole line.
 */
function stretchesOf(line: readonly Position[]): Stretches | null {
  let made = stretchesByLine.get(line)
  if (made !== undefined) return made
  const count = line.length
  made = null
  if (count >= 2) {
    const starts: number[] = [0], caps: (Cap | null)[] = [], longest: number[] = []
    // The points of the stretch being made, as unit vectors from its first point on.
    let unit = held
    unitInto(line[0], unit, 0)
    for (let first = 0; first < count - 1;) {
      let last = first + 1
      unitInto(line[last], unit, 3)
      let least = unit[0] * unit[3] + unit[1] * unit[4] + unit[2] * unit[5]
      if (least >= SPREAD) {
        for (; last < count - 1; last++) {
          const at = (last - first) * 3
          if (unit.length < at + 6) {
            const wider = new Float64Array(unit.length * 2)
            wider.set(unit)
            unit = wider
          }
          unitInto(line[last + 1], unit, at + 3)
          if (last - first + 1 >= STRETCH || unit[0] * unit[at + 3] + unit[1] * unit[at + 4] + unit[2] * unit[at + 5] < SPREAD) {
            const dx = unit[at] - unit[at - 3], dy = unit[at + 1] - unit[at - 2], dz = unit[at + 2] - unit[at - 1]
            if (!(dx * dx + dy * dy + dz * dz < TIGHT)) break
          }
          const edge = unit[at] * unit[at + 3] + unit[at + 1] * unit[at + 4] + unit[at + 2] * unit[at + 5]
          if (edge < least) least = edge
        }
      }
      caps.push(capOfUnits(unit, last - first + 1))
      longest.push(least)
      starts.push(last)
      // The next stretch starts at the point this one ends at.
      const at = (last - first) * 3
      unit[0] = unit[at]; unit[1] = unit[at + 1]; unit[2] = unit[at + 2]
      first = last
    }
    held = unit
    made = {starts: Int32Array.from(starts), caps, longest: Float64Array.from(longest)}
  }
  stretchesByLine.set(line, made)
  return made
}

const end = new Float64Array(3)
/** True when a point lies clear of the clip circle of a view (`clearOfCircle`). */
function clear(view: SphereView, point: Position): boolean {
  unitInto(point, end, 0)
  return clearOfCircle(view, end[0], end[1], end[2])
}

/**
 * Writes to `into`, as lines of their own, the parts of a line that are left when every stretch
 * of which d3 draws nothing is taken out, and returns false; returns true, and writes nothing,
 * when that is the whole line. A part runs from the first point of a stretch to the last point
 * of a later one, so d3 is given the edges it draws with the ends they had.
 */
function cutLine(line: Position[], view: SphereView, into: Position[][]): boolean {
  const made = stretchesOf(line)
  if (!made) return true
  const {starts, caps, longest} = made
  // The first point of the part being followed, or -1 after a stretch that went.
  let from = 0, cut = false
  for (let k = 0; k < caps.length; k++) {
    const cap = caps[k], unseen = cap === null ? 0 : stretchUnseen(view, cap, longest[k])
    // A stretch that the clip circle cuts goes when d3 can take neither of its ends for a point of the circle.
    if (unseen === 1 || unseen === 2 && clear(view, line[starts[k]]) && clear(view, line[starts[k + 1]])) {
      if (from >= 0 && starts[k] > from) into.push(line.slice(from, starts[k] + 1))
      from = -1
      cut = true
    } else if (from < 0) from = starts[k]
  }
  if (!cut) return true
  if (from >= 0) into.push(line.slice(from))
  return false
}

/** What is kept of a polygon for judging it on a sphere, per array of rings. */
interface Shape {
  /** A cap that holds it as d3 draws it, or null when there is none to vouch for. */
  cap: Cap | null
  /** The number of its ring points. */
  points: number
  /** Its ring points as unit vectors, from the first view that has to look at them. */
  units?: Float64Array[]
}
const shapesByPolygon = new WeakMap<readonly (readonly Position[])[], Shape>()
/** A polygon of fewer ring points is given to d3 as it is: there is too little to leave out. */
const THIN_FROM = 64
const one: Position[][][] = [[]], oneUnits: Float64Array[][] = [[]]
/** Where the parts of the first line of a geometry that is cut are written; empty between calls. */
const spare: Position[][] = []

/**
 * What d3 is to be given of one polygon under a view of a sphere: its rings as they are, null
 * when nothing of it is drawn, or its rings without the runs of points that lie beyond one side
 * of the view (`thinPolygons`). The rings are read as d3 reads them: a polygon wound so that d3
 * takes it for the rest of the globe has no cap, and is given to d3 as it is.
 */
function polygonInView(polygon: Position[][], view: SphereView): Position[][] | null {
  let shape = shapesByPolygon.get(polygon)
  if (!shape) {
    let points = 0
    for (const ring of polygon) points += ring.length
    one[0] = polygon
    shapesByPolygon.set(polygon, shape = {cap: capOfPolygons(one), points})
  }
  const cap = shape.cap
  if (!cap) return polygon
  const state = capState(view, cap)
  if (state === 0) return null
  if (state === 1 || state === 2 && shape.points < THIN_FROM) return polygon
  one[0] = polygon
  oneUnits[0] = shape.units ??= polygon.map(ring => unitsOf(ring, true))
  if (state === 3) return seamHeld(view, cap, oneUnits) ? null : polygon
  const left = thinPolygons(one, oneUnits, view.sides!)
  return left === one ? polygon : left ? left[0] : null
}

type Cut = (line: Position[], into: Position[][]) => boolean
/**
 * A line, or the lines of a geometry of several, as `cut` leaves them: `cut` writes the parts
 * that are left of a line to a list and returns false, or returns true for a line that stays
 * whole. `gone` tells of a line that nothing is left of, by its place in the geometry.
 */
function linesViewed(geometry: LineString | MultiLineString, cut: Cut, gone?: (index: number) => boolean): Geometry | null {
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

/** What a view of a sphere leaves out of a geometry. */
function sphereJudge(view: SphereView): (geometry: Geometry) => Geometry | null {
  const cut: Cut = (line, into) => cutLine(line, view, into)
  return geometry => {
    switch (geometry.type) {
      case 'LineString': case 'MultiLineString': return linesViewed(geometry, cut)
      case 'Polygon': {
        const left = polygonInView(geometry.coordinates, view)
        return left === geometry.coordinates ? geometry : left ? {type: 'Polygon', coordinates: left} : null
      }
      case 'MultiPolygon': {
        // d3 clips the polygons of a geometry one by one, so each is judged by itself.
        const polygons = geometry.coordinates
        let out: Position[][][] | null = null
        for (let i = 0; i < polygons.length; i++) {
          const left = polygonInView(polygons[i], view)
          if (left !== polygons[i]) out ??= polygons.slice(0, i)
          if (left) out?.push(left)
        }
        return out === null ? geometry : out.length ? {type: 'MultiPolygon', coordinates: out} : null
      }
      default: return geometry
    }
  }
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
function planeJudge(projection: GeoProjection, options: ViewGeometryOptions): ((geometry: Geometry) => Geometry | null) | null {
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

function viewed(object: Viewable, each: (geometry: Geometry) => Geometry | null): Viewable | null {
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
 * For a projection as it stands, a function that returns of a geometry, a feature or a list of
 * features what d3 needs for the picture it would draw of all of it: the argument itself when
 * nothing can be left out, null when nothing of it is drawn, and otherwise a copy that shares
 * the positions of the argument and holds fewer of them. Nothing is changed in the argument.
 * Make the function again when the projection has changed, for it does not follow the
 * projection: a view of a sphere is read when the function is made, and a plane frame when the
 * function is first asked about a geometry and again for one that reaches beyond those before.
 *
 * Under a projection of a sphere, a line is given without its stretches of which d3 draws
 * nothing: those behind a clip circle, those beyond what the clip rectangle shows, and those
 * beyond one side of that in edges short enough for d3 to draw them where they lie. A stretch
 * that the clip circle cuts through goes with them under a circle of half the globe, as a globe
 * has, and is always given to d3 under any other circle, where d3 may draw of it what the line
 * does not hold. The line comes back in parts then, as a MultiLineString when there are
 * several, and d3 draws the same path of them, command for command: where a line leaves its
 * clip rectangle d3 ends a subpath anyway, and the parts keep the edges that cross the
 * rectangle with both their ends, so a dashed stroke keeps its dashes too. A polygon is left
 * out when nothing of it is drawn, and of 64 ring points or more it is given without the runs
 * of ring points that lie beyond one side of the view, as `drawRegions` gives it; each polygon
 * of a MultiPolygon is judged by itself, and rings are read as d3 reads them, clockwise for an
 * outline. A projection whose clip rectangle cannot be judged (none, `precision(0)` or a coarse
 * precision, most of the globe shown) leaves only what its clip circle hides to be told, and
 * one without a circle then returns everything.
 *
 * Under a plane frame, whole lines and whole polygons are left out, each line of a
 * MultiLineString and each polygon of a MultiPolygon by itself: those that the clip rectangle
 * of the projection cuts away, of which d3 draws nothing, and those that lie more than `room`
 * clear of `view` when one is given, which leave no mark in it. A line of more than 64 edges is
 * also given without its runs of 32 edges that the clip rectangle cuts away, with the same path
 * for d3 to draw. Without a clip rectangle d3 draws all of a line, and a part of it would start
 * its dashes elsewhere, so there a line is cut at the view only when `cut` is set.
 *
 * Points are returned as they are. What is kept between calls is kept per array of positions
 * and goes with it: a cap and the length of the longest edge for every 32 points of a line or
 * fewer on a sphere, a box for every 32 edges of a long line on a plane, and for a polygon what
 * `drawRegions` keeps of a region.
 */
export function viewGeometry(projection: GeoProjection, options: ViewGeometryOptions = {}): GeometryView {
  let each: ((geometry: Geometry) => Geometry | null) | null = null
  if (typeof (projection as unknown as {rotate?: unknown}).rotate === 'function') {
    const view = sphereView(projection)
    if (view) each = sphereJudge(view)
  } else each = planeJudge(projection, options)
  const judge = each
  return (judge ? (object: Viewable) => viewed(object, judge) : (object: Viewable) => object) as GeometryView
}
