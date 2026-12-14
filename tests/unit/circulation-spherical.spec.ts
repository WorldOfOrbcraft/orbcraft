import {test,expect} from 'bun:test'
import {createCirculation} from '../../src/simulation/circulation.ts'
import {createOcean} from '../../src/simulation/ocean.ts'
import {sphericalScattering} from '../../src/simulation/spherical.ts'
import {skyScattering} from '../../src/simulation/scattering.ts'

const grid={width:3,height:2,layers:3,wetLayers:[3,3,2,3,2,0],cellM:1000,layerM:10,
  gravityMps2:10,stabilityPerS2:.0001,viscosityM2ps:.02,bottomDragPerS:.001,coriolisPerS:.0001}
const wind={eastStressM2ps2:[.001,.001,0,.001,0,0]}
test('one homogeneous layer reproduces shallow water with rotation and bottom drag',()=>{
  const levelM=Float64Array.of(.1,0,0,0,0,0),wetLayers=[1,1,1,1,1,0]
  const ocean=createCirculation({...grid,layers:1,wetLayers,stabilityPerS2:0},{levelM})
  const ref=createOcean({...grid,depthM:wetLayers.map(v=>v*10),dragPerS:grid.bottomDragPerS},levelM)
  for(let i=0;i<40;i++) {ocean.step(10); ref.step(10)}
  for(const name of ['levelM','eastMps','northMps'] as const)
    ref.snapshot()[name].forEach((v: number,i: number)=>expect(ocean.snapshot()[name][i]).toBeCloseTo(v,12))
})
test('stepped bathymetry conserves mass and vertical flow closes every layer',()=>{
  const ocean=createCirculation(grid)
  for(let i=0;i<50;i++) ocean.step(10,wind)
  const {levelM,eastMps:u,northMps:v,upMps:w,buoyancyMps2:b}=ocean.snapshot()
  expect(levelM.reduce((a,x)=>a+x)).toBeCloseTo(0,12)
  expect(w.reduce((a,x,i)=>a+(i<6?x:0),0)).toBeCloseTo(0,12)
  expect(w[6]).not.toBe(0)
  expect(b[6]).not.toBe(0)
  expect(u[0]).not.toBeCloseTo(u[12],6)
  for(let i=0;i<6;i++) for(let k=0;k<3;k++) {
    const j=k*6+i
    if (k>=grid.wetLayers[i]) {
      expect([u[j],v[j],w[j],b[j]]).toEqual([0,0,0,0])
      continue
    }
    const divergence=u[j]-(i%3?u[j-1]:0)+v[j]-(i>=3?v[j-3]:0)
    expect(w[j]-(w[j+6]??0)+divergence*.01).toBeCloseTo(0,14)
  }
})
test('a lateral buoyancy anomaly drives a current without wind or tides',()=>{
  const anomaly=new Float64Array(18)
  anomaly[0]=.001
  const ocean=createCirculation(grid,{buoyancyMps2:anomaly})
  ocean.step(1)
  expect(ocean.snapshot().eastMps[0]).toBeLessThan(0)
  expect(ocean.snapshot().eastMps[6]).toBeLessThan(ocean.snapshot().eastMps[0])
})
test('rest, isolated snapshots and atomic rejection of invalid steps',()=>{
  const ocean=createCirculation(grid)
  ocean.step(ocean.maxStepS)
  const state=ocean.snapshot()
  expect(state.levelM.every(v=>v===0)).toBe(true)
  expect(()=>ocean.step(ocean.maxStepS*2)).toThrow()
  expect(()=>ocean.step(1,{tideM:[NaN]})).toThrow()
  expect(()=>createCirculation({...grid,wetLayers:[4,0,0,0,0,0]})).toThrow()
  expect(ocean.snapshot()).toEqual(state)
  state.levelM[1]=1
  expect(ocean.snapshot().levelM[1]).toBe(0)
})
const air={radiusM:6.4e6,heightM:80000,rayleighScaleM:8000,aerosolScaleM:1500,
  rayleighRGB:[5.8e-6,13.5e-6,33.1e-6] as [number, number, number],aerosolPerM:1.4e-5,asymmetry:.76}
test('spherical paths preserve the first order and order prefix with fixed seed',()=>{
  const direct=skyScattering(air,30,55,45)
  const a=sphericalScattering(air,30,55,45,{seed:5,orders:3})
  const b=sphericalScattering(air,30,55,45,{seed:5,orders:5})
  expect(a.byOrder[0]).toEqual(direct.radiance)
  expect(a.transmittance).toEqual(direct.transmittance)
  expect(b.byOrder.slice(0,3)).toEqual(a.byOrder)
  for(let k=0;k<3;k++) {
    expect(b.radiance[k]).toBeCloseTo(b.byOrder.reduce((s,x)=>s+x[k],0),12)
    expect(b.radiance[k]).toBeGreaterThan(a.radiance[k])
    expect(b.standardError[k]).toBeGreaterThan(0)
  }
})
test('black space, vacuum, twilight, nadir shadow and reflective ground',()=>{
  const dark=sphericalScattering(air,-90,90,0)
  expect(dark.radiance).toEqual([0,0,0])
  const vacuum={...air,rayleighRGB:[0,0,0] as [number, number, number],aerosolPerM:0}
  expect(sphericalScattering(vacuum,45,60,30).radiance).toEqual([0,0,0])
  expect(sphericalScattering(air,-4,25,60).byOrder[1][1]).toBeGreaterThan(0)
  const sea=sphericalScattering(air,50,60,0,{orders:2})
  const snow=sphericalScattering(air,50,60,0,{orders:2,groundAlbedo:[.9,.9,.9]})
  expect(snow.byOrder[1][1]).toBeGreaterThan(sea.byOrder[1][1])
  expect(snow.transmittance).toEqual(sea.transmittance)
  expect(()=>sphericalScattering(air,50,60,0,{groundAlbedo:[2,1,1]})).toThrow()
})
test('spectrally neutral atmosphere is grey and azimuth-independent at solar zenith',()=>{
  const grey={...air,rayleighRGB:[1e-5,1e-5,1e-5] as [number, number, number]}
  const a=sphericalScattering(grey,90,40,0)
  expect(a.radiance[0]).toBe(a.radiance[2])
  expect(a.radiance[1]).toBeCloseTo(sphericalScattering(grey,90,40,90).radiance[1],10)
})
test('orbital rays distinguish space, a grazing shell and a sunlit Lambertian surface',()=>{
  const options={observerAltitudeM:400000,groundAlbedo:[.5,.5,.5] as [number,number,number],samples:64}
  const miss=sphericalScattering(air,90,-1,0,options)
  expect(miss.radiance).toEqual([0,0,0])
  expect(miss.transmittance).toEqual([1,1,1])
  const limb=-Math.acos((air.radiusM+10000)/(air.radiusM+options.observerAltitudeM))*180/Math.PI
  const tangent=sphericalScattering(air,90,limb,0,options)
  expect(tangent.transmittance[1]).toBeLessThan(.5)
  expect(tangent.byOrder[1][1]).toBeGreaterThan(0)
  const vacuum={...air,rayleighRGB:[0,0,0] as [number, number, number],aerosolPerM:0}
  const reflected=sphericalScattering(vacuum,90,-90,0,options)
  expect(reflected.radiance[1]).toBeCloseTo(.5/Math.PI,12)
  expect(reflected.byOrder[1][1]).toBe(0)
  const zenith=sphericalScattering(air,90,90,0,{observerAltitudeM:30000})
  expect(zenith.transmittance[1]).toBeGreaterThan(.99)
})
