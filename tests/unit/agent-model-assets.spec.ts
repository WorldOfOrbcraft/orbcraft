import {afterAll, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {inflateSync} from 'node:zlib'
import {AgentFault} from '../../src/agent/contracts'
import {writeModelAsset} from '../../src/agent/modelAssets'
import {prepare, recipe, type Production} from '../../src/production/scene'
import {readGlb} from '../../src/production/gltf'
import {albedo} from '../../src/production/maps'
import {normalMap, ormMap} from '../../src/production/textures'

const dir = mkdtempSync(join(tmpdir(), 'orbcraft-model-assets-'))
afterAll(() => rmSync(dir, {recursive: true, force: true}))
let counter = 0
const fresh = (name: string) => join(dir, ++counter + '-' + name)

const scene = (segments: number, extra: Record<string, unknown> = {}) =>
  prepare(recipe({seed: 31, palette: 'ice', segments, width: 64, height: 64, ...extra}))

/** Minimal RGBA8 PNG reader for the Sub predictor written by production/png. */
function decode(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  expect([...bytes.subarray(1, 4)]).toEqual([80, 78, 71])
  const width = view.getUint32(16), height = view.getUint32(20)
  expect([bytes[24], bytes[25]]).toEqual([8, 6])
  const parts: Uint8Array[] = []
  for (let at = 8; at < bytes.length;) {
    const length = view.getUint32(at), tag = String.fromCharCode(...bytes.subarray(at+4, at+8))
    if (tag === 'IDAT') parts.push(bytes.subarray(at+8, at+8+length))
    at += 12+length
  }
  const raw = inflateSync(Buffer.concat(parts)), stride = width*4, pixels = new Uint8Array(stride*height)
  for (let y = 0; y < height; y++) {
    expect(raw[y*(stride+1)]).toBe(1)
    for (let i = 0; i < stride; i++)
      pixels[y*stride+i] = (raw[y*(stride+1)+1+i]+(i >= 4 ? pixels[y*stride+i-4] : 0)) & 255
  }
  return {width, height, pixels}
}

const snapshot = (s: Production) => ({
  positions: s.mesh.positions.slice(), normals: s.mesh.normals.slice(), colors: s.mesh.colors.slice(),
  indices: s.mesh.indices.slice(), elevations: s.elevations!.slice(), settings: JSON.stringify(s.settings),
  missing: s.missing, source: s.source,
})
const same = (s: Production, before: ReturnType<typeof snapshot>) => {
  expect(s.mesh.positions).toEqual(before.positions)
  expect(s.mesh.normals).toEqual(before.normals)
  expect(s.mesh.colors).toEqual(before.colors)
  expect(s.mesh.indices).toEqual(before.indices)
  expect(s.elevations).toEqual(before.elevations)
  expect(JSON.stringify(s.settings)).toBe(before.settings)
  expect(s.missing).toBe(before.missing)
  expect(s.source).toBe(before.source)
}

const imageBytes = (glb: ReturnType<typeof readGlb>, index: number) => {
  const view = glb.json.bufferViews[glb.json.images[index].bufferView]
  return glb.bin.subarray(view.byteOffset, view.byteOffset+view.byteLength)
}

test('pbr writes a textured GLB with exact-decimation LODs and metadata only', async () => {
  const s = scene(64), before = snapshot(s), path = fresh('planet.glb')
  const meta = await writeModelAsset(s, 'pbr', path)
  same(s, before)
  const glb = readGlb(readFileSync(path))
  expect(glb.json.extensionsUsed).toEqual(['MSFT_lod'])
  expect(glb.json.meshes.map((m: {name: string}) => m.name)).toEqual(['planet-64', 'planet-32', 'planet-16'])
  expect(glb.json.nodes[0].extensions.MSFT_lod.ids).toEqual([1, 2])
  expect(glb.json.images).toHaveLength(3)
  expect(glb.json.extras).toMatchObject({levels: [64, 32, 16], radiusM: s.settings.radiusM})
  expect(meta).toMatchObject({mimeType: 'model/gltf-binary', bytes: readFileSync(path).length, lodExtension: 'MSFT_lod',
    units: {position: 'metres'}, radiusM: s.settings.radiusM, missingSamples: 0,
    lods: [{level: 0, segments: 64, vertices: 65*33, triangles: 2*64*31}, {level: 1, segments: 32}, {level: 2, segments: 16}],
    textures: {baseColor: {width: 65, height: 33}}})
  expect(String(meta.occlusion)).toContain('illustrative')
  // Metadata is small JSON; image or model bytes are never returned.
  expect(JSON.stringify(meta).length).toBeLessThan(4000)
  // Triangle counts match the real accessor sizes of each level.
  const counts = glb.json.meshes.map((m: {primitives: {indices: number}[]}) => glb.json.accessors[m.primitives[0].indices].count/3)
  expect(counts).toEqual((meta.lods as {triangles: number}[]).map(l => l.triangles))
})

test('albedo, normal and ORM share one UV grid with the GLB textures', async () => {
  const s = scene(64), before = snapshot(s)
  const written: Record<string, Awaited<ReturnType<typeof writeModelAsset>>> = {}
  const files: Record<string, string> = {}
  for (const format of ['albedo', 'normal', 'orm', 'pbr']) {
    files[format] = fresh(format + (format === 'pbr' ? '.glb' : '.png'))
    written[format] = await writeModelAsset(s, format, files[format])
  }
  same(s, before)
  const glb = readGlb(readFileSync(files.pbr))
  const expected = {albedo: albedo(s), normal: normalMap(s), orm: ormMap(s)}
  for (const [i, format] of (['albedo', 'normal', 'orm'] as const).entries()) {
    const bytes = readFileSync(files[format]), image = decode(bytes)
    expect([image.width, image.height]).toEqual([65, 33])
    expect(Array.from(image.pixels)).toEqual(Array.from(expected[format].pixels))
    // The standalone PNG is byte-identical to the image embedded in the GLB: same layout, same encoder.
    expect(Buffer.from(imageBytes(glb, i)).equals(bytes)).toBe(true)
    expect(written[format]).toMatchObject({width: 65, height: 33, mimeType: 'image/png', bytes: bytes.length,
      grid: written.pbr.grid})
  }
  expect(written.albedo.grid).toMatchObject({columns: 65, rows: 33, uv: {u: '(column + 0.5)/65', v: '(row + 0.5)/33'}})
  const orm = decode(readFileSync(files.orm)), normal = decode(readFileSync(files.normal))
  for (let p = 0; p < 65*33; p++) {
    expect(orm.pixels[4*p+2]).toBe(0)
    expect(orm.pixels[4*p+3]).toBe(255)
    expect(normal.pixels[4*p+3]).toBe(255)
    expect(normal.pixels[4*p+2]).toBeGreaterThanOrEqual(128)
  }
  const channels = written.orm.channels as {channel: string; min: number; max: number}[]
  expect(channels.map(c => c.channel).join('')).toBe('RGBA')
  expect(channels[2]).toMatchObject({min: 0, max: 0})
  expect(String(written.orm.occlusion)).toContain('illustrative')
})

test('missing samples become transparent base colour and are reported', async () => {
  const s = prepare(recipe({seed: 5, segments: 24, width: 64, height: 64}), undefined, {
    sample: (lon: number) => lon > 90 ? null : 100, color: () => 0x3366aa})
  const path = fresh('albedo.png')
  const meta = await writeModelAsset(s, 'albedo', path)
  const image = decode(readFileSync(path))
  const alphas = new Set<number>()
  for (let p = 0; p < image.pixels.length; p += 4) alphas.add(image.pixels[p+3])
  expect([...alphas].sort()).toEqual([0, 255])
  expect(meta.missingSamples).toBe(s.missing)
  expect(s.missing).toBeGreaterThan(0)
  expect((meta.channels as {min: number}[])[3].min).toBe(0)
})

test('small and non-divisible segment counts degrade to fewer LODs without failing', async () => {
  for (const [segments, levels] of [[12, [12]], [24, [24, 12]], [28, [28, 14]], [30, [30]], [70, [70]], [72, [72, 36, 18]]] as const) {
    const s = scene(segments), before = snapshot(s), path = fresh('small-' + segments + '.glb')
    const meta = await writeModelAsset(s, 'pbr', path)
    same(s, before)
    const glb = readGlb(readFileSync(path))
    expect(glb.json.extras.levels).toEqual([...levels])
    expect((meta.lods as {segments: number}[]).map(l => l.segments)).toEqual([...levels])
    expect(glb.json.meshes).toHaveLength(levels.length)
    expect(glb.json.images).toHaveLength(3)
    if (levels.length === 1) {
      expect(glb.json.extensionsUsed).toBeUndefined()
      expect(meta.lodExtension).toBeNull()
      expect(String(meta.lodNote)).toContain('Single level')
    } else expect(glb.json.nodes[0].extensions.MSFT_lod.ids).toHaveLength(levels.length-1)
    const image = decode(imageBytes(glb, 0))
    expect([image.width, image.height]).toEqual([segments+1, segments/2+1])
  }
})

test('existing files are never overwritten and bad formats are refused before writing', async () => {
  const s = scene(24), path = fresh('keep.png')
  writeFileSync(path, 'keep')
  for (const format of ['albedo', 'normal', 'orm', 'pbr'])
    await expect(writeModelAsset(s, format, path)).rejects.toMatchObject({code: 'EEXIST'})
  expect(readFileSync(path, 'utf8')).toBe('keep')
  const refused = fresh('refused.bin')
  for (const format of ['png', 'glb', 'height', '', 'PBR']) {
    const error = await writeModelAsset(s, format, refused).catch(e => e)
    expect(error).toBeInstanceOf(AgentFault)
    expect(error.code).toBe('invalid_input')
  }
  await expect(Bun.file(refused).exists()).resolves.toBe(false)
})

test('writing the same scene twice is deterministic', async () => {
  const s = scene(32), a = fresh('a.glb'), b = fresh('b.glb')
  await writeModelAsset(s, 'pbr', a)
  await writeModelAsset(s, 'pbr', b)
  expect(readFileSync(a).equals(readFileSync(b))).toBe(true)
})
