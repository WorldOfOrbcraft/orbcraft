import {createHash} from 'node:crypto'
import {writeFile} from 'node:fs/promises'
import type {Production} from '../production/scene'
import {AgentFault} from './contracts'
import {unityArchive} from './unityArchive'
import {unityMesh, unityYaml} from './unityMesh'

const reference = (guid: string, fileID: number, type = 2) => `{fileID: ${fileID}, guid: ${guid}, type: ${type}}`
const hash = (input: string) => createHash('sha256').update(input).digest('hex').slice(0, 32)
const native = (fileID: number) => `NativeFormatImporter:\n  mainObjectFileID: ${fileID}\n`

function textureImporter(normal: boolean, srgb: boolean) {
  return `TextureImporter:
  serializedVersion: 12
  mipmaps:
    enableMipMap: 1
    sRGBTexture: ${Number(srgb)}
  bumpmap:
    convertToNormalMap: 0
  textureType: ${normal ? 1 : 0}
  textureShape: 1
  maxTextureSize: 2048
  textureSettings:
    serializedVersion: 2
    filterMode: 1
    aniso: 1
    mipBias: 0
    wrapU: 1
    wrapV: 1
    wrapW: 1
  nPOTScale: 0
  alphaUsage: 1
  alphaIsTransparency: 0
  platformSettings:
  - serializedVersion: 3
    buildTarget: DefaultTexturePlatform
    maxTextureSize: 2048
    textureFormat: -1
    textureCompression: 0
    overridden: 0
`
}

function material(textures: Record<string, string>) {
  const slots = Object.entries(textures).map(([slot, guid]) => `    - ${slot}:
        m_Texture: ${reference(guid, 2800000, 3)}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}`).join('\n')
  return `${unityYaml}--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_Name: Planet Surface
  m_Shader: {fileID: 46, guid: 0000000000000000f000000000000000, type: 0}
  m_ValidKeywords:
  - _METALLICGLOSSMAP
  - _NORMALMAP
  m_InvalidKeywords: []
  m_LightmapFlags: 4
  m_EnableInstancingVariants: 0
  m_DoubleSidedGI: 0
  m_CustomRenderQueue: -1
  stringTagMap: {}
  disabledShaderPasses: []
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
${slots}
    m_Ints: []
    m_Floats:
    - _BumpScale: 1
    - _GlossMapScale: 1
    - _OcclusionStrength: 1
    - _SmoothnessTextureChannel: 0
    m_Colors:
    - _Color: {r: 1, g: 1, b: 1, a: 1}
`
}

function prefab(mesh: string, mat: string) {
  const component = `  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  m_GameObject: {fileID: 1000}`
  return `${unityYaml}--- !u!1 &1000
GameObject:
  m_ObjectHideFlags: 0
  m_CorrespondingSourceObject: {fileID: 0}
  m_PrefabInstance: {fileID: 0}
  m_PrefabAsset: {fileID: 0}
  serializedVersion: 6
  m_Component:
  - component: {fileID: 1001}
  - component: {fileID: 1002}
  - component: {fileID: 1003}
  m_Layer: 0
  m_Name: Planet
  m_TagString: Untagged
  m_Icon: {fileID: 0}
  m_NavMeshLayer: 0
  m_StaticEditorFlags: 0
  m_IsActive: 1
--- !u!4 &1001
Transform:
${component}
  serializedVersion: 2
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 0, y: 0, z: 0}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_ConstrainProportionsScale: 0
  m_Children: []
  m_Father: {fileID: 0}
  m_LocalEulerAnglesHint: {x: 0, y: 0, z: 0}
--- !u!33 &1002
MeshFilter:
${component}
  m_Mesh: ${reference(mesh, 4300000)}
--- !u!23 &1003
MeshRenderer:
${component}
  m_Enabled: 1
  m_CastShadows: 1
  m_ReceiveShadows: 1
  m_MotionVectors: 1
  m_LightProbeUsage: 1
  m_ReflectionProbeUsage: 1
  m_RenderingLayerMask: 1
  m_Materials:
  - ${reference(mat, 2100000)}
`
}

/** Write a Unity custom asset package for the Built-in Render Pipeline. */
export async function writeUnity(scene: Production, path: string, diameterM: number): Promise<Record<string, unknown>> {
  if (!Number.isFinite(diameterM) || diameterM < 0.01 || diameterM > 10000) {
    throw new AgentFault('invalid_input', 'diameterM must be a finite number from 0.01 to 10000')
  }
  const [{uvSurface}, {albedo}, {normalMap, ormMap}, {png}] = await Promise.all([
    import('../production/gltf'), import('../production/maps'), import('../production/textures'), import('../production/png'),
  ])
  const color = albedo(scene), normal = normalMap(scene), packed = ormMap(scene)
  const mesh = unityMesh(uvSurface(scene), diameterM, color.width, color.height)
  for (let i = 0; i < packed.pixels.length; i += 4) {
    const occlusion = packed.pixels[i], roughness = packed.pixels[i+1], metallic = packed.pixels[i+2]
    packed.pixels[i] = metallic
    packed.pixels[i+1] = occlusion
    packed.pixels[i+2] = 0
    packed.pixels[i+3] = 255 - roughness
  }
  const images = [color, normal, packed].map(tex => png(tex.width, tex.height, tex.pixels))
  const digest = createHash('sha256').update(mesh.yaml)
  for (const image of images) digest.update(image)
  const id = digest.digest('hex').slice(0, 32)
  const folder = `Assets/Orbcraft/Planet-${id}`
  const entries = new Map<string, string | Uint8Array>()
  function add(name: string, importer: string, data: string | Uint8Array) {
    const guid = hash(`${id}/${name}`)
    entries.set(`${guid}/`, '')
    entries.set(`${guid}/pathname`, `${folder}/${name}`)
    entries.set(`${guid}/asset.meta`, `fileFormatVersion: 2\nguid: ${guid}\n${importer}`)
    entries.set(`${guid}/asset`, data)
    return guid
  }
  const meshGuid = add('Planet.asset', native(4300000), mesh.yaml)
  const baseColor = add('Albedo.png', textureImporter(false, true), images[0])
  const normalGuid = add('Normal.png', textureImporter(true, false), images[1])
  const metalAO = add('Metallic-Occlusion-Smoothness.png', textureImporter(false, false), images[2])
  const matGuid = add('Surface.mat', native(2100000), material({
    _MainTex: baseColor, _BumpMap: normalGuid, _MetallicGlossMap: metalAO, _OcclusionMap: metalAO,
  }))
  add('Planet.prefab', 'PrefabImporter:\n', prefab(meshGuid, matGuid))
  const bytes = await unityArchive(entries)
  await writeFile(path, bytes, {flag: 'wx'})
  return {
    bytes: bytes.length, engine: 'unity', renderPipeline: 'Built-in Render Pipeline',
    unit: 'm', diameterM, dimensionsM: mesh.dimensionsM, vertices: mesh.vertices, triangles: mesh.triangles,
    prefab: `${folder}/Planet.prefab`, assetCount: entries.size / 4,
    textures: {width: color.width, height: color.height, packed: 'R metallic, G occlusion, A smoothness'},
    data: scene.data ?? scene.source, sourceId: scene.sourceId ?? null, missingSamples: scene.missing,
  }
}
