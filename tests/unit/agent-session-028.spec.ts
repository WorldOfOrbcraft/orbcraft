import {afterEach, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {existsSync} from 'node:fs'
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createOrbcraftAgent, type AgentData, type AgentImage, type AgentOperation, type OrbcraftAgent} from '../../src/agent'
import {prepareHex} from '../../src/agent/hex'
import {writeAssets} from '../../src/agent/output'

const roots: string[] = []
async function temporary() {
  const root = await mkdtemp(join(tmpdir(), 'oc-agent-test-'))
  roots.push(root)
  return root
}
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, {recursive: true, force: true})
})

async function good(agent: OrbcraftAgent, op: AgentOperation, args?: AgentData) {
  const reply = await agent.call(op, args)
  if (!reply.ok) throw Error(reply.message)
  return reply
}

test('requests are serialized, inputs and replies are snapshots, and stale writers never win', async () => {
  const agent = createOrbcraftAgent()
  const scene = {points: [{id: 'p', at: [0, 0]}]}
  const start = agent.call('eval', {kind: 'map', scene, base: 0})
  const second = agent.call('eval', {base: 1, patch: {longitude: 23}})
  const stale = agent.call('eval', {base: 1, patch: {longitude: 45}})
  const snapshot = good(agent, 'inspect', {topic: 'scene', base: 2})
  scene.points[0].at[0] = 20
  expect(await start).toMatchObject({ok: true, rev: 1})
  expect(await second).toMatchObject({ok: true, rev: 2, changed: ['longitude']})
  expect(await stale).toMatchObject({ok: false, rev: 2, code: 'stale_revision'})
  const view = await snapshot
  const exported = view.scene as typeof scene
  expect(exported.points[0].at).toEqual([0, 0])
  exported.points[0].at[0] = 33
  ;(view.summary as AgentData).points = 0
  expect(await good(agent, 'inspect', {topic: 'scene'})).toMatchObject({
    summary: {points: 1}, scene: {longitude: 23, points: [{id: 'p', at: [0, 0]}]},
  })
  expect(await agent.call('inspect', {base: 1, at: [0, 0]})).toMatchObject({ok: false, rev: 2, code: 'stale_revision'})
})

test('failed edits, unsupported previews, and non-JSON input leave undo and active state unchanged', async () => {
  const agent = createOrbcraftAgent()
  expect(await agent.call('inspect')).toMatchObject({ok: false, code: 'no_scene', rev: 0})
  await good(agent, 'eval', {scene: {seed: 1}})
  await good(agent, 'eval', {patch: {seed: 2}})
  const cycle: AgentData = {}
  cycle.child = cycle
  for (const args of [
    {}, {kind: 'planet'}, {scene: [], patch: {}}, {scene: {}, patch: {}}, {patch: {badKey: null}},
    {scene: {seed: null}}, {patch: {segments: 33}}, {patch: {palette: 'not-built-in'}},
    {kind: 'map', scene: {}, preview: 'quad'}, {kind: 'hex', scene: {}, preview: 'quad'},
    {scene: Object.create({seed: 12})}, {scene: new Map()}, {scene: new Date()}, {scene: cycle}, {scene: {edits: Array(2)}},
    {kind: 'hex', scene: {start: Array(2)}}, {scene: {seed: NaN}}, {patch: {seed: 1n}}, {scene: {camera: () => 1}},
    {scene: {seed: undefined}}, {scene: null}, {scene: {}, base: -1}, {scene: {}, out: ['glb']},
    JSON.parse('{"patch":{"__proto__":{}}}') as AgentData,
  ]) expect(await agent.call('eval', args)).toMatchObject({ok: false, code: 'invalid_input', rev: 2})
  expect(await agent.call('inspect', {at: Array(2)})).toMatchObject({ok: false, code: 'invalid_input'})
  expect(await good(agent, 'inspect', {topic: 'scene'})).toMatchObject({scene: {seed: 2}})
  expect(await good(agent, 'tx', {action: 'undo'})).toMatchObject({rev: 3})
  expect(await good(agent, 'inspect', {topic: 'scene'})).toMatchObject({scene: {seed: 1}})
  expect(await agent.call('tx', {action: 'undo'})).toMatchObject({ok: false, rev: 3, code: 'no_undo'})
})

test('checkpoints restore across backends and camera paths round-trip without a synthetic turn count', async () => {
  const agent = createOrbcraftAgent()
  const path = [{at: 0, longitude: 0, latitude: 0, fill: .6}, {at: 1, longitude: 180, latitude: 22, fill: .8}]
  await good(agent, 'eval', {scene: {seed: 31, turns: 3}})
  expect(await good(agent, 'eval', {patch: {path}})).toMatchObject({summary: {reused: true}})
  const {scene} = await good(agent, 'inspect', {topic: 'scene'})
  expect(scene).not.toHaveProperty('turns')
  expect(await good(createOrbcraftAgent(), 'eval', {scene})).toMatchObject({rev: 1, kind: 'planet'})
  for (let i = 0; i < 8; i++) await good(agent, 'tx', {action: 'checkpoint', tag: String(i)})
  expect(await agent.call('tx', {action: 'checkpoint', tag: 'extra'})).toMatchObject({ok: false, rev: 2})
  await good(agent, 'tx', {action: 'checkpoint', tag: '0'})
  await good(agent, 'eval', {kind: 'hex', scene: {maxCost: 1}})
  expect(await agent.call('tx', {action: 'restore', tag: 'none'})).toMatchObject({code: 'no_checkpoint', rev: 3})
  expect(await good(agent, 'tx', {action: 'restore', tag: '0'})).toMatchObject({rev: 4, kind: 'planet'})
  expect((await good(agent, 'inspect', {topic: 'scene'})).scene).toEqual(scene)
  await good(agent, 'eval', {patch: {path: null, seed: null}})
  expect((await good(agent, 'inspect', {topic: 'scene'})).scene).toMatchObject({turns: 1, seed: 42})
})

test('one-shot export preserves checksums and stale references while refusing invalid destinations before writing', async () => {
  const directory = join(await temporary(), 'path with spaces')
  const agent = createOrbcraftAgent({directory})
  await good(agent, 'eval', {kind: 'hex', scene: {maxCost: 1}})
  for (const name of ['..', '../one', 'x/y', 'a\\b', 'x.', 'CON', 'com1', 'LPT2', 'nul', 'x'.repeat(65), ''])
    expect(await agent.call('export', {name, out: ['json']})).toMatchObject({ok: false, code: 'invalid_input'})
  for (const out of [[], {}, 'svg', ['svg', 'svg'], ['svg', 'png'], ['toString'], [null]])
    expect(await agent.call('export', {name: 'x', out})).toMatchObject({ok: false, code: 'invalid_input'})
  expect(existsSync(directory)).toBe(false)
  const reply = await good(agent, 'eval', {patch: {maxCost: 2}, name: 'one', out: ['svg', 'json'], preview: 'single'})
  expect(reply).toMatchObject({rev: 2, files: ['reach.svg', 'reach.json']})
  const manifest = JSON.parse(await readFile(String(reply.manifest), 'utf8'))
  expect(manifest).toMatchObject({rev: 2, kind: 'hex', scene: {maxCost: 2}, summary: {visited: 19}})
  for (const {file, bytes, sha256} of manifest.files) {
    const data = await readFile(join(String(reply.folder), file))
    expect(bytes).toBe(data.length)
    expect(sha256).toBe(createHash('sha256').update(data).digest('hex'))
    if (file === 'reach.svg') expect(data.toString('base64')).toBe((reply.image as AgentImage).data)
  }
  expect(await agent.call('eval', {patch: {maxCost: 9}, name: 'one', out: ['json']})).toMatchObject({ok: false, rev: 2, code: 'output_exists'})
  expect(await good(agent, 'inspect', {topic: 'scene'})).toMatchObject({scene: {maxCost: 2}})
  expect(await good(agent, 'tx', {action: 'undo'})).toMatchObject({rev: 3, stalePreview: 2, staleExport: 2})
  expect(JSON.parse(await readFile(String(reply.manifest), 'utf8'))).toEqual(manifest)
})

test('mid-export failures leave no completion marker or owned partial files', async () => {
  const directory = await temporary()
  const state = await prepareHex({})
  const write = async (format: string, path: string) => {
    await writeFile(path, 'partial', {flag: 'wx'})
    if (format === 'json') throw Error('interrupted')
  }
  await expect(writeAssets(directory, {...state, write}, 7, 'bundle', ['svg', 'json'])).rejects.toThrow('interrupted')
  expect(await readdir(directory)).toEqual([])
  await writeAssets(directory, state, 8, 'bundle', ['svg'])
  expect((await readdir(join(directory, 'bundle'))).sort()).toEqual(['manifest.json', 'reach.svg'])
})

test('two independent sessions cannot claim the same export directory', async () => {
  const directory = await temporary()
  const replies = await Promise.all([1, 2].map(maxCost => createOrbcraftAgent({directory}).call('eval',
    {kind: 'hex', scene: {maxCost}, name: 'shared', out: ['json']})))
  expect(replies.map(r => r.ok).sort()).toEqual([false, true])
  const index = replies.findIndex(r => r.ok)
  expect(replies[1-index]).toMatchObject({rev: 0, code: 'output_exists'})
  expect(JSON.parse(await readFile(join(directory, 'shared', 'manifest.json'), 'utf8')).scene.maxCost).toBe(index + 1)
})

test('a read-only preview refreshes its revision and preserves undo, zoom follows fit until explicitly fixed', async () => {
  const agent = createOrbcraftAgent()
  await good(agent, 'eval', {kind: 'map', scene: {}, preview: 'single'})
  const patch = {projection: 'orthographic', width: 1600, height: 1000}
  const resized = await good(agent, 'eval', {patch})
  const direct = await good(createOrbcraftAgent(), 'eval', {kind: 'map', scene: patch})
  expect(resized.summary).toEqual(direct.summary)
  expect(resized.stalePreview).toBe(1)
  const refreshed = await good(agent, 'inspect', {preview: 'single', base: 2})
  expect(refreshed.rev).toBe(2)
  expect(refreshed.stalePreview).toBeUndefined()
  expect(await good(agent, 'tx', {action: 'undo', base: 2})).toMatchObject({rev: 3, summary: {width: 768}})
  await good(agent, 'eval', {patch: {zoom: 6}})
  expect(await good(agent, 'eval', {patch})).toMatchObject({summary: {zoom: 6}})
  expect((await good(agent, 'eval', {patch: {zoom: null}})).summary).toEqual(direct.summary)
  expect((await good(agent, 'eval', {patch: {zoom: null}})).summary).toEqual(direct.summary)
  expect(await agent.call('eval', {patch: {lines: [{id: 'ambiguous', points: [[0, 0], [180, 0]]}]}}))
    .toMatchObject({ok: false, code: 'invalid_input', rev: 7})
})
