// rtk bun tools/perf/agent-materials.mjs after building the portable agent
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createOrbcraftAgent} from '../../artifacts/agent/dist/agent.js'
import {median} from '../../src/perf/stats.ts'

const rows = readFileSync('docs/examples/agent-materials.jsonl','utf8').trim().split(/\r?\n/).map(JSON.parse)
for (const profile of ['offline','realtime']) {
  for (const model of ['shock','voxel','plastic']) {
    const input = {[model]:{...rows.find(r=>r[model])[model],profile}}
    if (model==='shock') input.shock.cells=512
    const solve=[],hit=[]
    for (let i=0;i<9;i++) {
      const a=createOrbcraftAgent()
      if (model==='voxel') assert.ok((await a.call('inspect',{collision:rows[0].collision,compact:true})).ok)
      const t=performance.now()
      const first=await a.call('inspect',input)
      const u=performance.now()
      const repeated=await a.call('inspect',input)
      const v=performance.now()
      assert.ok(first.ok,first.message)
      assert.deepStrictEqual(first,repeated)
      if (i>=2) {solve.push(u-t);hit.push(v-u)}
    }
    console.log(profile,model,{solveMs:median(solve),cachedMs:median(hit),speedup:median(solve)/median(hit)})
  }
}
