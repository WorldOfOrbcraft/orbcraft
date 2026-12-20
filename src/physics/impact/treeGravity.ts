/** Barnes–Hut gravity for `HydroState`, in SI. The octree, its walk and its error bound are the ones of
 * `physics/gravityTree` (one implementation of the build and of the dual walk); this file adds what that module has
 * no use for: the hydro state's softened pair law, quadrupole cells, potentials, tidal tensors, a direct reference,
 * error-driven opening angles, conservation diagnostics and a gravity-only leapfrog.
 *
 * Pair law, the one of `stepHydro`'s optional O(N²) pass: the potential of a particle of mass m at distance r is
 * -G m / sqrt(r² + ε²), ε = h/2 (Plummer), so a = -G m D / (|D|² + ε²)^(3/2) with D from the source. Nothing here reads
 * pressure, energy or material: gravity only. Inputs are never modified. */
import {buildGravityTree, mutualAccelerations, treeWork, type GravityTree} from '../gravityTree'
import type {HydroState} from './hydro'
import type {ImpactVector} from './offline'

/** ε / h of `stepHydro`'s gravity pass. */
export const SOFTENING_PER_H = 0.5
const DEFAULT_THETA = 0.5, DEFAULT_LEAF = 8
/** Deepest chain of the shared octree (40) times the seven siblings a depth-first walk keeps, with slack. */
const STACK = 8 * 41 + 8

const positive = (v: number) => v > 0 && Number.isFinite(v)
const finite3 = (v: ArrayLike<number>) => v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

// ---------------------------------------------------------------- 1. bodies

/** Particles of a state as structure-of-arrays, in state order. `r` (radii of the contact floor) is all zero: a
 * softened fluid particle has no contact radius. */
export interface TreeBodies {
  count: number
  x: Float64Array, y: Float64Array, z: Float64Array, m: Float64Array, r: Float64Array
  /** G, from `state.gravity` (m³ kg⁻¹ s⁻²). Zero disables gravity. */
  gravity: number
  hM: number
  /** ε = h/2, metres. */
  softeningM: number
  massKg: number
}

/** Copies a state's particles into arrays. Throws RangeError for h <= 0, negative or non-finite G, no particles, or a
 * non-positive mass or non-finite position. */
export function treeBodies(state: HydroState): TreeBodies {
  const p = state.particles, n = p.length
  if (!positive(state.hM) || !Number.isFinite(state.gravity) || state.gravity < 0 || !n) throw RangeError('Invalid gravity state')
  const x = new Float64Array(n), y = new Float64Array(n), z = new Float64Array(n), m = new Float64Array(n)
  let massKg = 0
  for (let i = 0; i < n; i++) {
    const q = p[i]
    if (!positive(q.massKg) || !finite3(q.positionM)) throw RangeError('Invalid gravity particle')
    x[i] = q.positionM[0]; y[i] = q.positionM[1]; z[i] = q.positionM[2]; m[i] = q.massKg
    massKg += q.massKg
  }
  return {count: n, x, y, z, m, r: new Float64Array(n), gravity: state.gravity, hM: state.hM,
    softeningM: SOFTENING_PER_H * state.hM, massKg}
}

// ---------------------------------------------------------------- 2. tree

export interface TreeBuildOptions {
  /** Opening angle: a cell of side l is a point (or a quadrupole) beyond l / theta + the offset of its centre of mass.
   * 0 opens every cell (exact). Default 0.5. */
  theta?: number
  /** Bodies a leaf holds, integer >= 1. Default 8. */
  leafSize?: number
}
export interface TreeGravityOptions extends TreeBuildOptions {
  /** 1: monopole cells. 2: monopole plus the second moment about the centre of mass. Default 2 for `probe`. */
  order?: 1 | 2
  /** `probe`: one walk per particle (any order, tidal, potential). `dual`: the cell-pair walk of physics/gravityTree,
   * monopole only, forces equal and opposite per accepted pair when `symmetric`. Default `probe`. */
  method?: 'probe' | 'dual'
  /** `dual` only: first-order cell pairs that conserve momentum. */
  symmetric?: boolean
}

/** Per node: mass moments about the centre of mass. `quad` holds Σ m s sᵀ as xx, xy, xz, yy, yz, zz (not traceless:
 * a softened kernel is not harmonic, so the trace matters); `b3` is Σ m |s|³, the third-order error scale. */
export interface TreeMoments {quad: Float64Array, b3: Float64Array}

export interface HydroTree {
  bodies: TreeBodies
  tree: GravityTree
  moments: TreeMoments
  theta: number
  leafSize: number
}

function checkBuild(o: TreeBuildOptions) {
  const theta = o.theta ?? DEFAULT_THETA, leafSize = o.leafSize ?? DEFAULT_LEAF
  if (!(theta >= 0) || !Number.isFinite(theta) || !Number.isInteger(leafSize) || leafSize < 1) throw RangeError('Invalid tree options')
  return {theta, leafSize}
}

/** Builds the octree of a state (stable octant order, so the result is a pure function of the state and the options). */
export function buildHydroTree(state: HydroState, options: TreeBuildOptions = {}): HydroTree {
  const {theta, leafSize} = checkBuild(options)
  const bodies = treeBodies(state)
  const slots = Int32Array.from({length: bodies.count}, (_, i) => i)
  const tree = buildGravityTree(bodies.x, bodies.y, bodies.z, bodies.m, bodies.r, slots, theta, leafSize)
  return {bodies, tree, moments: nodeMoments(bodies, tree), theta, leafSize}
}

export interface TreeStructure {
  nodes: number, leaves: number, depth: number, largestLeaf: number, rootSideM: number
  /** Mass of the root over the sum of the particle masses, minus one. */
  rootMassError: number
  /** Root centre of mass and its distance from the direct mass-weighted mean, metres. */
  centreM: ImpactVector, centreErrorM: number
  /** perm lists every particle exactly once, and every leaf covers its own contiguous slice. */
  partition: boolean
}

/** Shape and consistency of a built tree. */
export function treeStructure(h: HydroTree): TreeStructure {
  const {tree: t, bodies: b} = h, {leaf, first, count, from, size} = t
  const depth = new Int32Array(t.nodes)
  let leaves = 0, deepest = 0, largest = 0, covered = 0, ok = size[0] === b.count
  for (let n = 0; n < t.nodes; n++) {
    if (leaf[n]) {
      leaves++; largest = Math.max(largest, size[n]); covered += size[n]
      deepest = Math.max(deepest, depth[n])
      continue
    }
    let sum = 0
    for (let c = first[n]; c < first[n] + count[n]; c++) {
      depth[c] = depth[n] + 1; sum += size[c]
      if (from[c] < from[n] || from[c] + size[c] > from[n] + size[n]) ok = false
    }
    if (sum !== size[n]) ok = false
  }
  const seen = new Uint8Array(b.count)
  for (let c = 0; c < b.count; c++) seen[t.perm[c]]++
  for (let i = 0; i < b.count; i++) if (seen[i] !== 1) ok = false
  let sx = 0, sy = 0, sz = 0
  for (let i = 0; i < b.count; i++) {sx += b.m[i] * b.x[i]; sy += b.m[i] * b.y[i]; sz += b.m[i] * b.z[i]}
  const gx = sx / b.massKg, gy = sy / b.massKg, gz = sz / b.massKg
  return {nodes: t.nodes, leaves, depth: deepest, largestLeaf: largest, rootSideM: t.side[0],
    rootMassError: t.mass[0] / b.massKg - 1, centreM: [t.cx[0], t.cy[0], t.cz[0]],
    centreErrorM: Math.hypot(t.cx[0] - gx, t.cy[0] - gy, t.cz[0] - gz), partition: ok && covered === b.count}
}

// ---------------------------------------------------------------- 3. multipoles

function nodeMoments(b: TreeBodies, t: GravityTree): TreeMoments {
  const quad = new Float64Array(6 * t.nodes), b3 = new Float64Array(t.nodes)
  for (let n = 0; n < t.nodes; n++) {
    const gx = t.cx[n], gy = t.cy[n], gz = t.cz[n], o = 6 * n
    let cube = 0
    for (let c = t.from[n]; c < t.from[n] + t.size[n]; c++) {
      const i = t.perm[c], m = b.m[i], sx = b.x[i] - gx, sy = b.y[i] - gy, sz = b.z[i] - gz, s2 = sx * sx + sy * sy + sz * sz
      quad[o] += m * sx * sx; quad[o + 1] += m * sx * sy; quad[o + 2] += m * sx * sz
      quad[o + 3] += m * sy * sy; quad[o + 4] += m * sy * sz; quad[o + 5] += m * sz * sz
      cube += m * s2 * Math.sqrt(s2)
    }
    b3[n] = cube
  }
  return {quad, b3}
}

export interface CellMoments {
  massKg: number
  centreM: ImpactVector
  /** Σ m s sᵀ about the centre of mass, [xx, xy, xz, yy, yz, zz], kg m². */
  secondMoment: number[]
  /** Σ m (3 s sᵀ − |s|² I), the traceless quadrupole of Newtonian theory, kg m². */
  tracelessQuadrupole: number[]
  /** Σ m |s|² (kg m²), Σ m |s|³ (kg m³) and the largest |s| (m): the scales of the error bounds. */
  b2: number, b3: number, extentM: number
  bodies: number, leaf: boolean
}

/** Moments of one node (0 is the root). */
export function cellMoments(h: HydroTree, node: number): CellMoments {
  const t = h.tree
  if (!Number.isInteger(node) || node < 0 || node >= t.nodes) throw RangeError('No such node')
  const q = Array.from(h.moments.quad.subarray(6 * node, 6 * node + 6)), tr = q[0] + q[3] + q[5]
  return {massKg: t.mass[node], centreM: [t.cx[node], t.cy[node], t.cz[node]], secondMoment: q,
    tracelessQuadrupole: [3 * q[0] - tr, 3 * q[1], 3 * q[2], 3 * q[3] - tr, 3 * q[4], 3 * q[5] - tr],
    b2: t.b2[node], b3: h.moments.b3[node], extentM: t.bmax[node], bodies: t.size[node], leaf: t.leaf[node] === 1}
}

// ---------------------------------------------------------------- 4–6. one probe walk: acceleration, potential, tidal

/** Field of the particles at one point. Bounds are rigorous truncation bounds (before rounding): the Taylor remainder
 * of the cells' expansions, summed over every accepted cell. */
export interface FieldAtPoint {
  accelerationMs2: ImpactVector
  /** Specific potential φ, J/kg (negative). */
  potentialJkg: number
  /** Tidal tensor T = -∇∇φ as xx, xy, xz, yy, yz, zz, s⁻². Monopole cells (the quadrupole is not carried to the tidal field). */
  tidalS2: number[]
  boundAccelerationMs2: number, boundPotentialJkg: number, boundTidalS2: number
  cells: number, bodies: number
}

interface Walker {(px: number, py: number, pz: number, skip: number): void, out: Float64Array}
// out: a(3), phi, tidal(6), bounds(3), cells, bodies
const A = 0, PHI = 3, TID = 4, BND = 10, CELLS = 13, BODIES = 14

function makeWalker(h: HydroTree, order: 1 | 2): Walker {
  const {bodies: b, tree: t, moments: mo} = h
  const {perm, cx, cy, cz, open, mass, first, count, leaf, from, size, b2, bmax} = t
  const G = b.gravity, e2 = b.softeningM * b.softeningM, stack = new Int32Array(STACK), out = new Float64Array(15)
  const walk = ((px: number, py: number, pz: number, skip: number) => {
    out.fill(0)
    if (!G) return
    let sp = 0, nCells = 0, nBodies = 0
    let ax = 0, ay = 0, az = 0, phi = 0, txx = 0, txy = 0, txz = 0, tyy = 0, tyz = 0, tzz = 0, bA = 0, bP = 0, bT = 0
    stack[sp++] = 0
    while (sp) {
      const n = stack[--sp], dx = px - cx[n], dy = py - cy[n], dz = pz - cz[n], d2 = dx * dx + dy * dy + dz * dz, o = open[n]
      if (d2 > o * o) {
        nCells++
        const s = d2 + e2, inv = 1 / Math.sqrt(s), i3 = inv / s, i5 = i3 / s, GM = G * mass[n]
        ax -= GM * dx * i3; ay -= GM * dy * i3; az -= GM * dz * i3
        phi -= GM * inv
        const k3 = 3 * GM * i5, k1 = GM * i3
        txx += k3 * dx * dx - k1; txy += k3 * dx * dy; txz += k3 * dx * dz
        tyy += k3 * dy * dy - k1; tyz += k3 * dy * dz; tzz += k3 * dz * dz - k1
        const gap = Math.sqrt(d2) - bmax[n], g2 = gap * gap + e2
        bT += 12 * G * b2[n] / (g2 * g2 * Math.sqrt(g2))
        if (order === 2) {
          const q = 6 * n, xx = mo.quad[q], xy = mo.quad[q + 1], xz = mo.quad[q + 2], yy = mo.quad[q + 3], yz = mo.quad[q + 4], zz = mo.quad[q + 5]
          const tr = xx + yy + zz, qx = xx * dx + xy * dy + xz * dz, qy = xy * dx + yy * dy + yz * dz, qz = xz * dx + yz * dy + zz * dz
          const dqd = dx * qx + dy * qy + dz * qz, i7 = i5 / s
          ax += G * 0.5 * (3 * (tr * dx + 2 * qx) * i5 - 15 * dqd * dx * i7)
          ay += G * 0.5 * (3 * (tr * dy + 2 * qy) * i5 - 15 * dqd * dy * i7)
          az += G * 0.5 * (3 * (tr * dz + 2 * qz) * i5 - 15 * dqd * dz * i7)
          phi -= G * 0.5 * (3 * dqd * i5 - tr * i3)
          bA += 4 * G * mo.b3[n] / (g2 * g2 * Math.sqrt(g2))
          bP += G * mo.b3[n] / (g2 * g2)
        } else {
          bA += 3 * G * b2[n] / (g2 * g2)
          bP += G * b2[n] / (g2 * Math.sqrt(g2))
        }
        continue
      }
      if (leaf[n]) {
        for (let c = from[n], end = from[n] + size[n]; c < end; c++) {
          const i = perm[c]
          if (i === skip) continue
          nBodies++
          const ex = px - b.x[i], ey = py - b.y[i], ez = pz - b.z[i], s = ex * ex + ey * ey + ez * ez + e2
          const inv = 1 / Math.sqrt(s), i3 = inv / s, i5 = i3 / s, Gm = G * b.m[i]
          ax -= Gm * ex * i3; ay -= Gm * ey * i3; az -= Gm * ez * i3
          phi -= Gm * inv
          const k3 = 3 * Gm * i5, k1 = Gm * i3
          txx += k3 * ex * ex - k1; txy += k3 * ex * ey; txz += k3 * ex * ez
          tyy += k3 * ey * ey - k1; tyz += k3 * ey * ez; tzz += k3 * ez * ez - k1
        }
        continue
      }
      for (let c = first[n], end = c + count[n]; c < end; c++) stack[sp++] = c
    }
    out[A] = ax; out[A + 1] = ay; out[A + 2] = az; out[PHI] = phi
    out[TID] = txx; out[TID + 1] = txy; out[TID + 2] = txz; out[TID + 3] = tyy; out[TID + 4] = tyz; out[TID + 5] = tzz
    out[BND] = bA; out[BND + 1] = bP; out[BND + 2] = bT; out[CELLS] = nCells; out[BODIES] = nBodies
  }) as Walker
  walk.out = out
  return walk
}

function checkTree(source: HydroState | HydroTree, options: TreeGravityOptions) {
  const h = 'tree' in source ? source : buildHydroTree(source, options)
  const order = options.order ?? (options.method === 'dual' ? 1 : 2), method = options.method ?? 'probe'
  if (order !== 1 && order !== 2) throw RangeError('Invalid order')
  if (method !== 'probe' && method !== 'dual') throw RangeError('Invalid method')
  if (method === 'dual' && order !== 1) throw RangeError('The dual walk is monopole only')
  if (options.symmetric && method !== 'dual') throw RangeError('symmetric needs the dual walk')
  return {h, order: order as 1 | 2, method, symmetric: !!options.symmetric}
}

/** Field of the particles at an arbitrary point. `exclude` skips one particle (the probe itself). Uses the opening
 * angle the tree was built with. Order 1 or 2 as in `treeAcceleration`. */
export function fieldAt(source: HydroState | HydroTree, point: ImpactVector, options: {order?: 1 | 2, exclude?: number} & TreeBuildOptions = {}): FieldAtPoint {
  if (!finite3(point)) throw RangeError('Invalid point')
  const order = options.order ?? 2
  if (order !== 1 && order !== 2) throw RangeError('Invalid order')
  const h = 'tree' in source ? source : buildHydroTree(source, options), walk = makeWalker(h, order)
  walk(point[0], point[1], point[2], options.exclude ?? -1)
  const o = walk.out
  return {accelerationMs2: [o[A], o[A + 1], o[A + 2]], potentialJkg: o[PHI], tidalS2: Array.from(o.subarray(TID, TID + 6)),
    boundAccelerationMs2: o[BND], boundPotentialJkg: o[BND + 1], boundTidalS2: o[BND + 2], cells: o[CELLS], bodies: o[BODIES]}
}

export interface TreeAccelerations {
  /** x, y, z of every particle in state order, m/s². */
  accelerationMs2: Float64Array
  /** Truncation bound on |a_tree − a_exact| per particle, m/s² (a sum over accepted cells, before rounding). */
  boundMs2: Float64Array
  theta: number, order: 1 | 2, method: 'probe' | 'dual', symmetric: boolean
  /** Accepted cells and direct pairs of the probe walk; null for the dual walk. */
  interactions: {cells: number, bodies: number} | null
}

/** Gravitational acceleration of every particle, of the hydro state's own pair law. */
export function treeAcceleration(source: HydroState | HydroTree, options: TreeGravityOptions = {}): TreeAccelerations {
  const {h, order, method, symmetric} = checkTree(source, options), b = h.bodies, n = b.count
  const acc = new Float64Array(3 * n), bound = new Float64Array(n)
  if (method === 'dual') {
    const ax = new Float64Array(n), ay = new Float64Array(n), az = new Float64Array(n)
    if (b.gravity) mutualAccelerations(h.tree, b.x, b.y, b.z, b.m, b.r, b.gravity, b.softeningM ** 2, ax, ay, az, treeWork(), bound, symmetric)
    for (let i = 0; i < n; i++) {acc[3 * i] = ax[i]; acc[3 * i + 1] = ay[i]; acc[3 * i + 2] = az[i]}
    return {accelerationMs2: acc, boundMs2: bound, theta: h.theta, order, method, symmetric, interactions: null}
  }
  const walk = makeWalker(h, order), o = walk.out
  let cells = 0, bodies = 0
  for (let i = 0; i < n; i++) {
    walk(b.x[i], b.y[i], b.z[i], i)
    acc[3 * i] = o[A]; acc[3 * i + 1] = o[A + 1]; acc[3 * i + 2] = o[A + 2]; bound[i] = o[BND]
    cells += o[CELLS]; bodies += o[BODIES]
  }
  return {accelerationMs2: acc, boundMs2: bound, theta: h.theta, order, method, symmetric, interactions: {cells, bodies}}
}

export interface TreePotential {
  /** φ of every particle from the others, J/kg. */
  potentialJkg: Float64Array
  boundJkg: Float64Array
  /** U = ½ Σ m φ, the pair sum of `inspectHydro().potentialJ` (each pair once), J. */
  potentialEnergyJ: number
  /** ½ Σ m bound: an upper bound on the truncation error of U (a bound on each φ, so not tight for U). */
  boundEnergyJ: number
  theta: number, order: 1 | 2
}

/** Specific potential of every particle and the total gravitational energy. */
export function treePotential(source: HydroState | HydroTree, options: Omit<TreeGravityOptions, 'method' | 'symmetric'> = {}): TreePotential {
  const {h, order} = checkTree(source, options), b = h.bodies, walk = makeWalker(h, order), o = walk.out
  const phi = new Float64Array(b.count), bound = new Float64Array(b.count)
  let energy = 0, boundE = 0
  for (let i = 0; i < b.count; i++) {
    walk(b.x[i], b.y[i], b.z[i], i)
    phi[i] = o[PHI]; bound[i] = o[BND + 1]
    energy += 0.5 * b.m[i] * phi[i]; boundE += 0.5 * b.m[i] * bound[i]
  }
  return {potentialJkg: phi, boundJkg: bound, potentialEnergyJ: energy, boundEnergyJ: boundE, theta: h.theta, order}
}

export interface TreeTidal {
  /** 6 numbers per particle, xx, xy, xz, yy, yz, zz of T = -∇∇φ from the other particles, s⁻². */
  tensorS2: Float64Array
  boundS2: Float64Array
  theta: number
}

/** Tidal tensor at every particle from all the others: monopole cells, second-order error bound. */
export function treeTidal(source: HydroState | HydroTree, options: TreeBuildOptions = {}): TreeTidal {
  const h = 'tree' in source ? source : buildHydroTree(source, options), b = h.bodies, walk = makeWalker(h, 1), o = walk.out
  const tensor = new Float64Array(6 * b.count), bound = new Float64Array(b.count)
  for (let i = 0; i < b.count; i++) {
    walk(b.x[i], b.y[i], b.z[i], i)
    for (let k = 0; k < 6; k++) tensor[6 * i + k] = o[TID + k]
    bound[i] = o[BND + 2]
  }
  return {tensorS2: tensor, boundS2: bound, theta: h.theta}
}

/** Eigenvalues of a symmetric tensor [xx, xy, xz, yy, yz, zz] (at offset `at`), largest first. For a tidal tensor the
 * largest is the stretching rate along the principal axis and the smallest the compression. */
export function tidalEigenvalues(t: ArrayLike<number>, at = 0): [number, number, number] {
  const xx = t[at], xy = t[at + 1], xz = t[at + 2], yy = t[at + 3], yz = t[at + 4], zz = t[at + 5]
  const p1 = xy * xy + xz * xz + yz * yz, q = (xx + yy + zz) / 3
  if (p1 === 0) return [xx, yy, zz].sort((u, v) => v - u) as [number, number, number]
  const p2 = (xx - q) ** 2 + (yy - q) ** 2 + (zz - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6)
  const bxx = (xx - q) / p, byy = (yy - q) / p, bzz = (zz - q) / p, bxy = xy / p, bxz = xz / p, byz = yz / p
  const det = bxx * (byy * bzz - byz * byz) - bxy * (bxy * bzz - byz * bxz) + bxz * (bxy * byz - byy * bxz)
  const phi = Math.acos(Math.max(-1, Math.min(1, det / 2))) / 3
  const e1 = q + 2 * p * Math.cos(phi), e3 = q + 2 * p * Math.cos(phi + 2 * Math.PI / 3)
  return [e1, 3 * q - e1 - e3, e3]
}

// ---------------------------------------------------------------- 7. error control

export interface ThetaSearch {
  /** The returned opening angle: the largest tried that meets the tolerance (0 when none does). */
  theta: number
  /** max over particles of bound / rms acceleration at that angle (0 for theta 0). */
  achieved: number
  tolerance: number
  /** Trial angles in the order tried, with their achieved values. */
  trials: {theta: number, achieved: number}[]
  interactions: {cells: number, bodies: number} | null
}

/** Opening angle for a tolerance on the acceleration truncation bound. Every bound is measured against the rms
 * acceleration of the exact-equivalent tree field at that angle (a global scale: a per-particle ratio would be
 * unbounded where the field has a null). Tries `maxTheta`, halves until the tolerance holds, then bisects once per
 * `refine` between the last failing and passing angle. The result always meets the tolerance, or is 0 (exact).
 * The bound is not monotone in theta, so this is the largest angle found, not proven the largest. */
export function thetaForTolerance(state: HydroState, tolerance: number, options: {order?: 1 | 2, method?: 'probe' | 'dual', leafSize?: number, maxTheta?: number, refine?: number, minTheta?: number} = {}): ThetaSearch {
  if (!positive(tolerance)) throw RangeError('Invalid tolerance')
  const maxTheta = options.maxTheta ?? 1.2, minTheta = options.minTheta ?? 0.02, refine = options.refine ?? 4
  if (!positive(maxTheta) || !positive(minTheta) || minTheta > maxTheta || !Number.isInteger(refine) || refine < 0) throw RangeError('Invalid search options')
  const trials: {theta: number, achieved: number}[] = []
  const measure = (theta: number) => {
    const r = treeAcceleration(state, {theta, order: options.order, method: options.method, leafSize: options.leafSize}), n = r.boundMs2.length
    let sq = 0, worst = 0
    for (let i = 0; i < 3 * n; i++) sq += r.accelerationMs2[i] ** 2
    for (let i = 0; i < n; i++) worst = Math.max(worst, r.boundMs2[i])
    const rms = Math.sqrt(sq / n), achieved = rms ? worst / rms : 0
    trials.push({theta, achieved})
    return {achieved, interactions: r.interactions}
  }
  let pass = 0, fail = -1, last = {achieved: 0, interactions: null as ThetaSearch['interactions']}
  for (let theta = maxTheta; theta >= minTheta; theta /= 2) {
    const m = measure(theta)
    if (m.achieved <= tolerance) {pass = theta; last = m; break}
    fail = theta
  }
  if (pass && fail > 0) for (let k = 0; k < refine; k++) {
    const mid = (pass + fail) / 2, m = measure(mid)
    if (m.achieved <= tolerance) {pass = mid; last = m} else fail = mid
  }
  if (!pass) {
    const m = treeAcceleration(state, {theta: 0, order: options.order, method: options.method, leafSize: options.leafSize})
    last = {achieved: 0, interactions: m.interactions}
  }
  return {theta: pass, achieved: pass ? last.achieved : 0, tolerance, trials, interactions: last.interactions}
}

// ---------------------------------------------------------------- 8. direct reference and comparison

export interface DirectGravity {
  accelerationMs2: Float64Array
  potentialJkg: Float64Array
  /** Σ over pairs of -G mᵢ mⱼ / sqrt(r² + ε²), the sum of `inspectHydro`. */
  potentialEnergyJ: number
  tidalS2: Float64Array
  pairs: number
}

/** Every pair exactly once (forces equal and opposite), the O(N²) reference of the tree. */
export function directGravity(state: HydroState): DirectGravity {
  const b = treeBodies(state), n = b.count, e2 = b.softeningM ** 2, G = b.gravity
  const acc = new Float64Array(3 * n), phi = new Float64Array(n), tid = new Float64Array(6 * n)
  let energy = 0
  if (G) for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
    const dx = b.x[i] - b.x[j], dy = b.y[i] - b.y[j], dz = b.z[i] - b.z[j], s = dx * dx + dy * dy + dz * dz + e2
    const inv = 1 / Math.sqrt(s), i3 = inv / s, i5 = i3 / s
    energy -= G * b.m[i] * b.m[j] * inv
    phi[i] -= G * b.m[j] * inv; phi[j] -= G * b.m[i] * inv
    const ki = G * b.m[j] * i3, kj = G * b.m[i] * i3
    acc[3 * i] -= ki * dx; acc[3 * i + 1] -= ki * dy; acc[3 * i + 2] -= ki * dz
    acc[3 * j] += kj * dx; acc[3 * j + 1] += kj * dy; acc[3 * j + 2] += kj * dz
    for (let side = 0; side < 2; side++) {
      const k3 = 3 * G * (side ? b.m[i] : b.m[j]) * i5, k1 = side ? kj : ki, o = 6 * (side ? j : i)
      tid[o] += k3 * dx * dx - k1; tid[o + 1] += k3 * dx * dy; tid[o + 2] += k3 * dx * dz
      tid[o + 3] += k3 * dy * dy - k1; tid[o + 4] += k3 * dy * dz; tid[o + 5] += k3 * dz * dz - k1
    }
  }
  return {accelerationMs2: acc, potentialJkg: phi, potentialEnergyJ: energy, tidalS2: tid, pairs: n * (n - 1) / 2}
}

export interface TreeComparison {
  /** |a_tree − a_direct| over the rms direct acceleration: worst and rms over particles. */
  maxRelativeError: number, rmsRelativeError: number
  /** Worst ratio of the error of a particle to its own bound (<= 1 when the bound holds, up to rounding). */
  worstBoundRatio: number
  /** Every particle's error is within its bound plus `roundingTolerance` of the rms acceleration. */
  boundHolds: boolean
  /** |U_tree − U_direct| / |U_direct|, and whether it lies within the potential bound. */
  energyRelativeError: number, energyBoundHolds: boolean
  /** Tree interaction count over the N(N−1) ordered pairs of a direct sum (probe walk). */
  workFraction: number | null
  options: {theta: number, order: 1 | 2, method: 'probe' | 'dual', symmetric: boolean}
}

/** Tree against the direct sum on the same state. Rounding allowance: 1e-12 of the rms acceleration. */
export function compareTreeToDirect(state: HydroState, options: TreeGravityOptions = {}): TreeComparison {
  const h = buildHydroTree(state, options), n = h.bodies.count
  const tree = treeAcceleration(h, options), direct = directGravity(state)
  let sq = 0
  for (let i = 0; i < 3 * n; i++) sq += direct.accelerationMs2[i] ** 2
  const rms = Math.sqrt(sq / n) || 1, allow = 1e-12 * rms
  let worst = 0, sum = 0, ratio = 0, holds = true
  for (let i = 0; i < n; i++) {
    const err = Math.hypot(tree.accelerationMs2[3 * i] - direct.accelerationMs2[3 * i], tree.accelerationMs2[3 * i + 1] - direct.accelerationMs2[3 * i + 1],
      tree.accelerationMs2[3 * i + 2] - direct.accelerationMs2[3 * i + 2])
    worst = Math.max(worst, err / rms); sum += (err / rms) ** 2
    if (err > tree.boundMs2[i] + allow) holds = false
    if (err > allow) ratio = Math.max(ratio, err / tree.boundMs2[i])
  }
  const pot = treePotential(h, {order: tree.order}), de = Math.abs(pot.potentialEnergyJ - direct.potentialEnergyJ)
  const e = direct.potentialEnergyJ
  return {maxRelativeError: worst, rmsRelativeError: Math.sqrt(sum / n), worstBoundRatio: ratio, boundHolds: holds,
    energyRelativeError: e ? de / Math.abs(e) : 0, energyBoundHolds: de <= pot.boundEnergyJ + 1e-12 * Math.abs(e),
    workFraction: tree.interactions ? (tree.interactions.cells + tree.interactions.bodies) / (n * (n - 1) || 1) : null,
    options: {theta: h.theta, order: tree.order, method: tree.method, symmetric: tree.symmetric}}
}

// ---------------------------------------------------------------- 9. conservation diagnostics

export interface ForceBalance {
  /** Σ m a, N: zero for forces equal and opposite. */
  netForceN: ImpactVector
  /** |Σ m a| over Σ m |a|. */
  forceResidual: number
  /** |Σ m (r − c) × a| about the centre of mass, over Σ m |r − c| |a|. */
  torqueResidual: number
  /** Σ m a · v: gravitational power on the particles (W), from the state's own velocities. */
  powerW: number
}

/** How far a set of accelerations is from conserving momentum and angular momentum. Pass the state the accelerations
 * were computed for. Pure diagnostics: no model is implied for the accelerations. */
export function forceBalance(state: HydroState, accelerationMs2: ArrayLike<number>): ForceBalance {
  const b = treeBodies(state), n = b.count
  if (accelerationMs2.length !== 3 * n) throw RangeError('Expected 3 accelerations per particle')
  let cx = 0, cy = 0, cz = 0
  for (let i = 0; i < n; i++) {cx += b.m[i] * b.x[i]; cy += b.m[i] * b.y[i]; cz += b.m[i] * b.z[i]}
  cx /= b.massKg; cy /= b.massKg; cz /= b.massKg
  let fx = 0, fy = 0, fz = 0, scale = 0, tx = 0, ty = 0, tz = 0, tScale = 0, power = 0
  for (let i = 0; i < n; i++) {
    const m = b.m[i], a0 = accelerationMs2[3 * i], a1 = accelerationMs2[3 * i + 1], a2 = accelerationMs2[3 * i + 2]
    const rx = b.x[i] - cx, ry = b.y[i] - cy, rz = b.z[i] - cz, v = state.particles[i].velocityMs
    fx += m * a0; fy += m * a1; fz += m * a2
    scale += m * Math.hypot(a0, a1, a2)
    tx += m * (ry * a2 - rz * a1); ty += m * (rz * a0 - rx * a2); tz += m * (rx * a1 - ry * a0)
    tScale += m * Math.hypot(rx, ry, rz) * Math.hypot(a0, a1, a2)
    power += m * (a0 * v[0] + a1 * v[1] + a2 * v[2])
  }
  return {netForceN: [fx, fy, fz], forceResidual: scale ? Math.hypot(fx, fy, fz) / scale : 0,
    torqueResidual: tScale ? Math.hypot(tx, ty, tz) / tScale : 0, powerW: power}
}

// ---------------------------------------------------------------- 10. gravity-only stepping

/** The gravity part of `stepHydro`'s step limit: 0.23 sqrt(h / |a|max), Infinity when nothing accelerates. */
export function gravityTimeStep(state: HydroState, accelerationMs2: ArrayLike<number>): number {
  if (!positive(state.hM) || accelerationMs2.length !== 3 * state.particles.length) throw RangeError('Invalid acceleration set')
  let top = 0
  for (let i = 0; i < state.particles.length; i++) top = Math.max(top, Math.hypot(accelerationMs2[3 * i], accelerationMs2[3 * i + 1], accelerationMs2[3 * i + 2]))
  return top ? 0.23 * Math.sqrt(state.hM / top) : Infinity
}

/** Gravitational energy of a state with the tree: kinetic, thermal (carried unchanged) and potential, J. */
export function treeEnergy(state: HydroState, options: Omit<TreeGravityOptions, 'method' | 'symmetric'> = {}) {
  const pot = treePotential(state, options)
  let kineticJ = 0, thermalJ = 0
  for (const q of state.particles) {
    kineticJ += 0.5 * q.massKg * (q.velocityMs[0] ** 2 + q.velocityMs[1] ** 2 + q.velocityMs[2] ** 2)
    thermalJ += q.massKg * q.energyJkg
  }
  return {kineticJ, thermalJ, potentialJ: pot.potentialEnergyJ, totalJ: kineticJ + thermalJ + pot.potentialEnergyJ, boundJ: pot.boundEnergyJ}
}

/** One kick-drift-kick leapfrog step of self-gravity alone: pressure, viscosity and energy are not advanced (a
 * `HydroState` step with them is `stepHydro`, whose gravity pass is still the O(N²) loop). Second order, symplectic for
 * fixed dt with exact forces. Returns a new state with `timeS` and `steps` advanced. */
export function stepTreeGravity(state: HydroState, dtS: number, options: TreeGravityOptions = {}): HydroState {
  if (!positive(dtS) || !(state.timeS + dtS > state.timeS)) throw RangeError('Invalid step')
  const first = treeAcceleration(state, options), out = structuredClone(state)
  advanceGravityInPlace(out, dtS, first, options)
  return out
}

// Gravity depends only on positions and masses. The closing kick leaves the
// field valid for both the adaptive bound and opening kick of the next step.
function advanceGravityInPlace(out: HydroState, dtS: number, first: TreeAccelerations, options: TreeGravityOptions) {
  const p = out.particles
  for (let i = 0; i < p.length; i++) for (let k = 0; k < 3; k++) {
    p[i].velocityMs[k] += first.accelerationMs2[3 * i + k] * dtS / 2
    p[i].positionM[k] += p[i].velocityMs[k] * dtS
  }
  const second = treeAcceleration(out, options)
  for (let i = 0; i < p.length; i++) for (let k = 0; k < 3; k++) p[i].velocityMs[k] += second.accelerationMs2[3 * i + k] * dtS / 2
  out.timeS += dtS
  out.steps++
  return second
}

export interface TreeRun {
  state: HydroState
  steps: number
  energyStartJ: number, energyEndJ: number
  /** (E_end − E_start) / |E_start|, with the tree's potential at both ends. */
  energyDrift: number
  smallestStepS: number
}

/** Advances self-gravity to `untilS` with steps of min(maxStepS, `gravityTimeStep`, remaining). The step limit is
 * taken from the accelerations at the start of each step. */
export function runTreeGravity(state: HydroState, untilS: number, maxStepS: number, options: TreeGravityOptions = {}, stepBudget = 100000): TreeRun {
  if (!Number.isFinite(untilS) || untilS < state.timeS || !positive(maxStepS) || !Number.isSafeInteger(stepBudget) || stepBudget < 1) throw RangeError('Invalid gravity interval')
  const energyOptions = {theta: options.theta, order: options.order, leafSize: options.leafSize}
  const e0 = treeEnergy(state, energyOptions).totalJ
  const cur = structuredClone(state)
  let field: TreeAccelerations | undefined, smallest = Infinity, steps = 0
  while (cur.timeS < untilS) {
    if (steps++ >= stepBudget) throw RangeError('Gravity step budget exhausted')
    field ??= treeAcceleration(cur, options)
    const dt = Math.min(maxStepS, untilS - cur.timeS, gravityTimeStep(cur, field.accelerationMs2))
    if (!positive(dt) || !(cur.timeS + dt > cur.timeS)) throw RangeError('Invalid step')
    smallest = Math.min(smallest, dt)
    field = advanceGravityInPlace(cur, dt, field, options)
  }
  const e1 = treeEnergy(cur, energyOptions).totalJ
  return {state: cur, steps: cur.steps - state.steps, energyStartJ: e0, energyEndJ: e1, energyDrift: e0 ? (e1 - e0) / Math.abs(e0) : 0,
    smallestStepS: smallest}
}
