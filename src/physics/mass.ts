// Mass properties of a composite body (layer: physics): total mass, centre of mass and the inertia tensor about it,
// from parts with their own inertia, by the parallel axis theorem. The sum runs in the kernel (Rust or TypeScript).
import {OP_MASS, PART_IN, type Quat, type Sym3, type Vec3} from './contract'
import {runPhysics, type PhysicsBackend} from './kernel'
import {massKernel} from './fallback'
import {rotateSym} from './math'

export interface MassPart {
  massKg: number
  /** Centre of the part in the assembly frame (m). */
  positionM: Vec3
  /** Inertia tensor of the part about its own centre, in the assembly frame (kg·m²). Default: a point mass. */
  inertia?: Sym3
}
export interface MassProperties {
  massKg: number
  centreM: Vec3
  /** About the centre of mass, assembly axes. */
  inertia: Sym3
}

/** Solid box of half extents h (m), about its centre, box axes. */
export function boxInertia(massKg: number, h: Vec3): Sym3 {
  const k = massKg / 3
  return [k * (h[1] * h[1] + h[2] * h[2]), k * (h[0] * h[0] + h[2] * h[2]), k * (h[0] * h[0] + h[1] * h[1]), 0, 0, 0]
}
/** Solid sphere. */
export function sphereInertia(massKg: number, radiusM: number): Sym3 {
  const i = 0.4 * massKg * radiusM * radiusM
  return [i, i, i, 0, 0, 0]
}
/** Solid cylinder along an axis, half length h. */
export function cylinderInertia(massKg: number, radiusM: number, halfLengthM: number, axis: 'x' | 'y' | 'z' = 'z'): Sym3 {
  const along = 0.5 * massKg * radiusM * radiusM, across = massKg * (3 * radiusM * radiusM + 4 * halfLengthM * halfLengthM) / 12
  return axis === 'x' ? [along, across, across, 0, 0, 0] : axis === 'y' ? [across, along, across, 0, 0, 0] : [across, across, along, 0, 0, 0]
}
/** An inertia tensor in rotated axes: R I Rᵀ for the rotation q (part frame to assembly frame). */
export function rotateInertia(inertia: Sym3, q: Quat): Sym3 {return rotateSym(q, inertia)}
/** Parallel axis theorem: inertia about a point at `offsetM` from the centre of mass. */
export function parallelAxis(inertiaAboutCentre: Sym3, massKg: number, offsetM: Vec3): Sym3 {
  const [x, y, z] = offsetM, i = inertiaAboutCentre
  return [i[0] + massKg * (y * y + z * z), i[1] + massKg * (x * x + z * z), i[2] + massKg * (x * x + y * y),
    i[3] - massKg * x * y, i[4] - massKg * x * z, i[5] - massKg * y * z]
}

/** Total mass, centre of mass and inertia about it. Inputs are not modified. */
export function massProperties(parts: readonly MassPart[], options: {backend?: PhysicsBackend} = {}): MassProperties {
  return readMass(runPhysics(packMass(parts), options.backend))
}
/** The same sum in TypeScript only: for callers that must not bundle the WebAssembly kernel. */
export function massPropertiesTs(parts: readonly MassPart[]): MassProperties {
  const out: number[] = []
  massKernel(packMass(parts), out)
  return readMass(out)
}
function readMass(r: ArrayLike<number>): MassProperties {
  return {massKg: r[0], centreM: [r[1], r[2], r[3]], inertia: [r[4], r[5], r[6], r[7], r[8], r[9]]}
}
function packMass(parts: readonly MassPart[]) {
  const input = new Float64Array(2 + parts.length * PART_IN)
  input[0] = OP_MASS; input[1] = parts.length
  parts.forEach((p, i) => {
    const values = [p.massKg, ...p.positionM, ...(p.inertia ?? [0, 0, 0, 0, 0, 0])]
    if (p.massKg < 0 || !values.every(Number.isFinite)) throw new RangeError('Invalid mass part ' + i)
    input.set(values, 2 + i * PART_IN)
  })
  return input
}

/** Principal moments (ascending) and axes (unit columns) of a symmetric tensor, by cyclic Jacobi rotations. */
export function principalAxes(inertia: Sym3): {moments: Vec3; axes: [Vec3, Vec3, Vec3]} {
  const a = [[inertia[0], inertia[3], inertia[4]], [inertia[3], inertia[1], inertia[5]], [inertia[4], inertia[5], inertia[2]]]
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
  for (let sweep = 0; sweep < 50; sweep++) {
    const off = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2]
    if (off <= 1e-30 * (a[0][0] * a[0][0] + a[1][1] * a[1][1] + a[2][2] * a[2][2]) || off === 0) break
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (a[p][q] === 0) continue
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q])
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q]
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k]
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q]
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j])
  return {moments: order.map(i => a[i][i]) as Vec3, axes: order.map(i => [v[0][i], v[1][i], v[2][i]]) as [Vec3, Vec3, Vec3]}
}
