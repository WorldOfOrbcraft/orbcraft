// orbcraft/physics contract (0.24.0): units, the three layers, and the packed layouts that the Rust kernel
// (native/compute/physics.rs) and the TypeScript fallback (./fallback.ts) both read and write. One contract, two
// backends: a change here is a change to both, and tests/unit/physics-0240-parity.spec.ts compares them.
//
// Units are SI throughout: metres, kilograms, seconds, newtons, joules, watts, kelvin, pascals; angles in radians.
// Every rigid body's frame has its origin at its centre of mass; local vectors (anchors, shape offsets, thruster
// mounts) are in that frame. Quaternions are [x, y, z, w], unit length, body to world.

/**
 * What a value or model is, as AGENTS.md separates them:
 * - `physics`: classical mechanics that holds whatever the numbers (mass properties, momentum, Newton–Euler, linear
 *   elastic equilibrium on the connection graph, conduction and radiation balance).
 * - `authored`: settings a world author chooses (fictional materials, stabilisation fields, damage rules, power
 *   budgets). Registries let third parties add their own.
 * - `illustrative`: deliberately simplified models for play or teaching (the aerodynamics), not predictions.
 */
export type PhysicsLayer = 'physics' | 'authored' | 'illustrative'

export const PHYSICS_UNITS = {
  length: 'm', mass: 'kg', time: 's', force: 'N', torque: 'N·m', impulse: 'N·s', energy: 'J', power: 'W',
  temperature: 'K', stress: 'Pa', stiffness: 'N/m', angle: 'rad', angularStiffness: 'N·m/rad', heatCapacity: 'J/K',
  conductance: 'W/K',
} as const

export type Vec3 = [number, number, number]
/** [x, y, z, w], unit length, body to world. */
export type Quat = [number, number, number, number]
/** A symmetric 3×3 matrix as [xx, yy, zz, xy, xz, yz] (the tensor entries, so xy = −∫xy dm for an inertia tensor). */
export type Sym3 = [number, number, number, number, number, number]

/** Kernel operations: the first number the kernel reads selects one. */
export const OP_MASS = 0, OP_STEP = 1, OP_LOADS = 2, OP_THERMAL = 3, OP_CONTACTS = 4

// OP_MASS input: [n, n × PART_IN]; output [mass, cx, cy, cz, Sym3 about the centre of mass].
/** [mass, x, y, z, Sym3 inertia of the part about its own centre, in the assembly frame]. */
export const PART_IN = 10

// OP_STEP input: [STEP_HEADER, bodies × BODY_IN, forces × FORCE_IN, joints × JOINT_IN, shapes × SHAPE_IN].
/** [dt, steps, bodies, forces, joints, shapes, iterations, gx, gy, gz, baumgarte, slop, restitutionThreshold, 0, 0, 0] */
export const STEP_HEADER = 16
/**
 * [inverseMass, inverse inertia Sym3 (body frame), px, py, pz, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz,
 *  world force (3), world torque (3), linearDamping, angularDamping, inertia Sym3 (body frame)].
 * inverseMass 0 makes the body static. Damping (1/s, authored) multiplies velocities by 1/(1 + dt c) each step.
 */
export const BODY_IN = 34
/** [body, mount x, y, z (body frame), force x, y, z (body frame, rotates with the body)]: thrusters and the like. */
export const FORCE_IN = 7
/**
 * Single-axis hinge: [bodyA, bodyB, anchorA (3), anchorB (3), axisA (3), axisB (3), referenceA (3), referenceB (3),
 * lower, upper, target, stiffness, damping, maxTorque, maxSpeed]. The angle is that of referenceB from referenceA
 * about the axis. lower > upper: no limit. stiffness = damping = 0: no motor. maxSpeed Infinity: no speed guard.
 */
export const JOINT_IN = 27
/**
 * [body (−1: the static world), type, px, py, pz, qx, qy, qz, qw (pose in the body frame, or world for −1),
 *  size (3), restitution, friction, group bits + mask bits × 65536, reserved].
 * type 0 sphere (size[0] radius), 1 box (size = half extents), 2 plane (normal: the pose's +Y; static only).
 */
export const SHAPE_IN = 16
export const SHAPE_SPHERE = 0, SHAPE_BOX = 1, SHAPE_PLANE = 2

// OP_STEP output: [bodies × BODY_OUT, joints × JOINT_OUT, contactCount, contacts × CONTACT_OUT].
/** [px, py, pz, qx, qy, qz, qw, vx, vy, vz, wx, wy, wz] */
export const BODY_OUT = 13
/** [angle at the end, linear impulse on B (3), angular impulse on B (3)], impulses summed over the call's steps. */
export const JOINT_OUT = 7
/** [shapeA, shapeB, point (3), normal A→B (3), depth, normal impulse, step index] */
export const CONTACT_OUT = 11

// OP_LOADS input: [LOADS_HEADER, nodes × NODE_IN, edges × EDGE_IN].
/** [nodes, edges, root, tolerance, maxIterations, acceleration (3), angular acceleration (3), angular velocity (3), centre (3)] */
export const LOADS_HEADER = 17
/** [mass, x, y, z, external force (3)] in the body frame. */
export const NODE_IN = 7
/** [a, b, axial stiffness, shear stiffness, permanent offset of b from a (3)] */
export const EDGE_IN = 7
// OP_LOADS output: [iterations, relative residual, displacements (3 × nodes), edges × EDGE_OUT].
/** [axial force (tension positive), shear force (3)] */
export const EDGE_OUT = 4

// OP_THERMAL input: [THERMAL_HEADER, nodes × HEAT_NODE_IN, edges × HEAT_EDGE_IN]; output [temperatures, heat to the
// environment over the call (J)].
/** [nodes, edges, dt, steps, environment temperature, tolerance, maxIterations] */
export const THERMAL_HEADER = 7
/** [heat capacity, temperature, power in, convective conductance to environment, emissivity × area, fixed (0/1)] */
export const HEAT_NODE_IN = 6
/** [a, b, conductance] */
export const HEAT_EDGE_IN = 3

/** Stefan–Boltzmann constant (W m⁻² K⁻⁴), CODATA 2018 exact. */
export const STEFAN_BOLTZMANN = 5.670374419e-8

/** Solver defaults (authored numerics, not physics). */
export const STEP_DEFAULTS = {iterations: 8, baumgarte: 0.2, slopM: 0.005, restitutionThresholdMps: 1} as const

/**
 * Agreement of the two backends, checked by the parity test: the same operations in the same order, so most results
 * are bit-identical; atan2 and sqrt of the platform may differ in the last place and Gauss–Seidel and conjugate
 * gradients carry that forward. Relative to the scale of each quantity. Scenes with collisions are chaotic: once
 * such a difference appears it grows without bound after a few hundred steps, so their outputs are compared over
 * short runs only.
 */
export const BACKEND_TOLERANCE = {mass: 1e-12, stepOne: 1e-9, stepThousand: 1e-6, loads: 1e-8, thermal: 1e-9} as const
