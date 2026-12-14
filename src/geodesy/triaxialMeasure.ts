import type {LonLat} from '../core/types'
import {along, check, cutWatch, frameAt, gap, integrate, triaxialGeodesicInverse, type TriaxialBody, type Vec} from './triaxial'
import {RAD as rad} from '../core/angles'

// Measures on a triaxial ellipsoid x²/a² + y²/b² + z²/c² = 1 (the body of `triaxialEllipsoid` from /guides), in its
// coordinates, with geodesic edges: lengths, polygon areas, the whole surface, points along a geodesic and geodesic
// circles. Since 0.15.9 (#44).
//
// Area. Gauss's map sends a surface point to its unit normal n; on a convex body it is one-to-one and keeps the
// orientation, and it shrinks area by the Gaussian curvature: dΩ = K dA. With p = E n / √(nᵀEn), E = diag(a², b², c²),
// K = (nᵀEn)² / (a²b²c²), so the area of a region is ∫∫ a²b²c² / (nᵀEn)² dΩ over the normals of its points. In the
// longitude λ and latitude φ of the normal (planetographic coordinates) with s = sin φ, nᵀEn = P − Q s² where
// P = a² cos² λ + b² sin² λ and Q = P − c², and the area from the south pole of the normals to s along a radian of λ
// has a closed form:
//   A(λ, s) = a²b²c² [F(s) + F(1)],  F(s) = (s / (P − Q s²) + (s / P) h(Q s² / P)) / (2P),
// h(t) = atanh(√t)/√t (t > 0), atan(√−t)/√−t (t < 0), 1 at 0 (∫ ds / (P − Q s²)² by parts). By Green's theorem a ring
// that runs clockwise as seen from outside (d3's orientation: the region on its right) encloses ∮ A dλ, taken modulo
// the whole surface (which also settles rings round a pole). Along each edge λ and s are those of the normal of the
// geodesic's point, and the line integral is taken in the geodesic's own length: the geodesic is integrated as by
// `triaxialGeodesicDirect` (steps of at most 1/1024 of the least radius, a multiple of four of them) and A λ′ summed by
// Boole's rule at its steps. λ′ grows as the inverse of the distance from the axis of the normals' poles, so the axis
// is chosen per ring among x, y and z (each with its own closed form, the radii turned cyclically) as the one whose
// poles the ring passes farthest from; an edge that still passes within 0.1 rad of them is integrated again by
// Boole's rule on pieces halved until it agrees with Simpson's.
// The geodesic of an edge is that of `triaxialGeodesicInverse`; `shortest` says whether every one was certified.
//
// Circles. The points at a geodesic distance r from a centre are the ends of the geodesics of length r that are still
// shortest there, that is whose cut point (`triaxialGeodesicCut`) comes no sooner than r. The circle is sampled by
// azimuth; where the cut point comes sooner, no point of the circle lies in that direction, and the ring goes on from
// where the cut locus meets the circle (found by bisection on the azimuth), where the geodesics on both sides of the
// excluded azimuths end at the same point. A ring of plain geodesic ends there would pass inside the circle.


/** atanh(√t)/√t for t > 0, atan(√−t)/√−t for t < 0, continuous through t = 0. */
function h(t: number) {
  if (Math.abs(t) < 1e-4) return 1 + t * (1 / 3 + t * (1 / 5 + t * (1 / 7 + t / 9)))
  const r = Math.sqrt(Math.abs(t))
  return t > 0 ? Math.atanh(r) / r : Math.atan(r) / r
}
/** The axes of the three gauges, cyclic so that each keeps the right-handed sense: λ from i towards j round k. */
const GAUGES = [[0, 1, 2], [1, 2, 0], [2, 0, 1]]
/** The normal of a surface point, unnormalised: D x. */
const normalOf = (radii: Vec, x: Vec): Vec => [x[0] / radii[0] ** 2, x[1] / radii[1] ** 2, x[2] / radii[2] ** 2]
/** A(λ, s) in gauge k for the normal g (unnormalised), and ρ², the square of its component off the gauge's axis. */
function gaugeArea(radii: Vec, g: Vec, k: number): [number, number] {
  const [i, j, l] = GAUGES[k], rho2 = g[i] * g[i] + g[j] * g[j], s = g[l] / Math.sqrt(rho2 + g[l] * g[l])
  const P = (radii[i] ** 2 * g[i] * g[i] + radii[j] ** 2 * g[j] * g[j]) / rho2, Q = P - radii[l] ** 2
  const F = (u: number) => (u / (P - Q * u * u) + u / P * h(Q * u * u / P)) / (2 * P)
  return [(radii[0] * radii[1] * radii[2]) ** 2 * (F(s) + F(1)), rho2]
}
/**
 * A λ′ for each gauge at a point x of the surface moving at unit speed along v, and how far the normal is from the
 * gauge's axis (sin² of the angle).
 */
function integrand(radii: Vec, x: Vec, v: Vec, out: number[], clear: number[]) {
  const g = normalOf(radii, x), gv = normalOf(radii, v)
  for (let k = 0; k < 3; k++) {
    const [i, j, l] = GAUGES[k], [A, rho2] = gaugeArea(radii, g, k)
    out[k] = A * (g[i] * gv[j] - g[j] * gv[i]) / rho2
    clear[k] = Math.min(clear[k], rho2 / (rho2 + g[l] * g[l]))
  }
}
/**
 * A dλ across the gap between the computed end of an edge and the vertex where the next edge starts (the inverse
 * leaves up to a micrometre): near a gauge's pole that gap turns λ by much more than its length would suggest.
 */
function closing(radii: Vec, end: Vec, next: Vec, k: number) {
  const [i, j] = GAUGES[k], g = normalOf(radii, end), q = normalOf(radii, next)
  return gaugeArea(radii, g, k)[0] * Math.atan2(g[i] * q[j] - g[j] * q[i], g[i] * q[i] + g[j] * q[j])
}

/** The surface area of the body in square metres (Gauss's map as above, its λ-integral by the trapezoidal rule, which converges geometrically for this periodic analytic integrand). */
export function triaxialSurfaceArea(body: TriaxialBody): number {
  const {a, b, c} = body, abc2 = (a * b * c) ** 2
  // A(λ, 1) = 2 a²b²c² F(1), F(1) = (1/c² + h(Q/P)/P) / (2P).
  const strip = (l: number) => {
    const P = a * a * Math.cos(l) ** 2 + b * b * Math.sin(l) ** 2, Q = P - c * c
    return abc2 * (1 / (c * c) + h(Q / P) / P) / P
  }
  // Doubling the points until the sum settles to rounding (compensated, so that rounding does not grow with them).
  let last = NaN
  for (let n = 32; ; n *= 2) {
    let sum = 0, carry = 0
    for (let i = 0; i < n; i++) {const y = strip(2 * Math.PI * i / n) - carry, t = sum + y; carry = t - sum - y; sum = t}
    const total = sum * 2 * Math.PI / n
    if (Math.abs(total - last) <= 1e-14 * total || n >= 4096) return total
    last = total
  }
}

interface Edge {sums: number[]; clear: number[]; end: Vec; distance: number; shortest: boolean; x0: Vec; v0: Vec}
/** ∮ A dλ along the geodesic from x0 at v0 for a length, in each gauge, by Boole's rule on 4k steps (at least 16). */
function edgeIntegral(body: TriaxialBody, x0: Vec, v0: Vec, length: number): {sums: number[]; clear: number[]; end: Vec} {
  const radii: Vec = [body.a, body.b, body.c], least = Math.min(...radii)
  const sums = [0, 0, 0], clear = [1, 1, 1], f = [0, 0, 0]
  if (!(length > 0)) return {sums, clear, end: x0}
  const k = Math.max(4, Math.ceil((1024 * length / least + 0.5) / 4)), n = 4 * k
  // integrate() takes ceil(length / (least / fineness)) steps: 4k − 0.5 rounds up to n.
  const fineness = (n - 0.5) * least / length, step = length / n, weights = [14, 32, 12, 32]
  let i = 0
  const add = (x: Vec, v: Vec) => {
    integrand(radii, x, v, f, clear)
    const w = i === 0 || i === n ? 7 : weights[i % 4]
    for (let g = 0; g < 3; g++) sums[g] += w * f[g]
    i++
  }
  add(x0, v0)
  const {x: end} = integrate(body, x0, v0, length, fineness, (x, v) => {add(x, v); return false})
  if (i !== n + 1) throw Error(`edge integral: ${i - 1} steps for ${n}`)
  for (let g = 0; g < 3; g++) sums[g] *= 2 * step / 45
  return {sums, clear, end}
}
/**
 * The integral of one gauge along a geodesic that passes near the gauge's poles: Boole's rule on pieces of the base
 * step, each halved while Boole's and Simpson's rules differ by more than `tol` (square metres).
 */
function adaptiveEdge(body: TriaxialBody, x0: Vec, v0: Vec, length: number, gauge: number, tol: number): [number, Vec] {
  const radii: Vec = [body.a, body.b, body.c], f = [0, 0, 0], clear = [1, 1, 1]
  const value = (x: Vec, v: Vec) => {integrand(radii, x, v, f, clear); return f[gauge]}
  const piece = (x: Vec, v: Vec, f0: number, h: number, depth: number): {sum: number; x: Vec; v: Vec; f: number} => {
    const xs: Vec[] = [], vs: Vec[] = [], fs = [f0]
    let y = x, w = v
    for (let i = 0; i < 4; i++) {({x: y, v: w} = integrate(body, y, w, h / 4)); xs.push(y); vs.push(w); fs.push(value(y, w))}
    const boole = h / 90 * (7 * fs[0] + 32 * fs[1] + 12 * fs[2] + 32 * fs[3] + 7 * fs[4]), simpson = h / 6 * (fs[0] + 4 * fs[2] + fs[4])
    if (depth >= 30 || Math.abs(boole - simpson) <= tol) return {sum: boole, x: xs[3], v: vs[3], f: fs[4]}
    const left = piece(x, v, f0, h / 2, depth + 1), right = piece(left.x, left.v, left.f, h / 2, depth + 1)
    return {sum: left.sum + right.sum, x: right.x, v: right.v, f: right.f}
  }
  const n = Math.max(1, Math.ceil(1024 * length / Math.min(...radii))), h = length / n
  let sum = 0, x = x0, v = v0, fx = value(x0, v0)
  for (let i = 0; i < n; i++) {const r = piece(x, v, fx, h, 0); sum += r.sum; x = r.x; v = r.v; fx = r.f}
  return [sum, x]
}
function edgeOf(body: TriaxialBody, p: LonLat, q: LonLat): Edge | null {
  check(body, p, 'vertex'); check(body, q, 'vertex')
  const x0 = body.surfacePoint(p), x1 = body.surfacePoint(q)
  if (gap(x0, x1) === 0) return {sums: [0, 0, 0], clear: [1, 1, 1], end: x0, distance: 0, shortest: true, x0, v0: [0, 0, 0]}
  const inverse = triaxialGeodesicInverse(body, p, q)
  if (!inverse) return null
  const v0 = along(frameAt(body, p), inverse.initialAzimuth * rad)
  return {...edgeIntegral(body, x0, v0, inverse.distance), distance: inverse.distance, shortest: inverse.shortest, x0, v0}
}
const ringOf = (ring: readonly LonLat[]) => {
  let n = ring.length
  if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) n--
  return ring.slice(0, n)
}
/** The area a ring encloses on its right, in [0, total), and whether its edges were certified shortest. Null where an edge has no geodesic. */
function ringArea(body: TriaxialBody, ring: readonly LonLat[], total: number): {area: number; shortest: boolean} | null {
  const points = ringOf(ring)
  if (points.length < 3) return {area: 0, shortest: true}
  const edges: Edge[] = []
  for (let i = 0; i < points.length; i++) {
    const edge = edgeOf(body, points[i], points[(i + 1) % points.length])
    if (!edge) return null
    edges.push(edge)
  }
  // The gauge whose poles the ring passes farthest from; edges nearer them than 0.1 rad again, adaptively.
  const clearance = [0, 1, 2].map(g => Math.min(...edges.map(e => e.clear[g]))), gauge = clearance.indexOf(Math.max(...clearance))
  const radii: Vec = [body.a, body.b, body.c]
  let sum = 0
  edges.forEach((edge, i) => {
    const [part, end] = edge.clear[gauge] < 0.01 ? adaptiveEdge(body, edge.x0, edge.v0, edge.distance, gauge, 1e-18 * total) : [edge.sums[gauge], edge.end]
    sum += part + closing(radii, end, edges[(i + 1) % edges.length].x0, gauge)
  })
  let area = sum % total
  if (area < 0) area += total
  if (area >= total) area -= total
  return {area, shortest: edges.every(e => e.shortest)}
}

type Polygonal = GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>
/** An area or a length, and whether every edge is the geodesic certified shortest (`triaxialGeodesicInverse`). */
export interface TriaxialMeasure {
  /** Square metres for an area, metres for a length. */
  value: number
  /** True when every edge's geodesic was certified the shortest; false when one joins its ends but was not shown to be shortest. */
  shortest: boolean
}
/**
 * The area in square metres of polygons whose edges are geodesics on a triaxial ellipsoid (`triaxialEllipsoid`), with
 * d3's orientation and d3's way of summing rings, as `geodesicPolygonArea` on an ellipsoid of revolution: an exterior
 * ring clockwise as seen from outside (north up), holes anticlockwise, a ring the other way encloses the rest of the
 * body; rings may enclose a pole. Each edge is the geodesic of `triaxialGeodesicInverse` between its ends. Accepts
 * Polygon, MultiPolygon or a Feature of one of them. Null where an edge has no geodesic. No vertex may be a pole.
 */
export function triaxialPolygonArea(body: TriaxialBody, object: Polygonal): TriaxialMeasure | null {
  const geometry = object.type === 'Feature' ? object.geometry : object
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  const total = triaxialSurfaceArea(body)
  let area = 0, shortest = true
  for (const rings of polygons) {
    if (!rings.length) continue
    let s = 0
    for (let i = 0; i < rings.length; i++) {
      const r = ringArea(body, rings[i] as LonLat[], total)
      if (!r) return null
      s += r.area - (i ? total : 0)
      shortest &&= r.shortest
    }
    area += s < 0 ? s + total : s
  }
  return {value: area, shortest}
}

/**
 * The length in metres of the lines in a GeoJSON object (the rings of polygons included), each segment the geodesic of
 * `triaxialGeodesicInverse` between its ends, on a triaxial ellipsoid. Points add nothing. Null where a segment has no
 * geodesic. No vertex may be a pole.
 */
export function triaxialLength(body: TriaxialBody, object: GeoJSON.GeoJSON): TriaxialMeasure | null {
  let value = 0, shortest = true, failed = false
  const line = (points: readonly GeoJSON.Position[]) => {
    for (let i = 1; i < points.length && !failed; i++) {
      const p = points[i - 1] as unknown as LonLat, q = points[i] as unknown as LonLat
      check(body, p, 'vertex'); check(body, q, 'vertex')
      if (gap(body.surfacePoint(p), body.surfacePoint(q)) === 0) continue
      const r = triaxialGeodesicInverse(body, p, q)
      if (!r) failed = true
      else {value += r.distance; shortest &&= r.shortest}
    }
  }
  const visit = (o: GeoJSON.GeoJSON | null): void => {
    if (!o || failed) return
    switch (o.type) {
      case 'FeatureCollection': o.features.forEach(visit); break
      case 'Feature': visit(o.geometry); break
      case 'GeometryCollection': o.geometries.forEach(visit); break
      case 'LineString': line(o.coordinates); break
      case 'MultiLineString': case 'Polygon': o.coordinates.forEach(line); break
      case 'MultiPolygon': o.coordinates.forEach(rings => rings.forEach(line)); break
    }
  }
  visit(object)
  return failed ? null : {value, shortest}
}

/**
 * The geodesic from a to b of `triaxialGeodesicInverse` as a GeoJSON LineString of `steps` + 1 positions (default 64)
 * equally spaced along it, a first and b last, with its length and whether it was certified the shortest. Null where
 * the inverse finds none. d3 joins the positions by great-circle arcs; more steps follow the geodesic more closely.
 */
export function triaxialGeodesicLine(body: TriaxialBody, a: LonLat, b: LonLat, options: {steps?: number} = {}):
  {line: GeoJSON.LineString; distance: number; shortest: boolean} | null {
  const inverse = triaxialGeodesicInverse(body, a, b)
  if (!inverse) return null
  const steps = Math.max(1, Math.round(options.steps ?? 64)), coordinates: LonLat[] = [[a[0], a[1]]]
  let x = body.surfacePoint(a), v = along(frameAt(body, a), inverse.initialAzimuth * rad)
  for (let i = 1; i < steps && inverse.distance > 0; i++) {
    ({x, v} = integrate(body, x, v, inverse.distance / steps))
    coordinates.push(body.position(x))
  }
  coordinates.push([b[0], b[1]])
  return {line: {type: 'LineString', coordinates}, distance: inverse.distance, shortest: inverse.shortest}
}

/**
 * The geodesic circle of a radius in metres round a centre on a triaxial ellipsoid: the points whose shortest
 * distance from the centre is the radius, as a GeoJSON polygon in d3's orientation (the disc on the right of each
 * ring), sampled at `steps` azimuths (default 64). Where the cut point of the centre's geodesic in a direction comes
 * sooner than the radius (`triaxialGeodesicCut`), no point of the circle lies in that direction: the ring leaves out
 * those azimuths and goes on from the points where the circle meets the cut locus, so that every vertex is at the
 * radius by the shortest path. When the circle falls apart there (the far side of the disc split in two), the polygon
 * has a ring for each piece, which d3's geoArea does not sum (see docs/geodesy-0159.md). Null when no sampled
 * azimuth reaches the radius: the disc then covers the whole body but the cut locus. The centre must not be a pole.
 */
export function triaxialGeodesicCircle(body: TriaxialBody, center: LonLat, radius: number, options: {steps?: number} = {}): GeoJSON.Polygon | null {
  check(body, center, 'center')
  if (!(radius > 0 && radius < Infinity)) throw new RangeError('The radius of the circle must be a positive number of metres')
  const steps = Math.max(3, Math.round(options.steps ?? 64)), x0 = body.surfacePoint(center), frame = frameAt(body, center)
  const scale = Math.max(body.a, body.b, body.c)
  /** The end of the geodesic at azimuth z (radians) after the radius, or null where its cut point comes sooner. */
  const reach = (z: number): LonLat | null => {
    const {watch, state} = cutWatch(body, x0, scale), end = integrate(body, x0, along(frame, z), radius, 1024, watch)
    return state.cut && (end.t < radius || state.strict) ? null : body.position(end.x)
  }
  /** The last azimuth from `inside` (reached) towards `outside` (not) that still reaches the radius, and its point. */
  const edge = (inside: number, outside: number): LonLat => {
    let lo = inside, hi = outside, best = reach(inside) as LonLat
    for (let i = 0; i < 40 && Math.abs(hi - lo) > 1e-12; i++) {
      const mid = (lo + hi) / 2, p = reach(mid)
      if (p) {lo = mid; best = p} else hi = mid
    }
    return best
  }
  const z = Array.from({length: steps}, (_, i) => 2 * Math.PI * i / steps), points = z.map(reach)
  if (points.every(p => p)) {
    const ring = points as LonLat[]
    return {type: 'Polygon', coordinates: [[...ring, ring[0]]]}
  }
  if (!points.some(p => p)) return null
  // Arcs of reached azimuths, each from the edge before it to the edge after it.
  const arcs: LonLat[][] = [], spacing = 2 * Math.PI / steps
  const first = points.findIndex((p, i) => p && !points[(i + steps - 1) % steps])
  let arc: LonLat[] = []
  for (let k = 0; k < steps; k++) {
    const i = (first + k) % steps
    if (!points[i]) continue
    if (!points[(i + steps - 1) % steps]) arc = [edge(z[i], z[i] - spacing)]
    arc.push(points[i]!)
    if (!points[(i + 1) % steps]) {arc.push(edge(z[i], z[i] + spacing)); arcs.push(arc)}
  }
  // Join the arcs into rings: each goes on with the arc that starts where it ends (the same point of the cut locus).
  const rings: LonLat[][] = [], at = (p: LonLat) => body.surfacePoint(p)
  const left = arcs.slice()
  while (left.length) {
    const start = left.shift()!, ring = start.slice()
    for (;;) {
      const end = at(ring[ring.length - 1])
      let best = -1, near = gap(end, at(start[0]))
      left.forEach((arc, i) => {const d = gap(end, at(arc[0])); if (d < near) {near = d; best = i}})
      if (best < 0) break
      ring.push(...left.splice(best, 1)[0])
    }
    ring.push(ring[0])
    rings.push(ring)
  }
  return {type: 'Polygon', coordinates: rings}
}
