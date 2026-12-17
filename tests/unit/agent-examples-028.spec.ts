import {expect, test} from 'bun:test'
import {readFile} from 'node:fs/promises'
import {createOrbcraftAgent} from '../../src/agent/session'
import {record, type AgentOperation, type AgentData} from '../../src/agent/contracts'

test('documented JSONL session runs without image or file output and restores its original planet', async () => {
  const lines = (await readFile('docs/examples/agent-session.jsonl', 'utf8')).trim().split('\n')
  const agent = createOrbcraftAgent(), results: AgentData[] = []
  for (const line of lines) {
    const {op, ...args} = JSON.parse(line) as {op: AgentOperation; [key:string]: unknown}
    expect(args).not.toHaveProperty('out')
    expect(args).not.toHaveProperty('preview')
    const result = await agent.call(op, args)
    expect(result.ok).toBe(true)
    if (!result.ok) throw Error(`${op}: ${result.message}`)
    expect(result).not.toHaveProperty('image')
    results.push(result)
  }
  expect(results[1].saved).toBe(true)
  const elevation = ({probe}: AgentData) => {
    record(probe, 'probe')
    if (typeof probe.elevationM !== 'number') throw Error('Missing elevation')
    return probe.elevationM
  }
  expect(elevation(results[4]) - elevation(results[2])).toBeCloseTo(900, 3)
  expect(results[6].summary).toMatchObject({reused: true})
  record(results[8].scene, 'edited scene')
  expect(results[8].scene.longitude).not.toBe(75)
  expect(results[8].scene.edits).toHaveLength(1)
  expect(results[9].kind).toBe('map')
  expect(results[10].probe).toMatchObject({visible: true})
  expect(results[11].kind).toBe('hex')
  expect(results[12].probe).toEqual({status:'reachable', cost:0, route:[[0,0],[1,0]]})
  expect(results[14].kind).toBe('planet')
  record(results[14].scene, 'original scene')
  expect(results[14].scene.seed).toBe(31)
  expect(results[14].scene.edits ?? []).toHaveLength(0)
})
