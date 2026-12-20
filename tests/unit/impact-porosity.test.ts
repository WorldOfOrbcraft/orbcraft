import {expect,test} from 'bun:test'
import {
  assertPorousMaterial,cohesiveDamage,cohesiveDissipated,cohesiveEnvelope,cohesiveLoad,cohesiveOpenings,cohesiveRetention,
  compactStep,compactionWork,crackGrow,crackSpeed,createPorousPoint,crushCurvePressure,crushDistension,distensionFromPorosity,
  flawStrengths,griffithEnergy,griffithFlawSize,illustrativePorousRock,normalizePorousPoint,pathWork,poreBulkDensity,poreBulkModulus,
  poreBulkPressure,poreCollapseHeating,poreMatrixPressure,porosityFromDistension,porousMaterialIssues,poreSoundSpeed,stepPorousPoint,
  stressIntensity,virginCompaction,weibullActivated,weibullFailureProbability,weibullStrength
} from '../../src/physics/impact/porosity'

const m=illustrativePorousRock(),c=m.crush,{solidDensity:rho}=m
const near=(a:number,b:number,rel=1e-9)=>expect(Math.abs(a-b)).toBeLessThanOrEqual(rel*Math.max(1,Math.abs(a),Math.abs(b)))
// Deterministic pseudo-random loads for sequence tests.
import {lcg} from '../fixtures/random'

// 1. P-alpha crush curve
test('crush curve: pinned endpoints, midpoint, flat tail and clamping',()=>{
  const {alpha0:a0,elasticPressure:pe,crushPressure:ps}=c
  near(a0,1/.7)
  expect(crushDistension(c,0)).toBe(a0)
  expect(crushDistension(c,pe)).toBe(a0)
  expect(crushDistension(c,ps)).toBe(1)
  expect(crushDistension(c,10*ps)).toBe(1)
  near(crushDistension(c,(pe+ps)/2),1+(a0-1)/4)
  expect(crushDistension(c,ps-1e3)-1).toBeLessThan(1e-9) // zero slope where the last pores close
  expect(crushDistension(c,NaN)).toBe(a0)
  expect(crushDistension({...c,alpha0:1},5e8)).toBe(1)
})
test('crush curve: monotone and inverse round trip',()=>{
  let last=Infinity
  for(let i=0;i<=400;i++){const a=crushDistension(c,i*3e6);expect(a).toBeLessThanOrEqual(last);last=a}
  for(let i=1;i<20;i++){
    const p=c.elasticPressure+(c.crushPressure-c.elasticPressure)*i/20
    near(crushCurvePressure(c,crushDistension(c,p)),p,1e-9)
  }
  expect(crushCurvePressure(c,c.alpha0*2)).toBe(c.elasticPressure)
  expect(crushCurvePressure(c,1)).toBe(c.crushPressure)
})

// 2. irreversible history
test('history: unloading and reloading below the peak never restores pores',()=>{
  const virgin=Object.freeze(virginCompaction(c))
  const loaded=compactStep(c,virgin,6e8)
  expect(loaded.elastic).toBe(false)
  expect(loaded.state.alpha).toBeLessThan(c.alpha0)
  const unloaded=compactStep(c,loaded.state,0)
  expect(unloaded.state.alpha).toBe(loaded.state.alpha)
  expect(unloaded.elastic).toBe(true)
  expect(unloaded.state.peakPressure).toBe(6e8)
  expect(compactStep(c,unloaded.state,3e8).elastic).toBe(true)
  const deeper=compactStep(c,unloaded.state,8e8)
  expect(deeper.elastic).toBe(false)
  expect(deeper.state.alpha).toBeLessThan(loaded.state.alpha)
  expect(virgin).toEqual({alpha:c.alpha0,peakPressure:0})
})
test('history: any pressure sequence leaves alpha = crush curve at the running maximum',()=>{
  const r=lcg(7)
  let s=virginCompaction(c),peak=0,last=Infinity
  for(let i=0;i<500;i++){
    const p=r()*1.4e9
    s=compactStep(c,s,p).state
    peak=Math.max(peak,p)
    expect(s.alpha).toBeLessThanOrEqual(last)
    near(s.alpha,crushDistension(c,peak),1e-12)
    last=s.alpha
  }
  expect(compactStep(c,s,NaN).state.alpha).toBe(s.alpha)
  expect(compactStep(c,s,-5e8).elastic).toBe(true)
})

// 3. work integral
test('work: closed form matches independent midpoint and trapezoid integrals',()=>{
  const full=(c.alpha0-1)*(c.crushPressure+2*c.elasticPressure)/(3*rho)
  near(compactionWork(c,rho,c.alpha0,1),full,1e-12)
  const n=20000,from=c.alpha0,to=1.1
  let mid=0
  const ps:number[]=[],as:number[]=[]
  for(let i=0;i<=n;i++){
    const a=from+(to-from)*i/n
    as.push(a);ps.push(crushCurvePressure(c,a))
    if(i<n){const b=from+(to-from)*(i+1)/n;mid+=crushCurvePressure(c,(a+b)/2)*(a-b)}
  }
  near(compactionWork(c,rho,from,to),mid/rho,1e-6)
  near(compactionWork(c,rho,from,to),pathWork(ps,as,rho),1e-6)
})
test('work: additive over splits, bounded by Pe and Ps, zero without compaction',()=>{
  const mid=1.2,w=compactionWork(c,rho,c.alpha0,mid)+compactionWork(c,rho,mid,1)
  near(w,compactionWork(c,rho,c.alpha0,1),1e-12)
  const full=compactionWork(c,rho,c.alpha0,1)
  expect(full).toBeGreaterThan(c.elasticPressure*(c.alpha0-1)/rho)
  expect(full).toBeLessThan(c.crushPressure*(c.alpha0-1)/rho)
  expect(compactionWork(c,rho,1.2,1.3)).toBe(0)
  expect(compactionWork(c,rho,1.2,1.2)).toBe(0)
  expect(compactionWork({...c,alpha0:1},rho,1,1)).toBe(0)
  expect(compactionWork(c,rho,NaN,1)).toBe(full)
  expect(pathWork([1,2],[1.4],rho)).toBe(0) // mismatched samples do not read past the shorter array
})

// 4. matrix versus bulk
test('matrix vs bulk: pressure, density, porosity and modulus conversions',()=>{
  const a=1/.7,P=3e8
  near(poreMatrixPressure(P,a),P*a)
  near(poreBulkPressure(poreMatrixPressure(P,a),a),P)
  near(poreBulkDensity(rho,a),rho*.7)
  near(distensionFromPorosity(.3),a)
  near(porosityFromDistension(a),.3)
  near(poreBulkModulus(4e10,a),4e10*.7)
  expect(porosityFromDistension(.5)).toBe(0) // distension below 1 is not physical
  expect(poreMatrixPressure(P,NaN)).toBe(P)
})
test('matrix vs bulk: elastic sound speed equals the matrix speed at every distension',()=>{
  const ks=4e10,c0=Math.sqrt(ks/rho)
  for(const a of [1,1.1,1.43,2,5])near(poreSoundSpeed(ks,rho,a),c0,1e-12)
})

// 5. pore-collapse heating
test('heating: deltaT = eta W / cv, partial < full, zero when eta is zero',()=>{
  const h=poreCollapseHeating(m,c.alpha0,1)
  near(h.work,(c.alpha0-1)*(c.crushPressure+2*c.elasticPressure)/(3*rho),1e-12)
  near(h.heat,.8*h.work)
  near(h.deltaT,.8*h.work/800)
  expect(h.deltaT).toBeCloseTo(54.19,1)
  near(h.heatPerVolume,h.heat*rho,1e-12)
  const part=poreCollapseHeating(m,c.alpha0,1.2)
  expect(part.deltaT).toBeGreaterThan(0)
  expect(part.deltaT).toBeLessThan(h.deltaT)
  expect(poreCollapseHeating({...m,heatFraction:0},c.alpha0,1).deltaT).toBe(0)
  expect(poreCollapseHeating({...m,heatFraction:7},c.alpha0,1).heat).toBe(h.work) // efficiency clamps to 1
  expect(poreCollapseHeating(m,1.2,1.3).deltaT).toBe(0)
})
test('heating: a stiffer pore skeleton (higher Ps) heats the matrix more',()=>{
  const soft=poreCollapseHeating(m,c.alpha0,1).deltaT
  const hard=poreCollapseHeating({...m,crush:{...c,crushPressure:3e9}},c.alpha0,1).deltaT
  expect(hard).toBeGreaterThan(2*soft)
})

// 6. Weibull flaw activation
const w=m.weibull
test('weibull: activated count, failure probability, quantile and size effect',()=>{
  near(weibullActivated(w,2*w.volume0,w.sigma0),2)
  near(weibullActivated(w,w.volume0,2*w.sigma0),2**6)
  near(weibullFailureProbability(w,w.volume0,w.sigma0),1-Math.exp(-1))
  near(weibullFailureProbability(w,3,weibullStrength(w,3,.37)),.37,1e-12)
  near(weibullStrength(w,8*m.volume,.5)/weibullStrength(w,m.volume,.5),8**(-1/6),1e-12)
  expect(weibullActivated(w,1,-5e6)).toBe(0)
  expect(weibullFailureProbability(w,0,w.sigma0)).toBe(0)
})
test('weibull: sampled flaws are ascending, seeded, and reproduce the activation law',()=>{
  const a=flawStrengths(w,m.volume,50,3),b=flawStrengths(w,m.volume,50,3),d=flawStrengths(w,m.volume,50,4)
  expect(Array.from(a)).toEqual(Array.from(b))
  expect(Array.from(a)).not.toEqual(Array.from(d))
  for(let i=1;i<a.length;i++)expect(a[i]).toBeGreaterThan(a[i-1])
  expect(flawStrengths(w,1,-4,1).length).toBe(0)
  expect(flawStrengths(w,1,2,NaN).length).toBe(2)
  // mean number of flaws below 1.5 sigma0 in V0 is (1.5)^6, and the weakest flaw has median at N = ln 2
  const sigma=1.5*w.sigma0,seeds=2000
  let count=0
  const first:number[]=[]
  for(let s=0;s<seeds;s++){
    const f=flawStrengths(w,w.volume0,60,s)
    count+=f.filter(x=>x<=sigma).length
    first.push(f[0])
  }
  near(count/seeds,1.5**6,.03)
  first.sort((p,q)=>p-q)
  near(first[seeds>>1]/weibullStrength(w,w.volume0,.5),1,.03)
})

// 7. crack growth
const g=m.crack
test('crack: Griffith flaw size reproduces K = Kc and K scales with sqrt(a)',()=>{
  const sigma=25e6,a=griffithFlawSize(g,sigma)
  near(stressIntensity(g,sigma,a),g.toughness,1e-12)
  near(stressIntensity(g,sigma,4*a),2*g.toughness,1e-12)
  expect(stressIntensity(g,-sigma,a)).toBe(0)
  expect(stressIntensity(g,sigma,0)).toBe(0)
})
test('crack: speed is continuous at Kc, monotone and capped at the terminal speed',()=>{
  const kc=g.toughness
  expect(crackSpeed(g,0)).toBe(0)
  expect(crackSpeed(g,NaN)).toBe(0)
  near(crackSpeed(g,kc*(1-1e-9)),crackSpeed(g,kc*(1+1e-9)),1e-6)
  near(crackSpeed(g,kc),g.subcriticalSpeed,1e-12)
  let last=0
  for(let r=.1;r<50;r*=1.05){const v=crackSpeed(g,r*kc);expect(v).toBeGreaterThanOrEqual(last);expect(v).toBeLessThanOrEqual(g.terminalSpeed);last=v}
  expect(crackSpeed(g,100*kc)).toBeGreaterThan(.999*g.terminalSpeed)
  expect(crackSpeed({...g,subcriticalSpeed:0},.9*kc)).toBe(0)
})
test('crack: overstressed flaw runs through the element, understressed flaw stays put',()=>{
  const sf=2.5e7,a0=griffithFlawSize(g,sf)
  const run=crackGrow(g,a0,1.5*sf,1e-3,.05)
  expect(run.saturated).toBe(true)
  expect(run.length).toBe(.05)
  expect(run.elapsed).toBeLessThan(.05/g.terminalSpeed*3)
  const still=crackGrow(g,a0,.5*sf,1,.05)
  expect(still.saturated).toBe(false)
  expect(still.length-a0).toBeLessThan(1e-7*a0)
  expect(still.converged).toBe(true)
  expect(crackGrow(g,a0,0,10).length).toBe(a0)
  expect(crackGrow(g,a0,NaN,10).length).toBe(a0)
})
test('crack: slow subcritical growth is insensitive to how the interval is split',()=>{
  const sf=2.5e7,a0=griffithFlawSize(g,sf),sigma=.9*sf
  const one=crackGrow(g,a0,sigma,.05).length
  let a=a0
  for(let i=0;i<5;i++)a=crackGrow(g,a,sigma,.01).length
  expect(one).toBeGreaterThan(a0*1.001)
  near(one,a,1e-4)
})

// 8. cohesive strength loss
const law=m.cohesive,{peak,critical}=cohesiveOpenings(law)
test('cohesive: envelope shape, damage, retention and dissipated energy',()=>{
  near(peak,8e-8)
  near(critical,2*law.fractureEnergy/law.strength)
  near(cohesiveEnvelope(law,peak),law.strength)
  expect(cohesiveEnvelope(law,critical)).toBe(0)
  expect(cohesiveEnvelope(law,2*critical)).toBe(0)
  expect(cohesiveEnvelope(law,-1)).toBe(0)
  near(cohesiveRetention(law,(peak+critical)/2),.5)
  expect(cohesiveRetention(law,peak/2)).toBe(1)
  expect(cohesiveRetention(law,critical)).toBe(0)
  expect(cohesiveDamage(law,peak)).toBe(0)
  expect(cohesiveDamage(law,critical)).toBe(1)
  near(cohesiveDissipated(law,critical),law.fractureEnergy,1e-12)
  near(cohesiveDissipated(law,5*critical),law.fractureEnergy,1e-12)
  expect(cohesiveDissipated(law,peak)).toBe(0)
  let d=0,e=0,r=1
  for(let i=1;i<=200;i++){
    const x=critical*i/200
    expect(cohesiveDamage(law,x)).toBeGreaterThanOrEqual(d)
    expect(cohesiveDissipated(law,x)).toBeGreaterThanOrEqual(e)
    expect(cohesiveRetention(law,x)).toBeLessThanOrEqual(r)
    d=cohesiveDamage(law,x);e=cohesiveDissipated(law,x);r=cohesiveRetention(law,x)
  }
})
test('cohesive: unloading follows the damaged secant and damage never heals',()=>{
  const top=cohesiveLoad(law,0,.5*critical)
  near(top.traction,cohesiveEnvelope(law,.5*critical))
  expect(top.damage).toBeGreaterThan(0)
  const down=cohesiveLoad(law,top.deltaMax,.25*critical)
  near(down.traction,cohesiveEnvelope(law,.5*critical)*.5,1e-12)
  expect(down.traction).toBeLessThan(cohesiveEnvelope(law,.25*critical))
  expect(down.deltaMax).toBe(top.deltaMax)
  near(down.damage,top.damage)
  const back=cohesiveLoad(law,down.deltaMax,top.deltaMax)
  near(back.traction,top.traction,1e-12)
  const past=cohesiveLoad(law,back.deltaMax,.75*critical)
  expect(past.damage).toBeGreaterThan(top.damage)
  const closed=cohesiveLoad(law,past.deltaMax,-1e-8)
  near(closed.traction,-law.stiffness*1e-8)
  expect(closed.damage).toBe(past.damage)
  expect(cohesiveLoad(law,past.deltaMax,0).traction).toBe(0)
})

// 9. cohesive material point step
const pt=createPorousPoint(m,11)
test('point: virgin point carries the weakest Weibull flaw sized by Griffith',()=>{
  expect(pt.alpha).toBe(c.alpha0)
  expect(pt.flawStrength).toBe(flawStrengths(w,m.volume,1,11)[0])
  near(stressIntensity(g,pt.flawStrength,pt.flawLength),g.toughness,1e-12)
  expect(createPorousPoint(m,11)).toEqual(pt)
  expect(createPorousPoint(m,12).flawStrength).not.toBe(pt.flawStrength)
})
test('point: pressure ramp compacts, heats and conserves the closed-form work for any substepping',()=>{
  let p=pt
  for(let i=1;i<=100;i++)p=stepPorousPoint(m,p,{pressure:i*1.2e7,tension:0,dt:0}).point
  const full=poreCollapseHeating(m,c.alpha0,1)
  expect(p.alpha).toBe(1)
  near(p.work,full.work,1e-9)
  near(p.temperature,293.15+full.deltaT,1e-9)
  const jump=stepPorousPoint(m,pt,{pressure:1.2e9,tension:0,dt:0})
  near(jump.point.work,p.work,1e-9)
  near(jump.info.deltaT,full.deltaT,1e-12)
  expect(jump.info.elastic).toBe(false)
  const relax=stepPorousPoint(m,jump.point,{pressure:0,tension:0,dt:1})
  expect(relax.info.elastic).toBe(true)
  expect(relax.info.workStep).toBe(0)
  expect(relax.point.alpha).toBe(1)
  expect(relax.point.temperature).toBe(jump.point.temperature)
})
test('point: tension alone never compacts, and compaction stiffens the opening by alpha0',()=>{
  const t=stepPorousPoint(m,pt,{pressure:0,tension:.3*pt.flawStrength,dt:0})
  expect(t.point.alpha).toBe(c.alpha0)
  expect(t.point.work).toBe(0)
  const dense=stepPorousPoint(m,pt,{pressure:2e9,tension:0,dt:0}).point
  const open=stepPorousPoint(m,dense,{pressure:0,tension:.3*pt.flawStrength,dt:0})
  near(t.info.opening/open.info.opening,c.alpha0,1e-12)
})
test('point: tension below the flaw strength damages the interface partly, above it separates it',()=>{
  const sub=stepPorousPoint(m,pt,{pressure:0,tension:.5*pt.flawStrength,dt:1})
  expect(sub.info.opening).toBeGreaterThan(cohesiveOpenings(law).peak)
  expect(sub.info.damage).toBeGreaterThan(0)
  expect(sub.info.damage).toBeLessThan(1)
  near(sub.info.tensileCapacity,law.strength*sub.info.retention,1e-12)
  expect(sub.info.retention).toBeLessThan(1)
  expect(sub.point.failed).toBe(false)
  const over=stepPorousPoint(m,sub.point,{pressure:0,tension:2*pt.flawStrength,dt:1e-3})
  expect(over.info.saturated).toBe(true)
  expect(over.point.failed).toBe(true)
  expect(over.info.damage).toBe(1)
  expect(over.info.retention).toBe(0)
  expect(over.info.tensileCapacity).toBe(0)
  const after=stepPorousPoint(m,over.point,{pressure:0,tension:0,dt:1})
  expect(after.point.failed).toBe(true)
  expect(after.point.openingMax).toBe(over.point.openingMax)
  expect(after.info.damage).toBe(1)
  expect(after.info.opening).toBe(0)
})
test('point: accumulated quantities are monotone under random loading and inputs stay untouched',()=>{
  const frozen=Object.freeze({...pt}),material=structuredClone(m)
  const r=lcg(5)
  let p:typeof pt=frozen
  for(let i=0;i<300;i++){
    const next=stepPorousPoint(m,p,{pressure:r()*1.3e9,tension:r()*pt.flawStrength*1.1,dt:r()*2e-4}).point
    expect(next.alpha).toBeLessThanOrEqual(p.alpha)
    for(const k of ['work','temperature','flawLength','openingMax','time','peakPressure'] as const)expect(next[k]).toBeGreaterThanOrEqual(p[k])
    expect(next.failed||!p.failed).toBe(true)
    p=next
  }
  expect(frozen).toEqual(pt)
  expect(m).toEqual(material)
  const bad=stepPorousPoint(m,pt,{pressure:NaN,tension:NaN,dt:NaN})
  expect(bad.point).toEqual({...pt})
})

// 10. validation, state hygiene and the authored preset
test('validation: the preset is usable, broken materials are named, assert throws',()=>{
  expect(porousMaterialIssues(m)).toEqual([])
  expect(assertPorousMaterial(m)).toBe(m)
  const bad=porousMaterialIssues({...m,poisson:.6,volume:0,heatFraction:2,crush:{...c,crushPressure:c.elasticPressure},specificHeat:NaN})
  expect(bad.length).toBe(5)
  expect(bad.join('|')).toContain('poisson')
  expect(bad.join('|')).toContain('volume')
  expect(bad.join('|')).toContain('specificHeat')
  expect(bad.join('|')).toContain('crush pressures')
  expect(()=>assertPorousMaterial({...m,solidDensity:-1})).toThrow(RangeError)
  const brittle=porousMaterialIssues({...m,cohesive:{...law,fractureEnergy:1e-12}})
  expect(brittle.some(s=>s.includes('cohesive law'))).toBe(true)
})
test('state hygiene: untrusted saves are clamped, failure is re-derived, presets are independent copies',()=>{
  expect(normalizePorousPoint(m,null)).toBeUndefined()
  expect(normalizePorousPoint(m,'x')).toBeUndefined()
  const odd=normalizePorousPoint(m,{alpha:99,peakPressure:-1,work:NaN,temperature:-5,openingMax:10*critical,flawLength:'a'})!
  expect(odd.alpha).toBe(c.alpha0)
  expect(odd.peakPressure).toBe(0)
  expect(odd.work).toBe(0)
  expect(odd.temperature).toBe(0)
  expect(odd.openingMax).toBe(critical)
  expect(odd.failed).toBe(true)
  expect(normalizePorousPoint(m,{alpha:-3})!.alpha).toBe(1)
  expect(normalizePorousPoint(m,pt)).toEqual(pt)
  const a=illustrativePorousRock(),b=illustrativePorousRock()
  a.crush.crushPressure=1
  expect(b.crush.crushPressure).toBe(1e9)
  near(m.cohesive.fractureEnergy,griffithEnergy(m.crack.toughness,m.solidModulus,m.poisson),1e-12)
})
