#!/usr/bin/env bun
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join} from 'node:path'
import {fileURLToPath, pathToFileURL} from 'node:url'
import {requireMedian} from '../../src/perf/stats.ts'
import type {AgentData, AgentOperation} from '../../src/agent/contracts.ts'
import type {OrbcraftAgent, createOrbcraftAgent} from '../../src/agent/session.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const self = fileURLToPath(import.meta.url)
const scene = {seed: 31, segments: 64, width: 512, height: 512, palette: 'ice'} as const
const mesh = {vertices: 1986, faces: 3968}
const runtimes = ['node', 'bun'] as const
type Runtime = typeof runtimes[number]

function checkMesh(value: AgentData, stage: string) {
  assert.deepEqual({vertices: value.vertices, faces: value.faces}, mesh, stage)
  assert.equal(value.valid, true, `${stage}: invalid mesh`)
  assert.equal(value.topology, 'canonical', `${stage}: noncanonical topology`)
}

function command(runtime: Runtime, args: string[]) {
  const start = performance.now()
  const result = spawnSync(runtime, args, {cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120_000})
  const ms = performance.now() - start
  const label = `${runtime} ${args.slice(0, 2).join(' ')}`
  if (result.error) throw new Error(label, {cause: result.error})
  if (result.status !== 0) throw new Error(`${label} exited ${result.status}: ${result.stderr.trim() || result.stdout.trim()}`)
  return {stdout: result.stdout, ms}
}

function json<T>(stdout: string, stage: string): T {
  try {return JSON.parse(stdout) as T}
  catch (cause) {throw new Error(`${stage}: expected JSON on stdout`, {cause})}
}

function pngSize(png: Buffer): [number, number] {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  return [png.readUInt32BE(16), png.readUInt32BE(20)]
}

async function hot(directory: string) {
  const entry = pathToFileURL(join(root, 'dist', 'agent.js')).href
  const {createOrbcraftAgent: create}: {createOrbcraftAgent: typeof createOrbcraftAgent} = await import(entry)

  async function session(directory: string) {
    mkdirSync(directory, {recursive: true})
    const ms: Record<string, number> = {}
    let agent: OrbcraftAgent | undefined
    async function step(name: string, op: AgentOperation, args: AgentData) {
      const start = performance.now()
      const result = await (agent ??= create({directory})).call(op, args)
      ms[name] = performance.now() - start
      if (!result.ok) throw new Error(`${name}: ${result.code}: ${result.message}`)
      return result
    }
    const evaluated = await step('eval', 'eval', {scene})
    const first = evaluated.summary as AgentData
    checkMesh(first, 'session eval')
    assert.equal(first.reused, false, 'expected fresh session geometry')

    const patched = await step('patchLongitude', 'eval', {base: evaluated.rev, patch: {longitude: 75}})
    const second = patched.summary as AgentData
    checkMesh(second, 'session camera patch')
    assert.equal(second.reused, true)
    assert.deepEqual(patched.changed, ['longitude'])

    const inspected = await step('inspectPoint', 'inspect', {base: patched.rev, at: [75, 18]})
    const probe = inspected.probe as AgentData
    assert.equal(probe.method, 'nearest-node')
    assert.deepEqual(probe.at, [75, 18])
    assert.ok(Number.isFinite(probe.elevationM), 'expected a valid elevation at the probe')

    const previewed = await step('preview', 'eval', {base: patched.rev, patch: {longitude: 80}, preview: 'single'})
    assert.equal((previewed.summary as AgentData).reused, true)
    const image = previewed.image as {mimeType: string; data: string}
    assert.equal(image.mimeType, 'image/png')
    const preview = Buffer.from(image.data, 'base64')
    assert.deepEqual(pngSize(preview), [256, 256])

    await step('exportPngAndGlb', 'export', {base: previewed.rev, name: 'assets', out: ['png', 'glb']})
    const output = join(directory, 'assets')
    const png = readFileSync(join(output, 'planet.png')), glb = readFileSync(join(output, 'planet.glb'))
    assert.deepEqual(pngSize(png), [512, 512])
    assert.equal(glb.subarray(0, 4).toString('ascii'), 'glTF')
    assert.equal(glb.readUInt32LE(4), 2, 'expected glTF 2.0')
    assert.equal(glb.readUInt32LE(8), glb.length, 'expected complete GLB')
    const manifest = readFileSync(join(output, 'manifest.json'), 'utf8')
    assert.ok(json<unknown>(manifest, 'export manifest'))
    return {ms, reuseVerified: second.reused, previewBytes: preview.length, pngBytes: png.length, glbBytes: glb.length}
  }

  // Heat each lazy module, including both writers, before timing a fresh session in this process.
  await session(join(directory, 'warmup'))
  return session(join(directory, 'measured'))
}

function distribution(samples: number[]) {
  const round = (n: number) => Number(n.toFixed(3))
  return {median: round(requireMedian(samples, {even: 'mean'})), min: round(Math.min(...samples)), max: round(Math.max(...samples))}
}

function benchmark(rounds: number) {
  const versions = Object.fromEntries(runtimes.map(runtime => [runtime, command(runtime, ['--version']).stdout.trim()]))
  const temporary = realpathSync(tmpdir())
  const directory = mkdtempSync(join(temporary, 'orbcraft-agent-028-'))
  const jobs = join(directory, 'jobs.json'), input = join(directory, 'input.json')
  try {
    writeFileSync(jobs, JSON.stringify([{name: 'ice-31', settings: scene, formats: ['png', 'glb']}]), {flag: 'wx'})
    writeFileSync(input, JSON.stringify({scene}), {flag: 'wx'})
    const cold = {node: [] as Record<string, number>[], bun: [] as Record<string, number>[]}
    const warm = {node: [] as Awaited<ReturnType<typeof hot>>[], bun: [] as Awaited<ReturnType<typeof hot>>[]}
    for (let i = 0; i < rounds; i++) {
      for (const runtime of i % 2 === 0 ? runtimes : [...runtimes].reverse()) {
        const empty = command(runtime, ['-e', 'void 0'])
        assert.equal(empty.stdout, '')

        const legacy = command(runtime, ['scripts/produce.mjs', 'inspect', jobs])
        const reports = json<{report: AgentData}[]>(legacy.stdout, `${runtime} produce inspect`)
        assert.equal(reports.length, 1)
        checkMesh(reports[0].report, `${runtime} produce inspect`)

        const spec = command(runtime, ['scripts/agent.mjs', 'spec'])
        const schema = json<AgentData>(spec.stdout, `${runtime} agent spec`)
        const described = (schema.spec ?? schema) as AgentData
        assert.equal(described.protocol, 1)

        const evaluation = command(runtime, ['scripts/agent.mjs', 'eval', input])
        const result = json<{ok: boolean; summary: AgentData}>(evaluation.stdout, `${runtime} agent eval`)
        assert.equal(result.ok, true)
        checkMesh(result.summary, `${runtime} agent eval`)

        const portable = 'artifacts/agent/scripts/agent.mjs'
        const portableSpec = command(runtime, [portable, 'spec'])
        const portableEval = command(runtime, [portable, 'eval', input])
        assert.equal(portableSpec.stdout, spec.stdout)
        assert.equal(portableEval.stdout, evaluation.stdout)
        cold[runtime].push({empty: empty.ms, produceInspect: legacy.ms, agentSpec: spec.ms, agentEval: evaluation.ms,
          portableSpec: portableSpec.ms, portableEval: portableEval.ms})
        const child = command(runtime, [self, '--hot-child', join(directory, `${runtime}-${i}`)])
        warm[runtime].push(json<Awaited<ReturnType<typeof hot>>>(child.stdout, `${runtime} hot session`))
      }
    }

    const summarize = (rows: Record<string, number>[]) => Object.fromEntries(Object.keys(rows[0]).map(key => [key, distribution(rows.map(row => row[key]))]))
    console.log(JSON.stringify({rounds, versions, platform: process.platform, architecture: process.arch, units: 'ms', scene, mesh,
      cold: Object.fromEntries(runtimes.map(runtime => [runtime, summarize(cold[runtime])])),
      hot: Object.fromEntries(runtimes.map(runtime => [runtime, {
        ...summarize(warm[runtime].map(row => row.ms)),
        reuseVerified: warm[runtime].every(row => row.reuseVerified === true),
        sampleBytes: {preview: warm[runtime][0].previewBytes, png: warm[runtime][0].pngBytes, glb: warm[runtime][0].glbBytes},
      }])),
    }, null, 2))
  } finally {
    const resolved = realpathSync(directory)
    assert.ok(dirname(resolved) === temporary && resolved === directory, 'expected the benchmark-owned temporary directory')
    rmSync(resolved, {recursive: true, force: true})
  }
}

const args = process.argv.slice(2)
if (args[0] === '--hot-child') {
  if (args.length !== 2) throw Error('Expected an internal benchmark directory')
  console.log(JSON.stringify(await hot(args[1])))
} else {
  const rounds = args.length ? Number(args[0]) : 5
  if (args.length > 1 || !Number.isSafeInteger(rounds) || rounds < 1 || rounds > 40) throw Error('Usage: rtk bun tools/perf/agent-028.ts [rounds 1–40]')
  benchmark(rounds)
}
