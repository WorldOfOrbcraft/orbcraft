// rtk bun tools/perf/agent-fracture.mjs after building the portable agent
import assert from 'node:assert/strict'
import {createOrbcraftAgent} from '../../artifacts/agent/dist/agent.js'
import {median} from '../../src/perf/stats.ts'

for (const profile of ['offline','realtime']) {
  const tetra={profile,releaseFaces:'dynamic',durationS:8e-5}
  const fresh=[],cached=[]
  for(let i=0;i<9;i++){
    const agent=createOrbcraftAgent()
    const t=performance.now()
    const first=await agent.call('inspect',{tetra})
    const u=performance.now()
    const second=await agent.call('inspect',{tetra})
    const v=performance.now()
    assert.ok(first.ok,first.message)
    assert.deepStrictEqual(first,second)
    if(i>=2){fresh.push(u-t);cached.push(v-u)}
  }
  console.log({profile,freshMs:median(fresh),cachedMs:median(cached),speedup:median(fresh)/median(cached)})
}
