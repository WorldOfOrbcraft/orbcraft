import {test,expect} from 'bun:test'
import {seedImpact,integrateImpact,type ImpactAggregate,type ImpactCheckpoint} from '../../src/physics/impact/offline'
import {analyzeRemnants,boundClusters,bondedFragments,classifyCohesion,ejectaEscape,hierarchicalPairs,massSpectrum,
  mergeRemnants,pairBodies,predictReaccretion,radialMassProfile,spinInertia} from '../../src/physics/impact/remnants'

type V=[number,number,number]
const cross=(a:V,b:V):V=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const body=(o:Partial<ImpactAggregate>={}):ImpactAggregate=>({massKg:8,radiusM:1,positionM:[0,0,0],velocityMs:[0,0,0],
  resolution:3,waveSpeedMs:10,failureStrain:.05,...o})
const grain=(o:Partial<ImpactAggregate>={}):ImpactAggregate=>body({massKg:1,radiusM:.05,resolution:1,...o})
const rubble=(cp:ImpactCheckpoint)=>{for(const l of cp.links)l.broken=true;return cp}
function totals(cp:ImpactCheckpoint){
  let m=0;const p:V=[0,0,0],c:V=[0,0,0]
  for(const g of cp.grains){m+=g.mass;for(let k=0;k<3;k++){p[k]+=g.mass*g.velocity[k];c[k]+=g.mass*g.position[k]}}
  const com=c.map(x=>x/m) as V,vcm=p.map(x=>x/m) as V
  const L:V=[0,0,0]
  let ke=0
  for(const g of cp.grains){
    const l=cross(sub(g.position,com),sub(g.velocity,vcm))
    for(let k=0;k<3;k++)L[k]+=g.mass*l[k]
    ke+=.5*g.mass*dot(sub(g.velocity,vcm),sub(g.velocity,vcm))
  }
  return {m,com,vcm,L,ke}
}

test('surviving bonds split by source, plane cuts and full rubbling without touching the input',()=>{
  const cp=seedImpact([body(),body({positionM:[20,0,0],massKg:16})],.001)
  const before=structuredClone(cp)
  const whole=bondedFragments(cp)
  expect(whole.map(f=>f.massKg.toFixed(9))).toEqual(['16.000000000','8.000000000'])
  expect(whole[0].sourceMassKg[0]).toBe(0)
  expect(whole[0].sourceMassKg[1]).toBeCloseTo(16,12)
  expect(whole[1].sourceMassKg[0]).toBeCloseTo(8,12)
  expect(whole[1].sourceMassKg[1]).toBe(0)
  expect(whole[1].bonds).toBe(cp.links.filter(l=>cp.grains[l.a].source===0).length)
  expect(whole[0].centreM[0]).toBeCloseTo(20,12)
  const cut=structuredClone(cp)
  for(const l of cut.links)if((cut.grains[l.a].position[0]<0)!==(cut.grains[l.b].position[0]<0))l.broken=true
  const parts=bondedFragments(cut).filter(f=>f.sourceMassKg[0]>0)
  const negative=cut.grains.filter(g=>g.source===0&&g.position[0]<0).length
  expect(parts.map(f=>f.grains.length).sort((a,b)=>a-b)).toEqual([negative,19-negative].sort((a,b)=>a-b))
  expect(bondedFragments(rubble(structuredClone(cp))).length).toBe(cp.grains.length)
  expect(cp).toEqual(before)
})

test('bonds and gravity give four different verdicts for the same grains',()=>{
  const G=.001,intact=seedImpact([body()],G)
  const a=classifyCohesion(intact)
  expect(new Set(a.classes)).toEqual(new Set(['coherent']))
  expect(a.clusters[0].monolithFraction).toBe(1)
  expect(a.clusters[0].rubblePile).toBe(false)
  // every spring broken, grains still at rest: only gravity holds them
  const heap=classifyCohesion(rubble(seedImpact([body()],G)))
  expect(new Set(heap.classes)).toEqual(new Set(['rubble']))
  expect(heap.clusters[0].rubblePile).toBe(true)
  expect(heap.clusters[0].monolithFraction).toBeCloseTo(1/19,12)
  expect(heap.massKg.rubble).toBeCloseTo(8,12)
  // springs intact but an explosive velocity field: bonds hold pieces gravity would not
  const flung=seedImpact([body()],G)
  for(const p of flung.grains)p.velocity=p.position.map(x=>5*x) as V
  const k=classifyCohesion(flung)
  expect(new Set(k.classes)).toEqual(new Set(['cohesive-only']))
  expect(k.clusters).toEqual([])
  // both gone
  const gone=rubble(structuredClone(flung))
  const f=classifyCohesion(gone)
  expect(new Set(f.classes)).toEqual(new Set(['free']))
  expect(f.massKg.free).toBeCloseTo(8,12)
})

test('iterative unbinding keeps removing grains that only looked bound while the outer shell was present',()=>{
  const G=.001,cp=seedImpact([body()],G)
  // shells of the 19 grain lattice: centre, six at 2/3, twelve at 0.943
  for(const p of cp.grains){
    const r=Math.hypot(...p.position),s=r>.8?.6:r>.5?.08:0
    p.velocity=r?p.position.map(x=>x/r*s) as V:[0,0,0]
  }
  const before=structuredClone(cp)
  // independent single pass over the whole body
  const ids=cp.grains.map((_,i)=>i),M=8
  const vcm=[0,1,2].map(k=>cp.grains.reduce((s,p)=>s+p.mass*p.velocity[k],0)/M) as V
  const soft=(i:number,j:number)=>{
    const p=cp.grains[i],q=cp.grains[j],d=sub(p.position,q.position)
    return Math.sqrt(dot(d,d)+.01*(p.radius+q.radius)**2)
  }
  const onePass=ids.filter(i=>{
    let phi=0
    for(const j of ids)if(j!==i)phi-=G*cp.grains[j].mass/soft(i,j)
    const v=sub(cp.grains[i].velocity,vcm)
    return .5*dot(v,v)+phi<=0
  })
  expect(onePass.length).toBe(7)
  const set=boundClusters(cp,{minGrains:1})
  const centre=cp.grains.findIndex(p=>!Math.hypot(...p.position))
  expect(set.clusters.map(c=>c.grains)).toEqual([[centre]])
  const kept=set.clusters.flatMap(c=>c.grains)
  expect(kept.length).toBeLessThan(onePass.length)
  expect(kept.every(i=>onePass.includes(i))).toBe(true)
  expect(set.passes).toBeGreaterThanOrEqual(2)
  expect(set.free.length+kept.length).toBe(19)
  // fixed point: every kept grain is bound to the final kept set, evaluated independently
  for(const c of set.clusters)for(const i of c.grains){
    let phi=0
    for(const j of c.grains)if(j!==i)phi-=G*cp.grains[j].mass/soft(i,j)
    const v=sub(cp.grains[i].velocity,c.velocityMs)
    expect(.5*dot(v,v)+phi).toBeLessThanOrEqual(0)
  }
  expect(cp).toEqual(before)
  // a gentler field never cascades
  for(const p of cp.grains){const r=Math.hypot(...p.position);if(r>.5&&r<.8)p.velocity=p.position.map(x=>x/r*.04) as V}
  expect(boundClusters(cp).clusters[0].grains.length).toBe(7)
})

test('separate touching blobs give separate clumps and an explosion leaves no clump',()=>{
  const set=boundClusters(seedImpact([body(),body({positionM:[30,0,0],massKg:4,resolution:2})],.001))
  expect(set.clusters.map(c=>c.grains.length)).toEqual([19,8])
  expect(set.clusters[0].massKg).toBeCloseTo(8,12)
  expect(set.clusters[0].energyJ).toBeLessThan(0)
  expect(set.clusters[0].internalKineticJ).toBe(0)
  expect(set.clusters[0].virialRatio).toBe(0)
  expect(set.clusterOf.filter(k=>k===0).length).toBe(19)
  const boom=seedImpact([body()],.001)
  for(const p of boom.grains)p.velocity=p.position.map(x=>3*x) as V
  const none=boundClusters(boom)
  expect(none.clusters).toEqual([])
  expect(none.free.length).toBe(19)
  expect(()=>boundClusters(boom,{minGrains:0})).toThrow()
  expect(()=>boundClusters(boom,{linkFactor:-1})).toThrow()
})

const G2=.2,M2=1000,D2=40
const duo=(speed:number,wave=100)=>{
  const a=body({massKg:M2,resolution:2,waveSpeedMs:wave,failureStrain:.1})
  return seedImpact([{...a,positionM:[-D2/2,0,0],velocityMs:[0,-speed/2,0]},{...a,positionM:[D2/2,0,0],velocityMs:[0,speed/2,0]}],G2,0)
}
test('a bound pair of clumps yields the circular and the eccentric Kepler elements',()=>{
  const mu=G2*2*M2,vc=Math.sqrt(mu/D2)
  const circ=hierarchicalPairs(pairBodies(boundClusters(duo(vc)).clusters),G2)
  expect(circ.nodes.length).toBe(3)
  expect(circ.roots).toEqual([2])
  const o=circ.nodes[2].orbit!
  expect(o.eccentricity).toBeLessThan(1e-6)
  expect(o.semiMajorAxisM).toBeCloseTo(D2,9)
  expect(o.periodS).toBeCloseTo(2*Math.PI*Math.sqrt(D2**3/mu),9)
  expect(o.bindingJ).toBeCloseTo(-G2*M2*M2/(2*D2),6)
  expect(o.overlapping).toBe(false)
  expect(circ.nodes[2].massKg).toBe(2*M2)
  const ecc=hierarchicalPairs(pairBodies(boundClusters(duo(.8*vc)).clusters),G2).nodes[2].orbit!
  const q=.64
  expect(ecc.eccentricity).toBeCloseTo(1-q,9)
  expect(ecc.semiMajorAxisM).toBeCloseTo(D2/(2-q),9)
  expect(ecc.apoapsisM).toBeCloseTo(D2,9)
  expect(ecc.periapsisM).toBeCloseTo(D2*q/(2-q),9)
  const flyby=hierarchicalPairs(pairBodies(boundClusters(duo(1.5*vc)).clusters),G2)
  expect(flyby.roots).toEqual([0,1])
  expect(flyby.nodes.length).toBe(2)
})

test('the pair stays a Kepler pair when the grains are actually integrated',()=>{
  const mu=G2*2*M2,vc=Math.sqrt(mu/D2)
  const start=duo(vc)
  const end=[...integrateImpact(start,12,.05,1e9)].at(-1)!
  expect(boundClusters(end).clusters.length).toBe(2)
  const a0=hierarchicalPairs(pairBodies(boundClusters(start).clusters),G2).nodes[2].orbit!
  const a1=hierarchicalPairs(pairBodies(boundClusters(end).clusters),G2).nodes[2].orbit!
  expect(Math.abs(a1.semiMajorAxisM/a0.semiMajorAxisM-1)).toBeLessThan(.02)
  expect(a1.eccentricity).toBeLessThan(.03)
  expect(a1.separationM).toBeGreaterThan(.97*D2)
})

test('the tightest pair merges first in a triple and a distant bound body joins the root',()=>{
  const a=body({massKg:M2,resolution:2})
  const far=400,v3=Math.sqrt(G2*3*M2/far),vc=Math.sqrt(G2*2*M2/D2)
  const cp=seedImpact([{...a,positionM:[-D2/2,0,0],velocityMs:[0,-vc/2,0]},{...a,positionM:[D2/2,0,0],velocityMs:[0,vc/2,0]},
    {...a,positionM:[0,far,0],velocityMs:[v3,0,0]}],G2,0)
  const tree=hierarchicalPairs(pairBodies(boundClusters(cp).clusters),G2)
  expect(tree.nodes.map(n=>n.leaves)).toEqual([[0],[1],[2],[0,1],[0,1,2]])
  expect(tree.nodes[3].children).toEqual([0,1])
  expect(tree.nodes[4].children).toEqual([2,3])
  expect(tree.roots).toEqual([4])
  expect(tree.nodes[3].orbit!.bindingJ).toBeLessThan(tree.nodes[4].orbit!.bindingJ)
  expect(tree.nodes[4].orbit!.semiMajorAxisM).toBeCloseTo(far,6)
  expect(tree.nodes[4].orbit!.eccentricity).toBeLessThan(1e-6)
  expect(tree.nodes[4].massKg).toBe(3*M2)
  // faster third body: not bound, stays a separate root
  const fast=structuredClone(cp)
  fast.grains.filter(g=>g.source===2).forEach(g=>{g.velocity[0]*=2})
  expect(hierarchicalPairs(pairBodies(boundClusters(fast).clusters),G2).roots).toEqual([2,3])
  expect(()=>hierarchicalPairs([],G2)).toThrow()
  expect(()=>hierarchicalPairs(pairBodies(boundClusters(cp).clusters),0)).toThrow()
})

test('spin of a rigid lattice body is recovered, with isotropic inertia and a breakup fraction',()=>{
  const spin:V=[.1,.2,.3],cp=seedImpact([body({resolution:8,spinRadS:spin,positionM:[3,-2,1],velocityMs:[1,2,3]})],6.6743e-11)
  const s=spinInertia(cp)
  for(let k=0;k<3;k++){
    expect(s.angularVelocityRadS[k]).toBeCloseTo(spin[k],12)
    expect(s.velocityMs[k]).toBeCloseTo([1,2,3][k],12)
  }
  const [lo,mid,hi]=s.principalMomentsKgM2
  expect((hi-lo)/hi).toBeLessThan(1e-9)
  expect(Math.abs(mid/(.4*8*1)-1)).toBeLessThan(.03)
  expect(s.rotationalJ).toBeCloseTo(.5*(.01+.04+.09)*mid,9)
  expect(s.massKg).toBeCloseTo(8,12)
  expect(s.breakupRadS).toBeCloseTo(Math.sqrt(6.6743e-11*8/s.volumeRadiusM**3),15)
  const fast=spinInertia(seedImpact([body({resolution:8,spinRadS:[.2,.4,.6]})],6.6743e-11))
  expect(fast.breakupFraction!/s.breakupFraction!).toBeCloseTo(2,9)
  const nograv=spinInertia(seedImpact([body({spinRadS:spin})],0))
  expect(nograv.breakupFraction).toBeNull()
})

test('a dumbbell has a zero inertia axis that carries no spin, and a lone grain has no spin',()=>{
  const cp=seedImpact([grain({positionM:[1,0,0],velocityMs:[0,1,0]}),grain({positionM:[-1,0,0],velocityMs:[0,-1,0]})],1)
  const s=spinInertia(cp)
  expect(s.principalMomentsKgM2.map(x=>+x.toFixed(12))).toEqual([0,2,2])
  expect(s.principalAxes[0].map(Math.abs).map(x=>+x.toFixed(12))).toEqual([1,0,0])
  expect(s.angularMomentum).toEqual([0,0,2])
  expect(s.angularVelocityRadS.map(x=>+x.toFixed(12))).toEqual([0,0,1])
  const lone=spinInertia(cp,[0])
  expect(lone.principalMomentsKgM2).toEqual([0,0,0])
  expect(lone.angularVelocityRadS).toEqual([0,0,0])
  expect(()=>spinInertia(cp,[0,0])).toThrow()
  expect(()=>spinInertia(cp,[5])).toThrow()
  expect(()=>spinInertia(cp,[])).toThrow()
})

const primary=(extra:ImpactAggregate[],G=1)=>{
  const cp=seedImpact([body({massKg:19,radiusM:1}),...extra],G,0)
  return {cp,core:boundClusters(cp).clusters[0]}
}
test('ejecta split at the two body escape speed and keep the speed at infinity',()=>{
  const d=50,mu=1*(19+1),vesc=Math.sqrt(2*mu/d)
  const {cp,core}=primary([grain({positionM:[d,0,0],velocityMs:[0,.9*vesc,0]}),grain({positionM:[0,d,0],velocityMs:[1.1*vesc,0,0]}),
    grain({positionM:[0,0,-d],velocityMs:[0,0,-1.5*vesc]})])
  expect(core.grains.length).toBe(19)
  const r=ejectaEscape(cp,core)
  expect(r.ejecta.map(e=>e.grain)).toEqual([19,20,21])
  expect(r.ejecta.map(e=>e.escaping)).toEqual([false,true,true])
  expect(r.ejecta[0].escapeSpeedMs).toBeCloseTo(vesc,12)
  expect(r.ejecta[0].semiMajorAxisM).toBeCloseTo(d/(2*(1-.81)),9)
  expect(r.ejecta[1].speedAtInfinityMs).toBeCloseTo(vesc*Math.sqrt(1.21-1),9)
  expect(r.ejecta[2].speedAtInfinityMs).toBeCloseTo(vesc*Math.sqrt(2.25-1),9)
  expect(r.ejecta[2].radialSpeedMs).toBeCloseTo(1.5*vesc,12)
  expect(r.escapingMassKg).toBe(2)
  expect(r.boundMassKg).toBe(1)
  expect(r.escapeMassFraction).toBeCloseTo(2/3,12)
  expect(r.kineticAtInfinityJ).toBeCloseTo(.5*vesc*vesc*(.21+1.25),9)
  expect(r.escapingMomentum[0]).toBeCloseTo(1.1*vesc,12)
  expect(()=>ejectaEscape(cp,core,{captureRadiusM:-1})).toThrow()
  expect(ejectaEscape(cp,core,{grains:[20]}).ejecta.length).toBe(1)
})

test('free fall reaccretion time matches the radial Kepler solution and a circular orbit never returns',()=>{
  const d=50,mu=20,vc=Math.sqrt(mu/d)
  const {cp,core}=primary([grain({positionM:[d,0,0]}),grain({positionM:[0,d,0],velocityMs:[-vc,0,0]}),
    grain({positionM:[0,0,d],velocityMs:[0,0,3]}),grain({positionM:[-d,0,0],velocityMs:[2.5,0,0]})])
  const rc=1
  const rep=ejectaEscape(cp,core,{captureRadiusM:rc})
  const a=d/2,eta=Math.acos(1-rc/a),expected=Math.sqrt(a**3/mu)*(Math.PI-(eta-Math.sin(eta)))
  expect(rep.ejecta[0].hitsPrimary).toBe(true)
  expect(rep.ejecta[0].captureTimeS!).toBeCloseTo(expected,8)
  expect(rep.ejecta[1].hitsPrimary).toBe(false)
  expect(rep.ejecta[1].eccentricity).toBeLessThan(1e-9)
  expect(rep.ejecta[1].periodS).toBeCloseTo(2*Math.PI*Math.sqrt(d**3/mu),9)
  expect(rep.ejecta[2].escaping).toBe(true)
  expect(rep.ejecta[2].hitsPrimary).toBe(false)
  expect(rep.ejecta[3].escaping).toBe(true)
  expect(rep.ejecta[3].hitsPrimary).toBe(true)
  expect(rep.ejecta[3].captureTimeS).toBeNull()
  const f=predictReaccretion(rep)
  expect(f.returning.map(e=>e.grain)).toEqual([19])
  expect(f.flybyImpactors).toEqual([22])
  expect(f.returnFraction).toBeCloseTo(.5,12)
  expect(f.finalMassKg).toBe(20)
  expect(f.firstReturnS).toBe(f.lastReturnS)
  expect(f.halfReturnS).toBe(f.firstReturnS)
  expect(f.returning[0].primaryMassKg).toBe(20)
})

test('an eccentric return time agrees with a separate RK4 integration of the two body orbit',()=>{
  const d=50,mu=20,vt=.1*Math.sqrt(mu/d),rc=1
  const {cp,core}=primary([grain({positionM:[d,0,0],velocityMs:[0,vt,0]})])
  const e=ejectaEscape(cp,core,{captureRadiusM:rc}).ejecta[0]
  expect(e.hitsPrimary).toBe(true)
  expect(e.periapsisM).toBeLessThan(rc)
  const acc=(x:number,y:number)=>{const r3=Math.hypot(x,y)**3;return [-mu*x/r3,-mu*y/r3]}
  let s=[d,0,0,vt],t=0
  const dt=.001,f=(q:number[])=>{const [ax,ay]=acc(q[0],q[1]);return [q[2],q[3],ax,ay]}
  const at=(q:number[],h:number,k:number[])=>q.map((x,i)=>x+h*k[i])
  while(Math.hypot(s[0],s[1])>rc){
    const k1=f(s),k2=f(at(s,dt/2,k1)),k3=f(at(s,dt/2,k2)),k4=f(at(s,dt,k3))
    s=s.map((x,i)=>x+dt/6*(k1[i]+2*k2[i]+2*k3[i]+k4[i]));t+=dt
  }
  expect(Math.abs(e.captureTimeS!/t-1)).toBeLessThan(2e-4)
})

test('mass spectrum reproduces a cumulative power law and fragment concentration',()=>{
  const s=massSpectrum([1,1,1,1,2,2,4,8])
  expect(s.massesKg).toEqual([8,4,2,2,1,1,1,1])
  expect(s.totalKg).toBe(20)
  expect(s.cumulative).toEqual([{massKg:8,count:1},{massKg:4,count:2},{massKg:2,count:4},{massKg:1,count:8}])
  expect(s.cumulativeSlope!).toBeCloseTo(1,12)
  expect(s.largestFraction).toBe(.4)
  expect(s.secondFraction).toBe(.2)
  expect(s.halfMassPieceKg).toBe(4)
  expect(s.effectiveCount).toBeCloseTo(400/(64+16+8+4),12)
  expect(massSpectrum([5]).cumulativeSlope).toBeNull()
  expect(massSpectrum([5]).secondFraction).toBe(0)
  expect(()=>massSpectrum([])).toThrow()
  expect(()=>massSpectrum([1,0])).toThrow()
  const cp=seedImpact([body()],.001)
  for(const l of cp.links)if(cp.grains[l.a].position[0]<0!==cp.grains[l.b].position[0]<0)l.broken=true
  const halves=massSpectrum(bondedFragments(cp).map(f=>f.massKg))
  expect(halves.count).toBe(2)
  expect(halves.totalKg).toBeCloseTo(8,12)
})

test('the radial profile of a lattice sphere is roughly uniform and has the right half mass radius',()=>{
  const cp=seedImpact([body({resolution:8,positionM:[5,5,5]})],.001)
  const p=radialMassProfile(cp,undefined,{shells:4})
  expect(p.centreM[0]).toBeCloseTo(5,12)
  const half=p.radiiM.find(r=>r.fraction===.5)!.radiusM
  expect(Math.abs(half/(.5**(1/3))-1)).toBeLessThan(.06)
  expect(p.radiiM.map(r=>r.fraction)).toEqual([.1,.25,.5,.75,.9])
  expect(p.radiiM.every((r,i,a)=>!i||r.radiusM>=a[i-1].radiusM)).toBe(true)
  const mean=8/(4/3*Math.PI)
  for(const s of p.shells.slice(1,3))expect(Math.abs(s.densityKgM3/mean-1)).toBeLessThan(.3)
  expect(p.shells.reduce((s,x)=>s+x.massKg,0)).toBeCloseTo(8,12)
  expect(p.rmsRadiusM).toBeCloseTo(Math.sqrt(.6),1)
  expect(radialMassProfile(cp,[0,1,2]).massKg).toBe(3*8/cp.grains.length)
  expect(()=>radialMassProfile(cp,undefined,{shells:0})).toThrow()
})

test('an inelastic merger conserves mass, momentum and angular momentum exactly and dissipates energy',()=>{
  const cp=seedImpact([body({resolution:5,positionM:[-2.5,0,0],velocityMs:[2,.3,0],spinRadS:[.1,.2,.3]}),
    body({resolution:4,massKg:5,positionM:[2.5,.4,.2],velocityMs:[-1,0,.2],spinRadS:[-.3,.1,.2]})],.001)
  const ids=(s:number)=>cp.grains.flatMap((g,i)=>g.source===s?[i]:[])
  const parts=[spinInertia(cp,ids(0)),spinInertia(cp,ids(1))]
  const m=mergeRemnants(parts,cp.gravity),all=totals(cp)
  expect(m.massKg).toBeCloseTo(all.m,12)
  for(let k=0;k<3;k++){
    expect(m.velocityMs[k]).toBeCloseTo(all.vcm[k],12)
    expect(m.centreM[k]).toBeCloseTo(all.com[k],12)
    expect(m.angularMomentum[k]).toBeCloseTo(all.L[k],9)
    expect(m.orbitalAngularMomentum[k]+m.partSpinAngularMomentum[k]).toBeCloseTo(all.L[k],9)
  }
  expect(m.initialKineticJ).toBeCloseTo(all.ke,9)
  expect(m.superposed.dissipatedJ).toBeGreaterThan(0)
  expect(m.superposed.dissipatedJ).toBeLessThan(m.initialKineticJ)
  const w=m.superposed.angularVelocityRadS,I=m.superposed.inertiaKgM2
  for(let r=0;r<3;r++)expect(I[3*r]*w[0]+I[3*r+1]*w[1]+I[3*r+2]*w[2]).toBeCloseTo(m.angularMomentum[r],9)
  expect(m.compact.radiusM).toBeCloseTo(Math.cbrt(parts[0].volumeRadiusM**3+parts[1].volumeRadiusM**3),12)
  expect(m.compact.angularVelocityRadS[0]*m.compact.inertiaKgM2).toBeCloseTo(m.angularMomentum[0],9)
  expect(m.compact.breakupFraction).toBeGreaterThan(0)
  expect(mergeRemnants(parts,0).compact.breakupFraction).toBeNull()
  expect(()=>mergeRemnants([],1)).toThrow()
  const solo=mergeRemnants([parts[0]],cp.gravity)
  expect(solo.superposed.dissipatedJ).toBe(0)
  expect(solo.angularMomentum[2]).toBeCloseTo(parts[0].angularMomentum[2],12)
})

test('analysis of an integrated oblique collision partitions every grain once and leaves the checkpoint alone',()=>{
  const a=body({resolution:2,waveSpeedMs:10,failureStrain:.02,spinRadS:[.1,.2,.3],massKg:8,radiusM:1,positionM:[-1.1,0,0],velocityMs:[2,0,0]})
  const start=seedImpact([a,{...a,positionM:[1.1,.2,0],velocityMs:[-2,0,.4]}],.2,.3)
  const end=[...integrateImpact(start,.6,.0005,500)].at(-1)!
  const before=structuredClone(end),r=analyzeRemnants(end)
  expect(end).toEqual(before)
  expect(r.fragments.length).toBeGreaterThan(2)
  expect(r.fragments.reduce((s,f)=>s+f.grains.length,0)).toBe(16)
  expect(r.fragments.reduce((s,f)=>s+f.massKg,0)).toBeCloseTo(16,12)
  const inClusters=r.bound.clusters.flatMap(c=>c.grains)
  expect([...inClusters,...r.bound.free].sort((x,y)=>x-y)).toEqual(end.grains.map((_,i)=>i))
  const p=[0,0,0],t=totals(end)
  for(const c of r.bound.clusters)for(let k=0;k<3;k++)p[k]+=c.massKg*c.velocityMs[k]
  for(const i of r.bound.free)for(let k=0;k<3;k++)p[k]+=end.grains[i].mass*end.grains[i].velocity[k]
  for(let k=0;k<3;k++)expect(p[k]).toBeCloseTo(16*t.vcm[k],9)
  expect(r.cohesion.classes.length).toBe(16)
  expect(Object.values(r.cohesion.massKg).reduce((s,x)=>s+x,0)).toBeCloseTo(16,12)
  expect(r.fragmentSpectrum.count).toBe(r.fragments.length)
  expect(r.primary?.spin.massKg).toBe(r.bound.clusters[0].massKg)
  expect(r.primary!.ejecta.ejecta.length).toBe(16-r.bound.clusters[0].grains.length)
  expect(r.primary!.reaccretion.finalMassKg).toBeGreaterThanOrEqual(r.bound.clusters[0].massKg)
  const zeroG=analyzeRemnants({...end,gravity:0})
  expect(zeroG.primary).toBeNull()
  expect(zeroG.pairs.nodes).toEqual([])
})

test('malformed checkpoints are rejected before any analysis runs',()=>{
  const cp=seedImpact([body()],.001)
  const bad=structuredClone(cp);bad.grains[0].mass=NaN
  expect(()=>bondedFragments(bad)).toThrow()
  const link=structuredClone(cp);link.links[0].b=99
  expect(()=>boundClusters(link)).toThrow()
  expect(()=>classifyCohesion({...cp,version:2} as never)).toThrow()
  expect(()=>classifyCohesion(cp,{rubbleThreshold:0})).toThrow()
  expect(()=>spinInertia({...cp,grains:[]})).toThrow()
})
