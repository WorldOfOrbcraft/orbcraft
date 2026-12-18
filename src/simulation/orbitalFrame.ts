import {GRAVITATIONAL_CONSTANT} from '../core/physicalConstants'
import {RAD} from '../core/angles'
import type {OrbitalBody} from './collisions'

/** Cartesian orbital coordinates, positive depth towards the observer. */
export interface OrbitalPosition {x:number; y:number; z?:number}
export interface OrbitalVector extends OrbitalPosition {z:number}

/** A rigid, orthographic frame, with screen Y increasing downwards. Angles are in degrees.
 * Positions and velocities use the same orthonormal basis. Translation and scaling stay
 * with the viewport, so depth never changes a body's apparent radius. */
export function orbitalFrame(yawDeg=0,pitchDeg=0) {
  if (!Number.isFinite(yawDeg)||!Number.isFinite(pitchDeg)) throw new RangeError('Expected finite orbital view angles')
  const a=(yawDeg%360)*RAD, b=(pitchDeg%360)*RAD
  const c=Math.cos(a), s=Math.sin(a), u=Math.cos(b), v=Math.sin(b)
  function project({x,y,z=0}:OrbitalPosition):OrbitalVector {
    const w=s*x+c*y
    return {x:c*x-s*y, y:u*w-v*z, z:v*w+u*z}
  }
  function unproject({x,y,z=0}:OrbitalPosition):OrbitalVector {
    const w=u*y+v*z
    return {x:c*x+s*w,y:-s*x+c*w,z:-v*y+u*z}
  }
  /** Intersection of an orthographic ray with a fixed world Z plane. */
  function atZ({x,y}:OrbitalPosition,z=0) {
    if (Math.abs(u)<1e-12) return undefined
    const w=(y+v*z)/u
    return {x:c*x+s*w,y:-s*x+c*w,z}
  }
  return {project,unproject,atZ,normal:unproject({x:0,y:0,z:1})}
}

/** Relative circular velocity perpendicular to the current radius and requested orbit normal.
 * The normal fixes the sense of motion. A parallel normal cannot determine an orbit plane. */
export function spatialCircularLaunch(
  primary:OrbitalBody & OrbitalPosition & {vz?:number},
  satellite:OrbitalPosition & Pick<OrbitalBody,'radius'|'mass'>,
  {gravity,softening=0,normal={x:0,y:0,z:1},reverse=false}:
  {gravity:number;softening?:number;normal?:OrbitalVector;reverse?:boolean},
): OrbitalVector {
  const x=satellite.x-primary.x,y=satellite.y-primary.y,z=(satellite.z??0)-(primary.z??0)
  const r=Math.hypot(x,y,z),m=primary.mass+satellite.mass
  if (![r,gravity,softening,primary.radius,satellite.radius,primary.mass,satellite.mass,
    primary.vx,primary.vy,primary.vz??0,normal.x,normal.y,normal.z].every(Number.isFinite)
    ||primary.radius<0||satellite.radius<0||r<=primary.radius+satellite.radius||!(m>0)
    ||primary.mass<=0||satellite.mass<0||gravity<0||softening<0) throw new RangeError('Expected separated bodies and finite orbital parameters')
  const tx=normal.y*z-normal.z*y,ty=normal.z*x-normal.x*z,tz=normal.x*y-normal.y*x
  const length=Math.hypot(tx,ty,tz)
  if (!(length>1e-12*r*Math.hypot(normal.x,normal.y,normal.z))) throw new RangeError('Orbit normal is parallel to the separation')
  const k=(reverse?-1:1)*r*Math.sqrt(gravity*m/Math.hypot(r,softening)**3)/length
  const velocity={x:primary.vx+tx*k,y:primary.vy+ty*k,z:(primary.vz??0)+tz*k}
  if(!Object.values(velocity).every(Number.isFinite))throw new RangeError('Circular velocity exceeds numeric range')
  return velocity
}

/** Convert SI to a Newtonian system with a common distance scale for radii and separations. */
export function orbitalUnits(metres:number,seconds:number,kilograms:number) {
  if(![metres,seconds,kilograms].every(n=>Number.isFinite(n)&&n>0))throw new RangeError('Expected finite positive base units')
  const gravity=GRAVITATIONAL_CONSTANT*kilograms*seconds**2/metres**3
  const speed=metres/seconds
  if(![gravity,speed].every(n=>Number.isFinite(n)&&n>0))throw new RangeError('Orbital scale exceeds numeric range')
  return {metres,seconds,kilograms,gravity,speed}
}
