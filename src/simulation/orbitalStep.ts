import type {OrbitalBody} from './collisions'

/** Position and velocity of a centre of mass. Missing depth components are zero. */
export type MassState = Pick<OrbitalBody,'mass'|'x'|'y'|'vx'|'vy'|'z'|'vz'>

/** Compute one consistent frame for a cloud or a system of bodies. Output units
 * match the inputs. Zero-mass probes may be included, but do not define a frame. */
export function orbitalBarycentre(bodies: readonly MassState[]): Required<MassState> {
  let mass=0,x=0,y=0,z=0,vx=0,vy=0,vz=0
  for(const b of bodies){
    const m=b.mass
    if(!Number.isFinite(m)||m<0)throw new RangeError('Mass must be finite and non-negative')
    if(m===0)continue
    mass+=m
    x+=m*b.x;y+=m*b.y;z+=m*(b.z??0)
    vx+=m*b.vx;vy+=m*b.vy;vz+=m*(b.vz??0)
  }
  if(!(mass>0)||![mass,x,y,z,vx,vy,vz].every(Number.isFinite))throw new RangeError('Expected positive total mass and finite weighted coordinates')
  return {mass,x:x/mass,y:y/mass,z:z/mass,vx:vx/mass,vy:vy/mass,vz:vz/mass}
}

/** Maximum number of whole all-pairs steps for a given budget. A single step
 * is the smallest possible unit of work, even if it exceeds the pair budget. */
export function orbitalStepBudget(count:number,pairBudget:number,maxSteps:number) {
  if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(pairBudget)||pairBudget<1||
     !Number.isSafeInteger(maxSteps)||maxSteps<1)throw new RangeError('Expected a body count and positive integer budgets')
  return Math.max(1,Math.min(maxSteps,Math.floor(pairBudget/Math.max(1,count*(count-1)/2))))
}

/** Restrict a velocity-Verlet step to local orbital and approach timescales.
 * A heuristic for choosing a step, not a bound on global trajectory error.
 * The contact radius floors very close separations. Spatial and planar inputs
 * share the same calculation. Constant-velocity sweeps may use the entire limit. */
export function orbitalStepLimit(bodies:readonly OrbitalBody[],
    {gravity,softening=0}:{gravity:number,softening?:number},limit:number) {
  if(!(Number.isFinite(gravity)&&gravity>=0&&Number.isFinite(softening)&&softening>=0&&
      Number.isFinite(limit)&&limit>=0))throw new RangeError('Expected finite non-negative gravity, softening and time limit')
  if(!gravity||limit===0)return limit
  for(const b of bodies){
    if(!(b.mass>0&&Number.isFinite(b.mass)&&b.radius>0&&Number.isFinite(b.radius)&&
        Number.isFinite(b.x)&&Number.isFinite(b.y)&&Number.isFinite(b.z??0)&&
        Number.isFinite(b.vx)&&Number.isFinite(b.vy)&&Number.isFinite(b.vz??0)))
      throw new RangeError('Expected finite orbits and positive masses and radii')
  }
  let dt=limit
  for(let i=0;i<bodies.length-1;i++)for(let j=i+1;j<bodies.length;j++){
    const a=bodies[i],b=bodies[j]
    const x=b.x-a.x,y=b.y-a.y,z=(b.z??0)-(a.z??0)
    const separation=Math.hypot(x,y,z),touch=a.radius+b.radius
    const radius=Math.max(separation,touch),softRadius=Math.hypot(radius,softening)
    dt=Math.min(dt,.04*softRadius*Math.sqrt(softRadius/(gravity*(a.mass+b.mass))))
    const closing=-(x*(b.vx-a.vx)+y*(b.vy-a.vy)+z*((b.vz??0)-(a.vz??0)))
    if(closing>0&&separation>touch)dt=Math.min(dt,.35*radius*separation/closing)
  }
  if(!(dt>0))throw new RangeError('Orbital step exceeds numeric range')
  return dt
}
