import {test,expect} from 'bun:test'
import {createOcean} from '../../src/simulation/ocean.ts'
import {multipleScattering} from '../../src/simulation/multiple.ts'
import {skyScattering} from '../../src/simulation/scattering.ts'

const basin={width:5,height:2,cellM:100,gravityMps2:10,depthM:[10,15,0,10,10,8,20,0,10,10]}
test('rotation over varying depths does not inject energy',()=>{
  const ocean=createOcean({...basin,coriolisPerS:.05},[.1,0,0,0,0,0,0,0,0,0])
  function energy() {
    const {levelM,eastMps,northMps}=ocean.snapshot()
    const d=basin.depthM
    return levelM.reduce((sum,z,i)=>sum+10*z*z+
      (d[i]+(d[i+1]??0))*.5*eastMps[i]**2+(d[i]+(d[i+5]??0))*.5*northMps[i]**2,0)
  }
  const start=energy()
  for(let i=0;i<500;i++) ocean.step(.1)
  expect(energy()).toBeCloseTo(start,8)
})
test('closed coasts conserve each connected volume, even under forcing and rotation',()=>{
  const initial=[.3,0,0,0,0,0,0,0,0,0]
  const ocean=createOcean({...basin,coriolisPerS:.001,dragPerS:.005},initial)
  initial.fill(0)
  for (let i=0;i<500;i++) ocean.step(2,[0,.1*Math.cos(i/30),0,0,0,0,0,0,0,0])
  const s=ocean.snapshot()
  expect(s.levelM.reduce((a,b)=>a+b,0)).toBeCloseTo(.3,11)
  for (const i of [2,3,4,7,8,9]) expect(s.levelM[i]).toBe(0)
  for (const i of [1,2,6,7]) expect(s.eastMps[i]).toBe(0)
  s.levelM.fill(42)
  expect(ocean.snapshot().levelM[0]).not.toBe(42)
})
test('stationary tide balances pressure and a uniform potential cannot drive currents',()=>{
  const tide=[.3,.1,0,0,0,.2,.1,0,0,0]
  const ocean=createOcean(basin,tide)
  ocean.step(1,tide)
  expect(ocean.snapshot().levelM).toEqual(Float64Array.from(tide))
  const still=createOcean(basin)
  still.step(1,new Float64Array(10).fill(.3))
  expect(still.snapshot().eastMps.every(v=>v===0)).toBe(true)
})
test('standing shallow wave reaches opposite phase after L/sqrt(gH), drag dissipates it',()=>{
  const width=64, bed={...basin,width,height:1,depthM:Array(width).fill(10)}
  const initial=Array.from({length:width},(_,i)=>.1*Math.cos(Math.PI*(i+.5)/width))
  for (const dragPerS of [0,.003]) {
    const ocean=createOcean({...bed,dragPerS},initial)
    for (let i=0;i<160;i++) ocean.step(4)
    const {levelM}=ocean.snapshot()
    if (dragPerS) expect(Math.abs(levelM[0])).toBeLessThan(.05)
    else for(let i=0;i<width;i++) expect(levelM[i]).toBeCloseTo(-initial[i],6)
  }
})
test('Coriolis sign deflects eastward current and invalid steps do not change state',()=>{
  const ocean=createOcean({...basin,width:3,height:3,depthM:Array(9).fill(10),coriolisPerS:.01})
  ocean.step(1,[0,.1,.2,0,.1,.2,0,.1,.2])
  const snapshot=ocean.snapshot()
  expect(snapshot.eastMps[0]).toBeGreaterThan(0)
  expect(snapshot.northMps[1]).toBeLessThan(0)
  for (const t of [-1,0,NaN,ocean.maxStepS*2]) expect(()=>ocean.step(t)).toThrow()
  expect(()=>ocean.step(1,[0])).toThrow()
  expect(ocean.snapshot()).toEqual(snapshot)
  expect(()=>createOcean({...basin,depthM:[-1]})).toThrow()
  expect(()=>createOcean(basin,new Float64Array(10).fill(-50))).toThrow()
})

const air={radiusM:6.4e6,heightM:80000,rayleighScaleM:8000,aerosolScaleM:1500,
  rayleighRGB:[5.8e-6,13.5e-6,33.1e-6] as [number, number, number],aerosolPerM:1.4e-5,asymmetry:.76}
test('orders add nonnegative light but preserve the direct ray and exact first order',()=>{
  const first=skyScattering(air,30,50,90)
  const sky=multipleScattering(air,30,50,90,8)
  expect(sky.transmittance).toEqual(first.transmittance)
  expect(sky.byOrder[0]).toEqual(first.radiance)
  expect(multipleScattering(air,30,50,90,1).radiance).toEqual(first.radiance)
  for(let k=0;k<3;k++) {
    expect(sky.radiance[k]).toBeGreaterThan(first.radiance[k])
    expect(sky.byOrder.reduce((s,c)=>s+c[k],0)).toBe(sky.radiance[k])
    for(let j=1;j<8;j++){
      expect(sky.byOrder[j][k]).toBeGreaterThan(0)
      expect(sky.byOrder[j][k]).toBeLessThan(sky.byOrder[j-1][k])
    }
  }
})
test('vertical refinement converges, vacuum and night have no spurious light',()=>{
  const green=(n: number | undefined)=>multipleScattering(air,30,50,90,6,n).byOrder[1][1]
  const reference=green(96)
  expect(Math.abs(green(48)-reference)).toBeLessThan(Math.abs(green(24)-reference))
  const vacuum={...air,rayleighRGB:[0,0,0] as [number, number, number],aerosolPerM:0}
  expect(multipleScattering(vacuum,45,90,0).radiance).toEqual([0,0,0])
  expect(multipleScattering(air,-90,90,0).radiance).toEqual([0,0,0])
  expect(()=>multipleScattering(air,90,90,0,17)).toThrow()
})
