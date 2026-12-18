import {Buffer} from 'node:buffer'
import type {uvSurface} from '../production/gltf'
import {AgentFault} from './contracts'

export const unityYaml = '%YAML 1.1\n%TAG !u! tag:unity3d.com,2011:\n'

/** A single static triangle submesh with one interleaved vertex stream. */
export function unityMesh(surface: ReturnType<typeof uvSurface>, diameterM: number, width: number, height: number) {
  const {positions, normals, tangents, uvs, indices} = surface
  const count = positions.length / 3
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i++) {
    const axis = i % 3, value = axis === 0 ? -positions[i] : positions[i]
    if (!Number.isFinite(value)) throw new AgentFault('invalid_input', 'Model has a non-finite vertex')
    min[axis] = Math.min(min[axis], value)
    max[axis] = Math.max(max[axis], value)
  }
  const longest = Math.max(...max.map((value, axis) => value - min[axis]))
  if (!(longest > 0)) throw new AgentFault('invalid_input', 'Model has a degenerate size')
  const scale = diameterM / longest
  const dimensionsM = max.map((value, axis) => (value - min[axis]) * scale)
  const vector = (v: number[]) => `{x: ${v[0]}, y: ${v[1]}, z: ${v[2]}}`
  const center = vector(max.map((value, axis) => (value + min[axis]) * scale / 2))
  const extent = vector(dimensionsM.map(value => value / 2))
  const stride = 48
  const vertexData = Buffer.alloc(count * stride)
  for (let i = 0; i < count; i++) {
    const p = 3 * i, t = 4 * i, uv = 2 * i
    // Reflection preserves north and the prime meridian. With Unity's clockwise front faces
    // the reflected positions use the original index order. Tangent handedness flips as well.
    const values = [
      -positions[p] * scale, positions[p+1] * scale, positions[p+2] * scale,
      -normals[p], normals[p+1], normals[p+2],
      -tangents[t], tangents[t+1], tangents[t+2], -tangents[t+3],
      (uvs[uv] * (width - 1) + 0.5) / width,
      1 - (uvs[uv+1] * (height - 1) + 0.5) / height,
    ]
    for (let j = 0; j < values.length; j++) vertexData.writeFloatLE(values[j], i * stride + 4 * j)
  }
  const indexWidth = count > 65535 ? 4 : 2
  const indexData = Buffer.alloc(Math.ceil(indices.length * indexWidth / 4) * 4)
  for (let i = 0; i < indices.length; i++) indexData.writeUIntLE(indices[i], i * indexWidth, indexWidth)
  // Unity channel IDs 0–4 are position, normal, tangent, colour and UV0.
  const channels = [[0,3], [12,3], [24,4], [0,0], [40,2], ...Array.from({length: 9}, () => [0,0])]
    .map(([offset, size]) => `  - stream: 0\n    offset: ${offset}\n    format: 0\n    dimension: ${size}`).join('\n')
  const yaml = `${unityYaml}--- !u!43 &4300000
Mesh:
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_Name: Planet
  serializedVersion: 10
  m_SubMeshes:
  - serializedVersion: 2
    firstByte: 0
    indexCount: ${indices.length}
    topology: 0
    baseVertex: 0
    firstVertex: 0
    vertexCount: ${count}
    localAABB:
      m_Center: ${center}
      m_Extent: ${extent}
  m_Shapes:
    vertices: []
    shapes: []
    channels: []
    fullWeights: []
  m_BindPose: []
  m_BoneNameHashes:
  m_RootBoneNameHash: 0
  m_BonesAABB: []
  m_VariableBoneCountWeights:
    m_Data:
  m_MeshCompression: 0
  m_IsReadable: 1
  m_KeepVertices: 1
  m_KeepIndices: 1
  m_IndexFormat: ${indexWidth === 4 ? 1 : 0}
  m_IndexBuffer: ${indexData.toString('hex')}
  m_VertexData:
    serializedVersion: 3
    m_VertexCount: ${count}
    m_Channels:
${channels.replace(/^/gm, '  ')}
    m_DataSize: ${vertexData.length}
    _typelessdata: ${vertexData.toString('hex')}
  m_LocalAABB:
    m_Center: ${center}
    m_Extent: ${extent}
  m_MeshUsageFlags: 0
  m_BakedConvexCollisionMesh:
  m_BakedTriangleCollisionMesh:
  m_MeshMetrics[0]: 1
  m_MeshMetrics[1]: 1
  m_StreamData:
    serializedVersion: 2
    offset: 0
    size: 0
    path:
`
  return {yaml, dimensionsM, vertices: count, triangles: indices.length / 3}
}
