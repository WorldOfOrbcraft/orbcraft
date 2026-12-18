import {expect, test} from 'bun:test'
import {execFileSync} from 'node:child_process'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {crc32 as nativeCrc, inflateSync} from 'node:zlib'
import {albedo, createRegistry, inspect, prepare, render, builtinPlugins, type Production} from '../../src/production'
import {compose, crc32, cubemap, equirect, gltfPbr, ktx2, lodChain, mipChain, normalMap, ormMap, readGlb, readKtx2,
  sampleGrid, threeMF, unzip, usdz, zip} from '../../src/production/formats'
import {createProducer, expandGrid, png, probeVideoEncoders, renderFrames} from '../../src/production/node'

const small = {width: 96, height: 64, segments: 32, fps: 6, seconds: 1}
const flat = (h = 0) => prepare(small, undefined, {sample: () => h, color: () => 0x336699})

test('one registry serves sources, materials, cameras, checks and presets without library changes', () => {
  const plugins = createRegistry([
    {kind: 'source', id: 'ridge', data: 'illustrative', sampler: () => (_lon, lat) => lat > 0 ? 3000 : 0},
    {kind: 'material', id: 'mono', color: h => h > 0 ? 0xffffff : 0x000000},
    {kind: 'camera', id: 'still', shot: r => ({longitude: r.longitude, latitude: r.latitude, fill: r.fill})},
    {kind: 'check', id: 'tall', check: s => s.extentM > s.settings.radiusM+1e6 ? ['too tall'] : []},
    {kind: 'preset', id: 'tiny', settings: {width: 64, height: 64}},
  ])
  const scene = prepare({...small, source: 'ridge', palette: 'mono', camera: 'still'}, undefined, {plugins})
  expect(scene.sourceId).toBe('ridge')
  expect(scene.data).toBe('illustrative')
  expect([...scene.mesh.colors.slice(0, 3)]).toEqual([255, 255, 255])
  expect(render(scene, 0)).toEqual(render(scene, 5))
  expect(inspect(scene)).toMatchObject({valid: true, issues: []})
  plugins.register({kind: 'check', id: 'never', check: () => ['always fails']})
  expect(inspect(scene)).toMatchObject({valid: false, issues: [{check: 'never', message: 'always fails'}]})
  expect(() => plugins.register({kind: 'material', id: 'mono', color: () => 0})).toThrow('Duplicate')
  expect(() => builtinPlugins.register({kind: 'material', id: 'x', color: () => 0})).toThrow('read-only')
  expect(() => prepare({...small, palette: 'missing'})).toThrow('Unknown material')
  expect(builtinPlugins.list('material').map(m => m.id)).toEqual(['archipelago', 'basalt', 'ice'])
  // A built-in palette through the plugin interface equals the kernel fast path.
  const archipelago = builtinPlugins.require('material', 'archipelago')
  const viaPlugin = prepare(small, undefined, {color: (h, lon, lat) => archipelago.color(h, lon, lat)})
  expect(viaPlugin.mesh.colors).toEqual(prepare(small).mesh.colors)
})

test('normal, ORM, equirect and cube maps read back from the grid', () => {
  const sphere = flat(0)
  const normals = normalMap(sphere)
  for (let i = 0; i < normals.pixels.length; i += 4) {
    expect(Math.abs(normals.pixels[i]-128)).toBeLessThanOrEqual(6)
    expect(Math.abs(normals.pixels[i+1]-128)).toBeLessThanOrEqual(6)
    expect(normals.pixels[i+2]).toBeGreaterThanOrEqual(252)
  }
  // East of a meridian ridge the surface slopes down eastward, so the normal tilts east (red above 128).
  const ridge = prepare({...small, exaggeration: 40}, undefined, {sample: lon => Math.max(0, 20000-Math.abs(lon)*2000)})
  const tilted = normalMap(ridge), row = 8, col = 17 // longitude +11.25, the ridge's eastern foot
  expect(tilted.pixels[4*(row*33+col)]).toBeGreaterThan(140)
  const orm = ormMap(prepare(small))
  expect(orm.width).toBe(33)
  for (let i = 0; i < orm.pixels.length; i += 4) {
    expect(orm.pixels[i]).toBeGreaterThanOrEqual(63)
    expect(orm.pixels[i+2]).toBe(0)
  }
  const color = albedo(sphere)
  const big = equirect(color, 128, 64)
  expect([...big.pixels.slice(0, 4)]).toEqual([0x33, 0x66, 0x99, 255])
  const faces = cubemap(color, 8)
  expect(faces).toHaveLength(6)
  for (const face of faces) expect([...face.pixels.slice(0, 4)]).toEqual([0x33, 0x66, 0x99, 255])
  // +Y is north: sample a pole-coloured map.
  const pole = prepare(small, undefined, {sample: () => 0, color: (_h, _lon, lat) => lat > 60 ? 0xff0000 : 0x0000ff})
  const [px, , , , pz] = cubemap(albedo(pole), 8)
  expect(px.pixels[4*(4*8+4)+2]).toBe(255)
  expect(cubemap(albedo(pole), 8)[2].pixels[4*(4*8+4)]).toBe(255)
  expect(pz.pixels[4*(4*8+4)+2]).toBe(255)
  expect(sampleGrid(color, 180, 0)[0]).toBe(0x33)
  expect(mipChain(big).map(t => t.width)).toEqual([128, 64, 32, 16, 8, 4, 2, 1])
})

test('LOD levels decimate the finest grid exactly', () => {
  const scene = prepare({...small, segments: 96})
  const chain = lodChain(scene, 4)
  expect(chain.map(l => l.settings.segments)).toEqual([96, 48, 24, 12])
  for (const level of chain) expect(inspect(level).valid).toBe(true)
  const n = 96, s = 24, stride = n/s
  const coarse = chain[2]
  // Row 3 column 5 of the 24-segment grid is row 12 column 20 of the 96-segment grid.
  expect(coarse.elevations![1+2*s+5]).toBe(scene.elevations![1+(3*stride-1)*n+5*stride])
  expect(coarse.mesh.colors.slice(3*(1+2*s+5), 3*(1+2*s+5)+3)).toEqual(scene.mesh.colors.slice(3*(1+(3*stride-1)*n+5*stride), 3*(1+(3*stride-1)*n+5*stride)+3))
  expect(lodChain(prepare({...small, segments: 14}), 4)).toHaveLength(1)
})

test('PBR glTF embeds textures, tangents and an MSFT_lod chain', () => {
  const scene = prepare({...small, segments: 48})
  const lods = lodChain(scene, 3).slice(1)
  const {json, bin} = readGlb(gltfPbr(scene, {encode: png, lods}))
  expect(json.extensionsUsed).toEqual(['MSFT_lod'])
  expect(json.nodes[0].extensions.MSFT_lod.ids).toEqual([1, 2])
  expect(json.meshes.map((m: {name: string}) => m.name)).toEqual(['planet-48', 'planet-24', 'planet-12'])
  expect(json.accessors[0].count).toBe(49*25)
  expect(json.accessors[2].type).toBe('VEC4')
  expect(json.accessors[4].count).toBe(6*48*23)
  expect(json.materials[0].normalTexture.index).toBe(1)
  for (const image of json.images) {
    const view = json.bufferViews[image.bufferView]
    expect([...bin.subarray(view.byteOffset+1, view.byteOffset+4)]).toEqual([80, 78, 71])
    expect(view.byteOffset % 4).toBe(0)
  }
  // The first and last seam columns sample the centres of the outermost texels.
  const uv = json.accessors[3], uvView = json.bufferViews[uv.bufferView]
  const uvs = new Float32Array(bin.buffer.slice(bin.byteOffset+uvView.byteOffset, bin.byteOffset+uvView.byteOffset+uvView.byteLength))
  const textureWidth = scene.settings.segments+1
  expect(Math.min(...uvs)).toBe(Math.fround(.5/textureWidth))
  expect(Math.max(...uvs)).toBe(Math.fround((textureWidth-.5)/textureWidth))
})

test('KTX2, stored ZIP, 3MF and USDZ round-trip', () => {
  const bytes = new TextEncoder().encode('orbcraft production')
  expect(crc32(bytes)).toBe(nativeCrc(bytes))
  const archive = zip([{name: 'a.txt', data: bytes}, {name: 'b/c.bin', data: new Uint8Array(70).fill(7)}], {align: 64})
  const entries = unzip(archive)
  expect(new TextDecoder().decode(entries.get('a.txt')!.data)).toBe('orbcraft production')
  for (const entry of entries.values()) expect(entry.offset % 64).toBe(0)
  const scene = prepare(small)
  const color = albedo(scene), texture = equirect(color, 16, 8)
  const file = readKtx2(ktx2(mipChain(texture).map(t => [t])))
  expect(file).toMatchObject({vkFormat: 43, width: 16, height: 8, faces: 1, supercompression: 0})
  expect(file.levels).toHaveLength(5)
  expect([...file.levels[0]]).toEqual([...texture.pixels])
  const faces = cubemap(color, 4)
  const cube = readKtx2(ktx2([faces]))
  expect(cube.faces).toBe(6)
  expect([...cube.levels[0].subarray(4*16*2, 4*16*3)]).toEqual([...faces[2].pixels])
  expect(() => ktx2([faces.slice(0, 2)])).toThrow()
  const model = unzip(threeMF(scene, {crc: b => nativeCrc(b)}))
  expect([...model.keys()].sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels'])
  const xml = new TextDecoder().decode(model.get('3D/3dmodel.model')!.data)
  expect(xml.match(/<vertex /g)).toHaveLength(scene.mesh.positions.length/3)
  expect(xml.match(/<triangle /g)).toHaveLength(scene.mesh.indices.length/3)
  expect(xml.match(/<m:color /g)).toHaveLength(scene.mesh.positions.length/3)
  const stage = unzip(usdz(scene))
  const layer = stage.get('planet.usda')!
  expect(layer.offset % 64).toBe(0)
  const text = new TextDecoder().decode(layer.data)
  expect(text.startsWith('#usda 1.0')).toBe(true)
  expect(text).toContain('metersPerUnit = 1')
  expect(text.match(/\(-?[\d.e+-]+, -?[\d.e+-]+, -?[\d.e+-]+\)/g)!.length).toBe(3*scene.mesh.positions.length/3)
})

test('composed scenes lay out planets and label illustrative layers', () => {
  const a = prepare({...small, seed: 1}), b = prepare({...small, seed: 2, palette: 'ice'})
  const out = compose([{scene: a, x: .3, y: .5, fill: .6, atmosphere: {color: 0x88ccff}}, {scene: b, x: .8, y: .4, fill: .3, clouds: {seed: 4}}],
    {width: 160, height: 100, seed: 9})
  expect(out.illustrative).toEqual(['atmosphere:0', 'clouds:1'])
  const at = (x: number, y: number) => out.pixels[4*(y*160+x)+3]
  expect(at(48, 50)).toBe(255)
  expect(at(128, 40)).toBe(255)
  const transparent = compose([{scene: a, x: .5, y: .5, fill: .5}], {width: 64, height: 64, background: 'transparent'})
  expect(transparent.pixels[3]).toBe(0)
  expect(transparent.pixels[4*(32*64+32)+3]).toBe(255)
})

async function collect(scene: Production, threads: number) {
  const frames: Uint8ClampedArray[] = []
  for await (const f of renderFrames(scene, 6, {threads})) frames.push(f.pixels.slice())
  return frames
}
test('worker-thread frames are byte-identical to the calling thread', async () => {
  const scene = prepare({...small, background: 'space'})
  const serial = await collect(scene, 0), parallel = await collect(scene, 3)
  expect(parallel).toEqual(serial)
  for (const i of [0, 5]) expect(serial[i]).toEqual(render(scene, i))
})

test('parameter grids, presets, resume and cache keys', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-batch-'))
  try {
    const jobs = expandGrid({name: 'g', preset: 'thumbnail', settings: {segments: 24, seconds: .1}, formats: ['glb', 'normal']},
      {seed: [1, 2], palette: ['ice', 'basalt']})
    expect(jobs.map(j => [j.name, j.settings!.seed, j.settings!.palette])).toEqual([['g-0', 1, 'ice'], ['g-1', 1, 'basalt'], ['g-2', 2, 'ice'], ['g-3', 2, 'basalt']])
    let calls = 0
    const counting = {filename: 'count.txt', write({path}: {path: string}) { calls++; writeFileSync(path, 'x') }}
    const run = createProducer({count: counting}, {resume: true})
    const first = await run(jobs.map(j => ({...j, formats: [...j.formats!, 'count' as const]})), dir)
    expect(first[0].settings.width).toBe(512)
    expect(calls).toBe(4)
    const again = await run(jobs.map(j => ({...j, formats: [...j.formats!, 'count' as const]})), dir)
    expect(again).toEqual(first)
    expect(calls).toBe(4)
    // An interrupted job resumes after its completed assets.
    let fail = true
    const flaky = {filename: 'flaky.txt', write({path}: {path: string}) { if (fail) throw Error('boom'); writeFileSync(path, 'ok') }}
    const resumable = createProducer({count: counting, flaky}, {resume: true})
    const job = {name: 'r', settings: {segments: 24, seconds: .1}, formats: ['count' as const, 'flaky' as const]}
    await expect(resumable([job], dir)).rejects.toThrow('boom')
    expect(existsSync(join(dir, 'r/manifest.json'))).toBe(false)
    expect(existsSync(join(dir, 'r/count.txt'))).toBe(true)
    fail = false
    await resumable([job], dir)
    expect(calls).toBe(5)
    expect(readFileSync(join(dir, 'r/flaky.txt'), 'utf8')).toBe('ok')
    // Changed settings never reuse an old folder.
    await expect(resumable([{...job, settings: {segments: 26, seconds: .1}}], dir)).rejects.toThrow('already exists')
    await expect(createProducer()([{name: 'r'}], dir)).rejects.toThrow('already exists')
  } finally { rmSync(dir, {recursive: true, force: true}) }
})

const hasFfmpeg = (() => { try { execFileSync('ffprobe', ['-version'], {stdio: 'ignore'}); return true } catch { return false } })()
test.skipIf(!hasFfmpeg)('alpha video, sequences and every new asset read back', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbcraft-assets-'))
  try {
    const formats = ['prores', 'webm-alpha', 'frames', 'pbr', 'orm', 'equirect', 'albedo-ktx2', 'cubemap', '3mf', 'usdz', 'atmosphere', 'mp4'] as const
    const [result] = await createProducer(undefined, {encoders: {threads: 2}})([{name: 'all', settings: {...small, segments: 48}, formats: [...formats]}], dir)
    const probe = (file: string, entries: string) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', entries,
      '-of', 'default=nw=1:nk=1', join(dir, 'all', file)], {encoding: 'utf8'}).trim()
    expect(probe('planet.mov', 'stream=pix_fmt')).toMatch(/^yuva444p/)
    expect(probe('planet-alpha.webm', 'stream_tags=alpha_mode')).toBe('1')
    expect(probe('planet.mp4', 'stream=nb_frames')).toBe('6')
    expect(result.metadata['planet.mp4']).toEqual({encoder: 'libx264'})
    const index = JSON.parse(readFileSync(join(dir, 'all/frames.json'), 'utf8'))
    expect(index.frames).toHaveLength(6)
    const first = readFileSync(join(dir, 'all', index.frames[0]))
    expect(first.readUInt32BE(16)).toBe(96)
    expect(inflateSync(first.subarray(41, 41+first.readUInt32BE(33))).length).toBe(64*(96*4+1))
    expect(readGlb(readFileSync(join(dir, 'all/planet-pbr.glb'))).json.meshes).toHaveLength(3)
    expect(readKtx2(readFileSync(join(dir, 'all/cubemap.ktx2'))).faces).toBe(6)
    expect(readKtx2(readFileSync(join(dir, 'all/albedo.ktx2'))).width).toBe(128)
    expect(unzip(readFileSync(join(dir, 'all/planet.3mf'))).has('3D/3dmodel.model')).toBe(true)
    expect(unzip(readFileSync(join(dir, 'all/planet.usdz'))).has('planet.usda')).toBe(true)
    expect(result.metadata['planet-atmosphere.png']).toEqual({illustrative: ['clouds:0', 'atmosphere:0']})
    expect(readFileSync(join(dir, 'all/color-equirect.png')).readUInt32BE(16)).toBe(192)
    const encoders = await probeVideoEncoders()
    for (const value of Object.values(encoders)) expect(value.working ? value.listed : true).toBe(true)
  } finally { rmSync(dir, {recursive: true, force: true}) }
}, 120000)
