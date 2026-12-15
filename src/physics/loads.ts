// Structural loads on the connection graph (layer: physics; the stiffnesses come from authored materials).
//
// Model: each connection is a linear spring with an axial and a shear stiffness (a lattice; no bending moments —
// those need beam elements, not done). External forces at the nodes and the d'Alembert inertial loads of the body's
// rigid motion, −m (a + α × r + ω × (ω × r)), make a self-equilibrated load case, solved for nodal displacements by
// Jacobi-preconditioned conjugate gradients. Each component is held at one node (the root where given); load that the
// rigid motion does not balance flows into that node. Redundant paths share the load in proportion to stiffness.
// A permanent offset per connection (plastic set) is an initial strain, so the same solve gives the continuous
// permanent shape of the structure (`permanentShape`).
import {EDGE_IN, EDGE_OUT, LOADS_HEADER, NODE_IN, OP_LOADS, type Vec3} from './contract'
import {runPhysics, type PhysicsBackend} from './kernel'
import {add, len} from './math'

export interface LoadNode {massKg: number; positionM: Vec3; forceN?: Vec3}
export interface LoadEdge {a: number; b: number; axialStiffnessNpm: number; shearStiffnessNpm: number; permanentOffsetM?: Vec3}
/** The rigid motion of the body, body frame, about its centre of mass. */
export interface RigidMotion {accelerationMps2?: Vec3; angularAccelerationRps2?: Vec3; angularVelocityRps?: Vec3; centreM?: Vec3}
export interface EdgeLoad {
  /** Tension positive (N). */
  axialN: number
  shearN: Vec3
  shearMagnitudeN: number
}
export interface LoadResult {displacementsM: Vec3[]; edges: EdgeLoad[]; iterations: number; residual: number}

export function solveLoads(problem: {nodes: readonly LoadNode[]; edges: readonly LoadEdge[]; root?: number; motion?: RigidMotion; tolerance?: number; maxIterations?: number},
  options: {backend?: PhysicsBackend} = {}): LoadResult {
  const {nodes, edges, motion = {}} = problem, nn = nodes.length
  const input = new Float64Array(1 + LOADS_HEADER + nn * NODE_IN + edges.length * EDGE_IN)
  input.set([OP_LOADS, nn, edges.length, problem.root ?? -1, problem.tolerance ?? 1e-10, problem.maxIterations ?? Math.max(100, 6 * nn),
    ...(motion.accelerationMps2 ?? [0, 0, 0]), ...(motion.angularAccelerationRps2 ?? [0, 0, 0]), ...(motion.angularVelocityRps ?? [0, 0, 0]), ...(motion.centreM ?? [0, 0, 0])])
  let o = 1 + LOADS_HEADER
  nodes.forEach((n, i) => {
    const v = [n.massKg, ...n.positionM, ...(n.forceN ?? [0, 0, 0])]
    if (!v.every(Number.isFinite)) throw new RangeError('Invalid load node ' + i)
    input.set(v, o); o += NODE_IN
  })
  edges.forEach((e, i) => {
    if (!(e.a >= 0 && e.a < nn && e.b >= 0 && e.b < nn && e.a !== e.b && e.axialStiffnessNpm > 0 && e.shearStiffnessNpm > 0)) throw new RangeError('Invalid load edge ' + i)
    input.set([e.a, e.b, e.axialStiffnessNpm, e.shearStiffnessNpm, ...(e.permanentOffsetM ?? [0, 0, 0])], o); o += EDGE_IN
  })
  const r = runPhysics(input, options.backend)
  const displacementsM: Vec3[] = []
  for (let i = 0; i < nn; i++) displacementsM.push([r[2 + 3 * i], r[3 + 3 * i], r[4 + 3 * i]])
  const base = 2 + 3 * nn
  return {iterations: r[0], residual: r[1], displacementsM, edges: edges.map((_, i) => {
    const k = base + i * EDGE_OUT, shearN: Vec3 = [r[k + 1], r[k + 2], r[k + 3]]
    return {axialN: r[k], shearN, shearMagnitudeN: len(shearN)}
  })}
}

/** Node positions with the permanent offsets taken up by the structure and no load: the continuously deformed shape. */
export function permanentShape(nodes: readonly LoadNode[], edges: readonly LoadEdge[], options: {root?: number; backend?: PhysicsBackend} = {}): Vec3[] {
  const unloaded = nodes.map(n => ({massKg: 0, positionM: n.positionM}))
  const {displacementsM} = solveLoads({nodes: unloaded, edges, root: options.root}, options)
  return nodes.map((n, i) => add(n.positionM, displacementsM[i]))
}
