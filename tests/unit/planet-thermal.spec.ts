import {expect, test} from 'bun:test'
import {createForceGrid} from '../../src/simulation/planetForces/grid'
import {materialModel, type PlanetMaterial} from '../../src/simulation/planetForces/materials'
import {createThermalLayer} from '../../src/simulation/planetForces/thermal'

const grid=createForceGrid(64,32,6371000)
const {N,W,H}=grid
const ocean=materialModel('ocean')

function layer(material:PlanetMaterial='ocean') {
  const model=materialModel(material), thermal=createThermalLayer(grid,model)
  const heat=new Float32Array(N), scratch=new Float32Array(N), wet=new Uint8Array(N).fill(1)
  const depth=new Float32Array(N).fill(4000), u=new Float32Array(N), v=new Float32Array(N)
  const cap=material==='magma'?10:50
  function energy() {
    let sum=0
    for (let i=0;i<N;i++) sum+=heat[i]*grid.meanCos[Math.floor(i/W)]*(model.globalFluid?1:Math.min(cap,depth[i]))
    return sum
  }
  function move(seconds:number) {thermal.advect(seconds,heat,scratch,wet,depth,u,v)}
  return {heat,wet,depth,u,v,move,energy,thermal}
}

test('a centimetre of floodwater cannot store the heat of a 50 metre mixed layer',()=>{
  const {heat,wet,depth,thermal}=layer()
  depth.set([.011,1,25,50,4000])
  heat.fill(10/ocean.heatScaleK,0,5)
  const t=heat[0], conductance=40*Math.exp(.06*t*ocean.heatScaleK)
  thermal.exchange(1800,heat,wet,depth)
  for(let i=0;i<5;i++) {
    const capacity=1025*3990*Math.min(50,depth[i])
    expect(heat[i]).toBe(Math.fround(t/(1+1800*conductance/capacity)))
  }
  expect(heat[0]).toBeLessThan(heat[1]*.3)
  expect(heat[1]).toBeLessThan(heat[2])
  expect(heat[3]).toBe(heat[4])
})

test('a hot deposit mixes with the present column and boils only the shallowest water',()=>{
  const {heat,wet,depth,thermal}=layer()
  const feed=new Float32Array(N)
  depth.set([.02,5,50,500])
  feed.fill(.05,0,4)
  thermal.exchange(0,heat,wet,depth,feed)
  expect(heat[0]).toBe(Math.fround(thermal.boilCap))
  expect(heat[0]).toBeGreaterThan(heat[1])
  expect(heat[1]).toBeGreaterThan(heat[2])
  expect(heat[2]).toBe(heat[3])
  const added=.05*ocean.layerHeatCapacity
  expect(heat[2]).toBeCloseTo(added/(added+ocean.fluidHeatCapacity),8)
})

test('a common submerged face exchanges equal energy between deep and shallow neighbours across the date line',()=>{
  const {heat,depth,energy,u,move}=layer()
  const row=H/2, i=(row+1)*W-1, j=row*W
  depth[i]=5
  u[i]=50
  heat[i]=.04
  let before=energy(), start=heat[i]
  move(grid.dxE[row]*.125/u[i])
  expect(heat[i]).toBeCloseTo(start*.875,8)
  expect(heat[j]).toBeCloseTo(start*.125*.1,8)
  expect(Math.abs(energy()/before-1)).toBeLessThan(1e-7)
  u[i]=-50
  heat[i]=0
  heat[j]=start
  before=energy()
  move(grid.dxE[row]*.125/50)
  expect(heat[i]).toBeCloseTo(start*.125,8)
  expect(heat[j]).toBeCloseTo(start*(1-.125*.1),8)
  expect(Math.abs(energy()/before-1)).toBeLessThan(1e-7)
})

test('a dry cell is insulated from the liquid on both sides',()=>{
  const {heat,wet,depth,move,u,v}=layer()
  const i=W+10
  wet[i]=0
  depth[i]=0
  heat[i]=.9
  u.fill(20)
  v.fill(-10)
  const before=heat.slice()
  move(2000)
  expect(heat).toEqual(before)
})

for(const material of ['ocean','magma','gas'] as const) {
  test(material+' advection across the polar rows conserves the signed heat integral and preserves sign even with capped work',()=>{
    const {heat,depth,energy,move,u,v}=layer(material)
    for(let i=0;i<N;i++) {
      const y=Math.floor(i/W)
      depth[i]=[.05,1,9,20,70][(i+y)%5]
      u[i]=100*Math.sin(i*7.2)
      v[i]=120*Math.cos(i*3.4)
      heat[i]=-.001*(1+((i+y)%7))
    }
    const before=energy()
    move(1000)
    expect(Math.abs(energy()/before-1)).toBeLessThan(2e-7)
    move(1e7)
    expect(Math.abs(energy()/before-1)).toBeLessThan(2e-7)
    expect(heat.every(x=>Number.isFinite(x)&&x<=1e-8)).toBe(true)
  })
}
