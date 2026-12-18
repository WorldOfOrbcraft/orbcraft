import {expect, test} from 'bun:test'
import {gltfPbr, readGlb, uvSurface} from '../../src/production/gltf'
import {lodChain} from '../../src/production/lod'
import {png} from '../../src/production/png'
import {prepare} from '../../src/production/scene'
import {normalMap} from '../../src/production/textures'
import {vertexAt} from '../../src/production/topology'

test('PBR UVs hit the shared finest texel centres at every LOD', () => {
  const scene = prepare({segments: 48})
  const lods = lodChain(scene, 3).slice(1)
  const {json, bin} = readGlb(gltfPbr(scene, {encode: png, lods}))
  const glb = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  for (const [level, segments] of [48, 24, 12].entries()) {
    const mesh = json.meshes[level]
    const uvAccessor = json.accessors[mesh.primitives[0].attributes.TEXCOORD_0]
    const start = json.bufferViews[uvAccessor.bufferView].byteOffset
    const stride = 48 / segments
    for (let row = 0; row <= segments / 2; row++) {
      for (let col = 0; col <= segments; col++) {
        const offset = start + 8 * (row * (segments + 1) + col)
        expect(glb.getFloat32(offset, true)).toBe(Math.fround((col * stride + 0.5) / 49))
        expect(glb.getFloat32(offset + 4, true)).toBe(Math.fround((row * stride + 0.5) / 25))
      }
    }
  }
  const {uvs} = uvSurface(scene)
  expect([...uvs.slice(0, 2)]).toEqual([0, 0])
  expect([...uvs.slice(-2)]).toEqual([1, 1])
})

test('glTF tangent and handedness reconstruct the baked outward mesh normal', () => {
  const scene = prepare({segments: 48, exaggeration: 8}, undefined, {
    sample: (_lon, lat) => 20_000 + lat * 150,
  })
  const {json, bin} = readGlb(gltfPbr(scene, {encode: png}))
  const glb = new DataView(bin.buffer, bin.byteOffset, bin.byteLength)
  const {TANGENT, NORMAL} = json.meshes[0].primitives[0].attributes
  const tangentOffset = json.bufferViews[json.accessors[TANGENT].bufferView].byteOffset
  const normalOffset = json.bufferViews[json.accessors[NORMAL].bufferView].byteOffset
  const {pixels, width} = normalMap(scene)
  const row = 12, col = 24
  const index = row * width + col
  const north = pixels[4 * index + 1] / 255 * 2 - 1
  const radial = pixels[4 * index + 2] / 255 * 2 - 1
  expect(north).toBeLessThan(-0.01)
  // At latitude and longitude zero the tangent is +X and the radial normal is +Z.
  expect(glb.getFloat32(tangentOffset + 16 * index, true)).toBe(1)
  expect(glb.getFloat32(normalOffset + 12 * index + 8, true)).toBe(1)
  const handedness = glb.getFloat32(tangentOffset + 16 * index + 12, true)
  const vertex = vertexAt(scene.settings.segments, row, col)
  expect(north * handedness).toBeCloseTo(scene.mesh.normals[3 * vertex + 1], 2)
  expect(radial).toBeCloseTo(scene.mesh.normals[3 * vertex + 2], 2)
})
