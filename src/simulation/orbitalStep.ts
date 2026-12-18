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
 * share the same calculation. Constant-velocity sweeps may use the entire limit.
 *
 * Pairs are first screened with squared separations, multiplications only. Both limits of a pair are monotone in the
 * squared separation, so a relative margin of 1e-6 (far above the few-ulp gap between `Math.hypot` and the squared
 * form) rejects only pairs that cannot lower the running minimum. Pairs that pass use the exact expressions below, so
 * the result is the same, bit for bit, as evaluating every pair (`orbitalStepLimitReference`; docs/sim-0290.md §3). */
export function orbitalStepLimit(bodies:readonly OrbitalBody[],
    {gravity,softening=0}:{gravity:number,softening?:number},limit:number) {
  checkLimit(gravity,softening,limit)
  if(!gravity||limit===0)return limit
  const n=bodies.length
  const x=new Float64Array(n),y=new Float64Array(n),z=new Float64Array(n)
  const vx=new Float64Array(n),vy=new Float64Array(n),vz=new Float64Array(n),m=new Float64Array(n),r=new Float64Array(n)
  for(let i=0;i<n;i++){
    const b=bodies[i]
    checkBody(b)
    x[i]=b.x;y[i]=b.y;z[i]=b.z??0;vx[i]=b.vx;vy[i]=b.vy;vz[i]=b.vz??0;m[i]=b.mass;r[i]=b.radius
  }
  const soft2=softening*softening,margin=1+1e-6
  let dt=limit
  for(let i=0;i<n-1;i++){
    const xi=x[i],yi=y[i],zi=z[i],ri=r[i],mi=m[i],ui=vx[i],wi=vy[i],qi=vz[i]
    for(let j=i+1;j<n;j++){
      const dx=x[j]-xi,dy=y[j]-yi,dz=z[j]-zi
      const d2=dx*dx+dy*dy+dz*dz,touch=ri+r[j],touch2=touch*touch
      // Gravitational limit .04 s^1.5/sqrt(G M) < dt  <=>  s^6 < (dt/.04)^4 (G M)^2, with s^2 = max(d, touch)^2 + eps^2.
      const s2=(d2>touch2?d2:touch2)+soft2,q=dt/.04,k=q*q*gravity*(mi+m[j]),kk=k*k,s6=s2*s2*s2
      // Outside the normal range of the screen (overflow, underflow) the pair is evaluated exactly.
      let near=s6<=kk*margin||!(d2<Infinity&&s6<Infinity&&kk>1e-290&&kk<Infinity)
      if(!near){
        // Approach limit .35 d^2/closing < dt, only while separated.
        const closing=-(dx*(vx[j]-ui)+dy*(vy[j]-wi)+dz*(vz[j]-qi))
        near=closing>0&&d2*margin>touch2&&.35*d2<=dt*closing*margin
      }
      if(near)dt=pairLimit(bodies[i],bodies[j],gravity,softening,dt)
    }
  }
  if(!(dt>0))throw new RangeError('Orbital step exceeds numeric range')
  return dt
}

/** orbitalStepLimit without the screen: every pair through the exact expressions. Kept as the reference of the
 * bit-for-bit tests and for callers that want the plain O(N^2) loop. */
export function orbitalStepLimitReference(bodies:readonly OrbitalBody[],
    {gravity,softening=0}:{gravity:number,softening?:number},limit:number) {
  checkLimit(gravity,softening,limit)
  if(!gravity||limit===0)return limit
  for(const b of bodies)checkBody(b)
  let dt=limit
  for(let i=0;i<bodies.length-1;i++)for(let j=i+1;j<bodies.length;j++)dt=pairLimit(bodies[i],bodies[j],gravity,softening,dt)
  if(!(dt>0))throw new RangeError('Orbital step exceeds numeric range')
  return dt
}

function checkLimit(gravity:number,softening:number,limit:number) {
  if(!(Number.isFinite(gravity)&&gravity>=0&&Number.isFinite(softening)&&softening>=0&&
      Number.isFinite(limit)&&limit>=0))throw new RangeError('Expected finite non-negative gravity, softening and time limit')
}

function checkBody(b:OrbitalBody) {
  if(!(b.mass>0&&Number.isFinite(b.mass)&&b.radius>0&&Number.isFinite(b.radius)&&
      Number.isFinite(b.x)&&Number.isFinite(b.y)&&Number.isFinite(b.z??0)&&
      Number.isFinite(b.vx)&&Number.isFinite(b.vy)&&Number.isFinite(b.vz??0)))
    throw new RangeError('Expected finite orbits and positive masses and radii')
}

/** The exact pair expressions of the 0.28 limit, unchanged. */
function pairLimit(a:OrbitalBody,b:OrbitalBody,gravity:number,softening:number,dt:number) {
  const x=b.x-a.x,y=b.y-a.y,z=(b.z??0)-(a.z??0)
  const separation=Math.hypot(x,y,z),touch=a.radius+b.radius
  const radius=Math.max(separation,touch),softRadius=Math.hypot(radius,softening)
  dt=Math.min(dt,.04*softRadius*Math.sqrt(softRadius/(gravity*(a.mass+b.mass))))
  const closing=-(x*(b.vx-a.vx)+y*(b.vy-a.vy)+z*((b.vz??0)-(a.vz??0)))
  if(closing>0&&separation>touch)dt=Math.min(dt,.35*radius*separation/closing)
  return dt
}
