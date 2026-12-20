import type {Production} from './scene'
import {packGlb, type GlbBlock} from './models'
import {vertexAt} from './topology'
import {albedo} from './maps'
import {normalMap, ormMap, type Texture} from './textures'

/** Encode an RGBA8 texture to PNG (or another image/* type the encoder declares). */
export type ImageEncoder = (width: number, height: number, pixels: Uint8ClampedArray) => Uint8Array

export interface PbrOptions {
  /** Required to embed textures; Node passes the built-in PNG encoder. */
  encode: ImageEncoder
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp'
  /** Coarser scenes from `lodChain`, finest first after `scene`; written with MSFT_lod. */
  lods?: readonly Production[]
  /** Screen coverage thresholds for MSFT_screencoverage, one per level including the finest. */
  coverage?: readonly number[]
  occlusionStrength?: number
}

/**
 * Seam-split UV grid of a production scene: (n+1) × (n/2+1) vertices, UV (column/n, row/(n/2)),
 * shared pole rows per column. Faces follow `visitFaces` winding. Normals are the radial reference
 * frame; relief shading comes from the baked tangent-space normal map (tangent east, w = +1).
 */
export function uvSurface(scene: Production) {
  return buildUvSurface(scene)
}

/** `uvSurface` with UVs on texel centres of a grid baked at `textureSegments` (gltfPbr's layout). */
export function buildUvSurface(scene: Production, textureSegments?: number) {
  const n = scene.settings.segments, width = n+1, height = n/2+1, count = width*height
  const stride = (textureSegments ?? n)/n
  const offset = textureSegments === undefined ? 0 : 0.5
  const uSize = textureSegments === undefined ? n : textureSegments+1
  const vSize = textureSegments === undefined ? n/2 : textureSegments/2+1
  const src = scene.mesh.positions
  const positions = new Float32Array(count*3), normals = new Float32Array(count*3)
  const tangents = new Float32Array(count*4), uvs = new Float32Array(count*2)
  for (let row = 0; row < height; row++) {
    const lat = (90-row*180/(n/2))*Math.PI/180, sl = Math.sin(lat), cl = Math.cos(lat)
    for (let col = 0; col < width; col++) {
      const lon = (col*360/n-180)*Math.PI/180, so = Math.sin(lon), co = Math.cos(lon)
      const k = row*width+col, v = 3*vertexAt(n,row,col)
      positions[3*k] = src[v]; positions[3*k+1] = src[v+1]; positions[3*k+2] = src[v+2]
      normals[3*k] = cl*so; normals[3*k+1] = sl; normals[3*k+2] = cl*co
      tangents[4*k] = co; tangents[4*k+2] = -so; tangents[4*k+3] = 1
      uvs[2*k] = (col*stride+offset)/uSize; uvs[2*k+1] = (row*stride+offset)/vSize
    }
  }
  const indices = new Uint32Array(6*n*(n/2-1))
  let at = 0
  for (let j = 0; j < n/2; j++) for (let i = 0; i < n; i++) {
    const a = j*width+i, b = a+1, c = a+width, d = c+1
    if (j > 0) { indices[at++] = a; indices[at++] = c; indices[at++] = b }
    if (j+1 < n/2) { indices[at++] = b; indices[at++] = c; indices[at++] = d }
  }
  return {positions, normals, tangents, uvs, indices}
}

/**
 * glTF 2.0 PBR planet: base colour, tangent-space normal and ORM textures baked from the finest
 * scene, shared by every LOD. UVs land at texel centres on the finest grid, including its repeated
 * seam and both pole rows. Metres, Y north, +Z at longitude zero.
 */
export function gltfPbr(scene: Production, options: PbrOptions) {
  const levels = [scene, ...options.lods ?? []]
  const blocks: GlbBlock[] = [], accessors: unknown[] = [], meshes: unknown[] = []
  const view = (data: ArrayBufferView, target?: number) => blocks.push({data, target})-1
  for (const level of levels) {
    const s = buildUvSurface(level,scene.settings.segments), vertices = s.positions.length/3
    const min = [Infinity,Infinity,Infinity], max = [-Infinity,-Infinity,-Infinity]
    for (let i = 0; i < s.positions.length; i++) {
      min[i%3] = Math.min(min[i%3],s.positions[i]); max[i%3] = Math.max(max[i%3],s.positions[i])
    }
    const base = accessors.length
    accessors.push(
      {bufferView: view(s.positions,34962), componentType: 5126, count: vertices, type: 'VEC3', min, max},
      {bufferView: view(s.normals,34962), componentType: 5126, count: vertices, type: 'VEC3'},
      {bufferView: view(s.tangents,34962), componentType: 5126, count: vertices, type: 'VEC4'},
      {bufferView: view(s.uvs,34962), componentType: 5126, count: vertices, type: 'VEC2'},
      {bufferView: view(s.indices,34963), componentType: 5125, count: s.indices.length, type: 'SCALAR'},
    )
    meshes.push({name: 'planet-'+level.settings.segments, primitives: [{
      attributes: {POSITION: base, NORMAL: base+1, TANGENT: base+2, TEXCOORD_0: base+3}, indices: base+4, material: 0,
    }]})
  }
  const color = albedo(scene)
  const images = ([color, normalMap(scene), ormMap(scene, options.occlusionStrength)] as Texture[])
    .map(t => ({bufferView: view(options.encode(t.width,t.height,t.pixels)), mimeType: options.mimeType ?? 'image/png'}))
  const lodIds = levels.slice(1).map((_,i) => i+1)
  const coverage = options.coverage ?? levels.map((_,i) => Math.max(0,.5/2**i-.001*(i+1)))
  const nodes = levels.map((_,i) => i ? {mesh: i} : {mesh: 0,
    ...lodIds.length && {extensions: {MSFT_lod: {ids: lodIds}}, extras: {MSFT_screencoverage: coverage.slice(0,levels.length)}}})
  return packGlb({
    asset: {version: '2.0', generator: 'Orbcraft'},
    ...lodIds.length && {extensionsUsed: ['MSFT_lod']},
    scene: 0, scenes: [{nodes: [0]}], nodes, meshes, accessors,
    samplers: [{magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 33071}],
    images, textures: images.map((_,source) => ({sampler: 0, source})),
    materials: [{name: 'surface', pbrMetallicRoughness: {baseColorTexture: {index: 0}, metallicFactor: 1, roughnessFactor: 1,
      metallicRoughnessTexture: {index: 2}}, normalTexture: {index: 1}, occlusionTexture: {index: 2}}],
    extras: {source: scene.source, radiusM: scene.settings.radiusM, missingSamples: scene.missing,
      levels: levels.map(l => l.settings.segments), occlusion: 'illustrative concavity estimate'},
  }, blocks)
}

/** Parse a GLB: JSON chunk plus the binary chunk, for read-back checks. */
export function readGlb(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if (view.getUint32(0,true) !== 0x46546c67 || view.getUint32(4,true) !== 2 || view.getUint32(8,true) !== bytes.length) throw Error('Not a glTF 2.0 binary')
  const n = view.getUint32(12,true)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+n)))
  const bin = bytes.subarray(28+n,28+n+view.getUint32(20+n,true))
  return {json, bin}
}
