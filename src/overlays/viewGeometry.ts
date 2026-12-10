import type {GeoProjection} from 'd3-geo'
import type {Geometry, Position} from 'geojson'
import {TIGHT, capOfPolygons, capOfUnits, capState, chordFree, clearOfCircle, lineChordFree, seamHeld, sphereView, stretchUnseen, thinFramed, thinPolygons, unitsOf, type Cap, type SphereView} from './caps'
import {linesViewed, planeJudge, viewed, type Cut, type GeometryView, type ViewGeometryOptions, type Viewable} from './planeGeometry'

export type {GeometryView, ViewGeometryOptions, Viewable} from './planeGeometry'

const RAD = Math.PI / 180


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

/** How far from the cut of a map, in radians, d3 moves a point that a crossing edge ends at, and a little more. */
const CUT_NUDGE = 2e-6
/**
 * True when d3 may take a point for one on the cut of a map without a clip circle (the turned
 * antimeridian, or a pole of the turned sphere, where the turned longitude says nothing). After
 * an edge that crosses the cut, d3's clipAntimeridian moves an end within a millionth of a radian
 * of the cut off it and keeps the moved longitude for the next edge, which it may then read as
 * passing a pole, or not crossing, where a line that starts at that point reads otherwise.
 */
function onCut(view: SphereView, point: Position): boolean {
  const seam = view.seam
  if (view.outer || !seam) return false
  unitInto(point, end, 0)
  const x = end[0] * seam[0] + end[1] * seam[1] + end[2] * seam[2], y = end[0] * seam[3] + end[1] * seam[4] + end[2] * seam[5]
  const across = Math.hypot(x, y)
  return across < CUT_NUDGE || x <= 0 && Math.abs(y) <= CUT_NUDGE * across
}

let keep = new Uint8Array(64), stretchUnits = new Float64Array(3 * 64)
/** False when d3 may draw a chord of a clip circle that is not half the globe for an edge of the stretch from `first` to `last` (`chordFree`). */
function chordless(view: SphereView, line: Position[], first: number, last: number): boolean {
  if (!view.turn || view.half) return true
  if (stretchUnits.length < (last - first + 1) * 3) stretchUnits = new Float64Array((last - first + 1) * 6)
  for (let i = first; i <= last; i++) unitInto(line[i], stretchUnits, (i - first) * 3)
  return lineChordFree(view, stretchUnits, 0, last - first)
}
/**
 * Writes to `into`, as lines of their own, the parts of a line that are left when every stretch
 * of which d3 draws nothing is taken out, and returns false; returns true, and writes nothing,
 * when that is the whole line. A part runs from the first point of a stretch to the last point
 * of a later one, so d3 is given the edges it draws with the ends they had. A part never starts
 * at a point d3 may take for one on the cut of the map (`onCut`): the stretch before it is kept.
 */
function cutLine(line: Position[], view: SphereView, into: Position[][]): boolean {
  const made = stretchesOf(line)
  if (!made) return true
  const {starts, caps, longest} = made, count = caps.length
  if (keep.length < count) keep = new Uint8Array(count * 2)
  let cut = false
  for (let k = 0; k < count; k++) {
    const cap = caps[k], unseen = cap === null ? 0 : stretchUnseen(view, cap, longest[k])
    // A stretch that the clip circle cuts goes when d3 can take neither of its ends for a point of the circle.
    const gone = (unseen === 1 || unseen === 2 && clear(view, line[starts[k]]) && clear(view, line[starts[k + 1]])) && chordless(view, line, starts[k], starts[k + 1])
    keep[k] = gone ? 0 : 1
    if (gone) cut = true
  }
  if (!cut) return true
  for (let k = count - 1; k > 0; k--) if (keep[k] && !keep[k - 1] && onCut(view, line[starts[k]])) keep[k - 1] = 1
  // The first point of the part being followed, or -1 after a stretch that went.
  let from = 0
  cut = false
  for (let k = 0; k < count; k++) {
    if (!keep[k]) {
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
  // Under a clip circle that is not half the globe, d3 may draw a chord of it for an edge along a meridian, wherever
  // the edge lies (`chordFree`): the rings have to be looked at before anything of them is left out.
  const chords = view.turn !== null && !view.half
  if (state === 0 && !chords) return null
  if (state === 1 || (state === 2 || state === 4) && shape.points < THIN_FROM) return polygon
  one[0] = polygon
  oneUnits[0] = shape.units ??= polygon.map(ring => unitsOf(ring, true))
  if (chords && !chordFree(view, oneUnits)) return polygon
  if (state === 0) return null
  if (state === 3) return seamHeld(view, cap, oneUnits) ? null : polygon
  if (state === 4) return thinFramed(one, oneUnits, view.frame!)[0]
  const left = thinPolygons(one, oneUnits, view.sides!)
  if (left === one) return polygon
  if (!left) return null
  // Thinning joins points that lay apart: d3 must not find a chord along the edges it makes either.
  if (!chords) return left[0]
  return chordFree(view, [left[0].map(ring => unitsOf(ring, true))]) ? left[0] : polygon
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
 * outline. On a map whose formula is known (`ViewFrame`: five azimuthal maps under their clip
 * circle, and Mercator, equirectangular, Equal Earth, Natural Earth, sinusoidal, Mollweide,
 * Eckert IV and Robinson maps) a stretch or a polygon also goes when the map itself puts all of
 * it beyond one side of the clip rectangle, at any precision and with `precision(0)`, and on
 * such a map without a clip circle a polygon of 64 ring points or more is given without the runs
 * of them that it puts beyond one side where the view has no sides (`thinFramed`). Any other projection whose
 * clip rectangle cannot be judged (none, `precision(0)` or a coarse precision, most of the globe
 * shown) leaves only what its clip circle hides to be told, and one without a circle then
 * returns everything.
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
