import {expect,test} from 'bun:test'
import * as rd from '../../src/physics/impact/radDiffusion'
import {WATER_PHASE,enthalpyAt,phaseNode,thermalInventory,stateFromEnthalpy} from '../../src/physics/impact/phase'
import {STEFAN_BOLTZMANN} from '../../src/physics/contract'
import type {MatterSpec,OpacitySpec,RadGraph} from '../../src/physics/impact/radDiffusion'
import {
  FLUX_LIMITERS,RADIATION_CONSTANT,SPEED_OF_LIGHT,blackbodyFlux,checkRadGraph,cosineDecayRate,cosineModeSolution,diffusionCoefficient,
  diffusionTimeS,equilibriumTemperature,evaluateOpacity,evolveRadDiffusion,fluxFraction,fluxLimiter,gaussianSolution,gradientParameter,
  graphOpticalAudit,limitedDiffusionCoefficient,matterEnergyJPerKg,matterRelaxationTimeS,matterTemperatureK,meanFreePathM,opticalDepth,
  opticalDepthProfile,opticalRegime,photosphereDepthM,radConductances,radDiffusionBudget,radNode,radNodeRadiationK,radNodeTemperatureK,
  radialGraph,radiationEnergyDensity,radiationPressure,radiationRelaxationTimeS,radiationTemperature,relaxZone,slabGraph,stepRadDiffusion
} from '../../src/physics/impact/radDiffusion'

const c = SPEED_OF_LIGHT, a = RADIATION_CONSTANT
const rock: MatterSpec = {kind:'constant',heatCapacityJPerKgK:1000}
const none: OpacitySpec = {kind:'constant',kappaM2PerKg:0}
const close = (x: number, y: number, rel: number, abs = 0) => expect(Math.abs(x-y)).toBeLessThanOrEqual(abs + rel*Math.max(Math.abs(x),Math.abs(y)))
const totalOf = (g: RadGraph) => radDiffusionBudget(g).totalJ
// A cell that only scatters: radiation diffuses, nothing is exchanged with the matter.
const scatterer = (sigmaPerM: number, E: number) => ({densityKgM3:1,temperatureK:1000,radiationK:radiationTemperature(E),matter:rock,absorption:none,scattering:{kind:'constant',kappaM2PerKg:sigmaPerM} as OpacitySpec})

// 1. radiation quantities

test('radiation constants follow from sigma and c, and the conversions invert', () => {
  expect(a).toBeCloseTo(7.5657e-16,19)
  expect(a*c/4).toBe(STEFAN_BOLTZMANN)
  for (const T of [0,1,300,1e4,1e7]) close(radiationTemperature(radiationEnergyDensity(T)),T,1e-14)
  expect(radiationPressure(radiationEnergyDensity(1e6))).toBe(radiationEnergyDensity(1e6)/3)
  expect(blackbodyFlux(5772)).toBeCloseTo(6.294e7,-4)
  for (const f of [radiationEnergyDensity,radiationTemperature,radiationPressure,blackbodyFlux]) {
    expect(f(-1)).toBeNaN(); expect(f(NaN)).toBeNaN()
  }
})

// 2. opacity

test('grey opacity laws: Thomson, Kramers scaling, sums, floor and cap', () => {
  close(evaluateOpacity({kind:'thomson',hydrogenMassFraction:.7},1,1e7),.034,1e-12)
  const kr: OpacitySpec = {kind:'kramers',hydrogenMassFraction:.7,metalMassFraction:0,heliumMassFraction:.3}
  close(evaluateOpacity(kr,1e-3,1e6),1.7*3.7e18*1e-3*1e6**-3.5,1e-12)
  close(evaluateOpacity(kr,2e-3,1e6)/evaluateOpacity(kr,1e-3,1e6),2,1e-12)
  close(evaluateOpacity(kr,1e-3,2e6)/evaluateOpacity(kr,1e-3,1e6),2**-3.5,1e-12)
  const power: OpacitySpec = {kind:'powerLaw',kappa0:2,densityExponent:.5,temperatureExponent:2}
  close(evaluateOpacity(power,4,10),2*2*100,1e-12)
  const sum: OpacitySpec = {kind:'sum',terms:[{kind:'constant',kappaM2PerKg:1},{kind:'constant',kappaM2PerKg:2}]}
  expect(evaluateOpacity(sum,1,300)).toBe(3)
  expect(evaluateOpacity({...power,floorM2PerKg:1e6},4,10)).toBe(1e6)
  expect(evaluateOpacity({...power,capM2PerKg:5},4,10)).toBe(5)
  expect(rd.checkOpacity({kind:'constant',kappaM2PerKg:-1})).not.toEqual([])
  expect(rd.checkOpacity({kind:'kramers',hydrogenMassFraction:.9,metalMassFraction:.2})).not.toEqual([])
  expect(rd.checkOpacity({kind:'sum',terms:[]})).not.toEqual([])
  expect(rd.checkOpacity({kind:'constant',kappaM2PerKg:1,floorM2PerKg:2,capM2PerKg:1})).not.toEqual([])
  expect(evaluateOpacity(sum,0,300)).toBeNaN(); expect(evaluateOpacity(sum,1,-1)).toBeNaN()
  expect(rd.extinctionCoefficient(2,{kind:'constant',kappaM2PerKg:1},{kind:'constant',kappaM2PerKg:3},300)).toBe(8)
})

// 3. optical depth

test('optical depth, photosphere and regime thresholds', () => {
  expect(opticalDepth(2,3,5)).toBe(30)
  expect(opticalDepth(-1,3,5)).toBeNaN()
  expect(meanFreePathM(2,.5)).toBe(1); expect(meanFreePathM(0,1)).toBe(Infinity)
  close(diffusionTimeS(100,1e3),3*100*1e3/c,1e-15)
  close(diffusionCoefficient(1,1),c/3,1e-15)
  const layers = [{thicknessM:10,densityKgM3:1,kappaM2PerKg:.1},{thicknessM:10,densityKgM3:1,kappaM2PerKg:1},{thicknessM:10,densityKgM3:1,kappaM2PerKg:.01}]
  const p = opticalDepthProfile(layers)
  expect(p.cumulative).toEqual([0,1,11,11.1]); close(p.total,11.1,1e-14)
  // 2/3 is used up inside the outer layer (tau .1) and the middle one: .1 + 1*x = 2/3 -> x = .5667 m of the middle layer.
  const s = photosphereDepthM(layers); expect(s.reached).toBe(true)
  close(s.depthM,10 + (2/3 - .1)/1,1e-12)
  expect(photosphereDepthM([{thicknessM:1,densityKgM3:1,kappaM2PerKg:.1}])).toEqual({depthM:1,reached:false})
  expect(opticalRegime(.01)).toBe('thin'); expect(opticalRegime(1)).toBe('transition'); expect(opticalRegime(10)).toBe('thick'); expect(opticalRegime(NaN)).toBe('invalid')
  expect(() => opticalDepthProfile([{thicknessM:-1,densityKgM3:1,kappaM2PerKg:1}])).toThrow(RangeError)
})

// 4. flux limiters

test('flux limiters: 1/3 at R = 0, flux under cE, known values', () => {
  for (const k of FLUX_LIMITERS) {
    close(fluxLimiter(k,0),1/3,1e-15)
    expect(fluxLimiter(k,-1)).toBeNaN()
  }
  for (const k of FLUX_LIMITERS.filter(k => k !== 'diffusion')) {
    let previous = Infinity
    for (const R of [0,.1,1,3,10,100,1e4,1e8]) {
      expect(fluxFraction(k,R)).toBeLessThanOrEqual(1+1e-15)
      expect(fluxLimiter(k,R)).toBeLessThanOrEqual(previous); previous = fluxLimiter(k,R)
    }
    close(fluxFraction(k,1e8),1,1e-6); expect(fluxFraction(k,Infinity)).toBe(1)
  }
  expect(fluxFraction('diffusion',30)).toBeCloseTo(10,12)
  close(fluxLimiter('levermore-pomraning',1),.3,1e-15)
  close(fluxLimiter('sum',3),1/6,1e-15)
  close(fluxLimiter('max',6),1/6,1e-15); close(fluxLimiter('max',1),1/3,1e-15)
  close(fluxLimiter('larsen',4),1/5,1e-15)
  expect(gradientParameter(-6,2,3)).toBe(1); expect(gradientParameter(0,2,0)).toBe(0); expect(gradientParameter(1,2,0)).toBe(Infinity); expect(gradientParameter(1,0,1)).toBeNaN()
  close(limitedDiffusionCoefficient('diffusion',3,5,2),c/9,1e-15)
  close(limitedDiffusionCoefficient('levermore-pomraning',1,1,1),c*.3,1e-15)
})

// 5. graphs

test('slab and shell builders give consistent volumes, areas and boundaries', () => {
  const cell = {densityKgM3:1,temperatureK:500,matter:rock,absorption:{kind:'constant',kappaM2PerKg:1} as OpacitySpec}
  const slab = slabGraph({cells:10,lengthM:2,areaM2:3,cell,left:{radiationK:100},right:{}})
  expect(slab.nodes.length).toBe(10); expect(slab.links.length).toBe(9)
  close(slab.nodes.reduce((s,n) => s+n.volumeM3,0),6,1e-14)
  expect(slab.boundaries!.map(b => b.node)).toEqual([0,9]); expect(slab.boundaries![0]!.radiationK).toBe(100); expect(slab.boundaries![1]!.radiationK).toBeUndefined()
  expect(slabGraph({cells:3,lengthM:1,cell}).boundaries).toEqual([])
  const R = 7, shell = radialGraph({radiiM:[0,1,2.5,4,R],cell,outer:{radiationK:50}})
  close(shell.nodes.reduce((s,n) => s+n.volumeM3,0),4/3*Math.PI*R**3,1e-13)
  close(shell.links[1]!.areaM2,4*Math.PI*2.5**2,1e-14)
  for (const l of shell.links) expect(l.fractionA!).toBeGreaterThan(0)
  expect(() => radialGraph({radiiM:[1,1,2],cell})).toThrow(RangeError)
  expect(() => radialGraph({radiiM:[0,1],cell,inner:{}})).toThrow(RangeError)
  expect(() => slabGraph({cells:0,lengthM:1,cell})).toThrow(RangeError)
  // Validation reports instead of throwing, and says which part is wrong.
  const bad = {nodes:slab.nodes,links:[{a:0,b:99,areaM2:1,distanceM:1},{a:2,b:2,areaM2:1,distanceM:1}],boundaries:[{node:0,areaM2:-1,distanceM:1}]}
  const issues = checkRadGraph(bad); expect(issues.length).toBe(3)
  const vacuum = radNode({volumeM3:1,densityKgM3:1,temperatureK:300,matter:rock,absorption:none})
  expect(checkRadGraph({nodes:[vacuum],links:[]})[0]).toContain('extinction')
  expect(() => radNode({volumeM3:1,densityKgM3:1,temperatureK:-1,matter:rock,absorption:none})).toThrow(RangeError)
})

test('optical audit finds thin links', () => {
  const mk = (kappa: number) => slabGraph({cells:4,lengthM:4,cell:{densityKgM3:1,temperatureK:300,matter:rock,absorption:{kind:'constant',kappaM2PerKg:kappa}}})
  const thick = graphOpticalAudit(mk(20)); close(thick.minLinkTau,20,1e-12); expect(thick.thinLinks).toEqual([]); expect(thick.thickFraction).toBe(1)
  const thin = graphOpticalAudit(mk(.01)); expect(thin.thinLinks).toEqual([0,1,2]); expect(thin.thickFraction).toBe(0)
})

// 6. conductances and boundaries

test('face conductance is symmetric and the limiter keeps the flux under c·E', () => {
  const two = (kappa: number, Ea: number, Eb: number) => slabGraph({cells:2,lengthM:2,areaM2:2,cell:i => scatterer(kappa,i === 0 ? Ea : Eb)})
  const g = two(.1,1,.001), E = (1+.001)/2
  const diffusion = radConductances(g,'diffusion').links[0]!, limited = radConductances(g,'levermore-pomraning').links[0]!
  const power = (k: number) => k*(1-.001)
  expect(power(diffusion)).toBeGreaterThan(2*c*E)            // unlimited diffusion is superluminal here
  expect(power(limited)).toBeLessThanOrEqual(2*c*E)          // the limited flux is not
  expect(power(limited)).toBeGreaterThan(.9*2*c*E)           // and close to free streaming
  close(diffusion,2*c/(3*.1*1),1e-14)
  // Thick limit: the limiter does nothing.
  const thick = two(1e6,1,.999)
  close(radConductances(thick,'levermore-pomraning').links[0]!,radConductances(thick,'diffusion').links[0]!,1e-6)
  // Swapping the cells gives the same conductance.
  close(radConductances(two(.1,.001,1),'larsen').links[0]!,radConductances(two(.1,1,.001),'larsen').links[0]!,1e-14)
  // Series: the face sees the harmonic mean of the extinctions weighted by distance.
  const mixed = slabGraph({cells:2,lengthM:2,cell:i => scatterer(i === 0 ? 1 : 3,1)})
  close(radConductances(mixed,'diffusion').links[0]!,c/(3/(.5/1+.5/3)),1e-13)
})

test('a Marshak face passes at most A·c/2 whatever the opacity', () => {
  for (const kappa of [1e-8,1e-2,1,1e4,1e9]) {
    const g = slabGraph({cells:1,lengthM:1,areaM2:5,cell:scatterer(kappa,10),left:{}})
    const k = radConductances(g).boundaries[0]!
    expect(k).toBeLessThanOrEqual(5*c/2*(1+1e-12))
  }
  const opaque = slabGraph({cells:1,lengthM:1,cell:scatterer(1e9,10),left:{}})
  expect(radConductances(opaque,'diffusion').boundaries[0]!).toBeLessThan(1e-3*c)
  const thin = slabGraph({cells:1,lengthM:1,cell:scatterer(1e-9,10),left:{}})
  close(radConductances(thin,'diffusion').boundaries[0]!,c/2,1e-6)
})

// 7. matter-radiation exchange

// Independent reference: RK4 on the two coupled ODEs of one zone.
function rk4Zone(rho: number, cv: number, kappa: number, T0: number, E0: number, tEnd: number, dt: number) {
  const rate = c*kappa*rho
  const f = (T: number, E: number): [number, number] => [rate*(E-a*T**4)/(rho*cv),rate*(a*T**4-E)]
  let T = T0, E = E0
  for (let t = 0; t < tEnd-1e-15; t += dt) {
    const k1 = f(T,E), k2 = f(T+dt/2*k1[0],E+dt/2*k1[1]), k3 = f(T+dt/2*k2[0],E+dt/2*k2[1]), k4 = f(T+dt*k3[0],E+dt*k3[1])
    T += dt/6*(k1[0]+2*k2[0]+2*k3[0]+k4[0]); E += dt/6*(k1[1]+2*k2[1]+2*k3[1]+k4[1])
  }
  return {T,E}
}

test('a closed zone relaxes to the analytic equilibrium and tracks an independent ODE solution', () => {
  const rho = 2e-11, kappa = 1e5, cv = 1000
  const node = radNode({volumeM3:1,densityKgM3:rho,temperatureK:300,radiationK:600,matter:{kind:'constant',heatCapacityJPerKgK:cv},absorption:{kind:'constant',kappaM2PerKg:kappa}})
  const U = a*600**4 + rho*cv*300
  const eq = equilibriumTemperature({totalEnergyJPerM3:U,densityKgM3:rho,matter:node.matter})
  expect(a*eq**4 + rho*cv*eq).toBeCloseTo(U,12)
  expect(eq).toBeGreaterThan(300); expect(eq).toBeLessThan(600)
  // One step far longer than every relaxation time (1.9e4 /s here): stable, and lands on the equilibrium. Backward Euler
  // leaves a disequilibrium of 1/(1 + rate·dt) of the start, so the step is taken at 1e5 s.
  const big = stepRadDiffusion({nodes:[node],links:[]},1e5)
  expect(big.ok).toBe(true)
  close(radNodeTemperatureK(big.nodes[0]!),eq,1e-8); close(radNodeRadiationK(big.nodes[0]!),eq,1e-8)
  close(totalOf(big.graph),totalOf({nodes:[node],links:[]}),1e-13)
  // Transient over about one e-folding (1/1.9e4 s) against the ODE reference. The step grows while the change stays under
  // the cap, so the error is first order in the cap: quartering it cuts the error by about four.
  const tEnd = 5e-5, ref = rk4Zone(rho,cv,kappa,300,a*600**4,tEnd,1e-8)
  const err = (cap: number) => { const r = relaxZone(node,tEnd,{maxRelativeChange:cap,initialStepS:tEnd/65536,maxStepS:tEnd}); return Math.abs(radNodeTemperatureK(r.node)-ref.T)/ref.T }
  const coarse = err(.01), fine = err(.0025)
  expect(ref.T).toBeGreaterThan(400); expect(ref.T).toBeLessThan(eq)
  expect(coarse).toBeLessThan(1e-2); expect(fine).toBeLessThan(coarse/3); expect(fine).toBeLessThan(3e-3)
  // Timescales of the linearised exchange.
  close(matterRelaxationTimeS(cv,kappa,300),cv/(4*c*kappa*a*300**3),1e-15)
  close(radiationRelaxationTimeS(kappa,rho),1/(c*kappa*rho),1e-15)
  expect(matterRelaxationTimeS(0,1,1)).toBeNaN()
})

test('equilibrium temperature of phase matter sits on the plateau, and matter energy is the phase.ts enthalpy', () => {
  const water: MatterSpec = {kind:'phase',material:WATER_PHASE}
  expect(matterEnergyJPerKg(water,300)).toBe(enthalpyAt(WATER_PHASE,{temperatureK:300}))
  expect(matterEnergyJPerKg(water,WATER_PHASE.meltingK,.5)).toBe(WATER_PHASE.fusionJPerKg/2)
  expect(matterTemperatureK(water,.3*WATER_PHASE.fusionJPerKg)).toBe(WATER_PHASE.meltingK)
  expect(matterTemperatureK(water,stateFromEnthalpy(WATER_PHASE,5e5).temperatureK*0+5e5)).toBe(stateFromEnthalpy(WATER_PHASE,5e5).temperatureK)
  const rho = 917, U = rho*.5*WATER_PHASE.fusionJPerKg
  expect(equilibriumTemperature({totalEnergyJPerM3:U,densityKgM3:rho,matter:water})).toBeCloseTo(WATER_PHASE.meltingK,9)
  expect(equilibriumTemperature({totalEnergyJPerM3:-1e20,densityKgM3:rho,matter:water})).toBeNaN()
  expect(equilibriumTemperature({totalEnergyJPerM3:-1,densityKgM3:1,matter:rock})).toBeNaN()
  // Constant matter equals c·T exactly and inverts.
  expect(matterEnergyJPerKg(rock,400)).toBe(4e5); expect(matterTemperatureK(rock,4e5)).toBe(400)
  // The module defines no melting or boiling of its own.
  for (const name of Object.keys(rd)) expect(name).not.toMatch(/^(boil|melt|vapor|fusion|latent|water|phase|enthalpy)|WATER/i)
})

// 8. stable conservative evolution

test('pure diffusion decays a cosine mode at the analytic rate and converges at second order in space', () => {
  const L = 1, sigma = 1000, D = c/(3*sigma), mean = 7, amp = .5, rate = cosineDecayRate(D,L,1), t = .5/rate
  const err = (cells: number) => {
    const g = slabGraph({cells,lengthM:L,cell:(_, x) => scatterer(sigma,cosineModeSolution({mean,amplitude:amp,lengthM:L,mode:1,diffusionM2PerS:D},x,0))})
    const steps = 6400, r = evolveRadDiffusion(g,t,{limiter:'diffusion',initialStepS:t/steps,maxStepS:t/steps,maxRelativeChange:1})
    expect(r.truncated).toBe(false); expect(r.steps).toBe(steps)
    let worst = 0
    r.nodes.forEach((n,i) => { const x = (i+.5)*L/cells; worst = Math.max(worst,Math.abs(n.radiationJPerM3-cosineModeSolution({mean,amplitude:amp,lengthM:L,mode:1,diffusionM2PerS:D},x,t))) })
    close(totalOf(r.graph),totalOf(g),1e-12)
    return worst/amp
  }
  const e20 = err(20), e40 = err(40), e80 = err(80)
  expect(e80).toBeLessThan(1e-3)
  expect(e20/e40).toBeGreaterThan(3); expect(e40/e80).toBeGreaterThan(2.7)
})

test('a free Gaussian spreads like the analytic solution and conserves its energy', () => {
  const sigma = 1000, D = c/(3*sigma), B = 5, Q = 1, t0 = 5e-8, t1 = 2e-7, L = 4, cells = 400, dx = L/cells
  const sol = (x: number, t: number) => gaussianSolution({energyPerAreaJPerM2:Q,diffusionM2PerS:D,background:B},x,t)
  const g = slabGraph({cells,lengthM:L,cell:(_, x) => scatterer(sigma,sol(x-L/2,t0))})
  const r = evolveRadDiffusion(g,t1-t0,{limiter:'diffusion',initialStepS:(t1-t0)/600,maxStepS:(t1-t0)/600,maxRelativeChange:1})
  let worst = 0
  r.nodes.forEach((n,i) => { worst = Math.max(worst,Math.abs(n.radiationJPerM3-sol((i+.5)*dx-L/2,t1))) })
  expect(worst/sol(0,t1)).toBeLessThan(1e-2)
  close(totalOf(r.graph),totalOf(g),1e-12)
})

test('backward Euler keeps the discrete maximum principle at a step far beyond the explicit limit', () => {
  const sigma = 1000, D = c/(3*sigma), cells = 50, dx = 1/cells
  const g = slabGraph({cells,lengthM:1,cell:i => scatterer(sigma,i < 25 ? 10 : 1)})
  const explicitLimit = dx*dx/(2*D), dt = 1e4*explicitLimit
  const r = stepRadDiffusion(g,dt,{limiter:'diffusion'})
  expect(r.ok).toBe(true)
  const E = r.nodes.map(n => n.radiationJPerM3)
  for (const v of E) { expect(v).toBeGreaterThanOrEqual(1*(1-1e-9)); expect(v).toBeLessThanOrEqual(10*(1+1e-9)) }
  for (let i = 1; i < cells; i++) expect(E[i]!).toBeLessThanOrEqual(E[i-1]!*(1+1e-9))   // monotone
  close(E[0]!,5.5,.2); close(totalOf(r.graph),totalOf(g),1e-12)
})

test('radiation cannot cross a cell faster than light, limited or not by the step', () => {
  const g = slabGraph({cells:2,lengthM:2,areaM2:3,cell:i => scatterer(.1,i === 0 ? 1 : 1e-3)})
  const dt = 1e-9, E0 = (1+1e-3)/2, bound = 3*c*E0*dt
  const limited = stepRadDiffusion(g,dt,{limiter:'levermore-pomraning'}), free = stepRadDiffusion(g,dt,{limiter:'diffusion'})
  expect(limited.ok && free.ok).toBe(true)
  expect(limited.ledger.transportedJ).toBeLessThanOrEqual(bound*(1+1e-9))
  expect(free.ledger.transportedJ).toBeGreaterThan(bound)
})

test('a sealed box with matter exchange conserves energy and ends isothermal at the analytic temperature', () => {
  const cell = (T: number) => ({densityKgM3:1,temperatureK:T,matter:rock,absorption:{kind:'constant',kappaM2PerKg:.1} as OpacitySpec,scattering:{kind:'constant',kappaM2PerKg:1} as OpacitySpec})
  const g = slabGraph({cells:20,lengthM:1,cell:i => cell(i < 10 ? 2000 : 500)})
  const before = radDiffusionBudget(g)
  const r = evolveRadDiffusion(g,200,{maxRelativeChange:.1})
  expect(r.truncated).toBe(false)
  const after = radDiffusionBudget(r.graph)
  close(after.totalJ,before.totalJ,1e-12)
  expect(Math.abs(r.ledger.closureErrorJ)).toBeLessThan(1e-12*before.totalJ)
  expect(r.ledger.boundaryInJ).toBe(0); expect(r.ledger.boundaryOutJ).toBe(0)
  close(r.ledger.radiationChangeJ,r.ledger.exchangeJ,1e-6,1e-6*Math.abs(r.ledger.exchangeJ)+1e-9)
  const eq = equilibriumTemperature({totalEnergyJPerM3:before.totalJ/before.volumeM3,densityKgM3:1,matter:rock})
  for (const n of r.nodes) close(radNodeTemperatureK(n),eq,2e-3)
  expect(r.ledger.consistencyErrorJ).toBeLessThan(1e-6*before.totalJ)
})

test('uniform equilibrium stays put on slabs and spherical shells', () => {
  const cell = {densityKgM3:3,temperatureK:1500,matter:rock,absorption:{kind:'constant',kappaM2PerKg:.5} as OpacitySpec}
  for (const g of [slabGraph({cells:8,lengthM:3,cell}),radialGraph({radiiM:[0,1,2.2,3,5,8],cell})]) {
    const r = stepRadDiffusion(g,10)
    expect(r.ok).toBe(true)
    r.nodes.forEach((n,i) => { close(n.radiationJPerM3,g.nodes[i]!.radiationJPerM3,1e-11); close(n.matterEnergyJPerKg,g.nodes[i]!.matterEnergyJPerKg,1e-11) })
  }
})

test('sources, a vacuum face and a radiation bath all close the energy account', () => {
  const cell = (S?: number) => ({densityKgM3:1,temperatureK:800,matter:rock,absorption:{kind:'constant',kappaM2PerKg:.2} as OpacitySpec,scattering:{kind:'constant',kappaM2PerKg:1} as OpacitySpec,...(S ? {matterSourceWm3:S,radiationSourceWm3:S/10} : {})})
  const g = slabGraph({cells:6,lengthM:1,areaM2:2,cell:i => cell(i === 2 ? 5e4 : undefined),left:{},right:{radiationK:3000}})
  const r = evolveRadDiffusion(g,5,{maxRelativeChange:.1})
  expect(r.truncated).toBe(false)
  const e = r.ledger
  close(e.radiationSourceJ,2*(1/6)*5e3*5,1e-9); close(e.matterSourceJ,2*(1/6)*5e4*5,1e-9)
  expect(e.boundaryOutJ).toBeGreaterThan(0); expect(e.boundaryInJ).toBeGreaterThan(0)
  expect(Math.abs(e.closureErrorJ)).toBeLessThan(1e-11*Math.max(Math.abs(e.totalChangeJ),e.matterSourceJ))
  close(radDiffusionBudget(r.graph).totalJ-radDiffusionBudget(g).totalJ,e.boundaryInJ-e.boundaryOutJ+e.radiationSourceJ+e.matterSourceJ,1e-9)
})

test('ice heated through a Marshak face holds the melting plateau and keeps its latent heat', () => {
  const water: MatterSpec = {kind:'phase',material:WATER_PHASE}
  const g = slabGraph({cells:1,lengthM:1e-3,cell:{densityKgM3:917,temperatureK:260,matter:water,absorption:{kind:'constant',kappaM2PerKg:1}},left:{radiationK:400}})
  const r = evolveRadDiffusion(g,100,{maxRelativeChange:.25})
  expect(r.truncated).toBe(false)
  const node = r.nodes[0]!, s = stateFromEnthalpy(WATER_PHASE,node.matterEnergyJPerKg)
  expect(s.phase).toBe('melting'); expect(s.liquidFraction).toBeGreaterThan(.1); expect(s.liquidFraction).toBeLessThan(.8)
  expect(radNodeTemperatureK(node)).toBe(WATER_PHASE.meltingK)
  const before = radDiffusionBudget(g), after = radDiffusionBudget(r.graph)
  expect(after.matterLatentJ).toBeGreaterThan(0)
  close(after.matterLatentJ,917*1e-3*WATER_PHASE.fusionJPerKg*s.liquidFraction,1e-9)
  close(after.totalJ-before.totalJ,r.ledger.boundaryInJ-r.ledger.boundaryOutJ,1e-9)
  // The energy through the face is about the Marshak flux: net power under σT⁴ of the bath.
  expect(r.ledger.boundaryInJ).toBeLessThan(blackbodyFlux(400)*100)
  expect(r.ledger.boundaryInJ).toBeGreaterThan(.5*blackbodyFlux(400)*100)
})

test('a failing step reports instead of corrupting the state, and the driver halves it', () => {
  const node = radNode({volumeM3:1,densityKgM3:1e-3,temperatureK:1000,radiationK:5000,matter:rock,absorption:{kind:'constant',kappaM2PerKg:1e3}})
  const g = {nodes:[node],links:[]}
  const none = stepRadDiffusion(g,10,{maxIterations:1,tolerance:1e-14})
  expect(none.ok).toBe(false); expect(none.reason).toContain('Picard'); expect(none.graph).toBe(g); expect(none.elapsedS).toBe(0)
  const run = evolveRadDiffusion(g,10,{maxRelativeChange:.05})
  expect(run.truncated).toBe(false); expect(run.steps).toBeGreaterThan(1)
  close(radDiffusionBudget(run.graph).totalJ,radDiffusionBudget(g).totalJ,1e-12)
  const capped = evolveRadDiffusion(g,10,{maxSteps:2,maxRelativeChange:.01})
  expect(capped.truncated).toBe(true); expect(capped.reason).toContain('budget'); expect(capped.elapsedS).toBeLessThan(10)
})

// 9. energy budget

test('the budget uses phase.ts conventions for enthalpy and latent heat', () => {
  const cell = (T: number, f: number) => ({densityKgM3:917,temperatureK:T,latentFraction:f,matter:{kind:'phase',material:WATER_PHASE} as MatterSpec,absorption:{kind:'constant',kappaM2PerKg:1} as OpacitySpec})
  const specs = [cell(250,0),cell(WATER_PHASE.meltingK,.4),cell(320,0),cell(373.15,.5),cell(500,0)]
  const g: RadGraph = {nodes:specs.map(s => radNode({...s,volumeM3:.5,radiationK:200})),links:[]}
  const b = radDiffusionBudget(g)
  const inv = thermalInventory(specs.map(s => phaseNode({massKg:917*.5,material:WATER_PHASE,temperatureK:s.temperatureK,latentFraction:s.latentFraction})))
  close(b.matterJ,inv.enthalpyJ,1e-12)
  close(b.matterLatentJ,inv.fusionStoredJ+inv.vaporizationStoredJ,1e-12)
  close(b.matterSensibleJ,inv.sensibleJ,1e-9)
  close(b.massKg,inv.massKg,1e-14); close(b.radiationJ,5*.5*radiationEnergyDensity(200),1e-13)
  close(b.totalJ,b.radiationJ+b.matterJ,1e-15)
  expect(b.maxTemperatureK).toBe(500); expect(b.minTemperatureK).toBe(250)
  expect(radDiffusionBudget({nodes:[],links:[]}).totalJ).toBe(0)
})

// 10. analytic checks, determinism and inputs

test('analytic references satisfy their own equation', () => {
  const D = 3, L = 2
  for (const m of [0,1,2,5]) {
    // Finite-difference check of u_t = D u_xx for the cosine mode.
    const u = (x: number, t: number) => cosineModeSolution({mean:1,amplitude:.3,lengthM:L,mode:m,diffusionM2PerS:D},x,t), x = .37, t = .1, h = 1e-4, dt = 1e-6
    const ut = (u(x,t+dt)-u(x,t-dt))/(2*dt), uxx = (u(x+h,t)-2*u(x,t)+u(x-h,t))/(h*h)
    close(ut,D*uxx,1e-4,1e-7)
  }
  expect(cosineDecayRate(D,L,2)).toBeCloseTo(D*(2*Math.PI/L)**2,12)
  expect(cosineModeSolution({mean:1,amplitude:.3,lengthM:L,mode:1,diffusionM2PerS:D},0,0)).toBeCloseTo(1.3,15)
  expect(cosineDecayRate(D,L,1.5)).toBeNaN()
  let integral = 0; const dx = .01
  for (let x = -20; x < 20; x += dx) integral += (gaussianSolution({energyPerAreaJPerM2:4,diffusionM2PerS:D},x+dx/2,.5))*dx
  expect(integral).toBeCloseTo(4,6)
  expect(gaussianSolution({energyPerAreaJPerM2:1,diffusionM2PerS:D},0,0)).toBeNaN()
})

test('runs are bit-identical, inputs are never mutated, bad input throws', () => {
  const cell = {densityKgM3:1,temperatureK:900,matter:rock,absorption:{kind:'constant',kappaM2PerKg:.3} as OpacitySpec,scattering:{kind:'constant',kappaM2PerKg:2} as OpacitySpec}
  const g = slabGraph({cells:12,lengthM:2,cell:i => ({...cell,radiationK:i < 4 ? 4000 : 900}),left:{radiationK:1000},right:{}})
  const snapshot = JSON.stringify(g)
  const one = evolveRadDiffusion(g,3,{maxRelativeChange:.1}), two = evolveRadDiffusion(g,3,{maxRelativeChange:.1})
  expect(JSON.stringify(g)).toBe(snapshot)
  expect(one.nodes.map(n => [n.radiationJPerM3,n.matterEnergyJPerKg])).toEqual(two.nodes.map(n => [n.radiationJPerM3,n.matterEnergyJPerKg]))
  expect(one.ledger).toEqual(two.ledger)
  expect(one.graph.links).toBe(g.links)
  expect(() => stepRadDiffusion(g,-1)).toThrow(RangeError)
  expect(() => stepRadDiffusion(g,NaN)).toThrow(RangeError)
  expect(() => stepRadDiffusion(g,1,{limiter:'minmod' as never})).toThrow(RangeError)
  expect(() => stepRadDiffusion(g,1,{tolerance:2})).toThrow(RangeError)
  expect(() => evolveRadDiffusion(g,1,{maxRelativeChange:0})).toThrow(RangeError)
  expect(() => stepRadDiffusion({nodes:g.nodes,links:[{a:0,b:50,areaM2:1,distanceM:1}]},1)).toThrow(RangeError)
  expect(stepRadDiffusion(g,0).elapsedS).toBe(0)
  expect(evolveRadDiffusion({nodes:[],links:[]},1).truncated).toBe(false)
})
