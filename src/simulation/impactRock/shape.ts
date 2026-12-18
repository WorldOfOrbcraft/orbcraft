// Fracture geometry of one free impact fragment, in its own unit frame: the silhouette lies within radius 1 (the
// collision radius), x right, y down, z toward the viewer. Pure and deterministic in (seed, id); no DOM.
//
// A fragment of a sphere is one convex arc of the parent's surface (the skin) plus broken fracture planes. The major
// outline is fixed by the seed; each level of detail splits every segment once more by midpoint displacement keyed
// on the segment's own path, so a finer level refines the coarser silhouette instead of reshaping it. Facets are
// fixed across levels: each major segment fans to one of a few raised ridge points, ridges join by transition
// triangles, and the ridges close a tilted top cut face. Facet normals light the fragment per frame.
import {mulberry32} from '../../core/random'

export const MAX_LEVEL = 4
/** Radius bounds of every outline vertex in units of the collision radius. */
export const RIM_MIN = .52
export const RIM_MAX = 1

export interface RockFacet {
  /** Polygon x, y pairs in the unit frame, closed implicitly. */
  readonly points: Float32Array
  /** Unit normal (x, y, z), z > 0. */
  readonly normal: readonly [number, number, number]
  /** A broken face (cut, hot when fresh); false for faces carrying the parent's surface. */
  readonly fracture: boolean
  /** Stable per-facet tone offset in [-1, 1] for mineral variation. */
  readonly tone: number
  /** Plane offset: the facet's 3D plane is `normal · (x, y, z) = offset` (z is height toward the viewer). */
  readonly offset: number
}

export interface RockShape {
  readonly level: number
  /** Silhouette x, y pairs, clockwise on screen, `majors · 2^level` vertices. */
  readonly outline: Float32Array
  /** 1 where the outline vertex lies on the parent's surface arc. */
  readonly skin: Uint8Array
  /** Index of the first vertex of each major segment in `outline`. */
  readonly majors: Uint16Array
  readonly facets: readonly RockFacet[]
  /** Ridge points x, y, z. */
  readonly ridges: Float32Array
  /** Mean outline radius (fill of the collision disc). */
  readonly meanRadius: number
}

interface Frame {
  n: number
  angle: Float64Array
  radius: Float64Array
  height: Float64Array
  skinFrom: number
  skinCount: number
  ridges: Float64Array
  ridgeAngle: Float64Array
  owner: Int32Array
  tones: Float64Array
}

const TAU = 2 * Math.PI
const mixSeed = (a: number, b: number) => (Math.imul(a ^ (b + 0x9e3779b9), 0x85ebca6b) ^ Math.imul(b, 0xc2b2ae35)) >>> 0

function frame(seed: number, id: number, soft: boolean): Frame {
  const rng = mulberry32(mixSeed(seed >>> 0, id >>> 0))
  const n = 7 + Math.floor(rng() * 3)
  const angle = new Float64Array(n), radius = new Float64Array(n), height = new Float64Array(n)
  const start = rng() * TAU
  for (let i = 0; i < n; i++) angle[i] = start + (i + (rng() - .5) * .55) / n * TAU
  // Four of five fragments keep a piece of the parent's surface: a smooth arc of two or three segments.
  const skinCount = rng() < .8 ? 2 + (rng() < .45 ? 1 : 0) : 0
  const skinFrom = Math.floor(rng() * n)
  const onSkin = (i: number) => skinCount > 0 && ((i - skinFrom + n) % n) <= skinCount
  for (let i = 0; i < n; i++) {
    radius[i] = soft ? .86 + .12 * rng() : onSkin(i) ? .93 + .07 * rng() : .7 + .26 * rng()
    height[i] = onSkin(i) ? .12 + .08 * rng() : .1 * rng()
  }
  // One deep notch where a fracture plane bit into the fragment.
  if (!soft && rng() < .6) {
    const k = Math.floor(rng() * n)
    if (!onSkin(k)) radius[k] = .58 + .1 * rng()
  }
  const k = 3 + (rng() < .5 ? 1 : 0)
  const ridges = new Float64Array(k * 3), ridgeAngle = new Float64Array(k)
  const turn = rng() * TAU
  for (let i = 0; i < k; i++) {
    const a = turn + (i + (rng() - .5) * .4) / k * TAU, d = .2 + .17 * rng()
    ridgeAngle[i] = a
    ridges[i * 3] = Math.cos(a) * d
    ridges[i * 3 + 1] = Math.sin(a) * d
    ridges[i * 3 + 2] = .5 + .35 * rng()
  }
  // Each major segment fans to the ridge point closest in bearing to its midpoint.
  const owner = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    const a0 = angle[i], a1 = angle[(i + 1) % n] + (i + 1 === n ? TAU : 0), mid = (a0 + a1) / 2
    let best = 0, bestGap = Infinity
    for (let r = 0; r < k; r++) {
      const gap = Math.abs(Math.atan2(Math.sin(mid - ridgeAngle[r]), Math.cos(mid - ridgeAngle[r])))
      if (gap < bestGap) { bestGap = gap; best = r }
    }
    owner[i] = best
  }
  const tones = new Float64Array(n + 2 * k + 1)
  for (let i = 0; i < tones.length; i++) tones[i] = rng() * 2 - 1
  return {n, angle, radius, height, skinFrom, skinCount, ridges, ridgeAngle, owner, tones}
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

function newell(pts: readonly number[]): [number, number, number] {
  let x = 0, y = 0, z = 0
  const m = pts.length / 3
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % m
    const ax = pts[i * 3], ay = pts[i * 3 + 1], az = pts[i * 3 + 2]
    const bx = pts[j * 3], by = pts[j * 3 + 1], bz = pts[j * 3 + 2]
    x += (ay - by) * (az + bz); y += (az - bz) * (ax + bx); z += (ax - bx) * (ay + by)
  }
  const l = Math.hypot(x, y, z) || 1
  // Screen y points down, so a clockwise-on-screen polygon gives -z; the face always looks at the viewer.
  const s = z < 0 ? -1 / l : 1 / l
  return [x * s, y * s, z * s]
}

/** Detail level for a fragment drawn `deviceRadius` device pixels across its collision radius. */
export function rockLevel(deviceRadius: number): number {
  return deviceRadius < 7 ? 0 : deviceRadius < 16 ? 1 : deviceRadius < 36 ? 2 : deviceRadius < 90 ? 3 : MAX_LEVEL
}

/** Fracture shape of fragment `id` of a parent with `seed`, at `level` 0..4. `soft` rounds it for gas and plasma. */
export function rockShape(seed: number, id: number, level: number, soft = false): RockShape {
  const L = Math.max(0, Math.min(MAX_LEVEL, Math.floor(level)))
  const F = frame(seed, id, soft), n = F.n, per = 1 << L
  const xs = new Float64Array(n * per), ys = new Float64Array(n * per), skin = new Uint8Array(n * per)
  const rootSeed = mixSeed(seed >>> 0, (id >>> 0) ^ 0x5bd1e995)
  const isSkin = (i: number) => F.skinCount > 0 && ((i - F.skinFrom + n) % n) < F.skinCount
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const ax = Math.cos(F.angle[i]) * F.radius[i], ay = Math.sin(F.angle[i]) * F.radius[i]
    const bx = Math.cos(F.angle[j]) * F.radius[j], by = Math.sin(F.angle[j]) * F.radius[j]
    const base = i * per, skinSeg = isSkin(i)
    xs[base] = ax; ys[base] = ay
    // Recursive midpoint displacement over [lo, hi) of this segment; the key is the segment's binary path.
    const split = (lo: number, hi: number, x0: number, y0: number, x1: number, y1: number, key: number, depth: number) => {
      if (hi - lo < 2) return
      const mid = (lo + hi) >> 1, len = Math.hypot(x1 - x0, y1 - y0)
      const r = mulberry32(mixSeed(rootSeed, i * 4096 + key))
      const nx = (y1 - y0) / (len || 1), ny = -(x1 - x0) / (len || 1)
      // Outward normal: the segment runs clockwise on screen, so (dy, -dx) points away from the centre.
      const along = .5 + (r() - .5) * (skinSeg ? .1 : .34)
      const jag = soft ? (r() - .5) * .12 : skinSeg ? .045 + (r() - .5) * .05 : (r() - .5) * (depth === 0 ? .42 : .5)
      let mx = x0 + (x1 - x0) * along + nx * jag * len, my = y0 + (y1 - y0) * along + ny * jag * len
      const d = Math.hypot(mx, my) || 1
      const c = Math.max(RIM_MIN, Math.min(RIM_MAX, d)) / d
      mx *= c; my *= c
      xs[base + mid] = mx; ys[base + mid] = my
      split(lo, mid, x0, y0, mx, my, key * 2, depth + 1)
      split(mid, hi, mx, my, x1, y1, key * 2 + 1, depth + 1)
    }
    split(0, per, ax, ay, bx, by, 1, 0)
  }
  for (let i = 0; i < n; i++) if (isSkin(i)) for (let k = 0; k <= per; k++) skin[(i * per + k) % (n * per)] = 1
  const outline = new Float32Array(n * per * 2)
  let mean = 0
  for (let v = 0; v < n * per; v++) {
    outline[v * 2] = xs[v]; outline[v * 2 + 1] = ys[v]
    mean += Math.hypot(xs[v], ys[v])
  }
  const majors = new Uint16Array(n)
  for (let i = 0; i < n; i++) majors[i] = i * per
  const facets: RockFacet[] = []
  const R = F.ridges, k = F.ridgeAngle.length
  const major3 = (i: number) => [Math.cos(F.angle[i]) * F.radius[i], Math.sin(F.angle[i]) * F.radius[i], F.height[i]]
  // Interior creases are jagged too: each edge between two facet corners (a major vertex or a ridge point) is one
  // shared midpoint-displaced polyline, generated once from its lower to its higher corner id.
  const creaseDepth = Math.min(L, 3)
  const corner = (c: number): [number, number] => c >= 1000 ? [R[(c - 1000) * 3], R[(c - 1000) * 3 + 1]] : [xs[c * per], ys[c * per]]
  const creases = new Map<number, number[]>()
  const edge = (from: number, to: number): number[] => {
    const lo = Math.min(from, to), hi = Math.max(from, to), key = lo * 4096 + hi
    let pts = creases.get(key)
    if (!pts) {
      const [x0, y0] = corner(lo), [x1, y1] = corner(hi)
      const r = mulberry32(mixSeed(rootSeed ^ 0x27d4eb2f, key))
      let line = [x0, y0, x1, y1]
      for (let d = 0, amp = soft ? .04 : .13; d < creaseDepth; d++, amp *= .55) {
        const next: number[] = []
        for (let q = 0; q < line.length - 2; q += 2) {
          const ax = line[q], ay = line[q + 1], bx = line[q + 2], by = line[q + 3], len = Math.hypot(bx - ax, by - ay) || 1
          const off = (r() - .5) * 2 * amp * len
          next.push(ax, ay, (ax + bx) / 2 + (by - ay) / len * off, (ay + by) / 2 - (bx - ax) / len * off)
        }
        next.push(line[line.length - 2], line[line.length - 1])
        line = next
      }
      creases.set(key, pts = line)
    }
    if (from === lo) return pts
    const rev: number[] = []
    for (let q = pts.length - 2; q >= 0; q -= 2) rev.push(pts[q], pts[q + 1])
    return rev
  }
  // Appends an edge without its first point, and without its last when that closes the polygon.
  const push = (out: number[], line: number[], closing = false) => { for (let q = 2; q < line.length - (closing ? 2 : 0); q++) out.push(line[q]) }
  for (let i = 0; i < n; i++) {
    const o = F.owner[i], j = (i + 1) % n
    const pts: number[] = []
    for (let v = 0; v <= per; v++) {
      const idx = (i * per + v) % (n * per)
      pts.push(xs[idx], ys[idx])
    }
    push(pts, edge(j, 1000 + o)); push(pts, edge(1000 + o, i), true)
    const normal = newell([...major3(i), ...major3(j), R[o * 3], R[o * 3 + 1], R[o * 3 + 2]])
    facets.push({points: Float32Array.from(pts), normal, fracture: !isSkin(i), tone: F.tones[i], offset: dot(normal, major3(i))})
    // Transition where the owner changes: the shared major vertex fans to both ridge points.
    const next = F.owner[j]
    if (next !== o) {
      const tri = [R[o * 3], R[o * 3 + 1]]
      push(tri, edge(1000 + o, j)); push(tri, edge(j, 1000 + next)); push(tri, edge(1000 + next, 1000 + o), true)
      const tn = newell([R[o * 3], R[o * 3 + 1], R[o * 3 + 2], ...major3(j), R[next * 3], R[next * 3 + 1], R[next * 3 + 2]])
      facets.push({points: Float32Array.from(tri), normal: tn, fracture: true, tone: F.tones[n + facets.length % (2 * k)], offset: dot(tn, major3(j))})
    }
  }
  // Ridge points the walk never reached still bound the top face, so the facets tile the silhouette.
  const top: number[] = [], top3: number[] = []
  const order = Array.from({length: k}, (_, r) => r).sort((a, b) => F.ridgeAngle[a] - F.ridgeAngle[b])
  order.forEach((r, q) => {
    const line = edge(1000 + r, 1000 + order[(q + 1) % k])
    for (let m = 0; m < line.length - 2; m++) top.push(line[m])
    top3.push(R[r * 3], R[r * 3 + 1], R[r * 3 + 2])
  })
  const topNormal = newell(top3)
  facets.push({points: Float32Array.from(top), normal: topNormal, fracture: true, tone: F.tones[F.tones.length - 1],
    offset: dot(topNormal, [top3[0], top3[1], top3[2]])})
  return {level: L, outline, skin, majors, facets, ridges: Float32Array.from(R), meanRadius: mean / (n * per)}
}
