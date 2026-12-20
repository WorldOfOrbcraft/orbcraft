import {test,expect} from 'bun:test'
import {
  CHEMISTRY_YEAR_S,RESERVOIR_IDS,chemistryDriver,createClimateChemistry,illustrativeCarbonCycle,
  meanSurfaceK,stepClimateChemistry,type ChemistryConfig,type Reservoirs
} from '../../src/simulation/climateChemistry'

const base={referenceK:288,background:{mol:1e20,molarMassKgMol:.028}}
const make=(c:Omit<ChemistryConfig,'referenceK'|'background'>&Partial<ChemistryConfig>)=>
  createClimateChemistry({...base,...c} as ChemistryConfig)
const closes=(chem:ReturnType<typeof make>)=>{
  const d=chem.inspect()
  expect(Math.abs(d.carbonError)).toBeLessThanOrEqual(1e-9*Math.max(1,d.carbonMol))
  expect(Math.abs(d.redoxError)).toBeLessThanOrEqual(1e-9*Math.max(1,Math.abs(d.redoxEq),d.carbonMol))
  for(const id of RESERVOIR_IDS)expect(d.reservoirs[id]).toBeGreaterThanOrEqual(0)
  return d
}

test('the illustrative cycle is an exact steady state and keeps its ledgers',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const before=chem.state().reservoirs
  const report=chem.advance(1e5,288)
  expect(report.limited).toBe(false)
  const after=chem.state().reservoirs
  for(const id of RESERVOIR_IDS)
    if(before[id])expect(Math.abs(after[id]-before[id])/before[id]).toBeLessThan(1e-6)
  const d=closes(chem)
  expect(Math.abs(d.forcing.totalWm2)).toBeLessThan(1e-4)
  expect(d.provenance).toContain('not a reconstruction')
})

test('a CO2 pulse is drawn down by weathering faster when the world is warmer',()=>{
  const run=(T:number)=>{
    const chem=createClimateChemistry(illustrativeCarbonCycle())
    chem.addExternal('co2',5e16)
    const start=chem.state().reservoirs
    chem.advance(2e5,T)
    return {chem,start,end:chem.state().reservoirs}
  }
  const cool=run(288),warm=run(293)
  expect(cool.end.co2).toBeLessThan(cool.start.co2)
  expect(warm.end.co2).toBeLessThan(cool.end.co2)
  expect(warm.end.carbonate).toBeGreaterThan(cool.end.carbonate)
  closes(cool.chem)
  const d=closes(warm.chem)
  expect(d.external.co2).toBe(5e16)
  expect(d.extents.silicateWeathering).toBeGreaterThan(0)
})

test('reservoirs are finite: a flux can never remove more than is present',()=>{
  const chem=make({reservoirsMol:{co2:1e10,carbonate:1e12},
    weathering:{molPerYr:1e15,co2ReferenceMol:1e10,co2Exponent:1,temperatureScaleK:10}})
  chem.advance(50,288)
  const r=chem.state().reservoirs
  expect(r.co2).toBeGreaterThanOrEqual(0)
  expect(r.co2+r.carbonate).toBeCloseTo(1e12+1e10,-3)
  expect(r.co2).toBeLessThan(1e8)
  closes(chem)
})

test('methane burns with two O2 where oxygen exists and stops where it does not',()=>{
  const oxic=make({reservoirsMol:{ch4:1e13,o2:1e18},methaneOxidation:{perYr:.1,o2HalfMol:1e15}})
  oxic.advance(300,288)
  const o=oxic.state().reservoirs
  expect(o.ch4).toBeLessThan(1e13*1e-6)
  expect(1e18-o.o2).toBeCloseTo(2*(1e13-o.ch4),-5)
  expect(o.co2).toBeCloseTo(1e13-o.ch4,-5)
  closes(oxic)
  const anoxic=make({reservoirsMol:{ch4:1e13},methaneOxidation:{perYr:.1,o2HalfMol:1e15}})
  anoxic.advance(300,288)
  expect(anoxic.state().reservoirs.ch4).toBeCloseTo(1e13,-3)
})

test('anoxic photochemistry converts methane and books the lost hydrogen as reductant',()=>{
  const chem=make({reservoirsMol:{ch4:1e14},photochemistry:{perYr:.01,o2ShieldMol:1e15}})
  chem.advance(300,288)
  const r=chem.state().reservoirs
  expect(r.ch4).toBeLessThan(1e14*.1)
  expect(r.ch4).toBeGreaterThan(1e14*.01)
  expect(r.escapedH).toBeCloseTo(8*(1e14-r.ch4),-5)
  closes(chem)
})

test('organic burial makes oxygen that first oxidizes the finite crustal reductant',()=>{
  const chem=make({reservoirsMol:{co2:1e19,reducedCrust:1e18},
    burial:{molPerYr:1e14,co2ReferenceMol:1e19,co2Exponent:0},
    crustOxidation:{perYr:1,o2HalfMol:1e12},maxStepYr:5})
  chem.advance(1000,288)
  const early=chem.state().reservoirs
  expect(early.o2).toBeLessThan(1e14*1000*1e-3)
  expect(early.oxidizedCrust).toBeCloseTo(4*(1e17-early.o2),-6)
  closes(chem)
  chem.advance(4000,288)
  const late=chem.state().reservoirs
  expect(late.reducedCrust).toBeLessThan(1e18*1e-6)
  expect(late.o2).toBeGreaterThan(2e17)
  expect(late.oxidizedCrust+late.reducedCrust).toBeCloseTo(1e18,-6)
  expect(late.organic).toBeCloseTo(5e17,-6)
  closes(chem)
})

test('mantle oxidation state sets the CO2/CH4 split and subduction spends crustal reductant',()=>{
  const gas=make({reservoirsMol:{mantleC:1e18},mantleOxidationState:0,recycling:{mantlePerYr:1e-3}})
  gas.advance(100,288)
  const g=gas.state().reservoirs
  expect(g.ch4).toBeCloseTo(g.co2,-3)
  expect(g.ch4+g.co2).toBeCloseTo(1e18-g.mantleC,-3)
  closes(gas)
  const slab=make({reservoirsMol:{carbonate:1e18,reducedCrust:8e17},mantleOxidationState:0,
    recycling:{subductionPerYr:1e-2}})
  slab.advance(2000,288)
  const s=slab.state().reservoirs
  expect(s.mantleC).toBeCloseTo(2e17,-4)
  expect(s.reducedCrust).toBeLessThan(1)
  expect(s.oxidizedCrust).toBeCloseTo(8e17,-4)
  closes(slab)
})

test('volcanic activity scales tectonic fluxes through time',()=>{
  const run=(a:(t:number)=>number)=>{
    const chem=make({reservoirsMol:{carbonate:1e18},recycling:{carbonatePerYr:1e-4},volcanicActivity:a,maxStepYr:1})
    chem.advance(100,288)
    return chem.state().reservoirs.co2
  }
  const quiet=run(()=>1),pulse=run(t=>t>50?5:1)
  expect(pulse).toBeGreaterThan(quiet*2)
})

test('radiative forcing is zero at the baseline and follows the published fits',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const base=chem.concentrations()
  expect(chem.forcingWm2()).toBe(0)
  chem.addExternal('co2',5e16)
  const now=chem.concentrations()
  expect(chem.forcing().co2Wm2).toBeCloseTo(5.35*Math.log(now.co2/base.co2),12)
  expect(chem.forcing().co2Wm2).toBeCloseTo(5.35*Math.LN2,2)
  chem.addExternal('ch4',4e13)
  const now2=chem.concentrations()
  expect(chem.forcing().ch4Wm2).toBeCloseTo(.036*(Math.sqrt(now2.ch4*1e9)-Math.sqrt(base.ch4*1e9)),12)
  expect(chem.forcingWm2()).toBeCloseTo(chem.forcing().co2Wm2+chem.forcing().ch4Wm2,12)
  expect(chem.forcing().outsideCalibration).toBe(false)
  chem.addExternal('co2',1e19)
  expect(chem.forcing().outsideCalibration).toBe(true)
})

test('custom gas laws, coefficients and baselines are configurable',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle({forcing:{
    co2WmPerLn:0,ch4WmPerSqrtPpb:0,
    custom:[{id:'o2-pressure',wm2:(n,b)=>10*(n.o2-b.o2)}]
  }}))
  const base=chem.concentrations()
  chem.addExternal('co2',1e18)
  chem.addExternal('o2',1e19)
  const now=chem.concentrations()
  expect(chem.forcing().co2Wm2).toBe(0)
  expect(chem.forcing().customWm2['o2-pressure']).toBeCloseTo(10*(now.o2-base.o2),12)
  expect(chem.forcingWm2()).toBeCloseTo(10*(now.o2-base.o2),12)
  const shifted=createClimateChemistry(illustrativeCarbonCycle({forcing:{baselineMol:{co2:2.5e16}}}))
  expect(shifted.forcing().co2Wm2).toBeCloseTo(5.35*Math.log(2),2)
})

test('the driver adds gas forcing to the host flux without mutating anything',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const driver=chemistryDriver(chem,{base:()=>({externalWm2:2,albedo:.3})})
  const q=({}) as never
  expect(driver(0,0,0,0,q,q)).toEqual({externalWm2:2,albedo:.3})
  chem.addExternal('co2',5e16)
  const f=chem.forcingWm2()
  expect(driver(3,10,20,99,q,q)).toEqual({externalWm2:2+f,albedo:.3})
  expect(chemistryDriver(chem,{scale:.5})(0,0,0,0,q,q).externalWm2).toBeCloseTo(f/2,12)
  expect(chem.forcingWm2()).toBe(f)
})

test('coupling helpers read the climate state and advance by seconds',()=>{
  const column=(t:number)=>({temperatureK:[t,t],airK:t,liquid:0,ice:0,vapor:0})
  const state={timeS:0,columns:[column(300),column(280),column(290)]}
  const world={columns:[{ocean:false},{ocean:true},{ocean:false}]} as never
  expect(meanSurfaceK(state)).toBeCloseTo(290,12)
  expect(meanSurfaceK(state,world,true)).toBeCloseTo(295,12)
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const report=stepClimateChemistry(chem,state,1000*CHEMISTRY_YEAR_S)
  expect(report.dtYr).toBeCloseTo(1000,9)
  expect(chem.state().timeYr).toBeCloseTo(1000,9)
})

test('snapshots replay bit for bit and split advances agree',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  chem.addExternal('co2',3e16)
  chem.advance(2e3,290)
  const snap=chem.snapshot()
  chem.advance(3e3,(t)=>290+Math.sin(t/500))
  const first=chem.state()
  chem.restore(snap)
  chem.advance(3e3,(t)=>290+Math.sin(t/500))
  expect(chem.state()).toEqual(first)
  const once=createClimateChemistry(illustrativeCarbonCycle()),twice=createClimateChemistry(illustrativeCarbonCycle())
  for(const c of [once,twice])c.addExternal('co2',3e16)
  once.advance(1e4,290)
  twice.advance(5e3,290)
  twice.advance(5e3,290)
  const a=once.state().reservoirs,b=twice.state().reservoirs
  expect(Math.abs(a.co2-b.co2)/a.co2).toBeLessThan(1e-3)
  expect(Math.abs(a.carbonate-b.carbonate)/a.carbonate).toBeLessThan(1e-6)
})

test('a substep cap is reported and still conserves everything',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  chem.addExternal('co2',3e16)
  const report=chem.advance(1e5,290,{maxSubsteps:20})
  expect(report.limited).toBe(true)
  expect(report.substeps).toBeLessThanOrEqual(21)
  closes(chem)
})

test('external inputs are ledgered and cannot make a reservoir negative',()=>{
  const chem=make({reservoirsMol:{co2:1e16,o2:1e18}})
  chem.addExternal('ch4',2e15)
  chem.addExternal('o2',-1e17)
  const d=closes(chem)
  expect(d.external.ch4).toBe(2e15)
  expect(d.external.o2).toBe(-1e17)
  expect(()=>chem.addExternal('o2',-1e19)).toThrow(RangeError)
  expect(chem.state().reservoirs.o2).toBe(9e17)
})

test('the configuration is validated and custom reactions must conserve carbon and redox',()=>{
  const bad=(c:Partial<ChemistryConfig>)=>()=>make({reservoirsMol:{co2:1e16},...c})
  expect(bad({reservoirsMol:{co2:-1}})).toThrow(RangeError)
  expect(bad({mantleOxidationState:5})).toThrow(RangeError)
  expect(bad({reactions:[{id:'x',stoichiometry:{co2:-1,o2:1},rate:()=>1}]})).toThrow(RangeError)
  expect(bad({reactions:[{id:'x',stoichiometry:{co2:-1,organic:1},rate:()=>1}]})).toThrow(RangeError)
  expect(bad({reactions:[
    {id:'x',stoichiometry:{co2:-1,organic:1,o2:1},rate:()=>1},
    {id:'x',stoichiometry:{co2:-1,organic:1,o2:1},rate:()=>1}
  ]})).toThrow(RangeError)
  expect(bad({weathering:{molPerYr:1,co2ReferenceMol:0,co2Exponent:1,temperatureScaleK:10}})).toThrow(RangeError)
  const chem=make({reservoirsMol:{co2:1e16}})
  expect(()=>chem.advance(1,NaN)).toThrow(RangeError)
  expect(()=>chem.advance(-1,288)).toThrow(RangeError)
})

test('a custom conserving reaction takes part and is limited by its reactant',()=>{
  const chem=make({reservoirsMol:{co2:1e12},reactions:[
    {id:'photosynthesis',stoichiometry:{co2:-1,organic:1,o2:1},rate:()=>1e11}]})
  const r=chem.advance(100,288)
  const s=chem.state().reservoirs
  expect(s.co2).toBeCloseTo(0,-1)
  expect(s.organic).toBeCloseTo(1e12,-1)
  expect(s.o2).toBeCloseTo(1e12,-1)
  expect(r.extents.photosynthesis).toBeCloseTo(1e12,-1)
  closes(chem)
})

test('pressure of the illustrative atmosphere has the right magnitude',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const p=chem.pressurePa(6.371e6,9.81)
  expect(p).toBeGreaterThan(9e4)
  expect(p).toBeLessThan(1.1e5)
  expect(()=>chem.pressurePa(0,9.81)).toThrow(RangeError)
})

test('readers see copies, not the live reservoirs',()=>{
  const chem=createClimateChemistry(illustrativeCarbonCycle())
  const s=chem.state().reservoirs as Reservoirs
  s.co2=0
  chem.inspect().external.co2=1
  expect(chem.state().reservoirs.co2).toBe(5e16)
  expect(chem.inspect().external.co2).toBe(0)
})
