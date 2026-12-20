import {buildUvSurface, type ImageEncoder} from './gltf'
import {albedo, heightmap} from './maps'
import {packGlb, type GlbBlock} from './models'
import type {Production} from './scene'
import {normalMap, ormMap} from './textures'

/**
 * Textured glTF 2.0 planet with its height field carried two ways:
 * - `mesh`: vertices displaced by the recipe (the production mesh), plus the height texture for reference;
 * - `texture`: vertices on the reference sphere and a 16-bit height texture for engines that tessellate and displace
 *   on the GPU. glTF has no ratified displacement extension, so the mapping lives in `extras.displacement`:
 *   displacementM = biasM + scaleM × (code − 1)/65534 along the outward normal; code 0 is missing data.
 * Base colour, tangent-space normal and ORM textures share one UV layout with texel-centred UVs, as in `gltfPbr`.
 * Metres, Y north, +Z at longitude zero.
 */
export interface DisplacementOptions {
  encode: ImageEncoder
  /** 16-bit grayscale PNG encoder for the height texture. */
  encodeHeight: (width: number, height: number, pixels: Uint16Array) => Uint8Array
  mode?: 'mesh' | 'texture'
}

export function gltfDisplacement(scene: Production, options: DisplacementOptions) {
  const mode = options.mode ?? 'mesh'
  if (mode !== 'mesh' && mode !== 'texture') throw RangeError('mode must be mesh or texture')
  const r = scene.settings, n = r.segments
  const s = buildUvSurface(scene, n)
  if (mode === 'texture') for (let i = 0; i < s.positions.length; i++) s.positions[i] = s.normals[i]*r.radiusM
  const vertices = s.positions.length/3
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < s.positions.length; i++) { min[i%3] = Math.min(min[i%3], s.positions[i]); max[i%3] = Math.max(max[i%3], s.positions[i]) }
  const blocks: GlbBlock[] = []
  const view = (data: ArrayBufferView, target?: number) => blocks.push({data, target}) - 1
  const accessors = [
    {bufferView: view(s.positions, 34962), componentType: 5126, count: vertices, type: 'VEC3', min, max},
    {bufferView: view(s.normals, 34962), componentType: 5126, count: vertices, type: 'VEC3'},
    {bufferView: view(s.tangents, 34962), componentType: 5126, count: vertices, type: 'VEC4'},
    {bufferView: view(s.uvs, 34962), componentType: 5126, count: vertices, type: 'VEC2'},
    {bufferView: view(s.indices, 34963), componentType: 5125, count: s.indices.length, type: 'SCALAR'},
  ]
  const colour = albedo(scene), normal = normalMap(scene), orm = ormMap(scene)
  const {pixels: heights, ...height} = heightmap(scene)
  const images = [
    {bufferView: view(options.encode(colour.width, colour.height, colour.pixels)), mimeType: 'image/png', name: 'albedo'},
    {bufferView: view(options.encode(normal.width, normal.height, normal.pixels)), mimeType: 'image/png', name: 'normal'},
    {bufferView: view(options.encode(orm.width, orm.height, orm.pixels)), mimeType: 'image/png', name: 'orm'},
    {bufferView: view(options.encodeHeight(height.width, height.height, heights)), mimeType: 'image/png', name: 'height'},
  ]
  // The texture holds elevations above the source datum; the mesh lifts land above sea level by `exaggeration`.
  const k = r.exaggeration
  const displacement = {texture: 3, channel: 'r', bits: 16, noData: 0, biasM: k*(height.minM - r.seaLevelM), scaleM: k*(height.maxM - height.minM),
    clampBelowM: 0, note: 'displacementM = max(clampBelowM, biasM + scaleM * (code - 1) / 65534) along the outward normal; the production mesh does not lower the sea floor'}
  return packGlb({
    asset: {version: '2.0', generator: 'Orbcraft'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0, name: 'planet'}],
    meshes: [{name: 'planet-' + n, primitives: [{attributes: {POSITION: 0, NORMAL: 1, TANGENT: 2, TEXCOORD_0: 3}, indices: 4, material: 0}]}],
    accessors, samplers: [{magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071}], images,
    textures: images.map((_, source) => ({sampler: 0, source})),
    materials: [{name: 'surface', pbrMetallicRoughness: {baseColorTexture: {index: 0}, metallicFactor: 1, roughnessFactor: 1,
      metallicRoughnessTexture: {index: 2}}, normalTexture: {index: 1}, occlusionTexture: {index: 2},
      extras: {displacement}}],
    extras: {source: scene.source, data: scene.data ?? scene.source, radiusM: r.radiusM, seaLevelM: r.seaLevelM, exaggeration: k, mode,
      missingSamples: scene.missing, heightTexture: {minM: height.minM, maxM: height.maxM, stepM: height.stepM}},
  }, blocks)
}
