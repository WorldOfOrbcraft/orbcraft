// rtk bun tools/perf/agent-science.mjs artifacts/agent-baseline-e9cb13b1
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {median} from '../../src/perf/stats.ts'
import {GRAVITATIONAL_CONSTANT as G} from '../../src/core/physicalConstants.ts'

const load = dir => import(pathToFileURL(resolve(dir, 'dist/agent.js')).href)
const old = await load(process.argv[2])
const current = await load('artifacts/agent')
async function measure(agent, args, expected) {
  const times = []
  for (let i = 0; i < 9; i++) {
    const start = performance.now()
    const reply = await agent.call('inspect', args)
    const elapsed = performance.now() - start
    assert.deepStrictEqual(reply, expected)
    if (i >= 2) times.push(elapsed)
  }
  return median(times)
}

for (const profile of ['realtime','offline']) {
  const before = old.createOrbcraftAgent(), after = current.createOrbcraftAgent()
  const args = {climate:{scenario:'titan',durationS:600,profile}}
  const expected = await before.call('inspect', args)
  assert(expected.ok)
  const start = performance.now()
  const first = await after.call('inspect', args)
  const firstMs = performance.now() - start
  assert.deepStrictEqual(first, expected)
  const beforeMs = await measure(before, args, expected)
  const reusedMs = await measure(after, args, expected)
  console.log({profile,firstMs,beforeMs,reusedMs,repeatedSpeedup:beforeMs/reusedMs})
}

const agent = current.createOrbcraftAgent()
const gravity = {durationS:100,samples:256,span:1e10,bodies:Array.from({length:64},(_,i)=>({
  name:'body'+i,color:'#ffffff',massKg:1e19,radius:1e5,x:i*1e8,vy:i*10,
}))}
const full = await agent.call('inspect',{gravity})
const compact = await agent.call('inspect',{gravity,compact:true})
assert(full.ok && compact.ok)
const {scene,...diagnostics} = full.gravity
assert.deepStrictEqual(compact.gravity,diagnostics)
assert.equal(scene.bodies.length,64)
const bytes = value => Buffer.byteLength(JSON.stringify(value))
console.log({fullBytes:bytes(full),compactBytes:bytes(compact),reduction:bytes(full)/bytes(compact)})

// A fresh solve at each resolution. Compare a complete orbit to the
// analytic two-body period, independently of the energy drift diagnostic.
const massKg = 1e24, separation = 1e7, radius = separation / 2
const speed = Math.sqrt(G * massKg / (2 * separation))
const durationS = 2 * Math.PI * radius / speed
const bodies = [-1,1].map(sign => ({name:String(sign),color:'#ffffff',radius:1e4,
  massKg,x:sign*radius,vy:sign*speed}))
for (const profile of ['realtime','offline']) {
  let previous
  for (const samples of [17,33,65]) {
    const result = await agent.call('inspect',{gravity:{profile,bodies,span:3*separation,durationS,samples}})
    assert(result.ok)
    const [,x,y,z] = result.gravity.scene.bodies[0].track.at(-1)
    const errorM = Math.hypot(x+radius,y,z)
    const order = previous === undefined ? undefined : Math.log2(previous/errorM)
    if (order !== undefined) assert(order > 1.9 && order < 2.1)
    console.log({profile,samples,errorM,order,drift:result.gravity.diagnostics.maxSampledRelativeEnergyDrift})
    previous = errorM
  }
}
