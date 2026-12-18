import {afterAll, expect, test} from 'bun:test'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {AgentFault} from '../../src/agent/contracts'
import {unrealDefaultDiameterM, writeUnreal} from '../../src/agent/unreal'
import {gltfPbr, readGlb, uvSurface} from '../../src/production/gltf'
import {png} from '../../src/production/png'
import {prepare, recipe, type Production} from '../../src/production/scene'

const dir = mkdtempSync(join(tmpdir(), 'orbcraft-unreal-'))
afterAll(() => rmSync(dir, {recursive: true, force: true}))
let counter = 0
const fresh = () => join(dir, ++counter + '-planet-unreal.glb')
const scene = (segments: number, extra: Record<string, unknown> = {}) =>
  prepare(recipe({seed: 7, palette: 'ice', segments, width: 64, height: 64, ...extra}))

const snapshot = (s: Production) => ({
  positions: s.mesh.positions.slice(), normals: s.mesh.normals.slice(), colors: s.mesh.colors.slice(),
  indices: s.mesh.indices.slice(), elevations: s.elevations?.slice(), settings: JSON.stringify(s.settings),
})

function accessor(glb: ReturnType<typeof readGlb>, index: number) {
  const a = glb.json.accessors[index], view = glb.json.bufferViews[a.bufferView]
  const width = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4}[a.type as 'VEC3']
  const bytes = glb.bin.slice(view.byteOffset, view.byteOffset+view.byteLength)
  return a.componentType === 5125 ? new Uint32Array(bytes.buffer, 0, a.count*width) : new Float32Array(bytes.buffer, 0, a.count*width)
}

test('writes one unscaled-texture PBR mesh sized to the requested diameter', async () => {
  const s = scene(64), before = snapshot(s), path = fresh()
  const details = await writeUnreal(s, path, unrealDefaultDiameterM)
  expect(s.mesh.positions).toEqual(before.positions)
  expect(s.mesh.normals).toEqual(before.normals)
  expect(s.mesh.colors).toEqual(before.colors)
  expect(s.mesh.indices).toEqual(before.indices)
  expect(s.elevations).toEqual(before.elevations)
  expect(JSON.stringify(s.settings)).toBe(before.settings)

  const bytes = new Uint8Array(readFileSync(path)), glb = readGlb(bytes), json = glb.json
  expect(details.bytes).toBe(bytes.length)
  expect(json.extensionsUsed).toBeUndefined()
  expect(json.meshes).toHaveLength(1)
  expect(json.nodes).toEqual([{mesh: 0}])
  expect(json.materials).toHaveLength(1)
  expect(json.images.map((i: {mimeType: string}) => i.mimeType)).toEqual(['image/png', 'image/png', 'image/png'])
  const material = json.materials[0]
  expect(material.pbrMetallicRoughness.baseColorTexture.index).toBe(0)
  expect(material.normalTexture.index).toBe(1)
  expect(material.occlusionTexture.index).toBe(2)
  expect(material.pbrMetallicRoughness.metallicRoughnessTexture.index).toBe(2)
  const primitive = json.meshes[0].primitives[0]
  expect(Object.keys(primitive.attributes).sort()).toEqual(['NORMAL', 'POSITION', 'TANGENT', 'TEXCOORD_0'])
  expect(primitive.material).toBe(0)

  // Positions: the UV surface of the source, uniformly scaled; longest extent equals the diameter.
  const ref = uvSurface(s), positions = accessor(glb, primitive.attributes.POSITION) as Float32Array
  const a = json.accessors[primitive.attributes.POSITION]
  const extent = Math.max(...[0, 1, 2].map(k => a.max[k]-a.min[k]))
  expect(Math.abs(extent-unrealDefaultDiameterM)).toBeLessThan(1e-5)
  const scale = details.scale as number
  for (let i = 0; i < positions.length; i++) expect(Math.abs(positions[i]-ref.positions[i]*scale)).toBeLessThan(1e-6)
  // Normals, tangents and UVs are unchanged by uniform scale and stay unit length / in range.
  const normals = accessor(glb, primitive.attributes.NORMAL) as Float32Array
  expect(normals).toEqual(ref.normals)
  for (let i = 0; i < normals.length; i += 3) expect(Math.abs(Math.hypot(normals[i], normals[i+1], normals[i+2])-1)).toBeLessThan(1e-6)
  const uvs = accessor(glb, primitive.attributes.TEXCOORD_0) as Float32Array
  expect(Math.min(...uvs)).toBeGreaterThan(0)
  expect(Math.max(...uvs)).toBeLessThan(1)
  // Orientation: north pole on +Y, longitude 0 on +Z, outward winding.
  expect(positions[1]).toBeGreaterThan(0)
  const indices = accessor(glb, primitive.indices) as Uint32Array
  let outward = 0
  for (let i = 0; i < indices.length; i += 3) {
    const p = [0, 1, 2].map(k => [0, 1, 2].map(c => positions[3*indices[i+k]+c]))
    const u = p[1].map((v, c) => v-p[0][c]), w = p[2].map((v, c) => v-p[0][c])
    const cross = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]]
    if (cross[0]*p[0][0]+cross[1]*p[0][1]+cross[2]*p[0][2] > 0) outward++
  }
  expect(outward).toBe(indices.length/3)

  // Textures match a direct single-level gltfPbr bake of the unscaled scene.
  const direct = readGlb(gltfPbr(s, {encode: (w, h, p) => png(w, h, p)}))
  for (let i = 0; i < 3; i++) {
    const view = (g: typeof glb) => g.json.bufferViews[g.json.images[i].bufferView]
    const left = view(glb), right = view(direct)
    expect(glb.bin.subarray(left.byteOffset, left.byteOffset+left.byteLength))
      .toEqual(direct.bin.subarray(right.byteOffset, right.byteOffset+right.byteLength))
  }
  expect(details.unreal).toMatchObject({unit: 'centimetre', expectedDiameterCm: 200, verified: false})
  expect(details.mesh).toMatchObject({lods: 1, lodExtension: null, segments: 64, vertices: 65*33})
})

test('accepts both size bounds and reports the weld risk at the small end', async () => {
  const s = scene(512)
  for (const d of [0.01, 10000]) {
    const path = fresh(), details = await writeUnreal(s, path, d)
    const glb = readGlb(new Uint8Array(readFileSync(path))), a = glb.json.accessors[0]
    const extent = Math.max(...[0, 1, 2].map(k => a.max[k]-a.min[k]))
    expect(Math.abs(extent/d-1)).toBeLessThan(1e-6)
    const warned = (details.warnings as string[]).some(w => w.includes('weld threshold'))
    expect(warned).toBe(d === 0.01)
  }
})

test('rejects bad sizes and paths and never overwrites', async () => {
  const s = scene(16)
  for (const d of [0.009, 10001, 0, -1, NaN, Infinity, '2' as unknown as number]) {
    const error = await writeUnreal(s, fresh(), d).catch(e => e)
    expect(error).toBeInstanceOf(AgentFault)
    expect(error.code).toBe('invalid_input')
  }
  expect((await writeUnreal(s, join(dir, 'planet.gltf'), 2).catch(e => e)).code).toBe('invalid_input')
  const path = fresh()
  writeFileSync(path, 'keep')
  expect((await writeUnreal(s, path, 2).catch(e => e)).code).toBe('EEXIST')
  expect(readFileSync(path, 'utf8')).toBe('keep')
})

test('rejects meshes that are not the production grid', async () => {
  const s = scene(16)
  const edited = {...s, mesh: {...s.mesh, positions: s.mesh.positions.slice(3)}}
  expect((await writeUnreal(edited, fresh(), 2).catch(e => e)).code).toBe('invalid_input')
  const nan = s.mesh.positions.slice(); nan[4] = NaN
  expect((await writeUnreal({...s, mesh: {...s.mesh, positions: nan}}, fresh(), 2).catch(e => e)).code).toBe('invalid_input')
})
