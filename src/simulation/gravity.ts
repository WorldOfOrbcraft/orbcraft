import {batch} from '../native/compute'
import gravity from '../native/gravityBinary'
const integrate=/* @__PURE__ */ batch(gravity)
import type {OrbitVector} from './orbits'

export interface GravityBody {
  /** Individual gravitational parameter G m (m³/s²). Zero for a test particle. */
  mu: number
  positionM: OrbitVector
  velocityMps: OrbitVector
}

/** Pairwise Newtonian gravity. Velocity Verlet, constant signed time step, no collisions or softening. */
export function advanceGravity(initial:readonly GravityBody[], stepS:number, steps=1):GravityBody[] {
  if (!Number.isFinite(stepS) || !Number.isSafeInteger(steps) || steps<0) throw new RangeError('Invalid step')
  const state = initial.map(({mu,positionM,velocityMps})=>{
    if (mu<0 || ![mu,...positionM,...velocityMps].every(Number.isFinite)) throw new RangeError('Invalid body')
    return {mu,positionM:[...positionM] as [number,number,number],velocityMps:[...velocityMps] as [number,number,number]}
  })
  if (state.length>=32 && steps && stepS && steps<=0xffffffff) {
    const result=integrate(0,2+7*state.length,data=>{
      data.set([stepS,steps])
      state.forEach((b,i)=>data.set([b.mu,...b.positionM,...b.velocityMps],2+i*7))
    })
    if (!result.length) throw new RangeError('Coincident bodies or invalid separation')
    if (!result.every(Number.isFinite)) throw new RangeError('Gravity overflow')
    state.forEach((b,i)=>{
      for(let k=0;k<3;k++){b.positionM[k]=result[i*7+1+k];b.velocityMps[k]=result[i*7+4+k]}
    })
    return state
  }
  const acceleration = state.map(()=>[0,0,0])
  function forces() {
    for (const a of acceleration) a.fill(0)
    for (let i=0;i<state.length;i++) for (let j=i+1;j<state.length;j++) {
      const a=state[i], b=state[j], x=a.positionM, y=b.positionM
      if (!a.mu && !b.mu) continue
      const r=Math.hypot(y[0]-x[0],y[1]-x[1],y[2]-x[2])
      if (!r || !Number.isFinite(r)) throw new RangeError('Coincident bodies or invalid separation')
      for (let k=0;k<3;k++) {
        const unit=(y[k]-x[k])/r
        acceleration[i][k]+=unit*(b.mu/r/r)
        acceleration[j][k]-=unit*(a.mu/r/r)
      }
    }
  }
  function kick() {
    for (let i=0;i<state.length;i++) for (let k=0;k<3;k++)
      state[i].velocityMps[k]+=acceleration[i][k]*(stepS/2)
  }
  if (steps && stepS) {
    forces()
    for (let n=0;n<steps;n++) {
      kick()
      for (const body of state) for (let k=0;k<3;k++) body.positionM[k]+=stepS*body.velocityMps[k]
      forces()
      kick()
    }
    if (state.some(b=>![...b.positionM,...b.velocityMps].every(Number.isFinite))) throw new RangeError('Gravity overflow')
  }
  return state
}

/** Geocentric source vector in the same frame as the outward surface normal. */
export interface TideSource {mu:number; positionM:OrbitVector}

/** Degree-two equilibrium height (m) relative to the spherical mean on a rigid body. */
export function equilibriumTideM(radiusM:number, gravityMps2:number, normal:OrbitVector, sources:readonly TideSource[]) {
  const length=Math.hypot(...normal)
  if (![length,radiusM,gravityMps2].every(x=>Number.isFinite(x) && x>0)) throw new RangeError('Invalid tide site')
  let height=0
  for (const {mu,positionM:p} of sources) {
    const d=Math.hypot(...p)
    if (!(d>radiusM && Number.isFinite(d) && Number.isFinite(mu) && mu>=0)) throw new RangeError('Invalid tide source')
    const cos=normal.reduce((sum,v,k)=>sum+(v/length)*(p[k]/d),0)
    height+=(mu/d/gravityMps2)*(radiusM/d)**2*(3*cos*cos-1)/2
  }
  return height
}
