import {test,expect} from 'bun:test'
import {KerrFluid3D} from '../../src/physics/relativity/kerrFluidSolver'
import {minkowski3DMetric} from '../../src/physics/relativity/kerrFluidMetric'
import {idealGasEos3D} from '../../src/physics/relativity/kerrFluidPhysics'
import {constantOpacityModel} from '../../src/physics/relativity/radM1Source'
import {CoupledKerrRadiation3D, MultigroupKerrRadiation3D, planckBandFraction} from '../../src/physics/relativity/kerrRadiation'

const nu=1.380649e-23/6.62607015e-34
const thermal=constantOpacityModel({kappaA:3,kappaS:1,radiationConstant:1})
const low={lowerHz:0,upperHz:nu,thermal}
const high={lowerHz:nu,upperHz:Infinity,thermal}
const initial=()=>({E:0.2,fx:0,fy:0,fz:0})
function gas() {
  const f=new KerrFluid3D({metric:minkowski3DMetric(),eos:idealGasEos3D(4/3),
    cells:[4,4,4],domain:{x1:[0,1],x2:[0,1],x3:[0,1]}})
  f.initialize(()=>({rho:1,p:1,v1:0,v2:0,v3:0}))
  return f
}

test('Planck fractions vs 35-digit mpmath quadrature, narrow bands and tails',()=>{
  for(const [x,v] of [[1,0.03461769106552886],[2,0.181144683332951],[5,0.7545330892093302],[10,0.9904499408381681]] as const) {
    expect(Math.abs(planckBandFraction(0,x*nu,1)-v)).toBeLessThan(1e-15)
    expect(planckBandFraction(x*nu,Infinity,1)+v).toBeCloseTo(1,14)
  }
  expect(planckBandFraction(nu,nu+1,1)).toBeGreaterThan(0)
  expect(planckBandFraction(0,Infinity,1)).toBe(1)
  expect(()=>planckBandFraction(10,5,1)).toThrow()
})

test('one full band preserves the grey solver bitwise',()=>{
  const a=new CoupledKerrRadiation3D(gas(),thermal,initial)
  const b=new MultigroupKerrRadiation3D(gas(),[{...low,upperHz:Infinity}],initial)
  for(let i=0;i<3;i++) {a.step();b.step()}
  expect(a.energyBudget()).toEqual(b.energyBudgets()[0])
  expect(a.fluid.field('p')).toEqual(b.fluid.field('p'))
})

test('LTE and selective absorption with a single shared gas update',()=>{
  const f=gas()
  const lte=new MultigroupKerrRadiation3D(f,[low,high],(_x,_y,_z,b)=>({
    ...initial(),E:b ? planckBandFraction(nu,Infinity,1) : planckBandFraction(0,nu,1),
  }))
  lte.step()
  expect(f.primitive(0,0,0).p).toBeCloseTo(1,13)
  for(const budget of lte.energyBudgets()) expect(Math.abs(budget.toMatter)).toBeLessThan(1e-13)
  const sim=new MultigroupKerrRadiation3D(gas(),[low,{...high,thermal:constantOpacityModel({
    kappaA:0,kappaS:0,radiationConstant:1})}],initial)
  for(let i=0;i<3;i++) sim.step()
  const [a,b]=sim.energyBudgets()
  expect(sim.fluid.steps).toBe(3)
  expect(a!.toMatter).toBeGreaterThan(0)
  expect(b!.toMatter).toBe(0)
  expect(a!.toMatter).toBeCloseTo(sim.fluid.diagnostics().radiationTotals.energy,12)
  expect(Math.abs(a!.residual)).toBeLessThan(1e-13)
})

test('failed second group rolls back every band and matter',()=>{
  const sim=new MultigroupKerrRadiation3D(gas(),[low,{...high,thermal:{...thermal,opacity(){throw Error('missing opacity')}}}],initial)
  const before=sim.energyBudgets()
  expect(()=>sim.step()).toThrow('missing opacity')
  expect(sim.energyBudgets()).toEqual(before)
  expect(sim.fluid.time).toBe(0)
  expect(()=>new MultigroupKerrRadiation3D(gas(),[low,low],initial)).toThrow()
})

test('opposing beams in distinct bands retain longitudinal stress at zero net flux',()=>{
  const sim=new MultigroupKerrRadiation3D(gas(),[low,high],(_x,_y,_z,b)=>({
    E:0.2,fx:b ? 0.2 : -0.2,fy:0,fz:0,
  }))
  const s=sim.matterProjection(0,0,0)
  expect(s.energy).toBeCloseTo(4.4,13)
  expect(s.momentum[0]).toBe(0)
  expect(s.stress[0]).toBeCloseTo(1.4,13)
  expect(s.stress[3]).toBeCloseTo(1,13)
})
