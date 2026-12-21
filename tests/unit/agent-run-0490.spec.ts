import {afterAll, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createOrbcraftAgent} from '../../src/agent'
import {runAgentCli} from '../../src/agent/cli'
import {agentSpec, agentTools} from '../../src/agent/spec'
import {runFormats, runOptions} from '../../src/production/runRecipe'

const root = mkdtempSync(join(tmpdir(), 'oc-agent-run-'))
afterAll(() => rmSync(root, {recursive: true, force: true}))

test('built-in animations match direct export and are reused only with matching camera samples', async()=>{
  const agent=createOrbcraftAgent({directory:root})
  const out=['gif','apng']
  const scene={width:128,height:128,segments:32,seconds:1,fps:4}
  const direct=await agent.call('eval',{scene,name:'animations',out})
  if(!direct.ok) throw Error(direct.message)
  const produce=async(name:string)=>{
    const result=await agent.call('run',{recipe:{format:'orbcraft-run/1',name,outputs:out.map(format=>({format}))}})
    if (!result.ok) throw Error(result.message)
    return (result.variants as {outputs:{id:string;reused:string}[]}[])[0].outputs
  }
  await produce('clip1')
  for (const format of out) {
    expect(readFileSync(join(root,'clip1','main',format+'.'+format)))
      .toEqual(readFileSync(join(root,'animations','planet.'+format)))
  }
  expect((await produce('clip2')).map(o=>o.reused)).toEqual(['all','all'])
  expect(await agent.call('eval',{patch:{longitude:90}})).toMatchObject({ok:true})
  for(const output of await produce('clip3')) expect(output.reused).not.toBe('all')
})

const run = (name: string) => ({format: 'orbcraft-run/1', name, variants: [{id: 'one', patch: {}}, {id: 'two', patch: {palette: 'ice'}}],
  outputs: [{format: 'png'}, {format: 'frames', ffmpeg: 'never'}, {format: 'map-svg', widthMm: 105, heightMm: 74, reliefDpi: false}]})

test('a session run uses the current planet, then reuses its last run after an edit', async () => {
  const agent = createOrbcraftAgent({directory: root})
  const missing = await agent.call('run', {recipe: run('none')})
  expect(missing).toMatchObject({ok: false, code: 'no_scene'})
  const start = await agent.call('eval', {scene: {segments: 32, seed: 4, width: 64, height: 48, fps: 4, camera: 'rig',
    rig: {start: {longitude: 0, latitude: 0, fill: .7}, segments: [{kind: 'orbit', seconds: 1, degrees: 30}, {kind: 'fly-to', seconds: 1, longitude: 90, latitude: 20}]}}})
  expect(start.ok).toBe(true)
  const first = await agent.call('run', {recipe: run('first')})
  if (!first.ok) throw Error(first.message as string)
  expect(first).toMatchObject({kind: 'run', folder: join(root, 'first'), manifest: join(root, 'first', 'run.json')})
  expect((first.variants as {outputs: {id: string; units?: {rendered: number; reused: number}}[]}[])[0].outputs.find(o => o.id === 'frames')!.units).toEqual({rendered: 8, reused: 0})
  // Patch the second rig segment: the session's last run is reused by default.
  const edited = await agent.call('eval', {patch: {rig: {start: {longitude: 0, latitude: 0, fill: .7}, segments: [{kind: 'orbit', seconds: 1, degrees: 30}, {kind: 'fly-to', seconds: 1, longitude: 120, latitude: 20}]}}})
  expect(edited.ok).toBe(true)
  const second = await agent.call('run', {recipe: run('second')})
  if (!second.ok) throw Error(second.message as string)
  const frames = (second.variants as {outputs: {id: string; reused: string; units?: {rendered: number; reused: number}}[]}[]).map(v => v.outputs.find(o => o.id === 'frames')!)
  for (const f of frames) {
    expect(f.reused).toBe('partial')
    expect(f.units!.reused).toBeGreaterThanOrEqual(4)
  }
  const map = (second.variants as {outputs: {id: string; reused: string}[]}[])[0].outputs.find(o => o.id === 'map-svg')!
  expect(map.reused).toBe('all')
  const manifest = JSON.parse(readFileSync(join(root, 'second', 'run.json'), 'utf8'))
  expect(manifest.outputHash).toBe(second.outputHash)
  expect(manifest.variants[0].scene.rig.segments[1].longitude).toBe(120)
  // reuse:false renders everything and still reproduces the same files.
  const fresh = await agent.call('run', {recipe: run('third'), reuse: false})
  if (!fresh.ok) throw Error(fresh.message)
  expect(fresh.outputHash).toBe(second.outputHash)
  expect((await agent.call('run', {recipe: run('third')}))).toMatchObject({ok: false, code: 'output_exists'})
  expect((await agent.call('run', {recipe: {...run('x'), outputs: [{format: 'png', dpi: 2}]}}))).toMatchObject({ok: false, code: 'invalid_input'})
  expect((await agent.call('run', {recipe: run('y'), reuse: 3}))).toMatchObject({ok: false, code: 'invalid_input'})
})

test('spec, tools and CLI describe and run the same recipe', async () => {
  expect(agentSpec().operations).toEqual(['eval', 'inspect', 'tx', 'export', 'run'])
  const topic = agentSpec('run') as {outputs: string[]; formats: Record<string, string[]>}
  expect(topic.outputs).toEqual([...runFormats])
  for (const f of runFormats) expect(topic.formats[f]).toEqual(Object.keys(runOptions[f]))
  expect(agentTools.map(t => t.name)).toContain('orbcraft_run')
  const file = join(root, 'cli.json')
  writeFileSync(file, JSON.stringify({format: 'orbcraft-run/1', scene: {segments: 24, width: 48, height: 32}, outputs: [{format: 'png'}, {format: 'glb'}]}))
  const lines: string[] = []
  const write = process.stdout.write
  process.stdout.write = ((chunk: string) => { lines.push(String(chunk)); return true }) as typeof process.stdout.write
  let code: number
  try {
    code = await runAgentCli(['run', file, '--dir', root, '--name', 'cli-a'])
    await runAgentCli(['run', file, '--dir', root, '--name', 'cli-b', '--reuse', 'cli-a'])
    await runAgentCli(['eval', file, '--name', 'nope'])
  } finally { process.stdout.write = write }
  expect(code!).toBe(0)
  const [a, b, bad] = lines.join('').trim().split('\n').map(line => JSON.parse(line))
  expect(a).toMatchObject({ok: true, kind: 'run', folder: join(root, 'cli-a')})
  expect(b.outputHash).toBe(a.outputHash)
  expect(b.totals.reused).toBe(2)
  expect(bad).toMatchObject({ok: false, code: 'invalid_input'})
})
