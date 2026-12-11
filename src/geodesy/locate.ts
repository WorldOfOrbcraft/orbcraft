import type {LonLat} from '../core/types'

/**
 * Places from words (#100, `/geodesy/locate`): positions on a sphere that break a set of stated
 * distances, bearings and bounds least, as a weighted least-squares fit, with what is left over
 * for every statement. "Thark lies 1,200 miles north-west of Helium", "Kaol is in the far
 * north", "the two cities are as far apart as these two": each becomes a constraint with a
 * standard deviation (how loosely the text says it), points the text pins become `fixed`, and the
 * fit finds the rest. A statement the others contradict shows as a large residual.
 *
 * - Positions are [lon, lat] degrees on a sphere of `radius` metres (east and north positive).
 * - The fit is Levenberg–Marquardt on the sphere itself (each point moves in its own tangent
 *   plane), from several starts: the positions `initial` gives, positions chained from fixed
 *   points by a distance and a bearing, and seeded random ones. The best is kept; the same input
 *   gives the same result.
 * - `robust` (a number of standard deviations) weighs a statement that misses by more than that
 *   less (Huber), so one contradiction does not drag everything; residuals are still reported
 *   in full. Without it the fit is plain least squares.
 * - Nothing here knows of any planet: the radius is the caller's.
 */
export type LocateConstraint = (
  /** Great-circle distance between two points, metres. */
  | {kind: 'distance'; from: string; to: string; metres: number}
  /** Initial great-circle bearing from `from` to `to`, degrees clockwise from north. */
  | {kind: 'bearing'; from: string; to: string; degrees: number}
  /** Longitude of `to` east of that of `from`, degrees (wrapping: 350 is 10 west). */
  | {kind: 'longitude-difference'; from: string; to: string; degrees: number}
  /** The distance from `from` to `to` equals that from `as[0]` to `as[1]`; sd in metres. */
  | {kind: 'same-distance'; from: string; to: string; as: readonly [string, string]}
  /** A point near a position (a prior, a rough map); sd in metres. */
  | {kind: 'position'; at: string; position: LonLat}
  /** Latitude within [min, max] degrees (either may be left out); sd in degrees. */
  | {kind: 'latitude'; at: string; min?: number; max?: number}
  /** Longitude within [min, max] degrees, going east from min to max (wrapping); sd in degrees. */
  | {kind: 'longitude'; at: string; min: number; max: number}
) & {
  /** Standard deviation: metres for distances and positions, degrees for bearings and bounds. */
  sd: number
  /** Your name for the statement (a citation), carried into its residual. */
  id?: string
  /** Extra weight (default 1): the misfit is counted `weight` times. */
  weight?: number
}
export interface LocateOptions {
  /** Sphere radius, metres. */
  radius: number
  /** Points that do not move. */
  fixed?: Readonly<Record<string, LonLat>>
  /** A first guess for some free points; others start from fixed points or at random. */
  initial?: Readonly<Record<string, LonLat>>
  /** Random starts besides the guided ones. Default 24. */
  starts?: number
  /** Seed of the random starts. Default 1. */
  seed?: number
  /** Huber threshold in standard deviations; default none (plain least squares). */
  robust?: number
  /** Starts that place the points one at a time (see above). Default 8. */
  sequentialStarts?: number
  /** Most iterations per start. Default 200. */
  maxIterations?: number
}
export interface LocateResidual {
  /** Index of the constraint in the input. */
  index: number
  id?: string
  kind: LocateConstraint['kind']
  /** What was asked (metres or degrees; for a bound, the nearest edge of the range, or the value inside it). */
  target: number
  /** What the fit gives. */
  value: number
  /** value − target, signed (bearings wrapped to ±180°; for `position` the distance, never negative). */
  miss: number
  /** miss / sd. */
  z: number
}
export interface LocateResult {
  positions: Record<string, LonLat>
  /** One per constraint, in input order. */
  residuals: LocateResidual[]
  /** Points the fit moved, sorted. */
  free: string[]
  /** Weighted sum of squared z (as minimised, with `robust` applied). */
  cost: number
  /** Root mean square z over all constraints. */
  rms: number
  /**
   * One-standard-deviation uncertainty of each free point along east and north, metres, from the
   * curvature of the fit (absent where the statements do not pin the point down).
   */
  sigma: Record<string, {east: number; north: number}>
  converged: boolean
  /** Number of starts tried. */
  starts: number
}

type V3 = [number, number, number]
const RAD = Math.PI / 180
const toV = (p: LonLat): V3 => {
  const l = p[0] * RAD, f = p[1] * RAD, c = Math.cos(f)
  return [c * Math.cos(l), c * Math.sin(l), Math.sin(f)]
}
const toLL = (v: V3): LonLat => [Math.atan2(v[1], v[0]) / RAD, Math.atan2(v[2], Math.hypot(v[0], v[1])) / RAD]
const wrap = (d: number) => {const w = ((d + 180) % 360 + 360) % 360 - 180; return w === -180 && d > 0 ? 180 : w}
function angle(a: V3, b: V3): number {
  const cx = a[1] * b[2] - a[2] * b[1], cy = a[2] * b[0] - a[0] * b[2], cz = a[0] * b[1] - a[1] * b[0]
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
}
/** East and north unit vectors at a point (a fixed choice at the poles). */
function basis(v: V3): [V3, V3] {
  const h = Math.hypot(v[0], v[1])
  const east: V3 = h > 1e-12 ? [-v[1] / h, v[0] / h, 0] : [0, 1, 0]
  const north: V3 = [v[1] * east[2] - v[2] * east[1], v[2] * east[0] - v[0] * east[2], v[0] * east[1] - v[1] * east[0]]
  return [east, north]
}
function bearing(a: V3, b: V3): number {
  const [east, north] = basis(a)
  return (Math.atan2(b[0] * east[0] + b[1] * east[1] + b[2] * east[2], b[0] * north[0] + b[1] * north[1] + b[2] * north[2]) / RAD + 360) % 360
}
function move(v: V3, de: number, dn: number): V3 {
  const [e, n] = basis(v)
  const x = v[0] + de * e[0] + dn * n[0], y = v[1] + de * e[1] + dn * n[1], z = v[2] + de * e[2] + dn * n[2], r = Math.hypot(x, y, z)
  return [x / r, y / r, z / r]
}
function destination(a: V3, bearingDeg: number, c: number): V3 {
  const [e, n] = basis(a), t = bearingDeg * RAD, dir: V3 = [e[0] * Math.sin(t) + n[0] * Math.cos(t), e[1] * Math.sin(t) + n[1] * Math.cos(t), e[2] * Math.sin(t) + n[2] * Math.cos(t)]
  return [a[0] * Math.cos(c) + dir[0] * Math.sin(c), a[1] * Math.cos(c) + dir[1] * Math.sin(c), a[2] * Math.cos(c) + dir[2] * Math.sin(c)]
}
function mulberry(seed: number) {
  let s = seed >>> 0
  return () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
}
/** Solves (A + λ diag A) x = b in place by Gaussian elimination with partial pivoting; null when singular. */
function solve(A: Float64Array, b: Float64Array, n: number): Float64Array | null {
  const M = Float64Array.from(A), x = Float64Array.from(b)
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * n + c]) > Math.abs(M[p * n + c])) p = r
    if (!(Math.abs(M[p * n + c]) > 1e-300)) return null
    if (p !== c) {for (let k = 0; k < n; k++) {const t = M[c * n + k]; M[c * n + k] = M[p * n + k]; M[p * n + k] = t} const t = x[c]; x[c] = x[p]; x[p] = t}
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c] / M[c * n + c]
      if (f === 0) continue
      for (let k = c; k < n; k++) M[r * n + k] -= f * M[c * n + k]
      x[r] -= f * x[c]
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let s = x[c]
    for (let k = c + 1; k < n; k++) s -= M[c * n + k] * x[k]
    x[c] = s / M[c * n + c]
  }
  return x
}

/** Fits the free points to the constraints; see above. */
export function locateOnSphere(constraints: readonly LocateConstraint[], options: LocateOptions): LocateResult {
  const R = options.radius
  if (!(R > 0)) throw new RangeError('locateOnSphere: radius must be positive')
  const fixed = options.fixed ?? {}
  const names = new Set<string>()
  const pointsOf = (c: LocateConstraint): string[] => c.kind === 'distance' || c.kind === 'bearing' || c.kind === 'longitude-difference' ? [c.from, c.to] : c.kind === 'same-distance' ? [c.from, c.to, c.as[0], c.as[1]] : [c.at]
  constraints.forEach((c, i) => {
    if (!(c.sd > 0)) throw new RangeError(`locateOnSphere: constraint ${c.id ?? i} needs a positive sd`)
    for (const p of pointsOf(c)) names.add(p)
  })
  const free = [...names].filter(n => !(n in fixed)).sort()
  const slot = new Map(free.map((n, i) => [n, i]))
  const fixedV = new Map(Object.entries(fixed).map(([k, p]) => [k, toV(p)]))
  const k = options.robust
  const lonRange = (c: Extract<LocateConstraint, {kind: 'longitude'}>) => ((c.max - c.min) % 360 + 360) % 360

  /** Signed z of each constraint of a list (two for `position`), as residual entries. */
  const rowsOf = (list: readonly LocateConstraint[]) => list.reduce((s, c) => s + (c.kind === 'position' ? 2 : 1), 0)
  const evaluate = (list: readonly LocateConstraint[], at: (name: string) => V3, out: Float64Array) => {
    let r = 0
    for (const c of list) {
      const w = Math.sqrt(c.weight ?? 1)
      switch (c.kind) {
        case 'distance': out[r++] = w * (R * angle(at(c.from), at(c.to)) - c.metres) / c.sd; break
        case 'bearing': out[r++] = w * wrap(bearing(at(c.from), at(c.to)) - c.degrees) / c.sd; break
        case 'same-distance': out[r++] = w * R * (angle(at(c.from), at(c.to)) - angle(at(c.as[0]), at(c.as[1]))) / c.sd; break
        case 'longitude-difference': out[r++] = w * wrap(toLL(at(c.to))[0] - toLL(at(c.from))[0] - c.degrees) / c.sd; break
        case 'position': {
          const t = toV(c.position), p = at(c.at), [e, n] = basis(t)
          // Offsets in the tangent plane of the position, metres (smooth through zero).
          out[r++] = w * R * (p[0] * e[0] + p[1] * e[1] + p[2] * e[2]) / c.sd
          out[r++] = w * R * (p[0] * n[0] + p[1] * n[1] + p[2] * n[2]) / c.sd
          break
        }
        case 'latitude': {
          const lat = toLL(at(c.at))[1]
          out[r++] = w * (c.min !== undefined && lat < c.min ? lat - c.min : c.max !== undefined && lat > c.max ? lat - c.max : 0) / c.sd
          break
        }
        case 'longitude': {
          const lon = toLL(at(c.at))[0], east = ((lon - c.min) % 360 + 360) % 360, span = lonRange(c)
          // Inside when east of min by at most the span; otherwise the nearer edge.
          out[r++] = w * (east <= span ? 0 : east - span <= 360 - east ? east - span : -(360 - east)) / c.sd
          break
        }
      }
    }
  }
  const weights = (z: Float64Array) => {
    const out = new Float64Array(z.length).fill(1)
    if (k !== undefined) for (let i = 0; i < z.length; i++) if (Math.abs(z[i]) > k) out[i] = k / Math.abs(z[i])
    return out
  }
  const costOf = (z: Float64Array) => {
    let s = 0
    for (let i = 0; i < z.length; i++) {const a = Math.abs(z[i]); s += k === undefined || a <= k ? a * a : 2 * k * a - k * k}
    return s
  }

  /** Levenberg–Marquardt over the points `names` (the rest read from `known`) for the constraints `list`. */
  const fit = (list: readonly LocateConstraint[], names: readonly string[], start: readonly V3[], known: ReadonlyMap<string, V3>, iterationsMax: number) => {
    const index = new Map(names.map((name, i) => [name, i]))
    let pos = start.slice()
    const at = (name: string) => {const i = index.get(name); return i === undefined ? known.get(name)! : pos[i]}
    const rows = rowsOf(list), n = names.length * 2
    const z = new Float64Array(rows)
    evaluate(list, at, z)
    let cost = costOf(z), lambda = 1e-3, converged = false
    const J = new Float64Array(rows * n), zh = new Float64Array(rows), trial = new Float64Array(rows)
    const h = 1e-7
    for (let iteration = 0; iteration < iterationsMax && n; iteration++) {
      const w = weights(z)
      for (let j = 0; j < n; j++) {
        const p = j >> 1, saved = pos[p]
        pos[p] = move(saved, (j & 1) === 0 ? h : 0, (j & 1) === 1 ? h : 0)
        evaluate(list, at, zh)
        pos[p] = saved
        for (let r = 0; r < rows; r++) J[r * n + j] = (zh[r] - z[r]) / h
      }
      const A = new Float64Array(n * n), g = new Float64Array(n)
      for (let r = 0; r < rows; r++) {
        const wr = w[r]
        for (let a = 0; a < n; a++) {
          const ja = J[r * n + a]
          if (ja === 0) continue
          g[a] -= wr * ja * z[r]
          for (let b = a; b < n; b++) A[a * n + b] += wr * ja * J[r * n + b]
        }
      }
      for (let a = 0; a < n; a++) for (let b = 0; b < a; b++) A[a * n + b] = A[b * n + a]
      let improved = false
      for (let tries = 0; tries < 12; tries++) {
        const D = Float64Array.from(A)
        for (let a = 0; a < n; a++) D[a * n + a] += lambda * (A[a * n + a] || 1)
        const step = solve(D, g, n)
        if (!step) {lambda *= 10; continue}
        const old = pos
        pos = pos.map((v, i) => move(v, step[2 * i], step[2 * i + 1]))
        evaluate(list, at, trial)
        const c = costOf(trial)
        if (c <= cost) {
          const drop = cost - c
          z.set(trial); cost = c; lambda = Math.max(lambda / 10, 1e-12); improved = true
          let size = 0
          for (let a = 0; a < n; a++) size = Math.max(size, Math.abs(step[a]))
          if (drop <= 1e-12 * (1 + cost) || size < 1e-12) converged = true
          break
        }
        pos = old; lambda *= 10
      }
      if (!improved) converged = true
      if (converged) break
    }
    return {pos, cost, converged, J, z, rows}
  }

  // Starts: the caller's guess with positions chained from known points; points placed one at a time, each where
  // it best fits the statements that tie it to points already placed (a search over a lattice of the sphere,
  // turned at random for each start); random positions.
  const random = mulberry(options.seed ?? 1)
  const randomPoint = (): V3 => {const z = random() * 2 - 1, t = random() * 2 * Math.PI, s = Math.sqrt(1 - z * z); return [s * Math.cos(t), s * Math.sin(t), z]}
  const guided = (): V3[] => {
    const known = new Map<string, V3>(fixedV)
    for (const [name, p] of Object.entries(options.initial ?? {})) if (slot.has(name)) known.set(name, toV(p))
    for (const c of constraints) if (c.kind === 'position' && slot.has(c.at) && !known.has(c.at)) known.set(c.at, toV(c.position))
    // A distance and a bearing between the same two points place one from the other.
    for (let grew = true; grew;) {
      grew = false
      for (const d of constraints) if (d.kind === 'distance') for (const b of constraints) {
        if (b.kind !== 'bearing' || !((b.from === d.from && b.to === d.to) || (b.from === d.to && b.to === d.from))) continue
        if (known.has(b.from) && !known.has(b.to)) known.set(b.to, destination(known.get(b.from)!, b.degrees, d.metres / R))
        else if (known.has(b.to) && !known.has(b.from)) known.set(b.from, destination(known.get(b.to)!, b.degrees + 180, d.metres / R))
        else continue
        grew = true
      }
    }
    return free.map(name => known.get(name) ?? randomPoint())
  }
  const LATTICE = 1200, golden = Math.PI * (3 - Math.sqrt(5))
  const lattice: V3[] = []
  for (let i = 0; i < LATTICE; i++) {const z = 1 - (2 * i + 1) / LATTICE, s = Math.sqrt(1 - z * z), t = i * golden; lattice.push([s * Math.cos(t), s * Math.sin(t), z])}
  const sequential = (): V3[] => {
    // A random rotation of the lattice (a random unit quaternion).
    const u1 = random(), u2 = random() * 2 * Math.PI, u3 = random() * 2 * Math.PI
    const qa = Math.sqrt(1 - u1) * Math.sin(u2), qb = Math.sqrt(1 - u1) * Math.cos(u2), qc = Math.sqrt(u1) * Math.sin(u3), qd = Math.sqrt(u1) * Math.cos(u3)
    const turn = (v: V3): V3 => {
      const [x, y, z] = v, w = qd
      const tx = 2 * (qb * z - qc * y), ty = 2 * (qc * x - qa * z), tz = 2 * (qa * y - qb * x)
      return [x + w * tx + (qb * tz - qc * ty), y + w * ty + (qc * tx - qa * tz), z + w * tz + (qa * ty - qb * tx)]
    }
    const placed = new Map<string, V3>(fixedV), order: string[] = []
    const pending = new Set(free)
    const ready = (c: LocateConstraint, name: string) => {const pts = pointsOf(c); return pts.includes(name) && pts.every(p => p === name || placed.has(p))}
    while (pending.size) {
      let pick = '', links = -1
      for (const name of pending) {
        let count = 0
        for (const c of constraints) if (ready(c, name)) count++
        if (count > links) {links = count; pick = name}
      }
      const list = constraints.filter(c => ready(c, pick))
      const z = new Float64Array(rowsOf(list))
      let best = lattice[0], bestCost = Infinity
      for (const point of lattice) {
        const candidate = turn(point)
        evaluate(list, name => name === pick ? candidate : placed.get(name)!, z)
        const c = costOf(z)
        if (c < bestCost) {bestCost = c; best = candidate}
      }
      placed.set(pick, best); order.push(pick); pending.delete(pick)
      // Settle what is placed so far against every statement among placed points.
      const among = constraints.filter(c => pointsOf(c).every(p => placed.has(p)))
      const settled = fit(among, order, order.map(name => placed.get(name)!), placed, 30)
      order.forEach((name, i) => placed.set(name, settled.pos[i]))
    }
    return free.map(name => placed.get(name)!)
  }
  const starts: V3[][] = [guided()]
  if (free.length) {
    for (let s = 0; s < (options.sequentialStarts ?? 8); s++) starts.push(sequential())
    for (let s = 0; s < (options.starts ?? 24); s++) starts.push(free.map(() => randomPoint()))
  }
  let best: ReturnType<typeof fit> | undefined
  for (const start of starts) {
    const result = fit(constraints, free, start, fixedV, options.maxIterations ?? 200)
    if (!best || result.cost < best.cost - 1e-12 * (1 + best.cost)) best = result
  }
  const n = free.length * 2

  const positions: Record<string, LonLat> = {}
  for (const [name, p] of Object.entries(fixed)) positions[name] = [p[0], p[1]]
  free.forEach((name, i) => {positions[name] = toLL(best!.pos[i])})
  const at = (name: string) => {const i = slot.get(name); return i === undefined ? fixedV.get(name)! : best!.pos[i]}
  const residuals: LocateResidual[] = constraints.map((c, index) => {
    let target: number, value: number, miss: number
    switch (c.kind) {
      case 'distance': value = R * angle(at(c.from), at(c.to)); target = c.metres; miss = value - target; break
      case 'bearing': value = bearing(at(c.from), at(c.to)); target = c.degrees; miss = wrap(value - target); break
      case 'same-distance': value = R * angle(at(c.from), at(c.to)); target = R * angle(at(c.as[0]), at(c.as[1])); miss = value - target; break
      case 'longitude-difference': value = ((toLL(at(c.to))[0] - toLL(at(c.from))[0]) % 360 + 360) % 360; target = c.degrees; miss = wrap(value - target); break
      case 'position': value = R * angle(at(c.at), toV(c.position)); target = 0; miss = value; break
      case 'latitude': value = toLL(at(c.at))[1]; target = Math.min(Math.max(value, c.min ?? -90), c.max ?? 90); miss = value - target; break
      case 'longitude': {
        value = toLL(at(c.at))[0]
        const east = ((value - c.min) % 360 + 360) % 360, span = lonRange(c)
        miss = east <= span ? 0 : east - span <= 360 - east ? east - span : -(360 - east)
        target = wrap(value - miss)
        break
      }
    }
    const out: LocateResidual = {index, kind: c.kind, target, value, miss, z: miss / c.sd}
    if (c.id !== undefined) out.id = c.id
    return out
  })
  let sum = 0
  for (const r of residuals) sum += r.z * r.z
  const sigma: Record<string, {east: number; north: number}> = {}
  if (n) {
    // Covariance of the tangent steps: the inverse of the normal matrix at the solution, column by column.
    const {J, z, rows} = best!, w = weights(z), normal = new Float64Array(n * n)
    for (let r = 0; r < rows; r++) for (let a = 0; a < n; a++) {const ja = w[r] * J[r * n + a]; if (ja) for (let b = 0; b < n; b++) normal[a * n + b] += ja * J[r * n + b]}
    for (let i = 0; i < free.length; i++) {
      const e = new Float64Array(n), m = new Float64Array(n)
      e[2 * i] = 1; m[2 * i + 1] = 1
      const ce = solve(normal, e, n), cn = solve(normal, m, n)
      if (ce && cn && ce[2 * i] > 0 && cn[2 * i + 1] > 0 && Number.isFinite(ce[2 * i]) && Number.isFinite(cn[2 * i + 1])) {
        sigma[free[i]] = {east: R * Math.sqrt(ce[2 * i]), north: R * Math.sqrt(cn[2 * i + 1])}
      }
    }
  }
  return {positions, residuals, free, cost: best!.cost, rms: residuals.length ? Math.sqrt(sum / residuals.length) : 0, sigma, converged: best!.converged, starts: starts.length}
}
