import {afterAll, expect, test} from 'bun:test'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {gunzipSync, inflateSync} from 'node:zlib'
import {createOrbcraftAgent, type AgentResult} from '../../src/agent'

const scratch = resolve(import.meta.dir, '../../scratchpad/agent-media-check')
mkdirSync(scratch, {recursive: true})
const directory = mkdtempSync(join(scratch, 'integration-'))
afterAll(() => rmSync(directory, {recursive: true, force: true}))

const scene = {segments: 24, width: 64, height: 48, fps: 4, seconds: 1}
const newAgent = () => createOrbcraftAgent({directory})
const ffmpeg = spawnSync('ffmpeg', ['-version']).status === 0
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function checked(result: AgentResult) {
  if (!result.ok) throw Error(`${result.code} at revision ${result.rev}: ${result.message}`)
  return result
}

function assets(result: AgentResult, formats: string[]) {
  const reply = checked(result)
  const folder = reply.folder as string
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'))
  expect(reply.manifest).toBe(join(folder, 'manifest.json'))
  expect(manifest).toMatchObject({protocol: 1, rev: reply.rev, kind: 'planet'})
  expect(manifest.files.map((file: {format: string}) => file.format)).toEqual(formats)
  expect(manifest.files.map((file: {file: string}) => file.file)).toEqual(reply.files)
  expect(readdirSync(folder).sort()).toEqual(['manifest.json', ...reply.files as string[]].sort())
  return {manifest, files: new Map<string, {meta: typeof manifest.files[number]; bytes: Buffer; path: string}>(
    manifest.files.map((meta: {format: string; file: string}) => {
      const path = join(folder, meta.file), bytes = readFileSync(path)
      expect(bytes.length).toBeGreaterThan(0)
      expect(meta).toMatchObject({bytes: bytes.length, sha256: sha256(bytes)})
      return [meta.format, {meta, bytes, path}]
    }),
  )}
}

function glb(bytes: Buffer) {
  expect(bytes.subarray(0, 4).toString()).toBe('glTF')
  expect(bytes.readUInt32LE(4)).toBe(2)
  expect(bytes.readUInt32LE(8)).toBe(bytes.length)
  expect(bytes.subarray(16, 20).toString()).toBe('JSON')
  return JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
}

function pngSize(bytes: Buffer) {
  expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
}

function rgba(bytes: Buffer) {
  const [width, height] = pngSize(bytes)
  const stride = width*4 + 1
  const rows = inflateSync(bytes.subarray(41, 41 + bytes.readUInt32BE(33)))
  expect(rows.length).toBe(height*stride)
  for (let row = 0; row < height; row++) {
    const start = row*stride
    if (rows[start] !== 1) throw Error('Expected the storyboard PNG Sub filter at row ' + row)
    for (let index = start + 5; index < start + stride; index++) rows[index] += rows[index-4]
  }
  return (x: number, y: number) => rows.subarray(y*stride + 1 + x*4, y*stride + 4 + x*4)
}

function imageOf(result: AgentResult) {
  const image = checked(result).image as {mimeType: string; data: string}
  expect(image.mimeType).toBe('image/png')
  return Buffer.from(image.data, 'base64')
}

test('discovers and starts all seven presets with replayable settings and camera overrides', async () => {
  const agent = newAgent()
  const {spec} = checked(await agent.call('inspect', {topic: 'presets'}))
  const expected = {
    orbit: {palette: 'archipelago', camera: 'turntable', out: ['mp4', 'storyboard']},
    portrait: {palette: 'ice', camera: 'turntable', out: ['mp4', 'png']},
    flyby: {palette: 'archipelago', camera: 'path', out: ['mp4', 'animated']},
    loop: {palette: 'basalt', camera: 'turntable', out: ['webm', 'animated']},
    prop: {palette: 'archipelago', camera: 'turntable', out: ['unity', 'unreal']},
    studio: {palette: 'archipelago', camera: 'turntable', out: ['pbr', 'albedo', 'normal', 'orm', 'height']},
    print: {palette: 'archipelago', camera: 'turntable', out: ['print']},
  }
  const presets = (spec as {presets: object}).presets
  expect(Object.keys(presets).sort()).toEqual(Object.keys(expected).sort())
  for (const [preset, {camera, out, palette}] of Object.entries(expected)) {
    expect(presets).toHaveProperty(preset, expect.objectContaining({example: {op: 'eval', preset}, out}))
    const start = checked(await agent.call('eval', {preset, scene}))
    expect(start).toMatchObject({kind: 'planet', summary: {data: 'illustrative', frames: 4, segments: 24}})
    expect(await agent.call('inspect', {topic: 'timeline'})).toMatchObject({timeline: {camera, frames: 4}})
    const read = checked(await agent.call('inspect', {topic: 'scene'})).scene
    expect(read).toMatchObject({...scene, palette, ...(preset === 'print' && {exaggeration: 30})})
    const replay = newAgent()
    checked(await replay.call('eval', {scene: read}))
    expect(checked(await replay.call('inspect', {topic: 'scene'})).scene).toEqual(read)
  }
  const path = [{at: 0, longitude: 0, latitude: 0, fill: .2}, {at: 1, longitude: 90, latitude: 10, fill: .8}]
  checked(await agent.call('eval', {preset: 'orbit', scene: {...scene, path}}))
  expect(await agent.call('inspect', {topic: 'timeline'})).toMatchObject({timeline: {camera: 'path', samples: [
    {frame: 0, longitude: 0}, {frame: 1}, {frame: 2}, {frame: 3, longitude: 90},
  ]}})
  checked(await agent.call('eval', {preset: 'flyby', scene: {...scene, turns: 2}}))
  const previous = await agent.call('inspect', {topic: 'scene'})
  expect(previous).toMatchObject({scene: {turns: 2}})
  expect(previous).not.toHaveProperty('scene.path')
  for (const conflict of [{path, turns: 2}, {path, camera: 'turntable'}, {turns: 2, camera: 'path'}]) {
    expect(await agent.call('eval', {preset: 'flyby', scene: {...scene, ...conflict}}))
      .toMatchObject({ok: false, code: 'invalid_input', rev: previous.rev})
  }
  expect(await agent.call('inspect', {topic: 'scene'})).toEqual(previous)
})

test('timeline, numbered previews and storyboard export agree on one flyby', async () => {
  const agent = newAgent()
  const start = checked(await agent.call('eval', {preset: 'flyby', scene, preview: 'storyboard'}))
  const timeline = checked(await agent.call('inspect', {topic: 'timeline', base: start.rev})).timeline
  expect(timeline).toMatchObject({camera: 'path', frames: 4, fps: 4, seconds: 1, width: 64, height: 48,
    samples: [
      {frame: 0, timeSeconds: 0, longitude: -52, latitude: -28, fill: .3},
      {frame: 1, timeSeconds: .25}, {frame: 2, timeSeconds: .5},
      {frame: 3, timeSeconds: .75, longitude: 179, latitude: 45, fill: .68},
    ]})
  expect(start.timeline).toEqual(timeline)
  const first = await agent.call('inspect', {preview: 'single', frame: 0})
  const last = await agent.call('inspect', {preview: 'single', frame: 3})
  const selected = await agent.call('inspect', {topic: 'timeline', frame: 3})
  expect(checked(last).timeline).toEqual(checked(selected).timeline)
  expect(selected).toMatchObject({rev: start.rev, timeline: {samples: [{frame: 3, longitude: 179}]}})
  const firstPng = imageOf(first), lastPng = imageOf(last)
  expect(pngSize(firstPng)).toEqual([256, 192])
  expect(sha256(firstPng)).not.toBe(sha256(lastPng))
  const {files} = assets(await agent.call('export', {name: 'flyby', out: ['storyboard', 'animated']}), ['storyboard', 'animated'])
  const board = files.get('storyboard')!
  expect(board.meta).toMatchObject(timeline as object)
  expect(board.bytes).toEqual(imageOf(start))
  expect(board.bytes).toEqual(imageOf(await agent.call('inspect', {preview: 'storyboard'})))
  const [width, height] = pngSize(board.bytes)
  expect(width).toBeLessThanOrEqual(600)
  expect(height).toBeLessThanOrEqual(520)
  // Four landscape frames occupy a two-by-two grid. Match the first and last
  // cells to independently requested numbered previews at normalized positions.
  const tileWidth = (width-4)/2, tileHeight = (height-4)/2
  const boardPixel = rgba(board.bytes)
  const previews = [rgba(firstPng), rgba(lastPng)]
  for (const [index, pixel] of previews.entries()) {
    const offsetX = index*(tileWidth+4), offsetY = index*(tileHeight+4)
    let same = 0, opposite = 0
    for (let row = 1; row < 24; row++) for (let col = 1; col < 32; col++) {
      const actual = boardPixel(offsetX + Math.floor(col*tileWidth/32), offsetY + Math.floor(row*tileHeight/24))
      const expected = pixel(col*8, row*8), other = previews[1-index](col*8, row*8)
      for (let channel = 0; channel < 3; channel++) {
        same += Math.abs(actual[channel] - expected[channel])
        opposite += Math.abs(actual[channel] - other[channel])
      }
    }
    expect(same/(23*31*3)).toBeLessThan(12)
    expect(same).toBeLessThan(opposite)
  }
  const animated = files.get('animated')!
  const model = glb(animated.bytes), clip = model.animations[0]
  expect(animated.meta).toMatchObject({motion: 'path', frames: 4, durationS: .75, closed: false})
  expect(clip.channels.map((channel: {target: {path: string}}) => channel.target.path)).toEqual(['rotation', 'scale'])
  expect(model.accessors[clip.samplers[0].input]).toMatchObject({min: [0], max: [.75]})
  expect(model.cameras[0]).toMatchObject({type: 'orthographic', orthographic: {xmag: 4/3, ymag: 1}})
  for (const args of [{preview: 'single', frame: 4}, {preview: 'storyboard', frame: 1}, {topic: 'model', frame: 0}]) {
    expect(await agent.call('inspect', args)).toMatchObject({ok: false, code: 'invalid_input', rev: start.rev})
  }
})

test('prop exports one UE GLB, a Unity native package, PBR and scaled print from the inspected mesh', async () => {
  const agent = newAgent()
  checked(await agent.call('eval', {preset: 'prop', scene}))
  const before = checked(await agent.call('inspect', {topic: 'model'}))
  const source = before.model as {longestM: number; faces: number; stlBytes: number}
  expect(source).toMatchObject({sourceUnit: 'm', vertices: 266, faces: 528, stlBytes: 26484})
  expect(source.longestM).toBeGreaterThan(6_000_000)
  const options = {diameterM: 1.5, sizeMm: 80}
  const out = ['unreal', 'unity', 'pbr', 'albedo', 'normal', 'orm', 'print']
  const {manifest, files} = assets(await agent.call('export', {name: 'prop', out, options}), out)
  expect(manifest.options).toEqual(options)
  expect(manifest.scene).toEqual(checked(await agent.call('inspect', {topic: 'scene'})).scene)
  expect(await agent.call('inspect', {topic: 'model'})).toEqual(before)
  const ue = files.get('unreal')!, ueModel = glb(ue.bytes)
  expect(ue.meta).toMatchObject({diameterM: 1.5, sourceLongestM: source.longestM,
    unreal: {expectedDiameterCm: 150, verified: false}, mesh: {triangles: source.faces, lods: 1}})
  expect(ueModel.meshes).toHaveLength(1)
  expect(ueModel.materials).toHaveLength(1)
  expect(ueModel.images).toHaveLength(3)
  const position = ueModel.accessors[ueModel.meshes[0].primitives[0].attributes.POSITION]
  expect(Math.max(...position.max.map((value: number, axis: number) => value - position.min[axis]))).toBeCloseTo(1.5, 6)
  const unity = files.get('unity')!
  expect(unity.meta).toMatchObject({engine: 'unity', assetCount: 6, diameterM: 1.5, triangles: source.faces})
  expect(Math.max(...unity.meta.dimensionsM)).toBeCloseTo(1.5, 6)
  const archive = gunzipSync(unity.bytes)
  expect(archive.includes(Buffer.from(unity.meta.prefab))).toBe(true)
  expect(archive.includes(Buffer.from('Planet.asset'))).toBe(true)
  expect(archive.includes(Buffer.from('MeshFilter:'))).toBe(true)
  const pbr = files.get('pbr')!, pbrModel = glb(pbr.bytes)
  expect(pbr.meta).toMatchObject({lods: [{segments: 24}, {segments: 12}], lodExtension: 'MSFT_lod'})
  expect(pbrModel.extensionsUsed).toContain('MSFT_lod')
  for (const [index, format] of ['albedo', 'normal', 'orm'].entries()) {
    const texture = files.get(format)!
    expect(pngSize(texture.bytes)).toEqual([25, 13])
    const embedded = pbrModel.bufferViews[pbrModel.images[index].bufferView]
    const bin = 28 + pbr.bytes.readUInt32LE(12)
    expect(pbr.bytes.subarray(bin + embedded.byteOffset, bin + embedded.byteOffset + embedded.byteLength)).toEqual(texture.bytes)
  }
  const print = files.get('print')!
  expect(print.meta).toMatchObject({unit: 'mm', sizeMm: 80, triangles: source.faces, bytes: source.stlBytes})
  expect(print.bytes.readUInt32LE(80)).toBe(source.faces)
  const mins = [Infinity, Infinity, Infinity], maxes = [-Infinity, -Infinity, -Infinity]
  for (let face = 0; face < source.faces; face++) {
    for (let vertex = 0; vertex < 3; vertex++) for (let axis = 0; axis < 3; axis++) {
      const coordinate = print.bytes.readFloatLE(96 + 50*face + 12*vertex + 4*axis)
      mins[axis] = Math.min(mins[axis], coordinate)
      maxes[axis] = Math.max(maxes[axis], coordinate)
    }
  }
  expect(Math.max(...maxes.map((value, axis) => value - mins[axis]))).toBeCloseTo(80, 4)
})

test('cross-scene inspection and rejected media options preserve scene, undo and disk state', async () => {
  const agent = newAgent()
  const planet = checked(await agent.call('eval', {preset: 'prop', scene, preview: 'single'}))
  checked(await agent.call('tx', {action: 'checkpoint', tag: 'prop'}))
  const original = assets(await agent.call('export', {name: 'original', out: ['unreal']}), ['unreal'])
  const map = checked(await agent.call('eval', {kind: 'map', scene: {projection: 'equal-earth'}}))
  const before = await agent.call('inspect', {topic: 'scene'})
  const folders = readdirSync(directory)
  for (const args of [{topic: 'timeline'}, {topic: 'model'}, {preview: 'storyboard'}, {preview: 'single', frame: 0}]) {
    expect(await agent.call('inspect', args)).toMatchObject({ok: false, code: 'invalid_input', rev: map.rev})
  }
  expect(await agent.call('export', {name: 'map-media', out: ['unreal']}))
    .toMatchObject({ok: false, code: 'invalid_input', rev: map.rev})
  for (const [out, options] of [
    [['png'], {diameterM: 2}], [['print'], {sizeMm: 2001}], [['unreal'], {diameterM: .001}],
    [['webm'], {encoder: 'libx264'}], [['mp4'], {threads: 1.5}], [['png'], {quality: 60}],
  ] as const) {
    expect(await agent.call('eval', {preset: 'prop', scene, preview: 'single', name: 'invalid-option', out, options}))
      .toMatchObject({ok: false, code: 'invalid_input', rev: map.rev})
  }
  expect(await agent.call('eval', {preset: 'prop', scene, name: 'original', out: ['unreal']}))
    .toMatchObject({ok: false, code: 'output_exists', rev: map.rev})
  expect(await agent.call('inspect', {topic: 'scene'})).toEqual(before)
  expect(readdirSync(directory)).toEqual(folders)
  const existing = original.files.get('unreal')!
  expect(sha256(readFileSync(existing.path))).toBe(existing.meta.sha256)
  expect(await agent.call('tx', {action: 'undo'})).toMatchObject({
    ok: true, kind: 'planet', rev: map.rev + 1, stalePreview: planet.rev, staleExport: planet.rev,
  })
  checked(await agent.call('eval', {kind: 'hex', scene: {start: [0, 0]}}))
  expect(await agent.call('inspect', {topic: 'model'})).toMatchObject({ok: false, code: 'invalid_input'})
  expect(await agent.call('tx', {action: 'restore', tag: 'prop'})).toMatchObject({ok: true, kind: 'planet'})
  expect(checked(await agent.call('inspect', {topic: 'scene'})).scene).toEqual(original.manifest.scene)
})

const runBatch = (input: string, env = process.env) => spawnSync(process.execPath, [
  '-e', "import {runAgentCli} from './src/agent/cli'; process.exitCode = await runAgentCli(['batch', '-', '--dir', process.argv[1]])",
  '--', directory,
], {cwd: resolve(import.meta.dir, '../..'), input, encoding: 'utf8', env, timeout: 20_000})

test('a late encoder failure rolls back earlier files and keeps the last scene active', () => {
  // Keep native loader and system settings while deliberately hiding FFmpeg in the child only.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toLowerCase() !== 'path'))
  env.PATH = directory
  const request = [
    {op: 'eval', preset: 'prop', scene},
    {op: 'eval', base: 1, preset: 'flyby', scene, preview: 'storyboard', name: 'partial', out: ['png', 'mp4']},
    {op: 'inspect', topic: 'scene'},
    {op: 'tx', action: 'undo'},
  ]
  const folders = readdirSync(directory)
  const reply = runBatch(request.map(item => JSON.stringify(item)).join('\n'), env)
  expect(reply.stderr).toBe('')
  expect(reply.status).toBe(1)
  expect(reply.stdout.trim().split('\n').map(line => JSON.parse(line))).toMatchObject([
    {ok: true, rev: 1}, {ok: false, rev: 1, code: 'encoder_unavailable'},
    {ok: true, rev: 1, scene: {seed: 31, turns: 1}}, {ok: false, rev: 1, code: 'no_undo'},
  ])
  expect(readdirSync(directory)).toEqual(folders)
})

test.skipIf(!ffmpeg)('source batch example encodes and decodes aligned MP4 and WebM frames', () => {
  const input = readFileSync(resolve(import.meta.dir, '../../docs/examples/agent-studio.jsonl'), 'utf8')
  const batch = runBatch(input)
  const replies = batch.stdout.trim().split('\n').map(line => JSON.parse(line))
  expect(replies.map(checked).map(reply => reply.rev)).toEqual([1, 1, 1, 2, 2, 2])
  expect(batch.status).toBe(0)
  const clip = assets(replies[2], ['mp4', 'webm', 'storyboard', 'animated'])
  expect(clip.files.get('animated')!.meta).toMatchObject({motion: 'path', frames: 8, durationS: .875})
  assets(replies[5], ['unreal', 'unity', 'pbr', 'print'])
  const frames = 8, width = 320, height = 180, stride = width*height*3
  const decoded = []
  for (const [format, encoder, codec] of [['mp4', 'libx264', 'h264'], ['webm', 'libvpx-vp9', 'vp9']]) {
    const file = clip.files.get(format)!
    expect(file.meta).toMatchObject({encoder, fps: 8, duration: 1, frames, width, height, requestedThreads: 1})
    const readback = spawnSync('ffmpeg', [
      '-nostdin', '-i', file.path, '-map', '0:v:0', '-pix_fmt', 'rgb24', '-threads', '1', '-f', 'rawvideo', '-',
    ], {maxBuffer: 2*1024*1024, timeout: 10_000})
    expect(readback.status).toBe(0)
    expect(readback.stderr.toString()).toMatch(new RegExp('Video: ' + codec + '\\b'))
    expect(readback.stdout.length).toBe(frames*stride)
    const hashes = Array.from({length: frames}, (_, index) => sha256(readback.stdout.subarray(index*stride, (index+1)*stride)))
    expect(new Set(hashes).size).toBe(frames)
    decoded.push(readback.stdout)
  }
  // A large timing or image alignment error would dominate ordinary codec quantization.
  const [mp4, webm] = decoded
  for (let frame = 0; frame < frames; frame++) {
    let error = 0, shiftedError = 0
    const start = frame*stride, shifted = ((frame + 1)%frames)*stride
    for (let i = 0; i < stride; i++) {
      error += Math.abs(mp4[start+i] - webm[start+i])
      shiftedError += Math.abs(mp4[start+i] - webm[shifted+i])
    }
    expect(error/stride).toBeLessThan(8)
    expect(error).toBeLessThan(shiftedError)
  }
}, 25_000)
