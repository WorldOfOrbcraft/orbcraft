import {
  KerrFluid3D, CoupledKerrRadiation3D, idealGasEos3D, cartesianKerrSchildMetric,
  constantOpacityModel,
} from '../src/physics/relativity'

const n = 8, steps = 8
const thermal = constantOpacityModel({kappaA:3,kappaS:1,radiationConstant:1})
function sample() {
  const start = performance.now()
  const fluid = new KerrFluid3D({
    metric:cartesianKerrSchildMetric(1,0.85), eos:idealGasEos3D(4/3), cells:[n,n,n],
    domain:{x1:[3,4],x2:[0,1],x3:[0,1]},
  })
  fluid.initialize(()=>({rho:1,p:0.4,v1:0,v2:0,v3:0,b1:0.01,b2:0,b3:0}))
  const solver = new CoupledKerrRadiation3D(fluid,thermal,
    (x,y,z)=>({E:1+0.2*Math.sin(2*Math.PI*(x+y+z)),fx:0,fy:0,fz:0}))
  const ready = performance.now()
  for (let i=0;i<steps;i++) solver.step()
  const elapsed = performance.now()-ready
  const budget = solver.energyBudget()
  if (!(Math.abs(budget.residual)<1e-11 && Math.abs(budget.toMatter-fluid.diagnostics().radiationTotals.energy)<1e-11))
    throw new Error('Energy budget failed')
  return {setupMs:ready-start,stepMs:elapsed/steps,energy:budget.energy,residual:budget.residual}
}

const cold = sample()
const runs = Array.from({length:7},sample)
if (runs.some(r=>r.energy!==cold.energy)) throw new Error('Non-deterministic energy')
const medianStepMs = runs.map(r=>r.stepMs).sort((a,b)=>a-b)[3]!
console.log({n,steps,cold,medianStepMs,cellStepsPerSecond:1000*n**3/medianStepMs})
