import {test,expect} from 'bun:test'
import {inspectHydro,seedHydroStrata,type HydroState} from '../../src/physics/impact/hydro'
import {createStrata,strataMomentOfInertia} from '../../src/physics/impact/strata'
import {convergence,dampRelative,forceResiduals,frameOf,ledger,maclaurinEccentricity,maclaurinSpheroid,maclaurinSpin,
  MACLAURIN_JACOBI_ECCENTRICITY,MACLAURIN_PEAK_ECCENTRICITY,relax,removeFrame,shape,spinUp,virial,
  type ShapeReport} from '../../src/physics/impact/relaxation'

type V=[number,number,number]
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const ideal=[{kind:'ideal' as const,gamma:5/3}]
const norm=(a:V)=>Math.hypot(a[0],a[1],a[2])

/** Two softened point masses in vacuum, exactly beyond SPH support: the circular orbit is analytic. */
const SOFT=(d:number,h=1)=>d*d+.25*h*h
const circularOmega=(d:number,m=1,G=1,h=1)=>Math.sqrt(2*G*m/SOFT(d,h)**1.5)
function orbit(d:number,speed=1,m=1):HydroState{
  const v=speed*circularOmega(d,m)*d/2
  return {timeS:0,steps:0,hM:1,gravity:1,viscosity:1,materials:ideal,particles:[
    {massKg:m,positionM:[d/2,0,0],velocityMs:[0,v,0],energyJkg:1e-3,material:0},
    {massKg:m,positionM:[-d/2,0,0],velocityMs:[0,-v,0],energyJkg:1e-3,material:0}]}
}
/** Uniform sphere of 64 antipodal particles, spinning, offset and drifting. */
function sphere(omega:V=[.2,.1,.3],centre:V=[5,-3,2],drift:V=[.3,.1,-.2]):HydroState{
  const model=createStrata([{outerRadiusM:1,densityKgM3:1}],{gravityConstant:1})
  return seedHydroStrata(model,{count:64,omegaRadS:omega,centerM:centre,velocityMs:drift},.4,ideal)
}
function shaken(s:HydroState,k=.05){
  s.particles.forEach((q,i)=>{
    q.velocityMs=[q.velocityMs[0]+k*Math.sin(3*i+1),q.velocityMs[1]+k*Math.cos(5*i),q.velocityMs[2]+k*Math.sin(7*i+2)]
  })
  return s
}
function totals(s:HydroState){
  const p:V=[0,0,0]
  let m=0,kinetic=0,thermal=0
  for(const q of s.particles){
    m+=q.massKg
    kinetic+=.5*q.massKg*(q.velocityMs[0]**2+q.velocityMs[1]**2+q.velocityMs[2]**2)
    thermal+=q.massKg*q.energyJkg
    for(let k=0;k<3;k++)p[k]+=q.massKg*q.velocityMs[k]
  }
  return {m,p,kinetic,thermal}
}

test('1. the frame recovers centre, drift, rigid spin and inertia of an offset spinning body',()=>{
  const omega:V=[.2,.1,.3],s=sphere(omega),before=structuredClone(s)
  const f=frameOf(s)
  for(let k=0;k<3;k++){
    expect(f.centreM[k]).toBeCloseTo([5,-3,2][k],12)
    expect(f.velocityMs[k]).toBeCloseTo([.3,.1,-.2][k],12)
    expect(f.omegaRadS[k]).toBeCloseTo(omega[k],12)
  }
  expect(f.relativeKineticJ).toBeLessThan(1e-12)
  // the antipodal lattice samples the sphere: its moment is near the continuum 0.4 M R²
  const model=createStrata([{outerRadiusM:1,densityKgM3:1}],{gravityConstant:1})
  expect(f.principalKgM2[1]/strataMomentOfInertia(model).momentKgM2).toBeGreaterThan(.9)
  expect(f.principalKgM2[1]/strataMomentOfInertia(model).momentKgM2).toBeLessThan(1.1)
  expect(f.rotationalJ).toBeCloseTo(.5*(omega[0]*f.angularMomentumKgM2S[0]+omega[1]*f.angularMomentumKgM2S[1]+omega[2]*f.angularMomentumKgM2S[2]),12)
  expect(f.breakupFraction).toBeCloseTo(norm(omega)/f.breakupRadS!,14)
  // translation does not change L, I or ω
  const g=frameOf(removeFrame(s).state)
  for(let k=0;k<3;k++){
    expect(g.angularMomentumKgM2S[k]).toBeCloseTo(f.angularMomentumKgM2S[k],11)
    expect(g.omegaRadS[k]).toBeCloseTo(f.omegaRadS[k],12)
  }
  expect(s).toEqual(before)
  // zero gravity gives no breakup rate; a single particle has no inertia and no spin
  const dry={...s,gravity:0}
  expect(frameOf(dry).breakupRadS).toBeNull()
  const one:HydroState={...orbit(4),particles:[orbit(4).particles[0]]}
  expect(frameOf(one).omegaRadS).toEqual([0,0,0])
  expect(()=>frameOf({...s,particles:[]})).toThrow(RangeError)
  expect(()=>frameOf({...s,particles:[{...s.particles[0],massKg:0}]})).toThrow(RangeError)
})

test('2. frame removal splits the kinetic energy into drift, spin and the rest, and keeps the input',()=>{
  const s=shaken(sphere()),before=structuredClone(s),f=frameOf(s)
  const t=removeFrame(s)
  expect(s).toEqual(before)
  const g=frameOf(t.state)
  for(let k=0;k<3;k++){
    expect(g.centreM[k]).toBeCloseTo(0,12)
    expect(g.velocityMs[k]).toBeCloseTo(0,12)
  }
  expect(t.removed.translationalJ).toBeCloseTo(f.translationalJ,12)
  expect(totals(s).kinetic-totals(t.state).kinetic).toBeCloseTo(f.translationalJ,10)
  expect(totals(t.state).thermal).toBe(totals(s).thermal)
  const r=removeFrame(s,{rotation:true})
  const h=frameOf(r.state)
  expect(norm(h.angularMomentumKgM2S)).toBeLessThan(1e-11)
  expect(r.removed.rotationalJ).toBeCloseTo(f.rotationalJ,12)
  expect(totals(s).kinetic-totals(r.state).kinetic).toBeCloseTo(f.translationalJ+f.rotationalJ,10)
  expect(h.relativeKineticJ).toBeCloseTo(f.relativeKineticJ,10)
  // rotation only: positions are kept, drift is kept
  const only=removeFrame(s,{translation:false,rotation:true})
  expect(only.state.particles[3].positionM).toEqual(s.particles[3].positionM)
  expect(frameOf(only.state).velocityMs[0]).toBeCloseTo(f.velocityMs[0],12)
})

test('3. spin-up sets ω or L exactly, keeps the other motion and refuses what no rigid rotation can carry',()=>{
  const cold=sphere([0,0,0],[0,0,0],[0,0,0]),before=structuredClone(cold)
  const a=spinUp(cold,{omegaRadS:[.1,-.2,.4]})
  expect(cold).toEqual(before)
  for(let k=0;k<3;k++)expect(a.after.omegaRadS[k]).toBeCloseTo([.1,-.2,.4][k],13)
  expect(a.deltaKineticJ).toBeCloseTo(a.after.rotationalJ,12)
  const L=a.after.angularMomentumKgM2S
  const hot=shaken(sphere([.4,0,0],[1,2,3],[.1,.2,.3]))
  const b=spinUp(hot,{angularMomentumKgM2S:L})
  for(let k=0;k<3;k++)expect(b.after.angularMomentumKgM2S[k]).toBeCloseTo(L[k],12)
  // the shake and the drift survive; only the rigid part changed
  expect(b.after.relativeKineticJ).toBeCloseTo(b.before.relativeKineticJ,10)
  for(let k=0;k<3;k++)expect(b.after.velocityMs[k]).toBeCloseTo(b.before.velocityMs[k],12)
  expect(b.deltaKineticJ).toBeCloseTo(b.after.rotationalJ-b.before.rotationalJ,10)
  // two point masses have no inertia about their joining axis
  expect(()=>spinUp(orbit(4),{angularMomentumKgM2S:[1,0,0]})).toThrow(RangeError)
  expect(()=>spinUp(orbit(4),{})).toThrow(RangeError)
  expect(()=>spinUp(orbit(4),{omegaRadS:[0,0,1],angularMomentumKgM2S:[0,0,1]})).toThrow(RangeError)
  expect(()=>spinUp(orbit(4),{omegaRadS:[0,0,NaN]})).toThrow(RangeError)
})

test('4. force residuals vanish on the analytic circular orbit and measure the departure from it',()=>{
  const circ=orbit(4),r=forceResiduals(circ)
  expect(r.relativeRms).toBeLessThan(1e-12)
  expect(r.omegaRadS[2]).toBeCloseTo(circularOmega(4),14)
  const ecc=orbit(4,.7)
  const e=forceResiduals(ecc)
  expect(e.relativeRms).toBeGreaterThan(.05)
  expect(e.relativeMax).toBeGreaterThanOrEqual(e.relativeRms)
  expect(e.accelerationMs2.length).toBe(2)
  // an explicit wrong rotation rate leaves a centrifugal and Coriolis residual
  const w=circularOmega(4)
  const wrong=forceResiduals(circ,{omegaRadS:[0,0,1.2*w]})
  expect(wrong.relativeRms).toBeGreaterThan(1e3*r.relativeRms+1e-3)
  // body at rest: the residual is the plain acceleration
  const rest=orbit(4,0)
  const plain=forceResiduals(rest,{omegaRadS:[0,0,0]})
  const acc=inspectHydro(rest).acceleration
  expect(plain.accelerationMs2[0][0]).toBeCloseTo(acc[0][0],14)
  expect(plain.accelerationMs2[0][0]).toBeCloseTo(-1*4/SOFT(4)**1.5,14)
  expect(()=>forceResiduals(circ,{omegaRadS:[0,0,NaN]})).toThrow(RangeError)
})

test('5. virial: the circular orbit balances exactly, pressure pushes out, the parts add up',()=>{
  const v=virial(orbit(4))
  expect(Math.abs(v.imbalance)).toBeLessThan(1e-13)
  expect(v.accelerationJ).toBeCloseTo(0,13)
  expect(v.gravityVirialJ).toBeLessThan(0)
  expect(v.rotationalJ).toBeCloseTo(v.kineticJ,13)
  expect(v.hydroVirialJ).toBeCloseTo(0,14)
  // bound orbit: with W = -G m²/d' (softened) and K = ½ m v² ×2
  const e=virial(orbit(4,.7))
  expect(e.accelerationJ).toBeLessThan(0)
  expect(e.accelerationJ).toBeCloseTo(2*e.kineticJ+e.gravityVirialJ+e.hydroVirialJ,12)
  // shifting the whole system changes nothing
  const moved=orbit(4,.7)
  for(const q of moved.particles)q.positionM=[q.positionM[0]+7,q.positionM[1]-2,q.positionM[2]+1]
  expect(virial(moved).accelerationJ).toBeCloseTo(e.accelerationJ,10)
  // two pressurised particles inside each other's support, no gravity: only the hydro term, positive
  const gas:HydroState={...orbit(4,0),gravity:0,particles:[
    {massKg:1,positionM:[.6,0,0],velocityMs:[0,0,0],energyJkg:1,material:0},
    {massKg:1,positionM:[-.6,0,0],velocityMs:[0,0,0],energyJkg:1,material:0}]}
  const g=virial(gas)
  expect(g.gravityVirialJ).toBe(0)
  expect(g.hydroVirialJ).toBeGreaterThan(0)
  expect(g.imbalance).toBeCloseTo(1,12)
  expect(g.kineticOverPotential).toBeNull()
  // a gravitating spinning sphere reports a negative gravity virial and a spin energy
  const s=virial(sphere())
  expect(s.gravityVirialJ).toBeLessThan(0)
  expect(s.potentialJ).toBeLessThan(0)
  expect(s.kineticOverPotential).toBeGreaterThan(0)
})

test('6. shape recovers the equivalent ellipsoid, its orientation and the spin tilt',()=>{
  const a=3,b=2,c=1,angle=Math.PI/6,co=Math.cos(angle),si=Math.sin(angle)
  const rot=(p:V):V=>[co*p[0]-si*p[1],si*p[0]+co*p[1],p[2]]
  const pts:V[]=[[a,0,0],[-a,0,0],[0,b,0],[0,-b,0],[0,0,c],[0,0,-c]].map(p=>rot(p as V))
  const spin=(w:V)=>({timeS:0,steps:0,hM:1,gravity:0,viscosity:0,materials:ideal,
    particles:pts.map(p=>({massKg:2,positionM:p,velocityMs:cross(w,p),energyJkg:1,material:0}))}) as HydroState
  const flat=shape(spin([0,0,1]))
  const k=Math.sqrt(5/3)
  expect(flat.semiAxesM[0]).toBeCloseTo(k*a,12)
  expect(flat.semiAxesM[1]).toBeCloseTo(k*b,12)
  expect(flat.semiAxesM[2]).toBeCloseTo(k*c,12)
  expect(flat.flattening).toBeCloseTo(1-c/a,12)
  expect(flat.triaxiality).toBeCloseTo((a*a-b*b)/(a*a-c*c),12)
  expect(Math.abs(flat.axes[0][0]*co+flat.axes[0][1]*si)).toBeCloseTo(1,12)
  expect(flat.spinAxisAngleRad).toBeCloseTo(0,7)
  // spin 45° from the shortest axis, in the plane of the shortest and longest axes
  const tilted=shape(spin([co/Math.SQRT2,si/Math.SQRT2,1/Math.SQRT2]))
  expect(tilted.spinAxisAngleRad).toBeCloseTo(Math.PI/4,10)
  expect(shape({...spin([0,0,0]),particles:spin([0,0,0]).particles}).spinAxisAngleRad).toBeNull()
  // a sphere has no preferred axis and no triaxiality
  const ball=shape(sphere([0,0,0],[0,0,0],[0,0,0]))
  expect(ball.flattening).toBeLessThan(.15) // 64-point lattice noise, not physics
  // one particle is not an ellipsoid
  expect(()=>shape({...spin([0,0,1]),particles:[spin([0,0,1]).particles[0]]})).toThrow(RangeError)
})

test('7. the Maclaurin reference reproduces the classical limits and inverts',()=>{
  expect(maclaurinSpin(0)).toBe(0)
  expect(maclaurinSpin(.01)).toBeCloseTo(8*1e-4/15+8e-8/105,12)
  // series and closed form agree across the switch
  expect(maclaurinSpin(.02-1e-12)).toBeCloseTo(maclaurinSpin(.02),9)
  expect(maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY)).toBeCloseTo(.449331,5)
  expect(maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY)).toBeGreaterThan(maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY-.01))
  expect(maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY)).toBeGreaterThan(maclaurinSpin(MACLAURIN_PEAK_ECCENTRICITY+.01))
  expect(maclaurinSpin(MACLAURIN_JACOBI_ECCENTRICITY)).toBeCloseTo(.37423,4)
  for(const e of [0,.001,.05,.3,.6,.81,.92]) expect(maclaurinEccentricity(maclaurinSpin(e))).toBeCloseTo(e,9)
  expect(()=>maclaurinEccentricity(.5)).toThrow(RangeError)
  expect(()=>maclaurinEccentricity(-1)).toThrow(RangeError)
  expect(()=>maclaurinSpin(1)).toThrow(RangeError)
  // homogeneous Earth: flattening 1/232 (Newton, Maclaurin)
  const earth=maclaurinSpheroid({massKg:5.972e24,densityKgM3:5514,gravityConstant:6.6743e-11,omegaRadS:7.292115e-5})
  expect(1/earth.flattening).toBeGreaterThan(228)
  expect(1/earth.flattening).toBeLessThan(236)
  expect(earth.secularlyStable).toBe(true)
  // mass, inertia and angular momentum are consistent
  const m=maclaurinSpheroid({massKg:3,densityKgM3:2,gravityConstant:1,omegaRadS:.8})
  expect(m.equatorialRadiusM**2*m.polarRadiusM).toBeCloseTo(m.volumeRadiusM**3,12)
  expect(4/3*Math.PI*m.volumeRadiusM**3*2).toBeCloseTo(3,12)
  expect(m.angularMomentumKgM2S).toBeCloseTo(m.polarInertiaKgM2*.8,14)
  expect(m.equatorialInertiaKgM2).toBeLessThan(m.polarInertiaKgM2)
  expect(m.spinParameter).toBeCloseTo(.64/(Math.PI*2),14)
  const fast=maclaurinSpheroid({massKg:3,densityKgM3:2,gravityConstant:1,omegaRadS:Math.sqrt(.42*Math.PI*2)})
  expect(fast.secularlyStable).toBe(false)
  expect(()=>maclaurinSpheroid({massKg:3,densityKgM3:2,gravityConstant:1,omegaRadS:100})).toThrow(RangeError)
  expect(()=>maclaurinSpheroid({massKg:3,densityKgM3:0,gravityConstant:1,omegaRadS:1})).toThrow(RangeError)
})

test('8. damping removes only non-rigid kinetic energy and keeps p and L',()=>{
  const s=shaken(sphere()),before=structuredClone(s),f=frameOf(s)
  const half=dampRelative(s,.5)
  expect(s).toEqual(before)
  const g=frameOf(half.state)
  for(let k=0;k<3;k++){
    expect(g.angularMomentumKgM2S[k]).toBeCloseTo(f.angularMomentumKgM2S[k],11)
    expect(g.velocityMs[k]).toBeCloseTo(f.velocityMs[k],12)
    expect(g.omegaRadS[k]).toBeCloseTo(f.omegaRadS[k],12)
  }
  expect(g.relativeKineticJ).toBeCloseTo(f.relativeKineticJ/4,10)
  expect(totals(s).kinetic-totals(half.state).kinetic).toBeCloseTo(half.removedJ,10)
  expect(half.removedJ).toBeCloseTo(.75*f.relativeKineticJ,10)
  expect(half.thermalizedJ).toBe(0)
  // factor 1 leaves a rigidly spinning, drifting body
  const stiff=frameOf(dampRelative(s,1).state)
  expect(stiff.relativeKineticJ).toBeLessThan(1e-12)
  expect(stiff.rotationalJ).toBeCloseTo(f.rotationalJ,11)
  // factor 0 is the identity
  expect(dampRelative(s,0).state).toEqual(s)
  // thermalising keeps kinetic + thermal energy, particle by particle
  const hot=dampRelative(s,.5,{thermalize:true})
  const a=totals(s),b=totals(hot.state)
  expect(b.kinetic+b.thermal).toBeCloseTo(a.kinetic+a.thermal,10)
  expect(hot.thermalizedJ).toBeCloseTo(hot.removedJ,14)
  expect(hot.state.particles.every((q,i)=>q.energyJkg>=s.particles[i].energyJkg)).toBe(true)
  expect(()=>dampRelative(s,1.1)).toThrow(RangeError)
  expect(()=>dampRelative(s,-.1)).toThrow(RangeError)
})

test('9. convergence names the failing criterion and honours limits',()=>{
  const ok=convergence(orbit(4))
  expect(ok.converged).toBe(true)
  expect(ok.checks.map(c=>c.name)).toEqual(['residualRms','residualMax','virialImbalance','relativeMotion'])
  expect(ok.shape).not.toBeNull()
  const bad=convergence(orbit(4,.7))
  expect(bad.converged).toBe(false)
  expect(bad.checks.filter(c=>!c.ok).map(c=>c.name)).toContain('residualRms')
  // an infinite limit switches a criterion off, a tighter one fails the circular orbit
  const loose=convergence(orbit(4,.7),{residualRms:Infinity,virialImbalance:Infinity,relativeMotion:Infinity})
  expect(loose.converged).toBe(true)
  expect(convergence(orbit(4),{virialImbalance:0}).checks[2].ok).toBe(Math.abs(ok.virial.imbalance)<=0)
  // shape change needs a previous shape
  const prev:ShapeReport={...ok.shape!,flattening:ok.shape!.flattening+.5}
  const withPrev=convergence(orbit(4),undefined,prev)
  expect(withPrev.checks.at(-1)!.name).toBe('shapeChange')
  expect(withPrev.converged).toBe(false)
  expect(convergence(orbit(4),{shapeChange:1},prev).converged).toBe(true)
  expect(()=>convergence(orbit(4),{nope:1} as never)).toThrow(RangeError)
  expect(()=>convergence(orbit(4),{residualRms:-1})).toThrow(RangeError)
  expect(()=>convergence(orbit(4),{residualRms:NaN})).toThrow(RangeError)
  // spin carries no relative motion; a shaken sphere does
  expect(convergence(sphere()).relativeMotion).toBeLessThan(1e-12)
  expect(convergence(shaken(sphere())).relativeMotion).toBeGreaterThan(1e-6)
})

/** Separation of the circular orbit that carries angular momentum L (two masses m, softening h/2). */
function circularSeparation(L:number,m=1){
  const f=(d:number)=>m*d*d*Math.sqrt(2*m)/(2*SOFT(d)**.75)
  let lo=.5,hi=40
  for(let i=0;i<200;i++){
    const mid=(lo+hi)/2
    if(f(mid)<L)lo=mid
    else hi=mid
  }
  return (lo+hi)/2
}

test('10. dynamic relaxation of an eccentric orbit reaches the analytic circular orbit at the same L',()=>{
  const s=orbit(5,.7),before=structuredClone(s)
  const L0=frameOf(s).angularMomentumKgM2S[2]
  const target=circularSeparation(L0)
  expect(Math.abs(target-5)).toBeGreaterThan(.3)
  const r=relax(s,{criteria:{residualRms:1e-3,virialImbalance:1e-3,relativeMotion:1e-6},budget:{maxSteps:4000}})
  expect(s).toEqual(before)
  expect(r.status).toBe('converged')
  expect(r.steps).toBeGreaterThan(0)
  expect(r.final.converged).toBe(true)
  const sep=norm(r.state.particles[0].positionM.map((x,k)=>x-r.state.particles[1].positionM[k]) as V)
  expect(Math.abs(sep-target)/target).toBeLessThan(.01)
  expect(r.initial.converged).toBe(false)
  expect(r.final.relativeMotion).toBeLessThanOrEqual(1e-6)
  // L exactly kept, momentum untouched, energy bookkeeping closes up to the integrator error
  expect(r.ledger.angularMomentumDriftRelative).toBeLessThan(1e-12)
  expect(r.ledger.momentumDriftRelative).toBeLessThan(1e-10)
  expect(r.ledger.massDriftKg).toBe(0)
  expect(r.dampedJ).toBeGreaterThan(0)
  expect(r.ledger.dampedJ).toBe(r.dampedJ)
  expect(r.ledger.finalJ).toBeLessThan(r.ledger.initialJ)
  expect(Math.abs(r.ledger.residualRelative)).toBeLessThan(.02)
  expect(r.history[0].steps).toBe(0)
  expect(r.history.at(-1)!.converged).toBe(true)
  expect(r.timeS).toBeCloseTo(r.state.timeS-s.timeS,12)
  expect(r.state.steps).toBe(s.steps+r.steps)
  // an independent ledger over the same endpoints agrees
  const again=ledger(s,r.state,{dampedJ:r.dampedJ,correctedJ:r.correctedJ})
  expect(again.residualJ).toBeCloseTo(r.ledger.residualJ,10)
})

test('10b. a converged state returns at once; budgets and conservation limits end a run with their name',()=>{
  const circ=relax(orbit(4))
  expect(circ.status).toBe('converged')
  expect(circ.steps).toBe(0)
  expect(circ.state).toEqual(orbit(4))
  const capped=relax(orbit(5,.7),{budget:{maxSteps:7},checkEvery:3})
  expect(capped.status).toBe('budget')
  expect(capped.reason).toBe('maxSteps')
  expect(capped.steps).toBe(7)
  expect(capped.history.at(-1)!.steps).toBe(7)
  const timed=relax(orbit(5,.7),{budget:{maxTimeS:1},maxStepS:.1})
  expect(timed.reason).toBe('maxTimeS')
  expect(timed.timeS).toBeCloseTo(1,10)
  // 'track' reports the integrator's own L drift instead of correcting it, and a tiny budget catches it
  const track=relax(orbit(5,.7),{angularMomentum:'track',budget:{maxSteps:60,maxAngularMomentumDrift:1e-30},
    checkEvery:5})
  expect(track.status).toBe('budget')
  expect(track.reason.startsWith('maxAngularMomentumDrift')).toBe(true)
  expect(track.correctedJ).toBe(0)
  const loose=relax(orbit(5,.7),{angularMomentum:'track',budget:{maxSteps:60},checkEvery:5})
  expect(loose.ledger.angularMomentumDriftRelative).toBeLessThan(1e-6)
  const exact=relax(orbit(5,.7),{budget:{maxSteps:60},checkEvery:5})
  expect(exact.ledger.angularMomentumDriftRelative).toBeLessThanOrEqual(loose.ledger.angularMomentumDriftRelative+1e-15)
  expect(Math.abs(exact.correctedJ)).toBeLessThan(1e-6)
  // an energy budget that cannot be met is reported by name
  const strict=relax(orbit(5,.7),{budget:{maxSteps:60,maxEnergyResidual:0},checkEvery:5})
  expect(strict.status).toBe('budget')
  expect(strict.reason.startsWith('maxEnergyResidual')||strict.reason==='maxSteps').toBe(true)
})

test('10c. relaxing a shaken spinning sphere conserves L and p, lowers non-rigid motion, and can heat instead of drop',()=>{
  const s=shaken(sphere([0,0,.25],[0,0,0],[0,0,0]),.03),before=structuredClone(s)
  const f0=frameOf(s)
  const drop=relax(s,{budget:{maxSteps:40},checkEvery:10,criteria:{relativeMotion:1e-12}})
  expect(s).toEqual(before)
  expect(drop.status).toBe('budget')
  expect(drop.steps).toBe(40)
  const f1=frameOf(drop.state)
  for(let k=0;k<3;k++){
    expect(f1.angularMomentumKgM2S[k]).toBeCloseTo(f0.angularMomentumKgM2S[k],10)
    expect(f1.velocityMs[k]).toBeCloseTo(f0.velocityMs[k],8)
  }
  // the lattice is not in force balance, so compare with the same run without damping
  const free=relax(s,{dampingRatePerS:0,budget:{maxSteps:40},checkEvery:10,criteria:{relativeMotion:1e-12}})
  expect(free.dampedJ).toBe(0)
  expect(drop.dampedJ).toBeGreaterThan(0)
  expect(drop.final.relativeMotion).toBeLessThan(free.final.relativeMotion)
  expect(drop.history.length).toBe(5)
  expect(drop.final.shape!.semiAxesM[2]).toBeLessThanOrEqual(drop.final.shape!.semiAxesM[0])
  const heat=relax(s,{budget:{maxSteps:40},checkEvery:10,thermalize:true,criteria:{relativeMotion:1e-12}})
  expect(heat.thermalizedJ).toBeCloseTo(heat.dampedJ,12)
  expect(totals(heat.state).thermal).toBeGreaterThan(totals(drop.state).thermal)
  // heating keeps the total close to the start; dropping loses the damped energy
  expect(Math.abs(heat.ledger.finalJ-heat.ledger.initialJ)).toBeLessThan(Math.abs(drop.ledger.finalJ-drop.ledger.initialJ)+1e-9)
})

test('10d. bad options and bodies without a dynamical time fail explicitly',()=>{
  const s=orbit(5,.7)
  expect(()=>relax(s,{angularMomentum:'maybe' as never})).toThrow(RangeError)
  expect(()=>relax(s,{checkEvery:0})).toThrow(RangeError)
  expect(()=>relax(s,{consecutive:1.5})).toThrow(RangeError)
  expect(()=>relax(s,{dampingRatePerS:-1})).toThrow(RangeError)
  expect(()=>relax(s,{maxStepS:0})).toThrow(RangeError)
  expect(()=>relax(s,{budget:{maxSteps:-1}})).toThrow(RangeError)
  expect(()=>relax(s,{budget:{nope:1} as never})).toThrow(RangeError)
  const inert:HydroState={...orbit(5),gravity:0,particles:orbit(5).particles.map(q=>({...q,energyJkg:0}))}
  expect(()=>relax(inert)).toThrow(RangeError)
  expect(()=>relax({...s,particles:[]})).toThrow(RangeError)
})
