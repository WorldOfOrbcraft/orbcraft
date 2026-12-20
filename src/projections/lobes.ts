// Interrupted maps (lobes) as first-class projections: a d3 projection whose sphere is cut along meridians as well as,
// or instead of, the antimeridian, with a clip of its own (`lobeClip`) so that lines and polygons are cut at the seams
// and joined along them, as d3 cuts them at the antimeridian. d3-geo-projection's `geoInterrupt` maps project the same
// points but do not cut at their seams: a line that crosses one is drawn across the gap between the lobes.
//
// The cut is described by a `SeamLayout`: for each hemisphere of the turned sphere, the longitudes at which it is cut
// from the equator to its pole. A hemisphere without seams is one lobe all the way round (the northern half of a star
// map); a seam that both hemispheres have cuts the whole meridian. The forward map of a layout has to pick a point's
// lobe as `lobeOf` does (east-positive, a point on a seam belongs to the lobe west of it, -π to the lobe east of π), and
// be continuous inside each lobe and across the equator. `interruptedRaw` makes such a map from a raw projection and
// lobes in d3-geo-projection's format, with d3's numbers.
//
// Since 0.18.0 (docs/proj-0180.md).
import {geoProjection, type GeoProjection, type GeoRawProjection, type GeoStream} from 'd3-geo'
import type {ProjectionFamily, ProjectionDefinition, ProjectionProperty, RawRows, UnitBounds} from '../core/projection'
import type {FrameBox, FrameReading, ProjectionFrame} from '../core/frames'
import type {ProjectionId} from '../core/types'
import {measureUnitBounds} from './bounds'
import {measureCentreScale} from './centreScale'
import {RAD as RADIANS} from '../core/angles'

const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, TAU = 6.283185307179586
/** d3's epsilon and its square (d3-geo's math.js). */
const EPSILON = 1e-6, EPSILON2 = 1e-12
/** d3-geo-projection's radians: a degree of its lobes times this is the angle it takes. */
/** How near a pole, in radians, a point is taken to lie on it: its longitude then only picks a lobe. */
const POLE = 1e-9
/** How far into its lobe, in radians of longitude and of latitude, the point lies that tells where a polygon's boundary starts. */
const START = 1e-6

/** Where a map is cut: for each hemisphere of the turned sphere, longitudes in radians in (-π, π]. */
export interface SeamLayout {
  /** Longitudes at which the northern hemisphere is cut, from the equator to the north pole (the equator is northern, as for d3). */
  readonly north: readonly number[]
  /** Longitudes at which the southern hemisphere is cut, from the equator (excluded) to the south pole. */
  readonly south: readonly number[]
}

/** One lobe in d3-geo-projection's format, in degrees: [[west, tip], [centre, pole], [east, tip]], the tips at 0. */
export type Lobe = readonly [readonly [number, number], readonly [number, number], readonly [number, number]]
/** Lobes in d3-geo-projection's format: the northern ones west to east, then the southern ones. */
export type Lobes = readonly [readonly Lobe[], readonly Lobe[]]

/**
 * The lobe of a hemisphere a longitude lies in: the first seam at or east of it, from the west; 0 past the last one
 * (the lobe that runs round through ±180° when π is no seam). Seams sorted, in (-π, π].
 */
export function lobeOf(seams: ArrayLike<number>, lambda: number): number {
  for (let i = 0; i < seams.length; i++) if (lambda <= seams[i]) return i
  return 0
}
/** A longitude a hair east of a seam, which `lobeOf` puts into the lobe east of it. */
function eastOf(s: number): number {
  return s === PI ? -PI : s + Math.max(Math.abs(s), 1) * 4.440892098500626e-16
}
/** True when a longitude near the seam `s` lies in the lobe west of it, as `lobeOf` decides. */
function westOf(s: number, lambda: number): boolean {
  if (s === PI && lambda === -PI) return false
  let d = lambda - s
  if (d > PI) d -= TAU
  else if (d <= -PI) d += TAU
  return d <= 0
}
const posmod = (x: number) => ((x % TAU) + TAU) % TAU

/** A stretch of the boundary of the map on the sphere: a side of a seam, or a pole of a lobe. */
interface Edge {
  /** A pole of a lobe: the longitude runs from `from` to `to` (unwrapped), at the latitude `phi`. */
  pole: boolean
  /** Of a side of a seam: the longitude given for its points, the seam or a hair east of it. */
  lambda: number
  from: number
  to: number
  phi: number
  /** Of a pole: the seam at which it ends, as given. */
  seam: number
}
/** A seam as the line clip tests it, with the edges of its two sides. */
interface Seam {
  s: number
  cos: number
  sin: number
  north: boolean
  west: number
  east: number
}

/** What `lobeClip` works from, made once a layout. */
interface Cut {
  north: Float64Array
  south: Float64Array
  seams: Seam[]
  edges: Edge[]
  /** The pole edge of each lobe, by hemisphere. */
  tops: number[]
  bottoms: number[]
  start: [number, number]
}

function sorted(seams: readonly number[]): Float64Array {
  const out = Float64Array.from(new Set(seams)).sort()
  for (const s of out) if (!(s > -PI && s <= PI)) throw RangeError(`A seam lies at ${s}: seams are longitudes in radians in (-π, π]`)
  return out
}

function cutOf(layout: SeamLayout): Cut {
  const north = sorted(layout.north), south = sorted(layout.south), nN = north.length, nS = south.length
  if (!nN && !nS) throw RangeError('A layout of seams cuts the map nowhere')
  // Where the two halves of the boundary meet: a seam of both hemispheres (π when both have it).
  let link = NaN
  if (nN && nS) {
    for (const s of north) if (south.includes(s) && !(link === PI)) link = s
    if (link !== link) throw RangeError('The northern and the southern seams have no longitude in common: the map would have a hole')
  }
  const edges: Edge[] = [], seams: Seam[] = [], tops = new Array<number>(nN), bottoms = new Array<number>(nS)
  const west = new Map<string, number>(), east = new Map<string, number>()
  const meridian = (lambda: number, from: number, to: number): Edge => ({pole: false, lambda, from, to, phi: 0, seam: 0})
  // The northern lobes west to east from the one east of the link: up its west side, along its pole, down its east side.
  if (nN) {
    const first = nS ? (north.indexOf(link) + 1) % nN : 0
    for (let k = 0; k < nN; k++) {
      const i = (first + k) % nN, a = north[(i - 1 + nN) % nN], b = north[i], width = posmod(b - a) || TAU
      east.set('n' + a, edges.length); edges.push(meridian(eastOf(a), 0, HALF_PI))
      tops[i] = edges.length; edges.push({pole: true, lambda: 0, from: a, to: a + width, phi: HALF_PI, seam: b})
      west.set('n' + b, edges.length); edges.push(meridian(b, HALF_PI, 0))
    }
  }
  // The southern lobes east to west from the one west of the link: down its east side, along its pole, up its west side.
  let begin = 0
  if (nS) {
    const first = nN ? south.indexOf(link) : nS - 1
    for (let k = 0; k < nS; k++) {
      const i = (first - k + nS) % nS, a = south[(i - 1 + nS) % nS], b = south[i], width = posmod(b - a) || TAU
      west.set('s' + b, edges.length); edges.push(meridian(b, 0, -HALF_PI))
      bottoms[i] = edges.length; edges.push({pole: true, lambda: 0, from: b, to: b - width, phi: -HALF_PI, seam: a})
      // The boundary starts at the south pole, where the last southern lobe's west side leaves it (d3 starts at
      // [-π, -π/2], the same place on the antimeridian).
      if (k === nS - 1) begin = edges.length
      east.set('s' + a, edges.length); edges.push(meridian(eastOf(a), -HALF_PI, 0))
    }
  } else begin = 1
  // Rotate the boundary so that it starts at `begin`: d3's rejoin sorts the crossings from where it starts.
  const order = edges.slice(begin).concat(edges.slice(0, begin)), at = (k: number) => (k - begin + edges.length) % edges.length
  for (const [key, k] of west) west.set(key, at(k))
  for (const [key, k] of east) east.set(key, at(k))
  for (let i = 0; i < nN; i++) tops[i] = at(tops[i])
  for (let i = 0; i < nS; i++) bottoms[i] = at(bottoms[i])
  for (const s of north) seams.push({s, cos: Math.cos(s), sin: Math.sin(s), north: true, west: west.get('n' + s)!, east: east.get('n' + s)!})
  for (const s of south) seams.push({s, cos: Math.cos(s), sin: Math.sin(s), north: false, west: west.get('s' + s)!, east: east.get('s' + s)!})
  // The boundary starts at a pole, at the corner of a lobe just east of a seam. d3's polygonContains reads a point on a
  // pole as one past it, on the far meridian, which tells whether a polygon holds the pole but not whether it holds the
  // corner: a polygon that touches the pole and crosses that seam (a cell of a grid, a polar belt) was taken for its
  // complement (0.25.0, docs/view-0250.md). The point tested lies inside that corner, a hair into the lobe.
  const first = order[0], [lambda0, phi0] = first.pole ? [eastOf(first.from), first.phi] : [first.lambda, first.from]
  return {north, south, seams, edges: order, tops, bottoms, start: [lambda0 + START, phi0 > 0 ? phi0 - START : phi0 + START]}
}

/** The place on the boundary of a point on a side of a seam, as the index of its edge and the share of it. */
function sideParam(cut: Cut, edge: number, phi: number): number {
  const e = cut.edges[edge]
  return edge + share((phi - e.from) / (e.to - e.from))
}
/** The place on the boundary of a pole of the lobe a longitude lies in. */
function poleParam(cut: Cut, north: boolean, lambda: number): number {
  const seams = north ? cut.north : cut.south, edge = (north ? cut.tops : cut.bottoms)[lobeOf(seams, lambda)], e = cut.edges[edge]
  const width = Math.abs(e.to - e.from), u = (north ? posmod(lambda - e.from) : posmod(e.from - lambda)) / width
  return edge + share(u)
}
/**
 * A share of an edge, kept a hair inside it: a cut at the end of one edge and a cut at the start of the next lie at one
 * point (the tip of a seam on the equator), and rejoin has to meet them in the order of the edges (0.25.0).
 */
function share(u: number): number {
  return Math.min(1 - 1e-9, Math.max(1e-9, u))
}

type ClipStream = GeoStream & {clean?(): number}
/** A stream of d3's clip: a point may carry a third number, here the place of a cut on the boundary plus one. */
interface PointStream {
  point(x: number, y: number, m?: number): void
  lineStart(): void
  lineEnd(): void
  polygonStart(): void
  polygonEnd(): void
  sphere?(): void
}

// The crossings of an edge, reused: the share along the edge, the seam, the unit vector of the crossing.
const crossT = new Float64Array(32), crossK = new Int32Array(32), crossV = new Float64Array(96)

/** Cuts a line at the seams of `cut` into lines that each lie in one lobe (d3's clipLine of a clip). */
function cutLine(cut: Cut, stream: PointStream) {
  const seams = cut.seams, n = seams.length
  let l0 = NaN, p0 = NaN, x0 = 0, y0 = 0, z0 = 0, pole0 = false, clean = 1
  const side0 = new Uint8Array(n), side1 = new Uint8Array(n)
  /** 1 when the point lies west of seam k: by `westOf` on the seam's half of its meridian circle, by the plane on the other. */
  const sideOf = (k: number, x: number, y: number, lambda: number) => {
    const seam = seams[k]
    return (x * seam.cos + y * seam.sin > 0 ? westOf(seam.s, lambda) : y * seam.cos - x * seam.sin <= 0) ? 1 : 0
  }
  const cutAt = (lambdaOut: number, lambdaIn: number, phi: number, out: number, into: number) => {
    stream.point(lambdaOut, phi, out + 1)
    stream.lineEnd()
    stream.lineStart()
    stream.point(lambdaIn, phi, into + 1)
    clean = 0
  }
  return {
    lineStart() {stream.lineStart(); clean = 1; l0 = NaN},
    point(l1: number, p1: number) {
      const c1 = Math.cos(p1), x1 = c1 * Math.cos(l1), y1 = c1 * Math.sin(l1), z1 = Math.sin(p1), pole1 = Math.abs(p1) >= HALF_PI - POLE
      for (let k = 0; k < n; k++) side1[k] = sideOf(k, x1, y1, l1)
      if (l0 === l0) {
        if (pole0 || pole1 || Math.abs(Math.abs(l1 - l0) - PI) < EPSILON) {
          // An edge from or to a pole, or through one along a meridian (d3's test): it crosses the seams of that
          // hemisphere only at the pole, from the lobe of its first longitude to the lobe of its last.
          const up = pole0 ? p0 > 0 : pole1 ? p1 > 0 : (p0 + p1) / 2 > 0, seamsOf = up ? cut.north : cut.south
          if (!(pole0 && pole1 && (p0 > 0) !== (p1 > 0)) && seamsOf.length && lobeOf(seamsOf, l0) !== lobeOf(seamsOf, l1)) {
            const phi = up ? HALF_PI : -HALF_PI
            cutAt(l0, l1, phi, poleParam(cut, up, l0), poleParam(cut, up, l1))
          }
        } else {
          let count = 0
          for (let k = 0; k < n; k++) {
            if (side0[k] === side1[k]) continue
            const seam = seams[k], d0 = Math.abs(y0 * seam.cos - x0 * seam.sin), d1 = Math.abs(y1 * seam.cos - x1 * seam.sin)
            // The point of the edge on the plane of the seam's meridian: the end on it when one is.
            let cx = d1 * x0 + d0 * x1, cy = d1 * y0 + d0 * y1, cz = d1 * z0 + d0 * z1
            if (!(d0 + d1 > 0)) {cx = x0; cy = y0; cz = z0}
            if (!(cx * seam.cos + cy * seam.sin > 0) || !(seam.north ? cz >= 0 : cz < 0) || count === 32) continue
            const t = d0 + d1 > 0 ? d0 / (d0 + d1) : 0
            let j = count++
            for (; j > 0 && crossT[j - 1] > t; j--) {crossT[j] = crossT[j - 1]; crossK[j] = crossK[j - 1]; crossV[j * 3] = crossV[j * 3 - 3]; crossV[j * 3 + 1] = crossV[j * 3 - 2]; crossV[j * 3 + 2] = crossV[j * 3 - 1]}
            crossT[j] = t; crossK[j] = k; crossV[j * 3] = cx; crossV[j * 3 + 1] = cy; crossV[j * 3 + 2] = cz
          }
          for (let j = 0; j < count; j++) {
            const k = crossK[j], seam = seams[k], cx = crossV[j * 3], cy = crossV[j * 3 + 1], cz = crossV[j * 3 + 2]
            const phi = Math.atan2(cz, Math.sqrt(cx * cx + cy * cy)), fromWest = side0[k] === 1
            const w = sideParam(cut, seam.west, phi), e = sideParam(cut, seam.east, phi), s = seam.s, se = eastOf(s)
            if (fromWest) cutAt(s, se, phi, w, e)
            else cutAt(se, s, phi, e, w)
          }
        }
      }
      stream.point(l1, p1)
      l0 = l1; p0 = p1; x0 = x1; y0 = y1; z0 = z1; pole0 = pole1
      side0.set(side1)
    },
    lineEnd() {stream.lineEnd(); l0 = p0 = NaN},
    polygonStart() {},
    polygonEnd() {},
    // 0: cut, 1: not cut; 2: cut, and the first and last pieces of a ring are one (d3's clean of a clip).
    clean() {return 2 - clean},
  }
}

/** Points of a pole of a lobe between two longitudes (unwrapped), no more than a quarter turn apart, never across ±π. */
function poleWalk(phi: number, from: number, to: number, stream: PointStream): void {
  if (from === to) return
  const up = to > from
  for (let m = up ? Math.floor(from / HALF_PI) + 1 : Math.ceil(from / HALF_PI) - 1; ; m += up ? 1 : -1) {
    const v = m * HALF_PI
    if (up ? !(v < to) : !(v > to)) break
    const quarter = ((m % 4) + 4) % 4
    // Through ±π: both ends of the turn, so that no two points in a row lie on either side of it.
    if (quarter === 2) {stream.point(up ? PI : -PI, phi); stream.point(up ? -PI : PI, phi)}
    else stream.point(quarter === 0 ? 0 : quarter === 1 ? HALF_PI : -HALF_PI, phi)
  }
}
/** The point at which an edge starts. */
function corner(cut: Cut, k: number, stream: PointStream): void {
  const e = cut.edges[k]
  // A pole starts at a seam: a hair east of it for a northern pole (east of its west side), the seam itself for a southern one.
  stream.point(e.pole ? e.phi > 0 ? eastOf(e.from) : e.from : e.lambda, e.pole ? e.phi : e.from)
}
/** The point at which an edge ends: a pole ends at a seam, the seam itself for a northern pole and a hair east of it for a southern one. */
function end(cut: Cut, k: number, stream: PointStream): void {
  const e = cut.edges[k]
  stream.point(e.pole ? e.phi > 0 ? e.seam : eastOf(e.seam) : e.lambda, e.pole ? e.phi : e.to)
}
/** The points inside an edge between the shares u0 and u1 of it, in that order: a pole's alone has any. */
function inside(cut: Cut, k: number, u0: number, u1: number, stream: PointStream): void {
  const e = cut.edges[k]
  if (!e.pole || u0 === u1) return
  poleWalk(e.phi, e.from + u0 * (e.to - e.from), e.from + u1 * (e.to - e.from), stream)
}

/** d3's interpolate of a clip: along the boundary of the map from one cut to another, or all of it. */
function interpolate(cut: Cut, from: number[] | null, to: number[] | null, direction: number, stream: PointStream): void {
  const length = cut.edges.length
  if (from == null || to == null) {
    if (direction > 0) {
      corner(cut, 0, stream)
      for (let k = 0; k < length; k++) {inside(cut, k, 0, 1, stream); end(cut, k, stream); corner(cut, (k + 1) % length, stream)}
    } else {
      end(cut, length - 1, stream)
      for (let k = length - 1; k >= 0; k--) {inside(cut, k, 1, 0, stream); corner(cut, k, stream); end(cut, (k - 1 + length) % length, stream)}
    }
    return
  }
  const pf = from[2] - 1, pt = to[2] - 1
  let rest = direction > 0 ? pt - pf : pf - pt
  if (rest < 0) rest += length
  if (!(rest > 0)) return
  let k = Math.min(length - 1, Math.floor(pf)), u = pf - k
  for (let guard = 0; guard <= 4 * length; guard++) {
    if (direction > 0) {
      const room = 1 - u
      if (rest <= room) {inside(cut, k, u, u + rest, stream); return}
      inside(cut, k, u, 1, stream); end(cut, k, stream); rest -= room; k = (k + 1) % length; u = 0; corner(cut, k, stream)
    } else {
      if (rest <= u) {inside(cut, k, u, u - rest, stream); return}
      inside(cut, k, u, 0, stream); rest -= u; corner(cut, k, stream); k = (k - 1 + length) % length; u = 1; end(cut, k, stream)
    }
  }
}

// d3-geo 3.1's polygonContains, step for step (its Adder by compensated sums): whether a polygon of rings in radians
// holds a point.
function longitude(point: readonly number[]): number {
  return Math.abs(point[0]) <= PI ? point[0] : Math.sign(point[0]) * ((Math.abs(point[0]) + PI) % TAU - PI)
}
function polygonContains(polygon: number[][][], point: readonly number[]): boolean {
  const lambda = longitude(point), sinPhi = Math.sin(point[1]), normal = [Math.sin(lambda), -Math.cos(lambda), 0]
  let phi = point[1], angle = 0, winding = 0, sum = 0, compensation = 0
  if (sinPhi === 1) phi = HALF_PI + EPSILON
  else if (sinPhi === -1) phi = -HALF_PI - EPSILON
  for (const ring of polygon) {
    const m = ring.length
    if (!m) continue
    let point0 = ring[m - 1], lambda0 = longitude(point0), phi0 = point0[1] / 2 + PI / 4, sinPhi0 = Math.sin(phi0), cosPhi0 = Math.cos(phi0)
    for (let j = 0; j < m; j++) {
      const point1 = ring[j], lambda1 = longitude(point1), phi1 = point1[1] / 2 + PI / 4, sinPhi1 = Math.sin(phi1), cosPhi1 = Math.cos(phi1)
      const delta = lambda1 - lambda0, sign = delta >= 0 ? 1 : -1, absDelta = sign * delta, antimeridian = absDelta > PI, k = sinPhi0 * sinPhi1
      const term = Math.atan2(k * sign * Math.sin(absDelta), cosPhi0 * cosPhi1 + k * Math.cos(absDelta)), next = sum + term
      compensation += Math.abs(sum) >= Math.abs(term) ? (sum - next) + term : (term - next) + sum
      sum = next
      angle += antimeridian ? delta + sign * TAU : delta
      if ((antimeridian ? 1 : 0) ^ (lambda0 >= lambda ? 1 : 0) ^ (lambda1 >= lambda ? 1 : 0)) {
        const a = cartesian(point0), b = cartesian(point1)
        const arc = normalize([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]])
        const intersection = normalize([normal[1] * arc[2] - normal[2] * arc[1], normal[2] * arc[0] - normal[0] * arc[2], normal[0] * arc[1] - normal[1] * arc[0]])
        const phiArc = ((antimeridian ? 1 : 0) ^ (delta >= 0 ? 1 : 0) ? -1 : 1) * Math.asin(intersection[2])
        if (phi > phiArc || phi === phiArc && (arc[0] || arc[1])) winding += (antimeridian ? 1 : 0) ^ (delta >= 0 ? 1 : 0) ? 1 : -1
      }
      lambda0 = lambda1; sinPhi0 = sinPhi1; cosPhi0 = cosPhi1; point0 = point1
    }
  }
  sum += compensation
  return !!((angle < -EPSILON || angle < EPSILON && sum < -EPSILON2 ? 1 : 0) ^ (winding & 1))
}
function cartesian(point: readonly number[]): number[] {
  const c = Math.cos(point[1])
  return [c * Math.cos(point[0]), c * Math.sin(point[0]), Math.sin(point[1])]
}
function normalize(d: number[]): number[] {
  const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2])
  d[0] /= l; d[1] /= l; d[2] /= l
  return d
}

// d3-geo 3.1's clip (clip/index.js, rejoin.js, buffer.js), step for step, with the place of a cut on the boundary
// (the third number of its points) for the order along it.
interface Intersection {x: number[]; z: number[][] | null; o: Intersection | null; e: boolean; v: boolean; n: Intersection | null; p: Intersection | null}
const intersection = (x: number[], z: number[][] | null, o: Intersection | null, e: boolean): Intersection => ({x, z, o, e, v: false, n: null, p: null})
function link(array: Intersection[]): void {
  const n = array.length
  if (!n) return
  let a = array[0], b: Intersection
  for (let i = 1; i < n; i++) {a.n = b = array[i]; b.p = a; a = b}
  a.n = b = array[0]; b.p = a
}
function rejoin(cut: Cut, segments: number[][][], startInside: boolean, stream: PointStream): void {
  const subject: Intersection[] = [], clip: Intersection[] = []
  for (const segment of segments) {
    const n = segment.length - 1
    if (n <= 0) continue
    const p0 = segment[0], p1 = segment[n]
    if (Math.abs(p0[0] - p1[0]) < EPSILON && Math.abs(p0[1] - p1[1]) < EPSILON) {
      if (!p0[2] && !p1[2]) {
        stream.lineStart()
        for (let i = 0; i < n; i++) stream.point(segment[i][0], segment[i][1])
        stream.lineEnd()
        continue
      }
      // A degenerate ring: d3 moves the last point by 2ε; here its place on the boundary moves a hair instead, so that
      // the point stays on its side of the seam.
      if (p1[2]) p1[2] += 1e-9
      else p1[0] += 2 * EPSILON
    }
    let x: Intersection
    subject.push(x = intersection(p0, segment, null, true)); clip.push(x.o = intersection(p0, null, x, false))
    subject.push(x = intersection(p1, segment, null, false)); clip.push(x.o = intersection(p1, null, x, true))
  }
  if (!subject.length) return
  clip.sort((a, b) => a.x[2] - b.x[2])
  link(subject); link(clip)
  for (const i of clip) i.e = startInside = !startInside
  const start = subject[0]
  for (;;) {
    let current = start, isSubject = true
    while (current.v) if ((current = current.n!) === start) return
    let points = current.z!
    stream.lineStart()
    do {
      current.v = current.o!.v = true
      if (current.e) {
        if (isSubject) for (const point of points) stream.point(point[0], point[1])
        else interpolate(cut, current.x, current.n!.x, 1, stream)
        current = current.n!
      } else {
        if (isSubject) {
          points = current.p!.z!
          for (let i = points.length - 1; i >= 0; i--) stream.point(points[i][0], points[i][1])
        } else interpolate(cut, current.x, current.p!.x, -1, stream)
        current = current.p!
      }
      current = current.o!
      points = current.z!
      isSubject = !isSubject
    } while (!current.v)
    stream.lineEnd()
  }
}
function buffer() {
  let lines: number[][][] = [], line: number[][] | null = null
  return {
    point(x: number, y: number, m?: number) {line!.push([x, y, m!])},
    lineStart() {lines.push(line = [])},
    lineEnd() {},
    polygonStart() {},
    polygonEnd() {},
    result() {const result = lines; lines = []; line = null; return result},
  }
}

/** The preclip of a layout: a d3 clip function that carries the layout it cuts along (`lobes`), for the view culling. */
export type LobeClip = ((stream: GeoStream) => GeoStream) & {readonly lobes: SeamLayout}

/**
 * d3's preclip for a map cut along the seams of `layout` (`projection.preclip(lobeClip(layout))`): lines are cut where
 * they cross a seam, polygons are cut there and joined along the seams, and the sphere is the outline of all the lobes
 * (`geoPath(projection)({type: 'Sphere'})`). Coordinates are those of the turned sphere, in radians, as d3 gives a
 * preclip. The view culling of `/overlays` knows a projection by the layout its preclip carries.
 */
export function lobeClip(layout: SeamLayout): LobeClip {
  const cut = cutOf(layout)
  const clip = (sink: GeoStream): GeoStream => {
    const out = sink as unknown as PointStream
    const line = cutLine(cut, out), ringBuffer = buffer(), ringSink = cutLine(cut, ringBuffer)
    let polygonStarted = false, polygon: number[][][] | null = null, segments: number[][][][] | null = null, ring: number[][] | null = null
    const point = (lambda: number, phi: number) => out.point(lambda, phi)
    const pointLine = (lambda: number, phi: number) => line.point(lambda, phi)
    const lineStart = () => {stream.point = pointLine; line.lineStart()}
    const lineEnd = () => {stream.point = point; line.lineEnd()}
    const pointRing = (lambda: number, phi: number) => {ring!.push([lambda, phi]); ringSink.point(lambda, phi)}
    const ringStart = () => {ringSink.lineStart(); ring = []}
    const ringEnd = () => {
      pointRing(ring![0][0], ring![0][1])
      ringSink.lineEnd()
      const clean = ringSink.clean(), ringSegments = ringBuffer.result(), n = ringSegments.length
      ring!.pop(); polygon!.push(ring!); ring = null
      if (!n) return
      if (clean & 1) {
        const segment = ringSegments[0], m = segment.length - 1
        if (m > 0) {
          if (!polygonStarted) {out.polygonStart(); polygonStarted = true}
          out.lineStart()
          for (let i = 0; i < m; i++) out.point(segment[i][0], segment[i][1])
          out.lineEnd()
        }
        return
      }
      if (n > 1 && clean & 2) ringSegments.push(ringSegments.pop()!.concat(ringSegments.shift()!))
      segments!.push(ringSegments.filter(segment => segment.length > 1))
    }
    const stream: GeoStream = {
      point, lineStart, lineEnd,
      polygonStart() {stream.point = pointRing; stream.lineStart = ringStart; stream.lineEnd = ringEnd; segments = []; polygon = []},
      polygonEnd() {
        stream.point = point; stream.lineStart = lineStart; stream.lineEnd = lineEnd
        const merged = segments!.flat(), startInside = polygonContains(polygon!, cut.start)
        if (merged.length) {
          if (!polygonStarted) {out.polygonStart(); polygonStarted = true}
          rejoin(cut, merged, startInside, out)
        } else if (startInside) {
          if (!polygonStarted) {out.polygonStart(); polygonStarted = true}
          out.lineStart(); interpolate(cut, null, null, 1, out); out.lineEnd()
        }
        if (polygonStarted) {out.polygonEnd(); polygonStarted = false}
        segments = polygon = null
      },
      sphere() {out.polygonStart(); out.lineStart(); interpolate(cut, null, null, 1, out); out.lineEnd(); out.polygonEnd()},
    }
    return stream
  }
  return Object.assign(clip, {lobes: {north: Array.from(cut.north), south: Array.from(cut.south)}}) as LobeClip
}

/** The seams of lobes in d3-geo-projection's format: the east side of each lobe, in radians as d3 takes them. */
export function seamsOfLobes(lobes: Lobes): SeamLayout {
  const check = (lobes: readonly Lobe[], north: boolean) => {
    if (!lobes.length) throw RangeError('A hemisphere needs at least one lobe')
    let west = -180
    for (const [[a, tip], [c, pole], [b, tip2]] of lobes) {
      if (a !== west || !(c > a && c < b) || tip !== 0 || tip2 !== 0 || pole !== (north ? 90 : -90)) throw RangeError('Lobes run west to east from -180° to 180°, each with its centre inside, its tips at 0° and its pole at ±90°')
      west = b
    }
    if (west !== 180) throw RangeError('The last lobe of a hemisphere ends at 180°')
    return lobes.map(lobe => lobe[2][0] * RADIANS)
  }
  return {north: check(lobes[0], true), south: check(lobes[1], false)}
}

/**
 * The forward map of a raw projection cut into lobes, and its inverse when the raw projection has one: d3-geo-projection
 * 4.0's `interrupt` (interrupted/index.js), step for step, so that the points are d3's. The raw projection has to keep
 * x linear in the longitude on the equator (x(λ - c, 0) + x(c, 0) = x(λ, 0)), as pseudocylindrical maps do, for the
 * lobes to meet there.
 */
export function interruptedRaw(project: GeoRawProjection, lobesDegrees: Lobes): GeoRawProjection {
  seamsOfLobes(lobesDegrees)
  const lobes = lobesDegrees.map(hemisphere => hemisphere.map(lobe => lobe.map(([l, p]) => [l * RADIANS, p * RADIANS])))
  const forward = ((lambda: number, phi: number) => {
    const sign = phi < 0 ? -1 : +1, lobe = lobes[+(phi < 0)]
    let i = 0
    for (const n = lobe.length - 1; i < n && lambda > lobe[i][2][0]; ++i);
    const p = project(lambda - lobe[i][1][0], phi)
    p[0] += project(lobe[i][1][0], sign * phi > sign * lobe[i][0][1] ? lobe[i][0][1] : phi)[0]
    return p
  }) as GeoRawProjection
  const invert = project.invert
  if (invert) {
    const bounds = lobes.map(lobe => lobe.map(l => {
      const x0 = project(l[0][0], l[0][1])[0], x1 = project(l[2][0], l[2][1])[0]
      let y0 = project(l[1][0], l[0][1])[1], y1 = project(l[1][0], l[1][1])[1]
      if (y0 > y1) {const t = y0; y0 = y1; y1 = t}
      return [[x0, y0], [x1, y1]]
    }))
    forward.invert = (x: number, y: number) => {
      const bound = bounds[+(y < 0)], lobe = lobes[+(y < 0)]
      for (let i = 0; i < bound.length; i++) {
        const b = bound[i]
        if (b[0][0] <= x && x < b[1][0] && b[0][1] <= y && y < b[1][1]) {
          const p = invert(x - project(lobe[i][1][0], 0)[0], y)
          p[0] += lobe[i][1][0]
          const q = forward(p[0], p[1])
          return Math.abs(q[0] - x) < EPSILON && Math.abs(q[1] - y) < EPSILON ? p : null as unknown as [number, number]
        }
      }
      return null as unknown as [number, number]
    }
  }
  return forward
}

/**
 * A d3 projection of a map cut into lobes: the raw projection under `geoProjection`, with `lobeClip` for its preclip.
 * The projection a definition's `create` returns; createProjection then sets its turn, scale and clip rectangle.
 */
export function lobedProjection(raw: GeoRawProjection, clip: LobeClip): GeoProjection {
  return geoProjection(raw).preclip(clip as unknown as (stream: GeoStream) => GeoStream)
}

/**
 * The reading of the view culling for lobes of a pseudocylindrical map (`FrameReading`): over a box of turned
 * longitudes and sines of latitude, each lobe it overlaps maps it between x = off + (λ - c) f(φ) and y = g(φ), with f
 * even and falling away from the equator and g rising, as for the maps the culling knows as pseudocylindrical; the box
 * lies beyond a side when the box round all those pieces does (a straight line d3 draws between two points of
 * different lobes stays inside it, as it does between two points of one).
 */
/** The latitudes of `lobeReading`'s tables: every 90°/STEPS. */
const STEPS = 2048, STEP = HALF_PI / STEPS

export function lobeReading(project: GeoRawProjection, lobesDegrees: Lobes): FrameReading {
  const raw = interruptedRaw(project, lobesDegrees)
  // Each hemisphere's lobes as west, middle, east (radians) and the x of the middle, four numbers a lobe.
  const lobes = lobesDegrees.map(hemisphere => Float64Array.from(hemisphere.flatMap(([[a], [c], [b]]) => [a * RADIANS, c * RADIANS, b * RADIANS, project(c * RADIANS, 0)[0]])))
  // f and g at every STEP of latitude, made on first use: `beyond` reads them rounded the safe way (f toward the
  // equator for the nearest latitude and away from it for the farthest, g down for the lowest and up for the highest),
  // so its box only grows, and it makes no array (the raw projection makes one a call).
  let fs: Float64Array | null = null, gs: Float64Array | null = null
  const tables = () => {
    fs = new Float64Array(STEPS + 1); gs = new Float64Array(2 * STEPS + 1)
    for (let i = 0; i <= STEPS; i++) fs[i] = project(1, i === STEPS ? HALF_PI : i * STEP)[0]
    for (let i = 0; i <= 2 * STEPS; i++) gs[i] = project(0, i === 0 ? -HALF_PI : i === 2 * STEPS ? HALF_PI : i * STEP - HALF_PI)[1]
  }
  const down = (t: number, top: number) => Math.max(0, Math.min(top, Math.floor(t - 1e-9)))
  const up = (t: number, top: number) => Math.max(0, Math.min(top, Math.ceil(t + 1e-9)))
  let bands: Float64Array | null = null
  return {
    raw,
    beyond(frame: FrameBox, west: number, east: number, least: number, most: number): boolean {
      if (!fs) tables()
      const f = fs!, g = gs!
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, size = 0
      for (let h = 0; h < 2; h++) {
        // The northern lobes take the sines from 0 up, the southern ones those below 0.
        const lo = h ? least : Math.max(0, least), hi = h ? Math.min(0, most) : most
        if (!(h ? lo < 0 : hi >= 0) || !(lo <= hi)) continue
        const phiA = Math.asin(lo), phiB = Math.asin(hi), near = lo > 0 ? phiA : hi < 0 ? -phiB : 0, far = Math.max(Math.abs(phiA), Math.abs(phiB))
        const fNear = f[down(near / STEP, STEPS)], fFar = f[up(far / STEP, STEPS)]
        const gA = g[down((phiA + HALF_PI) / STEP, 2 * STEPS)], gB = g[up((phiB + HALF_PI) / STEP, 2 * STEPS)]
        const each = lobes[h]
        for (let k = 0; k < each.length; k += 4) {
          const a = each[k], c = each[k + 1], b = each[k + 2], off = each[k + 3]
          const l0 = Math.max(west, a), l1 = Math.min(east, b)
          if (!(l0 <= l1)) continue
          const u0 = l0 - c, u1 = l1 - c
          const xa = off + u0 * (u0 >= 0 ? fFar : fNear), xb = off + u1 * (u1 >= 0 ? fNear : fFar)
          if (xa < x0) x0 = xa
          if (xb > x1) x1 = xb
          if (gA < y0) y0 = gA
          if (gB > y1) y1 = gB
          size = Math.max(size, Math.abs(off) + Math.abs(u0 * fNear) + Math.abs(u1 * fNear), Math.abs(gA), Math.abs(gB))
        }
      }
      // Not a number, or nothing of a lobe: not beyond.
      if (!(x0 <= x1 && y0 <= y1)) return false
      const room = 1e-12 * size + 1e-12
      return x1 + room < frame.left || x0 - room > frame.right || y1 + room < frame.bottom || y0 - room > frame.top
    },
    share(frame: FrameBox): number {
      // 64 bands of latitude of equal area, each counted with the longitudes of each lobe whose x the rectangle holds at
      // the middle of the band when it holds its y there.
      if (!bands) {
        bands = new Float64Array(128)
        for (let i = 0; i < 64; i++) {const phi = Math.asin((2 * i + 1) / 64 - 1), q = project(1, phi); bands[2 * i] = q[0]; bands[2 * i + 1] = project(0, phi)[1]}
      }
      let sum = 0
      for (let i = 0; i < 64; i++) {
        const fi = bands[2 * i], y = bands[2 * i + 1]
        if (!(y >= frame.bottom && y <= frame.top) || !(fi > 0)) continue
        const each = lobes[i < 32 ? 1 : 0]
        for (let k = 0; k < each.length; k += 4) {
          const a = each[k], c = each[k + 1], b = each[k + 2], off = each[k + 3]
          const l0 = Math.max(a - c, (frame.left - off) / fi), l1 = Math.min(b - c, (frame.right - off) / fi)
          if (l1 > l0) sum += l1 - l0
        }
      }
      return sum / (TAU * 64)
    },
  }
}

/**
 * The reading of the view culling for any map cut into lobes (`FrameReading`, 0.25.0): the star maps, and interrupted
 * maps whose raw projection is not pseudocylindrical. The sphere is cut into cells, `columns` of longitude (plus one
 * at every seam, so that no cell straddles one) by `rows` of equal sine of latitude (the equator one of them); the
 * image of a cell is bounded by the image of its outline, as the map is continuous and one to one inside a lobe, and
 * the box round 4 × `samples` points of that outline, widened by the longest step between them, holds it. A box of
 * longitudes and sines lies beyond a side when every cell it meets does. `raw` is the map's raw projection on the
 * turned sphere (the clip's seams are on it); the reading moves it so that [0, 0] goes to the origin, as the culling
 * reads a frame. The cells are measured on the first call (about 25 000 points of `raw`).
 */
export function gridReading(raw: GeoRawProjection, layout: SeamLayout, options: {columns?: number; rows?: number; samples?: number} = {}): FrameReading {
  const o = raw(0, 0), ox = o[0], oy = o[1]
  const moved = (lambda: number, phi: number): [number, number] => {const p = raw(lambda, phi); return [p[0] - ox, p[1] - oy]}
  const n = Math.max(2, options.columns ?? 40), rows = 2 * Math.max(1, Math.round((options.rows ?? 32) / 2)), m = Math.max(2, options.samples ?? 4)
  const cuts = new Set<number>([-PI, PI])
  for (let i = 1; i < n; i++) cuts.add(-PI + i * TAU / n)
  for (const s of [...layout.north, ...layout.south]) if (s > -PI && s < PI) cuts.add(s)
  const columns = Float64Array.from(cuts).sort(), nc = columns.length - 1
  // x0, y0, x1, y1 of each cell, column by column; and the x, y of its middle.
  let boxes: Float64Array | null = null, middles: Float64Array | null = null
  const measure = () => {
    boxes = new Float64Array(4 * nc * rows); middles = new Float64Array(2 * nc * rows)
    const xs = new Float64Array(4 * m), ys = new Float64Array(4 * m)
    for (let c = 0; c < nc; c++) {
      // The west side a hair east of its longitude: a point on a seam belongs to the lobe west of it.
      const a = columns[c] === -PI ? -PI : columns[c] + Math.max(Math.abs(columns[c]), 1) * 4.440892098500626e-16, b = columns[c + 1]
      for (let r = 0; r < rows; r++) {
        // The top of a southern cell a hair below the equator, which is northern.
        const s0 = 2 * r / rows - 1, s1 = 2 * (r + 1) / rows - 1, p0 = Math.asin(s0), p1 = s1 === 0 ? -1e-12 : Math.asin(s1)
        let k = 0
        for (let i = 0; i < m; i++) {
          const t = i / m
          const q = [moved(a + (b - a) * t, p0), moved(b, p0 + (p1 - p0) * t), moved(b - (b - a) * t, p1), moved(a, p1 - (p1 - p0) * t)]
          for (let j = 0; j < 4; j++) {xs[k + j * m] = q[j][0]; ys[k + j * m] = q[j][1]}
          k++
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, step = 0, size = 0
        for (let i = 0; i < 4 * m; i++) {
          const x = xs[i], y = ys[i], j = (i + 1) % (4 * m)
          if (x < x0) x0 = x
          if (x > x1) x1 = x
          if (y < y0) y0 = y
          if (y > y1) y1 = y
          step = Math.max(step, Math.hypot(xs[j] - x, ys[j] - y)); size = Math.max(size, Math.abs(x), Math.abs(y))
        }
        const at = 4 * (c * rows + r), room = step + 1e-9 * size + 1e-12
        // A cell with a point the map does not place is never beyond.
        if (!(x0 <= x1 && y0 <= y1 && Number.isFinite(x0 + x1 + y0 + y1 + step))) {boxes[at] = boxes[at + 1] = -Infinity; boxes[at + 2] = boxes[at + 3] = Infinity}
        else {boxes[at] = x0 - room; boxes[at + 1] = y0 - room; boxes[at + 2] = x1 + room; boxes[at + 3] = y1 + room}
        const middle = moved((a + b) / 2, Math.asin((s0 + s1) / 2))
        middles[2 * (c * rows + r)] = middle[0]; middles[2 * (c * rows + r) + 1] = middle[1]
      }
    }
  }
  return {
    raw: moved,
    beyond(frame: FrameBox, west: number, east: number, least: number, most: number): boolean {
      if (!boxes) measure()
      const box = boxes!
      if (!(west <= east && least <= most)) return false
      // The cells the box meets, a cell on either side of a boundary it ends on.
      let c0 = 0, c1 = nc - 1
      while (c0 < nc - 1 && columns[c0 + 1] < west - 1e-12) c0++
      while (c1 > 0 && columns[c1] > east + 1e-12) c1--
      const r0 = Math.max(0, Math.floor((least + 1) / 2 * rows - 1e-9)), r1 = Math.min(rows - 1, Math.ceil((most + 1) / 2 * rows + 1e-9) - 1)
      let left = true, right = true, below = true, above = true
      for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
        const at = 4 * (c * rows + r)
        if (left) left = box[at + 2] < frame.left
        if (right) right = box[at] > frame.right
        if (below) below = box[at + 3] < frame.bottom
        if (above) above = box[at + 1] > frame.top
        if (!left && !right && !below && !above) return false
      }
      return left || right || below || above
    },
    share(frame: FrameBox): number {
      if (!middles) measure()
      let sum = 0
      for (let c = 0; c < nc; c++) for (let r = 0; r < rows; r++) {
        const x = middles![2 * (c * rows + r)], y = middles![2 * (c * rows + r) + 1]
        if (x >= frame.left && x <= frame.right && y >= frame.bottom && y <= frame.top) sum += columns[c + 1] - columns[c]
      }
      return sum / (TAU * rows)
    },
  }
}

/** What `defineInterruptedProjection` takes. */
export interface InterruptedOptions {
  id: ProjectionId
  name: {en: string; zh: string}
  /** The raw projection, d3's units, y up; pseudocylindrical (x linear in the longitude, y of the latitude alone) for the culling to know it. */
  raw: GeoRawProjection
  lobes: Lobes
  family?: ProjectionFamily
  properties?: readonly ProjectionProperty[]
  /** The world at scale 1 (`measureUnitBounds`); measured on first use when absent. */
  bounds?(): UnitBounds
  /**
   * As `ProjectionDefinition.centreScale`, of the camera's latitude, or `'measure'` to measure it on each call
   * (`measureCentreScale`). Default: 1 when `properties` says the map is equal-area, else measured.
   */
  centreScale?: ((latitude: number) => number) | 'measure'
  /**
   * Whether the raw projection is pseudocylindrical, so that the view culling may read its lobes by `lobeReading`
   * (default true). Say false for any other: the map is then drawn whole, cut at its seams all the same, unless
   * `reading` is given.
   */
  pseudocylindrical?: boolean
  /**
   * 0.25.0: how the view culling reads the map, of its forward map (the lobes put together) and its seams: `gridReading`
   * for a map that is not pseudocylindrical (`{pseudocylindrical: false, reading: gridReading}`). Default `lobeReading`
   * of a pseudocylindrical map.
   */
  reading?(forward: GeoRawProjection, seams: SeamLayout): FrameReading
}

/**
 * The frame a lobed definition carries, for the `<id>Frame` export of its module (0.48). Read through a call marked
 * pure, so that a bundle that never uses the frame drops the definition too: a property read at module level is code
 * the bundler must keep, and it kept the definition, its lobes and its raw formulas in every bundle of the module.
 */
export function frameOf(definition: ProjectionDefinition): ProjectionFrame {return definition.frame!}
/**
 * A projection definition of a raw projection cut into lobes, for `registerProjection`: the map of d3-geo-projection's
 * `geoInterrupt(raw, lobes)`, cut at its seams (`lobeClip`), with the inverse of the raw projection, camera `longitude`
 * (the lobes keep their place as the camera turns the globe about its axis) and a frame by which the view culling knows
 * it when the raw projection is pseudocylindrical. This is how a page declares a layout of its own:
 *
 * ```ts
 * registerProjection(defineInterruptedProjection({id: 'custom:atlantic', name: {en: 'Atlantic', zh: '大西洋'},
 *   raw: geoMollweideRaw(), lobes: [[[[-180, 0], [-80, 90], [20, 0]], [[20, 0], [100, 90], [180, 0]]], ...]}))
 * ```
 */
export function defineInterruptedProjection(options: InterruptedOptions): ProjectionDefinition {
  const {raw, lobes} = options, clip = lobeClip(seamsOfLobes(lobes)), forward = interruptedRaw(raw, lobes)
  const create = () => lobedProjection(forward, clip)
  let measured: UnitBounds | undefined
  const reading = options.reading ? options.reading(forward, clip.lobes) : options.pseudocylindrical === false ? null : lobeReading(raw, lobes)
  const frame: ProjectionFrame | undefined = reading ? interruptedFrame(clip, reading) : undefined
  const properties = options.properties ?? []
  return {
    id: options.id, name: options.name, family: options.family ?? 'pseudocylindrical', properties, create, camera: 'longitude',
    centreScale: typeof options.centreScale === 'function' ? options.centreScale
      : options.centreScale !== 'measure' && properties.includes('equal-area') ? () => 1 : measureCentreScale(create, 'longitude') as (latitude: number) => number,
    bounds: options.bounds ?? (() => measured ??= measureUnitBounds(create)),
    ...frame ? {frame} : {},
    // 0.33: for the row-wise inverse of /terrain, the lobes in radians as interruptedRaw takes them.
    interrupted: {
      raw, lobes: lobes.map(hemisphere => hemisphere.map(lobe => lobe.map(([l, p]) => [l * RADIANS, p * RADIANS] as const))),
      pseudocylindrical: options.pseudocylindrical !== false, rows: (raw as {rows?: () => RawRows}).rows,
    },
  }
}

/**
 * The frame of a lobed map read by a grid of cells (`gridReading` over the lobes of `clip`), for a definition literal
 * (0.48): its argument `clip.lobes` is read inside, so that a call marked pure is dropped whole where the frame is unused.
 */
export function gridFrame(clip: LobeClip, raw: GeoRawProjection): ProjectionFrame {return interruptedFrame(clip, gridReading(raw, clip.lobes))}
/** The frame of a lobed map: it reads the projections whose preclip is `clip`, by `reading`. */
export function interruptedFrame(clip: LobeClip, reading: FrameReading): ProjectionFrame {
  return {shape: 'interrupted', raw: reading.raw, read: projection => (projection as unknown as {preclip?: () => unknown}).preclip?.() === clip ? reading : null}
}
