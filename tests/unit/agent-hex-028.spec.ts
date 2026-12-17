import {expect, test} from 'bun:test'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {prepareHex} from '../../src/agent/hex'

test('four offsets produce routes, blocked cells, and deterministic SVG and JSON', async () => {
  for (const offset of ['odd-q','even-q','odd-r','even-r']) {
    const prepared = await prepareHex({offset, maxCost:2, blocked:[[0,1]], costs:[[1,0,0]]})
    expect(prepared.probe([0,0])).toEqual({status:'reachable', cost:0, route:[[0,0]]})
    expect(prepared.probe([0,1])).toEqual({status:'unreachable', reason:'blocked'})
    expect(prepared.probe([100,100])).toEqual({status:'unreachable', reason:'not-reached'})
    const found = prepared.probe([1,0])
    expect(found.status).toBe('reachable'); expect(found.cost).toBe(0)
    const image = await prepared.preview('single')
    expect(Buffer.from(image.data, 'base64').toString()).toContain('<svg')
    expect(() => prepared.preview('quad')).toThrow()
    const dir = await mkdtemp(join(tmpdir(), 'orbcraft-hex-'))
    try {
      await prepared.write('svg', join(dir,'reach.svg')); await prepared.write('json', join(dir,'reach.json'))
      expect(await readFile(join(dir,'reach.svg'), 'utf8')).toBe(Buffer.from(image.data, 'base64').toString())
      expect(JSON.parse(await readFile(join(dir,'reach.json'), 'utf8')).summary.status).toBe('complete')
    } finally {await rm(dir, {recursive:true, force:true})}
  }
})

test('visit cap leaves unsettled cells unknown, including zero-cost expansion', async () => {
  const prepared = await prepareHex({maxCost:0, maxVisited:1, costs:[[0,1,0]]})
  expect(prepared.summary.status).toBe('limit')
  expect(prepared.probe([0,1])).toEqual({status:'unknown', reason:'visit-limit'})
  expect(prepared.probe([0,0]).status).toBe('reachable')
})

test('invalid and unbounded input is rejected', async () => {
  for (const value of [{extra:1}, {offset:'bad'}, {start:[0.5,0]}, {start:null}, {maxCost:Infinity}, {maxVisited:5001},
    {blocked:[[0,0]]}, {blocked:[[1,0],[1,0]]}, {costs:[[1,0,-1]]}, {costs:[[1,0,1],[1,0,2]]}, {blocked:null}]) {
    expect(() => prepareHex(value)).toThrow()
  }
  const prepared = await prepareHex({})
  expect(() => prepared.probe([Infinity,0])).toThrow()
})

test('scene round trips, normalizes negative zero, and bounds boundary expansion', async () => {
  const first = await prepareHex({start:[-0,-0], maxCost:-0, costs:[[1,-0,-0]], blocked:[[-1,-0]]})
  expect(Object.is((first.scene.start as number[])[0], -0)).toBe(false)
  const restored = await prepareHex(JSON.parse(JSON.stringify(first.scene)))
  expect(restored.scene).toEqual(first.scene)
  expect(restored.summary).toEqual(first.summary)
  expect(restored.probe([1,0])).toEqual(first.probe([1,0]))
  expect(await restored.preview('single')).toEqual(await first.preview('single'))
  const edge = await prepareHex({start:[1000000,1000000], maxCost:1})
  expect(() => edge.probe([1000001,1000000])).toThrow()
  expect(edge.summary.status).toBe('complete')
})

test('script-like strings and values outside limits are rejected', () => {
  for (const scene of [{offset:'<script>alert(1)</script>'}, {start:['<svg/onload=1>',0]},
    {costs:[[0,1,'<script>']]}, {maxCost:10001}, {start:[1000001,0]},
    {blocked:Array.from({length:5001}, () => [1,0])}]) expect(() => prepareHex(scene)).toThrow()
})
