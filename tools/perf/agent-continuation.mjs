// rtk bun tools/perf/agent-continuation.mjs [previous agent package]
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats.ts'

const load = dir => import(pathToFileURL(resolve(dir, 'dist/agent.js')).href)
const current = await load('artifacts/agent')
const baseline = process.argv[2] ? await load(process.argv[2]) : current
const count = Number(process.argv[3] ?? 8)
assert.ok(Number.isInteger(count) && count >= 1 && count <= 64)
const bodies = Array.from({length:count}, (_,i) => ({
  name:'B'+i, color:'#abcdef', radius:1e4, massKg:1e22, x:i*1e7, vy:i*10,
}))
async function run(profile, resume) {
  const agent = (resume ? current : baseline).createOrbcraftAgent()
  const endpoints = []
  let from
  const start = performance.now()
  for (let i=1; i<=255; i++) {
    const gravity = resume && from ? {from,durationS:20}
      : {profile,bodies,span:1e9,durationS:i*20,samples:i+1}
    const reply = await agent.call('inspect',{gravity,compact:true})
    assert.ok(reply.ok,reply.message)
    from = reply.gravity.ref
    assert.ok(from)
    endpoints.push(reply.gravity.diagnostics.final)
  }
  return {ms:performance.now()-start,endpoints}
}
for (const profile of ['offline','realtime']) {
  const replay = [], continuation = []
  for (let i=0; i<4; i++) {
    const a = await run(profile,false)
    const b = await run(profile,true)
    assert.deepStrictEqual(a.endpoints,b.endpoints)
    if (i) { replay.push(a.ms); continuation.push(b.ms) }
  }
  console.log({profile,count,replayMs:median(replay),continuationMs:median(continuation),
    speedup:median(replay)/median(continuation)})
}
