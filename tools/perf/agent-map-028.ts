// Run against a built dist. Each iteration changes only the camera or only one label.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {requireMedian} from '../../src/perf/stats.ts'
import type {createOrbcraftAgent} from '../../src/agent/session.ts'
import type {AgentImage} from '../../src/agent/contracts.ts'

const moduleUrl = pathToFileURL(resolve('dist', 'agent.js')).href
const {createOrbcraftAgent: create}: {createOrbcraftAgent: typeof createOrbcraftAgent} = await import(moduleUrl)
const lines = Array.from({length: 100}, (_, i) => ({
  id: 'line-' + i,
  points: Array.from({length: 200}, (_, j) => [j * 1.7 - 169, i * 1.5 - 75 + Math.sin(j / 8)]),
}))
const point = (i: number) => [{id: 'site', at: [15, 10], label: 'Site ' + i}]
const agent = create()
const start = await agent.call('eval', {kind: 'map', scene: {lines, points: point(0)}})
assert.equal(start.ok, true)
const pan: number[] = [], label: number[] = []
for (let i = 1; i <= 30; i++) {
  for (const [field, patch, samples] of [
    ['longitude', {longitude: i}, pan], ['points', {points: point(i)}, label],
  ] as const) {
    const t = performance.now()
    const result = await agent.call('eval', {patch})
    const ms = performance.now() - t
    if (!result.ok) throw new Error(result.message)
    assert.deepEqual(result.changed, [field])
    if (i > 5) samples.push(ms)
  }
}
const preview = await agent.call('inspect', {preview: 'single'})
const direct = await create().call('eval', {kind: 'map', scene: {longitude: 30, points: point(30), lines}, preview: 'single'})
if (!preview.ok || !direct.ok) throw new Error('Preview failed')
assert.deepEqual(preview.summary, direct.summary)
assert.deepEqual(preview.image, direct.image)
const hash = createHash('sha256').update(Buffer.from((preview.image as AgentImage).data, 'base64')).digest('hex')
console.log(JSON.stringify({vertices: 20_000, rounds: pan.length, panMs: requireMedian(pan), labelMs: requireMedian(label), svgSha256: hash}))
