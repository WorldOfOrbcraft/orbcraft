import {expect,test} from 'bun:test'
import {
  KerrFluid3D,CoupledKerrRadiation3D,cartesianKerrSchildMetric,constantOpacityModel,
  idealGasEos3D,minkowski3DMetric,
} from '../../src/physics/relativity'

const thermal = constantOpacityModel({kappaA:3,kappaS:1,radiationConstant:1})
const periodic = {low:{kind:'periodic'},high:{kind:'periodic'}} as const
function grid(curved=false) {
  const fluid = new KerrFluid3D({
    metric:curved ? cartesianKerrSchildMetric(1,0.85) : minkowski3DMetric(),
    eos:idealGasEos3D(4/3), cells:[6,6,6],
    domain:{x1:[3,4],x2:[0,1],x3:[0,1]},
    boundary:curved ? {} : {x1:periodic,x2:periodic,x3:periodic},
  })
  fluid.initialize(()=>({rho:1,p:0.4,v1:0,v2:0,v3:0,b1:0.01,b2:0,b3:0}))
  return fluid
}
const initial = (x:number,y:number,z:number)=>({
  E:1+0.2*Math.sin(2*Math.PI*(x+y+z)),fx:0,fy:0,fz:0,
})

test('transparent periodic beam converges toward unit-speed propagation',()=>{
  const profile=(x:number)=>1+0.1*Math.sin(2*Math.PI*x)
  function error(n:number) {
    const f=new KerrFluid3D({
      metric:minkowski3DMetric(),eos:idealGasEos3D(4/3),cells:[n,4,4],
      domain:{x1:[0,1],x2:[0,1],x3:[0,1]},integrator:'euler',
      boundary:{x1:periodic,x2:periodic,x3:periodic},
    })
    f.initialize(()=>({rho:1,p:0.1,v1:0,v2:0,v3:0}))
    const transparent=constantOpacityModel({kappaA:0,kappaS:0,radiationConstant:1})
    const sim=new CoupledKerrRadiation3D(f,transparent,
      x=>({E:profile(x),fx:profile(x),fy:0,fz:0}),[true,true,true])
    for(let i=0;i<n;i++) sim.step(0.2/n)
    let sum=0
    for(let i=0;i<n;i++) sum+=Math.abs(sim.radiation(i,0,0).eK-profile((i+0.5)/n-0.2))
    return sum/n
  }
  const coarse=error(12), fine=error(24)
  expect(fine).toBeLessThan(0.6*coarse)
  expect(fine).toBeLessThan(0.01)
})

test('3D periodic transport drives all directions and closes the combined energy budget',()=>{
  const f=grid()
  const sim=new CoupledKerrRadiation3D(f,thermal,initial,[true,true,true])
  const before=f.diagnostics().totals.energy+sim.radiationEnergy()
  const start=sim.radiationEnergy()
  for(let n=0;n<5;n++) sim.step()
  // Sample the slope, not the extremum of the sinusoid.
  const r=sim.radiation(1,2,2)
  for(const v of [r.fx,r.fy,r.fz]) expect(Math.abs(v)).toBeGreaterThan(1e-4)
  expect(sim.radiationEnergy()).toBeLessThan(start)
  expect(Math.abs(f.diagnostics().totals.energy+sim.radiationEnergy()-before)).toBeLessThan(1e-12)
  expect(f.diagnostics().maxDivergenceB).toBeLessThan(1e-12)
})

test('Kerr exchange rollback after a partial sweep, recovery and CFL guard',()=>{
  const f=grid(true)
  let calls=0
  const sim=new CoupledKerrRadiation3D(f,{...thermal,opacity(rho,T){
    if (++calls===50) throw new Error('opacity unavailable')
    return thermal.opacity(rho,T)
  }},initial)
  const r=sim.radiationEnergy(), m=f.field('p'), d=f.diagnostics().totals
  expect(()=>sim.step()).toThrow('opacity unavailable')
  expect(f.steps).toBe(0)
  expect(f.field('p')).toEqual(m)
  expect(f.diagnostics().totals).toEqual(d)
  expect(sim.radiationEnergy()).toBe(r)
  expect(sim.energyBudget().toMatter).toBe(0)
  expect(sim.energyBudget().netOutward).toBe(0)
  expect(()=>sim.step(1e4)).toThrow('CFL')
  sim.step()
  expect(f.steps).toBe(1)
  expect(f.diagnostics().radiationTotals.energy).toBeGreaterThan(0)
  expect(sim.energyBudget().toMatter).toBeCloseTo(f.diagnostics().radiationTotals.energy,12)
  expect(Math.abs(sim.energyBudget().residual)).toBeLessThan(1e-12)
  expect(sim.radiationEnergy()).toBeLessThan(r)
  f.step()
  expect(()=>sim.step()).toThrow('independently')
})
