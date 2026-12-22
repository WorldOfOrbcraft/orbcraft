// rtk bun tools/perf/agent-collision-recording.mjs
import assert from 'node:assert/strict'
import {createOrbcraftAgent} from '../../artifacts/agent/dist/agent.js'
import {median} from '../../src/perf/stats.ts'

const bodies = Array.from({length:64},(_,i)=>({
  name:String(i),color:'#ffaa88',radius:1,massKg:1,x:i*100,vy:i,
}))
for (const profile of ['offline','realtime']) {
  const a = createOrbcraftAgent()
  const collision = {bodies,profile,samples:256,durationS:2,span:20000,snapshots:true}
  const start = performance.now()
  const first = await a.call('inspect',{collision})
  const solveMs = performance.now()-start
  assert.ok(first.ok,first.message)
  const from = first.collision.ref
  const full = [], single = []
  let fullBytes, singleBytes
  for (let i=0;i<13;i++) {
    const sample = i*19
    const t = performance.now()
    const all = JSON.stringify(await a.call('inspect',{collision}))
    const u = performance.now()
    const one = JSON.stringify(await a.call('inspect',{collision:{from,sample}}))
    const v = performance.now()
    assert.deepStrictEqual(JSON.parse(one).collision.snapshot,JSON.parse(all).collision.snapshots[sample])
    if (i>=2) { full.push(u-t); single.push(v-u) }
    fullBytes = Buffer.byteLength(all)
    singleBytes = Buffer.byteLength(one)
  }
  console.log({profile,solveMs,fullBytes,singleBytes,fullMs:median(full),singleMs:median(single),
    speedup:median(full)/median(single)})
}
