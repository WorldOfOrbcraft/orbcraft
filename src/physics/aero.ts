// Tunable aerodynamics (layer: illustrative). Quadratic drag on each surface and thin-plate lift that rises with the
// angle of attack (slope per radian, default 2π) until a stall angle and then falls away. Air density and wind are
// parameters, not a model of any atmosphere: use it for play and teaching, not prediction.
import type {Vec3} from './contract'
import {add, cross, dot, len, rotate, scale, sub} from './math'
import type {RigidBody} from './rigid'

export const AERO_LAYER = 'illustrative' as const

export interface AeroSurface {
  body: number
  /** Body frame, relative to the centre of mass. */
  mountM: Vec3
  areaM2: number
  dragCoefficient: number
  /** Lifting plate: its unit normal in the body frame. Omit for drag only. */
  normal?: Vec3
  liftSlopePerRad?: number
  stallRad?: number
}
export interface AeroSettings {airDensityKgpm3: number; windMps?: Vec3}

/** World-frame force and torque on each body (`forces` of stepRigid), from the current velocities. */
export function aeroForces(bodies: readonly RigidBody[], surfaces: readonly AeroSurface[], settings: AeroSettings): {body: number; forceN: Vec3; torqueNm: Vec3}[] {
  const rho = settings.airDensityKgpm3, wind = settings.windMps ?? [0, 0, 0]
  const out = new Map<number, {body: number; forceN: Vec3; torqueNm: Vec3}>()
  for (const s of surfaces) {
    const b = bodies[s.body], r = rotate(b.orientation, s.mountM)
    const air = sub(add(b.velocityMps, cross(b.angularVelocityRps, r)), wind), speed = len(air)
    if (!(speed > 0)) continue
    const q = 0.5 * rho * speed * speed, along = scale(air, 1 / speed)
    let force = scale(along, -q * s.areaM2 * s.dragCoefficient)
    if (s.normal) {
      const n = rotate(b.orientation, s.normal), sinA = -dot(along, n)
      const alpha = Math.asin(Math.max(-1, Math.min(1, sinA))), stall = s.stallRad ?? 0.26
      const cl = (s.liftSlopePerRad ?? 2 * Math.PI) * (Math.abs(alpha) <= stall ? alpha : Math.sign(alpha) * stall * Math.max(0, 2 - Math.abs(alpha) / stall))
      // Lift is perpendicular to the airflow, in the plane of the flow and the normal.
      const liftDir = sub(n, scale(along, dot(n, along))), m = len(liftDir)
      if (m > 1e-12) force = add(force, scale(liftDir, q * s.areaM2 * cl / m))
    }
    const entry = out.get(s.body) ?? {body: s.body, forceN: [0, 0, 0] as Vec3, torqueNm: [0, 0, 0] as Vec3}
    entry.forceN = add(entry.forceN, force)
    entry.torqueNm = add(entry.torqueNm, cross(r, force))
    out.set(s.body, entry)
  }
  return [...out.values()]
}
