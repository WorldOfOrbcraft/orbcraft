import {geoRotation, type GeoProjection} from 'd3-geo'
import type {Position} from 'geojson'

const RAD = Math.PI / 180
/** Caps wider than this are not used: everything below needs its points well inside a hemisphere. */
const WIDEST = Math.cos(80 * RAD)

/**
 * A cap of the sphere: the unit vector of its centre, its angular radius in radians, and the
 * cosine and sine of that radius.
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
  let least = 1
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
  }
  return capOf(cx, cy, cz, Math.acos(Math.min(1, least)) + 1e-9)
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
  const cx = sx / length, cy = sy / length, cz = sz / length
  let least = 1
  for (let k = 0; k < count; k++) {
    const d = unit[k * 3] * cx + unit[k * 3 + 1] * cy + unit[k * 3 + 2] * cz
    if (!(d > WIDEST)) return null
    if (d < least) least = d
  }
  return capOf(cx, cy, cz, Math.acos(Math.min(1, least)) + 1e-9)
}

interface Settings {
  clipAngle?: () => number | null
  clipExtent?: () => [[number, number], [number, number]] | null
  rotate?: () => [number, number, number?]
}

/** Border points taken on each side of the clip rectangle. */
const SIDE = 16

/**
 * A cap that holds everything the clip rectangle of a projection shows, or null when that
 * cannot be told: part of the rectangle lies off the map, or it shows most of the globe.
 *
 * The rectangle's border is carried back to the sphere at 64 points, each checked by projecting
 * it again. Seen from any centre, the farthest point of what the rectangle shows lies on that
 * border unless the point opposite the centre is shown too, which is checked. The radius is the
 * distance to the farthest border point, widened by twice the largest gap between neighbouring
 * points for what the border does between them.
 */
function extentCap(projection: GeoProjection, x0: number, y0: number, x1: number, y1: number): Cap | null {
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
  let far = 1, gap = 1
  for (let i = 0; i < count; i++) {
    const a = i * 3, b = (i + 1) % count * 3
    const d = unit[a] * cx + unit[a + 1] * cy + unit[a + 2] * cz
    if (d < far) far = d
    const g = unit[a] * unit[b] + unit[a + 1] * unit[b + 1] + unit[a + 2] * unit[b + 2]
    if (g < gap) gap = g
  }
  const radius = Math.acos(Math.max(-1, Math.min(1, far))) + 2 * Math.acos(Math.max(-1, Math.min(1, gap))) + 1e-6
  if (!(radius < Math.PI)) return null
  // The point opposite the centre: shown when it projects into the rectangle and comes back as itself.
  const opposite = projection([Math.atan2(-cy, -cx) / RAD, Math.asin(Math.max(-1, Math.min(1, -cz))) / RAD])
  if (opposite && opposite[0] >= x0 - 1 && opposite[0] <= x1 + 1 && opposite[1] >= y0 - 1 && opposite[1] <= y1 + 1) {
    const back = invert.call(projection, opposite)
    if (!back || !Number.isFinite(back[0]) || !Number.isFinite(back[1])) return null
    const lon = back[0] * RAD, lat = back[1] * RAD, c = Math.cos(lat)
    if (-(c * Math.cos(lon) * cx + c * Math.sin(lon) * cy + Math.sin(lat) * cz) > 1 - 1e-8) return null
  }
  return capOf(cx, cy, cz, radius)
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
   * The turned x and y of a point as two rows of three numbers, when polygons have to keep
   * clear of the half circle where the projection is cut; null when the clip circle keeps
   * everything clear of it.
   */
  seam: Float64Array | null
  /** A cap that holds what the clip rectangle shows, when that can be told. */
  shown: Cap | null
}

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
 * projection that does not bring them back is not trusted with its clip rectangle.
 */
export function sphereView(projection: GeoProjection): SphereView | null {
  const settings = projection as unknown as Settings
  if (typeof projection !== 'function' || typeof settings.rotate !== 'function') return null
  const rotate = settings.rotate.call(projection)
  if (!rotate || !Number.isFinite(rotate[0]) || !Number.isFinite(rotate[1]) || !Number.isFinite(rotate[2] ?? 0)) return null
  // d3 reports 0 for no clip circle and NaN for clipping that was set by hand.
  const angle = typeof settings.clipAngle === 'function' ? settings.clipAngle.call(projection) ?? 0 : NaN
  if (!(angle >= 0 && angle <= 180)) return null
  const circle = angle > 0 && angle < 180
  const turned = geoRotation([rotate[0], rotate[1], rotate[2] ?? 0])
  let inner: Cap | null = null, outer: Cap | null = null
  if (circle) {
    // The circle is centred on the point that the rotation brings to longitude 0, latitude 0.
    const centre = new Float64Array(3)
    unitOf(turned.invert([0, 0]), centre, 0)
    inner = capOf(centre[0], centre[1], centre[2], Math.max(0, angle * RAD - 1e-6))
    outer = capOf(centre[0], centre[1], centre[2], Math.min(Math.PI, angle * RAD + 1e-6))
  }
  let shown: Cap | null = null
  const extent = typeof settings.clipExtent === 'function' ? settings.clipExtent.call(projection) : null
  if (extent && trusted(projection, turned, angle)) shown = extentCap(projection, extent[0][0], extent[0][1], extent[1][0], extent[1][1])
  if (!circle && !shown) return null
  // Where d3's clipping starts from, and the poles it measures a polygon against, in turned coordinates.
  const starts: [number, number][] = [[0, -90], [0, 90]]
  if (angle > 0) starts.push(angle < 90 ? [0, -angle] : [-180, angle - 180])
  const marks = new Float64Array(starts.length * 3)
  for (let k = 0; k < starts.length; k++) unitOf(turned.invert(starts[k]), marks, k * 3)
  // A clip circle of up to a quarter turn keeps everything clear of the cut on the far side.
  let seam: Float64Array | null = null
  if (!(angle > 0 && angle <= 90.01)) {
    const axes = new Float64Array(9)
    unitOf(turned([0, 0]), axes, 0); unitOf(turned([90, 0]), axes, 3); unitOf(turned([0, 90]), axes, 6)
    seam = Float64Array.of(axes[0], axes[3], axes[6], axes[1], axes[4], axes[7])
  }
  return {marks, inner, outer, seam, shown}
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
  return true
}

/**
 * False when nothing inside the cap is drawn under the view. A polygon is also kept whenever d3
 * would have to cut it or might read it as the rest of the globe: where the clipping cuts
 * through a polygon, d3 decides what is drawn, including what it gets wrong for a polygon that
 * only just crosses the clip circle.
 */
export function capInView(view: SphereView, cap: Cap, polygon = true): boolean {
  const x = cap[0], y = cap[1], z = cap[2]
  if (polygon) {
    const marks = view.marks
    for (let k = 0; k < marks.length; k += 3) if (x * marks[k] + y * marks[k + 1] + z * marks[k + 2] > cap[4] - 1e-9) return true
    const seam = view.seam
    if (seam && x * seam[0] + y * seam[1] + z * seam[2] <= 0 && Math.abs(x * seam[3] + y * seam[4] + z * seam[5]) <= cap[5] + 1e-9) return true
  }
  const outer = view.outer
  if (outer) {
    const d = x * outer[0] + y * outer[1] + z * outer[2]
    // Wholly outside the circle: farther from its centre than the two radii together.
    if (cap[3] + outer[3] < Math.PI && d < cap[4] * outer[4] - cap[5] * outer[5]) return false
    // A polygon that is not wholly inside it either is cut by it.
    const inner = view.inner!
    if (polygon && !(inner[3] > cap[3] && d > cap[4] * inner[4] + cap[5] * inner[5])) return true
  }
  const shown = view.shown
  if (shown && cap[3] + shown[3] < Math.PI && x * shown[0] + y * shown[1] + z * shown[2] < cap[4] * shown[4] - cap[5] * shown[5] - 1e-12) return false
  return true
}
