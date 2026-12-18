/** Persistent local forces for a 2D orbital sandbox. X points right and Y points down. */
export type OrbitalFieldKind = 'gravity' | 'repulsion' | 'vortex' | 'damping'
export interface OrbitalField {
  id: number
  kind: OrbitalFieldKind
  x: number
  y: number
  radius: number
  strength: number
  /** Vortex handedness in the orbital plane. Positive is clockwise on a Y-down view. */
  spin?: 1 | -1
}

export const orbitalFieldLimits = {
  radius: {min: 1, max: 10000},
  strength: {min: 0, max: 2000},
} as const

/** Validates an authored or persisted field. Strength is acceleration or, for damping, inverse seconds. */
export function validOrbitalField(value: unknown): asserts value is OrbitalField {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new RangeError('Expected an orbital field')
  const field = value as Partial<OrbitalField>
  const keys = ['id','kind','x','y','radius','strength']
  if (Object.hasOwn(field, 'spin')) {
    if (field.spin !== 1 && field.spin !== -1) throw new RangeError('Orbital field spin must be 1 or -1')
    keys.push('spin')
  }
  if (Object.keys(field).length !== keys.length || keys.some(key => !Object.hasOwn(field, key))) {
    throw new RangeError('Unknown or missing orbital field properties')
  }
  const {id,kind,x,y,radius,strength} = field
  const limits = orbitalFieldLimits
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y) ||
      (kind !== 'gravity' && kind !== 'repulsion' && kind !== 'vortex' && kind !== 'damping') ||
      typeof radius !== 'number' || !(radius >= limits.radius.min && radius <= limits.radius.max) ||
      typeof strength !== 'number' || !(strength >= limits.strength.min && strength <= limits.strength.max)) {
    throw new RangeError('Invalid orbital field ID, centre, kind, radius, or strength')
  }
}

/** Combine overlapping fields at a sampled position, then advance velocity over one kick. */
export function orbitalFieldVelocity(
  x: number, y: number, vx: number, vy: number, fields: readonly OrbitalField[], seconds: number,
): [number, number] {
  let ax = 0, ay = 0, damping = 0
  for (const {x: cx,y: cy,radius,kind,strength,spin=1} of fields) {
    const dx = x-cx, dy = y-cy, distance = Math.hypot(dx,dy), fraction = distance/radius
    if (fraction >= 1) continue
    const falloff = (1-fraction)**2
    if (kind === 'damping') {
      damping += strength*falloff
    } else {
      // This profile vanishes at both centre and edge and peaks at one third of the radius.
      const coefficient = 6.75*strength*falloff/radius
      if (kind === 'vortex') {
        ax -= dy*coefficient*spin
        ay += dx*coefficient*spin
      } else {
        const direction = kind === 'gravity' ? -1 : 1
        ax += direction*dx*coefficient
        ay += direction*dy*coefficient
      }
    }
  }
  const decay = Math.exp(-damping*seconds)
  const transfer = damping ? -Math.expm1(-damping*seconds)/damping : seconds
  return [vx*decay+ax*transfer, vy*decay+ay*transfer]
}

export * from './gesturePath'
export {orbitalFrame, orbitalUnits, spatialCircularLaunch, type OrbitalPosition, type OrbitalVector} from './orbitalFrame'
export {orbitalBarycentre, orbitalStepBudget, orbitalStepLimit, orbitalStepLimitReference, type MassState, type StepLimitOptions} from './orbitalStep'
export * from './impulse'
