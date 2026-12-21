/** Fixed-h, free-boundary 3D hydrodynamics. All coordinates and energies in SI. */
import {energyFromPressure, evaluateEOS, type ImpactEOS} from './eos'
import {seedStrataParticles, strataPressureAt, type StrataModel, type StrataSeedOptions} from './strata'
import {createSphPairSearch3, sphDensity3, sphPairsPacked3, sphSlope3} from './sph3'
import type {ImpactCheckpoint, ImpactVector} from './offline'

export interface HydroParticle {
  massKg: number
  positionM: ImpactVector
  velocityMs: ImpactVector
  energyJkg: number
  material: number
}
export interface HydroState {
  timeS: number
  steps: number
  hM: number
  materials: ImpactEOS[]
  particles: HydroParticle[]
  /** Zero disables the optional O(N²) gravity pass. Softening length is h/2. */
  gravity: number
  /** Monaghan alpha. Quadratic beta is twice alpha. */
  viscosity: number
}
const zero = (): ImpactVector => [0,0,0]
function accumulate(a:ImpactVector,b:ImpactVector,k:number) {
  for(let i=0;i<3;i++) a[i]+=b[i]*k
}
const delta = (a:ImpactVector,b:ImpactVector):ImpactVector => [a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const dot = (a:ImpactVector,b:ImpactVector) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const positive = (v:number) => v>0 && Number.isFinite(v)
const finite3 = (v:ImpactVector) => v.length===3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2])

/** Match the analytic hydrostatic pressure at each sample using its *discrete*
 * SPH density. This does not imply force balance on the particle lattice. */
export function seedHydroStrata(model:StrataModel, options:StrataSeedOptions,
  hM:number, materials:ImpactEOS[], viscosity=1):HydroState {
  if(!positive(hM)||materials.length!==model.shells.length) throw RangeError('Expected h > 0 and one EOS per shell')
  const seed=seedStrataParticles(model,options)
  const triple=(values:Float64Array,i:number):ImpactVector=>[values[3*i],values[3*i+1],values[3*i+2]]
  const positions=Array.from({length:seed.count},(_,i)=>triple(seed.positionM,i))
  const density=sphDensity3(positions,seed.particleMassKg,hM)
  const state:HydroState={timeS:0,steps:0,gravity:model.gravityConstant,hM,viscosity,
    materials:structuredClone(materials),
    particles:positions.map((positionM,i)=>({
      positionM,velocityMs:triple(seed.velocityMs,i),massKg:seed.particleMassKg,material:seed.shell[i],
      energyJkg:energyFromPressure(materials[seed.shell[i]],density[i],strataPressureAt(model,seed.radiusM[i]))
    }))}
  sample(state)
  return state
}

/** One-way handoff after disruption. Bond strain energy is NOT thermalized.
 * The caller supplies a thermal baseline for each source. */
export function fluidizeImpact(frame:ImpactCheckpoint, hM:number, materials:ImpactEOS[], baselineJkg:number[], viscosity=1):HydroState {
  if(frame.links.some(link=>!link.broken)) throw RangeError('Cannot discard intact solid bonds')
  const state:HydroState = {
    timeS:frame.timeS,steps:frame.steps,gravity:frame.gravity,hM,viscosity,
    materials:structuredClone(materials),
    particles:frame.grains.map(p=>({
      positionM:[...p.position],velocityMs:[...p.velocity],massKg:p.mass,
      energyJkg:baselineJkg[p.source]+p.dissipatedJ/p.mass,material:p.source
    }))
  }
  inspectHydro(state)
  return state
}

type PairSearch = ReturnType<typeof createSphPairSearch3>

function sample(s:HydroState, search?:PairSearch) {
  const {particles:p,hM:h,gravity:g,viscosity:alpha}=s
  if(!positive(h)||!p.length||!Number.isFinite(g)||g<0||!Number.isFinite(alpha)||alpha<0||
    !Number.isSafeInteger(s.steps)||s.steps<0||!Number.isFinite(s.timeS)||s.timeS<0)
    throw RangeError('Invalid hydrodynamic state')
  for(const q of p) if(!positive(q.massKg)||!finite3(q.positionM)||!finite3(q.velocityMs)||
    !Number.isInteger(q.material)||!s.materials[q.material]||!Number.isFinite(q.energyJkg)||q.energyJkg<0)
    throw RangeError('Invalid hydrodynamic particle')
  const positions=p.map(q=>q.positionM)
  const pairs=search ? search(positions) : sphPairsPacked3(positions,h)
  const rho=sphDensity3(positions,p.map(q=>q.massKg),h,pairs)
  const neighbours=p.map(()=>0)
  for(const i of pairs)neighbours[i]++
  const fields=p.map((q,i)=>{
    const eos=evaluateEOS(s.materials[q.material],rho[i],q.energyJkg)
    if(!positive(rho[i])||!Number.isFinite(eos.pressurePa)||!Number.isFinite(eos.soundSpeedMs)||eos.soundSpeedMs<0)
      throw RangeError('Outside hydrodynamic EOS domain')
    return {...eos,densityKgM3:rho[i],neighbours:neighbours[i]}
  })
  return {pairs,fields}
}

function derivatives(s:HydroState, snapshot=sample(s), recordWork=false) {
  const {pairs,fields}=snapshot
  const {particles:p,hM:h,viscosity:alpha}=s
  const a=p.map(zero), du=p.map(()=>0)
  // Midpoint work reuses the packed pair indices. Save the separation
  // before the final position update, and both asymmetric pressure terms.
  const work=new Float64Array(recordWork ? 5*(pairs.length/2) : 0)
  let signal=0, potentialJ=0
  for(const f of fields) signal=Math.max(signal,f.soundSpeedMs)
  // A pair outside kernel support has no local signal yet. Bound its relative
  // travel by the diagonal of the velocity box, independent of particle order.
  const lo:ImpactVector=[...p[0].velocityMs],hi:ImpactVector=[...lo]
  for(const q of p) for(let k=0;k<3;k++) {
    lo[k]=Math.min(lo[k],q.velocityMs[k])
    hi[k]=Math.max(hi[k],q.velocityMs[k])
  }
  signal=Math.max(signal,Math.hypot(...delta(hi,lo)))
  for(let index=0;index<pairs.length;index+=2) {
    const i=pairs[index],j=pairs[index+1]
    const x=p[i].positionM,y=p[j].positionM,u=p[i].velocityMs,v=p[j].velocityMs
    const rx=x[0]-y[0],ry=x[1]-y[1],rz=x[2]-y[2]
    const d2=rx*rx+ry*ry+rz*rz,d=Math.sqrt(d2)
    const rv=rx*(u[0]-v[0])+ry*(u[1]-v[1])+rz*(u[2]-v[2])
    if(!d) throw RangeError('Coincident SPH samples')
    const l=fields[i],b=fields[j], c=(l.soundSpeedMs+b.soundSpeedMs)/2
    const mu=h*Math.min(0,rv)/(d2+.01*h*h)
    const pi=alpha*mu*(2*mu-c)*2/(l.densityKgM3+b.densityKgM3)
    signal=Math.max(signal,c+Math.max(0,-rv/d)+alpha*(c-2*mu))
    const scale=-sphSlope3(d,h)/d
    const left=scale*(l.pressurePa/l.densityKgM3**2+pi/2)
    const right=scale*(b.pressurePa/b.densityKgM3**2+pi/2)
    const ai=a[i],aj=a[j],fi=p[j].massKg*(left+right),fj=-p[i].massKg*(left+right)
    ai[0]+=rx*fi; ai[1]+=ry*fi; ai[2]+=rz*fi
    aj[0]+=rx*fj; aj[1]+=ry*fj; aj[2]+=rz*fj
    du[i]-=rv*p[j].massKg*left
    du[j]-=rv*p[i].massKg*right
    if(recordWork) {
      const k=index/2*5
      work[k]=rx; work[k+1]=ry; work[k+2]=rz
      work[k+3]=left; work[k+4]=right
    }
  }
  if(s.gravity) for(let i=0;i<p.length;i++) for(let j=0;j<i;j++) {
    const r=delta(p[i].positionM,p[j].positionM),d2=dot(r,r)+.25*h*h
    const u=-s.gravity/Math.sqrt(d2)
    potentialJ+=u*p[i].massKg*p[j].massKg
    accumulate(a[i],r,u*p[j].massKg/d2)
    accumulate(a[j],r,-u*p[i].massKg/d2)
  }
  let stepS=.23*h/signal
  p.forEach((q,i)=>{
    const acc=Math.sqrt(dot(a[i],a[i]))
    if(!Number.isFinite(acc)||!Number.isFinite(du[i])) throw RangeError('Nonfinite SPH rates')
    if(acc) stepS=Math.min(stepS,.23*Math.sqrt(h/acc))
    if(du[i]<0 && q.energyJkg>0) stepS=Math.min(stepS,-.25*q.energyJkg/du[i])
  })
  return {fields,a,du,pairs,work,stepS,potentialJ}
}

export function inspectHydro(s:HydroState) {
  const {fields,a,du,stepS,potentialJ}=derivatives(s)
  let massKg=0,thermalJ=0,kineticJ=0
  const momentum=zero(), angularMomentum=zero()
  s.particles.forEach(({massKg:m,positionM:x,velocityMs:v,energyJkg:u})=>{
    massKg+=m
    thermalJ+=m*u
    kineticJ+=.5*m*dot(v,v)
    accumulate(momentum,v,m)
    accumulate(angularMomentum,[x[1]*v[2]-x[2]*v[1],x[2]*v[0]-x[0]*v[2],x[0]*v[1]-x[1]*v[0]],m)
  })
  return {fields,acceleration:a,heatingWkg:du,stepS,potentialJ,massKg,thermalJ,kineticJ,
    totalJ:thermalJ+kineticJ+potentialJ,momentum,angularMomentum}
}

/** Explicit midpoint rates. Discrete pair work uses the mean of actual pre/post
 * kick velocities. Thus pressure and viscous work cancel kinetic changes even
 * for unequal masses. Gravity retains the time integrator's truncation error. */
export function stepHydro(s:HydroState,maxStepS:number):HydroState {
  return advanceHydro(s,maxStepS).state
}

function advanceHydro(s:HydroState,maxStepS:number,search?:PairSearch,previous?:ReturnType<typeof sample>) {
  if(!positive(maxStepS)) throw RangeError('Invalid step')
  const start=derivatives(s,previous)
  let dt=Math.min(maxStepS,start.stepS)
  for(let retry=0;retry<24;retry++,dt/=2) {
    if(!(s.timeS+dt>s.timeS)||!Number.isFinite(s.timeS+dt)) throw RangeError('Hydro step underflow or overflow')
    const out=structuredClone(s), p=out.particles
    p.forEach((q,i)=>{
      accumulate(q.positionM,q.velocityMs,dt/2)
      accumulate(q.velocityMs,start.a[i],dt/2)
      q.energyJkg+=start.du[i]*dt/2
    })
    if(p.some(q=>q.energyJkg<0)) continue
    const mid=derivatives(out,sample(out,search),true)
    if(mid.stepS<dt*.8) continue
    const mean=p.map((q,i)=>{
      const old=s.particles[i]
      q.velocityMs=[...old.velocityMs]
      q.energyJkg=old.energyJkg
      accumulate(q.velocityMs,mid.a[i],dt)
      accumulate(q.positionM,q.velocityMs,dt/2)
      const v:ImpactVector=[...old.velocityMs]
      accumulate(v,mid.a[i],dt/2)
      return v
    })
    const {pairs,work}=mid
    for(let index=0,k=0;index<pairs.length;index+=2,k+=5) {
      const i=pairs[index],j=pairs[index+1],u=mean[i],v=mean[j]
      const distance=((u[0]-v[0])*work[k]+(u[1]-v[1])*work[k+1]+(u[2]-v[2])*work[k+2])*dt
      p[i].energyJkg-=distance*p[j].massKg*work[k+3]
      p[j].energyJkg-=distance*p[i].massKg*work[k+4]
    }
    if(p.some(q=>q.energyJkg<0)) continue
    out.timeS+=dt
    out.steps++
    return {state:out,snapshot:sample(out,search)}
  }
  throw RangeError('No stable positive-energy SPH step found')
}

export function* integrateHydro(input:HydroState,untilS:number,maxStepS:number,every=1) {
  if(!Number.isFinite(untilS)||untilS<input.timeS||!positive(maxStepS)||!Number.isSafeInteger(every)||every<1)
    throw RangeError('Invalid hydro interval')
  let state=structuredClone(input)
  // h is fixed for this stream. Recheck displacement on every trial, including retries.
  const search=createSphPairSearch3(state.hM)
  // Only copies leave the generator, so the accepted EOS and pair data
  // remain valid for the next step even if a caller edits a yielded frame.
  let snapshot=sample(state,search)
  while(state.timeS<untilS) {
    const next=advanceHydro(state,Math.min(maxStepS,untilS-state.timeS),search,snapshot)
    state=next.state
    snapshot=next.snapshot
    if(state.steps%every===0||state.timeS>=untilS) yield structuredClone(state)
  }
}
