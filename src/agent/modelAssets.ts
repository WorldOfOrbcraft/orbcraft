// Headless model-asset writers: PBR GLB with LODs plus aligned base colour, normal and ORM PNGs.
// Lazy production entries only: no barrel, encoders, ffmpeg, DOM or GPU. The scene is never written.
import {writeFile} from 'node:fs/promises'
import type {Production} from '../production/scene'
import {AgentFault, type AgentData} from './contracts'

import {modelAssetFormats} from './formats'
import {pixelDigest} from './pixels'
export {modelAssetFormats}
export type ModelAssetFormat = typeof modelAssetFormats[number]

/** Requested LOD levels including the finest; the chain stops earlier when the grid cannot be halved exactly. */
const LOD_LEVELS = 4
const OCCLUSION = 'illustrative concavity estimate from neighbouring grid heights, not a ray-traced bake'

const channelsOf = {
  albedo: ['R base colour', 'G base colour', 'B base colour', 'A coverage: 0 where elevation is missing, else 255'],
  normal: ['R tangent-space east, 128 = 0', 'G tangent-space north, 128 = 0', 'B outward radial, 128 = 0', 'A constant 255'],
  orm: ['R ambient occlusion (illustrative), 255 = open', 'G roughness', 'B metallic, constant 0', 'A constant 255'],
} as const

interface Pixels {width: number; height: number; pixels: Uint8ClampedArray}

/** One grid description shared by every texture and the GLB UVs, so the layouts cannot drift apart. */
function layout(scene: Production): AgentData {
  const n = scene.settings.segments
  return {
    columns: n+1, rows: n/2+1, segments: n,
    origin: 'north-west: row 0 is the north pole, column 0 is longitude -180',
    longitudeDeg: {first: -180, last: 180, step: 360/n, seam: 'column 0 and column ' + n + ' repeat the antimeridian'},
    latitudeDeg: {first: 90, last: -90, step: 360/n, pole: 'every pole-row texel repeats the pole vertex'},
    uv: {u: '(column + 0.5)/' + (n+1), v: '(row + 0.5)/' + (n/2+1), samples: 'grid nodes at texture centres'},
  }
}

function ranges(texture: Pixels, names: readonly string[]) {
  const lo = [255, 255, 255, 255], hi = [0, 0, 0, 0], {pixels} = texture
  for (let i = 0; i < pixels.length; i += 4) for (let k = 0; k < 4; k++) {
    if (pixels[i+k] < lo[k]) lo[k] = pixels[i+k]
    if (pixels[i+k] > hi[k]) hi[k] = pixels[i+k]
  }
  return names.map((name, k) => ({channel: 'RGBA'[k], meaning: name, min: lo[k], max: hi[k]}))
}

function shared(scene: Production): AgentData {
  const {radiusM, seaLevelM, exaggeration} = scene.settings
  return {
    data: scene.data ?? scene.source, sourceId: scene.sourceId ?? null, missingSamples: scene.missing,
    radiusM, seaLevelM, exaggeration, grid: layout(scene),
  }
}

async function exclusive(path: string, bytes: Uint8Array) {
  if (typeof path !== 'string' || !path) throw new AgentFault('invalid_input', 'Expected a file path')
  await writeFile(path, bytes, {flag: 'wx'})
}

const surfaceCount = (n: number) => ({vertices: (n+1)*(n/2+1), triangles: 2*n*(n/2-1)})

/**
 * Write one model asset to `path`, failing with EEXIST when it already exists. Returns metadata only
 * (sizes, LODs, channels, units, bounds); the image and GLB bytes stay in the file.
 */
export async function writeModelAsset(scene: Production, format: string, path: string): Promise<Record<string, unknown>> {
  if (!(modelAssetFormats as readonly string[]).includes(format))
    throw new AgentFault('invalid_input', 'Choose a model asset format from ' + modelAssetFormats.join(', '))
  const kind = format as ModelAssetFormat
  const {png} = await import('../production/png')

  if (kind === 'pbr') {
    const [{gltfPbr}, {lodChain}] = await Promise.all([import('../production/gltf'), import('../production/lod')])
    // Without original elevations the exact decimation is unavailable; a single finest level is still a valid GLB.
    const chain = scene.elevations ? lodChain(scene, LOD_LEVELS) : [scene]
    const bytes = gltfPbr(scene, {encode: (w, h, pixels) => png(w, h, pixels), lods: chain.slice(1)})
    await exclusive(path, bytes)
    const n = scene.settings.segments, side = n+1, rows = n/2+1
    return {
      ...shared(scene), bytes: bytes.length, mimeType: 'model/gltf-binary',
      units: {position: 'metres', up: 'Y north', longitudeZero: '+Z', normalTexture: 'tangent space, tangent east'},
      lods: chain.map((level, i) => ({level: i, segments: level.settings.segments, ...surfaceCount(level.settings.segments)})),
      lodExtension: chain.length > 1 ? 'MSFT_lod' : null,
      lodNote: chain.length > 1 ? 'Exact grid decimation; every level shares the finest-level textures.'
        : 'Single level: segments ' + n + ' cannot be halved exactly to 12 or more segments.',
      textures: {baseColor: {width: side, height: rows}, normal: {width: side, height: rows}, occlusionRoughnessMetallic: {width: side, height: rows}},
      occlusion: OCCLUSION,
    }
  }

  const maps = await import('../production/maps'), textures = await import('../production/textures')
  const texture: Pixels = kind === 'albedo' ? maps.albedo(scene) : kind === 'normal' ? textures.normalMap(scene) : textures.ormMap(scene)
  const bytes = png(texture.width, texture.height, texture.pixels)
  await exclusive(path, bytes)
  return {
    ...shared(scene), bytes: bytes.length, mimeType: 'image/png', width: texture.width, height: texture.height,
    channels: ranges(texture, channelsOf[kind]), ...pixelDigest(texture.pixels),
    ...kind === 'orm' && {occlusion: OCCLUSION, occlusionStrength: 1},
    ...kind === 'normal' && {frame: 'tangent east, bitangent north, normal outward radial; 128 is zero'},
    ...kind === 'albedo' && {colorSpace: 'sRGB palette colours, alpha 0 marks missing elevation'},
  }
}
