import {expect, test} from 'bun:test'
import {agentSpec, agentTools, createOrbcraftAgent} from '../../src/agent'

const guide = agentSpec('science') as {
  models: Record<string, unknown>
  gravity: {example: {gravity: Record<string, unknown>}}
}
const gravity = guide.gravity.example.gravity

test('discovery and MCP share the same science inputs without exposing writable schemas', () => {
  const inspect = agentTools.find(tool => tool.name === 'orbcraft_inspect')!
  expect(agentTools).toHaveLength(5)
  for (const [name, schema] of Object.entries(guide.models)) {
    expect(schema).toEqual(inspect.inputSchema.properties[name])
    expect(schema).not.toBe(inspect.inputSchema.properties[name])
  }
})

test('a compact gravity solve becomes a normal editable, undoable system', async () => {
  const a = createOrbcraftAgent()
  expect(await a.call('eval', {kind:'hex', scene:{}})).toMatchObject({ok:true,rev:1})
  const solved = await a.call('inspect', {gravity, compact:true,base:1})
  expect(solved).toMatchObject({ok:true,rev:1})
  if (!solved.ok) throw Error(solved.message)
  const {ref} = solved.gravity as {ref:string}
  expect(solved.gravity).not.toHaveProperty('scene')
  const full = await a.call('inspect', {gravity})
  if (!full.ok) throw Error(full.message)
  expect(full.gravity).toMatchObject({ref})
  ;(full.gravity as {scene:{bodies:unknown[]}}).scene.bodies.length = 0
  for (const args of [{gravity,climate:{}},{gravity,compact:1},{gravity:{...gravity,samples:0}}])
    expect(await a.call('inspect',args)).toMatchObject({ok:false,rev:1})
  for (const args of [{from:ref,scene:{}},{from:ref,patch:{}},{from:ref,base:0}])
    expect(await a.call('eval',args)).toMatchObject({ok:false,rev:1})
  expect(await a.call('eval',{from:ref,base:1})).toMatchObject({ok:true,rev:2,kind:'system',summary:{bodies:2,motion:'sampled'}})
  expect(await a.call('tx',{action:'undo'})).toMatchObject({ok:true,kind:'hex',rev:3})
  expect(await a.call('inspect',{gravity:{...gravity,samples:8}})).toMatchObject({ok:true})
  expect(await a.call('eval',{from:ref})).toMatchObject({ok:false,rev:3})
})

test('climate reuse respects profile, revision checks and caller-owned replies', async () => {
  const a = createOrbcraftAgent()
  const climate = {scenario:'titan',durationS:60,segments:2,profile:'realtime'}
  const first = await a.call('inspect',{climate})
  if (!first.ok) throw Error(first.message)
  const copy = structuredClone(first)
  Object.assign(first.climate as object,{timeS:0})
  expect(await a.call('inspect',{climate,base:1})).toMatchObject({ok:false,code:'stale_revision'})
  expect(await a.call('inspect',{climate})).toEqual(copy)
  expect(await a.call('inspect',{climate:{...climate,profile:'offline'}}))
    .toMatchObject({ok:true,rev:0,climate:{profile:'offline',timeS:120}})
})
