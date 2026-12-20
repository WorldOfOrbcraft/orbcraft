import {expect,test} from 'bun:test'
import {
  deviatorOf,elasticConstants,elasticEnergy,elasticTrial,energyBalance,equivalentStressOf,hardeningStress,incrementalRotation,initialPlasticState,
  integratePlasticPath,plasticMaterial,pressureOf,radialReturn,rotateSymmetric,stableTimeStep,stepPlasticMaterial,thermalSoftening,
  validatePlasticMaterial,waveSpeeds,yieldStrength,
} from '../../src/physics/impact/plasticity'
import type {PlasticMaterialSpec,Tensor3} from '../../src/physics/impact/plasticity'

const K=50e9,G=30e9
const base:PlasticMaterialSpec={density:2700,bulkModulus:K,shearModulus:G,cohesion:100e6}
const rock=plasticMaterial(base)
const frob=(a:Tensor3)=>Math.sqrt(a.reduce((s,v)=>s+v*v,0))
const diff=(a:Tensor3,b:Tensor3)=>frob(a.map((v,i)=>v-b[i]))
const ddot=(a:Tensor3,b:Tensor3)=>a.reduce((s,v,i)=>s+v*b[i],0)
// pure shear D = diag(d,-d,0); total equivalent strain e*2/sqrt(3) for engineering half-strain e
const shear=(rate:number):number[]=>[rate,0,0,0,-rate,0,0,0,0]
const spinZ=(w:number):number[]=>[0,-w,0,w,0,0,0,0,0]
const rotZ=(t:number):number[]=>[Math.cos(t),-Math.sin(t),0,Math.sin(t),Math.cos(t),0,0,0,1]
function axisRotation(axis:number[],angle:number):number[] {
  const n=Math.hypot(...axis),[x,y,z]=axis.map(v=>v/n),c=Math.cos(angle),s=Math.sin(angle),k=1-c
  return [c+x*x*k,x*y*k-z*s,x*z*k+y*s,y*x*k+z*s,c+y*y*k,y*z*k-x*s,z*x*k-y*s,z*y*k+x*s,c+z*z*k]
}
const mm=(a:Tensor3,b:Tensor3)=>{const o:number[]=[];for(let i=0;i<3;i++)for(let j=0;j<3;j++)o.push(a[3*i]*b[j]+a[3*i+1]*b[3+j]+a[3*i+2]*b[6+j]);return o}
const tr=(a:Tensor3)=>[a[0],a[3],a[6],a[1],a[4],a[7],a[2],a[5],a[8]]
const conj=(Q:Tensor3,t:Tensor3)=>mm(mm(Q,t),tr(Q))

test('1 material: SI validation, elastic constants and wave speeds',()=>{
  const c=elasticConstants(70e9,.25)
  expect(c.bulkModulus).toBeCloseTo(70e9/(3*.5),-3)
  expect(c.shearModulus).toBeCloseTo(70e9/2.5,-3)
  // Round trip: E = 9KG/(3K+G), nu = (3K-2G)/(2(3K+G))
  expect(9*c.bulkModulus*c.shearModulus/(3*c.bulkModulus+c.shearModulus)/70e9).toBeCloseTo(1,12)
  expect(()=>elasticConstants(-1,.2)).toThrow(RangeError)
  expect(()=>elasticConstants(1e9,.5)).toThrow(RangeError)
  const w=waveSpeeds(rock)
  expect(w.longitudinal).toBeCloseTo(Math.sqrt((K+4*G/3)/2700),9)
  expect(w.longitudinal).toBeGreaterThan(w.bulk)
  expect(w.bulk).toBeGreaterThan(w.shear)
  expect(stableTimeStep(rock,10)).toBeCloseTo(.5*10/w.longitudinal,15)
  expect(()=>stableTimeStep(rock,0)).toThrow(RangeError)
  expect(validatePlasticMaterial({...base,density:-1,cohesion:-5,taylorQuinney:.9}).length).toBeGreaterThanOrEqual(3)
  expect(validatePlasticMaterial({...base,meltTemperature:100,referenceTemperature:300}).join()).toContain('meltTemperature')
  expect(validatePlasticMaterial({...base,hardening:{kind:'power',coefficient:1,exponent:2}}).join()).toContain('exponent')
  expect(()=>plasticMaterial({...base,shearModulus:0})).toThrow(/shearModulus/)
  const full=plasticMaterial(base)
  expect(full.frictionCoefficient).toBe(0)
  expect(full.strengthLimit).toBe(Infinity)
  expect(full.hardening.kind).toBe('perfect')
})

test('2 deviatoric elastic evolution: K sets pressure, G sets deviator, increments are independent',()=>{
  const state=initialPlasticState(rock)
  const compress=-1e-6
  const hydro=elasticTrial(rock,state.stress,[compress,0,0,0,compress,0,0,0,compress],1)
  expect(pressureOf(hydro)).toBeCloseTo(-K*3*compress,3)
  expect(frob(deviatorOf(hydro))).toBeLessThan(1e-3)
  const e=1e-7
  const sh=elasticTrial(rock,state.stress,shear(e),1)
  expect(sh[0]).toBeCloseTo(2*G*e,3)
  expect(sh[4]).toBeCloseTo(-2*G*e,3)
  expect(Math.abs(pressureOf(sh))).toBeLessThan(1e-3)
  // Simple shear L12 = g: sym part gives tau = G g, spin does not enter elasticTrial.
  const ss=elasticTrial(rock,state.stress,[0,1e-7,0,0,0,0,0,0,0],1)
  expect(ss[1]).toBeCloseTo(G*1e-7,3)
  expect(ss[3]).toBeCloseTo(G*1e-7,3)
  // Linearity: two half steps of the same stretching equal one full step while elastic.
  const half=stepPlasticMaterial(rock,stepPlasticMaterial(rock,state,shear(1e-4),.5e-3).state,shear(1e-4),.5e-3).state
  const full=stepPlasticMaterial(rock,state,shear(1e-4),1e-3).state
  expect(diff(half.stress,full.stress)).toBeLessThan(1e-3)
  expect(full.equivalentPlasticStrain).toBe(0)
})

test('3 objective rotation: exact and Cayley increments are orthogonal and match a z rotation',()=>{
  const w=2.5,dt=.4
  const exact=incrementalRotation(spinZ(w),dt)
  expect(diff(exact,rotZ(w*dt))).toBeLessThan(1e-14)
  const cay=incrementalRotation(spinZ(w),dt,'cayley')
  expect(diff(mm(cay,tr(cay)),[1,0,0,0,1,0,0,0,1])).toBeLessThan(1e-14)
  // Cayley angle is 2 atan(theta/2): differs from exact at O(theta^3), shrinking with the step.
  const err=(h:number)=>diff(incrementalRotation(spinZ(w),h,'cayley'),rotZ(w*h))
  expect(err(.1)/err(.05)).toBeGreaterThan(7)
  // Symmetric stretching does not rotate.
  expect(diff(incrementalRotation(shear(3),1),[1,0,0,0,1,0,0,0,1])).toBe(0)
  // Oblique spin: matches Rodrigues from an independent axis-angle build.
  const omega=[.3,-.7,1.1],A=[0,-omega[2],omega[1],omega[2],0,-omega[0],-omega[1],omega[0],0]
  const L=A.map(v=>v)
  expect(diff(incrementalRotation(L,.9),axisRotation(omega,Math.hypot(...omega)*.9))).toBeLessThan(1e-14)
  expect(()=>incrementalRotation(spinZ(1),-1)).toThrow(RangeError)
  expect(()=>incrementalRotation([NaN,0,0,0,0,0,0,0,0],1)).toThrow(RangeError)
  const T=[2,1,0,1,3,-1,0,-1,4]
  const rotated=rotateSymmetric(exact,T)
  expect(frob(rotated)).toBeCloseTo(frob(T),12)
})

test('4 rigid spin carries stress with the body: no work, no plastic flow, invariants kept',()=>{
  const s0=[3e7,2e7,0,2e7,-1e7,0,0,0,5e6]
  const start=initialPlasticState(rock,{stress:s0})
  const theta=3
  const run=integratePlasticPath(rock,start,spinZ(1),theta,{maxRotation:.01})
  expect(run.substeps).toBe(300)
  expect(diff(run.state.stress,conj(rotZ(theta),s0))).toBeLessThan(1e-3)
  expect(diff(run.state.rotation,rotZ(theta))).toBeLessThan(1e-12)
  expect(pressureOf(run.state.stress)).toBeCloseTo(pressureOf(s0),3)
  expect(equivalentStressOf(run.state.stress)).toBeCloseTo(equivalentStressOf(s0),3)
  expect(run.state.plasticWork).toBe(0)
  expect(Math.abs(run.state.workDone)).toBeLessThan(1e-6)
  // Cayley carries the same invariants; rotation error is the only difference.
  const cay=integratePlasticPath(rock,start,spinZ(1),theta,{maxRotation:.01,rotation:'cayley'})
  expect(equivalentStressOf(cay.state.stress)).toBeCloseTo(equivalentStressOf(s0),3)
  expect(diff(cay.state.stress,run.state.stress)).toBeLessThan(2e-3*frob(s0))
  // A single huge exact step equals many small ones: exactness for constant spin.
  const one=stepPlasticMaterial(rock,start,spinZ(1),theta).state
  expect(diff(one.stress,run.state.stress)).toBeLessThan(1e-3)
})

test('5 frame indifference: a rotated frame gives the rotated stress, through yield, friction and heating',()=>{
  const mat=plasticMaterial({...base,frictionCoefficient:.6,hardening:{kind:'voce',saturation:80e6,rate:20},heatCapacity:900,taylorQuinney:.9,referenceTemperature:300,meltTemperature:1800,thermalExponent:1.2,strengthLimit:600e6})
  const L=[2e-3,8e-4,0,-5e-4,-1e-3,3e-4,1e-4,0,-1e-3].map(v=>v*40)  // includes spin
  const s0=[-2e8,1e7,0,1e7,-2.2e8,0,0,0,-1.9e8]
  const Q=axisRotation([1,2,-.5],1.1)
  const a=integratePlasticPath(mat,initialPlasticState(mat,{stress:s0}),L,.05,{maxStrainIncrement:2e-3})
  const b=integratePlasticPath(mat,initialPlasticState(mat,{stress:conj(Q,s0)}),conj(Q,L),.05,{maxStrainIncrement:2e-3})
  expect(a.state.equivalentPlasticStrain).toBeGreaterThan(1e-3)
  expect(diff(conj(Q,a.state.stress),b.state.stress)/frob(a.state.stress)).toBeLessThan(1e-10)
  expect(b.state.equivalentPlasticStrain).toBeCloseTo(a.state.equivalentPlasticStrain,12)
  expect(b.state.plasticWork).toBeCloseTo(a.state.plasticWork,3)
  expect(b.state.temperature).toBeCloseTo(a.state.temperature,9)
  expect(diff(conj(Q,a.state.plasticStrain),b.state.plasticStrain)).toBeLessThan(1e-12)
})

test('6 objective-rate check: Jaumann simple shear follows tau = G sin g, sigma_xx = G(1 - cos g)',()=>{
  const stiff=plasticMaterial({...base,cohesion:1e15})  // never yields
  const gamma=1.1
  const L=[0,1,0,0,0,0,0,0,0]
  const error=(n:number)=>{
    const s=integratePlasticPath(stiff,initialPlasticState(stiff),L,gamma,{maxStrainIncrement:gamma/n,maxRotation:10}).state.stress
    return Math.max(Math.abs(s[1]-G*Math.sin(gamma)),Math.abs(s[0]-G*(1-Math.cos(gamma))),Math.abs(s[4]+G*(1-Math.cos(gamma))))/G
  }
  const coarse=error(200),fine=error(1600)
  expect(fine).toBeLessThan(2e-3)
  expect(fine).toBeLessThan(coarse/4)   // converges at least first order
  const s=integratePlasticPath(stiff,initialPlasticState(stiff),L,gamma,{maxStrainIncrement:gamma/1600,maxRotation:10}).state.stress
  expect(Math.abs(pressureOf(s))).toBeLessThan(1e-3*G)  // isochoric
})

test('7 J2 radial return on perfect plasticity: strength is the ceiling, work is Y times plastic strain',()=>{
  const Y=base.cohesion,eYield=Y/(2*Math.sqrt(3)*G)    // pure shear engineering half strain at first yield
  const e=4*eYield
  const run=(n:number)=>integratePlasticPath(rock,initialPlasticState(rock),shear(e),1,{maxStrainIncrement:e*Math.sqrt(2)/n,history:false})
  const once=run(1),many=run(400)
  for(const r of [once,many]){
    expect(equivalentStressOf(r.state.stress)).toBeCloseTo(Y,0)
    expect(Math.abs(pressureOf(r.state.stress))).toBeLessThan(1e-3)
    const epsTotal=2*e/Math.sqrt(3),epsPlastic=epsTotal-Y/(3*G)
    expect(r.state.equivalentPlasticStrain/epsPlastic).toBeCloseTo(1,3)
    expect(r.state.plasticWork/(Y*r.state.equivalentPlasticStrain)).toBeCloseTo(1,10)
  }
  // The single-step result is path independent for a proportional perfectly-plastic load.
  expect(diff(once.state.stress,many.state.stress)/Y).toBeLessThan(1e-3)
  expect(once.state.equivalentPlasticStrain).toBeCloseTo(many.state.equivalentPlasticStrain,6)
  // Direct radialReturn: output is parallel to the trial deviator and on the surface.
  const trial=[3e8,1e8,0,1e8,-1e8,2e8,0,2e8,-2e8]
  const r=radialReturn(rock,{trialStress:trial,equivalentPlasticStrain:0,temperature:rock.referenceTemperature,density:2700})
  expect(r.yielded).toBe(true)
  expect(equivalentStressOf(r.stress)).toBeCloseTo(Y,1)
  const st=deviatorOf(trial),sn=deviatorOf(r.stress)
  expect(Math.abs(ddot(st,sn)/(frob(st)*frob(sn))-1)).toBeLessThan(1e-12)
  expect(pressureOf(r.stress)).toBeCloseTo(pressureOf(trial),3)
  const pe=r.plasticStrainIncrement
  expect(Math.abs(pe[0]+pe[4]+pe[8])).toBeLessThan(1e-15)
  // Below the surface nothing moves.
  const inside=radialReturn(rock,{trialStress:[1e7,0,0,0,0,0,0,0,0],equivalentPlasticStrain:0,temperature:300,density:2700})
  expect(inside.yielded).toBe(false)
  expect(inside.plasticIncrement).toBe(0)
})

test('8 hardening: linear closed form, Voce and power laws are monotone and re-enter consistently',()=>{
  const H=2e9,Y=base.cohesion
  const mat=plasticMaterial({...base,hardening:{kind:'linear',modulus:H}})
  const e=.01,epsTot=2*e/Math.sqrt(3)
  for(const n of [1,10,200]){
    const r=integratePlasticPath(mat,initialPlasticState(mat),shear(e),1,{maxStrainIncrement:e*Math.sqrt(2)/n}).state
    const expected=(3*G*epsTot-Y)/(3*G+H)
    expect(r.equivalentPlasticStrain/expected).toBeCloseTo(1,6)
    expect(equivalentStressOf(r.stress)/(Y+H*expected)).toBeCloseTo(1,8)
  }
  for(const h of [{kind:'linear',modulus:H},{kind:'voce',saturation:5e7,rate:30},{kind:'power',coefficient:3e8,exponent:.4}] as const){
    let prev=-1
    for(const eps of [0,1e-6,1e-4,1e-2,.1,1,10]){const v=hardeningStress(h,eps);expect(v).toBeGreaterThanOrEqual(prev);prev=v}
    expect(hardeningStress(h,0)).toBe(0)
  }
  expect(hardeningStress({kind:'voce',saturation:5e7,rate:30},100)).toBeCloseTo(5e7,0)
  expect(hardeningStress({kind:'perfect'},5)).toBe(0)
  // Nonlinear laws land on the hardened surface at the end of the step.
  for(const hardening of [{kind:'voce',saturation:8e7,rate:25},{kind:'power',coefficient:4e8,exponent:.35}] as const){
    const m=plasticMaterial({...base,hardening})
    const s=integratePlasticPath(m,initialPlasticState(m),shear(.01),1,{maxStrainIncrement:1e-3}).state
    const surface=yieldStrength(m,{pressure:0,equivalentPlasticStrain:s.equivalentPlasticStrain,temperature:s.temperature})
    expect(equivalentStressOf(s.stress)/surface).toBeCloseTo(1,9)
  }
  // Reloading after unloading is elastic until the hardened strength is reached again.
  const loaded=integratePlasticPath(mat,initialPlasticState(mat),shear(.01),1,{maxStrainIncrement:1e-3}).state
  const q1=equivalentStressOf(loaded.stress)
  const unloaded=integratePlasticPath(mat,loaded,shear(-.002),1,{maxStrainIncrement:1e-4}).state
  const reload=integratePlasticPath(mat,unloaded,shear(.0015),1,{maxStrainIncrement:1e-4}).state
  expect(reload.equivalentPlasticStrain).toBe(unloaded.equivalentPlasticStrain)
  expect(q1).toBeGreaterThan(Y)
})

test('9 pressure-dependent yield: Drucker-Prager slope, strength ceiling and tension floor',()=>{
  const mat=plasticMaterial({...base,frictionCoefficient:.8,strengthLimit:900e6})
  expect(yieldStrength(mat,{pressure:0,equivalentPlasticStrain:0,temperature:300})).toBe(base.cohesion)
  expect(yieldStrength(mat,{pressure:5e8,equivalentPlasticStrain:0,temperature:300})).toBe(base.cohesion+.8*5e8)
  expect(yieldStrength(mat,{pressure:5e9,equivalentPlasticStrain:0,temperature:300})).toBe(900e6)
  expect(yieldStrength(mat,{pressure:-1e9,equivalentPlasticStrain:0,temperature:300})).toBe(0)
  for(const p of [0,2e8,6e8]){
    // Hydrostatic pre-load p, then isochoric shear to saturation: q must settle at Y0 + mu p.
    const s0=[-p,0,0,0,-p,0,0,0,-p]
    const s=integratePlasticPath(mat,initialPlasticState(mat,{stress:s0}),shear(.02),1,{maxStrainIncrement:2e-3}).state
    expect(pressureOf(s.stress)).toBeCloseTo(p,0)
    expect(equivalentStressOf(s.stress)/(base.cohesion+.8*p)).toBeCloseTo(1,9)
  }
  // Pure J2 ignores pressure, friction does not: same shear, higher confinement, different plastic strain.
  const confine=[-6e8,0,0,0,-6e8,0,0,0,-6e8]
  const j2=integratePlasticPath(rock,initialPlasticState(rock,{stress:confine}),shear(.005),1,{maxStrainIncrement:1e-3}).state
  const dp=integratePlasticPath(mat,initialPlasticState(mat,{stress:confine}),shear(.005),1,{maxStrainIncrement:1e-3}).state
  expect(dp.equivalentPlasticStrain).toBeLessThan(j2.equivalentPlasticStrain)
  // Isotropic compression never yields a J2 material: no deviator is produced.
  const crush=integratePlasticPath(mat,initialPlasticState(mat),[-.01,0,0,0,-.01,0,0,0,-.01],1,{maxStrainIncrement:1e-3}).state
  expect(crush.equivalentPlasticStrain).toBe(0)
  expect(pressureOf(crush.stress)).toBeGreaterThan(1e9)
  expect(crush.density).toBeGreaterThan(2700)
  expect(crush.density).toBeCloseTo(2700*Math.exp(.03),6)
})

test('10 irreversible plastic work: monotone ledger, residual stress after full reversal',()=>{
  const e=.01
  const fwd=integratePlasticPath(rock,initialPlasticState(rock),shear(e),1,{maxStrainIncrement:5e-4,history:true})
  const back=integratePlasticPath(rock,fwd.state,shear(-e),1,{maxStrainIncrement:5e-4,history:true})
  const works=[0,...fwd.history!.map(s=>s.plasticWork),...back.history!.map(s=>s.plasticWork)]
  for(let i=1;i<works.length;i++)expect(works[i]).toBeGreaterThanOrEqual(works[i-1])
  const eps=[0,...fwd.history!.map(s=>s.equivalentPlasticStrain),...back.history!.map(s=>s.equivalentPlasticStrain)]
  for(let i=1;i<eps.length;i++)expect(eps[i]).toBeGreaterThanOrEqual(eps[i-1])
  // Net deformation is zero, yet plastic strain and plastic work remain and stress is locked in.
  const end=back.state
  expect(end.plasticWork).toBeGreaterThan(fwd.state.plasticWork*1.5)
  expect(frob(end.plasticStrain)).toBeGreaterThan(1e-3)
  // sigma = C : (e_net - e_p) with e_net = 0 and tr(e_p) = 0  =>  s = -2G e_p, p = 0
  const expected=end.plasticStrain.map(v=>-2*G*v)
  expect(diff(end.stress,expected)/frob(expected)).toBeLessThan(1e-9)
  expect(equivalentStressOf(end.stress)).toBeGreaterThan(1e6)
  // The reversed state sits on the yield surface; a tiny load back the other way is elastic and adds no work.
  expect(equivalentStressOf(end.stress)).toBeCloseTo(base.cohesion,0)
  const small=integratePlasticPath(rock,end,shear(1e-6),1).state
  expect(small.plasticWork).toBe(end.plasticWork)
  expect(small.equivalentPlasticStrain).toBe(end.equivalentPlasticStrain)
})

test('11 thermal softening: smooth monotone loss of strength to zero at the melt point',()=>{
  const hot=plasticMaterial({...base,referenceTemperature:300,meltTemperature:1500,thermalExponent:2})
  expect(thermalSoftening(hot,200)).toBe(1)
  expect(thermalSoftening(hot,300)).toBe(1)
  expect(thermalSoftening(hot,900)).toBeCloseTo(.75,12)
  expect(thermalSoftening(hot,1500)).toBe(0)
  expect(thermalSoftening(hot,3000)).toBe(0)
  let prev=2
  for(let T=300;T<=1500;T+=100){const f=thermalSoftening(hot,T);expect(f).toBeLessThanOrEqual(prev);prev=f}
  expect(thermalSoftening(rock,5000)).toBe(1)   // no melt temperature, no softening
  const level=(T:number)=>integratePlasticPath(hot,initialPlasticState(hot,{temperature:T}),shear(.02),1,{maxStrainIncrement:2e-3}).state
  const q=[300,900,1400].map(T=>equivalentStressOf(level(T).stress))
  expect(q[0]).toBeGreaterThan(q[1])
  expect(q[1]).toBeGreaterThan(q[2])
  expect(q[1]/q[0]).toBeCloseTo(.75,8)
  // At or above melt the material carries no deviatoric stress after any flow.
  const melt=level(1500).stress
  expect(equivalentStressOf(melt)).toBeLessThan(1e-3)
})

test('12 adiabatic heating: plastic work becomes heat, heating softens, elastic steps stay cold',()=>{
  const spec:PlasticMaterialSpec={...base,heatCapacity:900,referenceTemperature:300,meltTemperature:2000,thermalExponent:1}
  const cold=plasticMaterial(spec)
  const warm=plasticMaterial({...spec,taylorQuinney:.9})
  const run=(m:typeof warm)=>integratePlasticPath(m,initialPlasticState(m),shear(.03),1,{maxStrainIncrement:1e-3,history:true})
  const a=run(cold),b=run(warm)
  expect(a.state.temperature).toBe(300)
  expect(b.state.temperature).toBeGreaterThan(300)
  // Isochoric path: density is constant so the heat identity is exact.
  expect(b.state.density).toBeCloseTo(2700,9)
  expect((b.state.temperature-300)*2700*900).toBeCloseTo(.9*b.state.plasticWork,2)
  expect(equivalentStressOf(b.state.stress)).toBeLessThan(equivalentStressOf(a.state.stress))
  expect(b.state.equivalentPlasticStrain).toBeGreaterThan(a.state.equivalentPlasticStrain-1e-12)
  let T=300
  for(const s of b.history!){expect(s.temperature).toBeGreaterThanOrEqual(T);T=s.temperature}
  // Heat-softened strength at the end sits on the softened surface.
  const f=thermalSoftening(warm,b.state.temperature)
  expect(equivalentStressOf(b.state.stress)/(f*base.cohesion)).toBeCloseTo(1,9)
  // Elastic-only path produces no heat.
  const el=integratePlasticPath(warm,initialPlasticState(warm),shear(1e-5),1)
  expect(el.state.temperature).toBe(300)
  expect(el.totals.yieldedSteps).toBe(0)
  // Strong adiabatic softening cannot run away: the bracketed solve still converges and stays bounded.
  const wild=plasticMaterial({...spec,taylorQuinney:1,heatCapacity:200,meltTemperature:900})
  const w=integratePlasticPath(wild,initialPlasticState(wild),shear(.2),1,{maxStrainIncrement:.02})
  expect(Number.isFinite(w.state.temperature)).toBe(true)
  expect(w.state.plasticWork).toBeGreaterThan(0)
  expect(equivalentStressOf(w.state.stress)).toBeLessThan(base.cohesion)
})

test('13 energy ledger: elastic work closes to rounding, plastic work closes with step refinement',()=>{
  const stiff=plasticMaterial({...base,cohesion:1e15})
  const L=[1e-3,4e-4,0,-6e-4,-7e-4,2e-4,0,1e-4,-3e-4].map(v=>v*30)
  const s0=[1e7,2e6,0,2e6,-4e6,0,0,0,1e6]
  const el=integratePlasticPath(stiff,initialPlasticState(stiff,{stress:s0}),L,.5,{maxStrainIncrement:1e-3,maxRotation:.01})
  const eb=energyBalance(stiff,initialPlasticState(stiff,{stress:s0}),el.state)
  expect(Math.abs(eb.work)).toBeGreaterThan(1e3)
  expect(Math.abs(eb.residual)/Math.max(Math.abs(eb.work),Math.abs(eb.elastic))).toBeLessThan(1e-9)
  expect(eb.plastic).toBe(0)
  expect(Math.abs(el.totals.energyResidual)).toBeLessThan(1e-3)
  // Perfect plasticity continuing in the same direction from the surface: balance is exact at any substep count.
  const onSurface=integratePlasticPath(rock,initialPlasticState(rock),shear(.01),1,{maxStrainIncrement:1e-3}).state
  const pp=integratePlasticPath(rock,onSurface,shear(.02),1,{maxStrainIncrement:4e-3})
  const pb=energyBalance(rock,onSurface,pp.state)
  expect(Math.abs(pb.residual)/pb.work).toBeLessThan(1e-9)
  expect(pb.plastic).toBeGreaterThan(0)
  // The step that crosses the surface is the only first-order-in-increment error: it shrinks with refinement.
  const cross=(n:number)=>{
    const r=integratePlasticPath(rock,initialPlasticState(rock),shear(.02),1,{maxStrainIncrement:.02*Math.sqrt(2)/n})
    return Math.abs(energyBalance(rock,initialPlasticState(rock),r.state).residual)
  }
  expect(cross(7)).toBeLessThan(cross(1))
  expect(cross(70)).toBeLessThan(cross(7)/5)
  // Everything on: friction, hardening, heating, spin. Residual is a second-order discretisation error.
  const mat=plasticMaterial({...base,frictionCoefficient:.5,hardening:{kind:'linear',modulus:3e9},heatCapacity:900,taylorQuinney:.8,referenceTemperature:300,meltTemperature:2000})
  const full=[0.02,0.006,0,-0.004,-0.012,0.003,0,0,-0.008].map(v=>v*2)
  const rel=(n:number)=>{
    const r=integratePlasticPath(mat,initialPlasticState(mat,{stress:[-3e8,0,0,0,-3e8,0,0,0,-3e8]}),full,1,{maxStrainIncrement:.04/n,maxRotation:.04/n})
    const b=energyBalance(mat,initialPlasticState(mat,{stress:[-3e8,0,0,0,-3e8,0,0,0,-3e8]}),r.state)
    expect(b.plastic).toBeGreaterThan(0)
    expect(r.totals.energyResidual).toBeCloseTo(b.residual,-1)
    return Math.abs(b.residual)/Math.abs(b.work)
  }
  const r1=rel(1),r4=rel(4),r16=rel(16)
  expect(r16).toBeLessThan(r4)
  expect(r4).toBeLessThan(r1)
  expect(r16).toBeLessThan(2e-2)
})

test('14 cohesive step: diagnostics describe the step and the input state is left untouched',()=>{
  const start=initialPlasticState(rock,{stress:[1e7,0,0,0,-1e7,0,0,0,0]})
  const frozen=JSON.stringify(start)
  const L=shear(50)
  const r=stepPlasticMaterial(rock,start,L,.01)
  expect(JSON.stringify(start)).toBe(frozen)
  expect(r.state).not.toBe(start)
  expect(r.state.stress).not.toBe(start.stress)
  expect(r.diagnostics.yielded).toBe(true)
  expect(r.diagnostics.trialEquivalentStress).toBeGreaterThan(base.cohesion)
  expect(r.diagnostics.equivalentStress).toBeCloseTo(base.cohesion,1)
  expect(r.diagnostics.yieldStrength).toBeCloseTo(base.cohesion,1)
  expect(r.diagnostics.iterations).toBeGreaterThanOrEqual(1)
  expect(r.diagnostics.dissipation).toBeCloseTo(r.state.plasticWork-start.plasticWork,6)
  expect(r.diagnostics.strainIncrement).toBeCloseTo(Math.sqrt(2)*.5,9)
  expect(r.diagnostics.largeIncrement).toBe(true)
  expect(r.state.time).toBe(.01)
  // dt = 0 is the identity.
  const same=stepPlasticMaterial(rock,start,L,0)
  expect(same.state.stress).toEqual(start.stress)
  expect(same.diagnostics.yielded).toBe(false)
  // Determinism.
  expect(JSON.stringify(stepPlasticMaterial(rock,start,L,.01))).toBe(JSON.stringify(r))
  // Bad input is refused, never propagated as NaN.
  expect(()=>stepPlasticMaterial(rock,start,[NaN,0,0,0,0,0,0,0,0],.01)).toThrow(RangeError)
  expect(()=>stepPlasticMaterial(rock,start,L,-1)).toThrow(RangeError)
  expect(()=>stepPlasticMaterial(rock,start,[1,2,3],.1)).toThrow(RangeError)
  expect(()=>stepPlasticMaterial(rock,{...start,stress:[NaN,0,0,0,0,0,0,0,0]},L,.1)).toThrow(RangeError)
  expect(()=>initialPlasticState(rock,{temperature:0})).toThrow(RangeError)
  expect(elasticEnergy(rock,r.state.stress)).toBeGreaterThan(0)
})

test('15 substepped path integration: deterministic counts, function histories, hard cap',()=>{
  const start=initialPlasticState(rock)
  const a=integratePlasticPath(rock,start,shear(.01),1,{maxStrainIncrement:1e-3})
  expect(a.substeps).toBe(Math.ceil(.01*Math.sqrt(2)/1e-3))
  const again=integratePlasticPath(rock,start,shear(.01),1,{maxStrainIncrement:1e-3})
  expect(JSON.stringify(again)).toBe(JSON.stringify(a))
  expect(a.state.time).toBeCloseTo(1,12)
  expect(a.totals.workDone).toBeCloseTo(a.state.workDone,3)
  expect(integratePlasticPath(rock,start,shear(.01),0).substeps).toBe(0)
  expect(()=>integratePlasticPath(rock,start,shear(.01),1,{maxSubsteps:3,maxStrainIncrement:1e-4})).toThrow(/substeps/)
  expect(()=>integratePlasticPath(rock,start,shear(.01),-1)).toThrow(RangeError)
  expect(()=>integratePlasticPath(rock,start,shear(.01),1,{maxStrainIncrement:0})).toThrow(RangeError)
  // A time-dependent gradient: load then unload with equal rates returns the stretch to zero.
  const history=integratePlasticPath(rock,start,t=>shear(t<.5?.02:-.02),1,{maxStrainIncrement:5e-4,history:true})
  expect(history.history!.length).toBe(history.substeps)
  expect(history.state.plasticWork).toBeGreaterThan(0)
  expect(history.history!.at(-1)!.stress).toEqual(history.state.stress)
  expect(history.state.time).toBeCloseTo(1,12)
  // The count follows the spin as well as the stretching.
  expect(integratePlasticPath(rock,start,spinZ(10),1,{maxRotation:.1}).substeps).toBe(100)
  // Substepping a hard path agrees with one fine reference to first order.
  const big=[0.4,0.1,0,-0.1,-0.3,0.05,0,0,-0.1]
  const ref=integratePlasticPath(rock,start,big,1,{maxStrainIncrement:2e-4,maxRotation:.002})
  const mid=integratePlasticPath(rock,start,big,1,{maxStrainIncrement:2e-3,maxRotation:.02})
  const cru=integratePlasticPath(rock,start,big,1,{maxStrainIncrement:2e-2,maxRotation:.2})
  expect(diff(mid.state.stress,ref.state.stress)).toBeLessThan(diff(cru.state.stress,ref.state.stress))
  expect(diff(mid.state.stress,ref.state.stress)/frob(ref.state.stress)).toBeLessThan(.02)
  expect(cru.totals.largeIncrementSteps).toBeGreaterThanOrEqual(0)
})
