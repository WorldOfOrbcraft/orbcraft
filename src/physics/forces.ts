// Forces and torques (layer: physics): the resultant of forces applied at points, and thrusters mounted on a body
// pushing along a nozzle direction. An off-centre thruster gives a torque about the centre of mass.
import type {Vec3} from './contract'
import {add, cross, sub} from './math'

export interface PointForce {pointM: Vec3; forceN: Vec3}
/** Resultant force and torque about `aboutM` (all in one frame). */
export function wrench(forces: readonly PointForce[], aboutM: Vec3 = [0, 0, 0]): {forceN: Vec3; torqueNm: Vec3} {
  let f: Vec3 = [0, 0, 0], t: Vec3 = [0, 0, 0]
  for (const {pointM, forceN} of forces) {
    f = add(f, forceN)
    t = add(t, cross(sub(pointM, aboutM), forceN))
  }
  return {forceN: f, torqueNm: t}
}

/**
 * Unit thrust direction for a nozzle turned by yaw (about +Y) and pitch (towards +Y), with zero yaw and pitch
 * pushing along +Z: [−sin yaw cos pitch, sin pitch, cos yaw cos pitch]. Angles in radians.
 */
export function nozzleDirection(yawRad: number, pitchRad: number): Vec3 {
  return [-Math.sin(yawRad) * Math.cos(pitchRad), Math.sin(pitchRad), Math.cos(yawRad) * Math.cos(pitchRad)]
}

/** A thruster on a rigid body: mount and direction in the body frame (origin at the centre of mass). */
export interface Thruster {
  body: number
  mountM: Vec3
  direction: Vec3
  /** Thrust at full throttle (N). */
  maxForceN: number
}
/** Body-frame forces for the step (`mounted` of stepRigid) at the given throttles in [0, 1]. */
export function thrusterForces(thrusters: readonly Thruster[], throttles: readonly number[]): {body: number; mountM: Vec3; forceN: Vec3}[] {
  return thrusters.map((t, i) => {
    const s = Math.max(0, Math.min(1, throttles[i] ?? 0)) * t.maxForceN
    return {body: t.body, mountM: t.mountM, forceN: [t.direction[0] * s, t.direction[1] * s, t.direction[2] * s] as Vec3}
  })
}
