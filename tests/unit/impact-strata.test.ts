import {expect,test} from 'bun:test'
import {
  createStrata,seedStrataParticles,strataBindingEnergy,strataCircularSpeedAt,strataDensityAt,strataEnclosedMass,
  strataEscapeSpeedAt,strataGravityAt,strataMomentOfInertia,strataParticleDiagnostics,strataPotentialAt,strataPressureAt,
  strataProfile,strataRadiusAtMass,strataSpin,strataSpinVelocities,type StrataShellInput
} from '../../src/physics/impact/strata'

const G=6.6743e-11
const R=6.371e6,RHO=5514
const M=4*Math.PI/3*RHO*R**3
const close=(a:number,b:number,rel=1e-12,abs=0)=>expect(Math.abs(a-b)).toBeLessThanOrEqual(abs+rel*Math.max(Math.abs(a),Math.abs(b)))
const uniform=()=>createStrata([{outerRadiusM:R,densityKgM3:RHO}])
// Core / mantle with a density gradient, a step at the boundary and a light crust.
const layered=():StrataShellInput[]=>[
  {outerRadiusM:1.2e6,densityKgM3:12800,outerDensityKgM3:12200,name:'inner core'},
  {outerRadiusM:3.48e6,densityKgM3:11000,outerDensityKgM3:9900,name:'outer core'},
  {outerRadiusM:6.34e6,densityKgM3:5600,outerDensityKgM3:3400,name:'mantle'},
  {outerRadiusM:R,densityKgM3:2800,name:'crust'}
]
// Independent reference: composite 5-point Gauss–Legendre on every shell.
const GX=[0,-.5384693101056831,.5384693101056831,-.906179845938664,.906179845938664]
const GW=[.5688888888888889,.4786286704993665,.4786286704993665,.2369268850561891,.2369268850561891]
function integrate(f:(r:number)=>number,a:number,b:number,panels=40){
  let sum=0
  for(let p=0;p<panels;p++){
    const lo=a+(b-a)*p/panels,hi=a+(b-a)*(p+1)/panels,mid=(lo+hi)/2,half=(hi-lo)/2
    for(let k=0;k<5;k++)sum+=GW[k]*half*f(mid+half*GX[k])
  }
  return sum
}
/** Integrate across shell boundaries so the density jump never lands inside a panel. */
function perShell(shells:StrataShellInput[],f:(r:number,shell:number)=>number,upTo=Infinity,from=0){
  let a=0,total=0
  shells.forEach((s,k)=>{
    const lo=Math.max(a,from),hi=Math.min(s.outerRadiusM,upTo)
    if(hi>lo)total+=integrate(r=>f(r,k),lo,hi)
    a=s.outerRadiusM
  })
  return total
}
function rhoRef(shells:StrataShellInput[],k:number,r:number){
  const inner=k?shells[k-1].outerRadiusM:0,s=shells[k]
  return s.densityKgM3+((s.outerDensityKgM3??s.densityKgM3)-s.densityKgM3)*(r-inner)/(s.outerRadiusM-inner)
}
const massRef=(shells:StrataShellInput[],r:number)=>perShell(shells,(x,k)=>4*Math.PI*x*x*rhoRef(shells,k,x),r)

test('1 model creation validates input, copies it and rejects forged models', () => {
  const input=layered(),before=JSON.stringify(input)
  const model=createStrata(input)
  expect(JSON.stringify(input)).toBe(before)
  input[0].densityKgM3=1
  expect(model.shells[0].innerDensityKgM3).toBe(12800)
  expect(model.shells.map(s=>s.name)).toEqual(['inner core','outer core','mantle','crust'])
  expect(Object.isFrozen(model)).toBe(true)
  expect(Object.isFrozen(model.shells)).toBe(true)
  expect(model.radiusM).toBe(R)
  close(model.shells.reduce((t,s)=>t+s.massKg,0),model.massKg,1e-14)
  model.shells.forEach((s,k)=>{
    expect(s.interiorMassKg).toBe(k?model.shells[k-1].interiorMassKg+model.shells[k-1].massKg:0)
    expect(s.innerRadiusM).toBe(k?model.shells[k-1].outerRadiusM:0)
  })
  close(model.meanDensityKgM3,model.massKg/(4*Math.PI*R**3/3),1e-14)
  const bad:[string,StrataShellInput[],object?][]=[
    ['empty',[]],
    ['non increasing',[{outerRadiusM:2,densityKgM3:1},{outerRadiusM:2,densityKgM3:1}]],
    ['decreasing',[{outerRadiusM:2,densityKgM3:1},{outerRadiusM:1,densityKgM3:1}]],
    ['negative density',[{outerRadiusM:2,densityKgM3:-1}]],
    ['negative outer density',[{outerRadiusM:2,densityKgM3:1,outerDensityKgM3:-1}]],
    ['NaN radius',[{outerRadiusM:NaN,densityKgM3:1}]],
    ['zero radius',[{outerRadiusM:0,densityKgM3:1}]],
    ['Infinity density',[{outerRadiusM:2,densityKgM3:Infinity}]],
    ['zero mass',[{outerRadiusM:2,densityKgM3:0}]],
    ['bad gravity',[{outerRadiusM:2,densityKgM3:1}],{gravityConstant:0}],
    ['bad surface pressure',[{outerRadiusM:2,densityKgM3:1}],{surfacePressurePa:-1}]
  ]
  for(const [name,shells,options] of bad)expect(()=>createStrata(shells,options),name).toThrow(RangeError)
  expect(()=>strataEnclosedMass({...model} as never,1)).toThrow(TypeError)
  expect(()=>createStrata(new Array(4097).fill({outerRadiusM:1,densityKgM3:1}))).toThrow(RangeError)
  // A massless core is legal as long as some shell carries mass.
  expect(createStrata([{outerRadiusM:1,densityKgM3:0},{outerRadiusM:2,densityKgM3:1}]).massKg).toBeGreaterThan(0)
})

test('2 density and enclosed mass match the uniform sphere exactly', () => {
  const model=uniform()
  close(model.massKg,M,1e-14)
  for(const f of [0,1e-9,.01,.1,.25,.5,.75,.9,.99,1]){
    close(strataEnclosedMass(model,f*R),M*f**3,1e-13)
    expect(strataDensityAt(model,f*R)).toBe(RHO)
  }
  expect(strataEnclosedMass(model,0)).toBe(0)
  expect(strataEnclosedMass(model,3*R)).toBe(model.massKg)
  expect(strataDensityAt(model,R*1.0000001)).toBe(0)
  expect(()=>strataEnclosedMass(model,-1)).toThrow(RangeError)
  expect(()=>strataDensityAt(model,NaN)).toThrow(RangeError)
})

test('2 nested shells with gradients and steps match independent quadrature', () => {
  const shells=layered(),model=createStrata(shells)
  for(const r of [1,5e5,1.2e6,2e6,3.48e6,4.5e6,6.34e6,6.35e6,R,2*R])close(strataEnclosedMass(model,r),massRef(shells,Math.min(r,R)),1e-12)
  // Boundaries: density takes the outer shell's inner value, last boundary the last outer value.
  expect(strataDensityAt(model,1.2e6)).toBe(11000)
  expect(strataDensityAt(model,3.48e6)).toBe(5600)
  expect(strataDensityAt(model,R)).toBe(2800)
  expect(strataDensityAt(model,0)).toBe(12800)
  close(strataDensityAt(model,.6e6),12500,1e-14)
  // Mass is continuous across a density step.
  const b=3.48e6
  close(strataEnclosedMass(model,b*(1-1e-12)),strataEnclosedMass(model,b),1e-10)
  // Shell masses telescope.
  model.shells.forEach(s=>close(strataEnclosedMass(model,s.outerRadiusM)-strataEnclosedMass(model,s.innerRadiusM),s.massKg,1e-12))
})

test('3 self-gravity equals the uniform-sphere formulas and the shell theorem', () => {
  const model=uniform()
  for(const f of [1e-6,.2,.5,.8,1])close(strataGravityAt(model,f*R),G*M*f*R/R**3,1e-13)
  for(const f of [1.5,3,10])close(strataGravityAt(model,f*R),G*M/(f*R)**2,1e-13)
  close(strataGravityAt(model,R),9.8,.01) // sanity: Earth-like body
  expect(strataGravityAt(model,0)).toBe(0)
  for(const f of [0,.1,.5,1,2,5])close(strataPotentialAt(model,f*R),f<=1?-G*M*(3-f*f)/(2*R):-G*M/(f*R),1e-13)
  expect(()=>strataGravityAt(model,-1)).toThrow(RangeError)
})

test('3 nested potential is continuous, negative, and integrates back to g', () => {
  const shells=layered(),model=createStrata(shells)
  for(const r of [1e3,1.2e6,2.5e6,3.48e6,5e6,6.34e6,R]){
    close(strataGravityAt(model,r),G*massRef(shells,r)/(r*r),1e-12)
    expect(strataPotentialAt(model,r)).toBeLessThan(0)
  }
  // φ is continuous across every boundary, g is continuous too (mass is).
  for(const s of model.shells.slice(0,-1)){
    const b=s.outerRadiusM
    close(strataPotentialAt(model,b*(1-1e-10)),strataPotentialAt(model,b*(1+1e-10)),1e-9)
    close(strataGravityAt(model,b*(1-1e-10)),strataGravityAt(model,b*(1+1e-10)),1e-9)
  }
  close(strataPotentialAt(model,R),-G*model.massKg/R,1e-14)
  // φ(b)−φ(a) = ∫ g dr by independent quadrature, across several boundaries.
  const a=3e5,b=6.1e6
  const cuts=[a,1.2e6,3.48e6,b]
  let dphi=0
  for(let i=0;i<3;i++)dphi+=integrate(r=>strataGravityAt(model,r),cuts[i],cuts[i+1])
  close(strataPotentialAt(model,b)-strataPotentialAt(model,a),dphi,1e-9)
  // Potential is increasing outward.
  let last=-Infinity
  for(let i=0;i<=200;i++){
    const p=strataPotentialAt(model,R*i/100)
    expect(p).toBeGreaterThanOrEqual(last)
    last=p
  }
})

test('4 hydrostatic pressure matches the uniform sphere and nested quadrature', () => {
  const model=uniform()
  for(const f of [0,.1,.5,.9,1])close(strataPressureAt(model,f*R),2*Math.PI/3*G*RHO**2*R**2*(1-f*f),1e-13)
  close(strataPressureAt(model,0),3*G*M**2/(8*Math.PI*R**4),1e-13) // central pressure, 3GM²/8πR⁴
  expect(strataPressureAt(model,R)).toBe(0)
  expect(strataPressureAt(model,2*R)).toBe(0)
  // Surface pressure shifts everything by a constant.
  const loaded=createStrata([{outerRadiusM:R,densityKgM3:RHO}],{surfacePressurePa:1e5})
  close(strataPressureAt(loaded,.4*R)-strataPressureAt(model,.4*R),1e5,1e-12)
  const shells=layered(),layeredModel=createStrata(shells)
  for(const r of [0,1e5,1.2e6,2.5e6,3.48e6,5e6,6.34e6,R]){
    const ref=perShell(shells,(x,k)=>rhoRef(shells,k,x)*G*massRef(shells,x)/(x*x),R,r)
    close(strataPressureAt(layeredModel,r),ref,1e-9)
  }
  // Pressure is continuous and non-increasing outward; central value is Earth-like (hundreds of GPa).
  for(const s of layeredModel.shells.slice(0,-1)){
    const b=s.outerRadiusM
    close(strataPressureAt(layeredModel,b*(1-1e-12)),strataPressureAt(layeredModel,b*(1+1e-12)),1e-8)
  }
  let last=Infinity
  for(let i=0;i<=300;i++){
    const p=strataPressureAt(layeredModel,R*i/300)
    expect(p).toBeLessThanOrEqual(last*(1+1e-12))
    last=p
  }
  expect(strataPressureAt(layeredModel,0)).toBeGreaterThan(3e11)
  expect(strataPressureAt(layeredModel,0)).toBeLessThan(8e11)
})

test('5 binding energy: uniform 3GM²/5R, virial identity and quadrature on nested shells', () => {
  const model=uniform(),be=strataBindingEnergy(model)
  close(be.bindingEnergyJ,3*G*M*M/(5*R),1e-13)
  close(be.normalized,.6,1e-13)
  expect(be.shellEnergyJ.length).toBe(1)
  // Splitting a uniform sphere into shells must not change anything.
  const split=createStrata([.2,.55,.9,1].map(f=>({outerRadiusM:f*R,densityKgM3:RHO})))
  close(strataBindingEnergy(split).bindingEnergyJ,be.bindingEnergyJ,1e-12)
  close(split.massKg,M,1e-14)
  const shells=layered(),m=createStrata(shells),b=strataBindingEnergy(m)
  expect(b.bindingEnergyJ).toBeGreaterThan(be.bindingEnergyJ*0) // positive
  close(b.shellEnergyJ.reduce((t,v)=>t+v,0),b.bindingEnergyJ,1e-14)
  // U = ½ ∫ ρ φ dV and, for a hydrostatic body with P(R)=0, 3 ∫ P dV = −U (virial).
  const half=.5*perShell(shells,(x,k)=>4*Math.PI*x*x*rhoRef(shells,k,x)*strataPotentialAt(m,x))
  close(b.bindingEnergyJ,-half,1e-9)
  const virial=3*perShell(shells,x=>4*Math.PI*x*x*strataPressureAt(m,x))
  close(b.bindingEnergyJ,virial,1e-9)
  // Centrally concentrated mass binds more strongly than a uniform body of the same mass and radius.
  expect(b.normalized).toBeGreaterThan(.6)
  expect(b.normalized).toBeCloseTo(b.bindingEnergyJ*R/(G*m.massKg**2),12)
})

test('6 moment of inertia: uniform 2/5, thin shell 2/3, nested quadrature', () => {
  const model=uniform(),inertia=strataMomentOfInertia(model)
  close(inertia.momentKgM2,.4*M*R*R,1e-13)
  close(inertia.normalized,.4,1e-13)
  const thin=createStrata([{outerRadiusM:1-1e-6,densityKgM3:0},{outerRadiusM:1,densityKgM3:1}])
  close(strataMomentOfInertia(thin).normalized,2/3,1e-6)
  const shells=layered(),m=createStrata(shells),i=strataMomentOfInertia(m)
  close(i.momentKgM2,perShell(shells,(x,k)=>8*Math.PI/3*x**4*rhoRef(shells,k,x)),1e-11)
  close(i.shellKgM2.reduce((t,v)=>t+v,0),i.momentKgM2,1e-14)
  expect(i.normalized).toBeGreaterThan(.3) // Earth is 0.3307
  expect(i.normalized).toBeLessThan(.4)
  const split=createStrata([.3,.6,1].map(f=>({outerRadiusM:f*R,densityKgM3:RHO})))
  close(strataMomentOfInertia(split).momentKgM2,inertia.momentKgM2,1e-12)
})

test('7 inverse mass coordinate inverts enclosed mass, including steps and voids', () => {
  const model=uniform()
  for(const f of [0,1e-6,.1,.5,.999,1])close(strataRadiusAtMass(model,f*M),R*Math.cbrt(f),1e-12)
  const shells=layered(),m=createStrata(shells)
  for(const r of [3e3,4e5,1.2e6,2.2e6,3.48e6,3.9e6,6.34e6,6.36e6,R])close(strataRadiusAtMass(m,strataEnclosedMass(m,r)),r,1e-11)
  let last=0
  for(let i=0;i<=500;i++){
    const r=strataRadiusAtMass(m,m.massKg*i/500)
    expect(r).toBeGreaterThanOrEqual(last)
    last=r
  }
  expect(strataRadiusAtMass(m,0)).toBe(0)
  close(strataRadiusAtMass(m,m.massKg),R,1e-14)
  // A massless shell is skipped: the smallest radius that already holds the mass is returned.
  const hollow=createStrata([{outerRadiusM:1,densityKgM3:3},{outerRadiusM:2,densityKgM3:0},{outerRadiusM:3,densityKgM3:1}])
  const core=hollow.shells[0].massKg
  close(strataRadiusAtMass(hollow,core),1,1e-12)
  expect(strataRadiusAtMass(hollow,core*(1+1e-9))).toBeGreaterThan(2)
  expect(()=>strataRadiusAtMass(model,-1)).toThrow(RangeError)
  expect(()=>strataRadiusAtMass(model,M*(1+1e-6))).toThrow(RangeError)
  expect(()=>strataRadiusAtMass(model,NaN)).toThrow(RangeError)
})

test('8 escape and circular speed profiles', () => {
  const model=uniform()
  close(strataEscapeSpeedAt(model,R),Math.sqrt(2*G*M/R),1e-13)
  close(strataEscapeSpeedAt(model,0),Math.sqrt(3*G*M/R),1e-13)
  close(strataEscapeSpeedAt(model,3*R),Math.sqrt(2*G*M/(3*R)),1e-13)
  close(strataCircularSpeedAt(model,R),Math.sqrt(G*M/R),1e-13)
  close(strataCircularSpeedAt(model,.5*R),Math.sqrt(G*M/R)*Math.sqrt(.25),1e-13)
  expect(strataCircularSpeedAt(model,0)).toBe(0)
  expect(strataEscapeSpeedAt(model,R)).toBeCloseTo(11186,-2) // Earth-like: 11.2 km/s
  const m=createStrata(layered()),p=strataProfile(m,64)
  expect(p.radiusM.length).toBe(64)
  expect(p.radiusM[0]).toBe(0)
  expect(p.radiusM[63]).toBe(R)
  for(let i=0;i<64;i++){
    const r=p.radiusM[i]
    expect(p.densityKgM3[i]).toBe(strataDensityAt(m,r))
    expect(p.enclosedMassKg[i]).toBe(strataEnclosedMass(m,r))
    expect(p.gravityMs2[i]).toBe(strataGravityAt(m,r))
    expect(p.potentialJkg[i]).toBe(strataPotentialAt(m,r))
    expect(p.pressurePa[i]).toBe(strataPressureAt(m,r))
    expect(p.escapeSpeedMs[i]).toBe(strataEscapeSpeedAt(m,r))
    expect(p.circularSpeedMs[i]).toBe(strataCircularSpeedAt(m,r))
    expect(p.escapeSpeedMs[i]).toBeGreaterThan(p.circularSpeedMs[i])
    if(i)expect(p.escapeSpeedMs[i]).toBeLessThanOrEqual(p.escapeSpeedMs[i-1])
  }
  const sub=strataProfile(m,[R,0,2*R])
  expect(Array.from(sub.radiusM)).toEqual([R,0,2*R])
  expect(sub.pressurePa[2]).toBe(0)
  expect(()=>strataProfile(m,1)).toThrow(RangeError)
  expect(()=>strataProfile(m,[1,-1])).toThrow(RangeError)
})

test('9 equal-mass seeds: deterministic, balanced, mass-faithful and isotropic', () => {
  const shells=layered(),model=createStrata(shells),n=4000
  const before=JSON.stringify(shells)
  const seed=seedStrataParticles(model,{count:n})
  expect(JSON.stringify(shells)).toBe(before)
  expect(seed.count).toBe(n)
  expect(seed.positionM.length).toBe(3*n)
  close(seed.particleMassKg*n,model.massKg,1e-14)
  // Bit-identical on repeat; a phase gives a different, equally valid lattice.
  const again=seedStrataParticles(model,{count:n})
  expect(Array.from(again.positionM)).toEqual(Array.from(seed.positionM))
  const shifted=seedStrataParticles(model,{count:n,phase:.37})
  expect(Array.from(shifted.positionM)).not.toEqual(Array.from(seed.positionM))
  expect(Array.from(shifted.radiusM)).toEqual(Array.from(seed.radiusM))
  for(let i=0;i<n;i++){
    const r=Math.hypot(seed.positionM[3*i],seed.positionM[3*i+1],seed.positionM[3*i+2])
    close(r,seed.radiusM[i],1e-12)
    expect(r).toBeLessThan(R)
    expect(seed.shell[i]).toBe(model.shells.findIndex(s=>seed.radiusM[i]<s.outerRadiusM))
    close(strataEnclosedMass(model,seed.radiusM[i])/model.massKg,seed.massCoordinate[i],1e-11)
  }
  // Per-shell particle counts follow the shell mass fractions to within one pair.
  model.shells.forEach((s,k)=>{
    const count=seed.shell.reduce((t,v)=>t+(v===k?1:0),0)
    expect(Math.abs(count-n*s.massKg/model.massKg)).toBeLessThanOrEqual(2)
  })
  // Cumulative mass fraction at many radii.
  for(const r of [3e5,1.2e6,2e6,3.48e6,5e6,6.34e6]){
    const inside=seed.radiusM.reduce((t,v)=>t+(v<r?1:0),0)/n
    expect(Math.abs(inside-strataEnclosedMass(model,r)/model.massKg)).toBeLessThan(2/n+1e-12)
  }
  const d=strataParticleDiagnostics(seed)
  close(d.massKg,model.massKg,1e-14)
  for(let a=0;a<3;a++){
    expect(Math.abs(d.centerOfMassM[a])).toBeLessThan(1e-6)
    expect(d.momentumKgMs[a]).toBe(0)
    expect(d.angularMomentumKgM2S[a]).toBe(0)
  }
  expect(d.kineticEnergyJ).toBe(0)
  // Inertia tensor ≈ I · identity (isotropy), I within 1% of the analytic closed form.
  const I=strataMomentOfInertia(model).momentKgM2
  for(let a=0;a<3;a++){
    expect(Math.abs(d.inertiaTensorKgM2[4*a]/I-1)).toBeLessThan(.01)
    for(let b=0;b<3;b++)if(a!==b)expect(Math.abs(d.inertiaTensorKgM2[3*a+b]/I)).toBeLessThan(.01)
  }
  expect(Math.abs((d.inertiaTensorKgM2[0]+d.inertiaTensorKgM2[4]+d.inertiaTensorKgM2[8])/3/I-1)).toBeLessThan(2e-4)
  // Offsets and bulk velocity move the body without changing the internal state.
  const moved=seedStrataParticles(model,{count:200,centerM:[1e7,-2e6,3e5],velocityMs:[10,20,30]})
  const md=strataParticleDiagnostics(moved)
  close(md.centerOfMassM[0],1e7,1e-12);close(md.centerOfMassM[1],-2e6,1e-12);close(md.centerOfMassM[2],3e5,1e-9)
  close(md.momentumKgMs[2],model.massKg*30,1e-12)
  expect(Math.abs(md.kineticEnergyAboutCenterOfMassJ)).toBeLessThan(1e-15*md.kineticEnergyJ)
  // Particle count validation.
  for(const count of [0,1,3,2.5,NaN,2**22])expect(()=>seedStrataParticles(model,{count})).toThrow(RangeError)
  expect(()=>seedStrataParticles(model,{count:10,phase:NaN})).toThrow(RangeError)
  expect(()=>seedStrataParticles(model,{count:10,centerM:[0,0] as never})).toThrow(RangeError)
  expect(seedStrataParticles(model,{count:2}).radiusM[0]).toBeCloseTo(strataRadiusAtMass(model,model.massKg/2),0)
})

test('9 uniform sphere seeds follow r = R (m/M)^(1/3) with no radial bias', () => {
  const model=uniform(),n=2000,seed=seedStrataParticles(model,{count:n})
  for(let i=0;i<n;i+=2)close(seed.radiusM[i],R*Math.cbrt((i/2+.5)/(n/2)),1e-12)
  const d=strataParticleDiagnostics(seed)
  close(d.inertiaTensorKgM2[0]+d.inertiaTensorKgM2[4]+d.inertiaTensorKgM2[8],3*.4*M*R*R,.002)
})

test('10 spin of the layered sphere: angular momentum, energy, centrifugal and break-up measures', () => {
  const model=uniform(),w:[number,number,number]=[0,0,7.2921159e-5]
  const spin=strataSpin(model,w)
  close(spin.momentOfInertiaKgM2,.4*M*R*R,1e-13)
  close(spin.angularMomentumKgM2S[2],.4*M*R*R*w[2],1e-13)
  expect(spin.angularMomentumKgM2S[0]).toBe(0)
  close(spin.rotationalEnergyJ,.2*M*R*R*w[2]**2,1e-13)
  close(spin.periodS,2*Math.PI/w[2],1e-14)
  close(spin.equatorialSpeedMs,w[2]*R,1e-14)
  close(spin.centrifugalFraction,w[2]**2*R**3/(G*M),1e-13)
  close(spin.centrifugalFraction,.0034,.05) // Earth: 1/289
  close(spin.breakupRadS,Math.sqrt(G*M/R**3),1e-14)
  close(spin.breakupFraction**2,spin.centrifugalFraction,1e-13)
  const still=strataSpin(model,[0,0,0])
  expect(still.periodS).toBe(Infinity)
  expect(still.rotationalEnergyJ).toBe(0)
  expect(still.breakupFraction).toBe(0)
  expect(strataSpin(model,[0,0,breakup(model)*3]).breakupFraction).toBeCloseTo(3,12)
  expect(()=>strataSpin(model,[0,NaN,0])).toThrow(RangeError)
  expect(()=>strataSpin(model,[1,2] as never)).toThrow(RangeError)
  // Velocity field agrees with ω × r and with the seeded particles.
  const v=strataSpinVelocities([1,0,0, 0,2,0, 0,0,3, 1,1,1],[0,0,2])
  expect(Array.from(v)).toEqual([0,2,0, -4,0,0, 0,0,0, -2,2,0])
  const off=strataSpinVelocities([3,0,0],[0,0,1],[1,0,0])
  expect(Array.from(off)).toEqual([0,2,0])
  expect(()=>strataSpinVelocities([1,2],[0,0,1])).toThrow(RangeError)
  // Seeded particles carry the analytic L = I ω and E = ½ I ω² within particle discretisation.
  const layeredModel=createStrata(layered()),axis:[number,number,number]=[.3e-4,-.2e-4,.6e-4]
  const seed=seedStrataParticles(layeredModel,{count:4000,omegaRadS:axis})
  const sp=strataSpin(layeredModel,axis),d=strataParticleDiagnostics(seed)
  for(let a=0;a<3;a++)close(d.angularMomentumKgM2S[a],sp.angularMomentumKgM2S[a],.01)
  close(d.kineticEnergyAboutCenterOfMassJ,sp.rotationalEnergyJ,.01)
  expect(d.momentumKgMs.every(x=>Math.abs(x)<1e-6)).toBe(true)
  const fromHelper=strataSpinVelocities(seed.positionM,axis)
  expect(Array.from(fromHelper)).toEqual(Array.from(seed.velocityMs))
})

function breakup(model:ReturnType<typeof uniform>){
  return Math.sqrt(G*model.massKg/model.radiusM**3)
}
