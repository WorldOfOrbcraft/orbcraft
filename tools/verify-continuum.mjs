/** Built-package checks. No files are written. */
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {seedImpact,integrateImpact,inspectImpact} from '@dajiaohuang/orbcraft/physics/offline-impact'
import {inspectHydro,integrateHydro,remnants,shockTube} from '@dajiaohuang/orbcraft/physics/impact-continuum'

const recipe=name=>JSON.parse(readFileSync(new URL('../docs/impact/'+name+'.json',import.meta.url),'utf8'))
const {hydro,untilS,maxStepS,every}=recipe('hydro')
const start=inspectHydro(hydro)
const refinement=[2,1,.5,.25].map(scale=>{
  const dt=maxStepS*scale
  const frames=[...integrateHydro(hydro,untilS,dt,every)]
  const end=inspectHydro(frames.at(-1))
  const offset=Math.floor(frames.length/2)
  const checkpoint=JSON.parse(JSON.stringify(frames[offset]))
  assert.deepEqual([...integrateHydro(checkpoint,untilS,dt,every)],frames.slice(offset+1))
  assert.ok(Math.abs(end.totalJ-start.totalJ)<1e-10*start.totalJ)
  assert.ok(end.thermalJ>start.thermalJ)
  return {dt,thermalJ:end.thermalJ,driftJ:end.totalJ-start.totalJ}
})
const changes=refinement.slice(1).map((row,i)=>Math.abs(row.thermalJ-refinement[i].thermalJ))
assert.ok(changes[2]<changes[1] && changes[1]<changes[0])
// Uniform rho=1, u=2+sin(3x), gamma=1.4. At the origin Euler gives
// ax = -dp/dx / rho = -1.2 m/s². Two full kernel supports fit on each side.
const spatial=[5,7,9].map(n=>{
  const dx=1/n, particles=[]
  for(let i=-n;i<=n;i++)for(let j=-n;j<=n;j++)for(let k=-n;k<=n;k++){
    particles.push({positionM:[i*dx,j*dx,k*dx],velocityMs:[0,0,0],
      energyJkg:2+Math.sin(3*i*dx),massKg:dx**3,material:0})
  }
  const r=inspectHydro({particles,steps:0,timeS:0,materials:[{kind:'ideal',gamma:1.4}],viscosity:0,gravity:0,hM:1.2*dx})
  const [ax,ay,az]=r.acceleration[particles.length>>1]
  assert.ok(Math.hypot(ay,az)<1e-12)
  return {particles:particles.length,ax,relativeError:Math.abs(ax+1.2)/1.2}
})
assert.ok(spatial[2].relativeError<.05 && spatial.slice(1).every((r,i)=>r.relativeError<spatial[i].relativeError))
const sod=shockTube.convergenceStudy({benchmark:shockTube.shockTubeBenchmark('sod'),cells:[64,128,256]})
assert.ok(sod.ok,sod.reason)
const errors=sod.rows.map(row=>row.error.relativeL1)
assert.ok(errors[2]<errors[1] && errors[1]<errors[0])
const r=recipe('encounter')
const solid=seedImpact(r.bodies,r.gravity,r.damping)
const last=[...integrateImpact(solid,r.untilS,r.maxStepS,r.every)].at(-1)
const {cohesion,bound,fragments}=remnants.analyzeRemnants(last)
const totals=inspectImpact(last)
assert.equal(fragments.length,totals.fragmentMassesKg.length)
assert.ok(Math.abs(Object.values(cohesion.massKg).reduce((a,b)=>a+b,0)-totals.massKg)<1e-10*totals.massKg)
console.log(JSON.stringify({refinement,spatial,sodDensityRelativeL1:errors,bondedComponents:fragments.length,
  gravityClusters:bound.clusters.length,classifiedMassKg:cohesion.massKg},null,2))
