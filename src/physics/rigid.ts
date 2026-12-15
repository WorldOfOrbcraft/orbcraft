// Rigid bodies, hinge joints and contacts (layer: physics; damping and solver settings are authored numerics).
//
// Integrator: semi-implicit (symplectic) Euler. Each step adds forces to the velocities, takes the gyroscopic term
// implicitly in the body frame (one Newton step, Catto 2015: stable for fast, elongated spinning bodies), solves the
// joints and contacts by sequential impulses (Gauss–Seidel, `iterations` passes, Baumgarte position feedback), then
// moves the bodies with the new velocities and renormalises the quaternions. First order: position error O(dt) per
// unit time; linear momentum is exact without external forces; with no forces and no constraints the kinetic energy
// does not grow (the implicit gyroscopic step dissipates slightly, about 1e-6 of the rotational energy per second at
// dt = 1/90 s for the test bodies), and the angular momentum drifts by O(dt).
import {
  BODY_IN, BODY_OUT, CONTACT_OUT, FORCE_IN, JOINT_IN, JOINT_OUT, OP_CONTACTS, OP_STEP, SHAPE_BOX, SHAPE_IN, SHAPE_PLANE,
  SHAPE_SPHERE, STEP_DEFAULTS, STEP_HEADER, type Quat, type Sym3, type Vec3,
} from './contract'
import {runPhysics, type PhysicsBackend} from './kernel'
import {add, cross, dot, invertSym, len, rotate, rotateSym, scale, symMul, unrotate} from './math'

export interface RigidBody {
  /** 0 or Infinity: static. */
  massKg: number
  /** About the centre of mass, body frame (kg·m²). */
  inertia: Sym3
  positionM: Vec3
  orientation: Quat
  velocityMps: Vec3
  angularVelocityRps: Vec3
  /** Authored velocity damping (1/s): v ← v / (1 + dt c). Default 0. */
  linearDamping?: number
  angularDamping?: number
}
export interface HingeJoint {
  bodyA: number
  bodyB: number
  /** Anchors in each body frame (relative to its centre of mass). */
  anchorA: Vec3
  anchorB: Vec3
  /** Hinge axis in A's frame; in B's frame (default: the same vector, as when both frames are aligned). */
  axisA: Vec3
  axisB?: Vec3
  /**
   * Reference directions perpendicular to the axis; the angle is that of B's from A's. Default: the same vector in
   * both frames, so the angle is zero when the two bodies have the same orientation. Use `hingeFrom` to take the
   * current poses as zero instead.
   */
  referenceA?: Vec3
  referenceB?: Vec3
  lowerRad?: number
  upperRad?: number
  /** Position motor as a spring–damper toward the target, torque limited. */
  motor?: {targetRad: number; stiffnessNmPerRad: number; dampingNmsPerRad: number; maxTorqueNm: number}
  /** Speed guard on the hinge rate (rad/s). */
  maxSpeedRps?: number
}
export interface CollisionShape {
  /** −1: fixed in the world, pose in world coordinates. */
  body: number
  type: 'sphere' | 'box' | 'plane'
  /** Pose in the body frame. A plane's outward normal is the pose's +Y. */
  positionM?: Vec3
  orientation?: Quat
  radiusM?: number
  halfExtentsM?: Vec3
  restitution?: number
  friction?: number
  /** Collision filter: a pair touches when each one's group bit is in the other's mask (16 bits each). */
  group?: number
  mask?: number
}
export interface RigidWorld {
  bodies: readonly RigidBody[]
  joints?: readonly HingeJoint[]
  shapes?: readonly CollisionShape[]
  gravityMps2?: Vec3
}
export interface StepOptions {
  dtS: number
  steps?: number
  iterations?: number
  /** World-frame force and torque on a body, held over the call. */
  forces?: readonly {body: number; forceN?: Vec3; torqueNm?: Vec3}[]
  /** Body-frame force at a body-frame mount (thrusters): turns with the body every step. */
  mounted?: readonly {body: number; mountM: Vec3; forceN: Vec3}[]
  baumgarte?: number
  slopM?: number
  restitutionThresholdMps?: number
  backend?: PhysicsBackend
}
export interface Contact {shapeA: number; shapeB: number; pointM: Vec3; normal: Vec3; depthM: number; normalImpulseNs: number; step: number}
export interface JointState {angleRad: number; impulseNs: Vec3; angularImpulseNms: Vec3}
export interface StepResult {bodies: RigidBody[]; joints: JointState[]; contacts: Contact[]}

const isStatic = (b: RigidBody) => !(b.massKg > 0 && Number.isFinite(b.massKg))
const SHAPE_TYPES = {sphere: SHAPE_SPHERE, box: SHAPE_BOX, plane: SHAPE_PLANE} as const
function perpendicular(n: Vec3): Vec3 {
  const t: Vec3 = Math.abs(n[0]) > 0.57735 ? [n[1], -n[0], 0] : [0, n[2], -n[1]]
  return scale(t, 1 / len(t))
}

/** A hinge whose axis and zero angle are taken from the bodies' current poses (axis and anchor in A's frame). */
export function hingeFrom(bodies: readonly RigidBody[], joint: HingeJoint): HingeJoint {
  const a = bodies[joint.bodyA], b = bodies[joint.bodyB]
  const toB = (v: Vec3) => unrotate(b.orientation, rotate(a.orientation, v))
  const axisA = scale(joint.axisA, 1 / len(joint.axisA)), referenceA = joint.referenceA ?? perpendicular(axisA)
  return {...joint, axisA, axisB: toB(axisA), referenceA, referenceB: toB(referenceA)}
}

/** The packed input of the world (operation OP_STEP or OP_CONTACTS). Inputs are not modified. */
export function packWorld(world: RigidWorld, options: StepOptions, operation = OP_STEP): Float64Array {
  const {bodies, joints = [], shapes = [], gravityMps2 = [0, 0, 0]} = world
  const forces = options.forces ?? [], mounted = options.mounted ?? []
  const steps = options.steps ?? 1
  if (!(options.dtS > 0) || !Number.isFinite(options.dtS) || !Number.isSafeInteger(steps) || steps < 0) throw new RangeError('Invalid step')
  const n = 1 + STEP_HEADER + bodies.length * BODY_IN + mounted.length * FORCE_IN + joints.length * JOINT_IN + shapes.length * SHAPE_IN
  const input = new Float64Array(n)
  input.set([operation, options.dtS, steps, bodies.length, mounted.length, joints.length, shapes.length, options.iterations ?? STEP_DEFAULTS.iterations,
    ...gravityMps2, options.baumgarte ?? STEP_DEFAULTS.baumgarte, options.slopM ?? STEP_DEFAULTS.slopM, options.restitutionThresholdMps ?? STEP_DEFAULTS.restitutionThresholdMps])
  const extra = bodies.map(() => ({f: [0, 0, 0] as Vec3, t: [0, 0, 0] as Vec3}))
  for (const f of forces) {
    if (f.forceN) extra[f.body].f = add(extra[f.body].f, f.forceN)
    if (f.torqueNm) extra[f.body].t = add(extra[f.body].t, f.torqueNm)
  }
  let o = 1 + STEP_HEADER
  bodies.forEach((b, i) => {
    const fixed = isStatic(b), q = b.orientation, m = Math.hypot(...q)
    const values = [fixed ? 0 : 1 / b.massKg, ...(fixed ? [0, 0, 0, 0, 0, 0] : invertSym(b.inertia)), ...b.positionM, q[0] / m, q[1] / m, q[2] / m, q[3] / m,
      ...(fixed ? [0, 0, 0] : b.velocityMps), ...(fixed ? [0, 0, 0] : b.angularVelocityRps), ...extra[i].f, ...extra[i].t, b.linearDamping ?? 0, b.angularDamping ?? 0, ...b.inertia]
    if (!values.every(Number.isFinite) || !(m > 0)) throw new RangeError('Invalid body ' + i)
    input.set(values, o); o += BODY_IN
  })
  for (const f of mounted) {input.set([f.body, ...f.mountM, ...f.forceN], o); o += FORCE_IN}
  for (const j of joints) {
    const a = bodies[j.bodyA], b = bodies[j.bodyB]
    if (!a || !b) throw new RangeError('Joint body out of range')
    const axisA = scale(j.axisA, 1 / len(j.axisA))
    const axisB = j.axisB ? scale(j.axisB, 1 / len(j.axisB)) : axisA
    const refA = j.referenceA ?? perpendicular(axisA), refB = j.referenceB ?? refA
    const free = j.lowerRad === undefined && j.upperRad === undefined
    const lower = free ? 1 : j.lowerRad ?? -Infinity, upper = free ? 0 : j.upperRad ?? Infinity
    const motor = j.motor
    input.set([j.bodyA, j.bodyB, ...j.anchorA, ...j.anchorB, ...axisA, ...axisB, ...refA, ...refB, lower, upper,
      motor?.targetRad ?? 0, motor?.stiffnessNmPerRad ?? 0, motor?.dampingNmsPerRad ?? 0, motor?.maxTorqueNm ?? 0, j.maxSpeedRps ?? Infinity], o)
    o += JOINT_IN
  }
  for (const s of shapes) {
    const size = s.type === 'box' ? s.halfExtentsM ?? [0.5, 0.5, 0.5] : [s.radiusM ?? 0.5, 0, 0]
    input.set([s.body, SHAPE_TYPES[s.type], ...(s.positionM ?? [0, 0, 0]), ...(s.orientation ?? [0, 0, 0, 1]), ...size, s.restitution ?? 0, s.friction ?? 0.5,
      (s.group ?? 1) + (s.mask ?? 0xffff) * 65536], o)
    o += SHAPE_IN
  }
  return input
}

function readContacts(r: Float64Array, o: number): Contact[] {
  const count = r[o], out: Contact[] = []
  for (let i = 0; i < count; i++) {
    const c = o + 1 + i * CONTACT_OUT
    out.push({shapeA: r[c], shapeB: r[c + 1], pointM: [r[c + 2], r[c + 3], r[c + 4]], normal: [r[c + 5], r[c + 6], r[c + 7]], depthM: r[c + 8], normalImpulseNs: r[c + 9], step: r[c + 10]})
  }
  return out
}

/** Advance the world `steps` fixed steps of `dtS`. Returns new bodies; the inputs are not modified. */
export function stepRigid(world: RigidWorld, options: StepOptions): StepResult {
  const r = runPhysics(packWorld(world, options), options.backend)
  const bodies = world.bodies.map((b, i): RigidBody => {
    const o = i * BODY_OUT
    return {...b, positionM: [r[o], r[o + 1], r[o + 2]], orientation: [r[o + 3], r[o + 4], r[o + 5], r[o + 6]],
      velocityMps: isStatic(b) ? b.velocityMps : [r[o + 7], r[o + 8], r[o + 9]], angularVelocityRps: isStatic(b) ? b.angularVelocityRps : [r[o + 10], r[o + 11], r[o + 12]]}
  })
  const jo = world.bodies.length * BODY_OUT, joints: JointState[] = []
  for (let j = 0; j < (world.joints?.length ?? 0); j++) {
    const o = jo + j * JOINT_OUT
    joints.push({angleRad: r[o], impulseNs: [r[o + 1], r[o + 2], r[o + 3]], angularImpulseNms: [r[o + 4], r[o + 5], r[o + 6]]})
  }
  return {bodies, joints, contacts: readContacts(r, jo + joints.length * JOINT_OUT)}
}

/** Contacts of the world as it stands (no step). */
export function detectContacts(world: RigidWorld, options: {backend?: PhysicsBackend} = {}): Contact[] {
  return readContacts(runPhysics(packWorld(world, {dtS: 1, steps: 0}, OP_CONTACTS), options.backend), 0)
}

/** Translational plus rotational kinetic energy (J). */
export function kineticEnergy(b: RigidBody): number {
  if (isStatic(b)) return 0
  const w = unrotate(b.orientation, b.angularVelocityRps)
  return 0.5 * b.massKg * dot(b.velocityMps, b.velocityMps) + 0.5 * dot(w, symMul(b.inertia, w))
}
export function linearMomentum(bodies: readonly RigidBody[]): Vec3 {
  return bodies.reduce<Vec3>((p, b) => isStatic(b) ? p : add(p, scale(b.velocityMps, b.massKg)), [0, 0, 0])
}
/** Total angular momentum about a point (world frame). */
export function angularMomentum(bodies: readonly RigidBody[], aboutM: Vec3 = [0, 0, 0]): Vec3 {
  let l: Vec3 = [0, 0, 0]
  for (const b of bodies) {
    if (isStatic(b)) continue
    const spin = symMul(rotateSym(b.orientation, b.inertia), b.angularVelocityRps)
    l = add(add(l, spin), cross([b.positionM[0] - aboutM[0], b.positionM[1] - aboutM[1], b.positionM[2] - aboutM[2]], scale(b.velocityMps, b.massKg)))
  }
  return l
}
/** Velocity of a body-frame point (world frame). */
export function pointVelocity(b: RigidBody, localM: Vec3): Vec3 {
  return add(b.velocityMps, cross(b.angularVelocityRps, rotate(b.orientation, localM)))
}
/** World position of a body-frame point. */
export function worldPoint(b: RigidBody, localM: Vec3): Vec3 {return add(b.positionM, rotate(b.orientation, localM))}
