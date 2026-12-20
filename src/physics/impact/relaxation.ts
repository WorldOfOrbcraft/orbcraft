/** Relaxation of a rotating, self-gravitating HydroState. SI, deterministic, no wall clock and no randomness.
 * Every function reads its input and returns detached data; a HydroState is never mutated.
 * Rotation is always measured about the centre of mass with the total momentum removed, so L = Σ m (x-c)×(v-v_c)
 * and the rigid spin ω = I⁺L does not depend on where the body sits or how fast it drifts.
 * Damping acts only on the part of the velocity that is neither the centre-of-mass drift nor the rigid spin, hence
 * it removes kinetic energy and nothing else: mass, linear momentum and angular momentum are untouched.
 * Nothing here proves that a body is a physical planet. Convergence means the stated criteria were met by this
 * particle set at this smoothing length; the pairwise gravity pass is O(N²) with softening h/2, as in hydro.ts. */
import {inspectHydro,stepHydro,type HydroState} from './hydro'
import type {ImpactVector} from './offline'

type V=ImpactVector
const zero=():V=>[0,0,0]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const norm=(a:V)=>Math.sqrt(dot(a,a))
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const add=(a:V,b:V):V=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]]
const scale=(a:V,k:number):V=>[a[0]*k,a[1]*k,a[2]*k]
const positive=(v:number)=>Number.isFinite(v)&&v>0
const finite3=(v:unknown):v is V=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)
const bad=(what:string):never=>{throw new RangeError(`Relaxation: ${what}`)}

/* ---- 1. frame and rigid-spin measurement -------------------------------------------------------------- */
export interface RigidFrame{
  massKg:number
  centreM:V
  velocityMs:V
  /** About the centre of mass, with the centre-of-mass velocity removed. */
  angularMomentumKgM2S:V
  /** Row-major 3×3 inertia tensor about the centre of mass. */
  inertiaTensorKgM2:number[]
  /** Ascending principal moments and the matching unit axes. */
  principalKgM2:V
  axes:[V,V,V]
  /** I⁺ L: the angular velocity of the rigid rotation that carries the measured L. */
  omegaRadS:V
  rotationalJ:number
  /** Kinetic energy of everything that is neither drift nor rigid spin. */
  relativeKineticJ:number
  translationalJ:number
  /** Σ m |x - c|², kg m². */
  traceInertiaKgM2:number
  /** √(5/3 ⟨|x-c|²⟩): the radius of the uniform sphere with the same second moment. A scale, not a surface. */
  scaleRadiusM:number
  /** √(G M / R³) for scaleRadiusM; null when gravity is zero. */
  breakupRadS:number|null
  /** |ω| over breakupRadS; null when gravity is zero. */
  breakupFraction:number|null
}
function jacobi(m:readonly number[]):{values:V,axes:[V,V,V]}{
  const a=[[m[0],m[1],m[2]],[m[3],m[4],m[5]],[m[6],m[7],m[8]]],v=[[1,0,0],[0,1,0],[0,0,1]]
  const tiny=1e-30*m.reduce((s,x)=>s+x*x,0)
  for(let sweep=0;sweep<60;sweep++){
    if(a[0][1]**2+a[0][2]**2+a[1][2]**2<=tiny)break
    for(const [p,q] of [[0,1],[0,2],[1,2]]){
      if(!a[p][q])continue
      const theta=(a[q][q]-a[p][p])/(2*a[p][q])
      const t=(theta<0?-1:1)/(Math.abs(theta)+Math.sqrt(theta*theta+1))
      const c=1/Math.sqrt(t*t+1),s=t*c,app=a[p][p],aqq=a[q][q],apq=a[p][q]
      a[p][p]=app-t*apq;a[q][q]=aqq+t*apq;a[p][q]=a[q][p]=0
      const r=3-p-q,arp=a[r][p],arq=a[r][q]
      a[r][p]=a[p][r]=c*arp-s*arq
      a[r][q]=a[q][r]=s*arp+c*arq
      for(let k=0;k<3;k++){
        const vp=v[k][p],vq=v[k][q]
        v[k][p]=c*vp-s*vq;v[k][q]=s*vp+c*vq
      }
    }
  }
  const order=[0,1,2].sort((i,j)=>a[i][i]-a[j][j])
  const axes=order.map(i=>{
    const e:V=[v[0][i],v[1][i],v[2][i]]
    const big=e.reduce((best,x,k)=>Math.abs(x)>Math.abs(e[best])+1e-12?k:best,0)
    return e[big]<0?scale(e,-1):e
  }) as [V,V,V]
  return {values:order.map(i=>a[i][i]) as V,axes}
}
/** Pseudo-inverse product I⁺ L: axes with no inertia carry no spin. */
function applyInverse(values:V,axes:[V,V,V],L:V):V{
  const w=zero()
  for(let k=0;k<3;k++)if(values[k]>1e-12*values[2]){
    const c=dot(axes[k],L)/values[k]
    for(let i=0;i<3;i++)w[i]+=c*axes[k][i]
  }
  return w
}
const applyTensor=(I:readonly number[],w:V):V=>[
  I[0]*w[0]+I[1]*w[1]+I[2]*w[2],I[3]*w[0]+I[4]*w[1]+I[5]*w[2],I[6]*w[0]+I[7]*w[1]+I[8]*w[2]]
function checkParticles(s:HydroState){
  if(!s||!Array.isArray(s.particles)||!s.particles.length)bad('state has no particles')
  if(!Number.isFinite(s.gravity)||s.gravity<0)bad('invalid gravity constant')
  for(const q of s.particles)if(!positive(q.massKg)||!finite3(q.positionM)||!finite3(q.velocityMs))bad('invalid particle')
}
function measure(s:HydroState):RigidFrame{
  checkParticles(s)
  let M=0
  const c=zero(),p=zero()
  for(const q of s.particles){
    M+=q.massKg
    for(let k=0;k<3;k++){c[k]+=q.massKg*q.positionM[k];p[k]+=q.massKg*q.velocityMs[k]}
  }
  const centre=scale(c,1/M),vcm=scale(p,1/M)
  const L=zero(),I=new Array<number>(9).fill(0)
  let trace=0,kinetic=0
  for(const q of s.particles){
    const x=sub(q.positionM,centre),u=sub(q.velocityMs,vcm),m=q.massKg,r2=dot(x,x)
    const l=cross(x,u)
    for(let k=0;k<3;k++)L[k]+=m*l[k]
    trace+=m*r2
    kinetic+=.5*m*dot(u,u)
    for(let a=0;a<3;a++)for(let b=0;b<3;b++)I[3*a+b]+=m*((a===b?r2:0)-x[a]*x[b])
  }
  const {values,axes}=jacobi(I),omega=applyInverse(values,axes,L)
  const rotational=.5*dot(omega,L),radius=Math.sqrt(5/3*trace/M)
  const breakup=s.gravity>0&&radius>0?Math.sqrt(s.gravity*M/radius**3):null
  return {massKg:M,centreM:centre,velocityMs:vcm,angularMomentumKgM2S:L,inertiaTensorKgM2:I,principalKgM2:values,axes,
    omegaRadS:omega,rotationalJ:rotational,relativeKineticJ:Math.max(0,kinetic-rotational),
    translationalJ:.5*M*dot(vcm,vcm),traceInertiaKgM2:trace,scaleRadiusM:radius,breakupRadS:breakup,
    breakupFraction:breakup?norm(omega)/breakup:null}
}
/** 1. Centre of mass, drift, L about the centre, inertia, rigid spin ω = I⁺L and the split of kinetic energy. */
export function frameOf(state:HydroState):RigidFrame{
  return measure(state)
}

/* ---- 2. frame removal --------------------------------------------------------------------------------- */
export interface FrameRemoval{
  state:HydroState
  removed:{centreM:V;velocityMs:V;omegaRadS:V;translationalJ:number;rotationalJ:number}
}
/** 2. Move the centre of mass to the origin and stop its drift. With `rotation` the rigid spin ω = I⁺L is also taken
 * out, which sets L to zero (up to the part of L that cannot be a rigid rotation) and does NOT conserve energy;
 * the removed energies are returned so the caller can account for them. Thermal energy and time are kept. */
export function removeFrame(state:HydroState,options:{translation?:boolean;rotation?:boolean}={}):FrameRemoval{
  const f=measure(state),translation=options.translation??true,rotation=options.rotation??false
  const out=structuredClone(state)
  const w=rotation?f.omegaRadS:zero()
  for(const q of out.particles){
    const x=sub(q.positionM,f.centreM)
    q.velocityMs=sub(sub(q.velocityMs,translation?f.velocityMs:zero()),cross(w,x))
    q.positionM=translation?x:q.positionM
  }
  return {state:out,removed:{centreM:translation?f.centreM:zero(),velocityMs:translation?f.velocityMs:zero(),omegaRadS:w,
    translationalJ:translation?f.translationalJ:0,rotationalJ:rotation?f.rotationalJ:0}}
}

/* ---- 3. spin-up with exact angular momentum ------------------------------------------------------------ */
export interface SpinSpec{omegaRadS?:V;angularMomentumKgM2S?:V}
export interface SpinUp{state:HydroState;before:RigidFrame;after:RigidFrame;deltaKineticJ:number}
/** 3. Replace the rigid-rotation part of the velocity field. Give either the target ω or the target L about the
 * centre of mass; L is solved as ω = I⁺L. The non-rigid velocities and the drift are kept, so after the call
 * L = I ω to rounding. A target L that no rigid rotation of this body can carry is refused, not approximated. */
export function spinUp(state:HydroState,spec:SpinSpec):SpinUp{
  if(!spec||(spec.omegaRadS===undefined)===(spec.angularMomentumKgM2S===undefined))
    bad('give exactly one of omegaRadS and angularMomentumKgM2S')
  const before=measure(state)
  let w:V
  if(spec.omegaRadS!==undefined){
    if(!finite3(spec.omegaRadS))bad('invalid omegaRadS')
    w=[...spec.omegaRadS]
  }else{
    const L=spec.angularMomentumKgM2S!
    if(!finite3(L))bad('invalid angularMomentumKgM2S')
    w=applyInverse(before.principalKgM2,before.axes,L)
    const back=applyTensor(before.inertiaTensorKgM2,w)
    if(norm(sub(back,L))>1e-9*(norm(L)+1e-300))bad('angular momentum is not a rigid rotation of this body')
  }
  const out=structuredClone(state)
  for(const q of out.particles){
    const x=sub(q.positionM,before.centreM)
    q.velocityMs=add(sub(q.velocityMs,cross(before.omegaRadS,x)),cross(w,x))
  }
  const after=measure(out)
  return {state:out,before,after,
    deltaKineticJ:after.rotationalJ+after.relativeKineticJ-before.rotationalJ-before.relativeKineticJ}
}

/* ---- length, acceleration and time scales ------------------------------------------------------------- */
interface Scales{lengthM:number;accelerationMs2:number;speedMs:number;timeS:number}
function scalesOf(s:HydroState,f:RigidFrame,soundMs:number):Scales{
  const R=f.scaleRadiusM||s.hM
  const g=s.gravity>0?s.gravity*f.massKg/(R*R):soundMs*soundMs/R
  const speed=Math.sqrt(g*R),time=speed>0?R/speed:Infinity
  return {lengthM:R,accelerationMs2:g,speedMs:speed,timeS:time}
}
const maxSound=(fields:readonly {soundSpeedMs:number}[])=>fields.reduce((m,x)=>Math.max(m,x.soundSpeedMs),0)

/* ---- 4. rotating-frame force residuals ----------------------------------------------------------------- */
type Report=ReturnType<typeof inspectHydro>
export interface ForceResiduals{
  omegaRadS:V
  /** Acceleration of each particle seen from the frame that rotates with ω about the centre of mass, m/s². */
  accelerationMs2:V[]
  magnitudeMs2:number[]
  rmsMs2:number
  maxMs2:number
  /** G M / R² from scaleRadiusM; for zero gravity c²/R with the largest sound speed. */
  scaleMs2:number
  relativeRms:number
  relativeMax:number
}
function residualsFrom(s:HydroState,report:Report,f:RigidFrame,omega:V):ForceResiduals{
  const acc:V[]=[],mag:number[]=[]
  let sum=0,max=0
  s.particles.forEach((q,i)=>{
    const x=sub(q.positionM,f.centreM),rel=sub(sub(q.velocityMs,f.velocityMs),cross(omega,x))
    // a_rot = a_inertial − 2 Ω×v_rel − Ω×(Ω×x)
    const a=sub(sub(report.acceleration[i],scale(cross(omega,rel),2)),cross(omega,cross(omega,x)))
    acc.push(a)
    const m=norm(a)
    mag.push(m)
    sum+=m*m
    max=Math.max(max,m)
  })
  const rms=Math.sqrt(sum/s.particles.length),g=scalesOf(s,f,maxSound(report.fields)).accelerationMs2
  const rel=(v:number)=>g>0?v/g:(v>0?Infinity:0)
  return {omegaRadS:[...omega],accelerationMs2:acc,magnitudeMs2:mag,rmsMs2:rms,maxMs2:max,scaleMs2:g,
    relativeRms:rel(rms),relativeMax:rel(max)}
}
/** 4. Per-particle residual of the equation of motion in the corotating frame: pressure, viscous and gravity
 * acceleration minus the centrifugal and Coriolis terms of the given ω (default: the rigid spin I⁺L). A body in
 * rigid rotation and force balance has zero residual and zero relative velocity. */
export function forceResiduals(state:HydroState,options:{omegaRadS?:V}={}):ForceResiduals{
  const report=inspectHydro(state),f=measure(state)
  const w=options.omegaRadS??f.omegaRadS
  if(!finite3(w))bad('invalid omegaRadS')
  return residualsFrom(state,report,f,w)
}

/* ---- 5. virial ---------------------------------------------------------------------------------------- */
export interface VirialReport{
  /** About the centre of mass. */
  kineticJ:number
  rotationalJ:number
  thermalJ:number
  potentialJ:number
  /** Σ m x·a_gravity with x from the centre of mass; negative for a bound body. */
  gravityVirialJ:number
  /** Σ m x·a for pressure and artificial viscosity; ≈ 3∫P dV for a free body. */
  hydroVirialJ:number
  /** 2K + Σ m x·a = ½ d²I/dt², I = Σ m|x|². Zero in equilibrium. */
  accelerationJ:number
  traceInertiaKgM2:number
  /** accelerationJ over |gravityVirialJ| (over 2K+|hydroVirialJ| for zero gravity); 0 when both vanish. */
  imbalance:number
  /** 2K / |W|; null when potentialJ is zero. */
  kineticOverPotential:number|null
}
function gravityAcceleration(s:HydroState):V[]{
  const p=s.particles,a=p.map(zero)
  if(!s.gravity)return a
  for(let i=0;i<p.length;i++)for(let j=0;j<i;j++){
    const r=sub(p[i].positionM,p[j].positionM),d2=dot(r,r)+.25*s.hM*s.hM,u=-s.gravity/Math.sqrt(d2)
    for(let k=0;k<3;k++){a[i][k]+=r[k]*u*p[j].massKg/d2;a[j][k]-=r[k]*u*p[i].massKg/d2}
  }
  return a
}
function virialFrom(s:HydroState,report:Report,f:RigidFrame):VirialReport{
  const ag=gravityAcceleration(s)
  let gw=0,hw=0
  s.particles.forEach((q,i)=>{
    const x=sub(q.positionM,f.centreM)
    gw+=q.massKg*dot(x,ag[i])
    hw+=q.massKg*dot(x,sub(report.acceleration[i],ag[i]))
  })
  const K=f.rotationalJ+f.relativeKineticJ,acc=2*K+gw+hw
  const denom=s.gravity>0?Math.abs(gw):2*K+Math.abs(hw)
  return {kineticJ:K,rotationalJ:f.rotationalJ,thermalJ:report.thermalJ,potentialJ:report.potentialJ,
    gravityVirialJ:gw,hydroVirialJ:hw,accelerationJ:acc,traceInertiaKgM2:f.traceInertiaKgM2,
    imbalance:denom>0?acc/denom:0,kineticOverPotential:report.potentialJ?2*K/Math.abs(report.potentialJ):null}
}
/** 5. Virial balance of the particle set about its centre of mass, split into spin, gravity and pressure parts. */
export function virial(state:HydroState):VirialReport{
  return virialFrom(state,inspectHydro(state),measure(state))
}

/* ---- 6. shape ----------------------------------------------------------------------------------------- */
export interface ShapeReport{
  principalKgM2:V
  /** Directions of the longest, middle and shortest semi-axis of the equivalent uniform ellipsoid. */
  axes:[V,V,V]
  /** a ≥ b ≥ c of the uniform ellipsoid with the same mass and inertia tensor, m. */
  semiAxesM:V
  /** 1 - c/a. */
  flattening:number
  /** (a²-b²)/(a²-c²): 0 for an oblate spheroid, 1 for a prolate one; null for a sphere. */
  triaxiality:number|null
  /** Angle between ω and the shortest axis, rad in [0, π/2]; null without spin. */
  spinAxisAngleRad:number|null
}
function shapeOf(f:RigidFrame):ShapeReport{
  const [I1,I2,I3]=f.principalKgM2,M=f.massKg
  const q=[5*(I2+I3-I1)/(2*M),5*(I1+I3-I2)/(2*M),5*(I1+I2-I3)/(2*M)]
  if(!(q[0]>0))bad('inertia is not that of an extended body')
  if(q[2]<-1e-9*q[0])bad('inconsistent principal moments')
  const semi=q.map(x=>Math.sqrt(Math.max(0,x))) as V
  const w=norm(f.omegaRadS)
  const span=q[0]-Math.max(0,q[2])
  return {principalKgM2:f.principalKgM2,axes:f.axes,semiAxesM:semi,flattening:1-semi[2]/semi[0],
    triaxiality:span>1e-12*q[0]?(q[0]-q[1])/span:null,
    spinAxisAngleRad:w>0?Math.acos(Math.min(1,Math.abs(dot(f.omegaRadS,f.axes[2]))/w)):null}
}
/** 6. Equivalent uniform ellipsoid from the inertia tensor, flattening, triaxiality and spin-axis alignment.
 * The tensor holds only second moments, so a layered or lumpy body maps to the ellipsoid of equal inertia. */
export function shape(state:HydroState):ShapeReport{
  return shapeOf(measure(state))
}

/* ---- 7. Maclaurin reference ---------------------------------------------------------------------------- */
/** Ω²/(πGρ) of the homogeneous incompressible Maclaurin spheroid with eccentricity e (Chandrasekhar 1969). */
export function maclaurinSpin(e:number):number{
  if(!(e>=0&&e<1))bad('eccentricity must be in [0,1)')
  if(e<.02)return 8*e*e/15+8*e**4/105
  const s=Math.sqrt(1-e*e)
  return 2*s*(3-2*e*e)*Math.asin(e)/e**3-6*(1-e*e)/(e*e)
}
/** Eccentricity at which Ω²/(πGρ) peaks (≈0.4493): no Maclaurin spheroid spins faster. */
export const MACLAURIN_PEAK_ECCENTRICITY=.92996
/** Eccentricity where the Jacobi ellipsoids branch off (≈0.8127, Ω²/(πGρ) ≈ 0.3742): beyond it the spheroid is secularly unstable. */
export const MACLAURIN_JACOBI_ECCENTRICITY=.81267
/** Inverse of maclaurinSpin on the oblate branch below the peak; bisection to full double precision. */
export function maclaurinEccentricity(spin:number):number{
  if(!Number.isFinite(spin)||spin<0)bad('spin parameter must be finite and non-negative')
  if(spin>maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY))bad('spin parameter exceeds the Maclaurin maximum')
  let lo=0,hi=MACLAURIN_PEAK_ECCENTRICITY
  for(let i=0;i<200&&hi-lo>1e-16;i++){
    const mid=(lo+hi)/2
    if(maclaurinSpin(mid)<spin)lo=mid
    else hi=mid
  }
  return (lo+hi)/2
}
export interface MaclaurinSpheroid{
  eccentricity:number
  /** Ω²/(πGρ). */
  spinParameter:number
  equatorialRadiusM:number
  polarRadiusM:number
  flattening:number
  /** Radius of the sphere of equal volume. */
  volumeRadiusM:number
  /** About the spin axis and about an equatorial axis. */
  polarInertiaKgM2:number
  equatorialInertiaKgM2:number
  angularMomentumKgM2S:number
  rotationalJ:number
  /** false beyond the Jacobi bifurcation, where a triaxial figure has lower energy at the same L. */
  secularlyStable:boolean
}
/** 7. Analytic reference for a uniform incompressible fluid of mass M and density ρ spinning at Ω. It is a yardstick
 * for the equivalent ellipsoid of a relaxed particle set, not a model of a compressible or layered planet. */
export function maclaurinSpheroid(input:{massKg:number;densityKgM3:number;gravityConstant:number;omegaRadS:number}):MaclaurinSpheroid{
  const {massKg:M,densityKgM3:rho,gravityConstant:G,omegaRadS:W}=input
  if(![M,rho,G].every(positive)||!Number.isFinite(W)||W<0)bad('invalid Maclaurin input')
  const kappa=W*W/(Math.PI*G*rho),e=maclaurinEccentricity(kappa)
  const Rv=Math.cbrt(3*M/(4*Math.PI*rho)),q=Math.sqrt(1-e*e)
  const a=Rv*Math.pow(q,-1/3),c=a*q,Iz=.4*M*a*a
  return {eccentricity:e,spinParameter:kappa,equatorialRadiusM:a,polarRadiusM:c,flattening:1-q,volumeRadiusM:Rv,
    polarInertiaKgM2:Iz,equatorialInertiaKgM2:.2*M*(a*a+c*c),angularMomentumKgM2S:Iz*W,rotationalJ:.5*Iz*W*W,
    secularlyStable:e<=MACLAURIN_JACOBI_ECCENTRICITY}
}

/* ---- 8. momentum-preserving damping -------------------------------------------------------------------- */
export interface Damping{
  state:HydroState
  /** Kinetic energy taken out of the relative motion, J ≥ 0. With `thermalize` it reappears as heat. */
  removedJ:number
  thermalizedJ:number
}
/** 8. Multiply the velocity relative to (drift + rigid spin) by 1-factor. Σ m u = 0 and Σ m x×u = 0 for that part,
 * so the total momentum, L about the centre and the spin energy are unchanged and the removed energy is exactly
 * ½(1-(1-factor)²) Σ m|u|². `thermalize` returns it to each particle's own internal energy instead of dropping it. */
export function dampRelative(state:HydroState,factor:number,options:{thermalize?:boolean}={}):Damping{
  if(!Number.isFinite(factor)||factor<0||factor>1)bad('damping factor must be in [0,1]')
  const f=measure(state),out=structuredClone(state),keep=1-factor,share=.5*(1-keep*keep)
  let removed=0
  out.particles.forEach(q=>{
    const x=sub(q.positionM,f.centreM),rigid=add(f.velocityMs,cross(f.omegaRadS,x))
    const u=sub(q.velocityMs,rigid),u2=dot(u,u)
    q.velocityMs=add(rigid,scale(u,keep))
    removed+=q.massKg*share*u2
    if(options.thermalize)q.energyJkg+=share*u2
  })
  return {state:out,removedJ:removed,thermalizedJ:options.thermalize?removed:0}
}

/* ---- 9. convergence ------------------------------------------------------------------------------------ */
export interface ConvergenceCriteria{
  /** Relative rms force residual. Default 0.05. */
  residualRms?:number
  /** Relative worst-particle residual. Default Infinity (off). */
  residualMax?:number
  /** |virial imbalance|. Default 0.02. */
  virialImbalance?:number
  /** Relative kinetic energy of the non-rigid motion over the energy scale max(|W|, U). Default 1e-4. */
  relativeMotion?:number
  /** |Δ flattening| since `previous`; only checked when a previous shape is given. Default 1e-3. */
  shapeChange?:number
}
export interface ConvergenceCheck{name:string;value:number;limit:number;ok:boolean}
export interface ConvergenceReport{
  converged:boolean
  checks:ConvergenceCheck[]
  residual:ForceResiduals
  virial:VirialReport
  frame:RigidFrame
  shape:ShapeReport|null
  relativeMotion:number
}
const DEFAULT_CRITERIA:Required<ConvergenceCriteria>={residualRms:.05,residualMax:Infinity,virialImbalance:.02,
  relativeMotion:1e-4,shapeChange:1e-3}
function criteriaOf(c:ConvergenceCriteria|undefined):Required<ConvergenceCriteria>{
  const out={...DEFAULT_CRITERIA}
  for(const [k,v] of Object.entries(c??{}) as [keyof ConvergenceCriteria,number|undefined][]){
    if(!(k in out))bad(`unknown criterion ${k}`)
    if(v===undefined)continue
    if(typeof v!=='number'||Number.isNaN(v)||v<0)bad(`criterion ${k} must be a non-negative number`)
    out[k]=v
  }
  return out
}
function evaluate(s:HydroState,criteria:Required<ConvergenceCriteria>,previous?:ShapeReport|null):ConvergenceReport{
  const report=inspectHydro(s),f=measure(s)
  const residual=residualsFrom(s,report,f,f.omegaRadS),vir=virialFrom(s,report,f)
  let sh:ShapeReport|null=null
  try{sh=shapeOf(f)}catch{sh=null}
  const energy=Math.max(Math.abs(report.potentialJ),report.thermalJ)
  const motion=energy>0?f.relativeKineticJ/energy:(f.relativeKineticJ>0?Infinity:0)
  const checks:ConvergenceCheck[]=[
    {name:'residualRms',value:residual.relativeRms,limit:criteria.residualRms,ok:false},
    {name:'residualMax',value:residual.relativeMax,limit:criteria.residualMax,ok:false},
    {name:'virialImbalance',value:Math.abs(vir.imbalance),limit:criteria.virialImbalance,ok:false},
    {name:'relativeMotion',value:motion,limit:criteria.relativeMotion,ok:false}]
  if(previous&&sh)checks.push({name:'shapeChange',value:Math.abs(sh.flattening-previous.flattening),
    limit:criteria.shapeChange,ok:false})
  for(const c of checks)c.ok=c.value<=c.limit
  return {converged:checks.every(c=>c.ok),checks,residual,virial:vir,frame:f,shape:sh,relativeMotion:motion}
}
/** 9. Evaluate the stated criteria on one state: relative force residual, virial imbalance, relative non-rigid
 * kinetic energy and, given a previous shape, the change in flattening. Every number is returned with its limit,
 * so a failure names the criterion. Limits of Infinity switch a criterion off; unknown names are refused. */
export function convergence(state:HydroState,criteria?:ConvergenceCriteria,previous?:ShapeReport|null):ConvergenceReport{
  return evaluate(state,criteriaOf(criteria),previous)
}

/* ---- 10. dynamic relaxation with budgets --------------------------------------------------------------- */
export interface RelaxBudget{
  /** Integrator steps taken by this call. Default 2000. */
  maxSteps?:number
  /** Simulated time added by this call. Default 40 dynamical times. */
  maxTimeS?:number
  /** |ΔL|/|L₀| (over M R v when L₀ = 0). Default 1e-6. */
  maxAngularMomentumDrift?:number
  /** |Δp| over M·v with v = √(G M/R) (or sound speed). Default 1e-8. */
  maxMomentumDrift?:number
  /** |energy residual| over the energy scale. Default 0.1. */
  maxEnergyResidual?:number
}
export interface RelaxOptions{
  /** Upper bound on one step; stepHydro still applies its own CFL limit. Default t_dyn/20. */
  maxStepS?:number
  /** e-folding rate of the non-rigid motion, 1/s. Default 1/t_dyn. */
  dampingRatePerS?:number
  /** 'exact' re-imposes the initial L after every step; 'track' only reports the drift. Default 'exact'. */
  angularMomentum?:'exact'|'track'
  criteria?:ConvergenceCriteria
  /** Evaluate budgets and convergence every this many steps. Default 10. */
  checkEvery?:number
  /** Successive passing checks required. Default 2. */
  consecutive?:number
  budget?:RelaxBudget
  thermalize?:boolean
}
export interface LedgerFlows{dampedJ?:number;correctedJ?:number;thermalizedJ?:number}
export interface Ledger{
  massDriftKg:number
  momentumDriftKgMs:V
  momentumDriftRelative:number
  angularMomentumDrift:V
  angularMomentumDriftRelative:number
  initialJ:number
  finalJ:number
  dampedJ:number
  correctedJ:number
  thermalizedJ:number
  /** (finalJ-initialJ) + dampedJ - thermalizedJ - correctedJ: what the integrator itself created or lost. */
  residualJ:number
  residualRelative:number
}
function ledgerOf(a:HydroState,b:HydroState,ra:Report,rb:Report,fa:RigidFrame,fb:RigidFrame,flows:LedgerFlows):Ledger{
  const damped=flows.dampedJ??0,corrected=flows.correctedJ??0,thermalized=flows.thermalizedJ??0
  const sc=scalesOf(a,fa,maxSound(ra.fields))
  const dp=sub(rb.momentum,ra.momentum),dL=sub(fb.angularMomentumKgM2S,fa.angularMomentumKgM2S)
  const L0=norm(fa.angularMomentumKgM2S),pScale=fa.massKg*sc.speedMs,lScale=L0>0?L0:fa.massKg*sc.lengthM*sc.speedMs
  // damping removes damped J and, when thermalized, puts thermalized J back into U, so only the difference leaves the total
  const residual=rb.totalJ-ra.totalJ+damped-thermalized-corrected
  const energy=Math.max(Math.abs(ra.potentialJ),ra.thermalJ)
  return {massDriftKg:fb.massKg-fa.massKg,momentumDriftKgMs:dp,momentumDriftRelative:pScale>0?norm(dp)/pScale:norm(dp),
    angularMomentumDrift:dL,angularMomentumDriftRelative:lScale>0?norm(dL)/lScale:norm(dL),
    initialJ:ra.totalJ,finalJ:rb.totalJ,dampedJ:damped,correctedJ:corrected,thermalizedJ:thermalized,residualJ:residual,
    residualRelative:energy>0?residual/energy:residual}
}
/** Conservation budget between two states of the same body. `flows` name the energy that was deliberately removed
 * (dampedJ), put back as heat (thermalizedJ) or added by re-imposing L (correctedJ); the remainder is the
 * integrator's own error, which for gravity is truncation error, not an exact invariant. */
export function ledger(before:HydroState,after:HydroState,flows:LedgerFlows={}):Ledger{
  return ledgerOf(before,after,inspectHydro(before),inspectHydro(after),measure(before),measure(after),flows)
}
export interface RelaxSample{
  steps:number
  timeS:number
  relativeResidual:number
  virialImbalance:number
  relativeMotion:number
  flattening:number|null
  angularMomentumDriftRelative:number
  energyResidualRelative:number
  converged:boolean
}
export interface RelaxResult{
  state:HydroState
  status:'converged'|'budget'
  /** Which criterion or budget ended the run. */
  reason:string
  steps:number
  timeS:number
  dampedJ:number
  correctedJ:number
  thermalizedJ:number
  initial:ConvergenceReport
  final:ConvergenceReport
  history:RelaxSample[]
  ledger:Ledger
}
function budgetOf(b:RelaxBudget|undefined,dynamicS:number):Required<RelaxBudget>{
  const out:Required<RelaxBudget>={maxSteps:2000,maxTimeS:40*dynamicS,maxAngularMomentumDrift:1e-6,
    maxMomentumDrift:1e-8,maxEnergyResidual:.1}
  for(const [k,v] of Object.entries(b??{}) as [keyof RelaxBudget,number|undefined][]){
    if(!(k in out))bad(`unknown budget ${k}`)
    if(v===undefined)continue
    if(typeof v!=='number'||Number.isNaN(v)||v<0)bad(`budget ${k} must be a non-negative number`)
    out[k]=v
  }
  if(!Number.isSafeInteger(out.maxSteps)&&out.maxSteps!==Infinity)bad('maxSteps must be an integer')
  return out
}
/** 10. Damped dynamic relaxation. Each step is one stepHydro step followed by dampRelative with factor
 * 1-exp(-κ dt) and, in 'exact' mode, re-imposition of the initial L. Stops when the criteria have held for
 * `consecutive` successive checks, or when a budget is exhausted or a conservation budget is breached; the
 * reason is returned and the final state is always the last accepted one. Damped and corrected energy are
 * reported separately from the integrator's own error. The run is a numerical relaxation of this particle set
 * under the stated damping, not a physical formation history. */
export function relax(input:HydroState,options:RelaxOptions={}):RelaxResult{
  const mode=options.angularMomentum??'exact'
  if(mode!=='exact'&&mode!=='track')bad('angularMomentum must be exact or track')
  const every=options.checkEvery??10,need=options.consecutive??2
  if(!Number.isSafeInteger(every)||every<1||!Number.isSafeInteger(need)||need<1)bad('checkEvery and consecutive must be positive integers')
  const criteria=criteriaOf(options.criteria)
  const start=structuredClone(input),report0=inspectHydro(start),f0=measure(start)
  const sc=scalesOf(start,f0,maxSound(report0.fields))
  if(!positive(sc.timeS))bad('no dynamical time: the body has neither gravity nor pressure')
  const budget=budgetOf(options.budget,sc.timeS)
  const kappa=options.dampingRatePerS??1/sc.timeS,maxStep=options.maxStepS??sc.timeS/20
  if(!Number.isFinite(kappa)||kappa<0||!positive(maxStep))bad('invalid damping rate or step')
  const L0=f0.angularMomentumKgM2S
  const initial=evaluate(start,criteria,null)
  let state=start,previous:ShapeReport|null=initial.shape,last=initial,lastAt=0
  let steps=0,damped=0,corrected=0,thermalized=0,streak=initial.converged?need:0,status:'converged'|'budget'='budget',reason=''
  const history:RelaxSample[]=[]
  const t0=start.timeS
  const sample=(c:ConvergenceReport,l:Ledger):RelaxSample=>({steps,timeS:state.timeS-t0,relativeResidual:c.residual.relativeRms,
    virialImbalance:c.virial.imbalance,relativeMotion:c.relativeMotion,flattening:c.shape?c.shape.flattening:null,
    angularMomentumDriftRelative:l.angularMomentumDriftRelative,energyResidualRelative:l.residualRelative,converged:c.converged})
  const flows=():LedgerFlows=>({dampedJ:damped,correctedJ:corrected,thermalizedJ:thermalized})
  let book=ledgerOf(start,state,report0,report0,f0,f0,flows())
  history.push(sample(initial,book))
  if(streak>=need){status='converged';reason='criteria met by the initial state'}
  while(!reason){
    if(steps>=budget.maxSteps){reason='maxSteps';break}
    const remaining=t0+budget.maxTimeS-state.timeS
    if(!(remaining>0)){reason='maxTimeS';break}
    const before=state.timeS
    let next=stepHydro(state,Math.min(maxStep,remaining))
    const dt=next.timeS-before
    const d=dampRelative(next,1-Math.exp(-kappa*dt),{thermalize:options.thermalize})
    next=d.state
    damped+=d.removedJ
    thermalized+=d.thermalizedJ
    if(mode==='exact'){
      const s=spinUp(next,{angularMomentumKgM2S:L0})
      next=s.state
      corrected+=s.deltaKineticJ
    }
    state=next
    steps++
    if(steps%every!==0&&steps<budget.maxSteps&&state.timeS<t0+budget.maxTimeS)continue
    const c=evaluate(state,criteria,previous)
    previous=c.shape??previous
    last=c
    lastAt=steps
    book=ledgerOf(start,state,report0,inspectHydro(state),f0,c.frame,flows())
    history.push(sample(c,book))
    if(book.angularMomentumDriftRelative>budget.maxAngularMomentumDrift)reason=`maxAngularMomentumDrift ${book.angularMomentumDriftRelative}`
    else if(book.momentumDriftRelative>budget.maxMomentumDrift)reason=`maxMomentumDrift ${book.momentumDriftRelative}`
    else if(Math.abs(book.residualRelative)>budget.maxEnergyResidual)reason=`maxEnergyResidual ${book.residualRelative}`
    if(reason)break
    streak=c.converged?streak+1:0
    if(streak>=need){status='converged';reason=`criteria held for ${streak} checks`}
  }
  const final=lastAt===steps?last:evaluate(state,criteria,previous)
  book=ledgerOf(start,state,report0,inspectHydro(state),f0,final.frame,flows())
  return {state,status,reason,steps,timeS:state.timeS-t0,dampedJ:damped,correctedJ:corrected,thermalizedJ:thermalized,
    initial,final,history,ledger:book}
}
