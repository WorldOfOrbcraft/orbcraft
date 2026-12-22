import {geoRotation, type GeoProjection} from 'd3-geo'
import {projectionFrames, type FrameReading} from '../core/frames'
import type {Position} from '../core/geojson'
import {RAD} from '../core/angles'

/** Caps wider than this are not used: everything below needs its points well inside a hemisphere. */
const WIDEST = Math.cos(80 * RAD)

/**
 * A cap of the sphere: the unit vector of its centre, its angular radius in radians, and the
 * cosine and sine of that radius. A cap of polygons (`capOfPolygons`) has a seventh number: the
 * least area, in steradians, that one of the polygons encloses clockwise on balance.
 */
export type Cap = Float64Array

function capOf(x: number, y: number, z: number, radius: number): Cap {
  return Float64Array.of(x, y, z, radius, Math.cos(radius), Math.sin(radius))
}

let scratch = new Float64Array(3 * 1024)
function unitVectors(count: number): Float64Array {
  if (scratch.length < count * 3) scratch = new Float64Array(count * 3 * 2)
  return scratch
}

/**
 * A cap that holds the polygons as d3 draws them on a sphere, or null when no cap can be
 * vouched for: the points spread over more than 80° from their mean direction, or the rings of
 * a polygon do not enclose an area clockwise on balance, in which case d3 reads the polygon as
 * the rest of the globe. Pass the rings wound as they will be drawn; longitude and latitude in
 * degrees.
 *
 * A cap narrower than a hemisphere holds the great-circle arc between any two of its points, so
 * it holds every edge. d3 takes the inside of a polygon to be on the right of its rings: seen
 * from a point outside the cap, that is the area the rings enclose when the area is clockwise
 * on balance, and everything else when it is not. The area is the sum of the spherical
 * triangles between the first point of a ring and each of its edges, so it is the area on the
 * sphere, whatever the rings do to themselves.
 */
export function capOfPolygons(polygons: readonly (readonly (readonly Position[])[])[]): Cap | null {
  let total = 0
  for (const polygon of polygons) for (const ring of polygon) total += ring.length
  if (!total) return null
  const unit = unitVectors(total)
  let at = 0, sx = 0, sy = 0, sz = 0
  for (const polygon of polygons) for (let h = 0; h < polygon.length; h++) for (const point of polygon[h]) {
    const lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat)
    const x = c * Math.cos(lon), y = c * Math.sin(lon), z = Math.sin(lat)
    unit[at++] = x; unit[at++] = y; unit[at++] = z
    if (h === 0) {sx += x; sy += y; sz += z}
  }
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-9)) return null
  const cx = sx / length, cy = sy / length, cz = sz / length
  let least = 1, area = Infinity
  at = 0
  for (const polygon of polygons) {
    // The area the rings enclose, counter-clockwise positive, and the sum of the sizes of its parts.
    let net = 0, gross = 0
    for (const ring of polygon) {
      // The first point; the previous point, and the previous point measured from the first.
      let ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, px = 0, py = 0, pz = 0
      for (let k = 0; k < ring.length; k++, at += 3) {
        const x = unit[at], y = unit[at + 1], z = unit[at + 2]
        const d = x * cx + y * cy + z * cz
        if (!(d > WIDEST)) return null
        if (d < least) least = d
        if (k === 0) {ax = bx = x; ay = by = y; az = bz = z; px = py = pz = 0; continue}
        // Measured from the first point, so that small rings lose no digits.
        const qx = x - ax, qy = y - ay, qz = z - az
        const n = ax * (py * qz - pz * qy) + ay * (pz * qx - px * qz) + az * (px * qy - py * qx)
        const den = 1 + ax * bx + ay * by + az * bz + bx * x + by * y + bz * z + x * ax + y * ay + z * az
        const area = Math.abs(n) < 1e-5 * den ? 2 * n / den : 2 * Math.atan2(n, den)
        net += area; gross += Math.abs(area)
        bx = x; by = y; bz = z; px = qx; py = qy; pz = qz
      }
    }
    if (!(net < -1e-6 * gross)) return null
    if (-net < area) area = -net
  }
  const radius = Math.acos(Math.min(1, least)) + 1e-9
  return Float64Array.of(cx, cy, cz, radius, Math.cos(radius), Math.sin(radius), area)
}

/** A cap that holds a line of great-circle arcs given as x, y, x, y… in degrees, or null when its points spread over more than 80°. */
export function capOfLine(xy: ArrayLike<number>): Cap | null {
  const count = xy.length >> 1
  if (!count) return null
  const unit = unitVectors(count)
  let sx = 0, sy = 0, sz = 0
  for (let k = 0; k < count; k++) {
    const lon = xy[k * 2] * RAD, lat = xy[k * 2 + 1] * RAD, c = Math.cos(lat)
    const x = unit[k * 3] = c * Math.cos(lon), y = unit[k * 3 + 1] = c * Math.sin(lon), z = unit[k * 3 + 2] = Math.sin(lat)
    sx += x; sy += y; sz += z
  }
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-9)) return null
  return capAround(unit, count, sx / length, sy / length, sz / length)
}

/** The cap round a centre that holds the first `count` points of `unit`, or null when one of them lies more than 80° from it. */
function capAround(unit: Float64Array, count: number, cx: number, cy: number, cz: number): Cap | null {
  let least = 1
  for (let j = 0, end = count * 3; j < end; j += 3) {
    const d = unit[j] * cx + unit[j + 1] * cy + unit[j + 2] * cz
    if (!(d > WIDEST)) return null
    if (d < least) least = d
  }
  return capOf(cx, cy, cz, Math.acos(Math.min(1, least)) + 1e-9)
}

/**
 * A cap that holds the first `count` points of `unit`, three numbers a point, and so the
 * great-circle arcs between them; null when they spread over more than 80° from their mean
 * direction.
 */
export function capOfUnits(unit: Float64Array, count: number): Cap | null {
  let sx = 0, sy = 0, sz = 0
  for (let j = 0, end = count * 3; j < end; j += 3) {sx += unit[j]; sy += unit[j + 1]; sz += unit[j + 2]}
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-9)) return null
  return capAround(unit, count, sx / length, sy / length, sz / length)
}

/**
 * A cap that holds the caps at `members` (indices into `caps`), and so everything they hold; null
 * when one of them is null or the cap would reach more than 80° from its centre. The angle from
 * its centre to the centre of each member is taken with atan2, which keeps its digits for small
 * angles, and the radius has a nanoradian to spare over the farthest reach of a member.
 */
export function capOfCaps(caps: readonly (Cap | null)[], members: ArrayLike<number>, from = 0, to = members.length): Cap | null {
  let sx = 0, sy = 0, sz = 0
  for (let k = from; k < to; k++) {
    const cap = caps[members[k]]
    if (!cap) return null
    sx += cap[0]; sy += cap[1]; sz += cap[2]
  }
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-9)) return null
  const cx = sx / length, cy = sy / length, cz = sz / length
  let reach = 0
  for (let k = from; k < to; k++) {
    const cap = caps[members[k]]!, x = cap[0], y = cap[1], z = cap[2]
    const across = Math.hypot(cy * z - cz * y, cz * x - cx * z, cx * y - cy * x)
    const angle = Math.atan2(across, cx * x + cy * y + cz * z) + cap[3]
    if (angle > reach) reach = angle
  }
  const radius = reach + 1e-9
  if (!(radius < 80 * RAD)) return null
  return capOf(cx, cy, cz, radius)
}

interface Settings {
  clipAngle?: () => number | null
  preclip?: () => unknown
  clipExtent?: () => [[number, number], [number, number]] | null
  rotate?: () => [number, number, number?]
}

/** Border points taken on each side of the clip rectangle. */
const SIDE = 16

/**
 * What lies beyond a view: eight caps around it, an eighth of a turn apart. None of them holds a
 * point the view shows, and each is no wider than half the globe, so the great-circle arc
 * between two points of one of them stays inside it.
 */
export interface ViewSides {
  /** Unit vectors of the centres of the eight caps, three numbers each: at right angles to the centre of the view. */
  m: Float64Array
  /** A point p lies beyond side k when the product of p and centre k is greater than entry k. */
  t: Float64Array
  /** The sine of the angle of which entry k of `t` is the cosine: how wide side k is. */
  w: Float64Array
  /** Unit vector of the centre of the view. */
  centre: Float64Array
  /** Cosine of the longest arc that may stand in for a run of points. */
  chord: number
}
const SIDES = 8
/**
 * The widest view whose sides are told. One that reaches a quarter turn from its centre may
 * hold the centre of a side, and then its border no longer tells how far it reaches that way.
 */
const WIDEST_SIDED = Math.PI / 2 - 0.05
/** The longest arc that may stand in for a run of points, whatever the view. */
const LONGEST_CHORD = 10 * RAD

/**
 * The sides of a view that a cap with the given centre and radius holds, from the points of its
 * border as unit vectors. Seen from a direction at right angles to the centre, the point of the
 * view that lies farthest that way is on its border. `slack` is the angle the border may stray
 * from the arcs between the points taken on it, and `arc` the cosine of half the longest of
 * those arcs: an arc reaches farther towards the centre of a side than both its ends by no more
 * than that cosine tells.
 */
function sidesOf(unit: Float64Array, count: number, cx: number, cy: number, cz: number, radius: number, slack: number, arc: number): ViewSides | null {
  if (!(radius < WIDEST_SIDED)) return null
  // A direction along the view, at right angles to its centre: from the middle of its left side to the middle of its right side.
  const right = (SIDE + (SIDE >> 1)) * 3, left = (3 * SIDE + (SIDE >> 1)) * 3
  let ex = unit[right] - unit[left], ey = unit[right + 1] - unit[left + 1], ez = unit[right + 2] - unit[left + 2]
  let along = ex * cx + ey * cy + ez * cz
  ex -= along * cx; ey -= along * cy; ez -= along * cz
  let length = Math.sqrt(ex * ex + ey * ey + ez * ez)
  if (!(length > 1e-9)) {
    // Any direction will do: the axis the centre leans on least, made to stand at right angles to it.
    const ax = Math.abs(cx), ay = Math.abs(cy), az = Math.abs(cz)
    ex = ax <= ay && ax <= az ? 1 : 0; ey = ex ? 0 : ay <= az ? 1 : 0; ez = ex || ey ? 0 : 1
    along = ex * cx + ey * cy + ez * cz
    ex -= along * cx; ey -= along * cy; ez -= along * cz
    length = Math.sqrt(ex * ex + ey * ey + ez * ez)
  }
  ex /= length; ey /= length; ez /= length
  const fx = cy * ez - cz * ey, fy = cz * ex - cx * ez, fz = cx * ey - cy * ex
  const m = new Float64Array(SIDES * 3), t = new Float64Array(SIDES), wide = new Float64Array(SIDES)
  for (let k = 0; k < SIDES; k++) {
    const turn = k * Math.PI / 4, c = Math.cos(turn), s = Math.sin(turn)
    const mx = m[k * 3] = c * ex + s * fx, my = m[k * 3 + 1] = c * ey + s * fy, mz = m[k * 3 + 2] = c * ez + s * fz
    let most = -1
    for (let i = 0; i < count * 3; i += 3) {
      const d = mx * unit[i] + my * unit[i + 1] + mz * unit[i + 2]
      if (d > most) most = d
    }
    // Never wider than half the globe, whatever the border does. The centre is the mean of the points, so some point lies this way of it.
    t[k] = Math.max(1e-6, most / arc + slack)
    wide[k] = Math.sqrt(Math.max(0, 1 - t[k] * t[k]))
  }
  return {m, t, w: wide, centre: Float64Array.of(cx, cy, cz), chord: Math.cos(Math.min(radius / 2, LONGEST_CHORD))}
}

/**
 * A cap that holds everything a rectangle of the map shows, with the sides of that view, or
 * null when that cannot be told: part of the rectangle lies off the map, it shows most of the
 * globe, or its border turns too much between the points taken on it.
 *
 * The rectangle's border is carried back to the sphere at 64 points, each checked by projecting
 * it again. Seen from any centre, the farthest point of what the rectangle shows lies on that
 * border unless the point opposite the centre is shown too, which is checked: it is, when the map
 * puts it, or one of four points round it, into the rectangle and it comes back as itself, or d3
 * draws it there (without a clip circle, or inside `circle`, the clip circle a hair wider). A clip
 * circle that runs through the rectangle takes from what it shows, never adds. Between two
 * neighbouring points the border is taken to run along the great-circle arc that joins them,
 * give or take a slack. Such an arc reaches farther from the centre than both its ends only
 * beyond a quarter turn from the centre, and then by no more than the cosine of half the arc
 * tells, which is allowed for.
 *
 * The slack is read off the points themselves. At a point the border turns by the angle between
 * the arcs to its two neighbours on the same side of the rectangle, and it strays from those
 * arcs by no more than that angle times the longer of the two: a border that turns evenly
 * strays by an eighth of that, and one that turns all at once, at whatever place between two
 * points, by no more than that. A corner of the rectangle is a point taken, and the border may
 * turn there as it likes. The largest such amount is the slack, and a sixteenth of the largest
 * gap between neighbours at the least, for a border that turns one way and then the other
 * between two points. A slack of more than a quarter of the largest gap says that the points
 * lie too far apart to tell where the border runs, as when the whole globe is drawn a few
 * pixels across and the rectangle passes close by it; nothing is told then.
 */
function extentCap(projection: GeoProjection, x0: number, y0: number, x1: number, y1: number, circle: Cap | null): {cap: Cap; sides: ViewSides | null} | null {
  const invert = projection.invert
  if (typeof projection !== 'function' || typeof invert !== 'function') return null
  if (!(x1 > x0 && y1 > y0) || !Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(x1) || !Number.isFinite(y1)) return null
  const count = SIDE * 4, unit = new Float64Array(count * 3)
  let sx = 0, sy = 0, sz = 0
  for (let i = 0; i < count; i++) {
    const side = Math.floor(i / SIDE), t = (i % SIDE) / SIDE
    const px = side === 0 ? x0 + (x1 - x0) * t : side === 1 ? x1 : side === 2 ? x1 - (x1 - x0) * t : x0
    const py = side === 0 ? y0 : side === 1 ? y0 + (y1 - y0) * t : side === 2 ? y1 : y1 - (y1 - y0) * t
    const point = invert.call(projection, [px, py])
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null
    const back = projection(point)
    if (!back || !(Math.abs(back[0] - px) <= 1e-3 && Math.abs(back[1] - py) <= 1e-3)) return null
    const lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat)
    const x = unit[i * 3] = c * Math.cos(lon), y = unit[i * 3 + 1] = c * Math.sin(lon), z = unit[i * 3 + 2] = Math.sin(lat)
    sx += x; sy += y; sz += z
  }
  const length = Math.sqrt(sx * sx + sy * sy + sz * sz)
  if (!(length > 1e-6)) return null
  const cx = sx / length, cy = sy / length, cz = sz / length
  // The largest gap between neighbours, and the most the border may stray from the arc between two of them.
  let far = 1, gap = 0, stray = 0, before = 0
  for (let i = 0; i < count; i++) {
    const a = i * 3, b = (i + 1) % count * 3
    const d = unit[a] * cx + unit[a + 1] * cy + unit[a + 2] * cz
    if (d < far) far = d
    const g = apart(unit, a, b)
    if (g > gap) gap = g
    // A corner of the rectangle is a point of its own: the border turns there.
    if (i % SIDE !== 0) {
      const by = turnAt(unit, a - 3, a, b) * Math.max(before, g)
      if (by > stray) stray = by
    }
    before = g
  }
  if (!(stray <= gap / 4)) return null
  const slack = Math.max(gap / 16, stray) + 1e-6, arc = Math.cos(gap / 2)
  const radius = Math.acos(Math.max(-1, Math.min(1, far < 0 ? far / arc : far))) + slack
  if (!(radius < Math.PI)) return null
  // The point opposite the centre, and four points a thousandth of a radian round it (a formula may be singular at the
  // middle of the map, as Van der Grinten IV's is): shown when the map puts one of them into the rectangle and either it
  // comes back as itself or d3 draws it there, which it does without a clip circle and inside one (Ginzburg IX's
  // inverse misses the middle of the map).
  const ex = Math.abs(cz) < 0.9 ? -cy : 0, ey = Math.abs(cz) < 0.9 ? cx : -cz, ez = Math.abs(cz) < 0.9 ? 0 : cy, el = Math.sqrt(ex * ex + ey * ey + ez * ez)
  const fx = ey * cz - ez * cy, fy = ez * cx - ex * cz, fz = ex * cy - ey * cx
  for (let k = 0; k < 5; k++) {
    const a = k ? 1e-3 * (k & 1 ? 1 : -1) / el : 0, b = k ? 1e-3 * (k & 2 ? 1 : -1) / el : 0
    const px = -cx + a * ex + b * fx, py = -cy + a * ey + b * fy, pz = -cz + a * ez + b * fz, pl = Math.sqrt(px * px + py * py + pz * pz)
    const at = projection([Math.atan2(py, px) / RAD, Math.asin(Math.max(-1, Math.min(1, pz / pl))) / RAD])
    if (!at || at[0] < x0 - 1 || at[0] > x1 + 1 || at[1] < y0 - 1 || at[1] > y1 + 1) continue
    if (!(circle && (px * circle[0] + py * circle[1] + pz * circle[2]) / pl < circle[4])) return null
    const back = invert.call(projection, at)
    if (!back || !Number.isFinite(back[0]) || !Number.isFinite(back[1])) return null
    const lon = back[0] * RAD, lat = back[1] * RAD, c = Math.cos(lat)
    if ((c * Math.cos(lon) * px + c * Math.sin(lon) * py + Math.sin(lat) * pz) / pl > 1 - 1e-8) return null
  }
  return {cap: capOf(cx, cy, cz, radius), sides: sidesOf(unit, count, cx, cy, cz, radius, slack, arc)}
}

/**
 * The angle by which a line turns at point `a` of an array of unit vectors, from the arc that
 * comes from `p` to the arc that goes on to `b`: 0 when the three lie along one great circle
 * in that order, a half turn when the line goes back the way it came.
 */
function turnAt(unit: Float64Array, p: number, a: number, b: number): number {
  const ax = unit[a], ay = unit[a + 1], az = unit[a + 2]
  // The two neighbours as seen from the point, in the plane that touches the sphere there.
  let ux = unit[b] - ax, uy = unit[b + 1] - ay, uz = unit[b + 2] - az
  let vx = unit[p] - ax, vy = unit[p + 1] - ay, vz = unit[p + 2] - az
  const ua = ux * ax + uy * ay + uz * az, va = vx * ax + vy * ay + vz * az
  ux -= ua * ax; uy -= ua * ay; uz -= ua * az
  vx -= va * ax; vy -= va * ay; vz -= va * az
  return Math.atan2(Math.abs(ax * (uy * vz - uz * vy) + ay * (uz * vx - ux * vz) + az * (ux * vy - uy * vx)), -(ux * vx + uy * vy + uz * vz))
}

/** The angle between two unit vectors of an array, from the distance between them: exact for points close together. */
function apart(unit: Float64Array, a: number, b: number): number {
  const dx = unit[a] - unit[b], dy = unit[a + 1] - unit[b + 1], dz = unit[a + 2] - unit[b + 2]
  return 2 * Math.asin(Math.min(1, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2))
}

/** What a projection of a sphere can show, for leaving out what it cannot. */
export interface SphereView {
  /**
   * Unit vectors of the points from which d3 decides which side of a polygon is its inside:
   * where its clipping starts and the two poles of the turned sphere. A polygon that may hold
   * one of them is left to d3.
   */
  marks: Float64Array
  /** The clip circle, a little smaller and a little larger, when the projection has one. */
  inner: Cap | null
  outer: Cap | null
  /**
   * When the projection has a clip circle: the cosines of the angles two millionths of a radian
   * short of the circle and as far beyond it, then the first of those angles and its sine. A
   * point nearer the centre than the first angle or farther than the second is one that d3
   * cannot take for a point of the circle (`clearOfCircle`).
   */
  rim: Float64Array | null
  /**
   * True when the clip circle is half the globe, as d3 takes it (the cosine of its angle within a
   * millionth of 0). d3 then cuts an edge only where one of its ends is hidden. Under any other
   * circle it also looks at each edge whose ends lie on the same side for a passage through the
   * circle, and is not to be relied on there for a point on the circle itself.
   */
  half: boolean
  /**
   * The turned x and y of a point as two rows of three numbers, when polygons have to keep
   * clear of the half circle where the projection is cut; null when the clip circle keeps
   * everything clear of it.
   */
  seam: Float64Array | null
  /** A cap that holds what the clip rectangle shows, when that can be told and the projection draws arcs where they lie (`resampling`). */
  shown: Cap | null
  /** What lies beyond the view on each side, when there is such a cap and the view is narrow enough for its sides to be told. */
  sides: ViewSides | null
  /**
   * The clip rectangle as half spaces of the turned sphere, when the map is one whose formula is registered
   * (`registerProjectionFrame`, `frameOf`); null for any other map, which is culled without it.
   */
  frame: ViewFrame | null
  /**
   * When the projection has a clip circle: the turned x, y and z of a point as three rows of
   * three numbers, then the turned longitude and latitude, in radians, of the point of the circle
   * from which d3 clips a polygon (`circleHeld`).
   */
  turn: Float64Array | null
  /**
   * True for a map cut into lobes (`lobeClip` of `/projections`, since 0.18.0): it is culled by its frame alone (a cap
   * beyond one side of the clip rectangle in every lobe it overlaps is left out), and everything else is given to d3,
   * which cuts it at the seams. Absent for other maps.
   */
  lobed?: boolean
}

/**
 * A clip rectangle under a map whose formula is known, so that a cap can be told to lie beyond
 * one side of the rectangle on the map itself. The maps known are those whose frame is registered
 * (`ProjectionFrame`, `registerProjectionFrame`); the library has frames of fourteen, of three kinds:
 *
 * - azimuthal maps under their clip circle (orthographic, stereographic, equal-area,
 *   equidistant, gnomonic), on which a point whose turned unit vector is (X, Y, Z) goes to
 *   s(X) times (Y, Z), with s positive and falling as X grows: over a cap, x lies between
 *   the least Y times the largest or the smallest s, as the sign of Y asks, and the most Y
 *   likewise, and so does y with Z. d3 passes nothing of a line or ring from beyond its clip
 *   circle, so the smallest X that counts is that of the circle;
 * - pseudocylindrical maps (Mercator, equirectangular, Equal Earth, Natural Earth, sinusoidal,
 *   Mollweide, Eckert IV, Robinson), on which x is the turned longitude times f of the turned
 *   latitude and y is g of that latitude, with g rising and f even and falling away from the
 *   equator: over a cap that keeps clear of the poles and of the cut of the map, y lies
 *   between g of its least and its most latitude, and x between its least and its most
 *   longitude times the largest or the smallest f over its latitudes, as the sign of the
 *   longitude asks;
 * - monotone maps (Winkel tripel), on which x is odd in the turned longitude and even in the
 *   turned latitude and y the other way round, x rises with the longitude and its size falls away
 *   from the equator, and y rises with the latitude and its size away from the middle meridian:
 *   over a cap that keeps clear of the poles and of the cut, the largest x is that of its
 *   easternmost longitude at the latitude nearest the equator when that longitude is east of the
 *   middle, and at the farthest latitude when it is west, and so on for the least x and for y;
 * - frames that read their own bounds (`FrameReading`: the conic and transverse frames of the core, which their definitions carry): d3's conic
 *   maps with any parallels, x = ρ(φ) sin nλ and y = ρ0 - ρ(φ) cos nλ with ρ monotone and |n|
 *   at most 1, bounded by the product of the ranges of ρ and of the sine and cosine of nλ; and
 *   transverse Mercator, which d3 makes by rolling the sphere a quarter turn more, x rising with
 *   the rolled latitude and y = -λ of the rolled longitude.
 *
 * Everything d3 passes to the clip rectangle of a line or ring whose points a cap holds is the
 * map of a point of that cap: the points themselves, the points it puts on the arcs between them
 * when it resamples, and the points where it cuts those arcs at a clip circle or at the edge of
 * the map, all of which lie on arcs that the cap holds. When the map puts every point of the cap
 * beyond one side of the rectangle, d3 has only straight lines to draw between points beyond
 * that side, and none of those enters the rectangle. That holds whatever the precision, with
 * `precision(0)` too, where d3 draws the straight line between two points however far the arc
 * between them strays from it, and it holds where a corner of the rectangle lies off the map, as
 * with a globe whose edge crosses the canvas.
 */
export interface ViewFrame {
  /** The turned x, y and z of a point as three rows of three numbers. */
  rows: Float64Array
  /** True for a pseudocylindrical map, false for an azimuthal or a monotone one. */
  cylindrical: boolean
  /** True for a monotone map (`ProjectionFrame`), false for the others. */
  monotone: boolean
  /** The formula of the map, in units of its scale, y up; of the turned longitude and latitude in radians. */
  raw: (lambda: number, phi: number) => [number, number]
  /** Azimuthal: the least turned x of a point that d3 passes, a little beyond the clip circle. */
  reach: number
  /** Beyond the left side: x of every point, in units of the scale from the middle of the turned sphere, is less. */
  left: number
  /** Beyond the right side: it is greater. */
  right: number
  /** Beyond the top: y of every point, in units of the scale and up, is greater. */
  top: number
  /** Beyond the bottom: it is less. */
  bottom: number
  /** What `beyondFrame` reads of the frame without the formula, from its first call on. */
  bounds?: FrameBounds
  /** Of a frame that reads its own bounds (`FrameReading`: the conic and transverse frames of the core), what it reads. */
  reading?: FrameReading | null
  /** The turn of the sphere the map is the formula on: `rotate()`'s, or that turned by the frame's roll (`ProjectionFrame.roll`). */
  turned?: Rotation
}
type Rotation = ReturnType<typeof geoRotation>

// What a frame that reads its own bounds reads (`FrameReading` of `core/frames`), as the culling knew it in 0.15.5.
export type {FrameReading}

function unitOf(point: readonly number[], into: Float64Array, at: number): void {
  const lon = point[0] * RAD, lat = point[1] * RAD, c = Math.cos(lat)
  into[at] = c * Math.cos(lon); into[at + 1] = c * Math.sin(lon); into[at + 2] = Math.sin(lat)
}

/**
 * What can be told about what a projection of a sphere shows: its clip circle, when it has one,
 * and what its clip rectangle shows. Null when nothing can be told, or when the projection
 * clips in a way of its own, so that nothing may be left out.
 *
 * It holds for projections that are cut nowhere but along the antimeridian of the turned
 * sphere, as those of d3-geo are. A few points are projected and carried back first: a
 * projection that does not bring them back is not trusted with its clip rectangle, and neither
 * is one that does not resample arcs, or resamples them coarsely against the rectangle.
 */
export function sphereView(projection: GeoProjection): SphereView | null {
  const settings = projection as unknown as Settings
  if (typeof projection !== 'function' || typeof settings.rotate !== 'function') return null
  const rotate = settings.rotate.call(projection)
  // d3 keeps the stream it made for a sink and gives it again for the same sink. A projection that makes a stream of its
  // own each time (d3-geo-projection's polyhedral, interrupted and Gilbert maps) clips in a way of its own.
  const none = () => {}, sink = {point: none, lineStart: none, lineEnd: none, polygonStart: none, polygonEnd: none, sphere: none}
  if (typeof projection.stream === 'function' && projection.stream(sink) !== projection.stream(sink)) return null
  if (!rotate || !Number.isFinite(rotate[0]) || !Number.isFinite(rotate[1]) || !Number.isFinite(rotate[2] ?? 0)) return null
  // d3 reports 0 for no clip circle and NaN for clipping that was set by hand.
  let angle = typeof settings.clipAngle === 'function' ? settings.clipAngle.call(projection) ?? 0 : NaN
  // A map cut into lobes (`lobeClip`): its preclip carries its seams. It has no clip circle.
  const preclip = typeof settings.preclip === 'function' && !(angle >= 0) ? settings.preclip.call(projection) : null
  const lobed = typeof preclip === 'function' && typeof (preclip as {lobes?: unknown}).lobes === 'object'
  if (lobed) angle = 0
  if (!(angle >= 0 && angle <= 180)) return null
  const circle = angle > 0 && angle < 180
  const extent = typeof settings.clipExtent === 'function' ? settings.clipExtent.call(projection) : null
  let turned = geoRotation([rotate[0], rotate[1], rotate[2] ?? 0])
  const frame = extent ? frameOf(projection, rotate, turned, extent, angle) : null
  // A map that turns the sphere about its middle more than `rotate()` says (d3's transverse Mercator, a quarter turn):
  // when the frame of such a map is the projection's, the turn is the one d3 applies, and all below rests on it. d3's
  // transverse Mercator is the one map of d3-geo that does so, and it is known by its formula with no frame registered.
  if (frame) turned = frame.turned!
  else {
    const rolled = geoRotation([rotate[0], rotate[1], (rotate[2] ?? 0) + 90])
    if (fitsFormula(projection, rolled, transverseRaw)) turned = rolled
  }
  // A map that clips to a circle about another point than its rotation says (d3-geo-projection's Gilbert and Hammer
  // retroazimuthal maps): nothing can be told of it. A map whose registered frame fits puts ten points where its formula
  // on `turned` does, so it turns the sphere as `turned` says, and d3 clips a stream of such a map to the circle about
  // the middle of that turn: it is not asked again point by point, whose points a host that counts what its stream is
  // given would count as drawn (0.15.6).
  if (circle && !frame && typeof projection.stream === 'function' && !circleHolds(projection, turned, angle)) return null
  let inner: Cap | null = null, outer: Cap | null = null, rim: Float64Array | null = null, turn: Float64Array | null = null
  // d3 asks for more than a millionth; half of that leaves no doubt about what it was given.
  const half = circle && Math.abs(Math.cos(angle * RAD)) < 5e-7
  if (circle) {
    // The circle is centred on the point that the rotation brings to longitude 0, latitude 0.
    const centre = new Float64Array(3)
    unitOf(turned.invert([0, 0]), centre, 0)
    inner = capOf(centre[0], centre[1], centre[2], Math.max(0, angle * RAD - 1e-6))
    outer = capOf(centre[0], centre[1], centre[2], Math.min(Math.PI, angle * RAD + 1e-6))
    const within = Math.max(0, angle * RAD - RIM)
    rim = Float64Array.of(Math.cos(within), Math.cos(Math.min(Math.PI, angle * RAD + RIM)), within, Math.sin(within))
    const axes = new Float64Array(9)
    unitOf(turned([0, 0]), axes, 0); unitOf(turned([90, 0]), axes, 3); unitOf(turned([0, 90]), axes, 6)
    // As d3's clipCircle has it: the start of its clipping, [0, -radius] or [-pi, radius - pi].
    const small = Math.cos(angle * RAD) > 0
    turn = Float64Array.of(axes[0], axes[3], axes[6], axes[1], axes[4], axes[7], axes[2], axes[5], axes[8], small ? 0 : -Math.PI, small ? -angle * RAD : angle * RAD - Math.PI)
  }
  let shown: Cap | null = null, sides: ViewSides | null = null
  const precision = resampling(projection, extent)
  // A lobed map is culled by its frame alone: what its rectangle shows on the sphere is not bounded by the border.
  if (lobed) return frame ? {marks: new Float64Array(0), inner: null, outer: null, rim: null, half: false, seam: null, shown: null, sides: null, frame, turn: null, lobed} : null
  if (extent && precision > 0 && trusted(projection, turned, angle)) {
    // What d3 may draw into the rectangle: the arcs that pass within twice the precision of it.
    const wider = 2 * precision
    const held = extentCap(projection, extent[0][0] - wider, extent[0][1] - wider, extent[1][0] + wider, extent[1][1] + wider, outer)
    if (held) {shown = held.cap; sides = held.sides}
  }
  if (!circle && !shown && !frame) return null
  // Where d3's clipping starts from, and the poles it measures a polygon against, in turned coordinates.
  const starts: [number, number][] = [[0, -90], [0, 90]]
  if (angle > 0) starts.push(angle < 90 ? [0, -angle] : [-180, angle - 180])
  const marks = new Float64Array(starts.length * 3)
  for (let k = 0; k < starts.length; k++) unitOf(turned.invert(starts[k]), marks, k * 3)
  // A clip circle of up to a quarter turn keeps everything clear of the cut on the far side. An azimuthal map whose
  // formula is known has no cut there: s(X) (Y, Z) runs on across the turned antimeridian, and d3 clips it to its circle
  // alone (0.15.9, #67: the regions beyond a stereographic or azimuthal equal-area map's view that reached that half
  // circle were given to d3 whole).
  let seam: Float64Array | null = null
  if (!(angle > 0 && angle <= 90.01) && !(frame && !frame.cylindrical && !frame.monotone && !frame.reading)) {
    const axes = new Float64Array(9)
    unitOf(turned([0, 0]), axes, 0); unitOf(turned([90, 0]), axes, 3); unitOf(turned([0, 90]), axes, 6)
    seam = Float64Array.of(axes[0], axes[3], axes[6], axes[1], axes[4], axes[7])
  }
  return {marks, inner, outer, rim, half, seam, shown, sides, frame, turn}
}

/**
 * Points of the turned sphere at which a map is compared with a formula: longitude and latitude in degrees. Off whole
 * degrees since 0.18.0: a map cut into lobes puts a point on a seam into the lobe west of it, and a turn of the sphere
 * that brings a point back to a seam to the last bit or not decides between two places far apart (Goode's seam at −20°).
 */
const PROBES = [[-170.37, -80.21], [-95.13, 45.29], [-20.71, -5.17], [65.43, 30.11], [140.29, -70.33], [179.07, 84.19], [-140.53, 60.41], [100.61, -40.23], [30.17, 75.37], [-60.47, -25.13]]
/** How near a pole of the turned sphere, as the cosine of the angle, a cap may come under a pseudocylindrical map: d3 puts the pole itself on an edge that passes it within a millionth of a radian or so. */
const POLE_CLEAR = Math.cos(1e-4)

type Raw = (lambda: number, phi: number) => [number, number]

/**
 * The clip rectangle as a `ViewFrame`, or null when the map is none of those registered. The map
 * is known by what it does: ten points are projected and compared with the formula, taken with
 * the scale the projection reports and with the place it gives the middle of the turned sphere,
 * so a projection that is turned on the canvas, mirrored or made otherwise does not pass. An
 * azimuthal map is taken only with a clip circle, as d3 makes it, and the gnomonic one only with
 * a circle narrower than a quarter turn.
 */
function frameOf(projection: GeoProjection, rotate: [number, number, number?], turned: Rotation, extent: [[number, number], [number, number]], angle: number): ViewFrame | null {
  const scale = (projection as unknown as {scale?: () => number}).scale
  if (typeof scale !== 'function') return null
  const k = scale.call(projection)
  const x0 = extent[0][0], y0 = extent[0][1], x1 = extent[1][0], y1 = extent[1][1]
  if (!(k > 0) || !Number.isFinite(k) || !(x1 >= x0 && y1 >= y0) || !Number.isFinite(x0 + y0 + x1 + y1)) return null
  const origin = projection(turned.invert([0, 0]))
  if (!origin || !Number.isFinite(origin[0]) || !Number.isFinite(origin[1])) return null
  const tx = origin[0], ty = origin[1]
  const circle = angle > 0 && angle < 180
  let raw: Raw | null = null, shape = '', reading: FrameReading | null = null, turn = turned
  // The registered frames (`registerProjectionFrame`), azimuthal ones first and only under a clip circle.
  for (let pass = circle ? 0 : 1; !raw && pass < 2; pass++) {
    for (const frame of projectionFrames) {
      if (frame.shape === 'azimuthal' === pass > 0) continue
      // A frame that reads its own bounds reads them for this projection, and one with a roll is tried on the sphere
      // turned by it (which leaves the middle of the map where it was).
      const {read, roll} = frame, found = read ? read(projection) : null, candidate = read ? found?.raw : frame.raw
      const t = roll ? geoRotation([rotate[0], rotate[1], (rotate[2] ?? 0) + roll]) : turned
      if (candidate && probed(projection, t, candidate, k, tx, ty)) {raw = candidate!; shape = frame.shape; reading = found; turn = t; break}
    }
  }
  if (!raw) return null
  const cylindrical = shape === 'pseudocylindrical', monotone = shape === 'monotone'
  // The least turned x that d3 passes under the clip circle: a millionth of a radian beyond it.
  const azimuthal = shape === 'azimuthal', reach = azimuthal ? Math.cos(Math.min(Math.PI, angle * RAD + 1e-6)) : -1
  if (azimuthal && !(spread(raw, reach) > 0 && Number.isFinite(spread(raw, reach)))) return null
  const axes = new Float64Array(9)
  unitOf(turn([0, 0]), axes, 0); unitOf(turn([90, 0]), axes, 3); unitOf(turn([0, 90]), axes, 6)
  const rows = Float64Array.of(axes[0], axes[3], axes[6], axes[1], axes[4], axes[7], axes[2], axes[5], axes[8])
  // A point counts as beyond a side only when it lies clear of it by this much, in pixels.
  const clear = 1e-3 + 1e-9 * k
  return {rows, cylindrical, monotone, raw, reach, left: (x0 - clear - tx) / k, right: (x1 + clear - tx) / k, top: (ty - (y0 - clear)) / k, bottom: (ty - (y1 + clear)) / k, reading, turned: turn}
}

/**
 * True when the ten probes of the turned sphere `t` go where the formula puts them, taken with the scale `k` the
 * projection reports and with the middle of the turned sphere at (tx, ty).
 */
function probed(projection: GeoProjection, t: Rotation, raw: Raw, k: number, tx: number, ty: number): boolean {
  const tolerance = 1e-6 + 1e-9 * k
  for (let i = 0; i < PROBES.length; i++) {
    const at = projection(t.invert(PROBES[i] as [number, number])), [x, y] = raw(PROBES[i][0] * RAD, PROBES[i][1] * RAD)
    if (!(at !== null && Math.abs(at[0] - (tx + k * x)) <= tolerance && Math.abs(at[1] - (ty - k * y)) <= tolerance)) return false
  }
  return true
}
/** True when the projection is the formula on the turned sphere `t` (`probed`), at the scale it reports. */
function fitsFormula(projection: GeoProjection, t: Rotation, raw: Raw): boolean {
  const scale = (projection as unknown as {scale?: () => number}).scale
  const k = typeof scale === 'function' ? scale.call(projection) : NaN, origin = k > 0 && Number.isFinite(k) ? projection(t.invert([0, 0])) : null
  return !!origin && Number.isFinite(origin[0]) && Number.isFinite(origin[1]) && probed(projection, t, raw, k, origin[0], origin[1])
}
/**
 * d3-geo's transverse Mercator formula (transverseMercatorRaw): Mercator with x and y exchanged. d3 applies it on the
 * sphere turned a quarter turn more about the middle of the map than `rotate()` reports.
 */
function transverseRaw(lambda: number, phi: number): [number, number] {
  return [Math.log(Math.tan((Math.PI / 2 + phi) / 2)), -lambda]
}

/** How far inside and outside the clip circle `circleHolds` asks d3 about points, in radians, at the most. */
const CIRCLE_PROBE = 1e-8
type Clips = {postclip?: (clip?: unknown) => unknown; clipExtent?: (extent?: [[number, number], [number, number]] | null) => unknown}
const unclipped = (stream: unknown) => stream

/**
 * False when the projection clips to another circle than that of `turned` and `angle`, or draws a point elsewhere than
 * it projects it: of 32 points at sixteen bearings, d = 1e-8 rad (less for a circle within 4e-8 of a point or of the
 * whole sphere: a quarter of what is left) inside and outside the circle, those inside are drawn, where the projection
 * puts them, and those outside are not (0.15.9, docs/view-0159.md). A point on its own goes through
 * d3's clipping as any point does, so this asks d3 itself, with the clip rectangle taken off while it asks (and put back
 * as it was): a point the rectangle would cut away answers too, wherever the view is. A circle whose middle lies ε from
 * the one assumed draws a point at distance a and bearing β from the assumed middle exactly when
 * cos a cos ε + sin a sin ε cos(β - β0) > cos r; some point of the sixteen at r + d lies within π/16 of β0 and is drawn
 * once ε > d / cos(π/16) (to first order; `tests/unit/view-0159.spec.ts` checks every ε up to π over a grid of radii
 * and bearings). So the circle d3 clips to is the one assumed within ~1e-8 rad,
 * far inside the millionth of a radian the culling keeps from it. A map that turns the sphere about the middle of the
 * circle more than it says (transverse Mercator without its turn) clips to the same circle; `fitsFormula` knows that
 * one. A projection without d3's `postclip` is not asked, and gets no view.
 */
function circleHolds(projection: GeoProjection, turned: Rotation, angle: number): boolean {
  const clips = projection as unknown as Clips
  if (typeof clips.postclip !== 'function') return false
  let seen = false, sx = 0, sy = 0
  const none = () => {}, before = clips.postclip(), extent = typeof clips.clipExtent === 'function' ? clips.clipExtent() as [[number, number], [number, number]] | null : null
  try {
    clips.postclip(unclipped)
    const stream = projection.stream({point(x, y) {seen = true; sx = x; sy = y}, lineStart: none, lineEnd: none, polygonStart: none, polygonEnd: none, sphere: none})
    const holds = (point: [number, number], inside: boolean) => {
      const pixel = projection(point)
      seen = false
      stream.point(point[0], point[1])
      // A map that draws a point elsewhere than it projects it (Gilbert's, turned) is not what it says either.
      if (seen && !(pixel && Math.abs(sx - pixel[0]) + Math.abs(sy - pixel[1]) < 1e-6)) return false
      return seen === inside
    }
    const radius = angle * RAD, d = Math.min(CIRCLE_PROBE, radius / 4, (Math.PI - radius) / 4)
    for (let k = 0; k < 32; k++) {
      // Bearings half a step off the turned meridians, so that no point comes within 5.6° of a turned pole, where d3's
      // rotation (an arcsine) keeps a hundred-millionth of a radian at best.
      const reach = radius + (k & 1 ? d : -d), bearing = ((k >> 1) + 0.5) / 16 * 2 * Math.PI
      // The point at that distance and bearing from the middle of the turned sphere.
      const x = Math.cos(reach), y = Math.sin(reach) * Math.cos(bearing), z = Math.sin(reach) * Math.sin(bearing)
      if (!holds(turned.invert([Math.atan2(y, x) / RAD, Math.atan2(z, Math.sqrt(x * x + y * y)) / RAD]), !(k & 1))) return false
    }
    return true
  } finally {
    if (extent) clips.clipExtent!(extent)
    else clips.postclip(before)
  }
}

/** Of an azimuthal map: s of a turned x, the ratio of the distance from the middle of the map to the distance from the axis. */
function spread(raw: Raw, x: number): number {
  const angle = Math.max(1e-8, Math.acos(Math.max(-1, Math.min(1, x))))
  return raw(angle, 0)[0] / Math.sin(angle)
}

/** Relative room on s and f, for the last digits of the formula. */
const ROOM = 1e-12

/** True when a value a times b lies wholly beyond `low` or `high`, with a in [a0, a1] and b > 0 in [b0, b1]. */
function productBeyond(a0: number, a1: number, b0: number, b1: number, low: number, high: number): boolean {
  return a1 * (a1 >= 0 ? b1 : b0) < low - 1e-12 || a0 * (a0 >= 0 ? b0 : b1) > high + 1e-12
}

/**
 * What `beyondFrame` reads of a frame without the formula, made on its first call for the frame.
 * The formula is evaluated at points of a grid and at the ends of brackets found by bisection,
 * and each answer is read off the bracket that holds the cap: yes when even the side of it that
 * favours the cap puts the cap beyond the rectangle, no when even the other side does not, and
 * the formula itself between the two. f and s change one way only (`ViewFrame`), so the grid
 * values bound them on each side; the answer is that of the formula, and the formula is
 * evaluated only for a cap that lies within a few millionths of a side.
 */
interface FrameBounds {
  /** Pseudocylindrical: the sines of the latitude below which y is surely not above the top and above which it surely is; the same for the bottom, the other way round. */
  top0: number
  top1: number
  bottom0: number
  bottom1: number
  /**
   * f at the latitudes whose sines are i / GRID (pseudocylindrical), then y at the latitudes whose sines are
   * (2i + 1) / BANDS - 1, the middles of the bands of `shownShare`; or s at the turned x that lies i / GRID of the way
   * from `reach` to 1 (azimuthal); or x, then y, at the turned longitude i / BANDS of a half turn and the latitude
   * whose sine is j / BANDS, at i (BANDS + 1) + j (monotone).
   */
  grid: Float64Array
}
const GRID = 128
/** The bands of latitude, of equal area, over which the share of the sphere a pseudocylindrical map shows is summed (`shownShare`). */
export const BANDS = 64
/** The points of the grid of a monotone map, and where its y begins. */
export const BOX = (BANDS + 1) * (BANDS + 1)
const gridsByRaw = new Map<Raw, Float64Array>()
let azimuthalGrid: {raw: Raw; reach: number; grid: Float64Array} | null = null

/** The sines of latitude between which y of the map first exceeds `limit`: [below, at or above]; both ±Infinity at the ends. */
function crossing(raw: Raw, limit: number): [number, number] {
  let low = -POLE_CLEAR, high = POLE_CLEAR
  if (raw(0, Math.asin(low))[1] > limit) return [-Infinity, low]
  if (!(raw(0, Math.asin(high))[1] > limit)) return [Infinity, Infinity]
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2
    if (raw(0, Math.asin(middle))[1] > limit) high = middle
    else low = middle
  }
  return [low, high]
}

/** What `beyondFrame` and `shownShare` read of a frame, made on the first call for it (`FrameBounds`). */
export function frameBounds(frame: ViewFrame): FrameBounds {
  if (frame.bounds) return frame.bounds
  const raw = frame.raw
  if (frame.monotone) {
    let grid = gridsByRaw.get(raw)
    if (!grid) {
      grid = new Float64Array(2 * BOX)
      for (let i = 0; i <= BANDS; i++) {
        for (let j = 0; j <= BANDS; j++) {
          const [x, y] = raw(i / BANDS * Math.PI, Math.asin(j / BANDS))
          grid[i * (BANDS + 1) + j] = x; grid[BOX + i * (BANDS + 1) + j] = y
        }
      }
      gridsByRaw.set(raw, grid)
    }
    return frame.bounds = {top0: 0, top1: 0, bottom0: 0, bottom1: 0, grid}
  }
  if (!frame.cylindrical) {
    let made = azimuthalGrid
    if (!made || made.raw !== raw || made.reach !== frame.reach) {
      const grid = new Float64Array(GRID + 1), reach = frame.reach
      for (let i = 0; i <= GRID; i++) grid[i] = spread(raw, i === GRID ? 1 : reach + (1 - reach) * i / GRID)
      azimuthalGrid = made = {raw, reach, grid}
    }
    return frame.bounds = {top0: 0, top1: 0, bottom0: 0, bottom1: 0, grid: made.grid}
  }
  let grid = gridsByRaw.get(raw)
  if (!grid) {
    grid = new Float64Array(GRID + 1 + BANDS)
    for (let i = 0; i <= GRID; i++) grid[i] = raw(1, Math.asin(i / GRID))[0]
    for (let i = 0; i < BANDS; i++) grid[GRID + 1 + i] = raw(0, Math.asin((2 * i + 1) / BANDS - 1))[1]
    gridsByRaw.set(raw, grid)
  }
  const [top0, top1] = crossing(raw, frame.top + 1e-12)
  // y below the bottom: the sine of latitude at or below `bottom0` surely, above `bottom1` surely not.
  const [bottom0, bottom1] = crossing(raw, frame.bottom - 1e-12)
  return frame.bounds = {top0, top1, bottom0, bottom1, grid}
}

/**
 * True when the map puts every point of a cap beyond one side of the clip rectangle (`ViewFrame`).
 * s or f is read three times: off the grid at the side of each bracket that favours the cap (yes
 * is the answer when that puts the cap beyond), at the other side (no is the answer when that does
 * not), and from the formula at the cap itself.
 */
export function beyondFrame(frame: ViewFrame, cap: Cap): boolean {
  const raw = frame.raw, reading = frame.reading
  const rows = frame.rows, x = cap[0], y = cap[1], z = cap[2], cos = cap[4], sin = cap[5]
  const dz = rows[6] * x + rows[7] * y + rows[8] * z, sz = Math.sqrt(Math.max(0, 1 - dz * dz))
  const least = -dz >= cos ? -1 : dz * cos - sz * sin, most = dz >= cos ? 1 : dz * cos + sz * sin
  const dy = rows[3] * x + rows[4] * y + rows[5] * z, monotone = frame.monotone || !!reading
  const bounds = reading ? null : frameBounds(frame), grid = bounds?.grid as Float64Array
  if (!frame.cylindrical && !monotone) {
    const dx = rows[0] * x + rows[1] * y + rows[2] * z, sx = Math.sqrt(Math.max(0, 1 - dx * dx)), reach = frame.reach
    const high = dx >= cos ? 1 : dx * cos + sx * sin, from = Math.max(-dx >= cos ? -1 : dx * cos - sx * sin, reach)
    if (!(from <= high)) return false
    // s falls as the turned x grows: s(high) and s(from) lie between the grid values on either side.
    const span = GRID / (1 - reach), h = (high - reach) * span, f = (from - reach) * span
    const sy = Math.sqrt(Math.max(0, 1 - dy * dy)), west = -dy >= cos ? -1 : dy * cos - sy * sin, east = dy >= cos ? 1 : dy * cos + sy * sin
    if (sidesBeyond(frame, least, most, west, east, grid[Math.min(GRID, Math.ceil(h))], grid[Math.max(0, Math.floor(f))])) return true
    if (!sidesBeyond(frame, least, most, west, east, grid[Math.max(0, Math.floor(h))], grid[Math.min(GRID, Math.ceil(f))])) return false
    return sidesBeyond(frame, least, most, west, east, spread(raw, high), spread(raw, from))
  }
  if (!(most < POLE_CLEAR && least > -POLE_CLEAR)) return false
  if (!monotone) {
    if (least >= bounds!.top1 || most <= bounds!.bottom0) return true
    // Between the brackets: y of the formula at the least and the most latitude.
    if (!(least <= bounds!.top0 && most >= bounds!.bottom1) && (raw(0, Math.asin(least))[1] > frame.top + 1e-12 || raw(0, Math.asin(most))[1] < frame.bottom - 1e-12)) return true
  }
  // The longitudes a cap spans that holds no pole: those of its centre, give or take the angle whose sine is the sine
  // of its radius over the cosine of the latitude of its centre. It has to keep clear of the cut.
  if (!(sz > sin)) return false
  const lon = Math.atan2(dy, rows[0] * x + rows[1] * y + rows[2] * z), half = Math.asin(Math.min(1, sin / sz)) + 1e-9
  if (!(lon - half > -Math.PI + 1e-6 && lon + half < Math.PI - 1e-6)) return false
  // f falls away from the equator: the sines of the nearest and the farthest latitude, f of which lie between the grid
  // values on either side.
  const near = least > 0 ? least : most < 0 ? -most : 0, far = Math.max(-least, most)
  const west = lon - half, east = lon + half
  // A frame that reads its own bounds reads them over the same box (`FrameReading`).
  if (reading) return reading.beyond(frame, west, east, least, most)
  if (monotone) {
    // x and y over the box of longitudes and latitudes, read as f is: off the grid twice, then from the formula.
    if (boxBeyond(frame, 0, west, east, least, most, near, far)) return true
    return boxBeyond(frame, 1, west, east, least, most, near, far) && boxBeyond(frame, 2, west, east, least, most, near, far)
  }
  if (productBeyond(west, east, grid[Math.ceil(far * GRID)] * (1 - ROOM), grid[Math.floor(near * GRID)] * (1 + ROOM), frame.left, frame.right)) return true
  if (!productBeyond(west, east, grid[Math.floor(far * GRID)] * (1 - ROOM), grid[Math.ceil(near * GRID)] * (1 + ROOM), frame.left, frame.right)) return false
  return productBeyond(west, east, raw(1, Math.asin(far))[0] * (1 - ROOM), raw(1, Math.asin(near))[0] * (1 + ROOM), frame.left, frame.right)
}

/**
 * Of a monotone map: true when x or y over a box of turned longitudes from `west` to `east` and sines of latitude from
 * `least` to `most` (`near` and `far` the least and the most size of those) lies beyond a side, each read as
 * `boxSize` reads it. x is largest at the eastern end, at the latitude nearest the equator when that end lies east
 * of the middle and at the farthest when it lies west; y is largest at the northern end, at the longitude farthest
 * from the middle when that end lies north of the equator and at the nearest when it lies south; and the least of
 * each the other way round.
 */
function boxBeyond(frame: ViewFrame, reading: number, west: number, east: number, least: number, most: number, near: number, far: number): boolean {
  const wide = Math.max(-west, east), narrow = west > 0 ? west : east < 0 ? -east : 0
  return (east >= 0 ? boxSize(frame, reading, east, near, 0, true) : -boxSize(frame, reading, -east, far, 0, false)) < frame.left - 1e-12
    || (west <= 0 ? -boxSize(frame, reading, -west, near, 0, true) : boxSize(frame, reading, west, far, 0, false)) > frame.right + 1e-12
    || (most >= 0 ? boxSize(frame, reading, wide, most, BOX, true) : -boxSize(frame, reading, narrow, -most, BOX, false)) < frame.bottom - 1e-12
    || (least <= 0 ? -boxSize(frame, reading, wide, -least, BOX, true) : boxSize(frame, reading, narrow, least, BOX, false)) > frame.top + 1e-12
}

/**
 * Of a monotone map: the size of x (`at` 0) or y (`at` BOX) at a turned longitude `a` from 0 to π and a sine of
 * latitude `s` from 0 to 1, with room, larger (`away`) or smaller than the formula's: reading 0 takes the grid value
 * on the side of `away`, 1 the one on the other side, and 2 the formula. The size of x rises with the longitude and
 * falls with the latitude, that of y rises with both.
 */
function boxSize(frame: ViewFrame, reading: number, a: number, s: number, at: number, away: boolean): number {
  const room = away ? 1 + ROOM : 1 - ROOM
  if (reading > 1) return frame.raw(a, Math.asin(s))[at ? 1 : 0] * room
  const up = away === !reading, i = a * (BANDS / Math.PI), j = s * BANDS
  return frame.bounds!.grid[at + (up ? Math.ceil(i) : Math.floor(i)) * (BANDS + 1) + (up === (at > 0) ? Math.ceil(j) : Math.floor(j))] * room
}

/** Of an azimuthal map: true when s between `s0` and `s1`, with room, puts a cap beyond a side, its turned y and z in the ranges given. */
function sidesBeyond(frame: ViewFrame, least: number, most: number, west: number, east: number, s0: number, s1: number): boolean {
  s0 *= 1 - ROOM; s1 *= 1 + ROOM
  return productBeyond(least, most, s0, s1, frame.bottom, frame.top) || productBeyond(west, east, s0, s1, frame.left, frame.right)
}

/**
 * How near the clip circle a point has to lie for d3 to take it for the point where an edge
 * crosses the circle, with room: within a millionth of a radian in both turned coordinates is
 * within 1.42 millionths, whatever the turn.
 */
const RIM = 2e-6
/**
 * True when a point, as a unit vector, lies more than two millionths of a radian from the clip
 * circle of the view, or the view has none. Where an edge enters its clip circle d3 starts from
 * the point on the circle, and leaves out the end of the edge when it takes the two for one.
 */
export function clearOfCircle(view: SphereView, x: number, y: number, z: number): boolean {
  const rim = view.rim, outer = view.outer
  if (!rim || !outer) return true
  const d = x * outer[0] + y * outer[1] + z * outer[2]
  return d > rim[0] || d < rim[1]
}

/** The coarsest resampling, in pixels, under which a clip rectangle is taken to cut arcs where they lie. */
const COARSEST = 4
/**
 * The precision, in pixels, to which d3 draws arcs where they lie, as far as the clip rectangle
 * can tell, and 0 when it does not: the projection has to resample them, to a precision that is
 * small against the rectangle (a thirty-second of its shorter side, and never more than 4
 * pixels).
 *
 * The clip rectangle cuts what d3 has drawn on the map, which is straight lines between the
 * points it projected. Resampling keeps the middle of each of those lines within the precision
 * of the arc, and the rest of it within half as much again as long as the arc bends one way;
 * the view is therefore taken of a rectangle that is wider by twice the precision on every
 * side. Without resampling (`precision(0)`) the line between two projected points runs wherever
 * the map puts it, however far from the arc: across a view that the arc keeps clear of, when
 * the two points are far apart. A clip circle is another matter: d3 cuts along it on the
 * sphere, arc by arc, whatever the precision.
 */
function resampling(projection: GeoProjection, extent: [[number, number], [number, number]] | null): number {
  const precision = (projection as unknown as {precision?: () => number}).precision
  if (!extent || typeof precision !== 'function') return 0
  const value = precision.call(projection)
  return value > 0 && value <= Math.min(COARSEST, Math.min(extent[1][0] - extent[0][0], extent[1][1] - extent[0][1]) / 32) ? value : 0
}

/** True when the projection brings some points of what it shows back to where they came from. */
function trusted(projection: GeoProjection, turned: ReturnType<typeof geoRotation>, angle: number): boolean {
  const invert = projection.invert
  if (typeof invert !== 'function') return false
  const a = new Float64Array(3), b = new Float64Array(3)
  for (let k = 0; k < 8; k++) {
    let at: [number, number]
    if (angle > 0) {
      // Just inside the clip circle, all the way round.
      const reach = (Math.min(angle, 179.9) - 0.05) * RAD, turn = k / 8 * 2 * Math.PI
      const y = Math.sin(reach) * Math.cos(turn), z = Math.sin(reach) * Math.sin(turn)
      at = [Math.atan2(y, Math.cos(reach)) / RAD, Math.asin(z) / RAD]
    } else at = [(k & 1 ? -1 : 1) * (k & 2 ? 135 : 45), (k & 4 ? -1 : 1) * (k & 2 ? 60 : 30)]
    const point = turned.invert(at)
    const pixel = projection(point)
    if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) return false
    const back = invert.call(projection, pixel)
    if (!back || !Number.isFinite(back[0]) || !Number.isFinite(back[1])) return false
    unitOf(point, a, 0); unitOf(back, b, 0)
    if (!(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > 1 - 1e-8)) return false
  }
  if (!(angle > 0)) {
    // Without a clip circle the map is cut along the antimeridian of the turned sphere, and what is told of a
    // polygon at the cut rests on the rotation the projection reports. Two points a hair apart across the cut
    // land far from each other: a projection that turns the sphere otherwise than it says does not pass.
    for (const lat of [-40, 10, 60]) {
      const east = projection(turned.invert([180 - 1e-6, lat])), west = projection(turned.invert([-180 + 1e-6, lat]))
      const here = projection(turned.invert([0, lat])), near = projection(turned.invert([1, lat]))
      if (!east || !west || !here || !near) return false
      const apart = Math.sqrt((east[0] - west[0]) ** 2 + (east[1] - west[1]) ** 2), degree = Math.sqrt((here[0] - near[0]) ** 2 + (here[1] - near[1]) ** 2)
      if (!(apart > 0.01 * degree) || !(degree > 0)) return false
    }
  }
  return true
}

/**
 * False when nothing inside the cap is drawn under the view. A polygon is also kept whenever d3
 * would have to cut it or might read it as the rest of the globe: where the clipping cuts
 * through a polygon, d3 decides what is drawn, including what it gets wrong for a polygon that
 * only just crosses the clip circle.
 */
export function capInView(view: SphereView, cap: Cap, polygon = true): boolean {
  return capState(view, cap, polygon) !== 0
}

/** The cosine and sine of how near a pole of the turned sphere a line may come under a clip circle that is not half the globe. */
const POLE_NEAR_COS = Math.cos(1e-4), POLE_NEAR_SIN = Math.sin(1e-4)
/** How near a pole of the turned sphere a shape may come and still be thinned: there a map bends arcs most. */
const POLE_COS = Math.cos(10 * RAD), POLE_SIN = Math.sin(10 * RAD)
/**
 * What the view makes of a shape inside the cap: 0 when nothing of it is drawn (as `capInView`
 * tells), 2 when it is drawn and the points of it that lie beyond the view may be thinned with
 * `thinPolygons` or `thinLine`, and 1 when it is drawn and d3 has to be given all of it: d3
 * cuts it or may read it as the rest of the globe, it comes within 10° of a pole of the turned
 * sphere, or the view has no sides. 3 is for a polygon whose cap lies beyond the view but
 * reaches the cut of the map or holds a pole of the turned sphere: nothing of it is drawn when
 * `seamHeld` says so of its rings, and d3 has to be given all of it otherwise. Under a clip
 * circle, 3 is for a polygon whose cap lies wholly outside the circle and holds a pole or
 * reaches the cut, or lies beyond one side of the clip rectangle of a known map and holds a pole
 * or reaches the cut while it lies wholly inside the circle, or crosses a circle half the globe
 * (`circleHeld`). 4 is for a polygon
 * under a view without sides on a map whose formula is known, inside its clip circle if it has
 * one: it is drawn, and its ring points may be thinned with `thinFramed`.
 */
export function capState(view: SphereView, cap: Cap, polygon = true): 0 | 1 | 2 | 3 | 4 {
  // A lobed map: beyond a side in every lobe (`FrameReading` of its frame, which holds no pole and keeps clear of the
  // antimeridian), or given to d3 whole, which cuts it at the seams.
  if (view.lobed) return beyondFrame(view.frame!, cap) ? 0 : 1
  const x = cap[0], y = cap[1], z = cap[2]
  const marks = view.marks, seam = view.seam
  // What d3 has to see whole, when it is drawn at all.
  let whole = seam !== null && x * seam[0] + y * seam[1] + z * seam[2] <= 0 && Math.abs(x * seam[3] + y * seam[4] + z * seam[5]) <= cap[5] + 1e-9
  // A polygon that d3 may cut along the edge of the map or measure against a pole: what it draws of it follows from all of its rings.
  let asked = false
  if (polygon) {
    asked = whole
    for (let k = 0; !asked && k < marks.length; k += 3) asked = x * marks[k] + y * marks[k + 1] + z * marks[k + 2] > cap[4] - 1e-9
    if (asked && !view.outer && !seam) return 1
  }
  const outer = view.outer
  if (outer) {
    // Under a clip circle that is not half the globe d3 looks along every edge for a passage through the circle, and
    // takes the longitudes of the two ends for where the edge runs. An end at a pole of the turned sphere has
    // whatever longitude it was given: d3 then draws a chord of the circle for an edge that keeps clear of it. A line
    // that comes within a ten-thousandth of a radian of such a pole is d3's.
    if (!polygon && !view.half) {
      const near = cap[4] * POLE_NEAR_COS - cap[5] * POLE_NEAR_SIN
      for (let k = 0; k < 6; k += 3) if (!(cap[3] + 1e-4 < Math.PI) || x * marks[k] + y * marks[k + 1] + z * marks[k + 2] > near) return 1
    }
    const d = x * outer[0] + y * outer[1] + z * outer[2]
    // Wholly outside the circle: farther from its centre than the two radii together.
    if (cap[3] + outer[3] < Math.PI && d < cap[4] * outer[4] - cap[5] * outer[5]) return asked ? 3 : 0
    // A circle wider than a quarter turn leaves the half circle in view along which a map may be cut, and d3 no
    // longer cuts lines there: it draws an edge across the cut as a line from one edge of the map to the other.
    if (!polygon && whole) return 1
    // A shape that is not wholly inside it either is cut by it.
    const inner = view.inner!
    if (!(inner[3] > cap[3] && d > cap[4] * inner[4] + cap[5] * inner[5])) {
      // Under half the globe d3 joins what it cuts along the circle, within the cap unless across the gap (`circleHeld`).
      if (polygon) return view.half && view.frame && beyondFrame(view.frame, cap) ? 3 : 1
      whole = true
    }
    // Wholly inside: d3 cuts nothing. Under a pseudocylindrical map the frame tells nothing of a cap that holds a pole
    // or reaches the cut, where the map would join the ring across the map.
    if (asked) {
      const frame = view.frame
      return frame && beyondFrame(frame, cap) ? 3 : 1
    }
  }
  const shown = view.shown
  if (shown && cap[3] + shown[3] < Math.PI && x * shown[0] + y * shown[1] + z * shown[2] < cap[4] * shown[4] - cap[5] * shown[5] - 1e-12) return asked ? 3 : 0
  // On a map whose formula is known: beyond one side of the clip rectangle on the map itself. A polygon that d3 cuts
  // along the edge of the map is joined along that edge, by points that the cap does not hold.
  const frame = view.frame
  if (frame && !asked && !(polygon && whole) && beyondFrame(frame, cap)) return 0
  if (asked || whole) return 1
  // Without sides, the rings of a polygon may still be thinned against the formula of the map: here a clip circle
  // holds all of the cap (0.15.9, #9: until 0.15.8 only on a map without one).
  if (!view.sides && !(polygon && frame)) return 1
  // The two poles come first among the marks.
  const near = cap[4] * POLE_COS - cap[5] * POLE_SIN
  for (let k = 0; k < 6; k += 3) if (x * marks[k] + y * marks[k + 1] + z * marks[k + 2] > near) return 1
  return view.sides ? 2 : 4
}

/**
 * How near a pole of the turned sphere a ring may pass before d3 is asked what it makes of it:
 * an edge that passes within a millionth of a radian or so, d3 takes to run through the pole.
 */
const POLE_MARGIN = 1e-4

/**
 * For polygons under a view for which `capState` answers 3: true when everything d3 draws of
 * them lies inside the cap, so that nothing of them is drawn, and false when d3 has to be given
 * all of them. Pass the cap that holds them and the points of their rings as
 * `unitsOf(ring, true)` gives them.
 *
 * Such polygons may cross the half circle along which the map is cut, or lie round a pole of the
 * turned sphere. d3 cuts their rings where they cross and joins the pieces along the cut, each
 * time from one crossing to the next one along it. Which stretches it takes follows from whether
 * it reads the pole it starts from as inside, and that from how often the rings go round the
 * axis: the crossings to the east less those to the west. When they go round as often one way as
 * the other, every stretch runs between two crossings on the same edge of the map, and a cap
 * narrower than a hemisphere holds the stretch between two of its points. When they go round
 * once, one stretch runs over a pole, and that pole has to be the one inside the cap: the
 * southern one for rings that go round to the east, as the outline of a polygon round it does.
 * Whatever else the rings do is left to d3, and so is a ring that passes within a
 * ten-thousandth of a radian of a pole. A point on the cut itself, as data cut at the
 * antimeridian has them, changes nothing: how often the rings go round the axis does not depend
 * on which side such a point is counted to, and neither does which pole d3 starts from.
 */
export function seamHeld(view: SphereView, cap: Cap, units: readonly (readonly Float64Array[])[]): boolean {
  const seam = view.seam, marks = view.marks
  if (view.outer) return circleHeld(view, cap, units)
  if (!seam) return false
  const x0 = seam[0], x1 = seam[1], x2 = seam[2], y0 = seam[3], y1 = seam[4], y2 = seam[5]
  for (const polygon of units) {
    // Crossings of the cut to the east less those to the west.
    let round = 0
    for (const unit of polygon) {
      const end = unit.length
      if (!end) continue
      // The edge that closes the ring comes first: from the last point to the first.
      let px = unit[end - 3] * x0 + unit[end - 2] * x1 + unit[end - 1] * x2, py = unit[end - 3] * y0 + unit[end - 2] * y1 + unit[end - 1] * y2
      for (let j = 0; j < end; j += 3) {
        const a = unit[j], b = unit[j + 1], c = unit[j + 2]
        const x = a * x0 + b * x1 + c * x2, y = a * y0 + b * y1 + c * y2
        // A point at a pole.
        if (x <= POLE_MARGIN && x >= -POLE_MARGIN && y <= POLE_MARGIN && y >= -POLE_MARGIN) return false
        if (py > 0 !== y > 0) {
          // Where the edge meets the plane of the cut: on the far side of the axis it crosses the cut.
          const ay = Math.abs(y), apy = Math.abs(py), cross = px * ay + x * apy
          if (!(Math.abs(cross) > POLE_MARGIN * (ay + apy))) return false
          if (cross < 0) round += y > 0 ? -1 : 1
        }
        if (px > 0 !== x > 0) {
          // Where it passes from the near half of the turned sphere to the far one: not at a pole.
          const ax = Math.abs(x), apx = Math.abs(px)
          if (!(Math.abs(py * ax + y * apx) > POLE_MARGIN * (ax + apx))) return false
        }
        px = x; py = y
      }
    }
    if (round === 0) continue
    // The southern pole comes first among the marks.
    const pole = round === 1 ? 0 : round === -1 ? 3 : -1
    if (pole < 0 || !(cap[0] * marks[pole] + cap[1] * marks[pole + 1] + cap[2] * marks[pole + 2] > cap[4])) return false
  }
  return true
}

/**
 * Under a clip circle, for polygons for which `capState` answers 3: true when everything d3
 * draws of them is the map of a point of their cap, so that nothing of them is drawn, and false
 * when d3 has to be given all of them. Their cap lies wholly outside the circle, or it lies
 * beyond one side of the clip rectangle and either lies wholly inside the circle or the circle
 * is half the globe. Pass the cap and the points of their rings as `unitsOf(ring, true)` gives
 * them.
 *
 * What d3's clipCircle makes of a polygon. A ring wholly inside the circle is written as it is.
 * Of a ring wholly outside it every point is hidden; under a circle half the globe or wider d3
 * then writes nothing of it, and under a narrower one it asks each edge for a passage through
 * the circle, which it finds where the great circle of the edge meets the clip circle at a
 * longitude between those of its ends: a point of the edge, which the cap holds, so none, as
 * long as no end lies at a pole, where its longitude says nothing. Under half the globe, a ring
 * that crosses the circle is cut where an edge passes from a shown point to a hidden one, at a
 * point of the edge. d3 then sorts those crossings along the circle from the point it starts
 * from (`turn`), takes the first for the polygon going out when it reads that start as inside
 * the polygon (`polygonContains`) and in otherwise, and joins each crossing out to the next one
 * along the circle by the arc between them; with no crossing at all, it draws the whole disc
 * when it reads the start as inside. The circle and the cap share one arc: the cap holds every
 * crossing, and every arc that d3 joins along unless it is the one across the gap, the stretch
 * of the circle outside the cap. d3 joins across the gap when it reads the gap as inside: when
 * it reads the start as inside, flipped for each crossing that it sorts before the gap.
 *
 * d3's reading of the start is followed here from the turned points: it reads the southern
 * pole of the turned sphere as inside when the rings go round the axis to the east on balance,
 * or when they do not go round and enclose an area anticlockwise on balance by its own
 * measure, and flips that for each crossing of the meridian of the start between it and that
 * pole. Its sorting is followed likewise. Both are taken only where they cannot come out
 * otherwise for the last digits of the points: no point within a ten-thousandth of a radian of
 * a pole, within 10⁻⁹ of the meridian of the start or its antimeridian, or, under half the globe,
 * within two millionths of a radian of the circle, where d3 may take the point for the other side
 * (it shows what lies within the cosine of the angle, which may lie a little either side of 0) or take the
 * crossing for the point itself; no edge that crosses the plane of that meridian within 10⁻⁹
 * of a pole, or within 10⁻⁷ of the latitude of the start; no area within 10⁻¹² and 10⁻¹⁵ a
 * point of nothing when the rings do not go round; no crossing of the circle within 10⁻⁹ of the meridian of the
 * start, and no two within 10⁻⁹ of each other along the circle, which d3 tells apart by moving
 * one of them. Under a circle that is not half the globe, no edge between two different points
 * runs within two millionths of a meridian, or of two opposite ones: d3 asks such an edge for a
 * passage through the circle by the latitudes of its ends alone, on whichever half of the
 * meridian the passage lies, and draws a chord of the circle for it.
 */
export function circleHeld(view: SphereView, cap: Cap, units: readonly (readonly Float64Array[])[]): boolean {
  const t = view.turn
  if (!t) return false
  // Where the gap lies along the circle, as d3 sorts points of it: the point of the circle farthest from the cap.
  let gap = 0
  if (view.half) {
    const y = -(t[3] * cap[0] + t[4] * cap[1] + t[5] * cap[2]), z = -(t[6] * cap[0] + t[7] * cap[1] + t[8] * cap[2])
    // A cap that crosses the circle has its centre well away from the middle of the circle and the point opposite.
    const length = Math.sqrt(y * y + z * z)
    if (length > 0) gap = sortKey(y, z / length)
  }
  // d3 reads an area as anticlockwise below -10⁻¹², and its measure strays from the area by a few parts in 10¹⁶ a
  // point: polygons that enclose more than this clockwise, it measures as clockwise whatever the turn.
  let count = 0
  for (const polygon of units) for (const unit of polygon) count += unit.length / 3
  const margin = 1e-12 + 1e-15 * count, clockwise = cap.length > 6 && cap[6] > margin
  for (const polygon of units) if (startInside(t, polygon, view.half, gap, clockwise, margin) !== false) return false
  return true
}

/**
 * True when d3 may draw a chord of the clip circle for an edge from (x0, y0) to (x, y), turned x
 * and y of its ends, under a circle that is not half the globe: both ends lie within two
 * millionths of a radian of the meridian of the centre of the circle or the one opposite (the
 * great circle through the centre and the poles of the turned sphere). d3's clipCircle asks an
 * edge whose ends are on the same side of the circle for a passage through it unless the codes
 * of the two ends share a bit; on that great circle the last digits put the two ends on either
 * side of it, their codes then share none, and d3 reads the edge by the latitudes of its ends
 * alone, on whichever half of the meridian the passage lies, or by longitudes that run the other
 * way round: it draws a chord of the circle that need not be the map of any point of the edge.
 * On any other meridian the two ends share a bit of their code, or the passage lies on their own
 * half and is a point of the edge. An edge across a pole of the turned sphere, between two
 * opposite meridians, is left to the rules for poles (`capState`, `circleHeld`), and so is an
 * end at a pole.
 */
function chordEdge(x0: number, y0: number, x: number, y: number): boolean {
  return y0 * y0 < 4e-12 * (x0 * x0 + y0 * y0) && y * y < 4e-12 * (x * x + y * y)
}

/**
 * False when the view has a clip circle that is not half the globe and d3 may draw a chord of it
 * for an edge of the rings (`chordEdge`), wherever the rings lie: what d3 draws of them is then
 * not told by their cap. True otherwise. Pass the rings as `unitsOf(ring, true)` gives them.
 */
export function chordFree(view: SphereView, units: readonly (readonly Float64Array[])[]): boolean {
  const t = view.turn
  if (!t || view.half) return true
  for (const polygon of units) for (const unit of polygon) if (!unitsChordFree(t, unit, 0, unit.length, true)) return false
  return true
}

/**
 * True when no edge between two points of a cap can be one for which d3 draws a chord of the clip circle
 * (`chordEdge`): the view has no clip circle, or one half the globe, or every point of the cap lies more than three
 * millionths of a radian from the great circle through the centre of the circle and the poles of the turned sphere
 * (turned y is 0 on it), where an end of such an edge lies within two millionths. Lets a run of stretches, a whole line
 * or a group of lines go as one under any clip circle, without looking at their points.
 */
export function capChordFree(view: SphereView, cap: Cap): boolean {
  const t = view.turn
  if (!t || view.half) return true
  // The sine of the angle from that great circle to the centre of the cap, and of the least angle to a point of it.
  const d = Math.abs(t[3] * cap[0] + t[4] * cap[1] + t[5] * cap[2])
  return d * cap[4] - Math.sqrt(Math.max(0, 1 - d * d)) * cap[5] > 3e-6
}

/**
 * As `chordFree`, for the points of a line from `first` to `last` (indices of points, both
 * included), as unit vectors three numbers each; with `closed`, from the first point to the end
 * of `unit` and back to the first.
 */
export function lineChordFree(view: SphereView, unit: Float64Array, first: number, last: number): boolean {
  const t = view.turn
  if (!t || view.half) return true
  return unitsChordFree(t, unit, first * 3, last * 3 + 3, false)
}

function unitsChordFree(t: Float64Array, unit: Float64Array, from: number, to: number, closed: boolean): boolean {
  if (to - from < 6) return true
  let a = closed ? to - 3 : from
  let x0 = t[0] * unit[a] + t[1] * unit[a + 1] + t[2] * unit[a + 2], y0 = t[3] * unit[a] + t[4] * unit[a + 1] + t[5] * unit[a + 2]
  for (let j = closed ? from : from + 3; j < to; j += 3) {
    const x = t[0] * unit[j] + t[1] * unit[j + 1] + t[2] * unit[j + 2], y = t[3] * unit[j] + t[4] * unit[j + 1] + t[5] * unit[j + 2]
    if (!(unit[j] === unit[a] && unit[j + 1] === unit[a + 1] && unit[j + 2] === unit[a + 2]) && chordEdge(x0, y0, x, y)) return false
    a = j; x0 = x; y0 = y
  }
  return true
}

const crossings: number[] = []

/** Where d3 sorts a point of a clip circle half the globe, from its turned y and the sine of its turned latitude. */
function sortKey(y: number, z: number): number {
  const phi = Math.asin(Math.max(-1, Math.min(1, z)))
  return y < 0 ? phi - Math.PI / 2 : Math.PI / 2 - phi
}

/**
 * Under a clip circle that is not half the globe, false when d3 surely does not look along the edge between two turned
 * points for a passage through the circle; true when it may. d3's clipCircle looks only along an edge whose ends are
 * both hidden under a circle narrower than a hemisphere, or both shown under a wider one (an edge that crosses the
 * circle is taken as asked here, which it is not), and only when the codes of
 * the ends share no bit: a code tells on which sides of the box of half-width r round the middle of the circle (r its
 * angle), or round the point opposite it for a wider circle (r = π less its angle), the turned longitude and latitude
 * lie. Each test keeps 10⁻⁹ clear of what it compares, so that the last digits of d3's own turn cannot answer otherwise
 * (0.15.9, #67: a ring of thousands of points almost always has an edge along some meridian, and was given whole).
 */
function passageAsked(t: Float64Array, x0: number, y0: number, z0: number, x: number, y: number, z: number): boolean {
  const small = t[9] === 0, angle = small ? -t[10] : t[10] + Math.PI, cr = Math.cos(angle), r = (small ? angle : Math.PI - angle) + CLEAR
  // How far each end lies on the side where d3 looks: hidden under a narrow circle, shown under a wide one. An edge with
  // an end on the other side, a crossing, is taken as asked: it is rare along a meridian.
  const a = small ? cr - x0 : x0 - cr, b = small ? cr - x : x - cr
  return a <= CLEAR || b <= CLEAR || !(boxSide(x0, y0, z0, small, r) & boxSide(x, y, z, small, r))
}

/** The bits of d3's code of a point of the turned sphere (`passageAsked`) that hold with 10⁻⁹ to spare (in r); 0 for none. */
function boxSide(x: number, y: number, z: number, small: boolean, r: number): number {
  // Round the point opposite the middle for a wide circle: d3 shifts the longitude by half a turn.
  const lambda = small ? Math.atan2(y, x) : Math.atan2(-y, -x), phi = Math.asin(z)
  return (lambda < -r ? 1 : lambda > r ? 2 : 0) | (phi < -r ? 4 : phi > r ? 8 : 0)
}

/** What passageAsked keeps clear of what it compares. */
const CLEAR = 1e-9

/**
 * Whether d3 joins across the gap of the circle (`circleHeld`): its reading of the start, flipped
 * for each crossing of the circle sorted before `gap`; null when the last digits might change it.
 *
 * d3 counts an edge whose longitudes lie on either side of that of the start, unless it passes
 * the other way round, and adds up the longitudes the rings turn through; both come down to the
 * edges that cross the half of the meridian plane on the side of the start, and which way they
 * cross it, which the turned points tell without their longitudes.
 */
function startInside(t: Float64Array, polygon: readonly Float64Array[], half: boolean, gap: number, clockwise: boolean, margin: number): boolean | null {
  // The start lies at longitude 0 or -180, at this latitude.
  const east = t[9] === 0, phi = t[10]
  let turns = 0, winding = 0, before = 0
  crossings.length = 0
  for (const unit of polygon) {
    const end = unit.length
    if (!end) continue
    let a = end - 3
    let x0 = t[0] * unit[a] + t[1] * unit[a + 1] + t[2] * unit[a + 2], y0 = t[3] * unit[a] + t[4] * unit[a + 1] + t[5] * unit[a + 2], z0 = t[6] * unit[a] + t[7] * unit[a + 1] + t[8] * unit[a + 2]
    for (let j = 0; j < end; j += 3) {
      const x = t[0] * unit[j] + t[1] * unit[j + 1] + t[2] * unit[j + 2], y = t[3] * unit[j] + t[4] * unit[j + 1] + t[5] * unit[j + 2], z = t[6] * unit[j] + t[7] * unit[j + 1] + t[8] * unit[j + 2]
      // Clear of the poles, and of the meridian of the start and its antimeridian.
      if (!(Math.abs(z) < POLE_NEAR_COS) || !(y * y > 1e-18 * (x * x + y * y))) return null
      if (half) {
        // Clear of the circle, every point: d3 takes a point as shown when its x is above the cosine of the angle of the
        // circle, which may lie a little either side of 0, and a point that it takes for the other side crosses there.
        if (!(Math.abs(x) > RIM)) return null
        if (x > 0 !== x0 > 0) {
          // A crossing of the circle, and where it lies along the circle.
          const qy = (x * y0 - x0 * y) / (x - x0), qz = (x * z0 - x0 * z) / (x - x0), length = Math.sqrt(qy * qy + qz * qz)
          if (!(Math.abs(qy) > 1e-9 * length)) return null
          const key = sortKey(qy, qz / length)
          crossings.push(key)
          if (key < gap) before++
        }
      } else if (Math.abs(x0 * y - y0 * x) < 2e-6 * Math.sqrt((x0 * x0 + y0 * y0) * (x * x + y * y))
        && !(unit[j] === unit[a] && unit[j + 1] === unit[a + 1] && unit[j + 2] === unit[a + 2]) && passageAsked(t, x0, y0, z0, x, y, z)) {
        // Under a circle that is not half the globe, d3 looks along an edge for a passage through the circle, and for
        // an edge whose ends share a meridian, or lie on opposite ones, it asks only the latitudes, on either half of it.
        return null
      }
      a = j
      if (y > 0 !== y0 > 0) {
        // Where the edge crosses the meridian plane: on the half of the start, clear of the poles, or on the other half.
        const qx = (y * x0 - y0 * x) / (y - y0), qz = (y * z0 - y0 * z) / (y - y0)
        if (!(Math.abs(qx) > 1e-9 * Math.sqrt(qx * qx + qz * qz))) return null
        if (qx > 0 === east) {
          // To the east: from y below 0 to above on the half of longitude 0, the other way on that of -180.
          turns += y > 0 === east ? 1 : -1
          // Between the start and the southern pole: below the latitude of the start, clear of it.
          const latitude = Math.atan2(qz, Math.abs(qx))
          if (!(Math.abs(latitude - phi) > 1e-7)) return null
          if (latitude < phi) winding++
        }
      }
      x0 = x; y0 = y; z0 = z
    }
  }
  // Two crossings at one point of the circle are sorted as d3 sorts what it moves to tell them apart.
  if (crossings.length > 1) {
    crossings.sort((p, q) => p - q)
    for (let i = 1; i < crossings.length; i++) if (!(crossings[i] - crossings[i - 1] > 1e-9)) return null
  }
  // d3 reads the southern pole as inside when the rings go round the axis to the east on balance (it adds up the
  // longitudes they turn through, with a sign of its own across the antimeridian), and when they do not go round but
  // enclose an area anticlockwise on balance by its own measure: the area on the sphere, whatever the turn, to the
  // last digits.
  let south = turns > 0
  if (turns === 0 && !clockwise) {
    const sum = areaOf(t, polygon)
    if (!(Math.abs(sum) > margin)) return null
    south = sum < 0
  }
  return south !== ((winding & 1) === 1) !== ((before & 1) === 1)
}

/** The area of the turned rings as d3's polygonContains measures it: positive for rings that enclose it clockwise. */
function areaOf(t: Float64Array, polygon: readonly Float64Array[]): number {
  let sum = 0
  for (const unit of polygon) {
    const end = unit.length
    if (!end) continue
    let lambda0 = 0, sin0 = 0, cos0 = 0
    for (let j = end - 3, first = true; ; j = first ? 0 : j + 3, first = false) {
      if (!first && j >= end) break
      const x = t[0] * unit[j] + t[1] * unit[j + 1] + t[2] * unit[j + 2], y = t[3] * unit[j] + t[4] * unit[j + 1] + t[5] * unit[j + 2], z = t[6] * unit[j] + t[7] * unit[j + 1] + t[8] * unit[j + 2]
      const lambda = Math.atan2(y, x), half = Math.asin(Math.max(-1, Math.min(1, z))) / 2 + Math.PI / 4, sin1 = Math.sin(half), cos1 = Math.cos(half)
      if (!first) {
        const delta = lambda - lambda0, sign = delta >= 0 ? 1 : -1, absDelta = sign * delta, k = sin0 * sin1
        sum += Math.atan2(k * sign * Math.sin(absDelta), cos0 * cos1 + k * Math.cos(absDelta))
      }
      lambda0 = lambda; sin0 = sin1; cos0 = cos1
    }
  }
  return sum
}

/** The points of a line as unit vectors, three numbers each; without the last point when `closed`, as d3 reads the ring of a polygon. */
export function unitsOf(points: readonly Position[], closed = false): Float64Array {
  const count = Math.max(0, points.length - (closed ? 1 : 0)), out = new Float64Array(count * 3)
  for (let i = 0, j = 0; i < count; i++) {
    const lon = points[i][0] * RAD, lat = points[i][1] * RAD, c = Math.cos(lat)
    out[j++] = c * Math.cos(lon); out[j++] = c * Math.sin(lon); out[j++] = Math.sin(lat)
  }
  return out
}

/** The sides a point lies beyond, among those of `among`, one bit a side. */
function beyond(m: Float64Array, t: Float64Array, x: number, y: number, z: number, among: number): number {
  let code = 0
  for (let k = 0, j = 0; k < SIDES; k++, j += 3) if (among & (1 << k) && m[j] * x + m[j + 1] * y + m[j + 2] * z > t[k]) code |= 1 << k
  return code
}
let stay = new Int32Array(1024)
const LONGEST_COS = Math.cos(LONGEST_CHORD)
/**
 * Whether the arc between two points that lie beyond one side of a view is one d3 cannot draw
 * into the view: no longer than `chord` tells, or no longer than 10° and no more than a quarter
 * of the way from the centre of the view to the nearer of its ends. `ac` is the cosine of the
 * angle of the first point from that centre.
 */
function shortArc(chord: number, cx: number, cy: number, cz: number, ax: number, ay: number, az: number, ac: number, bx: number, by: number, bz: number): boolean {
  const u = ax * bx + ay * by + az * bz
  if (u >= chord) return true
  if (u < LONGEST_COS) return false
  // The cosine of four times the arc, against the cosines of the angles of its ends from the centre.
  const quarter = 8 * u * u * (u * u - 1) + 1
  return ac <= quarter && cx * bx + cy * by + cz * bz <= quarter
}

/**
 * True when d3 draws nothing into a view of a line whose points a cap holds, because the cap
 * lies beyond one side of the view and every edge of the line is one that d3 draws where it
 * lies. `longest` is the cosine of the longest of those edges. The edges are judged as
 * `shortArc` judges an arc, with the cap standing for their ends: no longer than `chord` tells,
 * or no longer than 10° with the whole cap four times that length from the centre of the view.
 */
export function capBeyondSide(sides: ViewSides, cap: Cap, longest: number): boolean {
  const x = cap[0], y = cap[1], z = cap[2], cos = cap[4], sin = cap[5]
  if (!(longest >= sides.chord)) {
    if (!(longest >= LONGEST_COS)) return false
    const centre = sides.centre, d = x * centre[0] + y * centre[1] + z * centre[2]
    // The cosine of the angle from the centre of the view to the nearest point of the cap, which does not hold that centre.
    if (!(d < cos)) return false
    if (!(d * cos + Math.sqrt(1 - d * d) * sin <= 8 * longest * longest * (longest * longest - 1) + 1)) return false
  }
  const m = sides.m, t = sides.t, wide = sides.w
  // Beyond side k: nearer to its centre than the side is wide, by more than its own radius.
  for (let k = 0, j = 0; k < SIDES; k++, j += 3) if (cos > t[k] && m[j] * x + m[j + 1] * y + m[j + 2] * z > t[k] * cos + wide[k] * sin + 1e-12) return true
  return false
}

/**
 * What a view makes of a stretch of a line: 1 when d3 draws nothing of it and the line may be
 * cut at the two ends of the stretch without a change to what d3 draws of the rest, 2 when that
 * is so as long as both ends of the stretch are clear of the clip circle (`clearOfCircle`), and
 * 0 when d3 has to be given the stretch. `cap` holds the points of the stretch, its first and
 * its last among them, and `longest` is the cosine of its longest edge.
 *
 * Nothing of it is drawn when `capState` says so of the cap, or when the cap lies beyond one
 * side of the view in edges short enough for d3 to draw them where they lie (`capBeyondSide`).
 * Its two ends are then points that the view does not show either, and what d3 makes of the
 * edges on from them depends on nothing but those points: its clipping carries the point before
 * from one point to the next, and no more. Two things are left out of what it carries. A point
 * that d3 takes for the one before it (`TIGHT`) is not passed on at all, so the caller lets no
 * stretch end at such a point. And where an edge enters a clip circle d3 starts from the point
 * on the circle and leaves out the end of the edge when it takes the two for one, so that what
 * comes after starts from another point than the end of the edge: neither end of a stretch may
 * be such a point. That is sure of a stretch that lies outside the circle altogether, where d3
 * passes nothing on, and of one that lies inside it altogether by two millionths of a radian;
 * of any other the two ends have to be looked at.
 *
 * The two ends settle it only where the circle is half the globe (`half`). Under any other
 * circle d3 also looks for a passage through the circle between two points on the same side of
 * it, and draws things then that no end of a stretch tells of. Under a circle narrower than half
 * the globe it takes a point on the circle itself, between two hidden points, for such a passage
 * and draws the chord of the circle along that edge. Under a wider one it asks the edge from the
 * last point of a chain it left out (`TIGHT`) whether it passes through what is hidden, and then
 * draws the arc from the first point of the chain, which may pass through it where that edge
 * does not: a line across the middle of the map. A stretch that such a circle cuts is always
 * given to d3, which then draws of the parts what it draws of the whole line.
 */
export function stretchUnseen(view: SphereView, cap: Cap, longest: number): 0 | 1 | 2 {
  const state = capState(view, cap, false)
  if (state === 2) return capBeyondSide(view.sides!, cap, longest) ? 1 : 0
  if (state !== 0) return 0
  const outer = view.outer, rim = view.rim
  if (!outer || !rim) return 1
  const d = cap[0] * outer[0] + cap[1] * outer[1] + cap[2] * outer[2]
  if (cap[3] + outer[3] < Math.PI && d < cap[4] * outer[4] - cap[5] * outer[5]) return 1
  if (rim[2] > cap[3] && d > cap[4] * rim[0] + cap[5] * rim[3]) return 1
  return view.half ? 2 : 0
}

/**
 * The square of the arc under which d3 may take a point for the one before it. Its clip circle,
 * which every azimuthal projection has, leaves out a point that lies within a millionth of a
 * radian of the point before it in both turned coordinates: within 1.42 millionths of it, that
 * is, whatever the turn. A chain of such points is left out but for its first, however far the
 * chain goes.
 */
export const TIGHT = 1.5e-6 ** 2
/**
 * Writes the last point of a stretch to `stay`, after the point before it when d3 may take the
 * last point for the first one, which becomes its neighbour: with its own neighbour kept, d3
 * draws the last point as it would have.
 */
function endStretch(unit: Float64Array, first: number, last: number, at: number): number {
  if (last > first + 1) {
    const a = first * 3, b = last * 3, dx = unit[b] - unit[a], dy = unit[b + 1] - unit[a + 1], dz = unit[b + 2] - unit[a + 2]
    if (dx * dx + dy * dy + dz * dz < TIGHT) stay[at++] = last - 1
  }
  stay[at++] = last
  return at
}

/**
 * Writes to `stay`, from `at` on, which of `count` points stay when every run of points that
 * lie beyond one side of the view is given up but for its two ends, and returns where the list
 * ends. The first and the last point always stay, and so do the two ends of every edge that
 * does not lie beyond a side. When all the points lie beyond one side and nothing of them can
 * be drawn in the view, the answer is the complement of where the list ends: a number below 0.
 * `closed` tells that an edge joins the last point to the first.
 *
 * d3 draws an arc as a few straight lines on the map: where the middle of an arc falls on the
 * line between its ends it draws that line, up to 30° long, however far the rest of the arc
 * strays from it. An edge is therefore kept from d3 only when it is short, and so is the arc
 * that stands for a run: every point that goes is no farther from the first point of its arc
 * than the longest arc of the sides, or than a quarter of the way from the centre of the view
 * to the nearer of the two, and never farther than 10°. So short an arc, so far off, cannot be
 * drawn so badly that it reaches the view. A run that goes farther than that from its first
 * point is given up in stretches, each from the point where the one before it ends, and an
 * edge too long for that is given to d3 with both its ends.
 *
 * Under a clip circle d3 also leaves out a point that it takes for the one before it (`TIGHT`),
 * so what it draws of points that close together depends on which of them are neighbours. The
 * points whose neighbour changes here are the two ends of a stretch, and d3 is to draw both as
 * it would have: a stretch neither starts nor ends at a point that close to the one before it
 * (the point stays, and so do its two neighbours), and when the end of a stretch is that close
 * to its start, the point before the end stays too.
 */
function thinRun(unit: Float64Array, count: number, sides: ViewSides, at: number, closed: boolean): number {
  const m = sides.m, t = sides.t, chord = sides.chord, every = (1 << SIDES) - 1
  const cx = sides.centre[0], cy = sides.centre[1], cz = sides.centre[2]
  // The sides every point so far lies beyond, while no edge has been given to d3 as it is; the run being followed:
  // its first point with the cosine of its angle from the centre, its last point so far, and the sides all of it lies beyond;
  // whether the next point stays because d3 may take the first point of the run for the one before it; the point before this one.
  let all = every, first = -1, last = -1, shared = 0, fx = 0, fy = 0, fz = 0, fc = 0, held = false, px = 0, py = 0, pz = 0
  for (let i = 0, j = 0; i < count; i++, j += 3) {
    const x = unit[j], y = unit[j + 1], z = unit[j + 2]
    const tight = i > 0 && (x - px) * (x - px) + (y - py) * (y - py) + (z - pz) * (z - pz) < TIGHT
    px = x; py = y; pz = z
    if (first >= 0) {
      const still = beyond(m, t, x, y, z, shared)
      if (still) {
        let near = shortArc(chord, cx, cy, cz, fx, fy, fz, fc, x, y, z)
        if (!near && last > first) {
          // Too far from the first point of the run for one arc. Its last point stays, and the run
          // goes on from that point when this one is near enough to it.
          const k = last * 3, lx = unit[k], ly = unit[k + 1], lz = unit[k + 2], lc = cx * lx + cy * ly + cz * lz
          near = shortArc(chord, cx, cy, cz, lx, ly, lz, lc, x, y, z)
          if (near) {at = endStretch(unit, first, last, at); first = last; fx = lx; fy = ly; fz = lz; fc = lc}
        }
        if (near) {
          shared = still; all &= still
          if (tight || held) {
            // d3 may take this point for the one before it, or that one for the one before: both stay, and the
            // run goes on from this point, with the next one staying as well when d3 may leave this one out.
            if (last > first) at = endStretch(unit, first, last, at)
            stay[at++] = i
            first = last = i; fx = x; fy = y; fz = z; fc = cx * x + cy * y + cz * z; held = tight
          } else last = i
          continue
        }
      }
      if (last > first) at = endStretch(unit, first, last, at)
      // The edge to this point is given to d3 as it is, and d3 may draw it into the view.
      all = 0
    }
    const code = beyond(m, t, x, y, z, every)
    all &= code
    stay[at++] = i
    if (code) {first = last = i; shared = code; fx = x; fy = y; fz = z; fc = cx * x + cy * y + cz * z; held = tight} else first = -1
  }
  if (first >= 0 && last > first) at = endStretch(unit, first, last, at)
  if (!all || !count) return at
  if (closed && count > 1) {
    // The edge that closes a ring, from its last point to its first.
    const k = (count - 1) * 3
    if (!shortArc(chord, cx, cy, cz, unit[0], unit[1], unit[2], cx * unit[0] + cy * unit[1] + cz * unit[2], unit[k], unit[k + 1], unit[k + 2])) return at
  }
  return ~at
}

/** Whether the rings whose points stay enclose an area clockwise on balance, as `capOfPolygons` asks of the rings of a polygon. */
function clockwise(units: readonly Float64Array[], counts: readonly number[]): boolean {
  let net = 0, gross = 0, at = 0
  for (let h = 0; h < counts.length; h++) {
    const n = counts[h], unit = units[h]
    if (n < 0) continue
    let ax = 0, ay = 0, az = 0, bx = 0, by = 0, bz = 0, px = 0, py = 0, pz = 0
    for (let k = 0; k < n; k++) {
      const j = stay[at + k] * 3, x = unit[j], y = unit[j + 1], z = unit[j + 2]
      if (k === 0) {ax = bx = x; ay = by = y; az = bz = z; continue}
      const qx = x - ax, qy = y - ay, qz = z - az
      const turn = ax * (py * qz - pz * qy) + ay * (pz * qx - px * qz) + az * (px * qy - py * qx)
      const den = 1 + ax * bx + ay * by + az * bz + bx * x + by * y + bz * z + x * ax + y * ay + z * az
      const area = Math.abs(turn) < 1e-5 * den ? 2 * turn / den : 2 * Math.atan2(turn, den)
      net += area; gross += Math.abs(area)
      bx = x; by = y; bz = z; px = qx; py = qy; pz = qz
    }
    at += n
  }
  return net < -1e-6 * gross
}

const counts: number[] = []
/**
 * The polygons as the view needs them: every run of ring points that lie beyond one side of the
 * view is replaced by its two ends, a hole that lies beyond one side altogether is left out,
 * and so is a polygon all of whose rings do. Returns the list it was given when nothing can be
 * left out, and null when nothing is left. Pass the rings wound as they will be drawn, their
 * points as `unitsOf(ring, true)` gives them, and the sides of a view under which `capState`
 * answers 2 for a cap that holds the polygons.
 *
 * What d3 draws inside the view is the same. A side is a cap no wider than half the globe that
 * the view does not reach into, so the arc between two points beyond it stays beyond it, and so
 * does everything between that arc and the run it stands for: nothing the view shows changes
 * sides. The edges that enter the view are the ones the polygon had, with the same ends, so d3
 * cuts them at the same places and closes the outline along the same stretch of the view's
 * border; and so are the edges too long for d3 to be sure to draw them where they lie. A
 * polygon is given whole when what would be left of it does not enclose an area clockwise on
 * balance: d3 would read that as the rest of the globe.
 */
export function thinPolygons(polygons: readonly Position[][][], units: readonly (readonly Float64Array[])[], sides: ViewSides): readonly Position[][][] | null {
  let out: Position[][][] | null = null
  for (let a = 0; a < polygons.length; a++) {
    const polygon = polygons[a], unit = units[a]
    let total = 0
    for (const ring of polygon) total += ring.length
    if (stay.length < total) stay = new Int32Array(total * 2)
    counts.length = 0
    // Whether the outline lies beyond one side, and how many of the other rings do not.
    let at = 0, changed = false, off = false, others = 0
    for (let h = 0; h < polygon.length; h++) {
      const count = polygon[h].length - 1
      let end = count > 0 ? thinRun(unit[h], count, sides, at, true) : at
      if (end < 0) {
        // Beyond one side, a ring shows nothing. The outline stays, thinned, as long as another ring does.
        if (h) {changed = true; counts.push(-1); continue}
        off = true; end = ~end
      } else if (h && count > 0) others++
      if (end - at < count) changed = true
      counts.push(end - at); at = end
    }
    if (off && !others) {out ??= polygons.slice(0, a); continue}
    if (!changed || !clockwise(unit, counts)) {out?.push(polygon); continue}
    const rings: Position[][] = []
    at = 0
    for (let h = 0; h < polygon.length; h++) {
      const n = counts[h], ring = polygon[h]
      if (n < 0) continue
      if (n >= ring.length - 1) rings.push(ring)
      else {
        const left: Position[] = new Array(n + 1)
        for (let k = 0; k < n; k++) left[k] = ring[stay[at + k]]
        // The point d3 leaves out.
        left[n] = ring[ring.length - 1]
        rings.push(left)
      }
      at += n
    }
    (out ??= polygons.slice(0, a)).push(rings)
  }
  return out === null ? polygons : out.length ? out : null
}

/**
 * A line as the view needs it: every run of points that lie beyond one side of the view is
 * replaced by its two ends. Returns the line it was given when nothing can be left out, and
 * null when all of it lies beyond one side in edges short enough for d3 to draw them where they
 * lie. Pass its points as `unitsOf(line)` gives them and the sides of a view under which
 * `capState` answers 2 for a cap that holds the line.
 */
export function thinLine(line: readonly Position[], unit: Float64Array, sides: ViewSides): readonly Position[] | null {
  const count = line.length
  if (stay.length < count) stay = new Int32Array(count * 2)
  const end = thinRun(unit, count, sides, 0, false)
  if (end < 0) return null
  if (end === count) return line
  const left: Position[] = new Array(end)
  for (let k = 0; k < end; k++) left[k] = line[stay[k]]
  return left
}

/** The fewest edges of a ring that are tried as a run beyond one side of the clip rectangle, and the step to the next try when they are not. */
const FRAME_RUN = 32, FRAME_STEP = 16

/**
 * The polygons as a clip rectangle on a map whose formula is known needs them: every run of
 * ring points whose cap the map puts beyond one side of the rectangle (`beyondFrame`) is
 * replaced by its two ends. Returns the list it was given when nothing can be left out. Pass the
 * rings wound as they will be drawn, their points as `unitsOf(ring, true)` gives them, and the
 * frame of a view under which `capState` answers 4 for a cap that holds the polygons.
 *
 * A run is tried from 32 edges on, and while its cap lies beyond a side it is doubled. What d3
 * draws inside the rectangle is the same. The arc that stands for a run lies in the cap of the
 * run, which is narrower than a hemisphere, so every point that d3 passes to the rectangle of
 * the run or of the arc is the map of a point of that cap, and lies beyond the same side: the
 * edges that enter the rectangle are the ones the polygon had, with the same ends, so d3 cuts
 * them at the same places, and the path beyond the side that it leaves out is replaced by
 * another between the same two points within the half plane beyond that side, which neither
 * crosses the rectangle nor winds otherwise round any of its corners, so d3 closes the outline
 * along the same stretch of the border. A polygon is given whole when what would be left of it
 * does not enclose an area clockwise on balance: d3 would read that as the rest of the globe.
 *
 * Under a clip circle (`circle`; 0.15.9, #9) the cap of the polygons lies inside the circle, so
 * the circle cuts none of it, and d3 leaves out a point it takes for the one before it
 * (`TIGHT`). Of the points that stay, only the end of a run has another point before it, its
 * start: a run stays whole when the end lies that close to either, so d3 keeps or leaves out
 * every point as it would have.
 */
export function thinFramed(polygons: readonly Position[][][], units: readonly (readonly Float64Array[])[], frame: ViewFrame, circle = false): readonly Position[][][] {
  let out: Position[][][] | null = null
  for (let a = 0; a < polygons.length; a++) {
    const polygon = polygons[a], unit = units[a]
    let total = 0
    for (const ring of polygon) total += ring.length
    if (stay.length < total) stay = new Int32Array(total * 2)
    counts.length = 0
    let at = 0, changed = false
    for (let h = 0; h < polygon.length; h++) {
      const count = polygon[h].length - 1, points = unit[h], start = at
      if (count > 0) {
        for (let s = 0; s < count - 1;) {
          // The farthest end of a run from s whose cap lies beyond one side.
          let size = FRAME_RUN, e = Math.min(count - 1, s + size), gone = -1
          while (e - s >= 2) {
            const cap = capOfUnits(points.subarray(s * 3, e * 3 + 3), e - s + 1)
            if (!cap || !beyondFrame(frame, cap)) break
            gone = e
            if (e === count - 1) break
            size *= 2; e = Math.min(count - 1, s + size)
          }
          if (gone > 0 && !(circle && (near(points, gone, gone - 1) || near(points, gone, s)))) {stay[at++] = s; s = gone; changed = true; continue}
          const stop = Math.min(count - 1, s + FRAME_STEP)
          for (; s < stop; s++) stay[at++] = s
        }
        stay[at++] = count - 1
      }
      counts.push(at - start)
    }
    if (!changed || !clockwise(unit, counts)) {out?.push(polygon); continue}
    const rings: Position[][] = []
    at = 0
    for (let h = 0; h < polygon.length; h++) {
      const n = counts[h], ring = polygon[h]
      if (n >= ring.length - 1) rings.push(ring)
      else {
        const left: Position[] = new Array(n + 1)
        for (let k = 0; k < n; k++) left[k] = ring[stay[at + k]]
        // The point d3 leaves out.
        left[n] = ring[ring.length - 1]
        rings.push(left)
      }
      at += n
    }
    (out ??= polygons.slice(0, a)).push(rings)
  }
  return out === null ? polygons : out
}

/** Whether d3 may take point i of a ring for point j, or j for i (`TIGHT`). */
function near(unit: Float64Array, i: number, j: number): boolean {
  const a = i * 3, b = j * 3, dx = unit[a] - unit[b], dy = unit[a + 1] - unit[b + 1], dz = unit[a + 2] - unit[b + 2]
  return dx * dx + dy * dy + dz * dz < TIGHT
}
