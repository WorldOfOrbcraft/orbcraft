// Run with Bun. Optional first argument is a reference module path from the repo root.
import {firstTetraImpact} from '../../src/physics/impact/tetraSweep.ts'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {strictEqual} from 'node:assert'
import {median} from '../../src/perf/stats.ts'

const baseline=process.argv[2] && (await import(pathToFileURL(resolve(process.argv[2])).href)).firstTetraImpact
function fixture(count,axis) {
  const nodes=[],elements=[]
  for (let i=0;i<count;i++) {
    const ids=[]
    for (const positionM of [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]) {
      positionM[axis]+=3*i
      const velocityMs=[0,0,0]
      if (i===count-1) velocityMs[axis]=-4
      ids.push(nodes.length)
      nodes.push({positionM,velocityMs})
    }
    elements.push({nodes:ids})
  }
  return {nodes,elements}
}
function time(fn,state) {
  const start=performance.now()
  const result=fn(state,1)
  const ms=performance.now()-start
  strictEqual(result,.5)
  return ms
}
for (const count of [128,1024,4096]) {
  const runs=[],reference=[]
  const states=[0,1,2].map(axis=>fixture(count,axis))
  for (const state of states) {
    time(firstTetraImpact,state)
    if (baseline) time(baseline,state)
  }
  for (let i=0;i<9;i++) {
    const state=states[i%3]
    if (baseline && i%2) reference.push(time(baseline,state))
    runs.push(time(firstTetraImpact,state))
    if (baseline && !(i%2)) reference.push(time(baseline,state))
  }
  console.log({count,medianMs:median(runs),...(baseline && {
    referenceMs:median(reference),speedup:median(reference)/median(runs)})})
}
