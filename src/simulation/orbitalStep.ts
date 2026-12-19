import type {OrbitalBody} from './collisions'
import {contactSweep} from './contactSweep'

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
 * the result is the same, bit for bit, as evaluating every pair (`orbitalStepLimitReference`; docs/sim-0290.md §3).
 *
 * `passiveIds` (0.30, docs/sim-0300.md §1) leaves out the pairs in which both bodies are passive, as passive bodies of
 * the collision solver never touch each other. Each remaining pair is a minimum of terms that do not depend on the
 * order of the loop, so the result equals `orbitalStepLimitReference` with the same `passiveIds`, bit for bit. Without
 * the option every pair is evaluated as before. */
export function orbitalStepLimit(bodies:readonly OrbitalBody[],
    {gravity,softening=0,passiveIds}:StepLimitOptions,limit:number) {
  checkLimit(gravity,softening,limit)
  if(!gravity||limit===0)return limit
  const n=bodies.length
  if(passiveIds!==undefined)return screenedWithPassive(bodies,gravity,softening,limit,passiveIds)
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
    {gravity,softening=0,passiveIds}:StepLimitOptions,limit:number) {
  checkLimit(gravity,softening,limit)
  if(!gravity||limit===0)return limit
  for(const b of bodies)checkBody(b)
  const passive=passiveIds===undefined?undefined:new Set(passiveIds)
  let dt=limit
  for(let i=0;i<bodies.length-1;i++)for(let j=i+1;j<bodies.length;j++){
    if(passive&&passive.has(bodies[i].id)&&passive.has(bodies[j].id))continue
    dt=pairLimit(bodies[i],bodies[j],gravity,softening,dt)
  }
  if(!(dt>0))throw new RangeError('Orbital step exceeds numeric range')
  return dt
}

export interface StepLimitOptions {
  /** Gravitational constant in the bodies' units, L^3/(M s^2). Zero returns the limit unchanged. */
  gravity:number
  /** Plummer softening length L. Default 0. */
  softening?:number
  /** Bodies whose pairs with each other are skipped (both passive). Pairs with at least one other body are kept. */
  passiveIds?:readonly number[]
}

/** The screened loop over the pairs that are not both passive: every non-passive body against all others in input
 * order, then nothing between passive bodies. The screen and the exact expressions are those of the full loop. */
function screenedWithPassive(bodies:readonly OrbitalBody[],gravity:number,softening:number,limit:number,passiveIds:readonly number[]) {
  const n=bodies.length,passive=new Set(passiveIds)
  const x=new Float64Array(n),y=new Float64Array(n),z=new Float64Array(n)
  const vx=new Float64Array(n),vy=new Float64Array(n),vz=new Float64Array(n),m=new Float64Array(n),r=new Float64Array(n)
  const solid:number[]=[],isPassive=new Uint8Array(n)
  for(let i=0;i<n;i++){
    const b=bodies[i]
    checkBody(b)
    x[i]=b.x;y[i]=b.y;z[i]=b.z??0;vx[i]=b.vx;vy[i]=b.vy;vz[i]=b.vz??0;m[i]=b.mass;r[i]=b.radius
    if(passive.has(b.id))isPassive[i]=1;else solid.push(i)
  }
  const soft2=softening*softening,margin=1+1e-6
  let dt=limit
  for(let a=0;a<solid.length;a++){
    const i=solid[a],xi=x[i],yi=y[i],zi=z[i],ri=r[i],mi=m[i],ui=vx[i],wi=vy[i],qi=vz[i]
    for(let j=0;j<n;j++){
      // A solid pair is visited once, from its earlier solid.
      if(j===i||(j<i&&!isPassive[j]))continue
      const dx=x[j]-xi,dy=y[j]-yi,dz=z[j]-zi
      const d2=dx*dx+dy*dy+dz*dz,touch=ri+r[j],touch2=touch*touch
      const s2=(d2>touch2?d2:touch2)+soft2,q=dt/.04,k=q*q*gravity*(mi+m[j]),kk=k*k,s6=s2*s2*s2
      let near=s6<=kk*margin||!(d2<Infinity&&s6<Infinity&&kk>1e-290&&kk<Infinity)
      if(!near){
        const closing=-(dx*(vx[j]-ui)+dy*(vy[j]-wi)+dz*(vz[j]-qi))
        near=closing>0&&d2*margin>touch2&&.35*d2<=dt*closing*margin
      }
      // pairLimit takes the pair in input order, as the reference does.
      if(near)dt=j<i?pairLimit(bodies[j],bodies[i],gravity,softening,dt):pairLimit(bodies[i],bodies[j],gravity,softening,dt)
    }
  }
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

/** Structure-of-arrays bodies of `stepLimitSlots`; missing depth arrays are zero. */
export interface StepLimitArrays {
  x:ArrayLike<number>, y:ArrayLike<number>, z:ArrayLike<number>|null, vx:ArrayLike<number>, vy:ArrayLike<number>, vz:ArrayLike<number>|null
  m:ArrayLike<number>, r:ArrayLike<number>
}

/**
 * orbitalStepLimit over slots of structure-of-arrays bodies, for the collision stepper's `run` (0.31,
 * docs/sim-0310.md §1). `slots` lists the bodies in order; `passive` (indexed by slot, or null) skips the pairs in
 * which both are passive. The screen and the exact pair expressions are those of orbitalStepLimit, so the result equals
 * orbitalStepLimit of the same bodies (with `passiveIds` naming the passive slots when `passive` is given), bit for
 * bit. Inputs are trusted (no validation).
 *
 * 0.39: from `contactSweep.cells` slots on, the pairs come from `cellLimit` instead of the loop over every pair: the
 * result is the minimum of terms that do not depend on the order of the pairs, and only pairs that can lower it are
 * left out, so it is the same, bit for bit (tests/unit/collisions-0390.spec.ts).
 * @internal
 */
export function stepLimitSlots(a:StepLimitArrays,slots:ArrayLike<number>,count:number,passive:ArrayLike<number>|null,
    gravity:number,softening:number,limit:number) {
  checkLimit(gravity,softening,limit)
  if(!gravity||limit===0)return limit
  if(count>=contactSweep.cells){
    const found=cellLimit(a,slots,count,passive,gravity,softening,limit)
    if(found!==-1){
      if(!(found>0))throw new RangeError('Orbital step exceeds numeric range')
      return found
    }
  }
  const {x,y,z,vx,vy,vz,m,r}=a,soft2=softening*softening,margin=1+1e-6
  let dt=limit
  for(let p=0;p<count;p++){
    const i=slots[p]
    if(passive&&passive[i])continue
    const xi=x[i],yi=y[i],zi=z?z[i]:0,ri=r[i],mi=m[i],ui=vx[i],wi=vy[i],qi=vz?vz[i]:0
    for(let q=0;q<count;q++){
      const j=slots[q]
      // A pair of non-passive bodies is visited once, from the earlier one; passive bodies only from non-passive ones.
      if(q===p||(q<p&&!(passive&&passive[j])))continue
      const dx=x[j]-xi,dy=y[j]-yi,dz=(z?z[j]:0)-zi
      const d2=dx*dx+dy*dy+dz*dz,touch=ri+r[j],touch2=touch*touch
      const s2=(d2>touch2?d2:touch2)+soft2,k0=dt/.04,k=k0*k0*gravity*(mi+m[j]),kk=k*k,s6=s2*s2*s2
      let near=s6<=kk*margin||!(d2<Infinity&&s6<Infinity&&kk>1e-290&&kk<Infinity)
      if(!near){
        const closing=-(dx*(vx[j]-ui)+dy*(vy[j]-wi)+dz*((vz?vz[j]:0)-qi))
        near=closing>0&&d2*margin>touch2&&.35*d2<=dt*closing*margin
      }
      if(near)dt=q<p?pairLimitAt(a,j,i,gravity,softening,dt):pairLimitAt(a,i,j,gravity,softening,dt)
    }
  }
  if(!(dt>0))throw new RangeError('Orbital step exceeds numeric range')
  return dt
}

/** pairLimit on slots i (earlier) and j of structure-of-arrays bodies: the same expressions, operand for operand. */
function pairLimitAt(s:StepLimitArrays,i:number,j:number,gravity:number,softening:number,dt:number) {
  const {x:X,y:Y,z:Z,vx:VX,vy:VY,vz:VZ,m,r}=s
  const x=X[j]-X[i],y=Y[j]-Y[i],z=(Z?Z[j]:0)-(Z?Z[i]:0)
  const separation=Math.hypot(x,y,z),touch=r[i]+r[j]
  const radius=Math.max(separation,touch),softRadius=Math.hypot(radius,softening)
  dt=Math.min(dt,.04*softRadius*Math.sqrt(softRadius/(gravity*(m[i]+m[j]))))
  const closing=-(x*(VX[j]-VX[i])+y*(VY[j]-VY[i])+z*((VZ?VZ[j]:0)-(VZ?VZ[i]:0)))
  if(closing>0&&separation>touch)dt=Math.min(dt,.35*radius*separation/closing)
  return dt
}

// Scratch of cellLimit, grown on demand (one call runs at a time).
let cellPosition=new Int32Array(0),cellHeavy=new Uint8Array(0),cellLight=new Int32Array(0),cellOf=new Int32Array(0)
let cellStart=new Int32Array(0),cellItem=new Int32Array(0)

/** The screen and the exact pair terms of the loop in stepLimitSlots for slots i and j, i first in slot order when
 * `first`: min(dt, the pair's terms), or dt when the screen shows the pair cannot lower it. */
function screenPair(a:StepLimitArrays,i:number,j:number,first:boolean,gravity:number,softening:number,soft2:number,dt:number) {
  const {x,y,z,vx,vy,vz,m,r}=a,margin=1+1e-6
  const dx=x[j]-x[i],dy=y[j]-y[i],dz=(z?z[j]:0)-(z?z[i]:0)
  const d2=dx*dx+dy*dy+dz*dz,touch=r[i]+r[j],touch2=touch*touch
  const s2=(d2>touch2?d2:touch2)+soft2,k0=dt/.04,k=k0*k0*gravity*(m[i]+m[j]),kk=k*k,s6=s2*s2*s2
  let near=s6<=kk*margin||!(d2<Infinity&&s6<Infinity&&kk>1e-290&&kk<Infinity)
  if(!near){
    const closing=-(dx*(vx[j]-vx[i])+dy*(vy[j]-vy[i])+dz*((vz?vz[j]:0)-(vz?vz[i]:0)))
    near=closing>0&&d2*margin>touch2&&.35*d2<=dt*closing*margin
  }
  return near?first?pairLimitAt(a,i,j,gravity,softening,dt):pairLimitAt(a,j,i,gravity,softening,dt):dt
}

/**
 * stepLimitSlots by cells (0.39): the minimum over the same pairs, less pairs whose terms cannot be below it. -1 when
 * the scene is outside what the bounds below cover (a non-finite value, a mass that is not positive, an extent or a
 * cut-off that overflows); the caller then runs the loop.
 *
 * A pair's gravitational term .04 s^1.5 / √(G (m_i + m_j)) has s ≥ d, its approach term .35 d² / closing (only while
 * d > r_i + r_j) has closing ≤ d |v_i − v_j|. Below dt they need d³ < (dt / .04)² G (m_i + m_j) or d < dt |v_i − v_j| / .35.
 * Bodies heavier than 8 times the mean mass (a star among planets) are tested against every slot. Among the others,
 * with m_L the largest mass and |v − c| ≤ V (c the middle of their velocity box), a pair can lower dt only within
 * C = max(∛((dt / .04)² 2 G m_L), 2 V dt / .35), taken 1.001 times larger against rounding; they go into cells of at
 * least C (fewer than 2 per body), and each body is tested against the 3^dims cells around its own.
 */
function cellLimit(a:StepLimitArrays,slots:ArrayLike<number>,count:number,passive:ArrayLike<number>|null,gravity:number,softening:number,limit:number) {
  const {x,y,z,vx,vy,vz,m,r}=a,soft2=softening*softening
  let top=0,total=0,lightest=Infinity
  for(let p=0;p<count;p++){
    const i=slots[p]
    if(!(Number.isFinite(x[i]+y[i]+(z?z[i]:0)+vx[i]+vy[i]+(vz?vz[i]:0)+r[i])&&r[i]>=0&&m[i]>0&&m[i]<Infinity))return -1
    if(i>top)top=i
    total+=m[i]
    if(m[i]<lightest)lightest=m[i]
  }
  const heavy=8*(total/count)
  if(!(gravity*lightest>0&&gravity*2*total<Infinity))return -1
  if(cellPosition.length<=top){cellPosition=new Int32Array(2*top+2);cellHeavy=new Uint8Array(2*top+2)}
  if(cellLight.length<count){cellLight=new Int32Array(2*count);cellOf=new Int32Array(2*count);cellItem=new Int32Array(2*count)}
  const position=cellPosition,isHeavy=cellHeavy,light=cellLight
  let lights=0
  for(let p=0;p<count;p++){const i=slots[p];position[i]=p;isHeavy[i]=m[i]>heavy?1:0;if(!isHeavy[i])light[lights++]=i}
  let dt=limit
  // Heavy bodies against every slot; a pair of two heavy bodies once, from the earlier.
  if(lights<count)for(let p=0;p<count;p++){
    const i=slots[p]
    if(!isHeavy[i])continue
    const quiet=!!(passive&&passive[i])
    for(let q=0;q<count;q++){
      const j=slots[q]
      if(q===p||(isHeavy[j]&&q<p)||(quiet&&passive![j]))continue
      dt=screenPair(a,i,j,p<q,gravity,softening,soft2,dt)
    }
  }
  if(lights<2)return dt
  let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity,z0=Infinity,z1=-Infinity
  let u0=Infinity,u1=-Infinity,w0=Infinity,w1=-Infinity,q0=Infinity,q1=-Infinity,mass=0
  for(let k=0;k<lights;k++){
    const i=light[k],zi=z?z[i]:0,qi=vz?vz[i]:0
    if(x[i]<x0)x0=x[i];if(x[i]>x1)x1=x[i];if(y[i]<y0)y0=y[i];if(y[i]>y1)y1=y[i];if(zi<z0)z0=zi;if(zi>z1)z1=zi
    if(vx[i]<u0)u0=vx[i];if(vx[i]>u1)u1=vx[i];if(vy[i]<w0)w0=vy[i];if(vy[i]>w1)w1=vy[i];if(qi<q0)q0=qi;if(qi>q1)q1=qi
    if(m[i]>mass)mass=m[i]
  }
  const cu=(u0+u1)/2,cw=(w0+w1)/2,cq=(q0+q1)/2
  let speed=0
  for(let k=0;k<lights;k++){
    const i=light[k],s=Math.hypot(vx[i]-cu,vy[i]-cw,(vz?vz[i]:0)-cq)
    if(s>speed)speed=s
  }
  const k0=dt/.04,reach=1.001*Math.max(Math.cbrt(k0*k0*2*gravity*mass),2*speed*dt/.35)
  const ex=x1-x0,ey=y1-y0,ez=z1-z0
  if(!(reach<Infinity&&ex<Infinity&&ey<Infinity&&ez<Infinity))return -1
  // Cells of at least `reach`, doubled until there are fewer than 2 per body.
  let side=Math.max(reach,Math.max(ex,ey,ez)/(2*lights),1e-300),nx=0,ny=0,nz=0
  for(;;){
    nx=Math.floor(ex/side)+1;ny=Math.floor(ey/side)+1;nz=z?Math.floor(ez/side)+1:1
    if(nx*ny*nz<=2*lights+8)break
    side*=2
  }
  const cells=nx*ny*nz
  if(cellStart.length<cells+1)cellStart=new Int32Array(2*cells+2)
  const start=cellStart,item=cellItem,of=cellOf
  start.fill(0,0,cells+1)
  for(let k=0;k<lights;k++){
    const i=light[k]
    const cx=Math.min(nx-1,Math.floor((x[i]-x0)/side)),cy=Math.min(ny-1,Math.floor((y[i]-y0)/side)),cz=z?Math.min(nz-1,Math.floor((z[i]-z0)/side)):0
    of[k]=(cz*ny+cy)*nx+cx
    start[of[k]+1]++
  }
  for(let c=0;c<cells;c++)start[c+1]+=start[c]
  for(let k=0;k<lights;k++)item[start[of[k]]++]=k
  for(let c=cells;c>0;c--)start[c]=start[c-1]
  start[0]=0
  for(let k=0;k<lights;k++){
    const i=light[k]
    if(passive&&passive[i])continue
    const c=of[k],cx=c%nx,cy=Math.floor(c/nx)%ny,cz=Math.floor(c/(nx*ny)),p=position[i]
    for(let gz=cz>0?cz-1:0;gz<=cz+1&&gz<nz;gz++)for(let gy=cy>0?cy-1:0;gy<=cy+1&&gy<ny;gy++){
      const row=(gz*ny+gy)*nx
      for(let e=start[row+(cx>0?cx-1:0)],end=start[row+(cx+1<nx?cx+2:cx+1)];e<end;e++){
        const other=item[e]
        if(other===k)continue
        const j=light[other],q=position[j]
        // A pair of two non-passive bodies once, from the earlier; a passive body only from the non-passive one.
        if(q<p&&!(passive&&passive[j]))continue
        dt=screenPair(a,i,j,p<q,gravity,softening,soft2,dt)
      }
    }
  }
  return dt
}
