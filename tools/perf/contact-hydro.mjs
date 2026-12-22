// rtk bun tools/perf/contact-hydro.mjs [baseline hydro module path]
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats.ts'
import {seedContactHydro} from '../../src/physics/impact/contactHydro.ts'
import {integrateHydro,stepHydro} from '../../src/physics/impact/hydro.ts'

const old = process.argv[2] ? await import(pathToFileURL(resolve(process.argv[2])).href) : null
const bodies = [-1,1].map(x=>({massKg:1e4,radius:1,x,y:0,z:0,vx:-5*x,vy:0,vz:0}))
const end=.02, dt=.0005
function run(input,solver) {
  if (solver) return solver(input,end,dt,1000).next().value
  let state=input
  while (state.timeS<end) state=stepHydro(state,Math.min(dt,end-state.timeS))
  return state
}
for (const resolution of [3,5,7]) {
  const initial=seedContactHydro(bodies,{resolution,energyJkg:10,gamma:1.4,viscosity:1,gravity:0})
  const times=[[],[]]
  const solvers=[old?.integrateHydro,integrateHydro]
  for(let n=0;n<9;n++){
    const results=[]
    for (const i of n%2?[1,0]:[0,1]) {
      const now=performance.now()
      results[i]=run(initial,solvers[i])
      if(n>=2) times[i].push(performance.now()-now)
    }
    assert.deepStrictEqual(results[0],results[1])
  }
  const [beforeMs,afterMs]=times.map(median)
  console.log({baseline:old?'previous stream':'single steps',resolution,beforeMs,afterMs,speedup:beforeMs/afterMs})
}
