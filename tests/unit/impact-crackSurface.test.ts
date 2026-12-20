import {test,expect} from 'bun:test'
import {seedImpact,integrateImpact,inspectImpact,type ImpactAggregate,type ImpactCheckpoint} from '../../src/physics/impact/offline'
import {analyzeCrackSurfaces,classifyPatches,crackAreas,crackEnergies,crackFabric,crackFacets,crackKinematics,crackPatches,
  crackTractions,fragmentInterfaces,patchPlanes} from '../../src/physics/impact/crackSurface'

type V=[number,number,number]
const dot=(a:V,b:V)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const sub=(a:V,b:V):V=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]]
const norm=(a:V)=>Math.sqrt(dot(a,a))
const body=(o:Partial<ImpactAggregate>={}):ImpactAggregate=>({massKg:8,radiusM:1,positionM:[0,0,0],velocityMs:[0,0,0],
  resolution:8,waveSpeedMs:10,failureStrain:.05,...o})
/** Eight grains on a cube: spacing 1 m, grain radius 0.5 m, 1 kg each, k = 50 N/m on the edges. */
const cube=(o:Partial<ImpactAggregate>={})=>seedImpact([body({resolution:2,...o})],.001)
const linkOf=(cp:ImpactCheckpoint,a:number,b:number)=>cp.links.findIndex(l=>l.a===a&&l.b===b)
/** Breaks every spring whose two grains lie on different sides of the plane n.x = offset. */
function cut(cp:ImpactCheckpoint,n:V,offset=1e-3,only?:(p:V)=>boolean){
  for(const l of cp.links){
    const p=cp.grains[l.a].position,q=cp.grains[l.b].position
    if((dot(n,p)>offset)!==(dot(n,q)>offset)&&(!only||only(p)||only(q)))l.broken=true
  }
  return cp
}
const sum=(xs:number[])=>xs.reduce((a,b)=>a+b,0)
const angle=(a:V,b:V)=>Math.acos(Math.min(1,Math.abs(dot(a,b))/(norm(a)*norm(b))))
const RULE=1/Math.SQRT2

test('1. every broken spring becomes one facet whose normal is its axis, independent of a/b order',()=>{
  const cp=cube(),x=linkOf(cp,0,4),diag=linkOf(cp,0,3)
  cp.links[x].broken=cp.links[diag].broken=true
  const before=structuredClone(cp)
  const f=crackFacets(cp)
  expect(cp).toEqual(before)
  expect(f.map(e=>e.link)).toEqual([x,diag].sort((a,b)=>a-b))
  const fx=f.find(e=>e.link===x)!,fd=f.find(e=>e.link===diag)!
  expect(fx.normal).toEqual([1,0,0])
  expect(fx.midpointM).toEqual([0,-.5,-.5])
  expect(fx.separationM).toBeCloseTo(1,12)
  expect(fx.dipRad).toBeCloseTo(Math.PI/2,12)
  expect(fx.dipDirectionRad).toBeCloseTo(Math.PI,12)
  expect(fx.strikeRad).toBeCloseTo(1.5*Math.PI,12)
  // grain 0 -> grain 3 is (0,1,1)/sqrt2: dip 45 degrees towards -y
  expect(fd.normal[1]).toBeCloseTo(RULE,12)
  expect(fd.normal[2]).toBeCloseTo(RULE,12)
  expect(fd.dipRad).toBeCloseTo(Math.PI/4,12)
  expect(fd.dipDirectionRad).toBeCloseTo(1.5*Math.PI,12)
  // exchange the two ends of the first spring: same axis, opposite directed normal
  const swapped=structuredClone(cp),g=swapped.grains
  ;[g[0].position,g[4].position]=[g[4].position,g[0].position]
  const s=crackFacets(swapped).find(e=>e.link===x)!
  expect(s.normal).toEqual(fx.normal)
  expect(s.directedNormal).toEqual([-1,0,0])
  // a spring along -z gets the same axis as one along +z
  const down=cube();down.grains[1].position=[-.5,-.5,-1.5]
  down.links[linkOf(down,0,1)].broken=true
  expect(crackFacets(down)[0].normal).toEqual([0,0,1])
  expect(crackFacets(down)[0].dipRad).toBe(0)
  expect(crackFacets(cube())).toEqual([])
})

test('2. spring areas follow the Crofton calibration and a plane cut recovers the plane area',()=>{
  const cp=cube(),a=crackAreas(cp)
  // every cube grain has three edges (1 m) and three face diagonals (sqrt 2 m): c = 4/(3 + 3/sqrt2)
  const c=4/(3+3/Math.SQRT2)
  expect(a.linkAreaM2[linkOf(cp,0,4)]).toBeCloseTo(c,12)
  expect(a.linkAreaM2[linkOf(cp,0,3)]).toBeCloseTo(c/2,12)
  expect(a.crackAreaM2).toBe(0)
  expect(a.damageFraction).toBe(0)
  for(const l of cp.links)l.broken=true
  const all=crackAreas(cp)
  expect(all.damageFraction).toBe(1)
  expect(all.intactAreaM2).toBeCloseTo(0,12)
  expect(all.crackAreaM2).toBeCloseTo(sum(a.linkAreaM2),12)
  // plane cuts of a lattice sphere (radius 1 m): central section is pi m2
  const area=(n:V)=>crackAreas(cut(seedImpact([body()],.001),n)).crackAreaM2
  const x=area([1,0,0]),y=area([0,1,0]),z=area([0,0,1])
  expect(y).toBeCloseTo(x,10)
  expect(z).toBeCloseTo(x,10)
  for(const n of [[1,0,0],[RULE,RULE,0],[.6,.0,.8],[1/Math.sqrt(3),1/Math.sqrt(3),1/Math.sqrt(3)]] as V[]){
    expect(area(n)/Math.PI).toBeGreaterThan(.7)
    expect(area(n)/Math.PI).toBeLessThan(1.1)
  }
  // length scale: the same body twice as large has four times the area; mass does not matter
  const big=crackAreas(cut(seedImpact([body({radiusM:2,massKg:3})],.001),[1,0,0])).crackAreaM2
  expect(big/x).toBeCloseTo(4,10)
  expect(crackAreas(cut(seedImpact([body(),body({positionM:[9,0,0]})],.001),[1,0,0],0)).bySource.length).toBe(2)
})

test('3. aperture, gap, shear and mode come from the displacement against the reference',()=>{
  const seed=cube(),moved=structuredClone(seed),l=linkOf(seed,0,4)
  moved.links[l].broken=true
  moved.grains[4].position=[.7,-.4,-.5]
  moved.grains[4].velocity=[.5,.3,0]
  moved.grains[0].velocity=[0,0,.1]
  const [k]=crackKinematics(moved,{reference:seed})
  const x:V=[1.2,.1,0],d=norm(x),n:V=[x[0]/d,x[1]/d,0],rel:V=[.5,.3,-.1],vn=dot(rel,n)
  expect(k.link).toBe(l)
  expect(k.apertureM).toBeCloseTo(d-1,12)
  expect(k.gapM).toBeCloseTo(d-1,12)
  expect(k.contact).toBe(false)
  expect(k.normalSpeedMs).toBeCloseTo(vn,12)
  expect(k.shearSpeedMs).toBeCloseTo(norm(sub(rel,[n[0]*vn,n[1]*vn,n[2]*vn])),12)
  expect(k.openingFromReferenceM).toBeCloseTo(.2,12)
  expect(k.shearDisplacementM).toBeCloseTo(.1,12)
  expect(k.shearVectorM![1]).toBeCloseTo(.1,12)
  expect(k.mixityRad).toBeCloseTo(Math.atan2(.1,.2),12)
  expect(k.mode).toBe('mixed')
  // without a reference only the spring geometry is known
  const plain=crackKinematics(moved)[0]
  expect(plain.shearDisplacementM).toBeNull()
  expect(plain.mixityRad).toBeNull()
  expect(plain.mode).toBe('open')
  const mode=(dx:number,dy:number,dz=0)=>{
    const c=structuredClone(seed);c.links[l].broken=true
    c.grains[4].position=[.5+dx,-.5+dy,-.5+dz]
    return crackKinematics(c,{reference:seed})[0]
  }
  expect(mode(0,0).mode).toBe('closed')
  expect(mode(.3,0).mode).toBe('open')
  expect(mode(.1,.3).mode).toBe('sheared')
  expect(mode(.1,.3).shearDisplacementM).toBeCloseTo(.3,12)
  expect(mode(-.2,.4).mode).toBe('sheared')
  expect(mode(-.2,0).mode).toBe('closed')
  const pressed=mode(-.2,0)
  expect(pressed.apertureM).toBeCloseTo(-.2,12)
  expect(pressed.contact).toBe(true)
  expect(pressed.gapM).toBeCloseTo(-.2,12)
  expect(()=>crackKinematics(moved,{reference:cube({resolution:3})})).toThrow()
  const other=structuredClone(seed);other.links.pop()
  expect(()=>crackKinematics(moved,{reference:other})).toThrow()
})

test('4. traction uses the integrator spring law, a compressive contact and the implied strength',()=>{
  const seed=cube(),cp=structuredClone(seed),l=linkOf(seed,0,4),A=crackAreas(seed).linkAreaM2[l]
  cp.links[l].broken=true
  cp.grains[4].position=[.4,-.5,-.5]
  const t=crackTractions(cp,{frictionCoefficient:.6})[0]
  // mu = 0.5 kg, c = 10 m/s, rest = h = 1 m: k = 50 N/m; overlap 0.1 m pushes with 5 N
  expect(t.stiffnessNpm).toBeCloseTo(50,10)
  expect(t.areaM2).toBeCloseTo(A,12)
  expect(t.contactForceN).toBeCloseTo(-5,10)
  expect(t.normalTractionPa).toBeCloseTo(-5/A,10)
  expect(t.springTractionPa).toBeCloseTo(-5/A,10)
  expect(t.strengthPa).toBeCloseTo(50*.05/A,10)
  expect(t.shearTractionPa).toBe(0)
  expect(t.frictionCapacityPa).toBeCloseTo(.6*5/A,10)
  // pulled apart the contact force vanishes while the severed spring would still be loaded
  cp.grains[4].position=[.7,-.5,-.5]
  const open=crackTractions(cp)[0]
  expect(open.contactForceN).toBe(0)
  expect(open.normalTractionPa).toBe(0)
  expect(open.springTractionPa).toBeCloseTo(50*.2/A,10)
  expect(open.frictionCapacityPa).toBeNull()
  // the same law summed over all facets reproduces the integrator's own contact energy
  const squeezed=seedImpact([body({resolution:3})],.001)
  for(const p of squeezed.grains)p.position=p.position.map(v=>.9*v) as V
  for(const e of squeezed.links)e.broken=true
  const report=crackEnergies(squeezed)
  expect(report.totalContactJ).toBeGreaterThan(0)
  expect(report.totalContactJ).toBeCloseTo(inspectImpact(squeezed).elasticJ,10)
  expect(()=>crackTractions(cp,{frictionCoefficient:-1})).toThrow()
})

test('5. fracture energy is a lower bound of the work the integrator booked and exact on a hand case',()=>{
  const cp=cube(),l=linkOf(cp,0,4),A=crackAreas(cp).linkAreaM2[l]
  cp.links[l].broken=true
  const r=crackEnergies(cp)
  // (1/2) k (strain rest)^2 = 0.5 * 50 * 0.05^2
  expect(r.facets[0].failureEnergyJ).toBeCloseTo(.0625,12)
  expect(r.facets[0].fractureEnergyJm2).toBeCloseTo(.0625/A,12)
  expect(r.facets[0].surfaceEnergyJm2).toBeCloseTo(.0625/A/2,12)
  expect(r.meanFractureEnergyJm2).toBeCloseTo(.0625/A,12)
  expect(r.dissipatedJ).toBe(0)
  expect(r.shareOfDissipated).toBeNull()
  expect(r.unbooked).toBe(true)
  expect(crackEnergies(cube()).meanFractureEnergyJm2).toBeNull()
  // a real undamped collision: every break was booked by offline.ts
  const a=body({resolution:2,failureStrain:.02,spinRadS:[.1,.2,.3],positionM:[-1.1,0,0],velocityMs:[2,0,0]})
  const start=seedImpact([a,{...a,positionM:[1.1,.2,0],velocityMs:[-2,0,.4]}],.01,0)
  const end=[...integrateImpact(start,.6,.0005,500)].at(-1)!
  const e=crackEnergies(end),broken=end.links.filter(x=>x.broken).length
  expect(broken).toBeGreaterThan(0)
  expect(e.facets.length).toBe(broken)
  expect(e.unbooked).toBe(false)
  expect(e.totalFailureJ).toBeLessThanOrEqual(e.dissipatedJ)
  expect(e.shareOfDissipated!).toBeGreaterThan(.5)
})

test('6. patches join facets by shared grains or neighbouring midpoints and stay within one aggregate',()=>{
  const one=crackPatches(cut(seedImpact([body()],.001),[1,0,0]))
  expect(one.patches.length).toBe(1)
  const whole=crackAreas(cut(seedImpact([body()],.001),[1,0,0])).crackAreaM2
  expect(one.patches[0].areaM2).toBeCloseTo(whole,10)
  expect(one.patches[0].links.length).toBe(one.patchOf.filter(i=>i===0).length)
  expect(Math.abs(one.patches[0].centroidM[0])).toBeLessThan(1e-9)
  expect(angle(one.patches[0].meanNormal,[1,0,0])).toBeLessThan(1e-6)
  expect(Math.abs(one.patches[0].boundsM.min[0])).toBeLessThan(1e-9)
  expect(Math.abs(one.patches[0].boundsM.max[0])).toBeLessThan(1e-9)
  expect(one.patches[0].boundsM.min[1]).toBeLessThan(-.7)
  expect(one.patches[0].boundsM.max[1]).toBeGreaterThan(.7)
  // two parallel cuts four grain spacings apart are two patches; the larger area is ranked first
  const cp=seedImpact([body()],.001)
  cut(cp,[1,0,0],.0)
  cut(cp,[1,0,0],.5,p=>p[0]>.3)
  const two=crackPatches(cp)
  expect(two.patches.length).toBe(2)
  expect(two.patches[0].areaM2).toBeGreaterThan(two.patches[1].areaM2)
  expect(two.patches[0].centroidM[0]).toBeCloseTo(0,9)
  expect(two.patches[1].centroidM[0]).toBeGreaterThan(.3)
  // two bodies cut identically never merge, even when they touch
  const pair=seedImpact([body({resolution:4}),body({resolution:4,positionM:[2.2,0,0]})],.001)
  cut(pair,[0,1,0],.001)
  const sets=crackPatches(pair)
  expect(sets.patches.map(p=>p.source).sort()).toEqual([0,1])
  expect(sets.patchOf.filter(i=>i<0).length).toBe(pair.links.filter(l=>!l.broken).length)
  expect(crackPatches(cube()).patches).toEqual([])
  expect(()=>crackPatches(cp,{joinFactor:0})).toThrow()
})

test('7. a fitted patch plane recovers a tilted cut far better than any single spring axis',()=>{
  const normals:V[]=[[1,0,0],[RULE,RULE,0],[.6,0,.8],[.5,.5,Math.SQRT1_2]]
  for(const n of normals){
    const cp=cut(seedImpact([body({resolution:10})],.001),n)
    const [fit]=patchPlanes(cp)
    expect(fit.basis).toBe('points')
    expect(angle(fit.normal,n)).toBeLessThan(.06)
    expect(fit.residualRmsM).toBeLessThan(.2)
    expect(fit.flatness!).toBeLessThan(.3)
    expect(fit.inPlaneRmsM![0]).toBeGreaterThanOrEqual(fit.inPlaneRmsM![1])
    expect(fit.inPlaneRmsM![1]).toBeGreaterThan(.2)
    expect(fit.normal[2]).toBeGreaterThanOrEqual(0)
    if(n[1]!==0||n[2]!==0)expect(fit.normalDeviationRad).toBeGreaterThan(angle(fit.normal,n)+.05)
  }
  // facets of the tilted cut alone are lattice-quantised: some axes are tens of degrees away
  const tilted=cut(seedImpact([body({resolution:10})],.001),[RULE,RULE,0])
  expect(Math.max(...crackFacets(tilted).map(f=>angle(f.normal,[RULE,RULE,0])))).toBeGreaterThan(.5)
  // fewer than three midpoints: the mean facet normal stands in
  const small=cube();small.links[linkOf(small,0,4)].broken=true
  const [lone]=patchPlanes(small)
  expect(lone.basis).toBe('facet-normals')
  expect(lone.normal).toEqual([1,0,0])
  expect(lone.flatness).toBeNull()
  expect(lone.residualRmsM).toBe(0)
  expect(patchPlanes(cube())).toEqual([])
})

test('8. the fragment interface graph counts separated bodies, interfaces and independent loops',()=>{
  const half=fragmentInterfaces(cut(seedImpact([body()],.001),[1,0,0]))
  expect(half.fragments.length).toBe(2)
  expect(half.interfaces.length).toBe(1)
  expect(half.internalFacets).toBe(0)
  expect(half.components).toBe(1)
  expect(half.cycles).toBe(0)
  expect(half.interfaces[0].areaM2).toBeCloseTo(crackAreas(cut(seedImpact([body()],.001),[1,0,0])).crackAreaM2,10)
  expect(half.interfaces[0].facets).toBe(crackFacets(cut(seedImpact([body()],.001),[1,0,0])).length)
  // equal mass halves: the one holding grain 0 (most negative x) is fragment 0, so the axis points along +x
  const lattice=seedImpact([body()],.001)
  expect(lattice.grains[0].position[0]).toBeLessThan(0)
  expect(half.interfaces[0].meanNormal![0]).toBeCloseTo(1,6)
  // two perpendicular cuts: four quadrants; edges and the diagonal links make every pair touch
  const quad=fragmentInterfaces(cut(cut(seedImpact([body()],.001),[1,0,0]),[0,1,0]))
  expect(quad.fragments.length).toBe(4)
  expect(quad.interfaces.length).toBe(6)
  expect(quad.cycles).toBe(quad.interfaces.length-4+1)
  // separate bodies are separate components; the second is cut, its two halves form a second component
  const mix=seedImpact([body({resolution:4}),body({resolution:4,positionM:[9,0,0]})],.001)
  cut(mix,[0,1,0],.001,p=>p[0]>5)
  const g=fragmentInterfaces(mix)
  expect(g.fragments.map(f=>f.source).sort()).toEqual([0,1,1])
  expect(g.components).toBe(2)
  expect(g.cycles).toBe(0)
  // a crack that does not split anything is an internal facet, not an interface
  const penny=cube()
  penny.links[linkOf(penny,0,4)].broken=true
  const inner=fragmentInterfaces(penny)
  expect(inner.interfaces).toEqual([])
  expect(inner.internalFacets).toBe(1)
  expect(inner.internalAreaM2).toBeGreaterThan(0)
  expect(inner.fragments.length).toBe(1)
})
test('9. patches are classified as separating, surface-breaking or internal with the pairs they split',()=>{
  const through=classifyPatches(cut(seedImpact([body()],.001),[1,0,0]))
  expect(through.length).toBe(1)
  expect(through[0].kind).toBe('separating')
  expect(through[0].separatedFraction).toBeCloseTo(1,12)
  expect(through[0].fragmentPairs).toEqual([[0,1]])
  expect(through[0].separatingFacets).toBe(through[0].facets)
  // only the +y half of the plane: the sphere stays in one piece but the crack reaches the surface
  const edge=classifyPatches(cut(seedImpact([body()],.001),[1,0,0],.001,p=>p[1]>.3))
  expect(edge.length).toBe(1)
  expect(edge[0].kind).toBe('surface-breaking')
  expect(edge[0].separatedAreaM2).toBe(0)
  expect(edge[0].fragmentPairs).toEqual([])
  expect(edge[0].exposedFacets).toBeGreaterThan(0)
  // a small crack in the middle of the body touches no grain with incomplete coordination
  const core=seedImpact([body({resolution:10})],.001)
  for(const l of core.links){
    const p=core.grains[l.a].position,q=core.grains[l.b].position
    if((p[0]>0)!==(q[0]>0)&&Math.hypot(p[1],p[2])<.3&&Math.hypot(q[1],q[2])<.3)l.broken=true
  }
  const inner=classifyPatches(core)
  expect(inner.length).toBe(1)
  expect(inner[0].kind).toBe('internal')
  expect(inner[0].exposedFacets).toBe(0)
  expect(inner[0].separatingFacets).toBe(0)
  // a half plane that reaches the surface plus a second cut that closes off the corner x>0, y>.6: partly separating
  const chunk=cut(seedImpact([body({resolution:8})],.001),[1,0,0],.001,p=>p[1]>.3)
  cut(chunk,[0,1,0],.6,p=>p[0]>0)
  const part=classifyPatches(chunk)
  expect(part.length).toBe(1)
  expect(part[0].kind).toBe('separating')
  expect(part[0].separatedFraction).toBeGreaterThan(0)
  expect(part[0].separatedFraction).toBeLessThan(1)
  expect(part[0].fragmentPairs.length).toBe(1)
  expect(classifyPatches(cube())).toEqual([])
})

test('10. the fabric tensor reports dominant crack orientation, anisotropy, intensity and a histogram',()=>{
  const plane=cut(seedImpact([body()],.001),[1,0,0])
  const f=crackFabric(plane)
  expect(sum(f.tensor!.map((r,i)=>r[i]))).toBeCloseTo(1,12)
  expect(angle(f.dominantNormal!,[1,0,0])).toBeLessThan(1e-9)
  expect(f.principal!.values[0]).toBeGreaterThan(f.principal!.values[1])
  expect(f.principal!.values[1]).toBeGreaterThanOrEqual(f.principal!.values[2])
  expect(sum([...f.principal!.values])).toBeCloseTo(1,12)
  expect(f.anisotropy!).toBeGreaterThan(.3)
  expect(f.areaM2).toBeCloseTo(crackAreas(plane).crackAreaM2,12)
  expect(f.intensityPerM).toBeCloseTo(f.areaM2/f.volumeM3,12)
  expect(sum(f.histogram.areaM2.flat())).toBeCloseTo(f.areaM2,10)
  expect(f.histogram.areaM2.length).toBe(6)
  expect(f.histogram.areaM2[0].length).toBe(8)
  expect(f.histogram.dipEdgesRad.at(-1)).toBeCloseTo(Math.PI/2,12)
  expect(f.histogram.azimuthEdgesRad.at(-1)).toBeCloseTo(2*Math.PI,12)
  // vertical cut planes of the lattice: only the steepest dip bin and the two opposite azimuths used by x-axis springs
  expect(f.histogram.areaM2.slice(0,3).flat().reduce((a,b)=>a+b,0)).toBeLessThan(.5*f.areaM2)
  // rubble is isotropic: the lattice has cubic symmetry
  const rubble=seedImpact([body()],.001)
  for(const l of rubble.links)l.broken=true
  const iso=crackFabric(rubble,{dipBins:3,azimuthBins:4})
  for(const v of iso.principal!.values)expect(v).toBeCloseTo(1/3,10)
  expect(iso.anisotropy!).toBeLessThan(1e-9)
  expect(iso.histogram.areaM2.length).toBe(3)
  // cracks along z only: one plane family gives anisotropy 1
  const flat=cube();flat.links[linkOf(flat,0,1)].broken=true
  const one=crackFabric(flat)
  expect(one.anisotropy).toBeCloseTo(1,12)
  expect(one.dominantNormal).toEqual([0,0,1])
  expect(one.histogram.areaM2[0][0]).toBeGreaterThan(0)
  const none=crackFabric(cube())
  expect(none.tensor).toBeNull()
  expect(none.principal).toBeNull()
  expect(none.intensityPerM).toBe(0)
  expect(()=>crackFabric(cube(),{dipBins:0})).toThrow()
})

test('analysis bundles all ten results consistently, deterministically and without touching or aliasing the input',()=>{
  const a=body({resolution:2,failureStrain:.02,spinRadS:[.1,.2,.3],positionM:[-1.1,0,0],velocityMs:[2,0,0]})
  const start=seedImpact([a,{...a,positionM:[1.1,.2,0],velocityMs:[-2,0,.4]}],.2,.3)
  const end=[...integrateImpact(start,.6,.0005,500)].at(-1)!
  const before=structuredClone(end)
  const all=analyzeCrackSurfaces(end,{reference:start,frictionCoefficient:.5})
  expect(end).toEqual(before)
  expect(all.facets.length).toBe(end.links.filter(l=>l.broken).length)
  expect(all.facets).toEqual(crackFacets(end))
  expect(all.areas).toEqual(crackAreas(end))
  expect(all.kinematics).toEqual(crackKinematics(end,{reference:start}))
  expect(all.tractions).toEqual(crackTractions(end,{frictionCoefficient:.5}))
  expect(all.energies).toEqual(crackEnergies(end))
  expect(all.patches).toEqual(crackPatches(end))
  expect(all.planes).toEqual(patchPlanes(end))
  expect(all.interfaces).toEqual(fragmentInterfaces(end))
  expect(all.topology).toEqual(classifyPatches(end))
  expect(all.fabric).toEqual(crackFabric(end))
  expect(all.energies.unbooked).toBe(false)
  expect(JSON.parse(JSON.stringify(all))).toEqual(JSON.parse(JSON.stringify(analyzeCrackSurfaces(structuredClone(end),{reference:start,frictionCoefficient:.5}))))
  expect(sum(all.patches.patches.map(p=>p.areaM2))).toBeCloseTo(all.areas.crackAreaM2,10)
  expect(all.topology.length).toBe(all.patches.patches.length)
  all.facets[0].midpointM[0]=1e9
  expect(crackFacets(end)[0].midpointM[0]).not.toBe(1e9)
  expect(end).toEqual(before)
})

test('malformed checkpoints and options are rejected instead of silently producing a surface',()=>{
  const cp=cube()
  const bad=(edit:(c:ImpactCheckpoint)=>void)=>{const c=structuredClone(cp);edit(c);return c}
  expect(()=>crackFacets(bad(c=>{c.version=2 as 1}))).toThrow()
  expect(()=>crackFacets(bad(c=>{c.grains[0].mass=0}))).toThrow()
  expect(()=>crackFacets(bad(c=>{c.links[0].rest=0}))).toThrow()
  expect(()=>crackFacets(bad(c=>{c.links.push({...c.links[0]})}))).toThrow()
  expect(()=>crackFacets(bad(c=>{c.grains[1].position=[...c.grains[0].position] as V;c.links[linkOf(c,0,1)].broken=true}))).toThrow()
  expect(()=>crackAreas(bad(c=>{c.grains[0].dissipatedJ=-1}))).toThrow()
  expect(()=>analyzeCrackSurfaces(cp,{azimuthBins:1.5})).toThrow()
  expect(()=>analyzeCrackSurfaces(cp,{reference:bad(c=>{c.grains.pop()})})).toThrow()
})
