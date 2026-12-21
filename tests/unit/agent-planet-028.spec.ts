import {afterAll, expect, test} from 'bun:test'
import {existsSync, mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname, join, resolve} from 'node:path'
import {spawnSync} from 'node:child_process'
import {preparePlanet} from '../../src/agent/planet'
import {AgentFault, type PreparedScene} from '../../src/agent/contracts'

const dir = mkdtempSync(join(tmpdir(), 'orbcraft-agent-planet-'))
afterAll(() => rmSync(dir, {recursive: true, force: true}))

const pngSize = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect([...bytes.subarray(1, 4)]).toEqual([80, 78, 71])
  return [view.getUint32(16), view.getUint32(20)]
}
const geometry = (p: PreparedScene) => (p.cache as {production: {mesh: {positions: Float32Array}, elevations: Float64Array}}).production
const fault = (fn: () => unknown, pattern: RegExp) => {
  try { fn() } catch (error) {
    expect(error).toBeInstanceOf(AgentFault)
    expect((error as AgentFault).code).toBe('invalid_input')
    expect((error as Error).message).toMatch(pattern)
    return
  }
  throw Error('Expected a fault for ' + pattern)
}

const first = await preparePlanet({seed: 31, palette: 'ice', profile:'realtime'})

test('offline defaults retain the finest planet grid and explicit sizes win',async()=>{
  const fine=await preparePlanet({seed:31})
  expect(fine.scene).toMatchObject({profile:'offline',segments:768,width:2048,height:2048})
  expect(fine.probe([31,12.4]).stepDeg).toBe(360/768)
  const custom=await preparePlanet({profile:'offline',segments:24,width:128,height:64})
  expect(custom.summary).toMatchObject({profile:'offline',segments:24,width:128,height:64})
  fault(()=>preparePlanet({profile:'unknown'}),/profile/)
})

test('offline SVG keeps every grid line even at a small output size',async()=>{
  const settings={segments:128,width:64,height:64}
  const fine=await preparePlanet(settings)
  const fast=await preparePlanet({...settings,profile:'realtime'})
  expect(await fine.write('svg',join(dir,'offline.svg'))).toMatchObject({lod:{step:1},degraded:[],maxBytes:Number.MAX_SAFE_INTEGER})
  expect(await fast.write('svg',join(dir,'fast.svg'))).toMatchObject({maxBytes:8e6})
})

test('fast defaults, complete scene and a short summary', () => {
  expect(first.kind).toBe('planet')
  expect(first.scene).toMatchObject({seed: 31, palette: 'ice', segments: 64, width: 512, height: 512})
  expect(JSON.parse(JSON.stringify(first.scene))).toEqual(first.scene)
  expect(first.summary).toEqual({profile:'realtime',data: 'illustrative', source: 'value-noise', topology: 'canonical', valid: true,
    vertices: 2+64*31, faces: 2*64*31, missingSamples: 0, extentM: expect.any(Number),
    segments: 64, width: 512, height: 512, frames: 240, reused: false})
  expect(Object.keys(first.files).sort()).toEqual(['albedo','animated','apng','gif','glb','height','mp4','normal','obj','orm','pbr','png','print','quad','stl','storyboard','svg','unity','unreal','webm'])
  // The returned scene replays without the agent defaults.
  expect(JSON.stringify(first.scene)).not.toContain('Float')
})

test('camera-only changes reuse the immutable mesh and its inspection', async () => {
  const moved = await preparePlanet({...first.scene, longitude: 75, latitude: -10, fill: .6, width: 320, height: 200, turns: 2}, first)
  expect(moved.summary.reused).toBe(true)
  expect(moved.cache).toBe(first.cache)
  expect(geometry(moved).mesh.positions).toBe(geometry(first).mesh.positions)
  expect(moved.summary).toMatchObject({width: 320, height: 200, vertices: first.summary.vertices})
  expect(moved.scene).toMatchObject({longitude: 75, latitude: -10, width: 320})
  // The previous evaluation keeps its own settings.
  expect(first.scene.longitude).toBe(20)
})

test('geometry fields, other kinds and foreign caches rebuild', async () => {
  for (const patch of [{seed: 32}, {palette: 'basalt'}, {segments: 32}, {seaLevelM: 100},
    {edits: [{longitude: 10, latitude: 5, radiusM: 400000, strengthM: 900, mode: 'raise'}]}]) {
    const next = await preparePlanet({...first.scene, ...patch}, first)
    expect(next.summary.reused).toBe(false)
    expect(next.cache).not.toBe(first.cache)
  }
  const map = {...first, kind: 'map'} as PreparedScene
  expect((await preparePlanet(first.scene, map)).summary.reused).toBe(false)
  const forged = {...first, cache: {...first.cache as object}} as PreparedScene
  expect((await preparePlanet(first.scene, forged)).summary.reused).toBe(false)
})

test('strict fields and plugins', () => {
  fault(() => preparePlanet({seed: 1, colour: 'red'}), /Unknown planet scene field colour/)
  fault(() => preparePlanet([] as never), /Expected an object/)
  fault(() => preparePlanet({palette: 'neon'}), /Unknown material: neon/)
  fault(() => preparePlanet({source: 'srtm'}), /Unknown source: srtm/)
  fault(() => preparePlanet({camera: 'drone'}), /Unknown camera: drone/)
  fault(() => preparePlanet({segments: 63}), /even/)
  fault(() => preparePlanet({width: 9000}), /Invalid width/)
  fault(() => preparePlanet({edits: [{longitude: 0, latitude: 0, radiusM: 1, strengthM: 1, mode: 'raise', note: 'x'}]}), /edits\[0\] field note/)
  fault(() => preparePlanet({edits: [{longitude: 0, latitude: 0, radiusM: 1, strengthM: 1, mode: 'raise', targetM: 5}]}), /targetM only applies/)
  const path = [{at: 0, longitude: 0, latitude: 0, fill: .5}, {at: 1, longitude: 90, latitude: 10, fill: .7}]
  fault(() => preparePlanet({path, camera: 'turntable'}), /path is unused/)
  fault(() => preparePlanet({camera: 'path'}), /needs path/)
  fault(() => preparePlanet({path, turns: 2}), /turns is unused/)
  fault(() => preparePlanet({path: [{...path[0], zoom: 2}, path[1]]}), /path\[0\] field zoom/)
  expect(preparePlanet({path, segments: 16, width: 64, height: 64, fps: 2, seconds: 1})).toMatchObject({kind: 'planet'})
})

test('probe reads the nearest grid node with its spacing', () => {
  const p = geometry(first)
  const at = first.probe([31, 12.4])
  // 64 segments: 5.625° step. 12.4°N is nearest row 14 (11.25°N); 31°E nearest column 38 (33.75°E).
  expect(at.node).toEqual({longitude: 33.75, latitude: 11.25, row: 14, column: 38, vertex: 1+13*64+38})
  expect(at.elevationM).toBe(p.elevations[1+13*64+38])
  expect(at.aboveSeaM).toBe(at.elevationM)
  expect(at.stepDeg).toBe(5.625)
  const step = at.stepM as {meridian: number, parallel: number}
  expect(step.meridian).toBeCloseTo(5.625*Math.PI/180*3200000, 3)
  expect(step.parallel).toBeCloseTo(step.meridian*Math.cos(11.25*Math.PI/180), 3)
  expect(at.distanceM as number).toBeGreaterThan(0)
  expect(at.distanceM as number).toBeLessThan(step.meridian)
  // Longitude wraps; the pole is one node.
  expect(first.probe([391, 12.4]).node).toEqual(at.node)
  expect(first.probe([-179.9, 0]).node).toMatchObject({longitude: -180, column: 0})
  expect(first.probe([123, 89.9]).node).toMatchObject({latitude: 90, row: 0, column: null, vertex: 0})
  expect(() => first.probe([0, 91])).toThrow(AgentFault)
  expect(() => first.probe([NaN, 0] as never)).toThrow(AgentFault)
})

test('previews are 256-scale PNG on the same mesh', async () => {
  const single = await first.preview('single'), sheet = await first.preview('quad')
  expect(single.mimeType).toBe('image/png')
  expect(pngSize(Buffer.from(single.data, 'base64'))).toEqual([256, 256])
  expect(pngSize(Buffer.from(sheet.data, 'base64'))).toEqual([256, 256])
  const wide = await preparePlanet({...first.scene, width: 640, height: 360}, first)
  expect(pngSize(Buffer.from((await wide.preview('single')).data, 'base64'))).toEqual([256, 144])
  await expect(first.preview('grid' as never)).rejects.toThrow(AgentFault)
})

test('exports write the requested files at host paths and never overwrite', async () => {
  const small = await preparePlanet({seed: 31, segments: 16, width: 64, height: 48, fps: 4, seconds: .5})
  const out: Record<string, Record<string, unknown>> = {}
  for (const format of ['png','svg','quad','glb','obj','stl','height']) {
    const path = join(dir, small.files[format])
    out[format] = (await small.write(format, path)) as Record<string, unknown>
    expect(out[format]).toMatchObject({format, file: small.files[format], bytes: readFileSync(path).length})
  }
  const svg = readFileSync(join(dir,'planet.svg'),'utf8')
  expect(svg).toContain('<svg')
  expect(svg).toContain('id="terrain"')
  expect(svg).not.toContain('<image')
  expect(pngSize(readFileSync(join(dir, 'planet.png')))).toEqual([64, 48])
  expect(pngSize(readFileSync(join(dir, 'quad.png')))).toEqual([48, 48])
  expect(readFileSync(join(dir, 'planet.glb')).readUInt32LE(0)).toBe(0x46546c67)
  expect(readFileSync(join(dir, 'planet.obj'), 'utf8')).toStartWith('# Orbcraft')
  expect(readFileSync(join(dir, 'planet.stl')).readUInt32LE(80)).toBe(2*16*7)
  expect(out.height).toMatchObject({width: 17, height: 9, noData: 0})
  expect(pngSize(readFileSync(join(dir, 'height.png')))).toEqual([17, 9])
  await expect(small.write('png', join(dir, 'planet.png'))).rejects.toThrow()
  await expect(small.write('unknown', join(dir, 'x.unknown'))).rejects.toBeInstanceOf(AgentFault)
  if (spawnSync('ffmpeg', ['-version']).status === 0) {
    expect(await small.write('mp4', join(dir, 'planet.mp4'))).toMatchObject({format: 'mp4', encoder: 'libx264', frames: 2})
    expect(readFileSync(join(dir, 'planet.mp4')).subarray(4, 8).toString()).toBe('ftyp')
  }
})

test('the backend statically loads no barrel, UI, GPU or encoder module', () => {
  const seen = new Set<string>(), queue = [resolve(import.meta.dir, '../../src/agent/planet.ts')]
  while (queue.length) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const text = readFileSync(file, 'utf8')
    for (const [, spec] of text.matchAll(/^(?:import|export)\s+(?!type\b)[^'"]*?from\s+'([^']+)'/gm)) {
      if (!spec.startsWith('.')) {
        expect(spec).toMatch(/^node:/)
        continue
      }
      const base = resolve(dirname(file), spec)
      const target = [base + '.ts', base + '.tsx', join(base, 'index.ts'), base].find(existsSync)!
      queue.push(target)
    }
  }
  const files = [...seen].map(f => f.replaceAll('\\', '/').replace(/^.*\/src\//, ''))
  for (const file of files) expect(file).not.toMatch(/^(react|three|gpu|view|production\/(index|node|encoders|wgpu|webgpu|webcodecs|gpu|cuda|frames))/)
  expect(files).toContain('production/kernel.ts')
  expect(files).not.toContain('production/render.ts')
  expect(files).not.toContain('production/png.ts')
})
