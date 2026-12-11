import type {MultiPolygon, Polygon, Position} from 'geojson'
import type {Region, RegionLayer} from './types'

/**
 * Polygons written for the sphere made into polygons of the plane of longitude and latitude, as
 * the region pipeline (`checkRegionTopology`, `buildRegionTopology`, the encoders, refinement,
 * `regionAt` and the painters) takes them (#78). A polygon that crosses the antimeridian (an edge
 * whose longitudes differ by more than 180°: world-atlas's Russia and Fiji) is cut there into
 * parts on either side, with a vertex on ±180° where each edge crossed. A ring that winds once
 * around a pole (Antarctica's coastline) is closed along that pole: alone in its polygon, along
 * the nearer pole (the smaller of the two caps it bounds); with a second such ring, the polygon
 * is the band between the two (world-atlas writes Antarctica as a ring at -89.999° with the
 * coastline as its hole, which is the land south of the coast and north of that ring).
 *
 * Vertices of the source are kept exactly (a vertex written as -180 on the eastern side, or 180
 * on the western, is written with the sign of its side); added vertices lie on ±180° or ±90°.
 * The latitude where an edge crosses the antimeridian is interpolated linearly in longitude and
 * latitude from the edge's ends, in an order that does not depend on the edge's direction, so
 * two regions that share the edge get the same vertex. Inputs are never modified; a geometry
 * that needs no cut is returned as it is.
 *
 * The cut parts meet along the antimeridian and, for a polar ring, along the pole: edges that
 * are no boundary on the sphere. `isSeamEdge` tells them; pass `seams: isSeamStep`
 * to `createRegionPainter` or `drawRegions` so that they are not stroked, and lock them in
 * `refineRegionLayer` (`lock: edge => isSeamEdge(edge.a, edge.b)`) so that they stay straight.
 */

/** A point: x unwrapped, y, and the source longitude (NaN for points made here). */
type P = [x: number, y: number, o: number]

const crossing = (a: P, b: P, c: number): number => {
  if (a[0] === c) return a[1]
  if (b[0] === c) return b[1]
  if (Math.abs(a[2] - b[2]) > 180) {
    // From the source longitudes, the same whichever way the edge runs.
    const [e, w] = a[2] > 0 ? [a, b] : [b, a], d1 = 180 - e[2], d2 = w[2] + 180
    return e[1] + (w[1] - e[1]) * (d1 / (d1 + d2))
  }
  const [p, q] = a[0] < b[0] ? [a, b] : [b, a]
  return p[1] + (q[1] - p[1]) * ((c - p[0]) / (q[0] - p[0]))
}
const area = (ring: readonly P[] | readonly Position[]): number => {
  let s = 0
  for (let i = 0, n = ring.length; i < n; i++) {const p = ring[i], q = ring[i + 1 === n ? 0 : i + 1]; s += p[0] * q[1] - q[0] * p[1]}
  return s / 2
}

/**
 * The part of rings (exteriors counter-clockwise, holes clockwise; a ring may be any closed walk
 * outside the half-plane) in the open half-plane x < c (`below`) or x > c, as rings of the same
 * orientation, not yet grouped into polygons. Points on the line are taken as outside, so the
 * boundary along the line is made from the crossings alone.
 */
function clipHalf(rings: readonly P[][], c: number, below: boolean): P[][] {
  const inside = (p: P) => below ? p[0] < c : p[0] > c
  const out: P[][] = [], chains: P[][] = []
  for (const ring of rings) {
    const n = ring.length
    let all = true, any = false
    for (const p of ring) if (inside(p)) any = true; else all = false
    if (all) {out.push(ring); continue}
    if (!any) continue
    for (let i = 0; i < n; i++) {
      const prev = ring[(i + n - 1) % n]
      if (!inside(ring[i]) || inside(prev)) continue
      const chain: P[] = [[c, crossing(prev, ring[i], c), NaN]]
      let j = i
      while (inside(ring[j % n])) chain.push(ring[j++ % n])
      chain.push([c, crossing(ring[(j - 1) % n], ring[j % n], c), NaN])
      chains.push(chain)
    }
  }
  // Along the line the region lies to the left: going up when it is below c, down when above.
  const entries = chains.map((chain, k) => k).sort((p, q) => below ? chains[p][0][1] - chains[q][0][1] : chains[q][0][1] - chains[p][0][1])
  const used = new Uint8Array(chains.length), taken = new Uint8Array(chains.length)
  const next = (y: number): number => {
    let best = -1
    for (const k of entries) {
      if (taken[k]) continue
      const e = chains[k][0][1]
      if (below ? e >= y : e <= y) {best = k; break}
    }
    if (best < 0) for (const k of entries) if (!taken[k]) {best = k; break}
    return best
  }
  for (let s = 0; s < chains.length; s++) {
    if (used[s]) continue
    const ring: P[] = []
    taken[s] = 1
    for (let k = s; ;) {
      used[k] = 1
      ring.push(...chains[k])
      const e = next(chains[k][chains[k].length - 1][1])
      if (e < 0 || e === s || used[e]) break
      taken[e] = 1
      k = e
    }
    // The first chain's entry is reached last: it was taken at the start.
    out.push(ring)
  }
  return out
}

/** The ring without its closing point and without repeated points. */
function openRing(ring: readonly Position[]): Position[] {
  const out: Position[] = []
  for (const p of ring) if (!out.length || p[0] !== out[out.length - 1][0] || p[1] !== out[out.length - 1][1]) out.push(p)
  while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop()
  return out
}
/** The ring with continuous longitudes from its first point, and how many turns it makes around the pole axis. */
function unwrap(ring: readonly Position[]): {points: P[]; turns: number} {
  const points: P[] = []
  let shift = 0
  for (let i = 0; i < ring.length; i++) {
    if (i) {
      const d = ring[i][0] - ring[i - 1][0]
      if (d > 180) shift -= 360; else if (d < -180) shift += 360
    }
    points.push([ring[i][0] + shift, ring[i][1], ring[i][0]])
  }
  const d = ring[0][0] - ring[ring.length - 1][0]
  if (d > 180) shift -= 360; else if (d < -180) shift += 360
  return {points, turns: Math.round(shift / 360)}
}
const moved = (ring: readonly P[], k: number): P[] => ring.map(p => [p[0] + 360 * k, p[1], p[2]])
const COPIES = [-2, -1, 0, 1, 2]

export interface SplitOptions {
  /**
   * Which cap a ring alone round the pole axis bounds. `nearer` (default): the smaller of the two, whichever way the
   * ring runs. `d3`: the cap on the ring's right, as d3 reads a sphere (a ring running west bounds the northern cap,
   * one running east the southern), so a polygon wound for d3 that covers more than a hemisphere round a pole is cut
   * as d3 draws it (#108: a layer moved from a polar plane and wound for d3).
   */
  caps?: 'nearer' | 'd3'
  /**
   * Degrees (0.20.0, #172): of a polygon's two rings round the pole axis, one whose every point lies within this of
   * one pole (world-atlas's Antarctica: a ring at -89.999° with the coastline as its hole) is read as that pole, so
   * the polygon reaches the pole (the cap between the other ring and it) instead of stopping short of it, and its
   * edge along the pole is a seam (`isSeamStep`). Each such ring is reported to `onPoleSnap`. Default 0: off.
   */
  poleSnap?: number
  /** Called for every ring `poleSnap` read as a pole. */
  onPoleSnap?: (snap: PoleSnap) => void
}
/** A ring read as a pole (`SplitOptions.poleSnap`). */
export interface PoleSnap {
  /** The region's id (from `splitLayerAtAntimeridian`). */
  region?: string
  /** Index of the polygon in the geometry, and of the ring in the polygon. */
  polygon: number
  ring: number
  pole: 90 | -90
  /** The ring's latitude farthest from the pole: how much ground the snap gave the polygon. */
  latitude: number
}

/** Parts of one polygon of the sphere as polygons of the plane, or null when it needs no cut. */
function splitPolygon(polygon: readonly Position[][], options: SplitOptions, index: number): Position[][][] | null {
  const caps = options.caps
  const source: number[] = [], rings: Position[][] = []
  polygon.forEach((input, k) => {const ring = openRing(input); if (ring.length >= 3) {rings.push(ring); source.push(k)}})
  if (!rings.some(ring => ring.some((p, i) => Math.abs(p[0] - ring[i ? i - 1 : ring.length - 1][0]) > 180))) return null
  const unwrapped = rings.map(unwrap)
  let around = unwrapped.filter(r => r.turns !== 0)
  const plain = unwrapped.filter(r => r.turns === 0)
  if (unwrapped.some(r => Math.abs(r.turns) > 1)) throw new RangeError('splitAtAntimeridian: a ring winds more than once around the pole axis')
  if (around.length > 2) throw new RangeError('splitAtAntimeridian: a polygon has more than two rings around the pole axis')
  let snapPole: 90 | -90 | undefined
  const snap = options.poleSnap ?? 0
  if (snap > 0 && around.length === 2) {
    // A ring hugging one pole is that pole: the polygon is the cap between the other ring and it (#172).
    const near = around.map(r => {
      let lo = Infinity, hi = -Infinity
      for (const p of r.points) {if (p[1] < lo) lo = p[1]; if (p[1] > hi) hi = p[1]}
      return lo >= 90 - snap ? {pole: 90 as const, latitude: lo} : hi <= -90 + snap ? {pole: -90 as const, latitude: hi} : null
    })
    const k = near[0] && !near[1] ? 0 : near[1] && !near[0] ? 1 : -1
    if (k >= 0) {
      snapPole = near[k]!.pole
      options.onPoleSnap?.({polygon: index, ring: source[unwrapped.indexOf(around[k])], pole: snapPole, latitude: near[k]!.latitude})
      around = [around[1 - k]]
    }
  }
  const input: P[][] = []
  const orient = (ring: P[], exterior: boolean) => (area(ring) > 0) === exterior ? ring : ring.slice().reverse()
  if (around.length) {
    // Each ring round the pole as a curve running east through five turns, so that the window -180 … 180 lies well inside it.
    const curves = around.map(r => {
      // Reversed, a ring that runs west runs east; a turn later each point comes again 360° further east.
      const one = r.turns > 0 ? r.points : r.points.slice().reverse()
      const curve = COPIES.flatMap(k => moved(one, k))
      curve.push(moved([one[0]], COPIES[COPIES.length - 1] + 1)[0])
      return curve
    })
    let ring: P[]
    if (curves.length === 1) {
      const curve = curves[0]
      // The smaller cap: the pole on the side of most of the curve, measured on the sphere.
      let south = 0
      for (let i = 0; i + 1 < curve.length; i++) south += (curve[i + 1][0] - curve[i][0]) * (1 + Math.sin((curve[i][1] + curve[i + 1][1]) * Math.PI / 360))
      const pole = snapPole ?? (caps === 'd3' ? (around[0].turns > 0 ? -90 : 90) : south <= 2 * (curve[curve.length - 1][0] - curve[0][0]) - south ? -90 : 90)
      ring = [...curve, [curve[curve.length - 1][0], pole, NaN], [curve[0][0], pole, NaN]]
    } else {
      // The band between two rings: the lower one east, the upper one back west.
      const mean = (curve: P[]) => curve.reduce((s, p) => s + p[1], 0) / curve.length
      const [lower, upper] = mean(curves[0]) <= mean(curves[1]) ? curves : [curves[1], curves[0]]
      ring = [...lower, ...upper.slice().reverse()]
    }
    input.push(orient(ring, true))
    for (const r of plain) for (const k of COPIES) input.push(orient(moved(r.points, k), false))
  } else {
    const outer = plain[0].points, mid = (ring: P[]) => ring.reduce((s, p) => s + p[0], 0) / ring.length, centre = mid(outer)
    plain.forEach((r, h) => {
      // Holes are unwrapped on their own: put each in the turn of its exterior.
      const ring = h ? moved(r.points, Math.round((centre - mid(r.points)) / 360)) : r.points
      for (const k of COPIES) input.push(orient(moved(ring, k), h === 0))
    })
  }
  const parts = clipHalf(clipHalf(input, 180, true), -180, false)
  // Back to the source's longitudes: points on the window's sides are ±180, the others are the source's own.
  const write = (ring: P[]): Position[] => {
    const out: Position[] = []
    for (const p of ring) {
      const x = p[0] === 180 || p[0] === -180 || p[2] !== p[2] ? p[0] : p[2]
      const last = out[out.length - 1]
      if (!last || last[0] !== x || last[1] !== p[1]) out.push([x, p[1]])
    }
    while (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop()
    if (out.length) out.push([out[0][0], out[0][1]])
    return out
  }
  const outers: {ring: Position[]; area: number; holes: Position[][]}[] = [], holes: Position[][] = []
  for (const part of parts) {
    const ring = write(part), a = area(ring.slice(0, -1))
    if (ring.length < 4 || a === 0) continue
    if (a > 0) outers.push({ring, area: a, holes: []}); else holes.push(ring)
  }
  for (const hole of holes) {
    let owner: (typeof outers)[number] | undefined
    // The smallest exterior larger than the hole (#130: an island inside the hole is smaller than it).
    const size = -area(hole.slice(0, -1))
    for (const outer of outers) {
      if (!(outer.area > size) || (owner && outer.area >= owner.area)) continue
      const corners = new Set(outer.ring.map(p => `${p[0]},${p[1]}`))
      const probe = hole.find(p => !corners.has(`${p[0]},${p[1]}`)) ?? hole[0]
      if (inRing(probe, outer.ring)) owner = outer
    }
    owner?.holes.push(hole)
  }
  return outers.map(outer => [outer.ring, ...outer.holes])
}
function inRing(p: Position, ring: readonly Position[]): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit
  }
  return hit
}

/**
 * A polygon or multipolygon of the sphere as polygons of the longitude/latitude plane: cut at the
 * antimeridian and closed along a pole where a ring winds around it (see above). Exteriors of the
 * cut parts run counter-clockwise and their holes clockwise; polygons that need no cut are kept
 * as they are (the same arrays). Returns the input itself when nothing needs a cut.
 */
export function splitAtAntimeridian(geometry: Polygon | MultiPolygon, options: SplitOptions = {}): Polygon | MultiPolygon {
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  let changed = false
  const out: Position[][][] = []
  for (let k = 0; k < polygons.length; k++) {
    const polygon = polygons[k], parts = splitPolygon(polygon, options, k)
    if (parts) {changed = true; out.push(...parts)} else out.push(polygon)
  }
  if (!changed) return geometry
  return out.length === 1 ? {type: 'Polygon', coordinates: out[0]} : {type: 'MultiPolygon', coordinates: out}
}

/** Every region of a layer through `splitAtAntimeridian`; regions that need no cut are the same objects. */
export function splitLayerAtAntimeridian(layer: RegionLayer, options: SplitOptions = {}): RegionLayer {
  return {...layer, regions: layer.regions.map((region): Region => {
    const report = options.onPoleSnap
    const geometry = splitAtAntimeridian(region.geometry, report ? {...options, onPoleSnap: snap => report({...snap, region: region.id})} : options)
    return geometry === region.geometry ? region : {...region, geometry}
  })}
}

/**
 * True for a step from (ax, ay) to (bx, by) that is no boundary on the sphere: one that runs along
 * the antimeridian (both ends at the same 180 or -180) or along a pole (both ends at the same 90
 * or -90 latitude). The `seams` of `createRegionPainter` and `drawRegions`.
 */
export function isSeamStep(ax: number, ay: number, bx: number, by: number): boolean {
  return ax === bx && (ax === 180 || ax === -180) || ay === by && (ay === 90 || ay === -90)
}
/** `isSeamStep` of an edge's two ends: `lock: edge => isSeamEdge(edge.a, edge.b)` keeps the seams straight in `refineRegionLayer`. */
export function isSeamEdge(a: Position, b: Position): boolean {
  return isSeamStep(a[0], a[1], b[0], b[1])
}
