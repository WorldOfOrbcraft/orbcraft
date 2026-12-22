import {expect, test} from 'bun:test'
import {mkdtemp, readdir, readFile, rm, stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {coreProjectionIds} from '../../src/core/projectionIds'
import {AgentFault, type AgentData, type Prepare} from '../../src/agent/contracts'
import {createOrbcraftAgent} from '../../src/agent/session'
import {agentSpec, agentTools} from '../../src/agent/spec'

type Kind = 'planet' | 'map' | 'hex' | 'system' | 'gas'
type Probe = [number, number]

const kinds: readonly Kind[] = ['planet', 'map', 'hex', 'system', 'gas']
const root = new URL('../../', import.meta.url)
const entry = {gas:'prepareGas',planet: 'preparePlanet', map: 'prepareMap', hex: 'prepareHex', system: 'prepareSystem'} as const
const probes: Record<Kind, Probe[]> = {
  gas: [[0,0],[170,84]],
  planet: [[75, 18], [0, 0], [-180, -90], [179.9, 89.9]],
  map: [[12, 20], [-170, -60]],
  system: [[0,0],[-5,0.7],[20,20]],
  hex: [[0, 0], [0, 1], [1, 0], [100, 100]],
}

/** Backends are loaded on demand so this spec does not pull every headless module into the others. */
async function backend(kind: Kind): Promise<Prepare> {
  switch (kind) {
    case 'gas': return (await import('../../src/agent/gas')).prepareGas
    case 'planet': return (await import('../../src/agent/planet')).preparePlanet
    case 'map': return (await import('../../src/agent/map')).prepareMap
    case 'system': return (await import('../../src/agent/system')).prepareSystem
    case 'hex': return (await import('../../src/agent/hex')).prepareHex
  }
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T
const specOf = (topic: string) => agentSpec(topic) as AgentData
const exampleScene = (kind: Kind) => {
  const spec = specOf(kind), example = spec.example as AgentData
  expect(spec.kind).toBe(kind)
  if (example.kind !== undefined) expect(example.kind).toBe(kind)
  return example.scene as AgentData
}

/** Only AgentFault is an expected rejection. Anything else is a bug and fails the test. */
async function outcome(run: () => unknown): Promise<string> {
  try { await run(); return 'ok' } catch (error) {
    if (error instanceof AgentFault) return error.code
    throw error
  }
}

/**
 * Spec examples carry their operation as `op`. Tool arguments never contain it (the MCP layer takes the
 * operation from the tool name), so split it off the same way before calling the session.
 */
function operationOf(example: unknown): {op: 'eval' | 'inspect' | 'tx' | 'export'; args: AgentData} {
  const {op, ...args} = example as AgentData & {op: 'eval' | 'inspect' | 'tx' | 'export'}
  return {op, args}
}

const CHILD = `
const input = JSON.parse(await Bun.stdin.text())
const prepared = await (await import(input.module))[input.entry](input.scene)
process.stdout.write(JSON.stringify({
  scene: prepared.scene,
  summary: prepared.summary,
  files: prepared.files,
  probes: input.probes.map(at => prepared.probe(at)),
  preview: await prepared.preview('single'),
}))
`

/** Replays normalized JSON in a separate Bun process: no module state, no previous scene, no cache. */
async function replayInFreshProcess(kind: Kind, scene: AgentData, at: Probe[]): Promise<AgentData> {
  const payload = JSON.stringify({module: new URL(`src/agent/${kind}.ts`, root).href, entry: entry[kind], scene, probes: at})
  const child = Bun.spawn([process.execPath, '-e', CHILD], {
    cwd: fileURLToPath(root), stdin: new Blob([payload]), stdout: 'pipe', stderr: 'pipe',
  })
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ])
  if (code !== 0) throw new Error(`fresh ${kind} process exited with ${code}:\n${stderr}`)
  return JSON.parse(stdout) as AgentData
}

function points(count: number) {
  return Array.from({length: count}, (_, i) => ({id: `p${i}`, at: [(i % 360) - 180, (i % 180) - 90]}))
}

/** `count` lines whose vertex counts sum to exactly `vertices`. */
function lines(count: number, vertices: number) {
  const base = Math.floor(vertices / count), extra = vertices % count
  return Array.from({length: count}, (_, i) => ({
    id: `l${i}`,
    points: Array.from({length: base + (i < extra ? 1 : 0)}, (_, j) => [((i * 7 + j) % 360) - 180, ((j * 3) % 180) - 90]),
  }))
}

for (const kind of kinds) {
  test(`${kind} example scene replays in a fresh process from its normalized JSON`, async () => {
    const example = exampleScene(kind)
    const prepare = await backend(kind)
    const first = await prepare(example)
    const normal = clone(first.scene)

    // In-process replay from JSON alone, without the previous scene.
    const again = await prepare(clone(normal))
    expect(again.scene).toEqual(normal)
    expect(clone(again.summary)).toEqual(clone(first.summary))

    const child = await replayInFreshProcess(kind, normal, probes[kind])
    expect(child.scene).toEqual(normal)
    expect(child.summary).toEqual(clone(first.summary))
    expect(child.files).toEqual(clone(first.files))
    expect(child.probes).toEqual(probes[kind].map(at => clone(first.probe(at))))
    expect(child.preview).toEqual(clone(await first.preview('single')))
  }, 120_000)
}

test('spec operations and topics agree with the advertised tools', () => {
  const spec = specOf('spec')
  const operations = spec.operations as string[]
  expect(agentTools.map(tool => tool.name)).toEqual(operations.map(op => 'orbcraft_' + op))

  const inspect = agentTools.find(tool => tool.name === 'orbcraft_inspect')!
  const topicEnum = (inspect.inputSchema as unknown as {properties: {topic: {enum: string[]}}}).properties.topic.enum
  expect(spec.topics).toEqual(topicEnum)

  // 'scene' is served by the session from the active scene, not by agentSpec.
  for (const topic of (spec.topics as string[]).filter(topic => !['scene', 'model', 'timeline'].includes(topic))) expect(() => agentSpec(topic)).not.toThrow()
  expect(() => agentSpec('not-a-topic')).toThrow(AgentFault)
})

test('inspect serves every advertised topic from a live session', async () => {
  const agent = createOrbcraftAgent()
  const start = operationOf(specOf('spec').start)
  expect((await agent.call(start.op, start.args)).ok).toBe(true)
  for (const topic of specOf('spec').topics as string[]) {
    const result = await agent.call('inspect', {topic}) as AgentData
    expect(result.ok).toBe(true)
    if (['scene', 'model', 'timeline'].includes(topic)) expect(result[topic]).toBeDefined()
    else expect(result.spec).toEqual(clone(agentSpec(topic)))
  }
})

test('spec examples run through one session: start, edit, probe, save', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbcraft-spec-'))
  try {
    const spec = specOf('spec')
    const agent = createOrbcraftAgent({directory: dir})

    const start = operationOf(spec.start)
    expect(await agent.call(start.op, start.args)).toMatchObject({ok: true, rev: 1, kind: 'planet'})

    const edit = operationOf(spec.edit)
    const edited = await agent.call(edit.op, edit.args) as AgentData
    expect(edited).toMatchObject({ok: true, rev: 2, image: {mimeType: 'image/png'}})
    expect(edited.changed as string[]).toContain('longitude')

    const probe = operationOf(spec.probe)
    expect(await agent.call(probe.op, probe.args)).toMatchObject({ok: true, kind: 'planet', probe: {method: 'nearest-node'}})

    const save = operationOf(spec.save)
    const saved = await agent.call(save.op, save.args) as AgentData
    expect(saved).toMatchObject({ok: true, rev: 2})
    const names = await readdir(saved.folder as string)
    expect(names).toEqual(expect.arrayContaining(['manifest.json', ...(saved.files as string[])]))
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
}, 120_000)

test('advertised planet formats match the writers; video is excluded because it needs ffmpeg', async () => {
  const spec = specOf('planet')
  const prepared = await (await backend('planet'))({...exampleScene('planet'),seconds:1,fps:3})
  const advertised = spec.out as string[]
  expect(Object.keys(prepared.files).sort()).toEqual([...advertised].sort())

  const dir = await mkdtemp(join(tmpdir(), 'orbcraft-spec-'))
  try {
    for (const format of advertised.filter(format => format !== 'mp4' && format !== 'webm')) {
      const path = join(dir, prepared.files[format] as string)
      await prepared.write(format, path)
      expect((await stat(path)).size).toBeGreaterThan(0)
    }
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
}, 120_000)

test('advertised map and hex formats match their files and writers', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orbcraft-spec-'))
  try {
    const map = await (await backend('map'))(exampleScene('map'))
    expect(Object.keys(map.files).sort()).toEqual([...(specOf('map').out as string[])].sort())
    await map.write('svg', join(dir, map.files.svg as string))
    expect(await readFile(join(dir, map.files.svg as string), 'utf8')).toContain('<svg')
    await map.write('geojson', join(dir, map.files.geojson as string))
    const collection = JSON.parse(await readFile(join(dir, map.files.geojson as string), 'utf8')) as {features: unknown[]}
    expect(collection.features).toHaveLength(2)

    const hex = await (await backend('hex'))(exampleScene('hex'))
    expect(Object.keys(hex.files).sort()).toEqual([...(specOf('hex').out as string[])].sort())
    await hex.write('svg', join(dir, hex.files.svg as string))
    expect(await readFile(join(dir, hex.files.svg as string), 'utf8')).toContain('<svg')
    await hex.write('json', join(dir, hex.files.json as string))
    expect((JSON.parse(await readFile(join(dir, hex.files.json as string), 'utf8')) as AgentData).scene).toEqual(clone(hex.scene))
  } finally {
    await rm(dir, {recursive: true, force: true})
  }
})

test('advertised preview modes render; modes not advertised are rejected', async () => {
  for (const kind of kinds) {
    const prepared = await (await backend(kind))(exampleScene(kind))
    const advertised = specOf(kind).preview as string[]
    for (const mode of advertised) {
      const image = await prepared.preview(mode as 'single' | 'quad')
      expect(image.data.length).toBeGreaterThan(0)
    }
    if (!advertised.includes('quad')) expect(() => prepared.preview('quad')).toThrow(AgentFault)
  }
})

test('advertised map projections are accepted and render; other names are rejected', async () => {
  const prepareMap = await backend('map')
  for (const projection of specOf('map').projection as string[]) {
    expect(coreProjectionIds).toContain(projection as (typeof coreProjectionIds)[number])
    const prepared = await prepareMap({projection, width: 64, height: 64})
    expect(prepared.summary.projection).toBe(projection)
    const image = await prepared.preview('single')
    expect(Buffer.from(image.data, 'base64').toString()).toContain('<svg')
  }
  expect(await outcome(() => prepareMap({projection: 'not-a-projection'}))).toBe('invalid_input')
})

test('advertised hex offsets are accepted; other names are rejected', async () => {
  const prepareHex = await backend('hex')
  for (const offset of specOf('hex').offset as string[]) {
    const prepared = await prepareHex({offset})
    expect(prepared.probe([0, 0])).toEqual({status: 'reachable', cost: 0, route: [[0, 0]]})
  }
  for (const offset of ['odd-s', 'ODD-Q', '']) expect(await outcome(() => prepareHex({offset}))).toBe('invalid_input')
})

test('planet limits match the advertised ranges', async () => {
  const preparePlanet = await backend('planet')
  const base = {seed: 31, radiusM: 3200000, palette: 'ice', segments: 12, width: 32, height: 32}
  const keys = (start: number, end: number) => [
    {at: start, longitude: 0, latitude: 0, fill: 0.5},
    {at: end, longitude: 90, latitude: 0, fill: 0.5},
  ]
  const cases: [AgentData, 'ok' | 'invalid_input'][] = [
    [{segments: 12}, 'ok'], [{segments: 10}, 'invalid_input'], [{segments: 13}, 'invalid_input'], [{segments: 770}, 'invalid_input'],
    [{width: 32}, 'ok'], [{width: 4096, height: 4096}, 'ok'], [{width: 30}, 'invalid_input'], [{width: 31}, 'invalid_input'],
    [{height: 4098}, 'invalid_input'],
    [{fill: 0.05}, 'ok'], [{fill: 1}, 'ok'], [{fill: 0.04}, 'invalid_input'], [{fill: 1.01}, 'invalid_input'],
    [{fps: 1}, 'ok'], [{fps: 60}, 'ok'], [{fps: 0}, 'invalid_input'], [{fps: 61}, 'invalid_input'], [{fps: 1.5}, 'invalid_input'],
    [{seconds: 0.1}, 'ok'], [{seconds: 300}, 'ok'], [{seconds: 0.09}, 'invalid_input'], [{seconds: 300.5}, 'invalid_input'],
    [{background: 'transparent'}, 'ok'], [{background: 'void'}, 'invalid_input'],
    [{palette: 'archipelago'}, 'ok'], [{palette: 'basalt'}, 'ok'], [{palette: 'ice'}, 'ok'], [{palette: 'lava'}, 'invalid_input'],
    [{camera: 'turntable'}, 'ok'], [{camera: 'orbit'}, 'invalid_input'], [{camera: 'path'}, 'invalid_input'],
    [{path: keys(0, 1)}, 'ok'], [{path: keys(0.1, 1)}, 'invalid_input'], [{path: keys(0, 0.9)}, 'invalid_input'],
    [{path: [{...keys(0, 1)[0], easing: 'bounce'}, keys(0, 1)[1]]}, 'invalid_input'],
    [{edits: [{mode: 'flatten', longitude: 0, latitude: 0, radiusM: 1e5, strengthM: 10, targetM: 0}]}, 'ok'],
    [{edits: [{mode: 'raise', longitude: 0, latitude: 0, radiusM: 1e5, strengthM: 10, targetM: 0}]}, 'invalid_input'],
    [{edits: [{mode: 'bend', longitude: 0, latitude: 0, radiusM: 1e5, strengthM: 10}]}, 'invalid_input'],
    [{unknownField: 1}, 'invalid_input'],
  ]
  for (const [patch, expected] of cases) {
    expect({patch, result: await outcome(() => preparePlanet({...base, ...patch}))}).toEqual({patch, result: expected})
  }
}, 120_000)

test('planet accepts the 768 segment upper bound', async () => {
  const prepared = await (await backend('planet'))({seed: 31, segments: 768, width: 32, height: 32})
  expect(prepared.summary.segments).toBe(768)
}, 120_000)

test('map limits match the advertised values', async () => {
  const prepareMap = await backend('map')
  const cases: [AgentData, 'ok' | 'invalid_input'][] = [
    [{zoom: 0}, 'ok'], [{zoom: 14}, 'ok'], [{zoom: -0.1}, 'invalid_input'], [{zoom: 14.1}, 'invalid_input'],
    [{width: 64, height: 64}, 'ok'], [{width: 4096, height: 4096}, 'ok'], [{width: 63}, 'invalid_input'],
    [{height: 4097}, 'invalid_input'],
    [{points: points(512)}, 'ok'], [{points: points(513)}, 'invalid_input'],
    [{lines: lines(256, 20000)}, 'ok'], [{lines: lines(256, 20001)}, 'invalid_input'], [{lines: lines(257, 514)}, 'invalid_input'],
    [{lines: [{id: 'short', points: [[0, 0]]}]}, 'invalid_input'],
    [{points: [{id: 'a', at: [0, 0]}, {id: 'a', at: [1, 1]}]}, 'invalid_input'],
    [{points: [{id: 'east', at: [181, 0]}]}, 'invalid_input'],
    [{unknownField: 1}, 'invalid_input'],
  ]
  for (const [patch, expected] of cases) {
    expect({patch: Object.keys(patch), result: await outcome(() => prepareMap({projection: 'equirectangular', ...patch}))})
      .toEqual({patch: Object.keys(patch), result: expected})
  }
}, 120_000)

test('hex visit limits match the advertised range', async () => {
  const prepareHex = await backend('hex')
  for (const maxVisited of [1, 5000]) expect(await outcome(() => prepareHex({maxVisited}))).toBe('ok')
  for (const maxVisited of [0, 5001, 1.5]) expect(await outcome(() => prepareHex({maxVisited}))).toBe('invalid_input')
})

test('modules entries are declared package exports and each headless kind runs', async () => {
  const pkg = await Bun.file(new URL('package.json', root)).json() as {exports: Record<string, {import?: string}>}
  const modules = specOf('modules')
  expect(modules.headless).toEqual(kinds)
  const libraryEntries = Object.values(modules.libraryOnly as Record<string, string[]>).flat()
  expect(libraryEntries.length).toBeGreaterThan(0)
  for (const entryName of libraryEntries) {
    expect({entryName, declared: pkg.exports[entryName]?.import !== undefined}).toEqual({entryName, declared: true})
  }

  for (const kind of modules.headless as Kind[]) {
    const agent = createOrbcraftAgent()
    expect(await agent.call('eval', {kind, scene: exampleScene(kind)})).toMatchObject({ok: true, kind})
  }
}, 120_000)
