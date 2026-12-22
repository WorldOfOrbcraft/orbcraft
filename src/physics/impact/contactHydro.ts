/** Seed an ideal-gas SPH state from two incoming spherical bodies, in SI units. */
import {impactLattice} from './voxelImpact'
import type {HydroState} from './hydro'

type ContactBody = {massKg:number;radius:number;x:number;y:number;z:number;vx:number;vy:number;vz:number}
type ContactOptions = {resolution:number;hM?:number;energyJkg:number;gamma:number;viscosity:number;gravity:number}

/** Each parent uses equal-mass particles and its own bulk velocity. The default
 * smoothing length is 1.2 times the smaller parent's lattice spacing (2r/n).
 * This is a geometric initial condition, not a relaxed hydrostatic sphere. */
export function seedContactHydro(bodies:readonly ContactBody[], options:ContactOptions):HydroState {
  if (bodies.length !== 2) throw new RangeError('Expected exactly two incoming bodies')
  const {resolution, energyJkg, gamma, viscosity, gravity} = options
  if (!Number.isInteger(resolution) || resolution < 3 || resolution > 9 ||
      !Number.isFinite(energyJkg) || energyJkg < 0 || !Number.isFinite(gamma) || gamma <= 1 ||
      !Number.isFinite(viscosity) || viscosity < 0 || !Number.isFinite(gravity) || gravity < 0 ||
      (options.hM !== undefined && (!Number.isFinite(options.hM) || options.hM <= 0)))
    throw new RangeError('Invalid contact hydro options')
  for (const b of bodies) {
    if (!Number.isFinite(b.massKg) || b.massKg <= 0 || !Number.isFinite(b.radius) || b.radius <= 0 ||
        ![b.x,b.y,b.z,b.vx,b.vy,b.vz].every(Number.isFinite))
      throw new RangeError('Invalid incoming body')
  }
  const cells = impactLattice(resolution)
  const hM = options.hM ?? (Math.min(bodies[0].radius,bodies[1].radius) / resolution * 2.4)
  if (!Number.isFinite(hM) || hM <= 0) throw new RangeError('Invalid smoothing length')
  const particles:HydroState['particles'] = []
  for (const b of bodies) {
    const massKg = b.massKg / cells.length
    if (!(massKg > 0)) throw new RangeError('Particle mass underflow')
    for (const p of cells) {
      const positionM:[number,number,number] = [b.x+b.radius*p[0],b.y+b.radius*p[1],b.z+b.radius*p[2]]
      if (!positionM.every(Number.isFinite)) throw new RangeError('Particle position overflow')
      particles.push({massKg,positionM,velocityMs:[b.vx,b.vy,b.vz],energyJkg,material:0})
    }
  }
  return {timeS:0,steps:0,hM,materials:[{kind:'ideal',gamma}],particles,gravity,viscosity}
}
