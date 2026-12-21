import {AdaptiveKerrRadiation3D,minkowski3DMetric} from '../src/physics/relativity'

const depth=4, width=2**depth, end=0.05
function profile(x:number,y:number,z:number) {
  const d=x-Math.round(x-0.5)-0.5
  return 1+Math.exp(-100*(d*d+(y-0.5)**2+(z-0.5)**2))
}

function run(adaptive:boolean) {
  const start=performance.now()
  const sim=new AdaptiveKerrRadiation3D({
    lower:[0,0,0],upper:[1,1,1],periodic:[true,true,true],metric:minkowski3DMetric(),
    minLevel:adaptive?2:depth,maxLevel:depth,
    refineInitial:([x,y,z])=>Math.hypot(x-0.5,y-0.5,z-0.5)<0.28,
    initial(x,y,z) {
      const E=profile(x,y,z)
      return {E,fx:E,fy:0,fz:0}
    },
  })
  const ready=performance.now()
  let steps=0
  while(sim.time<end) {
    if (adaptive && steps>0 && steps%3===0) sim.adaptEnergy(0.08,0.005)
    sim.step(Math.min(sim.stableStep(),end-sim.time))
    steps++
  }
  const done=performance.now()
  // Compare both piecewise-constant solutions at the identical finest-grid centers.
  let error=0,points=0
  for(const cell of sim.cells()) {
    const m=2**(depth-cell.level)
    for(let i=0;i<m;i++) for(let j=0;j<m;j++) for(let k=0;k<m;k++) {
      const x=(cell.index[0]*m+i+0.5)/width
      const y=(cell.index[1]*m+j+0.5)/width
      const z=(cell.index[2]*m+k+0.5)/width
      error+=Math.abs(cell.radiation.eK-profile(x-end,y,z))
      points++
    }
  }
  const {residual}=sim.energyBudget()
  if (!(points===width**3 && Math.abs(residual)<1e-11 && Number.isFinite(error)))
    throw new Error('Coverage or conservation failed')
  return {steps,cells:sim.cellCount,setupMs:ready-start,advanceMs:done-ready,meanAbsoluteError:error/points,residual}
}
for(const adaptive of [false,true]) {
  const cold=run(adaptive)
  const runs=Array.from({length:5},()=>run(adaptive))
  const median=runs.sort((a,b)=>a.advanceMs-b.advanceMs)[2]
  console.log({adaptive,cold,median})
}
